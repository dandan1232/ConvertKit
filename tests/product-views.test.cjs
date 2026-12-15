const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

async function openProductViews(t) {
  const cdn = 'https://cdn.jsdelivr.net/npm/three@0.180.0/';
  const root = path.resolve(path.dirname(require.resolve('three')), '..');
  const page = await openConverter(t, {}, {
    preparePage: page => page.route(cdn + '**', route => route.fulfill({
      path: path.join(root, route.request().url().slice(cdn.length)),
      headers: { 'Access-Control-Allow-Origin': '*' }
    }))
  });
  await page.evaluate(() => {
    window.sample = async (a, b = a) => {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.fillStyle = a;
      ctx.fillRect(0, 0, 150, 150);
      ctx.fillStyle = b;
      ctx.fillRect(150, 0, 150, 150);
      const blob = await new Promise(resolve => ctx.canvas.toBlob(resolve));
      return new File([blob], '</script><img src="https://external.test/attack">.png', { type: 'image/png' });
    };
  });
  return page;
}

test('工具页导出彩色 GLB 可继续处理，多图支持画廊和商品页', async t => {
  const page = await openProductViews(t);
  page.setDefaultTimeout(30000);
  await page.evaluate(async () => appendFiles([new File([await sample('red', 'blue')], '山.png')], 'terrain'));
  assert.equal(await page.textContent('#convert-button-label'), '导出 GLB');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.match(download.suggestedFilename(), /-terrain\.glb$/);
  assert.equal((await readDownload(download)).subarray(0, 4).toString(), 'glTF');
  await page.click('#continue-result');
  await page.selectOption('#target-format', 'glbcompress');
  assert.ok(await page.isVisible('#map-size'));
  await page.click('#remove-file');
  await page.evaluate(async () => appendFiles([await sample('red'), await sample('green')], 'gallery'));
  await page.click('#studio-preview');
  await page.waitForSelector('#studio-canvas[data-target="gallery"]');
  await page.selectOption('#target-format', 'spinpage');
  const [html] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.equal(html.suggestedFilename(), 'convertkit-360.html');
  assert.match((await readDownload(html)).toString(), /data:image\//);
});

test('商品 HTML 离线展示重新编码的图片，支持按键、滑动、播放和暂停', async t => {
  const page = await openProductViews(t);
  const { html, progress } = await page.evaluate(async () => {
    const files = await Promise.all([sample('red'), sample('blue'), sample('green')]);
    const progress = [];
    const blob = await makeSpinPage(files, null, message => progress.push(message));
    return { html: await blob.text(), progress };
  });
  assert.equal(progress.length, 3);
  assert.doesNotMatch(html, /external\.test|https?:\/\//);
  const player = await page.context().newPage();
  const external = [];
  player.on('request', req => { if (/^https?:/.test(req.url())) external.push(req.url()); });
  await player.setContent(html);
  const view = player.locator('#view');
  assert.match(await view.getAttribute('src'), /^data:image\/(webp|png);base64,/);
  assert.ok(await view.evaluate(img => img.complete && img.naturalWidth === 300));
  const frame = () => player.textContent('#number');
  assert.equal(await frame(), '1 / 3');
  await view.press('ArrowLeft');
  assert.equal(await frame(), '3 / 3');
  const box = await view.boundingBox();
  await player.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await player.mouse.down();
  await player.mouse.move(box.x + box.width * 0.43, box.y + box.height / 2);
  await player.mouse.up();
  assert.equal(await frame(), '1 / 3');
  await player.click('#play');
  await player.waitForFunction(() => document.getElementById('number').textContent !== '1 / 3');
  await player.click('#play');
  assert.equal(await player.textContent('#play'), '播放');
  assert.deepEqual(external, []);
});

test('商品展示拒绝伪装图片和过少素材，并响应取消', async t => {
  const page = await openProductViews(t);
  await assert.rejects(page.evaluate(async () => makeSpinPage([await sample('blue')])), /2 至 72/);
  await assert.rejects(page.evaluate(async () => makeSpinPage([
    new File(['<svg></svg>'], 'a.png', { type: 'image/png' }), await sample('red')
  ])), /不是有效的/);
  await assert.rejects(page.evaluate(async () => {
    const file = await sample('red');
    await makeSpinPage([file, file], AbortSignal.abort());
  }), /abort/i);
});

test('地形可旋转并导出独立 GLB，保留尺寸比例、明暗高差和地表颜色', async t => {
  const page = await openProductViews(t);
  const result = await page.evaluate(async () => {
    const scene = await createTerrainScene(await sample('black', 'white'));
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.canvas.width = 640;
    ctx.canvas.height = 360;
    const draw = () => scene.draw(ctx, 0);
    scene.bind(ctx.canvas, draw);
    draw();
    const initial = ctx.canvas.toDataURL();
    ctx.canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    const moved = initial !== ctx.canvas.toDataURL();
    const glb = await scene.exportGlb();
    scene.dispose();
    const three = await loadModelModule('build/three.module.js');
    const model = await readGlbModel(three, new File([glb], '地形.glb'));
    const bounds = new three.Box3().setFromObject(model).getSize(new three.Vector3());
    const { position, color, normal } = model.children[0].geometry.attributes;
    const result = {
      moved, type: glb.type, ratio: bounds.x / bounds.z, relief: position.getY(179) - position.getY(0),
      normal: normal.getY(1), tinted: color.getX(0) < color.getX(179), count: model.children.length
    };
    disposeModel(model);
    return result;
  });
  assert.equal(result.type, 'model/gltf-binary');
  assert.equal(result.count, 1);
  assert.ok(result.moved && result.tinted && result.normal > 0.9);
  assert.ok(Math.abs(result.ratio - 2) < 0.001 && Math.abs(result.relief - 2) < 0.001);
});
