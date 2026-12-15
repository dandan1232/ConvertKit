// 截图、徽章与模型共用一个渲染器接口，预览和导出使用相同的视角。
async function createModelScene(file, target, options = {}) {
  const three = await loadModelModule('build/three.module.js');
  const isModel = target === 'modelpng' || target === 'spin';
  const model = isModel
    ? await readGlbModel(three, file)
    : await buildImageModel(three, file, target, options.device);
  const scene = new three.Scene();
  const pivot = new three.Group();
  pivot.add(model);
  scene.add(pivot);
  let renderer;
  let unbind;

  function dispose() {
    unbind?.();
    disposeModel(scene);
    scene.environment?.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
  }

  try {
    const box = new three.Box3().setFromObject(model, true);
    const size = box.getSize(new three.Vector3());
    const span = Math.max(size.x, size.y, size.z);
    if (!Number.isFinite(span) || span <= 0) throw new Error('模型没有可显示的内容');
    model.position.sub(box.getCenter(new three.Vector3()));
    pivot.scale.setScalar(6 / span);
    renderer = createModelRenderer(three);
    addModelLights(three, scene);
    const camera = new three.PerspectiveCamera(30, 1280 / 720, 0.05, 100);
    const laptop = target === 'device' && options.device === 'laptop';
    const logo = target === 'logo';
    const rotation = { yaw: logo ? 0 : -0.38, pitch: laptop ? 0.24 : 0.14, zoom: 1 };
    if (laptop) camera.position.y = -0.46;
    const distance = isModel ? box.getBoundingSphere(new three.Sphere()).radius * 27 / span
      : laptop ? 11.8 : logo ? 14.7 : 14;

    function draw(ctx, t = 0) {
      if (renderer.getContext().isContextLost()) throw new Error('3D 渲染中断，请重新生成');
      const spin = logo || target === 'spin' ? t * Math.PI * 2 : 0;
      pivot.rotation.set(rotation.pitch, rotation.yaw + spin, !isModel && !laptop ? -0.08 : 0);
      camera.position.z = distance;
      camera.zoom = rotation.zoom;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      ctx.save();
      ctx.scale(ctx.canvas.width / 1280, ctx.canvas.height / 720);
      drawModelBackdrop(ctx, laptop ? 395 : isModel ? 260 : logo ? 240 : 160);
      ctx.drawImage(renderer.domElement, 0, 0);
      ctx.restore();
    }

    const result = { draw, dispose };
    if (isModel) {
      result.bind = (preview, redraw) => {
        unbind?.();
        unbind = bindModelControls(preview, redraw, rotation);
      };
    }
    return result;
  } catch (error) {
    dispose();
    throw error;
  }
}

function createModelRenderer(three) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!context) throw new Error('浏览器无法启用 3D 渲染，请开启硬件加速后重试');
  const renderer = new three.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setSize(1280, 720, false);
  return renderer;
}

async function loadModelModule(path) {
  try {
    return await import('https://cdn.jsdelivr.net/npm/three@0.180.0/' + path);
  } catch {
    throw new Error('3D 组件加载失败，请检查网络或使用支持导入映射的新版浏览器');
  }
}

async function readGlbModel(three, file) {
  const bytes = await file.arrayBuffer();
  const header = new DataView(bytes);
  if (bytes.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67 ||
      header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== bytes.byteLength ||
      header.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error(file.name + ' 不是有效的 GLB 2.0 文件');
  }
  let json;
  try {
    json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, header.getUint32(12, true))));
  } catch {
    throw new Error(file.name + ' 的模型信息已损坏');
  }
  const embedded = uri => typeof uri === 'string' && uri.startsWith('data:');
  const externalError = '仅支持资源内嵌的 GLB，请将贴图和模型数据打包后重试';
  if ([...(json.buffers || []), ...(json.images || [])].some(({ uri }) => uri != null && !embedded(uri))) {
    throw new Error(externalError);
  }
  const manager = new three.LoadingManager();
  // 除了文件内的 data URI，只允许加载器为二进制贴图创建的临时地址。
  manager.setURLModifier(url => {
    if (url.startsWith('blob:') || embedded(url)) return url;
    throw new Error(externalError);
  });
  const { GLTFLoader } = await loadModelModule('examples/jsm/loaders/GLTFLoader.js');
  try {
    const gltf = await new GLTFLoader(manager).parseAsync(bytes, '');
    if (!gltf.scene) throw new Error();
    return gltf.scene;
  } catch {
    throw new Error(file.name + ' 无法读取，请使用未压缩且数据完整的 GLB 模型');
  }
}

