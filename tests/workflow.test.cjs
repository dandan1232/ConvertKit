const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openConverter, textFile, readDownload } = require('./browser-test-utils.cjs');

async function run(page, target) {
  await page.selectOption('#target-format', target);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  return download;
}

test('单个与批量结果可连续处理，移除后不再保留上次结果', async t => {
  const page = await openConverter(t);
  await page.setInputFiles('#file-input', textFile('笔记.txt', '笔记内容'));
  await run(page, 'html');
  await page.click('#continue-result');
  assert.equal(await page.textContent('#file-name'), '笔记.html');
  const txt = await readDownload(await run(page, 'txt'));
  assert.match(txt.toString(), /笔记内容/);
  await page.click('#remove-file');
  assert.equal(await page.isHidden('#continue-result'), true);
  await page.setInputFiles('#file-input', [textFile('a.txt', '1'), textFile('b.txt', '2')]);
  await run(page, 'md');
  await page.click('#continue-result');
  assert.equal(await page.locator('#batch-file-list li').count(), 2);
  assert.match(await page.textContent('#batch-file-list'), /a\.md.*b\.md/);
});

test('图片模板在刷新后恢复组合参数，不存储文件', async t => {
  const page = await openConverter(t);
  const sample = textFile('商品.png', 'not-an-image');
  await page.setInputFiles('#file-input', sample);
  await page.selectOption('#target-format', 'webp');
  await page.fill('#image-width', '1200');
  await page.fill('#image-kb', '200');
  await page.fill('#watermark', '商店');
  await page.click('#image-options summary');
  await page.fill('#preset-name', '展示');
  await page.click('#save-preset');
  await page.reload();
  assert.equal(await page.isVisible('#upload-zone'), true);
  await page.setInputFiles('#file-input', sample);
  await page.selectOption('#target-format', 'png');
  await page.selectOption('#image-preset', '0');
  assert.deepEqual(await Promise.all(['target-format', 'image-width', 'image-kb', 'watermark'].map(id =>
    page.inputValue('#' + id))), ['webp', '1200', '200', '商店']);
});
