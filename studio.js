const studioTargets = {
  photoshoot: { label: '3D 商品摄影棚 ZIP', hint: '拖动调整第一张照片的角度，滚轮缩放，Home 复位。其余六张自动构图。' },
  ranking: { label: '动态排行榜视频', movie: true, hint: '至少需要两个时间点和两个对象。建议先拖动进度条核对排名。' },
  depth: { label: '照片转景深视频', movie: true, hint: '根据照片估计远近，移动相机生成 6 秒循环视频。' },
  spectrum: { label: '音乐频谱视频', movie: true, hint: '按实际声音绘制动画，保留原曲。音频限 128 MB、10 分钟，可选 SRT 歌词。' },
  packaging: { label: '3D 包装样机 PNG', exhibit: true, hint: '将设计稿放在纸盒或易拉罐上。拖动调整展示角度，滚轮缩放。' },
  text3d: { label: '3D 立体字 PNG', exhibit: true, hint: '可直接输入文字，也可使用 TXT 第一行的前 20 个字。拖动调整角度。' },
  gallery: { label: '3D 画廊 / PNG', exhibit: true, hint: '选择 2 至 24 张图片。滑动、滚轮或方向键切换展品，导出当前画面。' },
  explode: { label: '零件拆解视频', exhibit: true, movie: true, hint: '至少需要两个独立的静态零件。拖动调整视角，再观看零件分离和复原。' },
  terrain: { label: '图片转地形 GLB', hint: '用明暗模拟高度，亮处高，暗处低。导出彩色地形模型，预览灯光和视角不会写入文件。' },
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
  const soundtrack = document.getElementById('movie-audio');
  const subtitle = document.getElementById('movie-srt');
  document.getElementById('exhibit-options').addEventListener('input', () => {
    clear();
    hideStatus();
  });
  let cues = [];
  subtitle.addEventListener('change', () => {
    clear();
    hideStatus();
  });
  device.addEventListener('change', () => {
    clear();
    hideStatus();
  });
  let scene;
  let request;
  let audio;
  function track() {
    return targetFormat.value === 'spectrum' ? currentFiles[0] : soundtrack.files[0];
  }
  soundtrack.addEventListener('change', pause);

  function pause() {
    cancelAnimationFrame(request);
    if (audio) {
      audio.pause();
      URL.revokeObjectURL(audio.src);
      audio = null;
    }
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
    drawFrame(scene.duration ? t / scene.duration : 0);
    time.textContent = t.toFixed(1) + ' / ' + Number((scene.duration || 0).toFixed(2)) + ' 秒';
  }
  function drawFrame(t) {
    scene.draw(ctx, t);
    drawStudioCue(ctx, cues, t * scene.duration);
  }
  seek.addEventListener('input', () => {
    pause();
    redraw();
  });
  play.addEventListener('click', () => {
    if (!scene?.duration || isConverting) return;
    if (request) return pause();
    const offset = seek.valueAsNumber >= scene.duration - 0.005 ? 0 : seek.valueAsNumber;
    let start = performance.now() - offset * 1000;
    if (track()) {
      const playing = audio = new Audio(URL.createObjectURL(track()));
      playing.currentTime = offset;
      playing.play().catch(() => {
        if (audio !== playing) return;
        pause();
        showStatus('音频预览失败，请检查文件格式', 'error');
      });
    }
    play.textContent = '暂停';
    function tick(now) {
      // 声音播放时按音轨位置绘制。短配乐播完后，剩余画面仍正常前进。
      if (audio && !audio.ended) start = now - audio.currentTime * 1000;
      const seconds = (now - start) / 1000;
      seek.value = Math.min(scene.duration, seconds);
      try {
        redraw();
      } catch (error) {
        clear();
        showStatus(error.message, 'error');
        return;
      }
      if (seconds >= scene.duration) pause();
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
          cues = tool.movie && subtitle.files[0] ? await readStudioCues(subtitle.files[0]) : [];
          if (target === 'photoshoot') {
            scene = await createProductStudio(files[0], {
              background: document.getElementById('product-background').value,
              lighting: document.getElementById('product-lighting').value
            }, signal, showProgress);
          } else if (target === 'ranking') {
            scene = await createRankingScene(files[0], {
              title: document.getElementById('ranking-title').value.trim(),
              unit: document.getElementById('ranking-unit').value.trim(),
              limit: Number(document.getElementById('ranking-limit').value),
              duration: Number(document.getElementById('ranking-duration').value)
            }, signal, showProgress);
          } else if (target === 'depth') {
            scene = await createDepthScene(files[0], signal, showProgress);
          } else if (target === 'spectrum') {
            scene = await createAudioArt(files[0], {
              cover: document.getElementById('song-cover').files[0],
              title: document.getElementById('song-title').value
            }, signal, showProgress);
          } else if (target === 'terrain') {
            scene = await createTerrainScene(files[0]);
          } else if (tool.exhibit) {
            let text = document.getElementById('letter-text').value.trim();
            if (target === 'text3d' && !text) {
              const first = (await files[0].slice(0, 256).text()).split(/[\r\n]/)[0].trim();
              text = Array.from(first).slice(0, 20).join('');
            }
            scene = await createCreativeScene(files, target, {
              text, material: document.getElementById('letter-material').value,
              packageType: document.getElementById('package-type').value
            });
          } else if (tool.model) {
            scene = await createModelScene(files[0], target, { device: device.value });
            scene.duration = tool.movie ? 6 : 0;
          } else {
            scene = await createPhotoScene(files, target, pageRangeInput.value, signal);
          }
          signal.throwIfAborted();
          canvas.height = target === 'cover' ? 1440 : target === 'photoshoot' ? 1280 : 720;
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
        if (scene.exportZip) blob = await scene.exportZip(signal, showProgress);
        else if (scene.exportGlb) blob = await scene.exportGlb();
        else if (!scene.duration) blob = await imageCanvasBlob(canvas, 'image/png');
        else if (track()) {
          blob = await recordSoundtrack(canvas, scene.duration, drawFrame, track(), signal, showProgress);
        } else blob = await exportAnimation(canvas, scene.duration, drawFrame, signal, showProgress);
      } finally {
        redraw();
      }
      signal.throwIfAborted();
      const base = files.length > 1 ? 'convertkit' : files[0].name.replace(/\.[^.]+$/, '');
      const filename = base + '-' + target + '.' + (scene.exportGlb ? 'glb' : blob.type.split('/')[1]);
      downloadFile(blob, filename);
      showStatus('✅ 已下载 ' + filename + '（' + formatFileSize(blob.size) + '）', 'success');
    }, true);
  }

  preview.addEventListener('click', () => run(true));
  return {
    run, clear,
    update(target, busy) {
      const tool = studioTargets[target];
      if (!currentFiles.length) soundtrack.value = subtitle.value = '';
      document.getElementById('movie-extras').hidden = !tool?.movie;
      document.getElementById('movie-audio-field').hidden = target === 'spectrum';
      document.getElementById('movie-extras-title').textContent = target === 'spectrum' ? '添加歌词字幕' : '添加音乐或字幕';
      panel.hidden = !tool;
      panel.disabled = busy;
      canvas.inert = busy;
      document.getElementById('device-field').hidden = target !== 'device';
      if (tool) hint.textContent = tool.hint + (tool.movie ? ' 导出 MP4 或 WebM，请保持页面在前台。' : '');
    }
  };
})();

