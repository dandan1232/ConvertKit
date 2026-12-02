const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const pdfLib = require('pdf-lib');

const scriptPath = path.join(__dirname, '..', 'pdf-tools.js');
const script = readFileSync(scriptPath, 'utf8');
const libraryScript = new vm.Script(readFileSync(require.resolve('pdf-lib/dist/pdf-lib.min.js'), 'utf8'));

// 2 × 4 的 PNG 和 4 × 2 的 JPG 都由单色测试图生成。
const portraitPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAAECAYAAACk7+45AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAARSURBVBhXY/hfH/AfhBlwMwCUPxZpsGse9AAAAABJRU5ErkJggg==',
  'base64'
);
const landscapeJpg = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/' +
  '2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAACAAQDASIAAhEBAxEB/' +
  '8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAk' +
  'M2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKz' +
  'tLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgEC' +
  'BAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpj' +
  'ZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+' +
  'Pn6/9oADAMBAAIRAxEAPwD1Wiiivwc/rU//2Q==',
  'base64'
);

function loadPdfTools() {
  const libraryRequests = [];
  const context = vm.createContext({
    ArrayBuffer,
    Blob,
    setTimeout,
    loadBrowserLibrary: async (...request) => {
      libraryRequests.push(request);
      return context.PDFLib;
    }
  });
  libraryScript.runInContext(context);
  vm.runInContext(script, context, { filename: scriptPath });
  return {
    mergePdfFiles: context.mergePdfFiles,
    extractPdfPages: context.extractPdfPages,
    imagesToPdf: context.imagesToPdf,
    libraryRequests
  };
}

async function createPdfFile(name, sizes, encrypted = false) {
  const pdf = await pdfLib.PDFDocument.create();
  for (const size of sizes) {
    pdf.addPage(size);
  }
  if (encrypted) {
    // 只测试读取器遇到 PDF 加密字典时的拒绝行为。
    pdf.context.trailerInfo.Encrypt = pdf.context.register(pdf.context.obj({ Filter: 'Standard' }));
  }
  const bytes = await pdf.save({ addDefaultPage: false });
  return new File([bytes], name, { type: 'application/pdf' });
}

async function readPageSizes(blob) {
  assert.ok(blob instanceof Blob);
  assert.equal(blob.type, 'application/pdf');
  const pdf = await pdfLib.PDFDocument.load(await blob.arrayBuffer());
  return pdf.getPages().map(page => {
    const { width, height } = page.getSize();
    return [width, height];
  });
}

test('合并时按文件和原始页顺序复制页面，并保留各自页尺寸', async () => {
  const { mergePdfFiles, libraryRequests } = loadPdfTools();
  const first = await createPdfFile('第一份.pdf', [[120, 240], [230, 420]]);
  const second = await createPdfFile('第二份.pdf', [[500, 260]]);

  assert.deepEqual(await readPageSizes(await mergePdfFiles([second, first])), [
    [500, 260],
    [120, 240],
    [230, 420]
  ]);
  assert.deepEqual(libraryRequests, [[
    'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
    'PDFLib',
    'PDF 处理组件'
  ]]);
});

test('提取支持一基页码、逗号和区间，并按首次出现顺序去重', async () => {
  const { extractPdfPages } = loadPdfTools();
  const pdf = await createPdfFile('多页.pdf', [[100, 210], [110, 220], [120, 230], [130, 240]]);

  assert.deepEqual(await readPageSizes(await extractPdfPages(pdf, ' 4，2 - 3, 2 , 1-2 ')), [
    [130, 240],
    [110, 220],
    [120, 230],
    [100, 210]
  ]);
  assert.deepEqual(await readPageSizes(await extractPdfPages(pdf, '1')), [[100, 210]]);
});

test('提取对空白、格式错误、倒序区间和越界页码给出提示', async () => {
  const { extractPdfPages } = loadPdfTools();
  const pdf = await createPdfFile('三页.pdf', [[100, 210], [110, 220], [120, 230]]);

  await assert.rejects(extractPdfPages(pdf, ' '), /请输入要提取的页码/);
  await assert.rejects(extractPdfPages(pdf, '1,,2'), /页码格式有误/);
  await assert.rejects(extractPdfPages(pdf, '1-2-3'), /页码格式有误/);
  await assert.rejects(extractPdfPages(pdf, '3-1'), /终止页不能小于起始页/);
  await assert.rejects(extractPdfPages(pdf, '0'), /超出范围.*1 到 3/);
  await assert.rejects(extractPdfPages(pdf, '2-4'), /超出范围.*1 到 3/);
});

