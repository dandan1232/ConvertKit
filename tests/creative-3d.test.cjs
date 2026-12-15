const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { openConverter } = require('./browser-test-utils.cjs');

async function openCreative(t) {
  const cdn = 'https://cdn.jsdelivr.net/npm/three@0.180.0/';
  const root = path.resolve(path.dirname(require.resolve('three')), '..');
  const page = await openConverter(t, {}, {
    preparePage: page => page.route(cdn + '**', route => route.fulfill({
      path: path.join(root, route.request().url().slice(cdn.length)),
      headers: { 'Access-Control-Allow-Origin': '*' }
    }))
  });
  if (await page.evaluate(() => typeof createPromoScene !== 'function')) {
    await page.addScriptTag({ path: path.join(__dirname, '..', 'creative-3d.js') });
  }
  return page;
}

test('3D 宣传片的转场从全景推近至特写，手机与电脑屏幕持续更新录屏', async t => {
  const page = await openCreative(t);
  const results = await page.evaluate(async () => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    ctx.canvas.width = 1280;
    ctx.canvas.height = 720;
    const results = [];
    for (const device of ['laptop', 'phone']) {
      const source = document.createElement('canvas').getContext('2d');
      source.canvas.width = device === 'laptop' ? 640 : 180;
      source.canvas.height = 360;
      const video = document.createElement('video');
      video.muted = true;
      video.srcObject = source.canvas.captureStream(0);
      const track = video.srcObject.getVideoTracks()[0];
      function paint(color) {
        source.fillStyle = color;
        source.fillRect(0, 0, source.canvas.width, 360);
        track.requestFrame();
      }
      paint('#ff0000');
      await video.play();
      const scene = await createPromoScene(video, { title: '录屏展示', device });
      function countRed(t) {
        scene.draw(ctx, t);
        const pixels = ctx.getImageData(0, 0, 1280, 720).data;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 190 && pixels[i + 1] < 60) count++;
        return count;
      }
      try {
        const wide = countRed(0);
        const detail = countRed(0.5);
        const end = countRed(1);
        const next = new Promise(resolve => video.requestVideoFrameCallback(resolve));
        paint('#00ff00');
        await next;
        scene.draw(ctx, 0.5);
        const center = [...ctx.getImageData(640, 360, 1, 1).data];
        results.push({ wide, detail, end, center });
      } finally {
        scene.dispose();
        track.stop();
        video.srcObject = null;
      }
    }
    return results;
  });
  for (const { wide, detail, end, center } of results) {
    assert.ok(wide > 60000 && end > 60000);
    assert.ok(detail > Math.max(wide, end) * 1.2);
    assert.ok(center[0] < 30 && center[1] > 225);
  }
});
