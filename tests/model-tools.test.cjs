const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

async function openModels(t) {
  const cdn = 'https://cdn.jsdelivr.net/npm/three@0.180.0/';
  const root = path.resolve(path.dirname(require.resolve('three')), '..');
  const page = await openConverter(t, {}, {
    preparePage: async page => {
      await page.route(cdn + '**', route => route.fulfill({
        path: path.join(root, route.request().url().slice(cdn.length)),
        headers: { 'Access-Control-Allow-Origin': '*' }
      }));
    }
  });
  page.setDefaultTimeout(30000);
  await page.evaluate(() => {
    window.sampleImage = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 120;
      canvas.height = 60;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 120, 30);
      ctx.fillStyle = '#dd0000';
      ctx.fillRect(0, 30, 120, 30);
      return new File([await new Promise(resolve => canvas.toBlob(resolve))], '标志.png', { type: 'image/png' });
    };
    window.sampleGlb = (images = []) => {
      const vertices = new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]);
      const json = JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ byteLength: vertices.byteLength }],
        bufferViews: [{ buffer: 0, byteLength: vertices.byteLength }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1, -1, 0], max: [1, 1, 0] }],
        materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0 } }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
        nodes: [{ mesh: 0, translation: [1, 1, 0] }],
        scenes: [{ nodes: [0] }],
        scene: 0, images
      });
      const padded = json.padEnd(Math.ceil(json.length / 4) * 4);
      const header = new Uint32Array([0x46546c67, 2, 28 + padded.length + vertices.byteLength, padded.length, 0x4e4f534a]);
      return new File([header, padded, new Uint32Array([vertices.byteLength, 0x004e4942]), vertices], '三角形.glb');
    };
  });
  return page;
}

test('转换器能预览 GLB、调整视角并原样导出 PNG，切换文件后可选择电脑外观', async t => {
  const page = await openModels(t);
  await page.evaluate(() => appendFiles([sampleGlb()]));
  const canvas = page.locator('#studio-canvas');
  const asPng = () => canvas.evaluate(c => c.toDataURL().split(',')[1]);
  await page.selectOption('#target-format', 'modelpng');
  await page.click('#studio-preview');
  await canvas.waitFor();
  const initial = await asPng();
  await canvas.press('ArrowLeft');
  const rotated = await asPng();
  assert.notEqual(initial, rotated);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  const saved = await readDownload(download);
  const samePixels = await page.evaluate(async bytes => {
    const png = await createImageBitmap(new Blob([bytes]));
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.canvas.width = png.width;
    ctx.canvas.height = png.height;
    ctx.drawImage(png, 0, 0);
    png.close();
    return ctx.canvas.toDataURL() === document.querySelector('#studio-canvas').toDataURL();
  }, new Uint8Array(saved));
  assert.ok(samePixels);
  await page.click('#remove-file');
  await page.evaluate(async () => appendFiles([await sampleImage()]));
  await page.selectOption('#target-format', 'device');
  await page.selectOption('#device-type', 'laptop');
  await page.click('#studio-preview');
  await canvas.waitFor();
  await page.selectOption('#device-type', 'phone');
  assert.equal(await canvas.isHidden(), true);
  await page.selectOption('#target-format', 'stl');
  const [stl] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.equal(stl.suggestedFilename(), '标志.stl');
  const file = await readDownload(stl);
  assert.equal(file.length, 84 + file.readUInt32LE(80) * 50);
});

test('浮雕 STL 保持图片方向和比例，带底座且所有边都有两个相邻面', async t => {
  const page = await openModels(t);
  const result = await page.evaluate(async () => {
    const stl = await exportStl(await sampleImage());
    const data = new DataView(await stl.arrayBuffer());
    const edges = new Map();
    const count = data.getUint32(80, true);
    const max = [0, 0, 0];
    let bottom = 0;
    for (let i = 0; i < count; i++) {
      const points = [];
      for (let j = 0; j < 3; j++) {
        const start = 96 + 50 * i + 12 * j;
        const point = [0, 1, 2].map(k => data.getFloat32(start + k * 4, true));
        point.forEach((v, k) => max[k] = Math.max(max[k], v));
        if (point[1] === 0) bottom = Math.max(bottom, point[2]);
        points.push(point.join(','));
      }
      points.forEach((a, j) => {
        const b = points[(j + 1) % 3];
        const key = [a, b].sort().join('|');
        edges.set(key, (edges.get(key) || 0) + 1);
      });
    }
    return { type: stl.type, max, bottom, closed: [...edges.values()].every(v => v === 2), valid: data.byteLength === 84 + 50 * count };
  });
  assert.equal(result.type, 'model/stl');
  assert.deepEqual(result.max, [100, 50, 4.5]);
  assert.ok(result.bottom > 1.5 && result.bottom < 2.5);
  assert.ok(result.closed && result.valid);
});

test('GLB 转 STL 应用节点位移、米转毫米和朝上轴变换', async t => {
  const page = await openModels(t);
  const data = await page.evaluate(async () => {
    const stl = await exportStl(sampleGlb());
    return Array.from(new Float32Array(await stl.arrayBuffer(), 96, 9), v => Math.round(v));
  });
  assert.deepEqual(data, [0, 0, 0, 2000, 0, 0, 1000, 0, 2000]);
});

test('拒绝 GLB 外链和损坏的文件', async t => {
  const page = await openModels(t);
  const external = [];
  page.on('request', request => {
    if (request.url().includes('external.test')) external.push(request.url());
  });
  await assert.rejects(page.evaluate(() => exportStl(sampleGlb([{ uri: 'https://external.test/texture.png' }]))), /内嵌/);
  await assert.rejects(page.evaluate(() => exportStl(new File(['bad'], '损坏.glb'))), /GLB 2.0/);
  await assert.rejects(page.evaluate(() => exportStl(new File(['bad'], '损坏.png'))), /损坏.png/);
  assert.deepEqual(external, []);
});

test('手机、电脑和旋转徽章显示原图，GLB 支持旋转和缩放，销毁后解绑操作', async t => {
  const page = await openModels(t);
  const results = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const image = await sampleImage();
    const results = [];
    for (const [target, device] of [['device', 'phone'], ['device', 'laptop'], ['logo'], ['modelpng'], ['spin']]) {
      const file = target === 'device' || target === 'logo' ? image : sampleGlb();
      const scene = await createModelScene(file, target, { device });
      function redPixels() {
        const bytes = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let i = 0; i < bytes.length; i += 4) {
          if (bytes[i] > bytes[i + 1] + 80 && bytes[i] > bytes[i + 2] + 80) count++;
        }
        return count;
      }
      let redraws = 0;
      scene.draw(ctx, 0);
      const front = redPixels();
      if (target === 'modelpng') {
        scene.bind(canvas, () => { redraws++; scene.draw(ctx, 0); });
        canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
        canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200 }));
      } else scene.draw(ctx, 0.25);
      const after = redPixels();
      scene.dispose();
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 20 }));
      results.push({ target, device, front, after, redraws });
    }
    return results;
  });
  for (const result of results) {
    assert.ok(result.front > 3000, JSON.stringify(result));
    if (result.target === 'modelpng') {
      assert.equal(result.redraws, 2);
      assert.ok(result.after > result.front);
    } else if (result.target !== 'device') assert.ok(result.after < result.front * 0.7);
  }
});
