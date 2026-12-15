const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const JSZip = require('jszip');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

async function openStudio(t) {
  const cdn = 'https://cdn.jsdelivr.net/npm/three@0.180.0/';
  const root = path.resolve(path.dirname(require.resolve('three')), '..');
  const page = await openConverter(t, {}, {
    preparePage: page => page.route(cdn + '**', route => route.fulfill({
      path: path.join(root, route.request().url().slice(cdn.length)),
      headers: { 'Access-Control-Allow-Origin': '*' }
    }))
  });
  page.setDefaultTimeout(60000);
  await page.evaluate(async () => {
    // 非对称的相机模型刻意远离世界原点，便于检查自动构图和各视角的差异。
    const three = await loadModelModule('build/three.module.js');
    const { GLTFExporter } = await loadModelModule('examples/jsm/exporters/GLTFExporter.js');
    const camera = new three.Group();
    function part(shape, color, x, y, z) {
      const material = new three.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.23 });
      const mesh = new three.Mesh(shape, material);
      mesh.position.set(x, y, z);
      camera.add(mesh);
      return mesh;
    }
    part(new three.BoxGeometry(3.8, 2.4, 1), 0xc74031, 0, 0, 0);
    part(new three.BoxGeometry(3.82, 0.46, 1.04), 0xbbbfc4, 0, 1.1, 0);
    part(new three.CylinderGeometry(0.8, 0.94, 0.8, 40), 0x152139, 0.3, -0.12, 0.9).rotation.x = Math.PI / 2;
    part(new three.CylinderGeometry(0.24, 0.24, 0.25, 24), 0x242833, -1.3, 1.41, 0);
    part(new three.BoxGeometry(2.6, 1.7, 0.09), 0x34404c, -0.3, -0.1, -0.53);
    camera.position.set(63, -14, 27);
    const data = await new GLTFExporter().parseAsync(camera, { binary: true });
    window.product = new File([data], '相机.glb', { type: 'model/gltf-binary' });
    disposeModel(camera);
  });
  return page;
}

test('摄影棚按实际模型边界构图，白底、深色、透明底和两种布光均可用', async t => {
  const page = await openStudio(t);
  const samples = await page.evaluate(async () => {
    const ctx = imageSurface(480, 480);
    const results = [];
    for (const [background, lighting] of [['white', 'soft'], ['white', 'dramatic'], ['dark', 'dramatic'], ['transparent', 'soft']]) {
      const stage = await createProductStudio(product, { background, lighting });
      try {
        stage.draw(ctx, 0);
        const pixels = ctx.getImageData(0, 0, 480, 480).data;
        let red = 0;
        let partial = 0;
        let edge = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const colored = pixels[i] > pixels[i + 1] + 50;
          const x = (i / 4) % 480;
          const y = Math.floor(i / 4 / 480);
          if (colored) red++;
          if (colored && (x < 10 || x >= 470 || y < 10 || y >= 470)) edge++;
          if (pixels[i + 3] > 8 && pixels[i + 3] < 180) partial++;
        }
        results.push({ corner: [...pixels.slice(0, 4)], red, partial, edge,
          colors: Array.from(ctx.getImageData(160, 210, 12, 1).data) });
      } finally {
        stage.dispose();
      }
    }
    return results;
  });
  for (const sample of samples) {
    assert.ok(sample.red > 6000, '应看见红色机身');
    assert.equal(sample.edge, 0);
  }
  assert.deepEqual(samples[0].corner, [255, 255, 255, 255]);
  assert.notDeepEqual(samples[0].colors, samples[1].colors);
  assert.ok(samples[2].corner[0] < 70 && samples[2].corner[3] === 255);
  assert.equal(samples[3].corner[3], 0);
  assert.ok(samples[3].partial > 1000, '透明背景保留渐变阴影');
});

