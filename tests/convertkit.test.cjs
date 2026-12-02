const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { before, after, test } = require('node:test');
const JSZip = require('jszip');
const { chromium } = require('playwright-core');
const { PDFDocument } = require('pdf-lib');

const homeUrl = 'http://convertkit.test/';
const projectRoot = path.resolve(__dirname, '..');
const pageFiles = new Map([
  ['/', 'index.html'],
  ['/app.js', 'app.js'],
  ['/pdf-tools.js', 'pdf-tools.js'],
  ['/style.css', 'style.css']
]);
const jszipScript = require.resolve('jszip/dist/jszip.min.js');
const pdfLibScript = require.resolve('pdf-lib/dist/pdf-lib.min.js');

let browser;

before(async () => {
  const windowsFolders = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = [
    ...windowsFolders.map(folder => path.join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    ...windowsFolders.map(folder => path.join(folder, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge'
  ];
  const executablePath = process.env.CHROMIUM_PATH || candidates.find(candidate => existsSync(candidate));
  assert.ok(executablePath && existsSync(executablePath), '请安装 Chrome、Chromium 或 Edge，或将 CHROMIUM_PATH 设为浏览器可执行文件的路径。');
  browser = await chromium.launch({ executablePath });
});

after(async () => {
  if (browser) await browser.close();
});

async function openConverter(t, options) {
  const context = await browser.newContext({ acceptDownloads: true, ...options });
  t.after(() => context.close());

  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const pageFile = pageFiles.get(url.pathname);

    if (url.origin === new URL(homeUrl).origin && pageFile) {
      return route.fulfill({ path: path.join(projectRoot, pageFile) });
    }

    if (/\/jszip(?:\.min)?\.js$/.test(url.pathname)) {
      return route.fulfill({ path: jszipScript });
    }

    if (url.pathname.endsWith('/pdf-lib.min.js')) {
      return route.fulfill({ path: pdfLibScript });
    }

    return route.abort();
  });
  await page.goto(homeUrl);
  return page;
}

function textFile(name, contents) {
  return { name, mimeType: 'text/plain', buffer: Buffer.from(contents, 'utf8') };
}

async function readDownload(download) {
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test('手机宽度下点按转换按钮中心后可以下载 HTML', async t => {
  const page = await openConverter(t, { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  await page.locator('#file-input').setInputFiles(textFile('手机.txt', '触摸转换'));
  await page.locator('#target-format').selectOption('html');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '开始转换' }).tap()
  ]);

  assert.equal(download.suggestedFilename(), '手机.html');
  assert.match((await readDownload(download)).toString('utf8'), /触摸转换/);
});

test('逐项移除批量文件后刷新支持的目标格式和单文件信息', async t => {
  const page = await openConverter(t);
  await page.locator('#file-input').setInputFiles([
    textFile('第一份.txt', '第一份'),
    textFile('第二份.txt', '第二份'),
    textFile('暂不支持.xyz', '示例')
  ]);

  const target = page.locator('#target-format');
  assert.equal(await target.isDisabled(), true);
  await page.getByRole('button', { name: '移除 暂不支持.xyz' }).click();
  assert.equal(await page.locator('#batch-file-list li').count(), 2);
  assert.equal(await target.isEnabled(), true);

  await page.getByRole('button', { name: '移除 第二份.txt' }).click();
  assert.equal(await page.locator('#batch-controls').isHidden(), true);
  assert.equal(await page.locator('#file-name').textContent(), '第一份.txt');
  assert.equal(await target.isEnabled(), true);
});

test('两行 TXT 导出的 EPUB 正文可按 XHTML 解析且保留原文', async t => {
  const page = await openConverter(t);
  await page.locator('#file-input').setInputFiles(textFile('两行.txt', '第一行 & 甲\r\n第二行 < 乙'));
  await page.locator('#target-format').selectOption('epub');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '开始转换' }).click()
  ]);
  assert.equal(download.suggestedFilename(), '两行.epub');

  const epub = await JSZip.loadAsync(await readDownload(download));
  const xhtml = await epub.file('OEBPS/content.xhtml').async('string');
  const parsed = await page.evaluate(source => {
    const document = new DOMParser().parseFromString(source, 'application/xhtml+xml');
    return {
      hasParserError: Boolean(document.querySelector('parsererror')),
      bodyText: document.querySelector('body')?.textContent.trim(),
      lineBreaks: document.querySelectorAll('body br').length
    };
  }, xhtml);

  assert.equal(parsed.hasParserError, false);
  assert.equal(parsed.bodyText, '第一行 & 甲第二行 < 乙');
  assert.equal(parsed.lineBreaks, 1);
});

test('从转换器拖动调整 PDF 顺序并提取指定页面', async t => {
  const page = await openConverter(t);
  const pdfFile = async (name, heights) => {
    const pdf = await PDFDocument.create();
    heights.forEach(height => pdf.addPage([300, height]));
    return { name, mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) };
  };
  const first = await pdfFile('第一份.pdf', [310, 320]);
  const second = await pdfFile('第二份.pdf', [330]);
  const input = page.locator('#file-input');
  const target = page.locator('#target-format');
  await input.setInputFiles([first, second]);
  await page.locator('#batch-mode').selectOption('merge');
  await target.selectOption('pdf');
  const rows = page.locator('#batch-file-list li');
  await rows.nth(1).dragTo(rows.nth(0));
  assert.match(await rows.nth(0).textContent(), /^第二份\.pdf/);

  const [merged] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '合并 PDF' }).click()
  ]);
  const mergedPdf = await PDFDocument.load(await readDownload(merged));
  assert.deepEqual(mergedPdf.getPages().map(pdfPage => pdfPage.getHeight()), [330, 310, 320]);

  await page.locator('#remove-file').click();
  await input.setInputFiles(first);
  await target.selectOption('pdf');
  const extract = page.getByRole('button', { name: '提取页面' });
  assert.equal(await extract.isDisabled(), true);
  await page.getByLabel('要提取的页码').fill('2, 1-2');
  const [extracted] = await Promise.all([page.waitForEvent('download'), extract.click()]);
  const extractedPdf = await PDFDocument.load(await readDownload(extracted));
  assert.deepEqual(extractedPdf.getPages().map(pdfPage => pdfPage.getHeight()), [320, 310]);
});
