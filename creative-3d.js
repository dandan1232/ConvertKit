// Three.js 负责真实几何、灯光与透视，字幕和背景在同一帧的 2D 画布内合成。
function createCreativeStage(three, model, prepareFrame) {
  const scene = new three.Scene();
  const pivot = new three.Group();
  const camera = new three.PerspectiveCamera(30, 1280 / 720, 0.05, 200);
  pivot.add(model);
  scene.add(pivot);
  let renderer;
  function dispose() {
    disposeModel(scene);
    scene.environment?.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
  }
  try {
    renderer = createModelRenderer(three);
    addModelLights(three, scene);
  } catch (error) {
    dispose();
    throw error;
  }
  function draw(ctx, t = 0) {
    if (renderer.getContext().isContextLost()) throw new Error('3D 渲染中断，请重新生成');
    ctx.save();
    try {
      ctx.scale(ctx.canvas.width / 1280, ctx.canvas.height / 720);
      prepareFrame(ctx, Math.max(0, Math.min(1, t)), pivot, camera);
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      ctx.drawImage(renderer.domElement, 0, 0);
    } finally {
      ctx.restore();
    }
  }
  return { draw, dispose };
}

function creativeEase(t, start, end) {
  const u = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return u * u * (3 - 2 * u);
}

async function createPromoScene(video, options = {}) {
  if (!video.videoWidth || !video.videoHeight) throw new Error('录屏画面尚未准备好');
  const three = await loadModelModule('build/three.module.js');
  const laptop = options.device !== 'phone';
  const title = options.title?.trim() ? layoutPromoCaption(options.title.trim()) : null;
  const model = await buildImageModel(three, video, 'device', laptop ? 'laptop' : 'phone');
  // 围绕屏幕中心旋转，推近时不会把焦点偏到键盘上。
  model.position.sub(model.getObjectByName('display').position);
  return createCreativeStage(three, model, (ctx, t, pivot, camera) => {
    const enter = creativeEase(t, 0, 0.18);
    const leave = creativeEase(t, 0.76, 0.97);
    const close = creativeEase(t, 0.15, 0.36) - leave;
    const caption = 1 - creativeEase(t, 0.14, 0.26) + creativeEase(t, 0.86, 0.98);
    const x = 640 + (title ? (240 - (laptop ? 58 * leave : 0)) * (1 - close) : 0);
    const y = laptop ? 284 + 70 * close : 347;
    const yaw = (-0.44 + 0.24 * enter + 0.27 * leave) * (1 - close) + (t - 0.5) * 0.16 * close;
    pivot.rotation.set((laptop ? 0.22 : 0.1) * (1 - close), yaw, laptop ? 0 : -0.09 * (1 - close));
    camera.position.z = 17;
    const wide = (laptop ? 79 : 90) - 7 * (1 - enter);
    const detail = laptop ? 145 : 107;
    camera.zoom = (wide + (detail - wide) * close) * 17 * Math.tan(Math.PI / 12) / 360;
    camera.setViewOffset(1280, 720, 640 - x, 360 - y, 1280, 720);
    drawPromoBackdrop(ctx, x, t, caption, laptop);
    if (title && caption > 0) drawPromoCaption(ctx, title, caption, enter);
  });
}

function drawPromoBackdrop(ctx, x, t, opacity, laptop) {
  const sky = ctx.createLinearGradient(240 * t, 0, 1240, 620);
  sky.addColorStop(0, '#f9fbff');
  sky.addColorStop(0.6, '#d8e6ff');
  sky.addColorStop(1, '#a8bef5');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1280, 720);
  ctx.save();
  ctx.translate(x, 330);
  ctx.rotate(-0.48 + t * 0.33);
  ctx.strokeStyle = 'rgba(255,255,255,0.72)';
  ctx.lineWidth = 2;
  ctx.globalAlpha = opacity;
  for (const size of [1, 1.16]) {
    ctx.beginPath();
    ctx.ellipse(0, 0, 500 * size, 302 * size, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
  ctx.save();
  ctx.translate(x, 644);
  ctx.scale(laptop ? 360 : 190, 37);
  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shadow.addColorStop(0, 'rgba(20,40,110,0.28)');
  shadow.addColorStop(1, 'rgba(20,40,110,0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function layoutPromoCaption(text) {
  const ctx = document.createElement('canvas').getContext('2d');
  const tokens = text.replace(/\s+/g, ' ').match(/[A-Za-z0-9_-]+|./gu);
  for (let size = 84; size >= 22; size -= 2) {
    ctx.font = '800 ' + size + 'px "Segoe UI", "Microsoft YaHei", sans-serif';
    const lines = [''];
    let overflow = false;
    for (const token of tokens) {
      if (ctx.measureText(token).width > 402) overflow = true;
      if (lines.at(-1) && ctx.measureText(lines.at(-1) + token).width > 402) lines.push('');
      if (lines.at(-1) || token !== ' ') lines[lines.length - 1] += token;
    }
    if (size === 22 || (!overflow && lines.length <= 3 && (lines.length === 1 || lines.at(-1).length > 1))) {
      return { lines, size, font: ctx.font };
    }
  }
}

function drawPromoCaption(ctx, title, opacity, enter) {
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(84 - 26 * (1 - enter), 343 + 12 * (1 - opacity));
  ctx.fillStyle = '#14265e';
  ctx.textBaseline = 'middle';
  const { lines, size, font } = title;
  ctx.font = font;
  const lineHeight = 1.22 * size;
  const top = -(lines.length - 1) * lineHeight / 2;
  lines.forEach((line, i) => ctx.fillText(line.trim(), 0, top + i * lineHeight, 402));
  ctx.fillStyle = '#3458f6';
  ctx.fillRect(2, -top + size * 0.85, 72 + 36 * enter, 8);
  ctx.restore();
}
