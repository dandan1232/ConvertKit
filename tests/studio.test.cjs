const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PDFDocument, rgb } = require('pdf-lib');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

async function openStudio(t) {
  const page = await openConverter(t);
  page.setDefaultTimeout(30000);
  // 在缩小的画面中统计明显的红蓝色块，避开书脊、倒影和翻页阴影。
  await page.evaluate(() => {
    window.countColors = source => {
      const canvas = document.createElement('canvas');
      canvas.width = 80;
      canvas.height = 48;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(source, 0, 0, 80, 48);
      const pixels = ctx.getImageData(0, 0, 80, 48).data;
      const colors = { red: 0, blue: 0, clear: 0 };
      for (let i = 0; i < pixels.length; i += 4) {
        const [r, g, b, a] = pixels.subarray(i, i + 4);
        if (!a) colors.clear++;
        if (r > Math.max(g, b) + 100) colors.red++;
        if (b > Math.max(g, r) + 100) colors.blue++;
      }
      return colors;
    };
  });
  return page;
}

async function selectPhotos(page, colors) {
  const fixtures = await page.evaluate(colors => colors.map(color => {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 270;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 200, 270);
    return canvas.toDataURL().split(',')[1];
  }), colors);
  await page.locator('#file-input').setInputFiles(fixtures.map((bytes, i) => ({
    name: colors[i] + '.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64')
  })));
}

async function preview(page) {
  await page.click('#studio-preview');
  await page.locator('#studio-canvas').waitFor();
  await page.waitForFunction(() => !document.querySelector('#convert-button').disabled);
  return page.locator('#studio-canvas').evaluate(canvas => countColors(canvas));
}

async function seek(page, seconds) {
  return page.locator('#studio-seek').evaluate(async (slider, seconds) => {
    slider.value = String(seconds);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(resolve => requestAnimationFrame(resolve));
    return countColors(document.querySelector('#studio-canvas'));
  }, seconds);
}

async function exportStudio(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 150000 }),
    page.click('#convert-button')
  ]);
  return { name: download.suggestedFilename(), bytes: await readDownload(download) };
}

test('单张图片无需预览即可生成透明背景的 3D 书封 PNG', async t => {
  const page = await openStudio(t);
  await selectPhotos(page, ['red']);
  await page.selectOption('#target-format', 'cover');
  const { name, bytes } = await exportStudio(page);
  assert.match(name, /-cover\.png$/);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const result = await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const result = { width: bitmap.width, height: bitmap.height, ...countColors(bitmap) };
    bitmap.close();
    return result;
  }, new Uint8Array(bytes));
  assert.deepEqual([result.width, result.height], [1280, 1440]);
  assert.ok(result.red > 100 && result.clear > 100);
});

test('调整图片顺序重建翻书预览，五张图导出的 8 秒视频能实际播放', { timeout: 210000 }, async t => {
  const page = await openStudio(t);
  await selectPhotos(page, ['red', 'blue', 'lime', 'orange', 'purple']);
  await page.selectOption('#target-format', 'book');
  await page.setInputFiles('#movie-srt', {
    name: '片尾.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:07,000 --> 00:00:08,000\n结束')
  });
  assert.ok((await preview(page)).red > 100);
  await page.locator('#batch-file-list [data-action="down"]').first().click();
  await page.locator('#studio-canvas').waitFor({ state: 'hidden' });
  assert.ok((await preview(page)).blue > 100);
  assert.equal(await page.locator('#movie-srt').evaluate(input => input.files[0]?.name), '片尾.srt');
  assert.ok((await seek(page, 3)).red > 100);
  const { name, bytes } = await exportStudio(page);
  assert.match(name, /-book\.(mp4|webm)$/);
  const type = name.endsWith('.mp4') ? 'video/mp4' : 'video/webm';
  const result = await page.evaluate(async ({ data, type }) => {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    try {
      await new Promise((resolve, reject) => {
        video.onloadeddata = resolve;
        video.onerror = () => reject(new Error(video.error.message));
        video.src = url;
      });
      // loadeddata 可能早于解码器交付首帧，定位到封面停留时段后再读取像素。
      await new Promise((resolve, reject) => {
        video.onseeked = resolve;
        video.onerror = () => reject(new Error(video.error.message));
        video.currentTime = 0.1;
      });
      const first = countColors(video);
      await video.play();
      await new Promise(resolve => { video.ontimeupdate = resolve; });
      video.pause();
      return {
        width: video.videoWidth, height: video.videoHeight, duration: video.duration,
        played: video.currentTime > 0.1, first
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }, { data: bytes.toString('base64'), type });
  assert.deepEqual([result.width, result.height], [1280, 720]);
  assert.ok(result.played, '成片可以正常播放');
  assert.ok(result.first.blue > 100, '成片封面使用排序后的蓝色图片');
  // 浏览器实时录制的 WebM 可能未写入时长。
  if (type === 'video/mp4' || Number.isFinite(result.duration)) {
    assert.ok(Math.abs(result.duration - 8) < 0.6, '实际时长为 ' + result.duration);
  }
});

test('PDF 改页码或切换目标时清除预览，电子相册按所选页序每页播放两秒', async t => {
  const page = await openStudio(t);
  const pdf = await PDFDocument.create();
  for (const color of [rgb(1, 0, 0), rgb(0, 1, 0), rgb(0, 0, 1)]) {
    const sheet = pdf.addPage([200, 270]);
    sheet.drawRectangle({ x: 0, y: 0, width: 200, height: 270, color });
  }
  await page.locator('#file-input').setInputFiles({
    name: '作品集.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save())
  });
  const canvas = page.locator('#studio-canvas');
  await page.selectOption('#target-format', 'cover');
  await page.fill('#page-range', '3');
  assert.ok((await preview(page)).blue > 100);
  await page.fill('#page-range', '1');
  await canvas.waitFor({ state: 'hidden' });
  assert.ok((await preview(page)).red > 100);
  await page.selectOption('#target-format', 'album');
  await canvas.waitFor({ state: 'hidden' });
  await page.fill('#page-range', '3,1');
  assert.ok((await preview(page)).blue > 100);
  assert.equal(Number(await page.locator('#studio-seek').getAttribute('max')), 4);
  assert.ok((await seek(page, 2.5)).red > 100);
  await seek(page, 0);
  await page.click('#studio-play');
  await page.waitForFunction(() => document.querySelector('#studio-seek').valueAsNumber > 0);
  await page.click('#convert-button');
  await page.click('#cancel-conversion');
  await page.locator('#status-message').filter({ hasText: '已取消转换' }).waitFor();
  assert.equal(await page.isEnabled('#convert-button'), true);
});
