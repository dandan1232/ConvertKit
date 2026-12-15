const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

// 分块录制的无声 WebM 通常没有时长头。三个静止画面上有移动的小光标。
async function recordScreen() {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(20);
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
  const parts = [];
  const done = new Promise((resolve, reject) => {
    recorder.ondataavailable = event => parts.push(event.data);
    recorder.onstop = resolve;
    recorder.onerror = event => reject(event.error);
  });
  let started = false;
  recorder.onstart = () => { started = true; };
  const colors = ['#ed1220', '#14d534', '#1134ec'];
  try {
    recorder.start(200);
    let frame = 0;
    for (let i = 0; frame < 63 && i < 300; i++) {
      ctx.fillStyle = colors[Math.floor(frame / 21)];
      ctx.fillRect(0, 0, 320, 180);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(5 + i % 290, 20, 4, 4);
      await new Promise(resolve => setTimeout(resolve, 55));
      if (started) frame++;
    }
    recorder.stop();
    await done;
    window.screenFile = new File(parts, '演示.webm', { type: 'video/webm' });
    window.screenCues = new File([
      '1\n00:00:00,000 --> 00:00:00,650\n打开菜单，找到导入按钮。\n\n' +
      '2\n00:00:00,700 --> 00:00:01,000\n选择录屏文件。'
    ], '讲解.srt');
  } finally {
    stream.getTracks().forEach(track => track.stop());
  }
}

test('录屏提取变化步骤，生成带中文书签和解说的教程 PDF', { timeout: 90000 }, async t => {
  const page = await openConverter(t);
  page.setDefaultTimeout(30000);
  await page.evaluate(recordScreen);
  await page.evaluate(() => appendFiles([screenFile], 'tutorial'));
  assert.equal(await page.inputValue('#target-format'), 'tutorial');
  assert.ok(await page.isVisible('#speech-language'));
  await page.selectOption('#tutorial-narration', 'srt');
  assert.ok(await page.isHidden('#model-options'));
  await page.fill('#tutorial-title', '录屏操作示例');
  await page.selectOption('#tutorial-steps', '4');
  await page.setInputFiles('#tutorial-srt', {
    name: '步骤.srt', mimeType: 'text/plain', buffer: Buffer.from(await page.evaluate(() => screenCues.text()))
  });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.equal(download.suggestedFilename(), '演示-tutorial.pdf');
  const fromUI = await page.evaluate(bytes => withPdfDocument(new Blob([bytes]), async pdf => ({
    title: (await pdf.getMetadata()).info.Title, pages: pdf.numPages, first: (await pdf.getOutline())[0].title
  })), new Uint8Array(await readDownload(download)));
  assert.equal(fromUI.title, '录屏操作示例');
  assert.equal(fromUI.pages, 3);
  assert.match(fromUI.first, /打开菜单/);
  await page.selectOption('#tutorial-narration', 'none');
  assert.ok(await page.isHidden('#tutorial-srt'));
  await page.click('#remove-file');
  const result = await page.evaluate(async () => {
    const { blob, filename } = await createVideoTutorial(screenFile, {
      title: '本地导入教程', narration: 'srt', subtitle: screenCues, maxSteps: 8
    });
    return withPdfDocument(blob, async pdf => {
      const colors = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const canvas = await renderPdfPage(pdf, i, 640);
        const ctx = canvas.getContext('2d');
        colors.push([...ctx.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data].slice(0, 3));
        canvas.width = 0;
      }
      const outline = (await pdf.getOutline()).map(item => item.title);
      return { colors, filename, type: blob.type, outline, title: (await pdf.getMetadata()).info.Title };
    });
  });
  assert.equal(result.filename, '演示-tutorial.pdf');
  assert.equal(result.type, 'application/pdf');
  assert.equal(result.title, '本地导入教程');
  assert.equal(result.colors.length, 3);
  for (const [index, color] of result.colors.entries()) assert.ok(color[index] > 175, JSON.stringify(result.colors));
  assert.equal(result.outline.length, 3);
  assert.match(result.outline[0], /^\d\d:\d\d:\d\d\.\d\s+打开菜单$/);
  assert.deepEqual([...result.outline].sort(), result.outline);

  const variants = await page.evaluate(async () => {
    const variants = [];
    for (const options of [
      { maxSteps: 2, narration: 'none' },
      { start: 0.02, end: 0.09 },
      { start: 0, end: 0.9, narration: 'speech' }
    ]) {
      const { blob, note } = await createVideoTutorial(screenFile, options);
      const pdf = await PDFLib.PDFDocument.load(await blob.arrayBuffer());
      variants.push({ pages: pdf.getPageCount(), note });
    }
    return variants;
  });
  assert.deepEqual(variants.map(item => item.pages), [2, 1, 1]);
  assert.match(variants[2].note, /未识别到语音/);

  // 用现成的 SRT 替代大模型推断，离线检查语音选段、续页和书签关联。
  const speech = await page.evaluate(async () => {
    const original = window.transcribeFile;
    let settings;
    try {
      window.transcribeFile = async (file, { start, end, language }) => {
        settings = [file.name, start, end, language];
        const text = '1\n00:00:00,250 --> 00:00:00,700\n选择文件，' + '这是需要保留的完整讲解。'.repeat(34);
        return { blob: new Blob([text]) };
      };
      const { blob, note } = await createVideoTutorial(screenFile, {
        start: 0.2, end: 0.8, narration: 'speech', language: 'english'
      });
      return withPdfDocument(blob, async pdf => ({
        settings, note, pages: pdf.numPages, bookmarks: (await pdf.getOutline()).map(item => item.title)
      }));
    } finally {
      window.transcribeFile = original;
    }
  });
  assert.deepEqual(speech.settings, ['演示.webm', 0.2, 0.8, 'english']);
  assert.equal(speech.note, undefined);
  assert.equal(speech.pages, 2);
  assert.equal(speech.bookmarks.length, 1);
  assert.match(speech.bookmarks[0], /选择文件/);

  await assert.rejects(page.evaluate(() =>
    createVideoTutorial(screenFile, { narration: 'srt', subtitle: screenCues, start: 1.1 })), /字幕没有覆盖/);
  await assert.rejects(page.evaluate(() =>
    createVideoTutorial(screenFile, { start: 2, end: 1 })), /起止时间/);
  await assert.rejects(page.evaluate(() =>
    createVideoTutorial(screenFile, { maxSteps: 25 })), /步骤上限/);
  await assert.rejects(page.evaluate(() => {
    const controller = new AbortController();
    return createVideoTutorial(screenFile, { signal: controller.signal }, message => {
      if (message.includes('比对')) controller.abort();
    });
  }), /取消/);
});
