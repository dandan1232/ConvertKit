// 先比较缩略图，只为选中的步骤解码和排版完整画面。
async function createVideoTutorial(file, options = {}, progress = () => {}) {
  const { signal, narration = 'none' } = options;
  const limit = Number(options.maxSteps ?? 12);
  const check = () => {
    if (signal?.aborted) throw new DOMException('已取消教程生成', 'AbortError');
  };
  check();
  if (!file?.size) throw new Error('请选择一份录屏视频');
  if (!Number.isInteger(limit) || limit < 1 || limit > 24) throw new Error('步骤上限应为 1 到 24 的整数');
  if (!['speech', 'srt', 'none'].includes(narration)) throw new Error('请选择讲解来源');
  if (narration === 'srt' && !options.subtitle) throw new Error('请选择一份 SRT 字幕文件');
  const base = file.name.replace(/\.[^.]+$/, '') || 'convertkit';
  const title = String(options.title || '').trim() || base;
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  const url = URL.createObjectURL(file);

  function wait(event, action) {
    check();
    return new Promise((resolve, reject) => {
      const cancel = () => done(new DOMException('已取消教程生成', 'AbortError'));
      const ready = () => done();
      const failed = () => done(new Error('无法读取录屏，请确认文件完整且浏览器支持播放'));
      const timeout = setTimeout(() => done(new Error('读取画面超时，请尝试较短的片段')), 30000);
      function done(error) {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', cancel);
        video.removeEventListener('error', failed);
        video.removeEventListener(event, ready);
        if (error) reject(error);
        else resolve();
      }
      signal?.addEventListener('abort', cancel);
      video.addEventListener('error', failed);
      video.addEventListener(event, ready);
      try { action(); } catch { failed(); }
    });
  }
  const seek = seconds => wait('seeked', () => { video.currentTime = seconds; });

  try {
    progress('正在读取录屏…');
    await wait('loadeddata', () => { video.src = url; });
    await resolveMediaDuration(video, signal);
    if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration)) {
      throw new Error('没有可读取的视频画面或时长');
    }
    const start = Number(options.start ?? 0);
    const stop = Number(options.end == null || options.end === '' ? video.duration : options.end);
    const end = Math.min(stop, video.duration);
    if (!(start >= 0 && start < end && stop <= video.duration + 0.001)) throw new Error('请检查录屏起止时间');
    if (end - start > 600) throw new Error('一次最多处理 10 分钟，请设置较短的起止时间');

    let note;
    let subtitle = options.subtitle;
    if (narration === 'speech') {
      if (video.duration > 600 || file.size > 128 * 1024 * 1024) {
        throw new Error('识别语音要求源文件不超过 128 MB、10 分钟。也可导入字幕或只用截图。');
      }
      try {
        const result = await transcribeFile(file, { ...options, start }, progress);
        subtitle = result.blob;
      } catch (error) {
        check();
        if (!/无法读取音轨|没有音频|没有明显声音|未识别出有效语音/.test(error.message)) throw error;
        subtitle = null;
        note = '未识别到语音，已生成截图版教程。';
      }
    }
    check();
    const cues = narration !== 'none' && subtitle
      ? (await readStudioCues(subtitle)).filter(cue => cue.start < end && cue.end > start).sort((a, b) => a.start - b.start)
      : [];
    if (narration === 'srt' && !cues.length) throw new Error('这份字幕没有覆盖所选片段，请检查原视频时间码');
    if (cues.reduce((sum, cue) => sum + cue.text.length, 0) > 32000) {
      throw new Error('所选片段的讲解文字过长，请缩短片段');
    }
    const steps = await tutorialFrames(video, seek, start, end, limit, progress);
    // 跨越换页的字幕只分配一次，保留原始语序。
    let cursor = 0;
    for (const cue of cues) {
      const midpoint = (Math.max(cue.start, start) + Math.min(cue.end, end)) / 2;
      while (cursor + 1 < steps.length && steps[cursor + 1].start <= midpoint) cursor++;
      steps[cursor].lines.push(cue.text.replace(/<\/?(?:b|i|u|font)\b[^>]*>/gi, '').replace(/\s+/g, ' ').trim());
    }
    check();
    const blob = await tutorialPdf(video, seek, steps, title, check, progress);
    check();
    return { blob, filename: base + '-tutorial.pdf', note };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function tutorialFrames(video, seek, start, end, limit, progress) {
  const count = Math.min(240, Math.ceil((end - start) * 3));
  const interval = (end - start) / count;
  const ctx = imageSurface(128, 72);
  const groups = [];
  function change(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i += 4) {
      const delta = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
      if (delta > 22) sum += Math.min(1, delta / 80);
    }
    return sum / (a.length / 4);
  }
  // 与稳定画面比较，忽略压缩噪声、光标闪烁和鼠标移动。
  const threshold = 0.005;
  for (let i = 0; i < count; i++) {
    progress('正在比对录屏画面 ' + (i + 1) + ' / ' + count);
    const from = start + i * interval;
    const time = from + interval / 2;
    await seek(time);
    ctx.drawImage(video, 0, 0, 128, 72);
    const pixels = ctx.getImageData(0, 0, 128, 72).data;
    let group = groups.at(-1);
    if (!group || change(pixels, group.pixels) >= threshold) {
      group = { start: from, pixels, times: [], lines: [] };
      groups.push(group);
    }
    group.times.push(time);
  }
  ctx.canvas.width = 0;
  // 保留稳定状态，跳过短暂过渡帧。若是连续运动的视频，仍从变化中选取代表画面。
  const stable = groups.filter(group => group.times.length > 1);
  const pool = interval < 0.5 && stable.length > 1 ? stable : groups;
  const chosen = [pool[0]];
  while (chosen.length < limit && chosen.length < pool.length) {
    let best;
    let score = 0;
    for (const group of pool) {
      if (chosen.includes(group)) continue;
      const previous = chosen.findLast(item => item.start < group.start);
      const next = chosen.find(item => item.start > group.start);
      const difference = change(group.pixels, previous.pixels);
      if (difference < threshold || (next && change(group.pixels, next.pixels) < threshold)) continue;
      const gap = Math.min(group.start - previous.start, (next?.start ?? end) - group.start);
      const rank = Math.sqrt(difference * gap) * Math.min(2, Math.sqrt(group.times.length));
      if (rank > score) {
        score = rank;
        best = group;
      }
    }
    if (!best) break;
    chosen.push(best);
    chosen.sort((a, b) => a.start - b.start);
  }
  return chosen.map(({ times, start, lines }) => ({ start, time: times[Math.floor(times.length / 2)], lines }));
}

