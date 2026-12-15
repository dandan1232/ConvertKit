// 每次最多保留一页的原始像素，输出按用户选择的页码顺序生成。
async function convertOffice(files, target, options = {}, progress = () => {}) {
  const [file, other] = files;
  const signal = options.signal || new AbortController().signal;
  const range = options.range?.trim();
  const update = message => {
    signal.throwIfAborted();
    progress(message);
  };
  if (target === 'pdfdiff' && files.length !== 2) throw new Error('请选择两份 PDF 进行对比');
  if (!file || (target !== 'pdfdiff' && files.length !== 1)) throw new Error('请逐个处理文件');
  const base = file.name.replace(/\.[^.]+$/, '') || 'convertkit';
  const result = (blob, suffix) => {
    signal.throwIfAborted();
    return { blob, filename: base + suffix };
  };
  try {
    update('正在读取文件...');
    if (target === 'wordimages') return result(await extractWordImages(file, update), '-images.zip');
    if (target === 'csv' || target === 'json') {
      return result(await exportSpreadsheet(file, target, update), '.' + target);
    }
    if (target === 'ocr' && !/\.pdf$/i.test(file.name)) {
      const load = () => withImageSource(file, image =>
        scaleImageSource(image, Math.min(2, 2600 / Math.max(image.width, image.height)), true).canvas);
      return result(await recognizeOfficePages([0], load, options.lang, signal, update), '-ocr.txt');
    }
    if (!['pdfcompress', 'pdflong', 'pdfdiff', 'ocr'].includes(target)) throw new Error('暂不支持此文档转换');
    return await withPdfDocument(file, async pdf => {
      if (target === 'pdfcompress') {
        const output = await compressOfficePdf(pdf, file, options.quality, update);
        return result(output, output === file ? '-original.pdf' : '-compressed.pdf');
      }
      if (target === 'pdfdiff') {
        return withPdfDocument(other, async next => {
          const count = Math.max(pdf.numPages, next.numPages);
          const indices = parsePdfPageRange(range || '1-' + count, count);
          return result(await compareOfficePdfs(pdf, next, indices, update), '-diff.pdf');
        });
      }
      const indices = parsePdfPageRange(range || '1-' + pdf.numPages, pdf.numPages);
      if (target === 'pdflong') return result(await makeLongPdfImage(pdf, indices, update), '-long.png');
      const load = index => renderPdfPage(pdf, index + 1, 2600);
      return result(await recognizeOfficePages(indices, load, options.lang, signal, update), '-ocr.txt');
    });
  } catch (error) {
    if (signal.aborted) throw new DOMException('已取消文档转换', 'AbortError');
    if (/[\u4e00-\u9fff]/.test(error?.message)) throw error;
    throw new Error('无法处理此文档，请检查文件是否完整、已解密或换用较小的文件');
  }
}

async function officePageSize(pdf, number) {
  const page = await pdf.getPage(number);
  const { width, height } = page.getViewport({ scale: 1 });
  page.cleanup();
  return { width, height };
}

async function compressOfficePdf(pdf, file, quality = 0.7, update) {
  if (!Number.isFinite(quality) || quality < 0.4 || quality > 0.9) throw new Error('压缩质量请选择 40% 到 90%');
  const { PDFDocument } = await loadPdfToolLibrary();
  const output = await PDFDocument.create();
  let bytes = 0;
  for (let number = 1; number <= pdf.numPages; number++) {
    update('正在压缩第 ' + number + ' / ' + pdf.numPages + ' 页，重建后文字不可选，链接失效');
    const { width, height } = await officePageSize(pdf, number);
    const canvas = await renderPdfPage(pdf, number, 1800);
    try {
      const jpg = await imageCanvasBlob(canvas, 'image/jpeg', quality);
      bytes += jpg.size;
      if (bytes >= file.size) return file;
      if (bytes > 192 * 1024 * 1024) throw new Error('重建后的页面超过 192 MB，请分段处理');
      const image = await output.embedJpg(await jpg.arrayBuffer());
      output.addPage([width, height]).drawImage(image, { width, height });
      await image.embed();
    } finally {
      canvas.width = 0;
    }
  }
  const blob = await savePdfToolDocument(output);
  return blob.size < file.size ? blob : file;
}

