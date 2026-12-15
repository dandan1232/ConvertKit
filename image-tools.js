// 一次只解码一张原图。拼图先量尺寸，再按顺序绘制，避免同时保留整批像素。
async function withImageSource(file, useImage) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('无法读取“' + file.name + '”，图片可能已损坏或格式不支持'));
      image.src = url;
    });
    if (!image.width || !image.height || image.width * image.height > 64000000) {
      throw new Error('“' + file.name + '”尺寸无效或超过 6400 万像素，请先缩小原图');
    }
    return await useImage(image);
  } finally {
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

function imageSurface(width, height, white = false) {
  if (width > 32767 || height > 32767 || width * height > 32000000) {
    throw new Error('输出图片太大，请调小最大宽度或减少图片数量');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布，请缩小图片后重试');
  ctx.imageSmoothingQuality = 'high';
  if (white) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
  }
  return ctx;
}

function scaleImageSource(image, scale, white) {
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const ctx = imageSurface(width, height, white);
  ctx.drawImage(image, 0, 0, width, height);
  return ctx;
}

async function loadMediaImage(file) {
  return withImageSource(file, image => {
    const scale = Math.min(1, 1920 / Math.max(image.width, image.height));
    return scaleImageSource(image, scale).canvas;
  });
}

function drawImageWatermark(ctx, text) {
  if (!text) return;
  const { width, height } = ctx.canvas;
  const size = Math.max(1, Math.min(width / 22, height / 12));
  const args = [text, width - size * 0.6, height - size * 0.6, width - size * 1.2];
  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.font = 'bold ' + size + 'px sans-serif';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1, size / 9);
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.strokeText(...args);
  ctx.fillText(...args);
  ctx.restore();
}

function imageCanvasBlob(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob?.size) reject(new Error('无法生成图片，请调小最大宽度后重试'));
      else if (blob.type !== mime) reject(new Error('当前浏览器不支持导出 ' + mime.split('/')[1].toUpperCase()));
      else resolve(blob);
    }, mime, quality);
  });
}

async function encodeSizedImage(image, target, width, watermark, kb) {
  const mime = target === 'jpg' ? 'image/jpeg' : 'image/' + target;
  const limit = target === 'png' ? 0 : kb * 1024;
  let scale = Math.min(1, (width || image.width) / image.width);
  for (;;) {
    const ctx = scaleImageSource(image, scale, target === 'jpg');
    const canvas = ctx.canvas;
    try {
      drawImageWatermark(ctx, watermark);
      const encode = quality => imageCanvasBlob(canvas, mime, quality);
      const normal = await encode(0.92);
      if (!limit || normal.size <= limit) return normal;

      // 先保留尺寸调整质量，过大时才缩小像素，再从原图重绘，避免反复压缩。
      let low = 0.4;
      let high = 0.92;
      let best = await encode(low);
      if (best.size > limit) {
        if (canvas.width === 1 && canvas.height === 1) throw new Error('目标体积太小，请提高目标 KB 数');
        scale *= Math.min(0.85, Math.sqrt(limit / best.size) * 0.92);
        continue;
      }
      for (let step = 0; step < 6; step++) {
        const mid = (low + high) / 2;
        const candidate = await encode(mid);
        if (candidate.size <= limit) {
          best = candidate;
          low = mid;
        } else {
          high = mid;
        }
      }
      return best;
    } finally {
      canvas.width = 0;
    }
  }
}

async function composeImageFiles(files, target, width, watermark) {
  if (files.length < 2) throw new Error('请至少选择两张图片');
  const grid = target === 'collage';
  const heights = [];
  let height;
  if (grid) {
    if (files.length > 9) throw new Error('九宫格最多支持 9 张图片，请减少图片数量');
    if (width && width < 3) throw new Error('九宫格的最大宽度至少为 3 像素');
    width = height = width || 1536;
  } else {
    const sizes = [];
    for (const file of files) {
      sizes.push(await withImageSource(file, image => ({ width: image.width, height: image.height })));
    }
    const widest = Math.max(...sizes.map(size => size.width));
    width = Math.min(width || widest, widest);
    for (const size of sizes) heights.push(Math.max(1, Math.round(size.height * width / size.width)));
    height = heights.reduce((sum, value) => sum + value, 0);
  }
  const ctx = imageSurface(width, height, grid);
  try {
    let y = 0;
    for (const [index, file] of files.entries()) {
      await withImageSource(file, image => {
        if (grid) {
          const side = Math.min(image.width, image.height);
          const edge = i => Math.round(width * i / 3);
          const column = index % 3;
          const row = Math.floor(index / 3);
          const left = edge(column);
          const top = edge(row);
          ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side,
            left, top, edge(column + 1) - left, edge(row + 1) - top);
        } else {
          ctx.drawImage(image, 0, y, width, heights[index]);
          y += heights[index];
        }
      });
    }
    drawImageWatermark(ctx, watermark);
    return await imageCanvasBlob(ctx.canvas, 'image/png');
  } finally {
    ctx.canvas.width = 0;
  }
}

