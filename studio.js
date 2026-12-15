const studioTargets = {
  device: { label: '3D 设备图 PNG', model: true, hint: '将截图等比放入设备屏幕。竖图适合手机，横图适合电脑。' },
  logo: { label: 'Logo 旋转视频', model: true, movie: true, hint: '将图片做成旋转的双面徽章。建议使用透明背景的 PNG。' },
  modelpng: { label: '模型预览 / PNG', model: true, hint: '拖动旋转，滚轮缩放，按 Home 复位。导出当前视角。' },
  spin: { label: '360° 旋转视频', model: true, movie: true, hint: '拖动旋转，滚轮缩放。按选定角度旋转一周。' },
  cover: { label: '3D 书封 PNG', hint: '用单张图片或指定一页生成立体书，保留透明背景和阴影。' },
  book: { label: '3D 翻书视频', movie: true, hint: '选择 2 至 13 张图或页面。第一张用作封面，内页依次翻开。' },
  album: { label: '电子相册视频', movie: true, hint: '选择 2 至 24 张图或页面。每张 2 秒，自动淡入淡出。' }
};

// 预览和下载共用同一场景。替换素材、重新排序或改变参数后释放旧场景。
const studioPanel = (() => {
  const panel = document.getElementById('studio');
  const canvas = document.getElementById('studio-canvas');
  const ctx = canvas.getContext('2d');
  const preview = document.getElementById('studio-preview');
  const player = document.getElementById('studio-player');
  const play = document.getElementById('studio-play');
  const seek = document.getElementById('studio-seek');
  const time = document.getElementById('studio-time');
  const hint = document.getElementById('studio-hint');
  const device = document.getElementById('device-type');
  device.addEventListener('change', () => {
    clear();
    hideStatus();
  });
  let scene;
  let request;

  function pause() {
    cancelAnimationFrame(request);
    request = 0;
    play.textContent = '播放';
  }
  function clear() {
    pause();
    scene?.dispose?.();
    scene = null;
    canvas.hidden = player.hidden = true;
    preview.hidden = false;
    canvas.width = 1280;
    seek.value = 0;
  }
  function redraw() {
    if (!scene) return;
    const t = seek.valueAsNumber;
    scene.draw(ctx, scene.duration ? t / scene.duration : 0);
    time.textContent = t.toFixed(1) + ' / ' + (scene.duration || 0) + ' 秒';
  }
  seek.addEventListener('input', () => {
    pause();
    redraw();
  });
  play.addEventListener('click', () => {
    if (!scene?.duration || isConverting) return;
    if (request) return pause();
    const offset = seek.valueAsNumber >= scene.duration ? 0 : seek.valueAsNumber;
    const start = performance.now() - offset * 1000;
    play.textContent = '暂停';
    function tick(now) {
      seek.value = Math.min(scene.duration, (now - start) / 1000);
      try {
        redraw();
      } catch (error) {
        clear();
        showStatus(error.message, 'error');
        return;
      }
      if (seek.valueAsNumber >= scene.duration) pause();
      else request = requestAnimationFrame(tick);
    }
    request = requestAnimationFrame(tick);
  });

  async function run(previewOnly) {
    if (isConverting) return;
    pause();
    const target = targetFormat.value;
    const files = currentFiles.slice();
    await runConversion('正在准备画面...', async signal => {
      if (!scene) {
        try {
          const tool = studioTargets[target];
          if (tool.model) {
            scene = await createModelScene(files[0], target, { device: device.value });
            scene.duration = tool.movie ? 6 : 0;
          } else {
            scene = await createPhotoScene(files, target, pageRangeInput.value, signal);
          }
          signal.throwIfAborted();
          canvas.height = target === 'cover' ? 1440 : 720;
          canvas.dataset.target = target;
          canvas.hidden = false;
          preview.hidden = true;
          player.hidden = !scene.duration;
          seek.max = scene.duration || 1;
          seek.value = 0;
          scene.bind?.(canvas, redraw);
          redraw();
        } catch (error) {
          clear();
          throw error;
        }
      }
      if (previewOnly) return;
      let blob;
      try {
        blob = scene.duration
          ? await exportAnimation(canvas, scene.duration, t => scene.draw(ctx, t), signal, showProgress)
          : await imageCanvasBlob(canvas, 'image/png');
      } finally {
        redraw();
      }
      signal.throwIfAborted();
      const base = files.length > 1 ? 'convertkit' : files[0].name.replace(/\.[^.]+$/, '');
      const filename = base + '-' + target + '.' + blob.type.split('/')[1];
      downloadFile(blob, filename);
      showStatus('✅ 已下载 ' + filename + '（' + formatFileSize(blob.size) + '）', 'success');
    }, true);
  }

  preview.addEventListener('click', () => run(true));
  return {
    run, clear,
    update(target, busy) {
      const tool = studioTargets[target];
      panel.hidden = !tool;
      panel.disabled = busy;
      canvas.inert = busy;
      document.getElementById('device-field').hidden = target !== 'device';
      if (tool) hint.textContent = tool.hint + (tool.movie ? ' 导出无声 MP4 或 WebM，请保持页面在前台。' : '');
    }
  };
})();
