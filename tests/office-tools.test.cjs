const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { openConverter } = require('./browser-test-utils.cjs');

async function openOffice(t) {
  const page = await openConverter(t);
  return page;
}

test('实际转换器只在文件匹配时提供办公选项，PDF 可按页下载长图', async t => {
  const page = await openOffice(t);
  const files = await page.evaluate(async () => {
    const { PDFDocument } = await loadPdfToolLibrary();
    const pdf = await PDFDocument.create();
    pdf.addPage([140, 200]);
    pdf.addPage([140, 300]);
    const bytes = await pdf.save();
    appendFiles([new File([bytes], '旧版.pdf')]);
    return Array.from(bytes);
  });
  await page.selectOption('#target-format', 'ocr');
  assert.ok(await page.isVisible('#ocr-lang'));
  await page.selectOption('#target-format', 'pdflong');
  await page.fill('#page-range', '2');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.equal(download.suggestedFilename(), '旧版-long.png');
  await page.evaluate(bytes => appendFiles([new File([new Uint8Array(bytes)], '新版.pdf')]), files);
  await page.selectOption('#target-format', 'pdfdiff');
  const [diff] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.equal(diff.suggestedFilename(), '旧版-diff.pdf');
});

test('PDF 压缩保留纸张尺寸，重建更大时原样返回，长图按页码去重和排序', async t => {
  const page = await openOffice(t);
  const result = await page.evaluate(async () => {
    const { PDFDocument, rgb } = await loadPdfToolLibrary();
    const pdf = await PDFDocument.create();
    for (const color of [rgb(1, 0, 0), rgb(0, 0, 1)]) {
      pdf.addPage([120, 160]).drawRectangle({ x: 0, y: 0, width: 120, height: 160, color });
    }
    const small = new File([await pdf.save()], '原图.pdf');
    const unchanged = await convertOffice([small], 'pdfcompress');
    const long = await convertOffice([small], 'pdflong', { range: '2,1,2' });
    const bitmap = await createImageBitmap(long.blob);
    const ctx = imageSurface(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const pixel = y => Array.from(ctx.getImageData(60, y, 1, 1).data);
    const picture = imageSurface(500, 500);
    const noise = picture.createImageData(500, 500);
    for (let i = 0; i < noise.data.length; i += 4) {
      noise.data[i] = (i * 17 >> 3) % 256;
      noise.data[i + 1] = (i * 47 >> 5) % 256;
      noise.data[i + 2] = (i * 97 >> 7) % 256;
      noise.data[i + 3] = 255;
    }
    picture.putImageData(noise, 0, 0);
    const png = await imageCanvasBlob(picture.canvas, 'image/png');
    const scan = await PDFDocument.create();
    const embedded = await scan.embedPng(await png.arrayBuffer());
    scan.addPage([101, 155]).drawImage(embedded, { width: 101, height: 155 });
    const large = new File([await scan.save()], '扫描.pdf');
    const compressed = await convertOffice([large], 'pdfcompress', { quality: 0.5 });
    const decoded = await PDFDocument.load(await compressed.blob.arrayBuffer());
    return {
      unchanged: unchanged.blob === small, reduced: compressed.blob.size < large.size,
      sizes: decoded.getPages().map(p => p.getSize()),
      long: [long.blob.type, ctx.canvas.width, ctx.canvas.height, pixel(10), pixel(330)]
    };
  });
  assert.equal(result.unchanged, true);
  assert.equal(result.reduced, true);
  assert.deepEqual(result.sizes, [{ width: 101, height: 155 }]);
  assert.deepEqual(result.long, ['image/png', 240, 640, [0, 0, 255, 255], [255, 0, 0, 255]]);
});

test('对比 PDF 在变更和新增区域标红，原有相同颜色转为灰度', async t => {
  const page = await openOffice(t);
  const result = await page.evaluate(async () => {
    const { PDFDocument, PDFName, rgb } = await loadPdfToolLibrary();
    const makePdf = async (color, count) => {
      const pdf = await PDFDocument.create();
      for (let i = 0; i < count; i++) {
        const sheet = pdf.addPage([240, 160]);
        sheet.drawRectangle({ x: 0, y: 0, width: 120, height: 160, color });
        sheet.drawRectangle({ x: 120, y: 0, width: 120, height: 160, color: rgb(1, 0, 0) });
      }
      return new File([await pdf.save()], '画册.pdf');
    };
    const files = [await makePdf(rgb(0, 0, 0), 1), await makePdf(rgb(0, 1, 0), 2)];
    const output = await convertOffice(files, 'pdfdiff');
    const report = await PDFDocument.load(await output.blob.arrayBuffer());
    const results = [];
    for (const sheet of report.getPages()) {
      const objects = sheet.node.Resources().lookup(PDFName.of('XObject'));
      const jpg = new Blob([objects.lookup(objects.keys()[0]).contents], { type: 'image/jpeg' });
      const bitmap = await createImageBitmap(jpg);
      const ctx = imageSurface(bitmap.width, bitmap.height);
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      results.push([100, 300].map(x => {
        const [r, g, b] = ctx.getImageData(x, 160, 1, 1).data;
        return r - Math.max(g, b) > 100;
      }));
    }
    return results;
  });
  assert.deepEqual(result, [[true, false], [true, true]]);
  await assert.rejects(page.evaluate(() => convertOffice([], 'pdfdiff')), /两份 PDF/);
});

test('DOCX 媒体目录仅提取图片并保留原始字节，空文档和取消操作给出提示', async t => {
  const page = await openOffice(t);
  const result = await page.evaluate(async () => {
    const doc = createZip();
    doc.file('word/document.xml', '<document/>');
    doc.file('word/media/片段.mp4', 'empty');
    const png = await imageCanvasBlob(imageSurface(5, 4, true).canvas, 'image/png');
    doc.file('word/media/图一.png', png);
    doc.file('word/media/图二.svg', '<svg/>');
    const file = new File([await doc.generateAsync({ type: 'blob' })], '工作.docx');
    const result = await convertOffice([file], 'wordimages');
    const out = await createZip().loadAsync(await result.blob.arrayBuffer());
    const first = await out.file('图一.png').async('uint8array');
    const original = new Uint8Array(await png.arrayBuffer());
    return [Object.keys(out.files), first.length === original.length && first.every((b, i) => b === original[i]),
      await out.file('图二.svg').async('string')];
  });
  assert.deepEqual(result, [['图一.png', '图二.svg'], true, '<svg/>']);
  await assert.rejects(page.evaluate(async () => {
    const zip = createZip().file('word/document.xml', '<document/>');
    return convertOffice([new File([await zip.generateAsync({ type: 'blob' })], '空.docx')], 'wordimages');
  }), /没有找到/);
  await assert.rejects(page.evaluate(() =>
    convertOffice([new File([], '空.pdf')], 'ocr', { signal: AbortSignal.abort() })), /已取消/);
});

test('XLSX 按工作簿首表关系取值，CSV 转义，JSON 保留类型、缺列和重复标题', async t => {
  const page = await openOffice(t);
  const result = await page.evaluate(async () => {
    const zip = createZip();
    zip.file('xl/workbook.xml', '<workbook xmlns:r="urn:rel"><sheets><sheet name="明细" r:id="rId3"/></sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId3" Target="/xl/worksheets/sheet3.xml"/></Relationships>');
    zip.file('xl/sharedStrings.xml', '<sst><si><t>名称</t></si><si><t>含,逗号"和引号</t></si></sst>');
    zip.file('xl/worksheets/sheet3.xml', [
      '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>0</v></c></row>',
      '<row><c r="A2" t="s"><v>1</v></c><c r="C2" t="b"><v>0</v></c></row>',
      '<row><c r="A3" t="inlineStr"><is><t>=TEST</t></is></c><c r="B3"><f>2+3</f><v>5</v></c></row>',
      '</sheetData></worksheet>'
    ].join(''));
    const file = new File([await zip.generateAsync({ type: 'blob' })], '数据.xlsx');
    const csv = await convertOffice([file], 'csv');
    const json = await convertOffice([file], 'json');
    return [await csv.blob.text(), JSON.parse(await json.blob.text())];
  });
  assert.equal(result[0], '名称,名称,\r\n"含,逗号""和引号",,false\r\n\'=TEST,5,');
  assert.deepEqual(result[1], [
    { 名称: '含,逗号"和引号', 名称_2: null, 列3: false },
    { 名称: '=TEST', 名称_2: 5, 列3: null }
  ]);
});

test('离线加载真实 OCR 引擎和语言包，识别英文图片和指定的扫描 PDF 页', { timeout: 120000 }, async t => {
  const page = await openOffice(t);
  const paths = new Map([
    ['tesseract.js@6.0.1/dist/tesseract.min.js', 'tesseract.js/dist/tesseract.min.js'],
    ['tesseract.js@6.0.1/dist/worker.min.js', 'tesseract.js/dist/worker.min.js']
  ]);
  for (const name of ['tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js']) {
    paths.set('tesseract.js-core@6.0.0/' + name, 'tesseract.js-core/' + name);
  }
  for (const lang of ['eng', 'chi_sim']) {
    const trained = '@tesseract.js-data/' + lang + '/4.0.0_best_int/' + lang + '.traineddata.gz';
    paths.set(trained, trained);
  }
  await page.route('https://cdn.jsdelivr.net/npm/**', route => {
    const file = paths.get(route.request().url().split('/npm/')[1]);
    if (!file) return route.fallback();
    return route.fulfill({
      path: require.resolve(file), headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: file.endsWith('.gz') ? 'application/octet-stream' : 'text/javascript'
    });
  });
  const result = await page.evaluate(async () => {
    const ctx = imageSurface(700, 180, true);
    ctx.fillStyle = '#000';
    ctx.font = 'bold 84px Arial, sans-serif';
    ctx.fillText('TEST 4826', 60, 120);
    const png = await imageCanvasBlob(ctx.canvas, 'image/png');
    const image = new File([png], '原图.png', { type: png.type });
    const text = await convertOffice([image], 'ocr', { lang: 'eng' });
    const { PDFDocument } = await loadPdfToolLibrary();
    const scan = await PDFDocument.create();
    scan.addPage([350, 90]);
    const embedded = await scan.embedPng(await png.arrayBuffer());
    scan.addPage([350, 90]).drawImage(embedded, { width: 350, height: 90 });
    const pdf = new File([await scan.save()], '扫描.pdf');
    const recognized = await convertOffice([pdf], 'ocr', { range: '2' });
    return [await text.blob.text(), await recognized.blob.text()];
  });
  assert.match(result[0], /TEST\s*4826/i);
  assert.match(result[1].replace(/\s/g, ''), /4826/);
});
