const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { before, after } = require('node:test');
const { chromium } = require('playwright-core');

const homeUrl = 'https://convertkit.test/';
const projectRoot = path.resolve(__dirname, '..');
const projectFiles = new Map([
  ['/', 'index.html'],
  ['/app.js', 'app.js'],
  ['/workflow.js', 'workflow.js'],
  ['/office-tools.js', 'office-tools.js'],
  ['/extra-office.js', 'extra-office.js'],
  ['/pdf-tools.js', 'pdf-tools.js'],
  ['/image-tools.js', 'image-tools.js'],
  ['/video-tools.js', 'video-tools.js'],
  ['/book-tools.js', 'book-tools.js'],
  ['/animation.js', 'animation.js'],
  ['/ranking.js', 'ranking.js'],
  ['/tutorial-tools.js', 'tutorial-tools.js'],
  ['/photo-studio.js', 'photo-studio.js'],
  ['/studio.js', 'studio.js'],
  ['/model-tools.js', 'model-tools.js'],
  ['/creative-3d.js', 'creative-3d.js'],
  ['/exhibitions.js', 'exhibitions.js'],
  ['/product-views.js', 'product-views.js'],
  ['/glb-optimize.js', 'glb-optimize.js'],
  ['/video-edit.js', 'video-edit.js'],
  ['/editor-panel.js', 'editor-panel.js'],
  ['/audio-art.js', 'audio-art.js'],
  ['/local-ai.js', 'local-ai.js'],
  ['/word-tools.js', 'word-tools.js'],
  ['/style.css', 'style.css']
]);
const jszipScript = require.resolve('jszip/dist/jszip.min.js');
const pdfLibScript = require.resolve('pdf-lib/dist/pdf-lib.min.js');
const mammothScript = require.resolve('mammoth/mammoth.browser.min.js');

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

async function openConverter(t, contextOptions, { preparePage } = {}) {
  const context = await browser.newContext({ acceptDownloads: true, ...contextOptions });
  t.after(() => context.close());

  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const projectFile = projectFiles.get(url.pathname);
    if (url.origin === new URL(homeUrl).origin && projectFile) {
      return route.fulfill({ path: path.join(projectRoot, projectFile) });
    }
    if (/\/jszip(?:\.min)?\.js$/.test(url.pathname)) return route.fulfill({ path: jszipScript });
    if (url.pathname.endsWith('/pdf-lib.min.js')) return route.fulfill({ path: pdfLibScript });
    if (url.pathname.endsWith('/mammoth.browser.min.js')) return route.fulfill({ path: mammothScript });
    const pdfjs = url.pathname.match(/^\/npm\/pdfjs-dist@6\.5\.438\/legacy\/build\/(pdf(?:\.worker)?\.min\.mjs)$/);
    if (pdfjs) return route.fulfill({
      path: require.resolve('pdfjs-dist/legacy/build/' + pdfjs[1]),
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'text/javascript'
    });
    return route.abort();
  });

  if (preparePage) await preparePage(page);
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

module.exports = { openConverter, textFile, readDownload };
