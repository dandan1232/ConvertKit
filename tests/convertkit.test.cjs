const assert = require('node:assert/strict');
const { test } = require('node:test');
const JSZip = require('jszip');
const { PDFDocument } = require('pdf-lib');
const { openConverter, textFile, readDownload } = require('./browser-test-utils.cjs');

test('手机上的快捷入口预选目标，移除后常规选择器仍可多选全部类型', async t => {
  const page = await openConverter(t, { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), page.getByRole('button', { name: '视频转 GIF' }).tap()
  ]);
  assert.equal(chooser.isMultiple(), false);
  await chooser.setFiles({ name: '片段.mp4', mimeType: 'video/mp4', buffer: Buffer.from('bad') });
  assert.equal(await page.inputValue('#target-format'), 'gif');
  assert.equal(await page.isVisible('#video-options'), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await page.tap('#remove-file');
  const [normal] = await Promise.all([page.waitForEvent('filechooser'), page.tap('#upload-zone')]);
  assert.equal(normal.isMultiple(), true);
  await normal.setFiles(textFile('笔记.txt', '内容'));
  assert.equal(await page.inputValue('#target-format'), '');
});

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

test('继续添加通过文件选择器追加，保留目标和文件顺序并清理旧结果', async t => {
  const page = await openConverter(t);
  const addButton = page.getByRole('button', { name: '继续添加' });
  const startButton = page.getByRole('button', { name: '开始转换' });
  const target = page.locator('#target-format');
  const rows = page.locator('#batch-file-list li');
  const results = page.locator('#batch-results');
  const addFile = async (name, contents) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), addButton.click()]);
    assert.equal(await chooser.element().getAttribute('id'), 'file-input');
    await chooser.setFiles(textFile(name, contents));
  };

  await page.locator('#file-input').setInputFiles(textFile('第一份.txt', '第一份内容'));
  await target.selectOption('html');
  await addFile('第二份.txt', '第二份内容');
  await rows.nth(1).waitFor();
  assert.match(await rows.nth(0).textContent(), /^第一份\.txt/);
  assert.match(await rows.nth(1).textContent(), /^第二份\.txt/);
  assert.equal(await target.inputValue(), 'html');

  await Promise.all([page.waitForEvent('download'), startButton.click()]);
  await results.waitFor();
  await addFile('第三份.txt', '第三份内容');
  await rows.nth(2).waitFor();
  assert.equal(await results.isHidden(), true);
  assert.equal(await target.inputValue(), 'html');

  const [download] = await Promise.all([page.waitForEvent('download'), startButton.click()]);
  const archive = await JSZip.loadAsync(await readDownload(download));
  assert.deepEqual(Object.keys(archive.files), ['第一份.html', '第二份.html', '第三份.html']);
});

test('从单文件和批量列表拖入的文件排在现有队列后，保留内部调整顺序', async t => {
  const page = await openConverter(t);
  const target = page.locator('#target-format');
  const rows = page.locator('#batch-file-list li');
  const dropTextFile = async (destination, name, contents) => {
    const dataTransfer = await page.evaluateHandle(({ name, contents }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([contents], name, { type: 'text/plain' }));
      return transfer;
    }, { name, contents });
    try {
      await destination.dispatchEvent('dragenter', { dataTransfer });
      await destination.dispatchEvent('dragover', { dataTransfer });
      await destination.dispatchEvent('drop', { dataTransfer });
    } finally {
      await dataTransfer.dispose();
    }
  };

  await page.locator('#file-input').setInputFiles(textFile('甲.txt', '甲的正文'));
  await target.selectOption('html');
  await dropTextFile(page.locator('#file-info'), '乙.txt', '乙的正文');
  await rows.nth(1).waitFor();
  assert.match(await rows.nth(0).textContent(), /^甲\.txt/);
  assert.match(await rows.nth(1).textContent(), /^乙\.txt/);
  assert.equal(await target.inputValue(), 'html');

  await page.locator('#batch-mode').selectOption('merge');
  await target.selectOption('html');
  await rows.nth(1).dragTo(rows.nth(0));
  assert.match(await rows.nth(0).textContent(), /^乙\.txt/);

  await dropTextFile(page.locator('#batch-file-list'), '丙.txt', '丙的正文');
  await rows.nth(2).waitFor();
  assert.equal(await target.inputValue(), 'html');
  assert.equal(await page.locator('#batch-mode').inputValue(), 'merge');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '开始转换' }).click()
  ]);
  assert.equal(download.suggestedFilename(), 'convertkit-merged.html');
  assert.match((await readDownload(download)).toString('utf8'), /乙的正文[\s\S]*甲的正文[\s\S]*丙的正文/);
});

