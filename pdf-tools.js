const PDF_TOOLS_LIBRARY_URL = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';

async function mergePdfFiles(files) {
  if (files.length < 2) {
    throw new Error('请选择至少两个 PDF 文件');
  }

  const { PDFDocument, EncryptedPDFError } = await loadPdfToolLibrary();
  const output = await PDFDocument.create();
  for (const file of files) {
    const source = await loadPdfToolFile(file, PDFDocument, EncryptedPDFError);
    await copyPdfToolPages(output, source, source.getPageIndices(), file.name);
  }

  return await savePdfToolDocument(output);
}

async function extractPdfPages(file, pageRange) {
  const { PDFDocument, EncryptedPDFError } = await loadPdfToolLibrary();
  const source = await loadPdfToolFile(file, PDFDocument, EncryptedPDFError);
  const indices = parsePdfPageRange(pageRange, source.getPageCount());
  const output = await PDFDocument.create();
  await copyPdfToolPages(output, source, indices, file.name);
  return await savePdfToolDocument(output);
}

async function renderPdfPage(pdf, number, maxSide = 3200) {
  const page = await pdf.getPage(number);
  try {
    const { width, height } = page.getViewport({ scale: 1 });
    const scale = Math.min(2, maxSide / Math.max(width, height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvas, viewport, background: '#fff' }).promise;
    return canvas;
  } catch {
    throw new Error('无法渲染 PDF 第 ' + number + ' 页，请检查页面内容或分段导出');
  } finally {
    page.cleanup();
  }
}

async function exportPdfImages(file, range) {
  const base = file.name.replace(/\.pdf$/i, '') || 'convertkit';
  return withPdfDocument(file, async pdf => {
    const indices = parsePdfPageRange(range?.trim() || '1-' + pdf.numPages, pdf.numPages);
    const zip = indices.length > 1 ? createZip() : null;
    let totalSize = 0;
    for (const [position, index] of indices.entries()) {
      const number = index + 1;
      const filename = base + '-' + String(number).padStart(3, '0') + '.png';
      showProgress('正在导出第 ' + number + ' 页（' + (position + 1) + ' / ' + indices.length + '）');
      const canvas = await renderPdfPage(pdf, number);
      try {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob?.size) throw new Error('第 ' + number + ' 页生成 PNG 失败，请重试');
        totalSize += blob.size;
        if (totalSize > 192 * 1024 * 1024) throw new Error('图片总大小超过 192 MB，请按页码分段导出');
        if (!zip) return { blob, filename };
        zip.file(filename, blob);
      } finally {
        canvas.width = 0;
      }
    }
    showProgress('正在打包 PNG 图片...');
    return { blob: await zip.generateAsync({ type: 'blob' }), filename: base + '-pages.zip' };
  });
}

async function imagesToPdf(files) {
  if (!files.length) {
    throw new Error('请至少选择一张 JPG 或 PNG 图片');
  }

  const { PDFDocument, PageSizes, rgb } = await loadPdfToolLibrary();
  const output = await PDFDocument.create();
  const [a4Width, a4Height] = PageSizes.A4;
  const margin = 24;

  for (const file of files) {
    const extension = file.name.match(/\.(jpe?g|png)$/i)?.[1].toLowerCase();
    if (!extension) {
      throw new Error('“' + file.name + '”的格式不支持，请选择 JPG 或 PNG 图片');
    }

    const bytes = await readPdfToolFileBytes(file);
    let image;
    try {
      image = extension === 'png' ? await output.embedPng(bytes) : await output.embedJpg(bytes);
      if (image.width < 1 || image.height < 1) {
        throw new Error('无效的图片尺寸');
      }
      await image.embed();
    } catch {
      throw new Error('无法读取“' + file.name + '”的图片内容，文件可能已损坏或与扩展名不符');
    }

    const page = output.addPage(image.width > image.height ? [a4Height, a4Width] : [a4Width, a4Height]);
    const { width: pageWidth, height: pageHeight } = page.getSize();
    const { width, height } = image.scaleToFit(pageWidth - margin * 2, pageHeight - margin * 2);
    page.drawRectangle({ x: 0, y: 0, width: pageWidth, height: pageHeight, color: rgb(1, 1, 1) });
    page.drawImage(image, {
      x: (pageWidth - width) / 2,
      y: (pageHeight - height) / 2,
      width,
      height
    });
  }

  return await savePdfToolDocument(output);
}

function loadPdfToolLibrary() {
  return loadBrowserLibrary(PDF_TOOLS_LIBRARY_URL, 'PDFLib', 'PDF 处理组件');
}

async function savePdfToolDocument(output) {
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

async function readPdfToolFileBytes(file) {
  try {
    return await file.arrayBuffer();
  } catch {
    throw new Error('无法读取“' + file.name + '”，请重新选择文件');
  }
}

async function loadPdfToolFile(file, PDFDocument, EncryptedPDFError) {
  const bytes = await readPdfToolFileBytes(file);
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
