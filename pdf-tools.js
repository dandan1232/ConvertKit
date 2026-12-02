const PDF_TOOLS_LIBRARY_URL = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';

async function mergePdfFiles(files) {
  if (files.length < 2) {
    throw new Error('请选择至少两个 PDF 文件');
  }

  const { PDFDocument, EncryptedPDFError } = await loadBrowserLibrary(
    PDF_TOOLS_LIBRARY_URL,
    'PDFLib',
    'PDF 处理组件'
  );
  const output = await PDFDocument.create();
  for (const file of files) {
    const source = await loadPdfToolFile(file, PDFDocument, EncryptedPDFError);
    await copyPdfToolPages(output, source, source.getPageIndices(), file.name);
  }

  return new Blob([await output.save()], { type: 'application/pdf' });
}

async function extractPdfPages(file, pageRange) {
  const { PDFDocument, EncryptedPDFError } = await loadBrowserLibrary(
    PDF_TOOLS_LIBRARY_URL,
    'PDFLib',
    'PDF 处理组件'
  );
  const source = await loadPdfToolFile(file, PDFDocument, EncryptedPDFError);
  const indices = parsePdfPageRange(pageRange, source.getPageCount());
  const output = await PDFDocument.create();
  await copyPdfToolPages(output, source, indices, file.name);
  return new Blob([await output.save()], { type: 'application/pdf' });
}

function parsePdfPageRange(pageRange, pageCount) {
  const range = typeof pageRange === 'string' ? pageRange.trim() : '';
  if (!range) {
    throw new Error('请输入要提取的页码，例如 1,3-5');
  }

  const indices = new Set();
  for (const part of range.split(/[,，]/)) {
    const entry = part.trim();
    const match = entry.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) {
      throw new Error('页码格式有误，请用逗号分隔页码或区间，例如 1,3-5');
    }

    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (start < 1 || end < 1 || start > pageCount || end > pageCount) {
      throw new Error('页码“' + entry + '”超出范围，请输入 1 到 ' + pageCount + ' 的页码');
    }
    if (end < start) {
      throw new Error('页码区间“' + entry + '”的终止页不能小于起始页');
    }

    for (let page = start; page <= end; page += 1) {
      indices.add(page - 1);
    }
  }

  return Array.from(indices);
}

async function loadPdfToolFile(file, PDFDocument, EncryptedPDFError) {
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new Error('无法读取“' + file.name + '”，请重新选择文件');
  }

  let source;
  let pageCount;
  try {
    source = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
    pageCount = source.getPageCount();
  } catch (error) {
    // pdf-lib 1.17.1 的构建会把自定义错误变成普通 Error。
    if (error.message === new EncryptedPDFError().message) {
      throw new Error('“' + file.name + '”是加密 PDF，请先解除加密');
    }
    throw new Error('无法解析“' + file.name + '”，文件可能已损坏或不是有效的 PDF');
  }

  if (pageCount === 0) {
    throw new Error('“' + file.name + '”没有可用页面');
  }
  return source;
}

async function copyPdfToolPages(output, source, indices, fileName) {
  try {
    const pages = await output.copyPages(source, indices);
    for (const page of pages) {
      output.addPage(page);
    }
  } catch {
    throw new Error('无法复制“' + fileName + '”的页面，文件可能已损坏');
  }
}