test('Markdown 转 HTML 和 EPUB 时保留代码原文，正文前后分别生成列表', async t => {
  const page = await openConverter(t);
  const code = '# heading\n**bold**\n\n  <tag> & `x`\n- literal';
  const markdown = [
    '```md', code, '```', '', '- A', '- **A2**', '', '正文 `**inline**`', '', '- B',
    '# 标题', '~~~', '**keep**', '~~~'
  ].join('\n').replaceAll('\n', '\r\n');
  await page.locator('#file-input').setInputFiles(textFile('代码.md', markdown));

  for (const format of ['html', 'epub']) {
    await page.locator('#target-format').selectOption(format);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: '开始转换' }).click()
    ]);
    const data = await readDownload(download);
    const source = format === 'html' ? data.toString('utf8')
      : await (await JSZip.loadAsync(data)).file('OEBPS/content.xhtml').async('string');
    const result = await page.evaluate(({ source, format }) => {
      const doc = new DOMParser().parseFromString(source, format === 'html' ? 'text/html' : 'application/xhtml+xml');
      return {
        valid: !doc.querySelector('parsererror'),
        blocks: [...doc.querySelectorAll('body > *')].map(node => node.localName),
        code: [...doc.querySelectorAll('pre > code')].map(node => node.textContent),
        items: [...doc.querySelectorAll('ul')].map(node => [...node.children].map(item => item.textContent)),
        paragraph: doc.querySelector('p')?.textContent,
        strong: doc.querySelector('li strong')?.textContent,
        title: doc.querySelector('h1')?.textContent
      };
    }, { source, format });
    assert.deepEqual(result, {
      valid: true, blocks: ['pre', 'ul', 'p', 'ul', 'h1', 'pre'],
      code: [code, '**keep**'], items: [['A', 'A2'], ['B']],
      paragraph: '正文 **inline**', strong: 'A2', title: '标题'
    }, format);
  }
});

async function epubMetadata(page, bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const parts = await Promise.all(['content.opf', 'content.xhtml', 'toc.xhtml']
    .map(name => zip.file('OEBPS/' + name).async('string')));
  return page.evaluate(parts => {
    const [opf, content, toc] = parts.map(xml => new DOMParser().parseFromString(xml, 'application/xml'));
    const field = name => opf.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', name)[0]?.textContent;
    return {
      valid: ![opf, content, toc].some(doc => doc.querySelector('parsererror')),
      title: field('title'), author: field('creator') ?? null, language: field('language'),
      contentTitle: content.querySelector('title')?.textContent, tocTitle: toc.querySelector('a')?.textContent,
      lang: content.documentElement.getAttribute('lang')
    };
  }, parts);
}

