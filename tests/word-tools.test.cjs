const assert = require('node:assert/strict');
const { test } = require('node:test');
const JSZip = require('jszip');
const { openConverter, readDownload, textFile } = require('./browser-test-utils.cjs');

const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const officeRelationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const wordMimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function createWordFixture() {
  const archive = new JSZip();
  archive.file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="${wordMimeType}.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`);
  archive.file('_rels/.rels', `<Relationships xmlns="${packageRelationships}">
  <Relationship Id="document" Type="${officeRelationships}/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  archive.file('word/_rels/document.xml.rels', `<Relationships xmlns="${packageRelationships}">
  <Relationship Id="styles" Type="${officeRelationships}/styles" Target="styles.xml"/>
  <Relationship Id="guide" Type="${officeRelationships}/hyperlink" Target="https://example.com/guide(chapter)" TargetMode="External"/>
  <Relationship Id="reference" Type="${officeRelationships}/hyperlink" Target="urn:example:reference" TargetMode="External"/>
  <Relationship Id="image" Type="${officeRelationships}/image" Target="media/pixel.png"/>
</Relationships>`);
  archive.file('word/styles.xml', `<w:styles xmlns:w="${wordNamespace}">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/></w:style>
</w:styles>`);
  archive.file('word/document.xml', `<w:document xmlns:w="${wordNamespace}" xmlns:r="${officeRelationships}" xmlns:v="urn:schemas-microsoft-com:vml">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>会议记录</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t xml:space="preserve">正文： </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>重点</w:t></w:r>
      <w:r><w:t xml:space="preserve"> [备忘] </w:t></w:r>
      <w:hyperlink r:id="guide"><w:r><w:t>指南</w:t></w:r></w:hyperlink>
      <w:r><w:t xml:space="preserve"> / </w:t></w:r>
      <w:hyperlink r:id="reference"><w:r><w:t>参考编号</w:t></w:r></w:hyperlink>
    </w:p>
    <w:p><w:r><w:pict><v:shape><v:imagedata r:id="image"/></v:shape></w:pict></w:r></w:p>
  </w:body>
</w:document>`);
  archive.file('word/media/pixel.png', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhVgAAAAASUVORK5CYII=', { base64: true });

  return archive.generateAsync({ type: 'nodebuffer' });
}

async function downloadWordConversion(page, format, filename) {
  await page.locator('#target-format').selectOption(format);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '开始转换' }).click()
  ]);
  assert.equal(download.suggestedFilename(), filename);

  return (await readDownload(download)).toString('utf8');
}

test('Word 导出 Markdown 保留基本格式和网页链接，纯文本保留段落', async t => {
  const page = await openConverter(t);
  await page.locator('#file-input').setInputFiles({
    name: '会议.docx', mimeType: wordMimeType, buffer: await createWordFixture()
  });

  const markdown = await downloadWordConversion(page, 'md', '会议.md');
  assert.equal(markdown, '# 会议记录\n\n正文： **重点** \\[备忘\\] [指南](https://example.com/guide%28chapter%29) / 参考编号');

  const text = await downloadWordConversion(page, 'txt', '会议.txt');
  assert.equal(text, '会议记录\n\n正文： 重点 [备忘] 指南 / 参考编号');
});

test('损坏的单个 Word 文件显示可理解的错误', async t => {
  const page = await openConverter(t);
  await page.locator('#file-input').setInputFiles({
    name: '损坏.docx', mimeType: wordMimeType, buffer: Buffer.from('不是 Word 文档')
  });
  await page.locator('#target-format').selectOption('txt');
  await page.getByRole('button', { name: '开始转换' }).click();

  const error = page.getByText('无法读取此 Word 文件，请确认它是有效的 .docx 文档', { exact: false });
  await error.waitFor({ state: 'visible' });
});

test('批量 Word 转换切回逐个模式，损坏的文件不阻止其余文件下载', async t => {
  const page = await openConverter(t);
  const input = page.locator('#file-input');
  const mode = page.locator('#batch-mode');
  await input.setInputFiles([textFile('一.txt', '一'), textFile('二.txt', '二')]);
  await mode.selectOption('merge');
  await page.locator('#remove-file').click();
  await input.setInputFiles([
    { name: '损坏.docx', mimeType: wordMimeType, buffer: Buffer.from('不是 Word 文档') },
    { name: '会议.docx', mimeType: wordMimeType, buffer: await createWordFixture() }
  ]);
  assert.equal(await mode.inputValue(), 'individual');
  assert.equal(await mode.locator('option[value="merge"]').isDisabled(), true);
  await page.locator('#target-format').selectOption('txt');
  await page.getByRole('button', { name: '开始转换' }).click();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '下载成功文件（ZIP）' }).click()
  ]);
  const results = await JSZip.loadAsync(await readDownload(download));
  assert.deepEqual(Object.keys(results.files), ['会议.txt']);
  assert.match(await results.file('会议.txt').async('string'), /^会议记录\n\n/);
});