function tutorialStamp(time) {
  const seconds = Math.floor(time);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':') + '.' + Math.floor(time * 10) % 10;
}

function tutorialWrap(ctx, text, width) {
  const lines = [];
  let line = '';
  for (const token of text.match(/[A-Za-z0-9_-]{1,24}|./gu) || []) {
    if (line && ctx.measureText(line + token).width > width) {
      lines.push(line.trim());
      line = '';
    }
    if (line || token !== ' ') line += token;
  }
  if (line) lines.push(line.trim());
  return lines;
}

async function tutorialPdf(video, seek, steps, title, check, progress) {
  const { PDFDocument, PageSizes, PDFHexString, PDFName } = await loadPdfToolLibrary();
  const output = await PDFDocument.create();
  output.setTitle(title);
  const landscape = video.videoWidth >= video.videoHeight;
  const [w, h] = landscape ? [...PageSizes.A4].reverse() : PageSizes.A4;
  const width = Math.round(w * 2), height = Math.round(h * 2);
  const ctx = imageSurface(width, height, true);
  const margin = 64, inner = width - margin * 2;
  const fonts = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';
  const accent = '#056d63';
  const font = (size, weight = 400) => { ctx.font = weight + ' ' + size + 'px ' + fonts; };
  const label = (text, x, y, color, maxWidth) => {
    ctx.fillStyle = color;
    ctx.fillText(text, x, y, maxWidth);
  };
  const pad = n => String(n).padStart(2, '0');
  const bookmarks = [];
  let bytes = 0;
  try {
    for (const [index, step] of steps.entries()) {
      progress('正在生成教程步骤 ' + (index + 1) + ' / ' + steps.length);
      await seek(step.time);
      const stamp = tutorialStamp(step.time);
      const text = step.lines.join(' ');
      const first = text.match(/^(.{2,25}?)(?:[。！？，]\s*|[.!?,]\s+)(?=\S)/u);
      const heading = first ? first[1] : '步骤 ' + pad(index + 1);
      font(32);
      const body = tutorialWrap(ctx, first ? text.slice(first[0].length) : text, inner - 12);
      let more = false;
      do {
        check();
        const lines = body.splice(0, more ? Math.floor((height - 294) / 47) : 4);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        font(28, 600);
        const shortTitle = tutorialWrap(ctx, title, inner - 320);
        label(shortTitle[0] + (shortTitle.length > 1 ? '…' : ''), margin, 73, '#43566a', inner - 280);
        ctx.textAlign = 'right';
        label((first ? '步骤 ' : '') + pad(index + 1) + ' / ' + pad(steps.length), width - margin, 73, accent);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#e1ebe9';
        ctx.fillRect(margin, 100, inner, 6);
        ctx.fillStyle = accent;
        ctx.fillRect(margin, 100, inner * (index + 1) / steps.length, 6);
        font(51, 700);
        label(heading + (more ? '（续）' : ''), margin, 181, '#132738', inner - 260);
        ctx.font = '600 30px monospace';
        ctx.textAlign = 'right';
        label(stamp, width - margin, 178, '#52667a');
        ctx.textAlign = 'left';
        let top = 230;
        if (!more) {
          const available = height - top - margin - (lines.length ? 32 + 47 * lines.length : 0);
          const scale = Math.min(inner / video.videoWidth, available / video.videoHeight);
          const frameW = video.videoWidth * scale, frameH = video.videoHeight * scale;
          ctx.fillStyle = '#edf2f5';
          ctx.fillRect(margin, top, inner, available);
          ctx.drawImage(video, (width - frameW) / 2, top + (available - frameH) / 2, frameW, frameH);
          top += available + 32;
        }
        font(32);
        for (const [i, line] of lines.entries()) label(line, margin + 4, top + 34 + i * 47, '#253a4a');
        // 以系统字体绘制中文，阅读端无需安装相同字体。每页生成后即交给 PDF。
        const jpg = await imageCanvasBlob(ctx.canvas, 'image/jpeg', 0.95);
        bytes += jpg.size;
        if (bytes > 96 * 1024 * 1024) throw new Error('教程文件过大，请减少步骤或缩短录屏');
        const image = await output.embedJpg(await jpg.arrayBuffer());
        const page = output.addPage([w, h]);
        page.drawImage(image, { width: w, height: h });
        await image.embed();
        if (!more) bookmarks.push({ page, text: stamp + '  ' + heading });
        more = true;
      } while (body.length);
    }
  } finally {
    ctx.canvas.width = 0;
  }
  // 通过 PDF 书签从目录直接跳到某个操作，即使讲解跨页也不重复生成书签。
  const { context } = output;
  const parent = context.nextRef();
  const refs = bookmarks.map(() => context.nextRef());
  for (const [i, { page, text }] of bookmarks.entries()) {
    context.assign(refs[i], context.obj({
      Title: PDFHexString.fromText(text), Parent: parent, Dest: [page.ref, 'Fit'],
      Prev: refs[i - 1], Next: refs[i + 1]
    }));
  }
  context.assign(parent, context.obj({ Type: 'Outlines', Count: refs.length, First: refs[0], Last: refs.at(-1) }));
  output.catalog.set(PDFName.of('Outlines'), parent);
  check();
  progress('正在保存教程 PDF…');
  return savePdfToolDocument(output);
}
