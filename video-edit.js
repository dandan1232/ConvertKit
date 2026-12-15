// 视频编辑只把本地媒体元素的声音送入录制轨道，避免播放到扬声器。
(() => {
  function check(signal) {
    if (signal?.aborted) throw new Error('已取消视频编辑');
  }

  function mediaReady(element, event, action, signal) {
    check(signal);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => done('读取媒体超时，请尝试更短的文件'), 30000);
      const success = () => done();
      const cancel = () => done('已取消视频编辑');
      const failed = () => done('无法读取媒体，请确认浏览器支持播放这个文件');
      function done(message) {
        clearTimeout(timer);
        element.removeEventListener('error', failed);
        element.removeEventListener(event, success);
        signal?.removeEventListener('abort', cancel);
        if (message) reject(new Error(message));
        else resolve();
      }
      element.addEventListener('error', failed);
      element.addEventListener(event, success);
      signal?.addEventListener('abort', cancel);
      try { action(); } catch { failed(); }
    });
  }

  async function seek(video, time, signal) {
    if (time !== video.currentTime || video.seeking) {
      await mediaReady(video, 'seeked', () => { video.currentTime = time; }, signal);
    }
  }

  // 部分 WebM 录屏没有写入时长。定位到末尾后返回原位置，避免预览跳到片尾。
  async function resolveMediaDuration(media, signal) {
    if (media.duration !== Infinity) return;
    const previous = media.currentTime;
    await seek(media, 1e10, signal);
    await seek(media, previous, signal);
  }

  // 每个任务共用一个混音器，结束或取消时统一释放媒体地址、解码器和音轨。
  function mediaSession(signal) {
    const items = [];
    let audio;
    let destination;
    async function load(file, kind) {
      const media = document.createElement(kind);
      media.preload = 'auto';
      media.playsInline = true;
      const url = URL.createObjectURL(file);
      items.push({ media, url });
      await mediaReady(media, 'loadeddata', () => { media.src = url; }, signal);
      await resolveMediaDuration(media, signal);
      if (!Number.isFinite(media.duration) || !media.duration || (kind === 'video' && !media.videoWidth)) {
        throw new Error('无法读取“' + file.name + '”的时长或画面');
      }
      return media;
    }
    function connect(element, level) {
      if (!audio) {
        if (!window.AudioContext) throw new Error('当前浏览器不支持混音，请使用新版 Chrome 或 Edge');
        audio = new AudioContext();
        destination = audio.createMediaStreamDestination();
      }
      const gain = audio.createGain();
      gain.gain.value = level;
      audio.createMediaElementSource(element).connect(gain).connect(destination);
      return gain.gain;
    }
    async function play(...elements) {
      check(signal);
      if (document.hidden) throw new Error('请保持页面在前台再开始录制');
      let timeout;
      try {
        await Promise.race([
          Promise.all([audio?.resume(), ...elements.map(item => item.play())]),
          new Promise((_, reject) => { timeout = setTimeout(reject, 12000); })
        ]);
      } catch {
        throw new Error('无法开始播放，请允许网页播放声音并重试');
      } finally {
        clearTimeout(timeout);
      }
      return destination?.stream.getAudioTracks()[0];
    }
    async function close() {
      for (const { media, url } of items) {
        media.pause();
        media.removeAttribute('src');
        media.load();
        URL.revokeObjectURL(url);
      }
      destination?.stream.getTracks().forEach(track => track.stop());
      await audio?.close();
    }
    return { load, connect, play, close };
  }

  // 某些浏览器的 MP4 编码器不可用，创建录制器时再退回 WebM。
  function recorderFor(stream, sound) {
    const types = sound
      ? ['video/mp4;codecs=avc1.42001f,mp4a.40.2', 'video/webm;codecs=vp8,opus', 'video/webm']
      : ['video/mp4;codecs=avc1.42001f', 'video/webm;codecs=vp8', 'video/webm'];
    for (const mimeType of types) {
      if (!MediaRecorder.isTypeSupported(mimeType)) continue;
      try {
        return new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4800000, audioBitsPerSecond: 160000 });
      } catch { /* 当前设备不支持这一编码组合 */ }
    }
    throw new Error('当前浏览器无法录制 MP4 或 WebM，请使用新版 Chrome 或 Edge');
  }

  // draw 返回任务进度。视频用播放位置计时，动画用时钟计时。
  async function record(canvas, audioTrack, draw, signal, progress) {
    check(signal);
    if (!window.MediaRecorder || !canvas.captureStream) throw new Error('当前浏览器不支持视频录制');
    const explicit = typeof window.CanvasCaptureMediaStreamTrack?.prototype.requestFrame === 'function';
    const stream = canvas.captureStream(explicit ? 0 : 30);
    const picture = stream.getVideoTracks()[0];
    let recorder;
    try {
      if (audioTrack) stream.addTrack(audioTrack);
      recorder = recorderFor(stream, Boolean(audioTrack));
      return await new Promise((resolve, reject) => {
        let timer;
        let finishing = false;
        let started = false;
        let lastProgress = -1;
        let lastChange = performance.now();
        const chunks = [];
        const cancelled = () => fail(new Error('已取消视频编辑'));
        const visible = () => {
          if (document.hidden) fail(new Error('录制已中断，请保持页面在前台并重试'));
        };
        function clean() {
          clearInterval(timer);
          signal?.removeEventListener('abort', cancelled);
          document.removeEventListener('visibilitychange', visible);
        }
        function fail(error) {
          clean();
          reject(error);
        }
        function finish() {
          if (started && finishing && recorder.state !== 'inactive') recorder.stop();
        }
        recorder.onstart = () => {
          started = true;
          finish();
        };
        recorder.ondataavailable = event => {
          if (event.data.size) chunks.push(event.data);
        };
        recorder.onerror = () => fail(new Error('视频录制失败，请换用新版 Chrome 或 Edge'));
        recorder.onstop = () => {
          clean();
          const blob = new Blob(chunks, { type: recorder.mimeType.split(';')[0] });
          if (!finishing || blob.size < 256) reject(new Error('录制不完整，请检查媒体后重试'));
          else resolve(blob);
        };
        const clock = performance.now();
        function tick() {
          try {
            if (performance.now() - lastChange > 18000) throw new Error('视频录制长时间没有进展，请检查文件并重试');
            if (finishing) return;
            const t = draw((performance.now() - clock) / 1000);
            if (explicit) picture.requestFrame();
            const percent = Math.floor(Math.min(1, t) * 100);
            if (percent !== lastProgress) {
              progress('正在导出视频 ' + percent + '%，请保持页面在前台');
              lastProgress = percent;
              lastChange = performance.now();
            }
            if (t >= 1) {
              finishing = true;
              finish();
            }
          } catch (error) {
            fail(error);
          }
        }
        recorder.start();
        signal?.addEventListener('abort', cancelled);
        document.addEventListener('visibilitychange', visible);
        timer = setInterval(tick, 1000 / 30);
        if (document.hidden) visible();
        else tick();
      });
    } finally {
      if (recorder?.state === 'recording') recorder.stop();
      stream.getTracks().forEach(track => track.stop());
    }
  }

  // 首次启用硬件编码器可能耗时数秒，先用独立短片启动它，避免短视频只留下第一帧。
  let encoderReady = false;
  async function prepareRecorder(signal, progress) {
    if (encoderReady) return;
    progress('正在准备视频编码器…');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    await record(canvas, null, time => {
      ctx.fillRect(0, 0, 10 + time * 100, 10);
      return time / 0.15;
    }, signal, () => {});
    encoderReady = true;
  }

  async function recordSoundtrack(canvas, duration, draw, audioFile, signal, progress = () => {}) {
    check(signal);
    if (!(duration > 0 && duration <= 600)) throw new Error('视频时长应在 10 分钟以内');
    const session = mediaSession(signal);
    try {
      await prepareRecorder(signal, progress);
      draw(0);
      let track;
      if (audioFile) {
        const audio = await session.load(audioFile, 'audio');
        session.connect(audio, 1);
        track = await session.play(audio);
      }
      return await record(canvas, track, seconds => {
        const t = Math.min(1, seconds / duration);
        draw(t);
        return t;
      }, signal, progress);
    } finally {
      await session.close();
    }
  }

  // 用 20 毫秒音量窗口定位有声段，给每段保留少量前后余量，避免切掉词头和词尾。
  async function findSpeech(file, duration, start, end, signal) {
    if (duration > 600 || file.size > 128 * 1024 * 1024) {
      throw new Error('自动剪停顿要求源视频不超过 10 分钟且不超过 128 MB');
    }
    const context = new AudioContext({ sampleRate: 16000 });
    let audio;
    try {
      audio = await context.decodeAudioData(await file.arrayBuffer());
    } catch {
      throw new Error('无法读取音轨，请选择带声音的视频');
    } finally {
      await context.close();
    }
    check(signal);
    const samples = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
    const rate = audio.sampleRate;
    const last = Math.min(audio.length, Math.floor(end * rate));
    const ranges = [];
    for (let i = Math.round(start * rate); i < last; i += Math.round(rate * 0.02)) {
      const stop = Math.min(last, i + Math.round(rate * 0.02));
      const loud = samples.some(channel => {
        let sum = 0;
        for (let j = i; j < stop; j++) sum += channel[j] * channel[j];
        return sum > (stop - i) * 0.0001;
      });
      if (!loud) continue;
      const previous = ranges[ranges.length - 1];
      if (!previous || i / rate - previous.end >= 0.5) ranges.push({ start: i / rate, end: stop / rate });
      else previous.end = stop / rate;
    }
    if (!ranges.length) throw new Error('这段视频没有检测到明显的声音');
    return ranges.map(range => ({
      start: range.start - start < 0.5 ? start : range.start - 0.09,
      end: end - range.end < 0.5 ? end : range.end + 0.09
    }));
  }

  function outputCanvas(video, target) {
    const canvas = document.createElement('canvas');
    const limit = target === 'reverse' ? 640 : 1280;
    const scale = Math.min(1, limit / Math.max(video.videoWidth, video.videoHeight));
    const even = n => Math.max(2, Math.round(n * scale / 2) * 2);
    canvas.width = target === 'promo' ? 1280 : even(video.videoWidth);
    canvas.height = target === 'promo' ? 720 : even(video.videoHeight);
    return canvas;
  }

  async function reverseVideo(video, canvas, start, end, signal, progress) {
    if (end - start > 8.001) throw new Error('倒放最长 8 秒，请缩短选中的片段');
    const ctx = canvas.getContext('2d');
    const count = Math.max(1, Math.round((end - start) * 12));
    const frames = [];
    try {
      for (let i = 0; i < count; i++) {
        check(signal);
        progress('正在读取倒放画面 ' + (i + 1) + ' / ' + count);
        await seek(video, start + (end - start) * (i + 0.5) / count, signal);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        frames.push(await createImageBitmap(canvas));
      }
      return await recordSoundtrack(canvas, end - start, t => {
        ctx.drawImage(frames[Math.max(0, count - 1 - Math.floor(t * count))], 0, 0);
      }, null, signal, progress);
    } finally {
      frames.forEach(frame => frame.close());
    }
  }

  function mosaic(canvas, rect) {
    const [x, y, width, height] = rect || [];
    if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
        x + width > 100 || y + height > 100) {
      throw new Error('请填写有效的打码区域，区域不能超出画面');
    }
    const left = Math.floor(x * canvas.width / 100);
    const top = Math.floor(y * canvas.height / 100);
    const w = Math.ceil((x + width) * canvas.width / 100) - left;
    const h = Math.ceil((y + height) * canvas.height / 100) - top;
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.floor(w / 16));
    small.height = Math.max(1, Math.floor(h / 16));
    const pixels = small.getContext('2d');
    return ctx => {
      pixels.drawImage(canvas, left, top, w, h, 0, 0, small.width, small.height);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(small, left, top, w, h);
      ctx.restore();
    };
  }

  // 在缩略图上检测局部变化。画面整体变化通常是切换窗口，不跟随整屏移动。
  function changeZoom(video) {
    const sample = document.createElement('canvas');
    sample.width = 96;
    sample.height = 54;
    const analysis = sample.getContext('2d', { willReadFrequently: true });
    let previous;
    let last = -1;
    let lastMove = -2;
    let focusX = 0.5, focusY = 0.5, centerX = 0.5, centerY = 0.5, scale = 1;
    return ctx => {
      const time = video.currentTime;
      if (time - last >= 0.1) {
        last = time;
        analysis.drawImage(video, 0, 0, sample.width, sample.height);
        const current = analysis.getImageData(0, 0, sample.width, sample.height).data;
        if (previous) {
          let count = 0, x = 0, y = 0;
          for (let i = 0; i < current.length; i += 4) {
            const diff = Math.abs(current[i] - previous[i]) + Math.abs(current[i + 1] - previous[i + 1])
              + Math.abs(current[i + 2] - previous[i + 2]);
            if (diff < 60) continue;
            count++;
            x += (i / 4) % sample.width;
            y += Math.floor(i / 4 / sample.width);
          }
          if (count >= 2 && count < sample.width * sample.height * 0.33) {
            focusX = x / count / sample.width;
            focusY = y / count / sample.height;
            lastMove = time;
          }
        }
        previous = current;
      }
      centerX += (focusX - centerX) * 0.13;
      centerY += (focusY - centerY) * 0.13;
      scale += ((time - lastMove < 1.35 ? 1.65 : 1) - scale) * 0.11;
      const w = video.videoWidth / scale;
      const h = video.videoHeight / scale;
      const x = Math.max(0, Math.min(video.videoWidth - w, centerX * video.videoWidth - w / 2));
      const y = Math.max(0, Math.min(video.videoHeight - h, centerY * video.videoHeight - h / 2));
      ctx.drawImage(video, x, y, w, h, 0, 0, ctx.canvas.width, ctx.canvas.height);
    };
  }

  function fit(ctx, video, opacity) {
    const { width, height } = ctx.canvas;
    const scale = Math.min(width / video.videoWidth, height / video.videoHeight);
    const w = video.videoWidth * scale;
    const h = video.videoHeight * scale;
    ctx.fillStyle = '#111421';
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = opacity;
    ctx.drawImage(video, (width - w) / 2, (height - h) / 2, w, h);
    ctx.globalAlpha = 1;
  }

  async function editVideo(files, target, options = {}, progress = () => {}) {
    const { signal } = options;
    check(signal);
    if (!['join', 'speed', 'reverse', 'music', 'blur', 'trimquiet', 'zoom', 'promo', 'captions'].includes(target)) {
      throw new Error('暂不支持这种视频编辑方式');
    }
    const join = target === 'join';
    if (join && (files.length < 2 || files.length > 8)) throw new Error('请选择 2 至 8 个视频进行合并');
    if (!join && files.length !== 1) throw new Error('此操作每次处理一个视频');
    if (target === 'music' && !options.music) throw new Error('请先选择背景音乐');
    const speed = target === 'speed' ? Number(options.speed) : 1;
    if (!(speed >= 0.5 && speed <= 4)) throw new Error('播放速度应在 0.5 到 4 倍之间');
    const session = mediaSession(signal);
    let scene;
    try {
      const videos = [];
      for (const file of files) {
        progress('正在读取视频 ' + (videos.length + 1) + ' / ' + files.length);
        videos.push(await session.load(file, 'video'));
      }
      const first = videos[0];
      const start = join ? 0 : Number(options.start ?? 0);
      const end = join ? first.duration : Number(options.end ?? first.duration);
      if (!(start >= 0 && start < end && end <= first.duration + 0.001)) {
        throw new Error('请检查视频起止时间，终点不能超出视频时长');
      }
      const canvas = outputCanvas(first, target);
      if (target === 'captions' && !options.cues?.some(cue => cue.end > start && cue.start < end)) {
        throw new Error('所选片段没有对应字幕，请核对 SRT 文件和起止时间');
      }
      const base = join ? 'convertkit' : files[0].name.replace(/\.[^.]+$/, '');
      const result = blob => ({ blob, filename: base + '-' + target + '.' + blob.type.split('/')[1] });
      if (target === 'reverse') return result(await reverseVideo(first, canvas, start, end, signal, progress));

      const ctx = canvas.getContext('2d');
      const blur = target === 'blur' ? mosaic(canvas, options.rect) : null;
      const zoom = target === 'zoom' ? changeZoom(first) : null;
      let ranges = videos.map(video => ({ video, start, end: join ? video.duration : end }));
      if (target === 'trimquiet') {
        progress('正在查找无声停顿…');
        const segments = await findSpeech(files[0], first.duration, start, end, signal);
        ranges = segments.map(range => ({ ...range, video: first }));
      }
      const total = ranges.reduce((sum, range) => sum + range.end - range.start, 0);
      if (total / speed > 600) throw new Error('编辑后的视频不能超过 10 分钟，请缩短片段');
      await seek(first, ranges[0].start || Math.min(0.001, ranges[0].end / 2), signal);
      first.playbackRate = speed;
      if (target === 'promo') {
        progress('正在准备 3D 设备场景…');
        scene = await createPromoScene(first, options);
        scene.draw(ctx, 0);
      }
      let music;
      if (options.music && (target === 'music' || target === 'promo')) {
        music = await session.load(options.music, 'audio');
        music.loop = true;
        session.connect(music, 0.28);
      }
      const volume = music ? 0.72 : 1;
      const levels = videos.map(video => session.connect(video, join ? 0 : volume));
      await prepareRecorder(signal, progress);
      const audioTrack = await session.play(...(music ? [first, music] : [first]));
      let index = 0;
      let offset = 0;
      let switching = false;
      let playError;
      const blob = await record(canvas, audioTrack, () => {
        if (playError) throw playError;
        const { video, start: from, end: to } = ranges[index];
        if (video.error || music?.error) throw new Error('播放中断，请检查视频或音频文件');
        if (switching) return offset / total;
        const length = to - from;
        const elapsed = Math.max(0, Math.min(length, video.currentTime - from));
        const t = elapsed / length;
        if (scene) scene.draw(ctx, t);
        else if (zoom) zoom(ctx);
        else {
          const fade = join ? Math.min(1, Math.min(elapsed, length - elapsed) / Math.min(0.35, length / 4)) : 1;
          if (join) levels[index].value = fade;
          fit(ctx, video, fade);
          blur?.(ctx);
          if (target === 'captions') drawStudioCue(ctx, options.cues, video.currentTime);
        }
        if (video.ended || elapsed >= length) {
          video.pause();
          if (index + 1 === ranges.length) {
            music?.pause();
            return 1;
          }
          offset += length;
          index++;
          switching = true;
          const next = ranges[index];
          seek(next.video, next.start, signal).then(() => session.play(next.video)).then(() => {
            switching = false;
          }).catch(error => { playError = error; });
          return offset / total;
        }
        return (offset + elapsed) / total;
      }, signal, progress);
      return result(blob);
    } finally {
      scene?.dispose();
      await session.close();
    }
  }

  Object.assign(globalThis, { editVideo, recordSoundtrack, resolveMediaDuration });
})();
