const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

test('原格式清理图片，JPEG 去掉 EXIF 描述，PNG 和 WebP 保留透明度', async t => {
  const page = await openConverter(t);
  const formats = await page.evaluate(async () => {
    const ctx = imageSurface(160, 100);
    ctx.fillStyle = 'red';
    ctx.fillRect(40, 20, 100, 65);
    const outputs = [];
    for (const ext of ['jpeg', 'png', 'webp']) {
      const encoded = await imageCanvasBlob(ctx.canvas, 'image/' + ext);
      let original = encoded;
      if (ext === 'jpeg') {
        // 插入带 ImageDescription 标签的 EXIF APP1 段。
        const text = new TextEncoder().encode('PRIVATE-LOCATION-123\0');
        const exif = Uint8Array.of(69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0, 1, 0,
          14, 1, 2, 0, text.length, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0, ...text);
        const header = Uint8Array.of(255, 225, 0, exif.length + 2);
        original = new Blob([encoded.slice(0, 2), header, exif, encoded.slice(2)]);
      }
      const image = new File([original], '照片.' + ext, { type: encoded.type });
      const { blob, filename } = await convertExtraOffice([image], 'cleanmeta');
      const bitmap = await createImageBitmap(blob);
      const output = imageSurface(bitmap.width, bitmap.height);
      output.drawImage(bitmap, 0, 0);
      bitmap.close();
      outputs.push([
        filename, blob.type, output.canvas.width, output.canvas.height,
        (await blob.text()).includes('PRIVATE-LOCATION-123'),
        output.getImageData(0, 0, 1, 1).data[3], output.getImageData(80, 60, 1, 1).data[0] > 200
      ]);
    }
    return outputs;
  });
  assert.deepEqual(formats, [
    ['照片-clean.jpeg', 'image/jpeg', 160, 100, false, 255, true],
    ['照片-clean.png', 'image/png', 160, 100, false, 0, true],
    ['照片-clean.webp', 'image/webp', 160, 100, false, 0, true]
  ]);
});

test('自动检测斜放的纸张四角，拉正为矩形、减轻左右阴影并保留黑色内容', async t => {
  const page = await openConverter(t);
  const result = await page.evaluate(async () => {
    const ctx = imageSurface(440, 510);
    ctx.fillStyle = '#20232b';
    ctx.fillRect(0, 0, 440, 510);
    const gradient = ctx.createLinearGradient(0, 0, 440, 0);
    gradient.addColorStop(0, '#888');
    gradient.addColorStop(1, '#fff');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(85, 35);
    ctx.lineTo(355, 50);
    ctx.lineTo(400, 470);
    ctx.lineTo(40, 450);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#111';
    ctx.fillRect(95, 188, 240, 98);
    const file = new File([await imageCanvasBlob(ctx.canvas, 'image/png')], '文件.png', { type: 'image/png' });
    const corners = await detectScanCorners(file);
    const { blob } = await convertExtraOffice([file], 'scan');
    const image = await createImageBitmap(blob);
    const { width, height } = image;
    const output = imageSurface(width, height);
    output.drawImage(image, 0, 0);
    image.close();
    const gray = (x, y) => output.getImageData(x * width, y * height, 1, 1).data[0];
    return { corners, width, height, left: gray(0.1, 0.25), right: gray(0.9, 0.25), ink: gray(0.5, 0.5) };
  });
  assert.equal(result.corners.length, 4);
  for (const [i, [x, y]] of [[19, 7], [81, 10], [91, 92], [9, 88]].entries()) {
    assert.ok(Math.abs(result.corners[i].x - x) < 2 && Math.abs(result.corners[i].y - y) < 2);
  }
  assert.ok(Math.abs(result.width - 361) < 5 && Math.abs(result.height - 423) < 5);
  assert.ok(result.left > 230 && result.right > 230 && result.ink < 45);
});

test('无法自动定位时提示手动选角，可按百分比裁切并拒绝交叉四边形', async t => {
  const page = await openConverter(t);
  const corners = [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }];
  const scan = points => page.evaluate(async points => {
    const source = await imageCanvasBlob(imageSurface(101, 161, true).canvas, 'image/png');
    const file = new File([source], '白纸.png', { type: source.type });
    const { blob } = await convertExtraOffice([file], 'scan', { corners: points });
    const bitmap = await createImageBitmap(blob);
    const size = [bitmap.width, bitmap.height];
    bitmap.close();
    return size;
  }, points);
  await assert.rejects(scan(), /未检测到.*四角/);
  await assert.rejects(scan([corners[0], corners[2], corners[1], corners[3]]), /左上/);
  assert.deepEqual(await scan(corners), [81, 129]);
});