function disposeModel(scene) {
  scene.traverse(object => {
    if (object.isInstancedMesh) object.dispose();
    object.geometry?.dispose();
    object.skeleton?.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      for (const item of Object.values(material)) {
        if (!item?.isTexture) continue;
        item.image?.close?.();
        item.dispose();
      }
      material.dispose();
    }
  });
}

function bindModelControls(canvas, redraw, rotation) {
  const initial = { ...rotation };
  const previous = { touchAction: canvas.style.touchAction, cursor: canvas.style.cursor, tab: canvas.getAttribute('tabindex') };
  const controller = new AbortController();
  const signal = controller.signal;
  let pointer;
  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'grab';
  canvas.tabIndex = 0;
  function move(dx, dy, scale = 1) {
    rotation.yaw += dx;
    rotation.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, rotation.pitch + dy));
    rotation.zoom = Math.max(0.4, Math.min(4, rotation.zoom * scale));
    redraw();
  }
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointer) return;
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = 'grabbing';
    pointer = event;
  }, { signal });
  canvas.addEventListener('pointermove', event => {
    if (pointer?.pointerId !== event.pointerId) return;
    move((event.clientX - pointer.clientX) * 0.012, (event.clientY - pointer.clientY) * 0.012);
    pointer = event;
  }, { signal });
  canvas.addEventListener('lostpointercapture', () => {
    pointer = null;
    canvas.style.cursor = 'grab';
  }, { signal });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    move(0, 0, Math.exp(-event.deltaY * 0.001));
  }, { signal, passive: false });
  canvas.addEventListener('keydown', event => {
    const keys = {
      ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12],
      '+': [0, 0, 1.1], '=': [0, 0, 1.1], '-': [0, 0, 1 / 1.1]
    };
    if (event.key === 'Home') {
      Object.assign(rotation, initial);
      redraw();
    } else if (Object.hasOwn(keys, event.key)) move(...keys[event.key]);
    else return;
    event.preventDefault();
  }, { signal });
  return () => {
    controller.abort();
    canvas.style.touchAction = previous.touchAction;
    canvas.style.cursor = previous.cursor;
    if (previous.tab === null) canvas.removeAttribute('tabindex');
    else canvas.setAttribute('tabindex', previous.tab);
  };
}

function addModelLights(three, scene) {
  scene.add(new three.HemisphereLight(0xfffaff, 0xc9d4ee, 1.3));
  const key = new three.DirectionalLight(0xfff5e4, 2.2);
  key.position.set(-3, 6, 5);
  const rim = new three.DirectionalLight(0xd1e5ff, 2.6);
  rim.position.set(5, 3, -4);
  scene.add(key, rim);

  // 为金属材质提供柔光箱的倒影，不加载外部环境图。
  const studio = document.createElement('canvas');
  studio.width = 512;
  studio.height = 256;
  const ctx = studio.getContext('2d');
  ctx.fillStyle = '#67768d';
  ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(65, 45, 90, 112);
  ctx.fillRect(290, 55, 26, 92);
  ctx.fillRect(380, 60, 84, 70);
  const texture = new three.CanvasTexture(studio);
  texture.mapping = three.EquirectangularReflectionMapping;
  texture.colorSpace = three.SRGBColorSpace;
  scene.environment = texture;
}

function drawModelBackdrop(ctx, shadowWidth) {
  const light = ctx.createRadialGradient(430, 180, 40, 520, 270, 920);
  light.addColorStop(0, '#ffffff');
  light.addColorStop(0.5, '#eaf0fb');
  light.addColorStop(1, '#b5c5df');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 1280, 720);
  ctx.save();
  ctx.translate(640, 656);
  ctx.scale(shadowWidth, 36);
  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shadow.addColorStop(0, 'rgba(12,34,79,0.23)');
  shadow.addColorStop(1, 'rgba(12,34,79,0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

async function readModelImage(file) {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new Error(file.name + ' 无法读取，请检查图片是否损坏');
  }
}