test('批量 EPUB 独立预览和导出书架信息，空作者不生成署名', async t => {
  const page = await openConverter(t, { viewport: { width: 375, height: 812 } });
  await page.locator('#file-input').setInputFiles([textFile('甲.txt', '第一本'), textFile('乙.md', '# 第二本')]);
  await page.locator('#target-format').selectOption('epub');
  const first = page.getByRole('group', { name: '甲.txt' });
  const second = page.getByRole('group', { name: '乙.md' });
  assert.equal(await first.getByLabel('书名').inputValue(), '甲');
  assert.equal(await second.getByLabel('书名').inputValue(), '乙');
  const title = '她与他 <一> & "二"', author = "张三 & O'Neil";
  await first.getByLabel('书名').fill(title);
  await first.getByLabel('作者').fill(author);
  await first.getByLabel('语言代码').fill('en-GB');
  assert.equal(await second.getByLabel('作者').inputValue(), '');
  await second.getByLabel('作者').fill('   ');
  await page.locator('#target-format').selectOption('html');
  await page.locator('#target-format').selectOption('epub');
  assert.equal(await first.getByLabel('作者').inputValue(), author);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#convert-button').click()]);
  const archive = await JSZip.loadAsync(await readDownload(download));
  assert.deepEqual(await epubMetadata(page, await archive.file('甲.epub').async('nodebuffer')), {
    valid: true, title, author, language: 'en-GB', contentTitle: title, tocTitle: title, lang: 'en-GB'
  });
  assert.deepEqual(await epubMetadata(page, await archive.file('乙.epub').async('nodebuffer')), {
    valid: true, title: '乙', author: null, language: 'zh-CN', contentTitle: '乙', tocTitle: '乙', lang: 'zh-CN'
  });
  await second.getByLabel('作者').fill('供下次使用');
  assert.equal(await page.locator('#batch-results').isHidden(), true);
});

test('同名文档的 EPUB 默认书名可区分，合并时只设置一次，语言代码有校验', async t => {
  const page = await openConverter(t);
  await page.locator('#file-input').setInputFiles([textFile('读物.html', '<p>甲</p>'), textFile('读物.htm', '<p>乙</p>')]);
  await page.locator('#target-format').selectOption('epub');
  assert.deepEqual(await page.locator('#epub-books [name="title"]').evaluateAll(inputs => inputs.map(input => input.value)), ['读物', '读物 (2)']);
  await page.locator('#batch-mode').selectOption('merge');
  await page.locator('#target-format').selectOption('epub');
  assert.equal(await page.locator('.epub-book').count(), 1);
  await page.getByLabel('书名', { exact: true }).fill('合编');
  const language = page.getByLabel('语言代码');
  await language.fill('not a locale');
  await page.locator('#convert-button').click();
  assert.equal(await language.evaluate(input => input.validity.valid), false);
  await language.fill('fr');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#convert-button').click()]);
  assert.deepEqual(await epubMetadata(page, await readDownload(download)), {
    valid: true, title: '合编', author: null, language: 'fr', contentTitle: '合编', tocTitle: '合编', lang: 'fr'
  });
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

test('手机上混选 JPG 和 PNG 时可调整顺序并合成一份 PDF', async t => {
  const page = await openConverter(t, { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const [jpg, png] = await page.evaluate(() => {
    function imageData(width, height, mime) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').fillRect(0, 0, width, height);
      return canvas.toDataURL(mime).split(',')[1];
    }
    return [imageData(8, 4, 'image/jpeg'), imageData(4, 8, 'image/png')];
  });
  await page.locator('#file-input').setInputFiles([
    { name: '横图.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg, 'base64') },
    { name: '竖图.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }
  ]);
  assert.equal(await page.locator('#batch-mode').isHidden(), true);
  await page.getByRole('button', { name: '上移 竖图.png' }).tap();
  await page.locator('#target-format').selectOption('pdf');
  assert.equal(await page.locator('#page-range').isHidden(), true);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '生成 PDF' }).tap()
  ]);
  assert.equal(download.suggestedFilename(), 'convertkit-images.pdf');
  const pdf = await PDFDocument.load(await readDownload(download));
  assert.deepEqual(pdf.getPages().map(sheet => sheet.getWidth() > sheet.getHeight()), [false, true]);
});
