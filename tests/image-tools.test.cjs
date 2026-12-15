const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { test } = require('node:test');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

async function openImageTools(t) {
  const page = await openConverter(t);
  await page.evaluate(() => {
    window.fixture = async (width, height, paint) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (typeof paint === 'function') paint(ctx);
      else if (paint) {
        ctx.fillStyle = paint;
        ctx.fillRect(0, 0, width, height);
      }
      return new File([await new Promise(resolve => canvas.toBlob(resolve))], '样图.01.png', { type: 'image/png' });
    };
    window.inspectImage = async (blob, coords = []) => {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return {
        size: [canvas.width, canvas.height],
        pixels: coords.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data))
      };
    };
  });
  return page;
}

test('混选 WebP 和 PNG 可批量压缩、拼图和合成 PDF，设置变化清空旧结果', async t => {
  const page = await openImageTools(t);
  await page.evaluate(async () => {
    const data = new DataTransfer();
    const png = await fixture(100, 80, 'orange');
    data.items.add(png);
    const webp = await convertImages([png], 'webp');
    data.items.add(new File([webp.blob], '第二张.webp', { type: webp.blob.type }));
    appendFiles(data.files);
  });
  const target = page.locator('#target-format');
  const run = async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#convert-button').click()]);
    return readDownload(download);
  };
  await target.selectOption('jpg');
  await page.locator('#image-kb').fill('4');
  const zip = await JSZip.loadAsync(await run());
  assert.deepEqual(Object.keys(zip.files), ['样图.01.jpg', '第二张.jpg']);
  assert.equal(await page.locator('#batch-results').isVisible(), true);
  await page.locator('#image-width').fill('50');
  assert.equal(await page.locator('#batch-results').isHidden(), true);
  await target.selectOption('stack');
  const image = await run();
  assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [50, 80]);
  await target.selectOption('pdf');
  assert.equal((await run()).toString('ascii', 0, 4), '%PDF');
});

test('图片互转限制最大宽度，透明区转 JPG 时补白，水印绘制在右下方', async t => {
  const page = await openImageTools(t);
  const result = await page.evaluate(async () => {
    const source = await fixture(800, 400);
    const jpg = await convertImages([source], 'jpg', { width: 300 });
    const webp = await convertImages([source], 'webp', { width: 1200 });
    const converted = new File([webp.blob], webp.filename, { type: webp.blob.type });
    const png = await convertImages([converted], 'png', { watermark: '测试水印' });
    const ctx = (await loadMediaImage(new File([png.blob], png.filename))).getContext('2d');
    return {
      jpg: [jpg.filename, jpg.blob.type, await inspectImage(jpg.blob, [[2, 2]])],
      webp: [webp.filename, webp.blob.type, await inspectImage(webp.blob, [[2, 2]])],
      png: [png.filename, png.blob.type, ctx.getImageData(0, 0, 800, 200).data.some(Boolean),
        ctx.getImageData(400, 200, 400, 200).data.some(Boolean)]
    };
  });
  assert.deepEqual(result.jpg, ['样图.01.jpg', 'image/jpeg', { size: [300, 150], pixels: [[255, 255, 255, 255]] }]);
  assert.deepEqual(result.webp, ['样图.01.webp', 'image/webp', { size: [800, 400], pixels: [[0, 0, 0, 0]] }]);
  assert.deepEqual(result.png, ['样图.01.png', 'image/png', false, true]);
});

test('照片按目标 KB 压缩，输出可解码，媒体画布最长边不超过 1920', async t => {
  const page = await openImageTools(t);
  const result = await page.evaluate(async () => {
    const image = await fixture(400, 400, ctx => {
      const noise = ctx.createImageData(400, 400);
      for (let i = 0; i < noise.data.length; i += 4) {
        noise.data[i] = (i * 31 >> 5) % 256;
        noise.data[i + 1] = (i * 97 >> 7) % 256;
        noise.data[i + 2] = (i * 47 >> 3) % 256;
        noise.data[i + 3] = 255;
      }
      ctx.putImageData(noise, 0, 0);
    });
    const compressed = [];
    for (const target of ['jpg', 'webp']) {
      const before = await convertImages([image], target);
      const after = await convertImages([image], target, { kb: 8 });
      compressed.push([before.blob.size, after.blob.size, (await inspectImage(after.blob)).size]);
    }
    const frame = await loadMediaImage(await fixture(1024, 2048, 'red'));
    return { compressed, frame: [frame.width, frame.height] };
  });
  for (const [before, after, [width, height]] of result.compressed) {
    assert.ok(before > 8 * 1024 && after > 0 && after <= 8 * 1024);
    assert.ok(width > 0 && width === height && width <= 400);
  }
  assert.deepEqual(result.frame, [960, 1920]);
});

