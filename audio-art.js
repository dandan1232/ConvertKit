// 只保存各时刻的频带强度。预览拖动和导出按同一组数据取样，不需要实时播放音频。
async function analyzeAudioArt(file, signal, progress) {
  if (!file?.size) throw new Error('请选择有效的音频文件');
  if (file.size > 128 * 1024 * 1024) throw new Error('频谱视频的音频文件不能超过 128 MB');
  const audio = new Audio();
  const url = URL.createObjectURL(file);
  const invalid = new Error('无法解码音频，请检查文件是否损坏或换用浏览器支持的格式');
  const tooLong = new Error('频谱视频最多支持 10 分钟音频，请先裁剪');
  let cancel;
  try {
    // 先读时长，避免把几小时的压缩音频整段解码到内存。
    await new Promise((resolve, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      audio.preload = 'metadata';
      audio.onloadedmetadata = resolve;
      audio.onerror = () => reject(invalid);
      audio.src = url;
    });
    if (Number.isFinite(audio.duration) && audio.duration > 600.01) throw tooLong;
  } finally {
    signal.removeEventListener('abort', cancel);
    audio.onloadedmetadata = audio.onerror = null;
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
  }
  signal.throwIfAborted();
  let buffer;
  try {
    const decoder = new OfflineAudioContext(1, 1, 22050);
    buffer = await decoder.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw invalid;
  }
  if (!buffer.duration) throw invalid;
  if (buffer.duration > 600) throw tooLong;
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const size = 1024, bands = 54, frames = Math.ceil(buffer.duration * 24) + 1;
  const levels = new Uint8Array(frames * bands);
  const re = new Float32Array(size), im = new Float32Array(size);
  const cos = new Float32Array(size), sin = new Float32Array(size);
  const order = new Uint16Array(size);
  const edges = Array.from({ length: bands + 1 }, (_, i) =>
    2 + i + Math.round(400 * Math.expm1(3.6 * i / bands) / Math.expm1(3.6)));
  for (let i = 0; i < size; i++) {
    const phase = 2 * Math.PI * i / size;
    cos[i] = Math.cos(phase);
    sin[i] = -Math.sin(phase);
    order[i] = (order[i >> 1] >> 1) | ((i & 1) * (size >> 1));
  }
  for (let frame = 0; frame < frames; frame++) {
    if (frame % 96 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      progress('正在分析音频频谱 ' + Math.round(100 * frame / frames) + '%');
    }
    const start = Math.round(frame * buffer.length / (frames - 1)) - size / 2;
    // Hann 窗减少频带间泄漏。左右声道放入实部和虚部，同一次 FFT 即可分析立体声。
    for (let i = 0; i < size; i++) {
      const weight = (1 - cos[i]) * 0.5;
      re[order[i]] = (left[start + i] || 0) * weight;
      im[order[i]] = (right?.[start + i] || 0) * weight;
    }
    for (let span = 2; span <= size; span *= 2) {
      const half = span / 2;
      for (let base = 0; base < size; base += span) {
        for (let j = 0; j < half; j++) {
          const a = base + j, b = a + half, k = j * size / span;
          const x = cos[k] * re[b] - sin[k] * im[b];
          const y = sin[k] * re[b] + cos[k] * im[b];
          re[b] = re[a] - x;
          im[b] = im[a] - y;
          re[a] += x;
          im[a] += y;
        }
      }
    }
    for (let band = 0; band < bands; band++) {
      let peak = 0;
      for (let k = edges[band]; k < edges[band + 1]; k++) {
        const mirror = size - k;
        const energy = re[k] ** 2 + im[k] ** 2 + re[mirror] ** 2 + im[mirror] ** 2;
        peak = Math.max(peak, energy);
      }
      const db = 10 * Math.log10(peak * (right ? 4 : 8) / (size * size) + 1e-10);
      const level = Math.min(1, Math.max(0, (db + 72 + 9 * band / bands) / 72));
      const index = frame * bands + band;
      const last = levels[index - bands] || 0;
      levels[index] = Math.round(Math.max(255 * level, last * 0.76));
    }
  }
  return { duration: buffer.duration, levels, frames, bands };
}

