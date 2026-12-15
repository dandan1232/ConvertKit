const editLabels = {
  captions: '把 SRT 字幕加到视频',
  promo: '3D 录屏宣传片', join: '拼接视频', speed: '调整速度', reverse: '倒放视频',
  music: '添加背景音乐', blur: '局部打码', trimquiet: '自动剪停顿', zoom: '自动放大画面'
};

const editorPanel = (() => {
  const panel = document.getElementById('edit-options');
  const video = document.getElementById('video-preview');
  const device = document.getElementById('promo-device');
  const title = document.getElementById('promo-title');
  const music = document.getElementById('edit-music');
  const subtitle = document.getElementById('edit-srt');
  let cues;
  const canvas = document.getElementById('edit-canvas');
  const ctx = canvas.getContext('2d');
  const box = [...document.querySelectorAll('#mask-rect input')];
  const preview = document.getElementById('edit-preview');
  let scene, currentFile, currentTool, frame;
  function options() {
    return {
      speed: Number(document.getElementById('edit-speed').value),
      rect: box.map(el => el.valueAsNumber),
      device: device.value, title: title.value.trim(), music: music.files[0]
    };
  }
  function clear() {
    cancelAnimationFrame(frame);
    scene?.dispose();
    scene = null;
    cues = null;
    preview.hidden = false;
    canvas.hidden = true;
  }
  function draw() {
    cancelAnimationFrame(frame);
    if (canvas.hidden || video.readyState < 2) return;
    const { start, end } = videoPanel.options();
    const progress = (video.currentTime - start) / ((end || video.duration) - start);
    if (scene) {
      scene.draw(ctx, Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0);
    } else if (cues) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      drawStudioCue(ctx, cues, video.currentTime);
    } else {
      const [x, y, w, h] = options().rect;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#10172b99';
      ctx.strokeStyle = '#ffdc49';
      ctx.lineWidth = 3;
      const area = [x, y, w, h].map((n, i) => n * (i % 2 ? canvas.height : canvas.width) / 100);
      ctx.fillRect(...area);
      ctx.strokeRect(...area);
    }
    if (!video.paused) frame = requestAnimationFrame(draw);
  }
  for (const event of ['play', 'seeked', 'pause', 'loadeddata']) video.addEventListener(event, draw);
  document.getElementById('video-options').addEventListener('input', draw);
  for (const id of ['mark-start', 'mark-end']) document.getElementById(id).addEventListener('click', draw);
  panel.addEventListener('input', event => {
    if (event.target === device || event.target === title || event.target === subtitle) clear();
    else draw();
  });
  preview.addEventListener('click', async () => {
    if (video.readyState < 2) {
      showStatus('请先播放原视频，待画面出现后再预览。', 'error');
      return;
    }
    await runConversion('正在准备预览...', async signal => {
      if (currentTool === 'promo') {
        await resolveMediaDuration(video, signal);
        scene = await createPromoScene(video, options());
      }
      if (currentTool === 'captions') cues = await readStudioCues(subtitle.files[0]);
      canvas.height = scene ? 720 : Math.max(1, Math.round(1280 * video.videoHeight / video.videoWidth));
      canvas.hidden = false;
      preview.hidden = true;
      draw();
    });
  });
  return {
    update(file, target, busy) {
      if (currentTool !== target || currentFile !== file) {
        clear();
        if (currentFile !== file) {
          music.value = title.value = subtitle.value = '';
          device.value = 'laptop';
        }
        currentTool = target;
        currentFile = file;
      }
      if (busy) clear();
      updateToolFields('edit-options', target);
    },
    async convert(files, target, signal) {
      const selected = options();
      const settings = { ...videoPanel.options(signal), ...selected };
      if (target === 'captions') settings.cues = await readStudioCues(subtitle.files[0]);
      if (!['music', 'promo'].includes(target)) settings.music = null;
      return editVideo(files, target, settings, showProgress);
    }
  };
})();
