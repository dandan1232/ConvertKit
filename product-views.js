async function makeSpinPage(files, signal, progress) {
  if (files.length < 2 || files.length > 72) throw new Error('商品展示需要按拍摄顺序选择 2 至 72 张图片');
  const frames = [];
  for (const [i, file] of files.entries()) {
    signal?.throwIfAborted();
    progress?.('正在处理第 ' + (i + 1) + ' / ' + files.length + ' 张商品图');
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const starts = (offset, bytes) => bytes.every((byte, k) => header[offset + k] === byte);
    const jpeg = starts(0, [255, 216, 255]);
    const png = starts(0, [137, 80, 78, 71, 13, 10, 26, 10]);
    const webp = starts(0, [82, 73, 70, 70]) && starts(8, [87, 69, 66, 80]);
    if (!jpeg && !png && !webp) throw new Error('第 ' + (i + 1) + ' 张不是有效的 JPG、PNG 或 WebP 图片');
    const frame = await withImageSource(file, image => {
      const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
      const canvas = scaleImageSource(image, scale).canvas;
      try {
        return canvas.toDataURL('image/webp', 0.9);
      } finally {
        canvas.width = 0;
      }
    });
    // 只将浏览器重新编码的像素写入 HTML，不嵌入原文件名、元数据或自定义标记。
    if (!/^data:image\/(webp|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(frame)) throw new Error('商品图片编码失败');
    frames.push(frame);
  }
  signal?.throwIfAborted();
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>360° 商品展示</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f0f3fa;color:#18233d;font:16px system-ui,sans-serif}
main{width:min(960px,100%);margin:auto;padding:clamp(12px,3vw,32px)}
header,nav{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{margin-bottom:16px;font-variant-numeric:tabular-nums}
h1{font-size:clamp(20px,4vw,28px);margin:0}
strong{color:#164cce}
img{display:block;width:100%;height:min(65vh,720px);object-fit:contain;background:white;border:1px solid #d4dcea;border-radius:18px;touch-action:pan-y;user-select:none;cursor:grab}
img:active{cursor:grabbing}
nav{margin-top:18px;gap:8px}
button{min-height:46px;min-width:46px;font:inherit;font-weight:650;color:inherit;border:1px solid #c6cfdf;border-radius:12px;background:white;cursor:pointer}
#play{background:#174bc9;color:white;border-color:#174bc9;padding:0 18px}
input{flex:1;min-width:36px;width:100%;height:40px;accent-color:#174bc9}
:focus-visible{outline:3px solid #cc5700;outline-offset:3px}
p{color:#485675;text-align:center;font-size:14px;line-height:1.6}
</style>
</head>
<body>
<main>
<header><h1><strong>360°</strong> 商品展示</h1><span id="number"></span></header>
<img id="view" alt="商品图片" draggable="false" tabindex="0" aria-describedby="help">
<nav aria-label="浏览商品角度">
  <button id="play" type="button">播放</button>
  <button id="prev" type="button" aria-label="上一张">←</button>
  <input id="position" aria-label="展示角度" type="range" min="0" value="0">
  <button id="next" type="button" aria-label="下一张">→</button>
</nav>
<p id="help">左右拖动图片或按方向键旋转，空格键播放或暂停。</p>
</main>
<script>
const frames = ${JSON.stringify(frames)};
const view = document.getElementById('view');
const number = document.getElementById('number');
const position = document.getElementById('position');
const play = document.getElementById('play');
let index = 0;
let timer;
let drag;
position.max = frames.length - 1;
function show(n) {
  index = (n % frames.length + frames.length) % frames.length;
  view.src = frames[index];
  position.value = index;
  number.textContent = (index + 1) + ' / ' + frames.length;
  view.alt = '商品图片 ' + number.textContent;
}
function pause() {
  clearInterval(timer);
  timer = null;
  play.textContent = '播放';
}
function toggle() {
  if (timer) return pause();
  timer = setInterval(() => show(index + 1), Math.min(600, 5700 / frames.length));
  play.textContent = '暂停';
}
function step(n) { pause(); show(index + n); }
play.onclick = toggle;
document.getElementById('prev').onclick = () => step(-1);
document.getElementById('next').onclick = () => step(1);
position.oninput = () => { pause(); show(position.valueAsNumber); };
document.onvisibilitychange = () => { if (document.hidden) pause(); };
document.onkeydown = e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 'ArrowRight') step(1);
  else if (e.key === ' ' && e.target.tagName !== 'BUTTON') toggle();
  else return;
  e.preventDefault();
};
view.onpointerdown = e => {
  if (!e.isPrimary || e.button !== 0) return;
  pause();
  view.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, index };
};
view.onpointermove = e => {
  if (!drag || !e.isPrimary) return;
  const stride = Math.max(6, view.clientWidth / Math.max(6, frames.length));
  show(drag.index + Math.round((drag.x - e.clientX) / stride));
};
view.onlostpointercapture = () => { drag = null; };
show(0);
</script>
</body>
</html>`;
  return new Blob([html], { type: 'text/html' });
}

async function createTerrainScene(file) {
  const three = await loadModelModule('build/three.module.js');
  const model = await withImageSource(file, image => terrainFromImage(three, image));
  const rotation = { yaw: -0.47, pitch: 0.58, zoom: 1 };
  const stage = createCreativeStage(three, model, (ctx, t, pivot, camera) => {
    pivot.rotation.set(rotation.pitch, rotation.yaw, 0);
    camera.position.z = 18;
    camera.zoom = rotation.zoom;
    drawModelBackdrop(ctx, 420);
  });
  return {
    ...bindExhibit(stage, rotation),
    async exportGlb() {
      const { GLTFExporter } = await loadModelModule('examples/jsm/exporters/GLTFExporter.js');
      // 只导出地形，交互视角、预览灯光和背景不写入模型。
      const data = await new GLTFExporter().parseAsync(model, { binary: true });
      return new Blob([data], { type: 'model/gltf-binary' });
    }
  };
}

function terrainFromImage(three, image) {
  const longest = Math.max(image.width, image.height);
  const cols = Math.max(2, Math.round(image.width * 180 / longest));
  const rows = Math.max(2, Math.round(image.height * 180 / longest));
  const ctx = imageSurface(cols, rows);
  ctx.drawImage(image, 0, 0, cols, rows);
  const pixels = ctx.getImageData(0, 0, cols, rows).data;
  const positions = [];
  const colors = [];
  const faces = [];
  const levels = [
    [0, 0x143a6d], [0.13, 0x137f9b], [0.2, 0x4bb3b0], [0.235, 0xead79d],
    [0.29, 0x9abc68], [0.46, 0x407d51], [0.6, 0x24534c], [0.74, 0x8b8471],
    [0.85, 0xb4b6b4], [0.93, 0xf5fafc], [1, 0xffffff]
  ].map(([height, color]) => [height, new three.Color(color)]);
  const tint = new three.Color();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      const p = 4 * i;
      const light = Math.min(1, (pixels[p] * 0.2126 + pixels[p + 1] * 0.7152 + pixels[p + 2] * 0.0722) * pixels[p + 3] / 65025);
      const upper = levels.findIndex(([height], index) => index && height >= light);
      const [low, a] = levels[upper - 1];
      const [high, b] = levels[upper];
      tint.copy(a).lerp(b, (light - low) / (high - low));
      colors.push(tint.r, tint.g, tint.b);
      positions.push(x / (cols - 1) * 6.4 * image.width / longest, 0.38 + light * 2, y / (rows - 1) * 6.4 * image.height / longest);
      if (x && y) faces.push(i - cols - 1, i - 1, i, i - cols - 1, i, i - cols);
    }
  }

  // 地形外缘另建一圈顶点，使垂直岩壁与山脊的法线互不干扰。
  const rim = [];
  for (let x = 0; x < cols - 1; x++) rim.push(x);
  for (let y = 0; y < rows - 1; y++) rim.push(y * cols + cols - 1);
  for (let x = cols - 1; x > 0; x--) rim.push((rows - 1) * cols + x);
  for (let y = rows - 1; y > 0; y--) rim.push(y * cols);
  const center = positions.length / 3;
  positions.push(3.2 * image.width / longest, 0, 3.2 * image.height / longest);
  colors.push(0.025, 0.031, 0.045);
  const stone = [0xb8a582, 0x685a50, 0x344055, 0x253042].map(color => new three.Color(color));
  rim.forEach((i, edge) => {
    const x = positions[3 * i];
    const y = positions[3 * i + 1];
    const z = positions[3 * i + 2];
    const a = center + 1 + edge * 4;
    const b = center + 1 + (edge + 1) % rim.length * 4;
    positions.push(x, y, z, x, 0.16 + y * 0.3, z, x, 0.13, z, x, 0, z);
    for (const color of stone) colors.push(color.r, color.g, color.b);
    for (let j = 0; j < 3; j++) faces.push(a + j, b + j, b + j + 1, a + j, b + j + 1, a + j + 1);
    faces.push(center, a + 3, b + 3);
  });
  const geometry = new three.BufferGeometry();
  geometry.setAttribute('position', new three.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new three.Float32BufferAttribute(colors, 3));
  geometry.setIndex(faces);
  geometry.center();
  geometry.computeVertexNormals();
  const model = new three.Mesh(geometry, new three.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }));
  model.name = '地形';
  return model;
}
