const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { openConverter } = require('./browser-test-utils.cjs');

async function openExhibits(t) {
  const cdn = 'https://cdn.jsdelivr.net/npm/three@0.180.0/';
  const root = path.resolve(path.dirname(require.resolve('three')), '..');
  const page = await openConverter(t, {}, {
    preparePage: page => page.route(cdn + '**', route => route.fulfill({
      path: path.join(root, route.request().url().slice(cdn.length)),
      headers: { 'Access-Control-Allow-Origin': '*' }
    }))
  });
  await page.evaluate(() => {
    window.fixture = async color => {
      const c = document.createElement('canvas').getContext('2d');
      c.fillStyle = color;
      c.fillRect(0, 0, 300, 150);
      return new File([await new Promise(resolve => c.canvas.toBlob(resolve))], '图片.png');
    };
    window.ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    ctx.canvas.width = 1280;
    ctx.canvas.height = 720;
    window.center = () => [...ctx.getImageData(640, 360, 1, 1).data];
  });
  return page;
}

test('首页直接输入立体字，变更材质会清理预览，按当前外观导出 PNG', async t => {
  const page = await openExhibits(t);
  page.setDefaultTimeout(30000);
  await page.click('[data-target="text3d"]');
  assert.equal(await page.inputValue('#target-format'), 'text3d');
  await page.fill('#letter-text', '山间');
  await page.click('#studio-preview');
  await page.waitForSelector('#studio-canvas');
  await page.selectOption('#letter-material', 'neon');
  assert.ok(await page.isHidden('#studio-canvas'));
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.match(download.suggestedFilename(), /-text3d\.png$/);
  await page.click('#remove-file');
  await page.evaluate(async () => appendFiles([await fixture('red')], 'packaging'));
  await page.selectOption('#package-type', 'can');
  await page.click('#studio-preview');
  await page.waitForSelector('#studio-canvas[data-target="packaging"]');
});

test('包装盒与易拉罐印有输入图案，立体中文支持三种不同材质并保留内孔', async t => {
  const page = await openExhibits(t);
  const results = await page.evaluate(async () => {
    const file = await fixture('#de0000');
    const results = [];
    for (const packageType of ['box', 'can']) {
      const scene = await createCreativeScene([file], 'packaging', { packageType });
      scene.draw(ctx, 0);
      results.push(center());
      scene.dispose();
    }
    const three = await loadModelModule('build/three.module.js');
    const holes = glyphOutlines(three, '回O').reduce((n, shape) => n + shape.holes.length, 0);
    const styles = [];
    for (const material of ['gold', 'glass', 'neon']) {
      const scene = await createCreativeScene([], 'text3d', { material, text: '中文 3D' });
      scene.draw(ctx, 0);
      const data = ctx.getImageData(180, 235, 920, 250).data;
      let bright = 0;
      for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) > 115) bright++;
      styles.push(bright);
      scene.dispose();
    }
    return { results, holes, styles };
  });
  assert.ok(results.holes >= 3);
  assert.ok(results.styles.every(n => n > 10000));
  assert.equal(new Set(results.styles).size, 3);
  for (const [r, g, b] of results.results) assert.ok(r > 150 && g < 110 && b < 110);
  await assert.rejects(page.evaluate(() => createCreativeScene([], 'text3d', { text: ' ' })), /请输入/);
});

test('展墙按顺序浏览并循环，销毁后不再响应按键', async t => {
  const page = await openExhibits(t);
  const colors = await page.evaluate(async () => {
    const files = await Promise.all(['red', 'lime', 'blue'].map(fixture));
    const scene = await createCreativeScene(files, 'gallery');
    const colors = [];
    function draw() {
      scene.draw(ctx, 0);
      colors.push(center());
    }
    scene.bind(ctx.canvas, draw);
    draw();
    const press = key => ctx.canvas.dispatchEvent(new KeyboardEvent('keydown', { key }));
    press('ArrowRight');
    press('ArrowLeft');
    press('ArrowLeft');
    scene.dispose();
    press('ArrowRight');
    return colors;
  });
  assert.deepEqual(colors.map(color => color.indexOf(255)), [0, 1, 0, 2]);
});

test('GLB 多零件分离后恢复原状，单个网格提示用户更换素材', async t => {
  const page = await openExhibits(t);
  const result = await page.evaluate(async () => {
    const three = await loadModelModule('build/three.module.js');
    const { GLTFExporter } = await loadModelModule('examples/jsm/exporters/GLTFExporter.js');
    const source = new three.Scene();
    const mesh = new three.Mesh(new three.BoxGeometry(), new three.MeshStandardMaterial({ color: 0xff0000 }));
    mesh.position.x = -0.5;
    source.add(mesh);
    async function exportSource() {
      const data = await new GLTFExporter().parseAsync(source, { binary: true });
      return new File([data], '组件.glb');
    }
    let error;
    try {
      await createCreativeScene([await exportSource()], 'explode');
    } catch (e) {
      error = e.message;
    }
    const right = mesh.clone();
    right.position.x = 0.5;
    source.add(right);
    const scene = await createCreativeScene([await exportSource()], 'explode');
    const pixels = [0, 0.5, 1].map(time => {
      scene.draw(ctx, time);
      return center();
    });
    scene.dispose();
    return { error, pixels };
  });
  assert.match(result.error, /至少需要两个/);
  const [start, middle, end] = result.pixels;
  assert.ok(start[1] < 100 && middle[1] > 180);
  assert.deepEqual(start, end);
});
