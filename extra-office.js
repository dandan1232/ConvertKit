async function convertExtraOffice(files, target, options = {}, progress = () => {}) {
  if (files.length !== 1) throw new Error('请逐个处理文件');
  const file = files[0];
  const base = file.name.replace(/\.[^.]+$/, '') || 'convertkit';
  const signal = options.signal || new AbortController().signal;
  const update = message => {
    signal.throwIfAborted();
    progress(message);
  };
  try {
    let result;
    if (target === 'cleanmeta') {
      const extension = file.name.match(/\.(jpe?g|png|webp)$/i)?.[1].toLowerCase();
      if (!extension) throw new Error('请选择 JPG、PNG 或 WebP 图片');
      update('正在重新生成不含原始拍摄信息的图片...');
      const { blob } = await convertImages([file], extension === 'jpeg' ? 'jpg' : extension);
      result = { blob, filename: base + '-clean.' + extension };
    } else if (target === 'scan') {
      update('正在定位纸张四角...');
      const blob = await withImageSource(file, image => scanOfficePage(image, options.corners, update));
      result = { blob, filename: base + '-scan.png' };
    } else if (target === 'certificates') {
      const blob = await createCertificates(file, options, update);
      result = { blob, filename: base + '-certificates.pdf' };
    } else {
      throw new Error('暂不支持此转换');
    }
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted) throw new DOMException('已取消文档转换', 'AbortError');
    if (/[\u4e00-\u9fff]/.test(error?.message)) throw error;
    throw new Error('转换失败，请检查图片和文档是否完整');
  }
}

async function detectScanCorners(file) {
  return withImageSource(file, findPaperCorners);
}

function scanLuminance(image, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const ctx = scaleImageSource(image, scale, true);
  const { width, height } = ctx.canvas;
  const rgba = ctx.getImageData(0, 0, width, height).data;
  ctx.canvas.width = 0;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2]) >> 8;
  }
  return { width, height, gray };
}

// 用边缘的亮度估计桌面颜色，取最大的连续亮区，排除孤立高光和零散杂物。
function findPaperCorners(image) {
  const { width, height, gray } = scanLuminance(image, 480);
  if (width < 24 || height < 24) return null;
  const edge = [];
  const histogram = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) {
    const x = i % width;
    if (x < 2 || x >= width - 2 || i < width * 2 || i >= gray.length - width * 2) edge.push(gray[i]);
    histogram[gray[i]]++;
  }
  edge.sort((a, b) => a - b);
  const background = edge[Math.floor(edge.length / 2)];
  let bright = 255;
  let samples = 0;
  while (bright > 0 && (samples += histogram[bright]) < gray.length * 0.08) bright--;
  if (bright < 105 || bright - background < 30) return null;
  const threshold = background + (bright - background) * 0.45;
  const queue = new Int32Array(gray.length);
  let largest = 0;
  let corners;
  for (let start = 0; start < gray.length; start++) {
    if (gray[start] < threshold) continue;
    let count = 0;
    const add = i => {
      if (gray[i] >= threshold) {
        queue[count++] = i;
        gray[i] = 0;
      }
    };
    add(start);
    const extremes = [-Infinity, -Infinity, -Infinity, -Infinity];
    const points = [];
    for (let j = 0; j < count; j++) {
      const i = queue[j];
      const x = i % width;
      const y = Math.floor(i / width);
      const scores = [-x - y, x - y, x + y, y - x];
      for (let k = 0; k < 4; k++) {
        if (scores[k] > extremes[k]) {
          extremes[k] = scores[k];
          points[k] = { x, y };
        }
      }
      if (x) add(i - 1);
      if (x + 1 < width) add(i + 1);
      if (y) add(i - width);
      if (y + 1 < height) add(i + width);
    }
    if (count > largest) {
      largest = count;
      corners = points;
    }
  }
  if (largest < gray.length * 0.12) return null;
  const area = corners.reduce((sum, p, i) => {
    const q = corners[(i + 1) % 4];
    return sum + p.x * q.y - p.y * q.x;
  }, 0) / 2;
  const clipped = corners.filter(p => !p.x || !p.y || p.x === width - 1 || p.y === height - 1);
  if (clipped.length > 1 || largest < area * 0.55 || largest > area * 1.1) return null;
  return corners.map(p => ({
    x: Math.round(p.x * 1000 / (width - 1)) / 10,
    y: Math.round(p.y * 1000 / (height - 1)) / 10
  }));
}

