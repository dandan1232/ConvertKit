const videoPanel = (() => {
  const panel = document.getElementById('video-options');
  const preview = document.getElementById('video-preview');
  const start = document.getElementById('clip-start');
  const end = document.getElementById('clip-end');
  const times = document.getElementById('clip-times');
  const addPage = document.getElementById('mark-page');
  const markEnd = document.getElementById('mark-end');
  const current = () => String(Math.floor(preview.currentTime * 1000) / 1000);
  document.getElementById('mark-start').onclick = () => { start.value = current(); };
  markEnd.onclick = () => { end.value = current(); };
  addPage.onclick = () => { times.value = [times.value.trim(), current()].filter(Boolean).join(', '); };
  let source, url;
  return {
    update(file, target, busy, audioOnly = false) {
      preview.classList.toggle('audio-only', audioOnly);
      if (source !== file) {
        preview.pause();
        if (url) URL.revokeObjectURL(url);
        source = file;
        url = null;
        preview.removeAttribute('src');
        preview.load();
        start.value = end.value = times.value = '';
      }
      panel.hidden = !file || !target;
      if (panel.hidden || busy) preview.pause();
      if (panel.hidden) return;
      if (!url) {
        url = URL.createObjectURL(file);
        preview.preload = 'auto';
        preview.src = url;
      }
      panel.disabled = busy;
      preview.controls = !busy;
      markEnd.hidden = document.getElementById('end-field').hidden = target === 'frame';
      addPage.hidden = document.getElementById('times-field').hidden = target !== 'pdf';
      document.getElementById('video-hint').textContent = ({
        tutorial: '选取最多 10 分钟的录屏。会按画面变化提取操作步骤，快速闪过的细节可能遗漏。',
        subtitles: '源文件限 10 分钟、128 MB。可指定片段，字幕时间码对应原文件。',
        captions: '按原视频时间码显示字幕。可先播放原视频检查预览，导出后字幕会固定在画面上。请保持前台。',
        promo: '录屏将放进 3D 设备，自动推近和拉远。预览播放原声，导出时会混入循环配乐。请保持前台。',
        reverse: '倒放最多 8 秒，不含声音，长边最多 640 像素。',
        music: '保留原声并混入循环配乐。请保持页面在前台。',
        trimquiet: '按音量剪去约半秒以上的静音停顿。源文件限 10 分钟、128 MB。请检查成片。',
        zoom: '根据画面变化放大局部，不读取鼠标位置。运动较多的视频可能选错区域。',
        frame: '截取起点的画面。默认取视频开头。',
        grid: '在选定片段内均匀截取 9 帧，附上时间标记。',
        pdf: '默认均匀截取 9 帧。指定截图时间后，按列表导出，忽略起止时间。最多 24 页。',
        gif: '请选择不超过 10 秒的片段，输出长边最多 480 像素。',
        audio: '导出 WAV。源视频限 128 MB、10 分钟以内。',
        compress: '长边最多 1280 像素，结果不一定更小。请保持前台，最多 10 分钟。'
      })[target] || '前台实时录制，最多 10 分钟。输出 WebM 或 MP4，时间可能略有偏差。';
    },
    validate() {
      return (!addPage.hidden && times.value.trim()) ||
        (start.reportValidity() && (markEnd.hidden || end.reportValidity()));
    },
    options(signal) {
      return { start: start.value || 0, end: end.value || null, times: times.value, signal };
    }
  };
})();

