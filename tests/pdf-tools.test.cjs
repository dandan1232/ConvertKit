const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const pdfLib = require('pdf-lib');

const scriptPath = path.join(__dirname, '..', 'pdf-tools.js');
const script = readFileSync(scriptPath, 'utf8');

function loadPdfTools() {
  const libraryRequests = [];
  const context = vm.createContext({
    Array,
    Blob,
    loadBrowserLibrary: async (...request) => {
      libraryRequests.push(request);
      return pdfLib;
    }
  });
  vm.runInContext(script, context, { filename: scriptPath });
  return {
    mergePdfFiles: context.mergePdfFiles,
    extractPdfPages: context.extractPdfPages,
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
