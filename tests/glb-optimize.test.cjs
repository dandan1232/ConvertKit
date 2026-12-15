const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { openConverter } = require('./browser-test-utils.cjs');

async function openOptimizer(t) {
  const cdn = 'https://cdn.jsdelivr.net/npm/three@0.180.0/';
  const root = path.resolve(path.dirname(require.resolve('three')), '..');
  const page = await openConverter(t, {}, {
    preparePage: page => page.route(cdn + '**', route => route.fulfill({
      path: path.join(root, route.request().url().slice(cdn.length)),
      headers: { 'Access-Control-Allow-Origin': '*' }
    }))
  });
  await page.evaluate(() => {
    window.buildModel = async (textured = true) => {
      const chunks = [];
      const views = [];
      let length = 0;
      function push(bytes) {
        views.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength });
        const pad = new Uint8Array((4 - bytes.byteLength % 4) % 4);
        chunks.push(bytes, pad);
        length += bytes.byteLength + pad.length;
        return views.length - 1;
      }
      const json = {
        asset: { version: '2.0' },
        bufferViews: views,
        meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }], scene: 0,
        materials: [{ name: '保留原材质' }],
        animations: [{
          channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
          samplers: [{ input: 2, output: 3 }]
        }]
      };
      if (textured) {
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.canvas.width = 256;
        ctx.canvas.height = 128;
        const pixels = ctx.createImageData(256, 128);
        for (let i = 0; i < pixels.data.length; i += 4) {
          pixels.data[i] = Math.floor(127 * (1 + Math.sin(i * 3.001)));
          pixels.data[i + 1] = (i >> 4) & 255;
          pixels.data[i + 3] = 255;
        }
        ctx.putImageData(pixels, 0, 0);
        const picture = async () => push(await (await new Promise(resolve => ctx.canvas.toBlob(resolve))).arrayBuffer());
        const opaque = await picture();
        ctx.clearRect(0, 0, 128, 128);
        const alpha = await picture();
        json.images = [{ bufferView: alpha, mimeType: 'image/png' }, { bufferView: opaque, mimeType: 'image/png' }];
        json.textures = [{ source: 0 }, { source: 1 }];
        json.materials[0].pbrMetallicRoughness = { baseColorTexture: { index: 0 } };
        json.materials[0].alphaMode = 'BLEND';
        json.materials[0].emissiveTexture = { index: 1 };
      }
      const accessor = (data, count, type) => ({ bufferView: push(new Float32Array(data)), componentType: 5126, count, type });
      json.accessors = [
        { ...accessor([-1, -1, 0, 1, -1, 0, 0, 1, 0], 3, 'VEC3'), min: [-1, -1, 0], max: [1, 1, 0] },
        accessor([0, 0, 1, 0, 0.5, 1], 3, 'VEC2'),
        { ...accessor([0, 1], 2, 'SCALAR'), min: [0], max: [1] },
        accessor([0, 0, 0, 0, 1, 0], 2, 'VEC3')
      ];
      json.buffers = [{ byteLength: length }];
      const encoded = new TextEncoder().encode(JSON.stringify(json));
      const pad = new Uint8Array((4 - encoded.length % 4) % 4).fill(32);
      const size = encoded.length + pad.length;
      return new File([
        new Uint32Array([0x46546c67, 2, 28 + size + length, size, 0x4e4f534a]),
        encoded, pad, new Uint32Array([length, 0x004e4942]), ...chunks
      ], '带动画的模型.glb');
    };
  });
  return page;
}

test('缩小不透明和透明贴图，重新读取后保留材质、动画和全部网格数据', async t => {
  const page = await openOptimizer(t);
  const result = await page.evaluate(async () => {
    const original = await buildModel();
    const optimized = await compressGlb(original, { maxSize: 64 });
    const three = await loadModelModule('build/three.module.js');
    const { GLTFLoader } = await loadModelModule('examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().parseAsync(await optimized.arrayBuffer(), '');
    const mesh = gltf.scene.children[0];
    const map = mesh.material.map.image;
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(map, 0, 0);
    const result = {
      smaller: optimized.size < original.size,
      positions: [...mesh.geometry.attributes.position.array],
      alpha: [ctx.getImageData(0, 0, 1, 1).data[3], ctx.getImageData(60, 15, 1, 1).data[3]],
      sizes: [map.width, map.height, mesh.material.emissiveMap.image.width],
      material: mesh.material.name,
      track: [...gltf.animations[0].tracks[0].values],
      textures: gltf.parser.json.images.map(i => i.mimeType)
    };
    disposeModel(gltf.scene);
    return result;
  });
  assert.ok(result.smaller);
  assert.deepEqual(result.positions, [-1, -1, 0, 1, -1, 0, 0, 1, 0]);
  assert.deepEqual(result.alpha, [0, 255]);
  assert.deepEqual(result.sizes, [64, 32, 64]);
  assert.equal(result.material, '保留原材质');
  assert.deepEqual(result.track, [0, 0, 0, 0, 1, 0]);
  assert.deepEqual(result.textures, ['image/png', 'image/jpeg']);
});

test('无贴图时返回原文件，拒绝损坏的 GLB 和无效尺寸', async t => {
  const page = await openOptimizer(t);
  assert.ok(await page.evaluate(async () => {
    const file = await buildModel(false);
    return await compressGlb(file) === file;
  }));
  await assert.rejects(page.evaluate(() => compressGlb(new File(['bad'], '损坏.glb'))), /GLB 2.0/);
  await assert.rejects(page.evaluate(async () => compressGlb(await buildModel(), { maxSize: -1 })), /贴图尺寸/);
});