async function makeLongPdfImage(pdf, indices, update) {
  const ratios = [];
  let widest = 0;
  let total = 0;
  for (const index of indices) {
    update('正在测量第 ' + (index + 1) + ' 页...');
    const { width, height } = await officePageSize(pdf, index + 1);
    widest = Math.max(widest, width * 2);
    ratios.push(height / width);
    total += height / width;
  }
  // 先计算能放进同一张画布的最大宽度，整份文档太长时避免把字缩到无法辨认。
  const width = Math.floor(Math.min(widest, 1920, 32767 / total, Math.sqrt(32000000 / total)));
  if (width < Math.min(480, Math.floor(widest))) throw new Error('长图过长，请缩小页码范围后分段导出');
  const heights = ratios.map(ratio => Math.max(1, Math.floor(width * ratio)));
  const ctx = imageSurface(width, heights.reduce((a, b) => a + b, 0), true);
  try {
    let y = 0;
    for (const [position, index] of indices.entries()) {
      update('正在拼接第 ' + (position + 1) + ' / ' + indices.length + ' 页');
      const canvas = await renderPdfPage(pdf, index + 1);
      ctx.drawImage(canvas, 0, y, width, heights[position]);
      y += heights[position];
      canvas.width = 0;
    }
    return await imageCanvasBlob(ctx.canvas, 'image/png');
  } finally {
    ctx.canvas.width = 0;
  }
}

async function compareOfficePdfs(before, after, indices, update) {
  const pages = [];
  let total = 0;
  for (const index of indices) {
    const number = index + 1;
    update('正在对比第 ' + number + ' 页...');
    const docs = [before, after];
    const sizes = await Promise.all(docs.map(pdf =>
      number <= pdf.numPages ? officePageSize(pdf, number) : { width: 0, height: 0 }));
    const width = Math.max(...sizes.map(size => size.width));
    const height = Math.max(...sizes.map(size => size.height));
    const scale = Math.min(2, 1600 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const ctx = imageSurface(Math.max(w, 320), h + 42, true);
    try {
      // 两份原稿统一倍率和左上角，不独立拉伸。缺失的页面按白纸对比。
      async function pixels(i) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        if (sizes[i].width) {
          const limit = Math.max(sizes[i].width, sizes[i].height) * scale;
          const canvas = await renderPdfPage(docs[i], number, limit);
          ctx.drawImage(canvas, 0, 0);
          canvas.width = 0;
        }
        return ctx.getImageData(0, 0, w, h);
      }
      const a = (await pixels(0)).data;
      const diff = await pixels(1);
      const b = diff.data;
      let changed = false;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 28) {
          b[i] = 225;
          b[i + 1] = 28;
          b[i + 2] = 53;
          changed = true;
        } else {
          b[i] = b[i + 1] = b[i + 2] = 65 + (b[i] + b[i + 1] + b[i + 2]) * 190 / 765;
        }
      }
      const sizeChanged = sizes[0].width !== sizes[1].width || sizes[0].height !== sizes[1].height;
      const status = !sizes[0].width ? '新增页面' : !sizes[1].width ? '删除页面'
        : sizeChanged ? '页面尺寸变化' : changed ? '红色为差异' : '未发现明显差异';
      ctx.putImageData(diff, 0, 42);
      ctx.fillStyle = '#f1f4fa';
      ctx.fillRect(0, 0, ctx.canvas.width, 42);
      ctx.fillStyle = '#152439';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText('第 ' + number + ' 页 · ' + status, 12, 28);
      const jpg = await imageCanvasBlob(ctx.canvas, 'image/jpeg', 0.93);
      total += jpg.size;
      if (total > 192 * 1024 * 1024) throw new Error('对比结果超过 192 MB，请按页码分段处理');
      pages.push(new File([jpg], number + '.jpg', { type: jpg.type }));
    } finally {
      ctx.canvas.width = 0;
    }
  }
  update('正在生成对比报告...');
  return imagesToPdf(pages);
}