function scanGeometry(points, width, height) {
  const invalid = new Error('请按左上、右上、右下、左下的顺序选择纸张四角，坐标范围为 0 到 100');
  if (!Array.isArray(points) || points.length !== 4) throw invalid;
  const corners = points.map(({ x, y }) => {
    if (![x, y].every(v => Number.isFinite(v) && v >= 0 && v <= 100)) throw invalid;
    return { x: x * (width - 1) / 100, y: y * (height - 1) / 100 };
  });
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4], c = corners[(i + 2) % 4];
    if ((b.x - a.x) * (c.y - b.y) - (c.x - b.x) * (b.y - a.y) <= 0) throw invalid;
  }
  const [a, b, c, d] = corners;
  const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  const w = 1 + Math.round(Math.max(distance(a, b), distance(d, c)));
  const h = 1 + Math.round(Math.max(distance(a, d), distance(b, c)));
  if (w < 8 || h < 8) throw invalid;
  // 单位正方形映射到原稿四边形的透视矩阵。
  const dx = a.x - b.x + c.x - d.x, dy = a.y - b.y + c.y - d.y;
  const det = (b.x - c.x) * (d.y - c.y) - (d.x - c.x) * (b.y - c.y);
  const g = (dx * (d.y - c.y) - dy * (d.x - c.x)) / det;
  const k = (dy * (b.x - c.x) - dx * (b.y - c.y)) / det;
  return { w, h, g, k, ax: b.x * (1 + g) - a.x, ay: b.y * (1 + g) - a.y,
    bx: d.x * (1 + k) - a.x, by: d.y * (1 + k) - a.y, x: a.x, y: a.y };
}

function sampleScanGray(data, width, height, x, y) {
  x = Math.max(0, Math.min(x, width - 1));
  y = Math.max(0, Math.min(y, height - 1));
  const i = Math.floor(x), j = Math.floor(y);
  const next = Math.min(i + 1, width - 1);
  const top = j * width, bottom = Math.min(j + 1, height - 1) * width;
  const u = x - i, v = y - j;
  return (data[top + i] * (1 - u) + data[top + next] * u) * (1 - v)
    + (data[bottom + i] * (1 - u) + data[bottom + next] * u) * v;
}

async function scanOfficePage(image, corners, update) {
  const points = corners ?? findPaperCorners(image);
  if (!points) throw new Error('未检测到完整的纸张四角，请手动指定四角或换用深色背景重拍');
  const { width, height, gray } = scanLuminance(image, 2800);
  const m = scanGeometry(points, width, height);
  const { w, h } = m;
  const ctx = imageSurface(w, h);
  try {
    const pixels = ctx.createImageData(w, h);
    const rgba = pixels.data;
    const tile = Math.max(12, Math.round(Math.min(w, h) / 25));
    const columns = Math.ceil(w / tile), rows = Math.ceil(h / tile);
    const light = new Uint8Array(columns * rows);
    // 逆向采样，避免倾斜边缘出现空洞。同时估计每个小区域的纸张亮度。
    for (let y = 0; y < h; y++) {
      if (y % 256 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
        update('正在校正透视 ' + Math.round(100 * y / h) + '%');
      }
      const v = y / (h - 1);
      for (let x = 0; x < w; x++) {
        const u = x / (w - 1);
        const z = m.g * u + m.k * v + 1;
        const value = sampleScanGray(gray, width, height,
          (m.ax * u + m.bx * v + m.x) / z, (m.ay * u + m.by * v + m.y) / z);
        rgba[(y * w + x) * 4] = value;
        const index = Math.floor(y / tile) * columns + Math.floor(x / tile);
        light[index] = Math.max(light[index], value);
      }
    }
    update('正在减轻阴影并增强文字对比度...');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const ref = sampleScanGray(light, columns, rows, x / tile - 0.5, y / tile - 0.5);
        rgba[i] = rgba[i + 1] = rgba[i + 2] = (rgba[i] - 18) * 270 / (Math.max(135, ref) - 18);
        rgba[i + 3] = 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    return await imageCanvasBlob(ctx.canvas, 'image/png');
  } finally {
    ctx.canvas.width = 0;
  }
}

async function createCertificates(file, options, update) {
  if (!options.template) throw new Error('请选择一张证书背景图');
  const x = Number(options.x ?? 50) / 100;
  const y = Number(options.y ?? 50) / 100;
  const size = Number(options.size ?? 6) / 100;
  if (![x, y].every(v => v > 0 && v < 1) || !(size > 0 && size <= 1)) {
    throw new Error('姓名中心需在背景图内，字号百分比应大于 0 且不超过 100');
  }
  const { blob } = await convertOffice([file], 'json', { signal: options.signal }, update);
  const records = JSON.parse(await blob.text());
  if (!records.length) throw new Error('表格中只有标题行，请在下方填写姓名');
  const column = options.column?.trim() || Object.keys(records[0])[0];
  if (!Object.hasOwn(records[0], column)) throw new Error('首张工作表找不到“' + column + '”列，请核对第一行标题');
  const names = records.map(record => String(record[column] ?? '').trim()).filter(Boolean);
  if (!names.length) throw new Error('所选列没有可用姓名');
  const { PDFDocument } = await loadPdfToolLibrary();
  const output = await PDFDocument.create();
  update('正在准备证书背景...');
  const template = await withImageSource(options.template, async image => {
    const ctx = scaleImageSource(image, Math.min(1, 3000 / Math.max(image.width, image.height)), true);
    try {
      const jpg = await imageCanvasBlob(ctx.canvas, 'image/jpeg', 0.96);
      return output.embedJpg(await jpg.arrayBuffer());
    } finally {
      ctx.canvas.width = 0;
    }
  });
  const { width, height } = template.scaleToFit(842, 842);
  const font = Math.round(2000 * size);
  const scale = width / 2000;
  const room = Math.floor(Math.min(x, 1 - x) * 4000);
  const lineHeight = Math.ceil(font * 1.4);
  if (!font || room < font || lineHeight * scale > 2 * Math.min(y, 1 - y) * height) {
    throw new Error('姓名超出了背景范围，请调整位置或减小字号');
  }
  // 背景只嵌入一次。用系统字体生成透明姓名图层，无需上传姓名或下载字体。
  const ctx = imageSurface(room, lineHeight);
  ctx.font = 'bold ' + font + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillStyle = '#162033';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  try {
    for (const [index, name] of names.entries()) {
      update('正在生成第 ' + (index + 1) + ' / ' + names.length + ' 张证书');
      ctx.clearRect(0, 0, room, lineHeight);
      ctx.fillText(name, room / 2, lineHeight / 2, room - 2);
      const png = await imageCanvasBlob(ctx.canvas, 'image/png');
      const label = await output.embedPng(await png.arrayBuffer());
      const page = output.addPage([width, height]);
      page.drawImage(template, { width, height });
      page.drawImage(label, {
        x: x * width - room * scale / 2, y: (1 - y) * height - lineHeight * scale / 2,
        width: room * scale, height: lineHeight * scale
      });
      await label.embed();
    }
  } finally {
    ctx.canvas.width = 0;
  }
  return savePdfToolDocument(output);
}