test('高清 ZIP 含当前视角和六个不同机位，取消和导出不修改预览角度', { timeout: 120000 }, async t => {
  const page = await openStudio(t);
  const result = await page.evaluate(async () => {
    const stage = await createProductStudio(product, { background: 'transparent' });
    const preview = imageSurface(640, 640);
    const thumb = imageSurface(100, 100);
    function sample(image) {
      thumb.clearRect(0, 0, 100, 100);
      thumb.drawImage(image, 0, 0, 100, 100);
      return thumb.getImageData(0, 0, 100, 100).data;
    }
    const draw = () => stage.draw(preview, 0);
    const key = key => preview.canvas.dispatchEvent(new KeyboardEvent('keydown', { key }));
    try {
      stage.bind(preview.canvas, draw);
      draw();
      const first = preview.canvas.toDataURL();
      key('ArrowRight');
      key('ArrowRight');
      const current = preview.canvas.toDataURL();
      const before = sample(preview.canvas);
      const controller = new AbortController();
      let cancelled = false;
      try {
        await stage.exportZip(controller.signal, () => controller.abort());
      } catch (error) {
        cancelled = error.name === 'AbortError';
      }
      const reports = [];
      const blob = await stage.exportZip(null, message => reports.push(message));
      draw();
      const unchanged = preview.canvas.toDataURL() === current;
      const archive = await createZip().loadAsync(blob, { checkCRC32: true });
      const views = [];
      let difference = 0;
      for (const entry of Object.values(archive.files)) {
        const bitmap = await createImageBitmap(await entry.async('blob'));
        const pixels = sample(bitmap);
        let opaque = 0, cropped = false, signature = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          signature = (Math.imul(signature, 31) + pixels[i] + pixels[i + 3]) >>> 0;
          if (entry.name.startsWith('01-')) difference += Math.abs(pixels[i + 3] - before[i + 3]);
          const x = (i / 4) % 100;
          if (pixels[i + 3] > 1 && (x === 0 || x === 99 || i < 400 || i >= pixels.length - 400)) cropped = true;
          if (pixels[i + 3] >= 250) opaque++;
        }
        views.push({ name: entry.name, width: bitmap.width, height: bitmap.height, opaque, cropped,
          transparent: pixels[3] === 0, signature });
        bitmap.close();
      }
      return { type: blob.type, views, difference: difference / 10000, changed: first !== current,
        cancelled, unchanged, reports: reports.length };
    } finally {
      stage.dispose();
    }
  });
  assert.ok(result.cancelled && result.changed && result.unchanged);
  assert.equal(result.type, 'application/zip');
  assert.equal(result.views.length, 7);
  assert.ok(result.reports >= 7 && result.difference < 5);
  assert.equal(new Set(result.views.map(v => v.signature)).size, 7);
  assert.match(result.views[0].name, /当前视角/);
  for (const view of result.views) {
    assert.match(view.name, /\.png$/);
    assert.equal(view.width, 2048);
    assert.equal(view.height, 2048);
    assert.ok(view.transparent && view.opaque > 900 && !view.cropped, view.name);
  }
});

test('页面选择摄影棚，切换背景和布光后导出七张高清图并恢复预览尺寸', { timeout: 180000 }, async t => {
  const page = await openStudio(t);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => appendFiles([product], 'photoshoot'));
  assert.ok(await page.isVisible('#product-lighting'));
  assert.ok(await page.isHidden('#movie-extras'));
  await page.click('#studio-preview');
  const preview = page.locator('#studio-canvas');
  await preview.waitFor();
  assert.equal(await preview.evaluate(c => c.width === c.height), true);
  await page.selectOption('#product-background', 'transparent');
  assert.ok(await preview.isHidden());
  await page.selectOption('#product-lighting', 'dramatic');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }), page.click('#convert-button')
  ]);
  assert.match(download.suggestedFilename(), /-photoshoot\.zip$/);
  const archive = await JSZip.loadAsync(await readDownload(download));
  assert.equal(Object.keys(archive.files).length, 7);
  const first = await archive.file('01-当前视角.png').async('nodebuffer');
  assert.deepEqual([first.readUInt32BE(16), first.readUInt32BE(20)], [2048, 2048]);
  assert.equal(await preview.evaluate(c => c.getContext('2d').getImageData(0, 0, 1, 1).data[3]), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await page.selectOption('#target-format', 'modelpng');
  await page.click('#studio-preview');
  await preview.waitFor();
  assert.deepEqual(await preview.evaluate(c => [c.width, c.height]), [1280, 720]);
});

test('摄影棚在读取前响应取消，拒绝损坏模型', async t => {
  const page = await openStudio(t);
  await assert.rejects(page.evaluate(() => createProductStudio(product, {}, AbortSignal.abort())), /abort/i);
  await assert.rejects(page.evaluate(() => createProductStudio(new File(['bad'], '错误.glb'))), /GLB 2.0/);
});