async function loadOfficeArchive(file) {
  const zip = createZip();
  try {
    return await zip.loadAsync(await file.arrayBuffer());
  } catch {
    throw new Error('无法打开“' + file.name + '”，请确认文件完整且未加密');
  }
}

async function extractWordImages(file, update) {
  const archive = await loadOfficeArchive(file);
  if (!archive.file('word/document.xml')) throw new Error('不是有效的 DOCX 文档');
  const images = archive.file(/^word\/media\/[^/\\]+\.(?:jpe?g|png|gif|webp|bmp|svg|tiff?|emf|wmf|ico|heic|avif|wdp|emz|wmz)$/i);
  if (!images.length) throw new Error('文档中没有找到可提取的内嵌图片');
  const zip = createZip();
  let total = 0;
  for (const [index, image] of images.entries()) {
    update('正在提取第 ' + (index + 1) + ' / ' + images.length + ' 张图片');
    const bytes = await image.async('uint8array');
    total += bytes.length;
    if (total > 192 * 1024 * 1024) throw new Error('图片总量超过 192 MB，请拆分 Word 文档');
    zip.file(image.name.split('/').pop(), bytes);
  }
  return zip.generateAsync({ type: 'blob' });
}

async function recognizeOfficePages(indices, load, lang, signal, update) {
  update('正在加载本地文字识别组件和语言包，首次使用需联网...');
  const cdn = 'https://cdn.jsdelivr.net/npm/';
  const dist = cdn + 'tesseract.js@6.0.1/dist/';
  const ocr = await loadBrowserLibrary(dist + 'tesseract.min.js', 'Tesseract', '文字识别组件');
  signal.throwIfAborted();
  let interrupt;
  const interrupted = new Promise((resolve, reject) => { interrupt = reject; });
  const cancel = () => interrupt(signal.reason);
  const failed = () => interrupt(new Error('文字识别组件或语言包加载失败，请检查网络后重试'));
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(failed, 90000);
  let worker;
  let pending;
  let label = '';
  try {
    pending = ocr.createWorker(lang === 'eng' ? 'eng' : 'chi_sim+eng', 1, {
      workerPath: dist + 'worker.min.js',
      corePath: cdn + 'tesseract.js-core@6.0.0',
      errorHandler: failed,
      logger: event => {
        if (!signal.aborted && event.status === 'recognizing text') {
          update(label + ' · ' + Math.round(event.progress * 100) + '%');
        }
      }
    });
    worker = await Promise.race([pending, interrupted]);
    clearTimeout(timer);
    const text = [];
    for (const index of indices) {
      label = '正在识别第 ' + (index + 1) + ' 页';
      update(label);
      const canvas = await load(index);
      try {
        signal.throwIfAborted();
        const { data } = await Promise.race([worker.recognize(canvas), interrupted]);
        text.push(data.text.trim());
      } finally {
        canvas.width = 0;
      }
    }
    if (!text.some(Boolean)) throw new Error('没有识别到文字，请换用更清晰的图片或页面');
    return new Blob([text.join('\n\n')], { type: 'text/plain;charset=utf-8' });
  } catch (error) {
    if (!worker) throw new Error('文字识别组件或语言包加载失败，请检查网络后重试');
    if (/[\u4e00-\u9fff]/.test(error?.message)) throw error;
    throw new Error('识别失败，请换用更清晰的图片或分段处理');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    if (worker) await worker.terminate();
    else pending?.then(late => late.terminate()).catch(() => {});
  }
}

async function readOfficeXml(archive, path) {
  const entry = archive.file(path);
  if (!entry) throw new Error('工作簿缺少必要数据，请检查是否为有效的 XLSX 文件');
  const xml = await entry.async('string');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('无法解析工作簿中的表格数据');
  return doc;
}

