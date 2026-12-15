// 只替换内嵌图片的字节，保留原网格、节点、动画、蒙皮与材质引用。
async function compressGlb(file, options = {}) {
  const maxSize = Number(options.maxSize ?? 2048);
  const quality = Number(options.quality ?? 0.82);
  if (!Number.isInteger(maxSize) || maxSize <= 0 || !(quality >= 0 && quality <= 1)) {
    throw new Error('请检查贴图尺寸和压缩质量');
  }
  const three = await loadModelModule('build/three.module.js');
  const original = await readGlbModel(three, file);
  disposeModel(original);
  const bytes = await file.arrayBuffer();
  const header = new DataView(bytes);
  const jsonLength = header.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonLength)));
  if (!json.images?.length) return file;
  const bin = 20 + jsonLength;
  if (json.buffers?.length !== 1 || json.buffers[0].uri || bin + 8 > file.size ||
      header.getUint32(bin + 4, true) !== 0x004e4942 || bin + 8 + header.getUint32(bin, true) !== file.size ||
      json.extensionsUsed?.includes('EXT_meshopt_compression')) {
    throw new Error('仅支持使用单个内嵌二进制块、未压缩的 GLB');
  }
  const source = new Uint8Array(bytes, bin + 8);
  const views = json.bufferViews;
  const replacements = [];
  const colors = new Set();
  const dataMaps = new Set();
  for (const material of json.materials || []) {
    const pbr = material.pbrMetallicRoughness;
    for (const ref of [pbr?.baseColorTexture, material.emissiveTexture]) {
      if (ref) colors.add(json.textures[ref.index].source);
    }
    for (const ref of [pbr?.metallicRoughnessTexture, material.normalTexture, material.occlusionTexture]) {
      if (ref) dataMaps.add(json.textures[ref.index].source);
    }
  }
  for (const [index, image] of json.images.entries()) {
    options.signal?.throwIfAborted();
    if (image.bufferView == null || !['image/jpeg', 'image/png'].includes(image.mimeType)) continue;
    if (!colors.has(index) || dataMaps.has(index)) continue;
    const view = views[image.bufferView];
    const offset = view.byteOffset || 0;
    const end = offset + view.byteLength;
    if (view.buffer !== 0 || offset < 0 || end > source.byteLength) throw new Error('GLB 内的贴图偏移量无效');
    // 共享同一段字节的其他数据不能随贴图一起改动。
    if (json.images.some(other => other !== image && other.bufferView === image.bufferView) ||
        json.accessors?.some(a => a.bufferView === image.bufferView) ||
        views.some(other => other !== view && (other.byteOffset || 0) < end &&
          (other.byteOffset || 0) + other.byteLength > offset)) continue;
    const encoded = await shrinkGlbImage(source.subarray(offset, end), image.mimeType, maxSize, quality);
    if (!encoded || encoded.size + 4 > view.byteLength) continue;
    const saved = Math.floor((view.byteLength - encoded.size) / 4) * 4;
    replacements.push({ offset, end, encoded, saved });
    image.mimeType = encoded.type;
    view.byteLength = encoded.size;
  }
  if (!replacements.length) return file;
  const parts = [];
  let cursor = 0;
  let reduction = 0;
  replacements.sort((a, b) => a.offset - b.offset);
  for (const { offset, end, encoded, saved } of replacements) {
    // 每次只移除 4 字节的整数倍，后续顶点和动画数据仍然按原边界对齐。
    const pad = new Uint8Array(end - offset - encoded.size - saved);
    parts.push(source.subarray(cursor, offset), encoded, pad);
    cursor = end;
    reduction += saved;
  }
  parts.push(source.subarray(cursor));
  for (const view of views) {
    const originalOffset = view.byteOffset || 0;
    for (const { end, saved } of replacements) {
      if (originalOffset >= end) view.byteOffset -= saved;
    }
  }
  json.buffers[0].byteLength -= reduction;
  const encodedJson = new TextEncoder().encode(JSON.stringify(json));
  const padding = new Uint8Array((4 - encodedJson.length % 4) % 4).fill(0x20);
  const jsonSize = encodedJson.length + padding.length;
  const binSize = source.byteLength - reduction;
  const size = 28 + jsonSize + binSize;
  if (size >= file.size) return file;
  const output = new Blob([
    new Uint32Array([0x46546c67, 2, size, jsonSize, 0x4e4f534a]),
    encodedJson, padding, new Uint32Array([binSize, 0x004e4942]), ...parts
  ], { type: 'model/gltf-binary' });
  options.signal?.throwIfAborted();
  const verified = await readGlbModel(three, new File([output], file.name));
  disposeModel(verified);
  return output;
}

async function shrinkGlbImage(bytes, type, maxSize, quality) {
  const image = await createImageBitmap(new Blob([bytes], { type }), { colorSpaceConversion: 'none' });
  const ctx = document.createElement('canvas').getContext('2d');
  const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
  try {
    ctx.canvas.width = Math.max(1, Math.round(image.width * scale));
    ctx.canvas.height = Math.max(1, Math.round(image.height * scale));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
  } finally {
    image.close();
  }
  let transparent = false;
  if (type === 'image/png') {
    const pixels = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] !== 255) {
        transparent = true;
        break;
      }
    }
  }
  if (transparent && scale === 1) return null;
  return new Promise(resolve => ctx.canvas.toBlob(resolve, transparent ? 'image/png' : 'image/jpeg', quality));
}