async function buildImageModel(three, file, target, device) {
  const video = file instanceof HTMLVideoElement;
  const image = video ? file : await readModelImage(file);
  const group = new three.Group();
  const metal = new three.MeshStandardMaterial({ color: 0xa4b2c4, metalness: 0.75, roughness: 0.26 });
  const glass = new three.MeshStandardMaterial({ color: 0x10131a, metalness: 0.2, roughness: 0.23 });

  function outline(w, h, r) {
    const shape = new three.Shape();
    const x = w / 2 - r;
    const y = h / 2 - r;
    const quarter = Math.PI / 2;
    shape.absarc(x, -y, r, -quarter, 0);
    shape.absarc(x, y, r, 0, quarter);
    shape.absarc(-x, y, r, quarter, 2 * quarter);
    shape.absarc(-x, -y, r, 2 * quarter, 3 * quarter);
    shape.closePath();
    return shape;
  }

  function plate(w, h, depth, radius, x, y, z, material) {
    const bevel = Math.min(0.035, depth / 4, radius / 3);
    const geometry = new three.ExtrudeGeometry(outline(w, h, radius), {
      depth, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4
    });
    geometry.translate(0, 0, -depth / 2);
    const mesh = new three.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  }

  function picture(w, h, radius, z, margin = 0) {
    let map;
    if (video) {
      const aspect = image.videoWidth / image.videoHeight;
      w = Math.min(w, h * aspect);
      h = Math.min(h, w / aspect);
      map = new three.VideoTexture(image);
      map.needsUpdate = true;
    } else {
      map = createPictureMap(w, h, margin);
    }
    map.colorSpace = three.SRGBColorSpace;
    map.anisotropy = 4;
    map.repeat.set(1 / w, 1 / h);
    map.offset.set(0.5, 0.5);
    const mesh = new three.Mesh(new three.ShapeGeometry(outline(w, h, radius)), new three.MeshBasicMaterial({ map }));
    mesh.name = 'display';
    mesh.position.z = z;
    group.add(mesh);
    return mesh;
  }

  function createPictureMap(w, h, margin) {
    const canvas = document.createElement('canvas');
    const scale = 1800 / Math.max(w, h);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const fit = Math.min(canvas.width / image.width, canvas.height / image.height) * (1 - margin * 2);
    const width = image.width * fit;
    const height = image.height * fit;
    ctx.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    return new three.CanvasTexture(canvas);
  }

  try {
    if (target === 'logo') {
      plate(5.2, 5.2, 0.46, 1.08, 0, 0, 0, metal);
      plate(5.13, 5.13, 0.5, 1.06, 0, 0, 0, glass);
      const front = picture(5.05, 5.05, 1.02, 0.29, 0.1);
      const back = front.clone();
      back.rotation.y = Math.PI;
      back.position.z *= -1;
      group.add(back);
    } else if (device === 'laptop') {
      plate(7.2, 4.62, 0.12, 0.18, 0, 0, 0, metal);
      plate(7.16, 4.58, 0.04, 0.16, 0, 0, 0.09, glass);
      picture(6.92, 4.325, 0.075, 0.124);
      plate(0.06, 0.06, 0.01, 0.03, 0, 2.22, 0.125, metal);
      plate(7.3, 4.75, 0.13, 0.21, 0, -2.43, 2.32, metal).rotation.x = -Math.PI / 2;
      plate(6.65, 2.68, 0.025, 0.1, 0, -2.33, 1.66, glass).rotation.x = -Math.PI / 2;
      const keycap = new three.MeshStandardMaterial({ color: 0x282d34, roughness: 0.65 });
      const keys = new three.InstancedMesh(new three.BoxGeometry(0.42, 0.045, 0.37), keycap, 84);
      let keyCount = 0;
      for (let row = 0; row < 6; row++) {
        for (let col = 0; col < 14; col++) {
          const space = row === 5 && col >= 4 && col <= 9;
          if (space && col !== 4) continue;
          const key = new three.Matrix4().makeScale(space ? 6.6 : 1, 1, 1);
          key.setPosition(space ? 0 : (col - 6.5) * 0.47, -2.288, 0.58 + row * 0.43);
          keys.setMatrixAt(keyCount++, key);
        }
      }
      keys.count = keyCount;
      group.add(keys);
      plate(2.92, 1.37, 0.016, 0.085, 0, -2.337, 3.86, glass).rotation.x = -Math.PI / 2;
      plate(2.89, 1.34, 0.016, 0.075, 0, -2.326, 3.86, metal).rotation.x = -Math.PI / 2;
    } else {
      plate(3.02, 6.18, 0.26, 0.43, 0, 0, 0, metal);
      plate(2.99, 6.15, 0.05, 0.42, 0, 0, 0.175, glass);
      picture(2.82, 5.98, 0.35, 0.218);
      plate(0.78, 0.17, 0.018, 0.085, 0, 2.83, 0.231, glass);
      plate(0.054, 0.054, 0.012, 0.027, 0.27, 2.83, 0.248, metal);
      plate(0.065, 0.83, 0.1, 0.025, 1.548, 0.85, 0, metal);
      plate(0.065, 1.1, 0.1, 0.025, -1.548, 1, 0, metal);
    }
    return group;
  } catch (error) {
    disposeModel(group);
    throw error;
  } finally {
    if (!video) image.close();
  }
}