// 无封面时绘制一张原创的日落海景，固定纹理，避免导出时逐帧闪烁。
function paintAudioSleeve(ctx) {
  const sky = ctx.createLinearGradient(0, 0, 0, 412);
  for (const [position, color] of [[0, '#608e9b'], [0.28, '#eba588'], [0.57, '#ff9a5d'],
    [0.58, '#dd7455'], [0.71, '#166475'], [1, '#062c3e']]) sky.addColorStop(position, color);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 412, 412);
  ctx.fillStyle = '#ffe2a0';
  ctx.beginPath();
  ctx.arc(235, 150, 83, 0, Math.PI * 2);
  ctx.fill();
  let seed = 712;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let i = 0; i < 1100; i++) {
    const y = 243 + random() * 169;
    const x = random() * 412;
    ctx.fillStyle = Math.abs(x - 226) < (412 - y) * 0.34 * random() ? '#ffce70aa' : '#fff4c52a';
    ctx.fillRect(x, y, 2 + random() * 22, 0.5 + random() * 1.4);
  }
  function land(color, baseline, length, steepness, reverse) {
    ctx.save();
    if (reverse) { ctx.translate(412, 0); ctx.scale(-1, 1); }
    ctx.beginPath();
    ctx.moveTo(0, baseline);
    for (let x = 0; x <= length; x += 2) {
      const ridge = steepness + Math.sin(x * 0.032) * 15 + Math.sin(x * 0.08) * 6 + random() * 8;
      ctx.lineTo(x, baseline - ridge * (1 - x / length));
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }
  land('#ab5651', 237, 348, 110, false);
  land('#703e50', 245, 203, 103, true);
  land('#243d4b', 260, 185, 110, false);
  land('#103848', 282, 155, 104, true);
  land('#052331', 412, 205, 153, false);
  land('#051c2a', 412, 146, 109, true);
  for (let i = 0; i < 24000; i++) {
    ctx.fillStyle = i % 2 ? '#f9edcc19' : '#11182719';
    ctx.fillRect(random() * 412, random() * 412, 1.2, 1.2);
  }
}

function makeAudioArtwork(cover, title) {
  const back = imageSurface(1280, 720);
  const sleeve = imageSurface(412, 412);
  const record = imageSurface(400, 400);
  const bg = back.createRadialGradient(340, 245, 40, 330, 250, 930);
  bg.addColorStop(0, '#376571');
  bg.addColorStop(0.6, '#122d38');
  bg.addColorStop(1, '#081521');
  back.fillStyle = bg;
  back.fillRect(0, 0, 1280, 720);
  if (cover) {
    const s = Math.min(412 / cover.width, 412 / cover.height);
    const w = s * cover.width, h = s * cover.height;
    sleeve.fillStyle = '#111d28';
    sleeve.fillRect(0, 0, 412, 412);
    sleeve.drawImage(cover, (412 - w) / 2, (412 - h) / 2, w, h);
  } else paintAudioSleeve(sleeve);
  back.save();
  back.filter = 'blur(90px)';
  back.globalAlpha = 0.25;
  back.drawImage(sleeve.canvas, -90, -160, 900, 1100);
  back.restore();
  back.fillStyle = '#8de1ca';
  back.font = 'bold 20px Arial, sans-serif';
  back.fillText('N O W   P L A Y I N G', 710, 162);
  back.fillStyle = '#fff7e9';
  back.font = 'bold 50px "Segoe UI", "Microsoft YaHei", sans-serif';
  const chars = Array.from(title);
  for (let row = 0; row < 2 && chars.length; row++) {
    let line = '';
    while (chars.length && back.measureText(line + chars[0]).width <= 484) line += chars.shift();
    if (row === 1 && chars.length) line = Array.from(line).slice(0, -2).join('') + '…';
    back.fillText(line, 708, 237 + row * 60, 486);
  }
  back.fillStyle = '#ffffff40';
  back.fillRect(710, 542, 486, 3);
  record.translate(200, 200);
  record.beginPath();
  record.arc(0, 0, 198, 0, Math.PI * 2);
  record.fillStyle = '#090f16';
  record.fill();
  for (let r = 74; r < 198; r += 2) {
    record.beginPath();
    record.arc(0, 0, r, 0, Math.PI * 2);
    record.strokeStyle = r % 26 === 0 ? '#070c15' : '#24303e';
    record.stroke();
  }
  const shine = record.createConicGradient(-1.05, 0, 0);
  for (const [p, c] of [[0, '#cfedff00'], [0.07, '#cfedff50'], [0.15, '#cfedff00'],
    [0.5, '#cfedff00'], [0.57, '#cfedff43'], [0.65, '#cfedff00']]) shine.addColorStop(p, c);
  record.fillStyle = shine;
  record.beginPath();
  record.arc(0, 0, 197, 0, Math.PI * 2);
  record.fill();
  return { back: back.canvas, sleeve: sleeve.canvas, record: record.canvas };
}

