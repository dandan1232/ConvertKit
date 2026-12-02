const assert = require('node:assert/strict');
const { test } = require('node:test');
const JSZip = require('jszip');
const { openConverter, textFile, readDownload } = require('./browser-test-utils.cjs');

function openWithReadFailures(t, readFailures) {
  return openConverter(t, undefined, { preparePage: page => page.addInitScript(failures => {
    const readAsText = FileReader.prototype.readAsText;
    window.filesRead = [];
    FileReader.prototype.readAsText = function (file, ...args) {
      window.filesRead.push(file.name);
      if (failures[file.name] > 0) {
        failures[file.name] -= 1;
        queueMicrotask(() => this.dispatchEvent(new ProgressEvent('error')));
        return;
      }
      return readAsText.call(this, file, ...args);
    };
  }, readFailures) });
}

async function selectTextFiles(page, files) {
  await page.locator('#file-input').setInputFiles(files.map(([name, contents]) => textFile(name, contents)));
  await page.locator('#target-format').selectOption('html');
}

async function readZip(download) {
  assert.equal(download.suggestedFilename(), 'convertkit-batch.zip');
  return JSZip.loadAsync(await readDownload(download));
}

test('部分失败后可打包成功文件，单独重试成功后更新原结果行与 ZIP', async t => {
  const page = await openWithReadFailures(t, { '重试.txt': 1 });
  const downloads = [];
  page.on('download', download => downloads.push(download));
  await selectTextFiles(page, [
    ['同名.txt', '第一个文件'],
    ['重试.txt', '重试后可读取'],
    ['同名.md', '第三个文件']
  ]);

  await page.getByRole('button', { name: '开始转换' }).click();
  const results = page.getByRole('region', { name: '批量转换结果' });
  await results.waitFor();
  assert.equal(downloads.length, 0);
  assert.match(await results.textContent(), /2 个成功.*1 个失败/s);
  assert.match(await results.getByRole('listitem').filter({ hasText: '重试.txt' }).textContent(), /文件读取失败/);

  const downloadButton = results.getByRole('button', { name: /下载成功文件/ });
  const [partialDownload] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
  const partialZip = await readZip(partialDownload);
  assert.deepEqual(Object.keys(partialZip.files), ['同名.html', '同名-2.html']);
  assert.match(await partialZip.file('同名-2.html').async('string'), /第三个文件/);

  const retry = results.getByRole('button', { name: '重试 重试.txt' });
  await retry.click();
  await results.getByText(/3 个成功.*0 个失败/s).waitFor();
  assert.equal(downloads.length, 1);
  assert.deepEqual(await page.evaluate(() => window.filesRead), ['同名.txt', '重试.txt', '同名.md', '重试.txt']);

  const [completeDownload] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
  const completeZip = await readZip(completeDownload);
  assert.deepEqual(Object.keys(completeZip.files), ['同名.html', '重试.html', '同名-2.html']);

  await page.locator('#target-format').selectOption('epub');
  assert.equal(await results.isHidden(), true);
});

test('全部成功继续自动下载 ZIP，结果仍可核对', async t => {
  const page = await openConverter(t);
  await selectTextFiles(page, [['第一条.txt', '甲'], ['第二条.txt', '乙']]);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '开始转换' }).click()
  ]);
  const zip = await readZip(download);
  assert.deepEqual(Object.keys(zip.files), ['第一条.html', '第二条.html']);

  const results = page.getByRole('region', { name: '批量转换结果' });
  assert.match(await results.textContent(), /2 个成功.*0 个失败/s);
  assert.equal(await results.getByRole('button', { name: /重试/ }).count(), 0);
});

test('全失败时不提供空 ZIP，单项再次失败仍可继续重试', async t => {
  const page = await openWithReadFailures(t, { '甲.txt': 2, '乙.txt': 1 });
  await selectTextFiles(page, [['甲.txt', '甲'], ['乙.txt', '乙']]);

  await page.getByRole('button', { name: '开始转换' }).click();
  const results = page.getByRole('region', { name: '批量转换结果' });
  const summary = results.getByText(/0 个成功.*2 个失败/s);
  await summary.waitFor();
  assert.equal(await results.getByRole('button', { name: /下载成功文件/ }).count(), 0);

  const retry = results.getByRole('button', { name: '重试 甲.txt' });
  await retry.click();
  await page.waitForFunction(() => !document.getElementById('convert-button').disabled);
  await results.getByText(/文件读取失败/).first().waitFor();
  assert.equal(await retry.isEnabled(), true);
  assert.deepEqual(await page.evaluate(() => window.filesRead), ['甲.txt', '乙.txt', '甲.txt']);
  assert.equal(await summary.isVisible(), true);
});
