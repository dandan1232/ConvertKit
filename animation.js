// 优先用浏览器逐帧编码，预览和成片共用同一个绘制函数。
async function exportAnimation(canvas, seconds, draw, signal, progress) {
  const fps = 30;
  const config = {
    codec: 'avc1.42001f', width: canvas.width, height: canvas.height,
    framerate: fps, bitrate: 5500000, avc: { format: 'avc' }, latencyMode: 'quality'
  };
  const supported = window.VideoEncoder && window.VideoFrame &&
    await VideoEncoder.isConfigSupported(config).catch(() => null);
  const render = t => {
    signal.throwIfAborted();
    draw(t);
    progress('正在生成视频 ' + Math.round(t * 100) + '%');
  };
  if (supported?.supported) {
    try {
      return await encodeAnimation(canvas, config, seconds, render, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (!window.MediaRecorder) throw error;
    }
  }
  return recordAnimation(canvas, seconds, render, signal);
}

async function encodeAnimation(canvas, config, seconds, render, signal) {
  const fps = config.framerate;
  const count = Math.round(seconds * fps);
  const frames = [], keys = [];
  let avcC, failure;
  const encoder = new VideoEncoder({
    error: () => { failure = new Error('视频编码失败'); },
    output(chunk, meta) {
      const description = meta.decoderConfig?.description;
      if (description) {
        const data = new Uint8Array(description);
        if (avcC && String(avcC) !== String(data)) failure = new Error('编码参数发生变化');
        avcC = data;
      }
      if (chunk.timestamp !== Math.round(frames.length * 1e6 / fps)) {
        failure = new Error('编码器不支持顺序输出视频帧');
      }
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      frames.push(bytes);
      if (chunk.type === 'key') keys.push(frames.length);
    }
  });
  try {
    encoder.configure(config);
    for (let i = 0; i < count; i++) {
      if (failure) throw failure;
      render(i / count);
      const timestamp = Math.round(i * 1e6 / fps);
      const frame = new VideoFrame(canvas, {
        timestamp, duration: Math.round((i + 1) * 1e6 / fps) - timestamp
      });
      try {
        encoder.encode(frame, { keyFrame: i % fps === 0 });
      } finally {
        frame.close();
      }
      do {
        if (i % 5 === 0 || encoder.encodeQueueSize > 5) await new Promise(r => setTimeout(r, 5));
        signal.throwIfAborted();
      } while (encoder.encodeQueueSize > 5 && !failure);
    }
    await encoder.flush();
    signal.throwIfAborted();
    if (failure) throw failure;
    if (!avcC || frames.length !== count || keys[0] !== 1) throw new Error('视频输出不完整');
    return packMp4(config.width, config.height, fps, frames, keys, avcC);
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

// H.264 单轨、固定帧率，无 B 帧。索引置于视频数据前，支持直接定位播放。
function packMp4(width, height, fps, frames, keys, avcC) {
  const count = frames.length;
  const zero = n => new Uint8Array(n);
  const ascii = s => new TextEncoder().encode(s);
  const u16 = n => Uint8Array.of(n >>> 8, n);
  const u32 = n => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n);
  const concat = (...parts) => {
    const out = zero(parts.reduce((sum, p) => sum + p.length, 0));
    let offset = 0;
    for (const p of parts) { out.set(p, offset); offset += p.length; }
    return out;
  };
  const box = (id, ...parts) => concat(u32(8 + parts.reduce((s, p) => s + p.length, 0)), ascii(id), ...parts);
  const full = (id, flags, ...parts) => box(id, u32(flags), ...parts);
  const ftyp = box('ftyp', ascii('isom'), u32(512), ascii('isomiso2avc1mp41'));
  const matrix = concat(u32(65536), zero(12), u32(65536), zero(12), u32(0x40000000));
  const clock = concat(u32(fps), u32(count));
  const mvhd = full('mvhd', 0, zero(8), clock, u32(65536), u16(256), zero(10), matrix, zero(24), u32(2));
  const tkhd = full('tkhd', 7, zero(8), u32(1), zero(4), u32(count), zero(16), matrix,
    u32(width << 16), u32(height << 16));
  const mdhd = full('mdhd', 0, zero(8), clock, u16(0x55c4), zero(2));
  const hdlr = full('hdlr', 0, zero(4), ascii('vide'), zero(12), ascii('VideoHandler'), zero(1));
  const vmhd = full('vmhd', 1, zero(8));
  const dinf = box('dinf', full('dref', 0, u32(1), full('url ', 1)));
  const avc1 = box('avc1', zero(6), u16(1), zero(16), u16(width), u16(height),
    u32(72 << 16), u32(72 << 16), zero(4), u16(1), zero(32), u16(24), u16(65535), box('avcC', avcC));
  const moov = offset => {
    const stbl = box('stbl',
      full('stsd', 0, u32(1), avc1),
      full('stts', 0, u32(1), u32(count), u32(1)),
      full('stss', 0, u32(keys.length), ...keys.map(u32)),
      full('stsc', 0, u32(1), u32(1), u32(count), u32(1)),
      full('stsz', 0, zero(4), u32(count), ...frames.map(f => u32(f.length))),
      full('stco', 0, u32(1), u32(offset)));
    const mdia = box('mdia', mdhd, hdlr, box('minf', vmhd, dinf, stbl));
    return box('moov', mvhd, box('trak', tkhd, mdia));
  };
  const header = moov(ftyp.length + moov(0).length + 8);
  const bytes = frames.reduce((sum, frame) => sum + frame.byteLength, 8);
  return new Blob([ftyp, header, u32(bytes), ascii('mdat'), ...frames],
    { type: 'video/mp4' });
}

async function recordAnimation(canvas, seconds, render, signal) {
  const type = window.MediaRecorder && canvas.captureStream &&
    ['video/mp4;codecs=avc1.42001f', 'video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error('此浏览器不支持视频导出，请使用新版 Chrome 或 Edge');
  const stream = canvas.captureStream(30);
  try {
    return await new Promise((resolve, reject) => {
      const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5500000 });
      const chunks = [];
      let timer;
      function stop(error) {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        if (error) reject(error);
        if (recorder.state !== 'inactive') recorder.stop();
      }
      const cancel = () => stop(signal.reason);
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onerror = () => stop(new Error('视频录制失败，请重试'));
      recorder.onstop = () => {
        if (chunks.length) resolve(new Blob(chunks, { type: type.split(';')[0] }));
        else reject(new Error('录制结果为空，请保持页面在前台'));
      };
      recorder.start();
      signal.addEventListener('abort', cancel);
      const start = performance.now();
      function tick() {
        try {
          const t = Math.min(1, (performance.now() - start) / (seconds * 1000));
          render(t);
          if (t === 1) stop();
          else timer = setTimeout(tick, 1000 / 30);
        } catch (error) {
          stop(error);
        }
      }
      tick();
    });
  } finally {
    stream.getTracks().forEach(track => track.stop());
  }
}