// 文件只以本地对象地址交给浏览器解码。逐帧绘制，避免在内存里保存整段原始画面。
async function convertVideo(file, target, options = {}, progress = () => {}) {
  const { signal } = options;
  const check = () => {
    if (signal?.aborted) throw new Error('已取消视频转换');
  };
  check();
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(file);
  const base = file.name.replace(/\.[^.]+$/, '');

  function waitForMedia(event, action) {
    check();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish('读取视频超时，请换一个文件或缩短片段'), 30000);
      const ready = () => finish();
      const failed = () => finish('无法读取视频，请确认文件完整且当前浏览器支持播放');
      const cancel = () => finish('已取消视频转换');
      function finish(message) {
        clearTimeout(timeout);
        video.removeEventListener(event, ready);
        video.removeEventListener('error', failed);
        signal?.removeEventListener('abort', cancel);
        if (message) reject(new Error(message));
        else resolve();
      }
      video.addEventListener(event, ready);
      video.addEventListener('error', failed);
      signal?.addEventListener('abort', cancel);
      try {
        action();
      } catch {
        failed();
      }
    });
  }

  async function seek(time) {
    check();
    // 即使取第 0 秒也要等待首帧解码，避免把空白画布当成截图。
    await waitForMedia('seeked', () => { video.currentTime = time; });
  }

  function canvasForFrame(maxSide, even = false) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const size = n => even ? Math.max(2, 2 * Math.round(n * scale / 2)) : Math.max(1, Math.round(n * scale));
    canvas.width = size(video.videoWidth);
    canvas.height = size(video.videoHeight);
    return canvas;
  }

  function imageBlob(canvas, mime) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('画面导出失败，请尝试更小的视频')), mime, 0.92);
    });
  }

  function drawTimestamp(ctx, time, width, height) {
    const seconds = Math.floor(time);
    const pad = n => String(n).padStart(2, '0');
    const label = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(pad).join(':')
      + '.' + Math.floor(time * 10) % 10;
    const font = Math.max(8, Math.min(26, Math.floor(width / 14), Math.floor(height / 6)));
    ctx.font = 'bold ' + font + 'px monospace';
    ctx.fillStyle = 'rgba(0, 0, 0, .75)';
    ctx.fillRect(0, height - font * 1.6, ctx.measureText(label).width + font, font * 1.6);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, font / 2, height - font * 0.45);
  }

  try {
    progress('正在读取视频…');
    await waitForMedia('loadeddata', () => { video.src = url; });
    if (!video.videoWidth || !video.videoHeight) throw new Error('文件中没有可播放的视频画面');
    // 部分录屏 WebM 没有在文件头写入时长，先定位到末尾。
    if (video.duration === Infinity) await seek(1e10);
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法确定这个视频的时长');
    const custom = target === 'pdf' ? String(options.times || '').trim() : '';
    const start = custom ? 0 : Number(options.start ?? 0);
    const end = custom || target === 'frame' ? duration : Number(options.end ?? duration);
    if (!(start >= 0 && start < end && end <= duration + 0.001)) {
      throw new Error('请检查起止时间，起点应早于终点，视频时长为 ' + duration.toFixed(3) + ' 秒');
    }
    let blob;
    let suffix;
    if (target === 'frame') {
      await seek(start);
      const canvas = canvasForFrame(4096);
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      blob = await imageBlob(canvas, 'image/png');
      suffix = 'frame.png';
    } else if (target === 'grid' || target === 'pdf') {
      const grid = target === 'grid';
      const times = custom ? custom.split(/[,，]/).map(value => {
        const time = Number(value);
        if (!value.trim() || !(time >= 0 && time < duration)) {
          throw new Error('请用逗号分隔截图秒数，每个时间应在 0 到 ' + duration.toFixed(3) + ' 秒之间，不含终点');
        }
        return time;
      }) : Array.from({ length: 9 }, (_, i) => start + (end - start) * (i + 0.5) / 9);
      if (times.length > 24) throw new Error('一次最多可指定 24 个截图时间');
      const canvas = canvasForFrame(grid ? 640 : 1600);
      const { width, height } = canvas;
      const ctx = canvas.getContext('2d');
      const pages = [];
      const sheet = document.createElement('canvas');
      if (grid) {
        sheet.width = 3 * width;
        sheet.height = 3 * height;
      }
      for (const [i, time] of times.entries()) {
        progress('正在截取画面 ' + (i + 1) + ' / ' + times.length);
        await seek(time);
        ctx.drawImage(video, 0, 0, width, height);
        drawTimestamp(ctx, time, width, height);
        if (grid) {
          sheet.getContext('2d').drawImage(canvas, i % 3 * width, Math.floor(i / 3) * height);
        } else {
          const image = await imageBlob(canvas, 'image/jpeg');
          pages.push(new File([image], (i + 1) + '.jpg', { type: image.type }));
        }
      }
      check();
      blob = grid ? await imageBlob(sheet, 'image/jpeg') : await imagesToPdf(pages);
      suffix = grid ? 'grid.jpg' : 'frames.pdf';
    } else if (target === 'gif') {
      if (end - start > 10.001) throw new Error('GIF 最长 10 秒，请缩短片段');
      const canvas = canvasForFrame(480);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const gif = videoGifEncoder(canvas.width, canvas.height);
      const frames = Math.max(1, Math.round((end - start) * 10));
      for (let i = 0; i < frames; i++) {
        progress('正在生成 GIF ' + (i + 1) + ' / ' + frames);
        await seek(start + i / 10);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        gif.addFrame(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
      }
      blob = gif.finish();
      suffix = 'clip.gif';
    } else if (target === 'audio') {
      if (file.size > 128 * 1024 * 1024 || duration > 600) {
        throw new Error('提取音频时，请选择不超过 128 MB 且时长不超过 10 分钟的源文件');
      }
      progress('正在提取音频…');
      blob = await videoToWav(file, start, end, check);
      suffix = 'audio.wav';
    } else if (['clip', 'silent', 'compress'].includes(target)) {
      if (end - start > 600) throw new Error('视频片段最长 10 分钟，请缩短片段');
      await seek(start);
      const canvas = canvasForFrame(target === 'compress' ? 1280 : 1920, true);
      blob = await recordVideoSegment(video, canvas, target, end, signal, progress);
      suffix = target + (blob.type === 'video/mp4' ? '.mp4' : '.webm');
    } else {
      throw new Error('不支持这种视频转换');
    }
    check();
    return { blob, filename: base + '-' + suffix };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

// 用 16 位 PCM 保存 WAV。按所选区间分块写入，避免再复制一整份解码后的音轨。
async function videoToWav(file, start, end, check) {
  if (!window.AudioContext) throw new Error('当前浏览器不支持音频解码');
  const context = new AudioContext({ sampleRate: 44100 });
  let audio;
  try {
    audio = await context.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error('没有找到可解码的音轨，请确认视频有声音且格式受支持');
  } finally {
    await context.close();
  }
  check();
  const channels = Math.min(audio.numberOfChannels, 2);
  const rate = audio.sampleRate;
  const from = Math.round(start * rate);
  const to = Math.min(audio.length, Math.round(end * rate));
  if (to <= from) throw new Error('选中的片段没有音频');
  const size = (to - from) * channels * 2;
  const header = new DataView(new ArrayBuffer(44));
  const tag = (offset, value) => {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i));
  };
  tag(0, 'RIFF');
  header.setUint32(4, size + 36, true);
  tag(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, channels, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * channels * 2, true);
  header.setUint16(32, channels * 2, true);
  header.setUint16(34, 16, true);
  tag(36, 'data');
  header.setUint32(40, size, true);
  const parts = [header];
  const samples = Array.from({ length: channels }, (_, i) => audio.getChannelData(i));
  for (let i = from; i < to; i += rate * 5) {
    check();
    const count = Math.min(rate * 5, to - i);
    const block = new DataView(new ArrayBuffer(count * channels * 2));
    for (let j = 0; j < count; j++) {
      for (let c = 0; c < channels; c++) {
        const value = Math.max(-1, Math.min(1, samples[c][i + j]));
        block.setInt16((j * channels + c) * 2, Math.round(value * 32767), true);
      }
    }
    parts.push(new Blob([block]));
    if (i + count < to) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return new Blob(parts, { type: 'audio/wav' });
}

// GIF89a 全局 256 色表。LZW 字典满 9 位就清空，无需把全部 RGBA 帧留在内存中。
function videoGifEncoder(width, height) {
  const header = [71, 73, 70, 56, 57, 97, width & 255, width >> 8, height & 255, height >> 8, 247, 0, 0];
  for (let i = 0; i < 256; i++) {
    header.push(Math.round((i >> 5) * 255 / 7), Math.round(((i >> 2) & 7) * 255 / 7), (i & 3) * 85);
  }
  const parts = [new Uint8Array(header), new Uint8Array([33, 255, 11]), 'NETSCAPE2.0', new Uint8Array([3, 1, 0, 0, 0])];
  function addFrame(pixels) {
    const frame = [33, 249, 4, 0, 10, 0, 0, 0, 44, 0, 0, 0, 0, width & 255, width >> 8, height & 255, height >> 8, 0, 8];
    const dictionary = new Map();
    const data = new Uint8Array(width * height * 2 + 8);
    let length = 0;
    let bits = 0;
    let count = 0;
    function write(code) {
      bits |= code << count;
      count += 9;
      while (count >= 8) {
        data[length++] = bits & 255;
        bits >>>= 8;
        count -= 8;
      }
    }
    write(256);
    let prefix;
    for (let i = 0; i < pixels.length; i += 4) {
      const color = (pixels[i] & 224) | ((pixels[i + 1] >> 3) & 28) | (pixels[i + 2] >> 6);
      if (i === 0) {
        prefix = color;
        continue;
      }
      const key = (prefix << 8) | color;
      const code = dictionary.get(key);
      if (code !== undefined) {
        prefix = code;
      } else {
        write(prefix);
        if (dictionary.size === 253) {
          write(256);
          dictionary.clear();
        } else {
          dictionary.set(key, 258 + dictionary.size);
        }
        prefix = color;
      }
    }
    write(prefix);
    write(257);
    if (count) data[length++] = bits & 255;
    for (let i = 0; i < length; i += 255) {
      const block = data.subarray(i, Math.min(i + 255, length));
      frame.push(block.length, ...block);
    }
    frame.push(0);
    parts.push(new Uint8Array(frame));
  }
  return {
    addFrame,
    finish: () => new Blob([...parts, new Uint8Array([59])], { type: 'image/gif' })
  };
}

// 实时重录画布，裁剪和压缩时从原视频接入音轨。页面进入后台会暂停绘制，应停止导出。
async function recordVideoSegment(video, canvas, target, end, signal, progress) {
  if (!window.MediaRecorder || !canvas.captureStream) throw new Error('当前浏览器不支持录制视频，请尝试新版 Chrome 或 Edge');
  if (target !== 'silent' && !video.captureStream) throw new Error('当前浏览器不支持保留音轨，请尝试新版 Chrome 或 Edge');
  const ctx = canvas.getContext('2d');
  const compressed = target === 'compress';
  const fps = compressed ? 24 : 30;
  const start = video.currentTime;
  const stream = canvas.captureStream(fps);
  let source;
  let recorder;
  try {
    if (target !== 'silent') {
      source = video.captureStream();
      const track = source.getAudioTracks()[0];
      if (track) stream.addTrack(track);
    }
    const codec = stream.getAudioTracks().length ? 'vp8,opus' : 'vp8';
    const mimeType = ['video/webm;codecs=' + codec, 'video/mp4'].find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error('当前浏览器无法导出 WebM 或 MP4 视频');
    const rate = compressed ? Math.min(1200000, Math.max(100000, canvas.width * canvas.height * 1.5)) : 4000000;
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: rate, audioBitsPerSecond: compressed ? 96000 : 128000 });
    return await new Promise((resolve, reject) => {
      let timer;
      let started = false;
      let stopping = false;
      let stalledSince = performance.now();
      let lastTime = -1;
      let lastPercent = -1;
      const chunks = [];
      const cancel = () => fail('已取消视频转换');
      const failed = () => fail('录制视频失败，请尝试更短的片段或换用新版 Chrome、Edge');
      const visibility = () => {
        if (document.hidden) fail('录制被中断，请保持页面在前台并重试');
      };
      function clean() {
        clearInterval(timer);
        video.pause();
        signal?.removeEventListener('abort', cancel);
        document.removeEventListener('visibilitychange', visibility);
        video.removeEventListener('error', failed);
        video.removeEventListener('ended', finish);
      }
      function fail(message) {
        clean();
        reject(new Error(message));
      }
      function finish() {
        if (stopping) return;
        stopping = true;
        video.pause();
        // 首次打开编码器可能比短片段更慢。先停下播放，等它接收首帧再封装文件。
        if (started && recorder.state !== 'inactive') recorder.stop();
      }
      function draw() {
        if (document.hidden) return visibility();
        if (performance.now() - stalledSince > 15000) return failed();
        if (stopping || recorder.state !== 'recording') return;
        const time = video.currentTime;
        if (time >= end || video.ended) return finish();
        if (time !== lastTime) {
          lastTime = time;
          stalledSince = performance.now();
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const percent = Math.floor(100 * (time - start) / (end - start));
        if (lastPercent !== percent) {
          lastPercent = percent;
          progress('正在录制 ' + percent + '%，请保持页面在前台');
        }
      }
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstart = () => {
        started = true;
        if (stopping && recorder.state !== 'inactive') recorder.stop();
      };
      recorder.onstop = () => {
        clean();
        const blob = new Blob(chunks, { type: mimeType.split(';')[0] });
        if (blob.size < 256 || (!stopping && !video.ended)) return failed();
        resolve(blob);
      };
      recorder.onerror = failed;
      if (signal?.aborted) return cancel();
      if (document.hidden) return visibility();
      signal?.addEventListener('abort', cancel);
      document.addEventListener('visibilitychange', visibility);
      video.addEventListener('error', failed);
      video.addEventListener('ended', finish);
      timer = setInterval(draw, 1000 / fps);
      // 等解码器准备好再开始计时，避免把加载首帧的等待时间录进片段。
      video.play().then(() => {
        if (signal?.aborted || document.hidden) return;
        if (stopping || video.currentTime >= end) return failed();
        recorder.start();
        draw();
      }).catch(failed);
    });
  } finally {
    if (recorder?.state === 'recording') recorder.stop();
    stream.getTracks().forEach(track => track.stop());
    source?.getTracks().forEach(track => track.stop());
  }
}