async function longImagePdf(image, width, watermark) {
  // 与 imagesToPdf 的 A4 打印区域保持一致。末页补白，以免被旋转、放大或居中。
  const { PageSizes } = await loadPdfToolLibrary();
  const [a4Width, a4Height] = PageSizes.A4;
  const rows = Math.floor(image.width * (a4Height - 48) / (a4Width - 48));
  if (Math.ceil(image.height / rows) > 100) throw new Error('单张长图分页超过 100 页，请先分段');
  const pageWidth = Math.min(image.width, width || 2048, 2048);
  const pageHeight = Math.max(pageWidth + 1, Math.round(rows * pageWidth / image.width));
  const ctx = imageSurface(pageWidth, pageHeight);
  const pages = [];
  try {
    for (let top = 0; top < image.height; top += rows) {
      const remaining = Math.min(rows, image.height - top);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, pageWidth, pageHeight);
      ctx.drawImage(image, 0, top, image.width, remaining, 0, 0, pageWidth, pageHeight * remaining / rows);
      drawImageWatermark(ctx, watermark);
      const blob = await imageCanvasBlob(ctx.canvas, 'image/jpeg', 0.95);
      pages.push(new File([blob], '第' + (pages.length + 1) + '页.jpg', { type: blob.type }));
    }
  } finally {
    ctx.canvas.width = 0;
  }
  return imagesToPdf(pages);
}

async function imageIconBlob(image) {
  // ICONDIR 后紧跟每个尺寸的 16 字节目录项，256 像素在宽高字段中用 0 表示。
  const sizes = [16, 32, 48, 64, 128, 256];
  const header = new DataView(new ArrayBuffer(6 + sizes.length * 16));
  header.setUint16(2, 1, true);
  header.setUint16(4, sizes.length, true);
  const layers = [];
  let offset = header.byteLength;
  for (const [index, size] of sizes.entries()) {
    const ctx = imageSurface(size, size);
    const scale = size / Math.max(image.width, image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
    const png = await imageCanvasBlob(ctx.canvas, 'image/png');
    layers.push(png);
    const pos = 6 + index * 16;
    header.setUint8(pos, size % 256);
    header.setUint8(pos + 1, size % 256);
    header.setUint16(pos + 4, 1, true);
    header.setUint16(pos + 6, 32, true);
    header.setUint32(pos + 8, png.size, true);
    header.setUint32(pos + 12, offset, true);
    offset += png.size;
  }
  return new Blob([header, ...layers], { type: 'image/x-icon' });
}

async function convertImages(files, target, options = {}) {
  const width = Number(options.width ?? 0);
  const kb = Number(options.kb ?? 0);
  const watermark = String(options.watermark ?? '').trim();
  if (!Number.isSafeInteger(width) || width < 0) throw new Error('最大宽度请输入正整数或留空');
  if (!Number.isSafeInteger(kb) || kb < 0) throw new Error('目标 KB 数请输入正整数或留空');
  if (target === 'stack' || target === 'collage') {
    const blob = await composeImageFiles(files, target, width, watermark);
    return { blob, filename: 'convertkit-' + target + '.png' };
  }
  if (files.length !== 1) throw new Error('请逐个转换图片');
  const base = files[0].name.replace(/\.[^.]+$/, '') || 'convertkit';
  const blob = await withImageSource(files[0], image => {
    if (target === 'ico') return imageIconBlob(image);
    if (target === 'splitpdf') return longImagePdf(image, width, watermark);
    if (['jpg', 'png', 'webp'].includes(target)) return encodeSizedImage(image, target, width, watermark, kb);
    throw new Error('暂不支持此图片格式');
  });
  return { blob, filename: base + (target === 'splitpdf' ? '-pages.pdf' : '.' + target) };
}