function drawStudioCue(ctx, cues, seconds) {
  const cue = cues.find(item => seconds >= item.start && seconds < item.end);
  if (!cue) return;
  const { width, height } = ctx.canvas;
  const font = Math.min(width * 0.05, height * 0.05);
  const maxWidth = width * 0.88;
  ctx.save();
  ctx.font = 'bold ' + font + 'px "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = [cue.text];
  if (ctx.measureText(cue.text).width > maxWidth) {
    const chars = Array.from(cue.text);
    const mid = Math.ceil(chars.length / 2);
    lines.splice(0, 1, chars.slice(0, mid).join(''), chars.slice(mid).join(''));
  }
  const boxWidth = Math.min(maxWidth, Math.max(...lines.map(text => ctx.measureText(text).width))) + font;
  const boxHeight = (lines.length * 1.25 + 0.45) * font;
  const top = height * 0.945 - boxHeight;
  ctx.fillStyle = 'rgba(0,0,0,.72)';
  ctx.fillRect((width - boxWidth) / 2, top, boxWidth, boxHeight);
  ctx.fillStyle = 'white';
  lines.forEach((text, i) => ctx.fillText(text, width / 2, top + font * (0.85 + i * 1.25), maxWidth));
  ctx.restore();
}

async function readStudioCues(file) {
  if (!file) throw new Error('请选择一份 SRT 字幕文件');
  if (file.size > 2 * 1024 * 1024) throw new Error('字幕文件超过 2 MB，请先截取需要的段落');
  const stamp = value => {
    const m = value.match(/^(\d+):(\d\d):(\d\d)[,.](\d{3})$/);
    if (!m || +m[2] > 59 || +m[3] > 59) throw new Error('SRT 时间格式有误');
    return +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000;
  };
  return (await file.text()).trim().replaceAll('\r', '').split(/\n\s*\n/).map(block => {
    const lines = block.split('\n');
    if (/^\d+$/.test(lines[0])) lines.shift();
    const [from, to] = lines.shift().split(/\s*-->\s*/);
    const text = lines.join(' ').trim();
    if (!to || !text) throw new Error('请使用含时间码和正文的 SRT 字幕文件');
    const start = stamp(from), end = stamp(to);
    if (!(end > start)) throw new Error('字幕结束时间应晚于开始时间');
    return { start, end, text };
  });
}
