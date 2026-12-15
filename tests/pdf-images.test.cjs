const assert = require('node:assert/strict');
const { test } = require('node:test');
const JSZip = require('jszip');
const { PDFDocument, degrees, rgb } = require('pdf-lib');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

async function openPdfImages(t) {
  const pdf = await PDFDocument.create();
  const sheets = [
    [120, 160, rgb(1, 0, 0)],
    [100, 140, rgb(0, 1, 0)],
    [2048, 160, rgb(0, 0, 1)]
  ];
  for (const [width, height, color] of sheets) {
    const sheet = pdf.addPage([width, height]);
    sheet.drawRectangle({ x: 0, y: 0, width, height, color });
  }
  pdf.getPage(1).setRotation(degrees(90));
  const page = await openConverter(t);
  await page.locator('#file-input').setInputFiles({
    name: '画册.PDF', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save())
  });
  await page.locator('#target-format').selectOption('pages');
  return page;
}

async function exportRange(page, range) {
  await page.locator('#page-range').fill(range);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.locator('#convert-button').click()
  ]);
  return { name: download.suggestedFilename(), buffer: await readDownload(download) };
}

async function checkPng(page, buffer, expected) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const result = await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const values = [bitmap.width, bitmap.height, ...ctx.getImageData(10, 10, 1, 1).data];
    bitmap.close();
    return values;
  }, new Uint8Array(buffer));
  assert.deepEqual(result, expected);
}

test('单页导出 PNG 保留页面旋转和原页码，页码超出范围后可纠正', async t => {
  const page = await openPdfImages(t);
  await page.locator('#page-range').fill('4');
  await page.locator('#convert-button').click();
  await page.locator('#status-message').filter({ hasText: '超出范围' }).waitFor();
  const result = await exportRange(page, '2,2');
  assert.equal(result.name, '画册-002.png');
  await checkPng(page, result.buffer, [280, 200, 0, 255, 0, 255]);
});

test('多页按指定顺序去重并打包，长边限制 3200 像素，留空导出全部', async t => {
  const page = await openPdfImages(t);
  const result = await exportRange(page, '3, 1-2, 3');
  assert.equal(result.name, '画册-pages.zip');
  const zip = await JSZip.loadAsync(result.buffer);
  assert.deepEqual(Object.keys(zip.files), ['画册-003.png', '画册-001.png', '画册-002.png']);
  await checkPng(page, await zip.file('画册-003.png').async('nodebuffer'), [3200, 250, 0, 0, 255, 255]);
  await checkPng(page, await zip.file('画册-001.png').async('nodebuffer'), [240, 320, 255, 0, 0, 255]);
  const all = await JSZip.loadAsync((await exportRange(page, '')).buffer);
  assert.deepEqual(Object.keys(all.files), ['画册-001.png', '画册-002.png', '画册-003.png']);
});