const scanPanel = (() => {
  const surface = document.getElementById('scan-surface');
  const canvas = document.getElementById('scan-canvas');
  const hint = document.getElementById('scan-hint');
  const ctx = canvas.getContext('2d');
  const labels = ['左上角', '右上角', '右下角', '左下角'];
  let current = null;
  let revision = 0;
  let source, points, drag;

  function paint() {
    const { width, height } = canvas;
    ctx.drawImage(source, 0, 0);
    const outline = new Path2D();
    points.forEach(({ x, y }, i) => {
      const button = buttons[i];
      button.style.left = x + '%';
      button.style.top = y + '%';
      button.setAttribute('aria-label', labels[i] + '，横向 ' + x + '%，纵向 ' + y + '%');
      outline.lineTo(width * x / 100, height * y / 100);
    });
    outline.closePath();
    const outside = new Path2D(outline);
    outside.rect(0, 0, width, height);
    ctx.fillStyle = 'rgba(12, 24, 46, 0.54)';
    ctx.fill(outside, 'evenodd');
    ctx.lineJoin = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#12304c';
    ctx.stroke(outline);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#80e3ff';
    ctx.stroke(outline);
  }

  function move(index, x, y) {
    const clamp = value => Math.max(0, Math.min(100, Math.round(value * 10) / 10));
    const next = points.slice();
    next[index] = { x: clamp(x), y: clamp(y) };
    try {
      scanGeometry(next, canvas.width, canvas.height);
    } catch {
      return; // 保留上一次有效的位置，避免手柄越过相邻边。
    }
    points = next;
    paint();
  }

  const buttons = labels.map((label, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-describedby', 'scan-hint');
    button.addEventListener('pointerdown', event => {
      if (!points || event.button !== 0 || drag || button.matches(':disabled')) return;
      button.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, start: points[index] };
    });
    button.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId || button.matches(':disabled')) return;
      const rect = canvas.getBoundingClientRect();
      move(index, drag.start.x + (event.clientX - drag.x) * 100 / rect.width,
        drag.start.y + (event.clientY - drag.y) * 100 / rect.height);
    });
    button.addEventListener('lostpointercapture', event => {
      if (drag?.id === event.pointerId) drag = null;
    });
    button.addEventListener('keydown', event => {
      const direction = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
      if (!direction || !points) return;
      event.preventDefault();
      const step = event.shiftKey ? 2 : 0.5;
      move(index, points[index].x + direction[0] * step, points[index].y + direction[1] * step);
    });
    surface.append(button);
    return button;
  });

  async function update(file) {
    if (current === file) return;
    current = file;
    const request = ++revision;
    surface.hidden = true;
    if (source) source.width = 0;
    canvas.width = 0;
    source = points = drag = null;
    hint.textContent = file ? '正在定位纸张四角...' : '';
    if (!file) return;
    try {
      await withImageSource(file, image => {
        if (request !== revision) return;
        source = scaleImageSource(image, 1024 / Math.max(image.width, image.height), true).canvas;
        canvas.width = source.width;
        canvas.height = source.height;
        const detected = findPaperCorners(image);
        points = detected || [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
        hint.textContent = (detected ? '已标出纸张范围。' : '未检测到完整纸张，默认保留整张图。')
          + '拖动四角调整范围，或选中角点后用方向键微调。';
        paint();
        surface.hidden = false;
      });
    } catch (error) {
      if (request !== revision) return;
      points = null;
      hint.textContent = error.message;
    }
  }

  return { update, corners: () => points?.map(point => ({ ...point })) ?? null };
})();