async function createAudioArt(file, options = {}, signal = new AbortController().signal, progress = () => {}) {
  let spectrum, art;
  try {
    signal.throwIfAborted();
    progress('正在解码音频...');
    spectrum = await analyzeAudioArt(file, signal, progress);
    signal.throwIfAborted();
    const title = options.title?.trim() || file.name.replace(/\.[^.]+$/, '') || '音乐';
    const cover = options.cover ? await loadMediaImage(options.cover) : null;
    signal.throwIfAborted();
    art = makeAudioArtwork(cover, title);
    if (cover) cover.width = 0;
  } catch (error) {
    if (signal.aborted) throw new DOMException('已取消频谱分析', 'AbortError');
    throw error;
  }
  const { duration, frames, bands } = spectrum;
  function time(seconds) {
    return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
  }
  function draw(ctx, t) {
    t = Math.max(0, Math.min(1, t));
    const pos = t * (frames - 1);
    const frame = Math.floor(pos);
    const mix = pos - frame;
    const levels = spectrum.levels;
    const value = i => (levels[frame * bands + i] * (1 - mix)
      + levels[Math.min(frame + 1, frames - 1) * bands + i] * mix) / 255;
    const bass = Math.max(value(0), value(1), value(2), value(3));
    ctx.save();
    ctx.drawImage(art.back, 0, 0);
    ctx.shadowColor = 'rgba(102,226,217,' + (0.08 + bass * 0.24) + ')';
    ctx.shadowBlur = 20 + bass * 28;
    ctx.drawImage(art.record, 262 + bass * 5, 160);
    ctx.shadowBlur = 0;
    ctx.save();
    ctx.translate(462 + bass * 5, 360);
    ctx.rotate(t * duration * Math.PI / 3);
    ctx.beginPath();
    ctx.arc(0, 0, 66, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#f38f65';
    ctx.fillRect(-66, -66, 132, 132);
    ctx.fillStyle = '#ffd399';
    for (let y = -54; y <= 54; y += 8) ctx.fillRect(-66, y, 132, 3);
    ctx.restore();
    ctx.shadowColor = '#0009';
    ctx.shadowOffsetY = 15;
    ctx.shadowOffsetX = 8;
    ctx.shadowBlur = 24;
    ctx.drawImage(art.sleeve, 78, 154);
    ctx.restore();
    ctx.save();
    const colors = ctx.createLinearGradient(710, 0, 1196, 0);
    colors.addColorStop(0, '#76e4cf');
    colors.addColorStop(0.52, '#ffe3a4');
    colors.addColorStop(1, '#ff9275');
    ctx.fillStyle = colors;
    ctx.beginPath();
    for (let i = 0; i < bands; i++) {
      const h = 6 + Math.round(148 * value(i));
      ctx.roundRect(710 + 9 * i, 485 - h, 6, h, 3);
    }
    ctx.fill();
    ctx.fillRect(710, 542, 486 * t, 3);
    ctx.beginPath();
    ctx.arc(710 + 486 * t, 543.5, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '22px Consolas, monospace';
    ctx.fillStyle = '#dee8e8';
    ctx.fillText(time(t * duration), 710, 583);
    ctx.textAlign = 'right';
    ctx.fillText(time(duration), 1196, 583);
    ctx.restore();
  }
  return {
    duration, draw,
    dispose() {
      for (const canvas of Object.values(art)) canvas.width = 0;
      spectrum = null;
    }
  };
}