test('长图按列表顺序等比堆叠，九宫格居中裁剪且空位留白', async t => {
  const page = await openImageTools(t);
  const result = await page.evaluate(async () => {
    const red = await fixture(90, 30, ctx => {
      ctx.fillStyle = 'red';
      ctx.fillRect(30, 0, 30, 30);
    });
    const blue = await fixture(45, 45, 'blue');
    const stack = await convertImages([blue, red], 'stack', { width: 60 });
    const grid = await convertImages([red, blue], 'collage', { width: 90 });
    return {
      stack: await inspectImage(stack.blob, [[30, 30], [30, 70]]),
      grid: await inspectImage(grid.blob, [[4, 10], [46, 12], [70, 57]])
    };
  });
  const red = [255, 0, 0, 255];
  const blue = [0, 0, 255, 255];
  assert.deepEqual(result.stack, { size: [60, 80], pixels: [blue, red] });
  assert.deepEqual(result.grid, { size: [90, 90], pixels: [red, blue, [255, 255, 255, 255]] });
});

test('长截图切成竖版 A4，三页内容依次排列，末页底部留白', async t => {
  const page = await openImageTools(t);
  const result = await page.evaluate(async () => {
    const image = await fixture(200, 650, ctx => {
      ['red', 'lime', 'blue'].forEach((color, index) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, index * 290, 200, 290);
      });
    });
    const result = await convertImages([image], 'splitpdf');
    const pdf = await PDFLib.PDFDocument.load(await result.blob.arrayBuffer());
    const pages = [];
    for (const page of pdf.getPages()) {
      const images = page.node.Resources().lookup(PDFLib.PDFName.of('XObject'));
      const image = images.lookup(images.keys()[0]);
      const pixels = await inspectImage(new Blob([image.contents], { type: 'image/jpeg' }), [[10, 10], [10, 220]]);
      pages.push([page.getWidth(), page.getHeight(), pixels.pixels.map(pixel => pixel.map(c => Math.round(c / 255)))]);
    }
    return [result.filename, result.blob.type, pages];
  });
  assert.deepEqual(result.slice(0, 2), ['样图.01-pages.pdf', 'application/pdf']);
  const red = [1, 0, 0, 1];
  const green = [0, 1, 0, 1];
  assert.deepEqual(result[2], [
    [595.28, 841.89, [red, red]],
    [595.28, 841.89, [green, green]],
    [595.28, 841.89, [[0, 0, 1, 1], [1, 1, 1, 1]]]
  ]);
});

test('ICO 的六个 PNG 图层分别可解码，非方形图片保留透明边距', async t => {
  const page = await openImageTools(t);
  const result = await page.evaluate(async () => {
    const result = await convertImages([await fixture(64, 32, 'blue')], 'ico');
    const header = new DataView(await result.blob.arrayBuffer());
    const layers = [];
    for (let i = 0; i < header.getUint16(4, true); i++) {
      const pos = 6 + i * 16;
      const size = header.getUint8(pos) || 256;
      const offset = header.getUint32(pos + 12, true);
      const png = result.blob.slice(offset, offset + header.getUint32(pos + 8, true));
      layers.push([size, await inspectImage(png, [[0, 0], [size / 2, size / 2]])]);
    }
    return [result.filename, result.blob.type, header.getUint16(2, true), layers];
  });
  assert.deepEqual(result.slice(0, 3), ['样图.01.ico', 'image/x-icon', 1]);
  assert.deepEqual(result[3], [16, 32, 48, 64, 128, 256].map(n =>
    [n, { size: [n, n], pixels: [[0, 0, 0, 0], [0, 0, 255, 255]] }]));
});

test('损坏图片、数量超限、过大的画布或无效参数均给出提示', async t => {
  const page = await openImageTools(t);
  const run = options => page.evaluate(async options => {
    const sample = await fixture(4, 4);
    const files = options.corrupt ? [sample, new File(['bad'], '坏图.png')] : Array(options.count || 2).fill(sample);
    await convertImages(files, options.target, options);
  }, options);
  await assert.rejects(run({ target: 'stack', corrupt: true }), /坏图.png.*损坏/);
  await assert.rejects(run({ target: 'collage', count: 10 }), /最多支持 9 张/);
  await assert.rejects(run({ target: 'collage', width: 9000 }), /图片太大/);
  await assert.rejects(run({ target: 'jpg', count: 1, kb: -1 }), /目标 KB/);
  await assert.rejects(run({ target: 'png', count: 1, width: 4.5 }), /最大宽度/);
});
