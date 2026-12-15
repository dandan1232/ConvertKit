const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openConverter, textFile, readDownload } = require('./browser-test-utils.cjs');

async function run(page, target) {
  await page.selectOption('#target-format', target);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  return download;
}

test('在手机目录搜索工具，按文件类型多选并预选目标', async t => {
  const page = await openConverter(t, { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
  await page.tap('#tools-toggle');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.fill('#tool-search', '不存在的工具');
  assert.ok(await page.isVisible('#tool-empty'));
  await page.fill('#tool-search', 'PDF 合并');
  assert.equal(await page.locator('#tool-list button:visible').count(), 1);
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.tap('#tool-list button:visible')]);
  assert.equal(picker.isMultiple(), true);
  assert.equal(await picker.element().getAttribute('accept'), '.pdf');
  await picker.setFiles([textFile('a.pdf', 'a'), textFile('b.pdf', 'b')]);
  assert.equal(await page.inputValue('#target-format'), 'pdf');
  assert.equal(await page.inputValue('#batch-mode'), 'merge');
  await page.tap('#remove-file');
  await page.fill('#tool-search', '立体字');
  await page.tap('#tool-list button:visible');
  assert.equal(await page.inputValue('#target-format'), 'text3d');
  assert.ok(await page.isVisible('#letter-text'));
});

test('目录匹配快捷操作和输入格式，键盘可直接选中或退出', async t => {
  const page = await openConverter(t);
  await page.click('#tools-toggle');
  const missing = await page.evaluate(() => {
    const missing = [];
    const several = new Set(['join', 'gallery', 'spinpage', 'pdfdiff', 'collage', 'stack']);
    for (const button of document.querySelectorAll('#tool-list button')) {
      const { target, accept } = button.dataset;
      if (target === 'text3d') continue;
      for (const ext of accept.split(',')) {
        const count = several.has(target) || (['album', 'book'].includes(target) && ext !== '.pdf') ? 2 : 1;
        if (count > 1 && !button.hasAttribute('data-many')) missing.push(target + ' 多选');
        appendFiles(Array.from({ length: count }, (_, i) => new File([], i + ext)), target);
        if (targetFormat.value !== target) missing.push(ext + ' ' + target);
        resetSelection();
      }
    }
    return missing;
  });
  assert.deepEqual(missing, []);
  await page.fill('#tool-search', 'mp3 字幕');
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.press('#tool-search', 'Enter')]);
  assert.equal(picker.isMultiple(), false);
  assert.match(await picker.element().getAttribute('accept'), /mp3/);
  await picker.setFiles([]);
  await page.fill('#tool-search', '');
  await page.press('#tool-search', 'Escape');
  assert.ok(await page.isHidden('#tool-directory'));
  assert.ok(await page.isVisible('.format-cloud'));
});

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