async function exportStl(file) {
  const three = await loadModelModule('build/three.module.js');
  const { STLExporter } = await loadModelModule('examples/jsm/exporters/STLExporter.js');
  const model = new three.Group();
  try {
    if (/\.glb$/i.test(file.name)) {
      model.add(await readGlbModel(three, file));
      // glTF 以米为单位、Y 轴朝上。打印软件通常按毫米和 Z 轴朝上读取 STL。
      model.scale.setScalar(1000);
      model.rotation.x = Math.PI / 2;
    } else {
      model.add(await buildImageRelief(three, file));
    }
    model.updateMatrixWorld(true);
    model.traverse(object => {
      if (object.isInstancedMesh) throw new Error('请在导出 GLB 前将实例转换为独立网格');
    });
    const data = new STLExporter().parse(model, { binary: true });
    if (!data.getUint32(80, true)) throw new Error('模型没有可导出的三角面');
    return new Blob([data], { type: 'model/stl' });
  } finally {
    disposeModel(model);
  }
}

async function buildImageRelief(three, file) {
  const image = await readModelImage(file);
  const scale = 100 / Math.max(image.width, image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const canvas = document.createElement('canvas');
  const cols = canvas.width = Math.max(2, Math.round(width * 2) + 1);
  const rows = canvas.height = Math.max(2, Math.round(height * 2) + 1);
  const ctx = canvas.getContext('2d');
  try {
    // 图片原点在左上，STL 从上方观察时原点在左下。
    ctx.translate(0, rows);
    ctx.scale(1, -1);
    ctx.drawImage(image, 0, 0, cols, rows);
  } finally {
    image.close();
  }
  const pixels = ctx.getImageData(0, 0, cols, rows).data;
  const points = [];
  const faces = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      const p = i * 4;
      const light = (0.2126 * pixels[p] + 0.7152 * pixels[p + 1] + 0.0722 * pixels[p + 2]) * pixels[p + 3] / (255 * 255);
      points.push(x * width / (cols - 1), y * height / (rows - 1), 1.5 + 3 * light);
      if (x && y) faces.push(i - cols - 1, i - cols, i, i - cols - 1, i, i - 1);
    }
  }
  // 从上面逆时针绕一圈，为每段边缘加两个侧面和一个底面，确保边界闭合。
  const center = points.length / 3;
  points.push(width / 2, height / 2, 0);
  const rim = [];
  for (let x = 0; x < cols - 1; x++) rim.push(x);
  for (let y = 0; y < rows - 1; y++) rim.push(y * cols + cols - 1);
  for (let x = cols - 1; x > 0; x--) rim.push((rows - 1) * cols + x);
  for (let y = rows - 1; y > 0; y--) rim.push(y * cols);
  rim.forEach((a, index) => {
    const next = (index + 1) % rim.length;
    const b = rim[next];
    const baseA = center + 1 + index;
    const baseB = center + 1 + next;
    points.push(points[a * 3], points[a * 3 + 1], 0);
    faces.push(baseA, baseB, b, baseA, b, a, center, baseB, baseA);
  });
  const geometry = new three.BufferGeometry();
  geometry.setAttribute('position', new three.Float32BufferAttribute(points, 3));
  geometry.setIndex(faces);
  return new three.Mesh(geometry);
}