test('PDF 文件读取失败时提示对应文件名和原因', async () => {
  const { mergePdfFiles, extractPdfPages } = loadPdfTools();
  const normal = await createPdfFile('普通.pdf', [[100, 200]]);
  const encrypted = await createPdfFile('加密文档.pdf', [[100, 200]], true);
  const empty = await createPdfFile('无页面.pdf', []);
  const corrupt = new File(['not a PDF'], '损坏文档.pdf', { type: 'application/pdf' });

  await assert.rejects(mergePdfFiles([normal, encrypted]), /加密文档\.pdf.*解除加密/);
  await assert.rejects(extractPdfPages(encrypted, '1'), /加密文档\.pdf.*解除加密/);
  await assert.rejects(mergePdfFiles([normal, corrupt]), /损坏文档\.pdf.*损坏/);
  await assert.rejects(extractPdfPages(corrupt, '1'), /损坏文档\.pdf.*损坏/);
  await assert.rejects(extractPdfPages(empty, '1'), /无页面\.pdf.*没有可用页面/);
  await assert.rejects(mergePdfFiles([normal]), /至少两个 PDF/);
});

test('混合 JPG、JPEG、PNG 按选择顺序排成 A4，保留比例和白边', async () => {
  const { imagesToPdf } = loadPdfTools();
  const result = await imagesToPdf([
    new File([landscapeJpg], '横图.JPG', { type: 'image/jpeg' }),
    new File([portraitPng], '竖图.png', { type: 'image/png' }),
    new File([landscapeJpg], '别名.jpeg', { type: 'image/jpeg' })
  ]);
  assert.ok(result instanceof Blob);
  assert.equal(result.type, 'application/pdf');

  const pdf = await pdfLib.PDFDocument.load(await result.arrayBuffer());
  const [a4Width, a4Height] = pdfLib.PageSizes.A4;
  const pages = pdf.getPages();
  assert.deepEqual(pages.map(page => page.getSize()), [
    { width: a4Height, height: a4Width },
    { width: a4Width, height: a4Height },
    { width: a4Height, height: a4Width }
  ]);

  for (const [index, page] of pages.entries()) {
    const contents = page.node.Contents();
    const stream = pdf.context.lookup(contents.get(0));
    const instructions = Buffer.from(pdfLib.decodePDFRawStream(stream).decode()).toString('ascii');
    assert.match(instructions, /1 1 1 rg/);
    assert.equal(Array.from(instructions.matchAll(/ Do\b/g)).length, 1);
    const matrices = instructions.split('\n')
      .filter(line => line.endsWith(' cm'))
      .map(line => line.split(' ').slice(0, 6).map(Number));
    const translation = matrices.find(([, , , , x, y]) => x > 0 && y > 0);
    const scale = matrices.find(([width, , , height]) => width > 1 && height > 1);
    assert.ok(translation && scale);
    const [, , , , x, y] = translation;
    const [width, , , height] = scale;
    assert.equal(width / height, index === 1 ? 0.5 : 2);
    assert.equal(width + x * 2, page.getWidth());
    assert.equal(height + y * 2, page.getHeight());
  }
});

test('图片转 PDF 对损坏及不支持的文件提示具体文件名', async () => {
  const { imagesToPdf } = loadPdfTools();
  const valid = new File([portraitPng], '有效图片.png', { type: 'image/png' });
  const corrupt = new File(['not a JPG'], '损坏图片.jpg', { type: 'image/jpeg' });
  const mismatch = new File([landscapeJpg], '改错扩展名.png', { type: 'image/png' });
  const unsupported = new File([portraitPng], '格式不支持.webp', { type: 'image/webp' });
  await assert.rejects(imagesToPdf([valid, corrupt]), /损坏图片\.jpg.*损坏/);
  await assert.rejects(imagesToPdf([valid, mismatch]), /改错扩展名\.png.*扩展名/);
  await assert.rejects(imagesToPdf([unsupported]), /格式不支持\.webp.*不支持/);
  await assert.rejects(imagesToPdf([]), /至少选择一张/);
});