test('批量证书取指定列、跳过空姓名，实际渲染的 PDF 保持模板比例和姓名位置', async t => {
  const page = await openConverter(t);
  await page.evaluate(async () => {
    const zip = createZip();
    zip.file('xl/workbook.xml', '<workbook xmlns:r="urn:rel"><sheets><sheet name="名单" r:id="rId1"/></sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
    const rows = [['编号', '姓名'], ['1', '张晓华'], ['2', ''], ['3', '林伟']];
    const xml = rows.map(row => '<row>' + row.map(value =>
      '<c t="inlineStr"><is><t>' + value + '</t></is></c>').join('') + '</row>').join('');
    zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>' + xml + '</sheetData></worksheet>');
    const file = new File([await zip.generateAsync({ type: 'blob' })], '名单.xlsx');
    const ctx = imageSurface(900, 600);
    ctx.fillStyle = '#f6efd0';
    ctx.fillRect(0, 0, 900, 600);
    const template = new File([await imageCanvasBlob(ctx.canvas, 'image/png')], '证书.png', { type: 'image/png' });
    window.makeCertificates = column =>
      convertExtraOffice([file], 'certificates', { template, column, x: 62, y: 42, size: 6 });
  });
  await assert.rejects(page.evaluate(() => makeCertificates('错误列')), /找不到.*错误列/);
  const result = await page.evaluate(async () => {
    const { blob } = await makeCertificates('姓名');
    return withPdfDocument(blob, async pdf => {
      const image = await renderPdfPage(pdf, 1, 900);
      const { width, height } = image;
      const data = image.getContext('2d').getImageData(0, 0, width, height).data;
      let left = width, top = height, right = 0, bottom = 0;
      for (let i = 0; i < width * height; i++) {
        if (data[i * 4] >= 90) continue;
        const x = i % width, y = Math.floor(i / width);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      return { count: pdf.numPages, width, height, ink: right - left,
        x: (right + left) / 2 / width, y: (bottom + top) / 2 / height, bg: data[2] };
    });
  });
  assert.equal(result.count, 2);
  assert.deepEqual([result.width, result.height], [900, 600]);
  assert.ok(result.ink > 60 && Math.abs(result.x - 0.62) < 0.03 && Math.abs(result.y - 0.42) < 0.04);
  assert.ok(Math.abs(result.bg - 208) < 8);
});

test('扫描编辑器自动定位、键盘微调和拖动四角后按修改范围导出 PNG', async t => {
  const page = await openConverter(t, { viewport: { width: 1150, height: 1000 } });
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 301;
    canvas.height = 221;
    const ctx = canvas.getContext('2d');
    ctx.fillRect(0, 0, 301, 221);
    ctx.fillStyle = '#fff';
    ctx.fillRect(30, 22, 241, 177);
    return canvas.toDataURL().split(',')[1];
  });
  await page.locator('#file-input').setInputFiles({
    name: '照片.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64')
  });
  await page.selectOption('#target-format', 'scan');
  const canvas = page.locator('#scan-canvas');
  await canvas.waitFor();
  const handles = page.locator('#scan-surface button');
  assert.equal(await handles.count(), 4);
  const left = handle => handle.evaluate(button => parseFloat(button.style.left));
  assert.equal(await left(handles.first()), 10);
  await handles.first().press('ArrowRight');
  assert.equal(await left(handles.first()), 10.5);
  await canvas.scrollIntoViewIfNeeded();
  const { width } = await canvas.boundingBox();
  for (const handle of [handles.first(), handles.last()]) {
    const box = await handle.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + width * 0.2, y, { steps: 6 });
    await page.mouse.up();
    assert.ok(Math.abs(await left(handle) - 30) < 1);
  }
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  const bytes = await readDownload(download);
  assert.equal(download.suggestedFilename(), '照片-scan.png');
  assert.ok(Math.abs(bytes.readUInt32BE(16) - 181) <= 2);
  assert.equal(bytes.readUInt32BE(20), 177);
  await page.selectOption('#target-format', 'png');
  assert.equal(await page.locator('#scan-surface').isHidden(), true);
});