function spreadsheetValue(cell, strings) {
  const type = cell.getAttribute('t');
  const raw = cell.querySelector('v')?.textContent;
  if (type === 'inlineStr') return cell.querySelector('is')?.textContent ?? '';
  if (!raw && cell.querySelector('f')) throw new Error('公式缺少计算结果，请用 Excel 打开并保存后再转换');
  if (!raw) return null;
  if (type === 's') {
    const value = strings[Number(raw)];
    if (value === undefined) throw new Error('工作簿的共享文本缺失，请重新保存后再转换');
    return value;
  }
  if (type === 'b') return raw === '1' || raw === 'true';
  if (!type || type === 'n') {
    const number = Number(raw);
    if (Number.isFinite(number) && Math.abs(number) <= Number.MAX_SAFE_INTEGER) return number;
  }
  return raw;
}

function spreadsheetCsvCell(value) {
  let text = String(value ?? '');
  // 防止文本单元格在重新打开 CSV 时被当作公式。负数等实际数值不加前缀。
  if (typeof value === 'string' && /^\s*[=+@-]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

async function readFirstSheet(file, update) {
  const archive = await loadOfficeArchive(file);
  const workbook = await readOfficeXml(archive, 'xl/workbook.xml');
  const links = await readOfficeXml(archive, 'xl/_rels/workbook.xml.rels');
  const first = workbook.querySelector('sheets > sheet');
  const id = first && Array.from(first.attributes).find(attr => attr.localName === 'id')?.value;
  const link = Array.from(links.querySelectorAll('Relationship')).find(entry => entry.getAttribute('Id') === id);
  if (!link || link.getAttribute('TargetMode') === 'External') throw new Error('找不到第一张工作表');
  const path = link.getAttribute('Target') || '';
  const sheet = await readOfficeXml(archive, path.startsWith('/') ? path.slice(1) : 'xl/' + path);
  const strings = [];
  if (archive.file('xl/sharedStrings.xml')) {
    const doc = await readOfficeXml(archive, 'xl/sharedStrings.xml');
    for (const item of doc.querySelectorAll('si')) strings.push(item.textContent);
  }
  update('正在转换工作表“' + first.getAttribute('name') + '”...');
  let width = 0;
  const rows = [];
  for (const row of sheet.querySelectorAll('sheetData > row')) {
    const values = [];
    for (const cell of row.querySelectorAll('c')) {
      const ref = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
      let column = ref ? 0 : values.length + 1;
      if (ref) for (const ch of ref) column = column * 26 + ch.charCodeAt(0) - 64;
      if (column > 16384) throw new Error('工作表列数超出 Excel 的范围');
      const value = spreadsheetValue(cell, strings);
      if (value !== null) values[column - 1] = value;
    }
    if (!values.length) continue;
    width = Math.max(width, values.length);
    rows.push(values);
    if (width * rows.length > 1000000) throw new Error('工作表过大，请拆分为不超过 100 万个单元格的表格');
  }
  if (!rows.length) throw new Error('第一张工作表没有数据');
  return { rows, width };
}

async function exportSpreadsheet(file, target, update) {
  const { rows, width } = await readFirstSheet(file, update);
  if (target === 'csv') {
    const csv = rows.map(row => Array.from({ length: width }, (_, i) => spreadsheetCsvCell(row[i])).join(','));
    return new Blob(['\ufeff', csv.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  }
  const header = rows.shift();
  const used = new Set();
  const keys = Array.from({ length: width }, (_, i) => {
    const name = String(header[i] ?? '').trim() || '列' + (i + 1);
    let key = name;
    let suffix = 2;
    while (used.has(key)) key = name + '_' + suffix++;
    used.add(key);
    return key;
  });
  const records = rows.map(row => Object.fromEntries(keys.map((key, i) => [key, row[i] ?? null])));
  return new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' });
}
