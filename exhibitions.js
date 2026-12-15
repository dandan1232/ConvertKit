async function createCreativeScene(files, target, options = {}) {
  const three = await loadModelModule('build/three.module.js');
  if (target === 'gallery') return createGallery(three, files);
  if (target === 'explode') return createExplodedView(three, files[0]);
  const text = target === 'text3d';
  const model = text
    ? createLettering(three, options.text, options.material)
    : await createPackageModel(three, files[0], options.packageType);
  const bounds = new three.Box3().setFromObject(model);
  const size = bounds.getSize(new three.Vector3());
  model.position.sub(bounds.getCenter(new three.Vector3()));
  const box = !text && options.packageType !== 'can';
  const fit = Math.min((box ? 8.1 : 11.2) / size.x, (box ? 5.28 : 5.9) / size.y, 6 / size.z);
  const rotation = { yaw: text ? -0.37 : box ? -0.5 : -0.12, pitch: box ? 0.24 : 0.17, zoom: 1 };
  const stage = createCreativeStage(three, model, (ctx, t, pivot, camera) => {
    camera.position.z = 15;
    camera.zoom = rotation.zoom;
    pivot.scale.setScalar(fit);
    pivot.rotation.set(rotation.pitch, rotation.yaw, 0);
    if (text) drawLetterBackdrop(ctx, options.material);
    else drawModelBackdrop(ctx, 285);
  });
  return bindExhibit(stage, rotation);
}

function bindExhibit(stage, rotation) {
  let unbind;
  return {
    draw: stage.draw,
    bind(canvas, redraw) {
      unbind?.();
      unbind = bindModelControls(canvas, redraw, rotation);
    },
    dispose() {
      unbind?.();
      stage.dispose();
    }
  };
}

// 将图片的边缘颜色延伸到包装纸上，原始图案等比放置。
async function createPackageModel(three, file, type) {
  const image = await readModelImage(file);
  const can = type === 'can';
  const aspect = image.width / image.height;
  const width = Math.max(2.7, Math.min(5.6, aspect * 5.2));
  const height = Math.max(3.4, Math.min(5.2, width / aspect));
  const label = document.createElement('canvas');
  label.height = 1280;
  label.width = Math.round(label.height * (can ? 2 * Math.PI * 1.34 / 4.35 : width / height));
  const ctx = label.getContext('2d');
  let color;
  try {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 1, 1);
    ctx.drawImage(image, 0, 0, image.width, Math.max(1, image.height * 0.04), 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    color = 'rgb(' + [r, g, b].join(',') + ')';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, label.width, label.height);
    const area = can && aspect < 1.55 ? 0.27 : 1;
    const scale = Math.min(label.width * area / image.width, label.height / image.height);
    const w = scale * image.width;
    const h = scale * image.height;
    ctx.drawImage(image, (label.width - w) / 2, (label.height - h) / 2, w, h);
  } finally {
    image.close();
  }
  const group = new three.Group();
  const map = new three.CanvasTexture(label);
  map.colorSpace = three.SRGBColorSpace;
  map.anisotropy = 8;
  const print = new three.MeshStandardMaterial({ map, roughness: can ? 0.26 : 0.74, metalness: can ? 0.24 : 0 });
  const paper = new three.MeshStandardMaterial({ color, roughness: 0.7 });
  function part(geometry, material, x, y, z) {
    const mesh = new three.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  }
  if (can) {
    const silver = new three.MeshStandardMaterial({ color: 0xe2e7ea, metalness: 0.88, roughness: 0.23 });
    const dark = new three.MeshStandardMaterial({ color: 0x4d5360, metalness: 0.78, roughness: 0.36 });
    const profile = [[1.12, -2.54], [1.16, -2.47], [1.31, -2.30], [1.34, -2.18],
      [1.34, 2.18], [1.32, 2.27], [1.16, 2.48], [1.15, 2.55]];
    part(new three.LatheGeometry(profile.map(([r, y]) => new three.Vector2(r, y)), 96), paper, 0, 0, 0);
    part(new three.CylinderGeometry(1.343, 1.343, 4.35, 128, 1, true, Math.PI), print, 0, 0, 0);
    for (const sign of [-1, 1]) {
      part(new three.CylinderGeometry(1.15, 1.15, 0.04, 96), silver, 0, sign * 2.53, 0);
      part(new three.TorusGeometry(1.14, 0.05, 16, 96), silver, 0, sign * 2.55, 0).rotation.x = Math.PI / 2;
      part(new three.TorusGeometry(0.99, 0.018, 12, 96), dark, 0, sign * 2.55, 0).rotation.x = Math.PI / 2;
    }
    part(new three.CylinderGeometry(0.34, 0.34, 0.01, 48), dark, 0, 2.56, -0.56).scale.z = 0.76;
    const tab = part(new three.TorusGeometry(0.24, 0.056, 8, 36), silver, 0, 2.60, 0.22);
    tab.rotation.x = Math.PI / 2;
    tab.scale.y = 1.55;
    part(new three.CylinderGeometry(0.11, 0.11, 0.09, 24), silver, 0, 2.59, -0.12);
  } else {
    const depth = Math.min(width * 0.7, 2.15);
    const seam = new three.MeshStandardMaterial({ color: 0x181c2b, transparent: true, opacity: 0.28 });
    part(new three.BoxGeometry(width, height, depth), [paper, paper, paper, paper, print, print], 0, 0, 0);
    part(new three.BoxGeometry(width, 0.008, 0.018), seam, 0, height / 2, -depth / 2 + 0.15);
    for (const side of [-1, 1]) {
      part(new three.BoxGeometry(0.012, 0.01, depth), seam, side * (width / 2 - 0.04), height / 2, 0);
    }
    part(new three.BoxGeometry(0.012, height, 0.015), seam, width / 2, 0, -depth / 2 + 0.12);
  }
  return group;
}

// 取本机字体的轮廓，保留汉字笔画间隙和字母内孔，无需下载字库或上传文字。
function glyphOutlines(three, text) {
  const ctx = document.createElement('canvas').getContext('2d');
  const font = 'bold 180px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.font = font;
  const width = ctx.canvas.width = Math.ceil(ctx.measureText(text).width) + 80;
  const height = ctx.canvas.height = 290;
  ctx.font = font;
  ctx.fillText(text, 40, 205);
  const data = ctx.getImageData(0, 0, width, height).data;
  const filled = i => data[4 * i + 3] >= 128 ? 1 : 0;
  const edges = new Map();
  const stride = 2 * width;
  // 行进方格法。每格只连接笔画穿过的边，坐标放大两倍以保存半像素位置。
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = y * width + x;
      const mask = filled(i) + 2 * filled(i + 1) + 4 * filled(i + width + 1) + 8 * filled(i + width);
      if (mask === 0 || mask === 15) continue;
      const top = y * 2 * stride + 2 * x + 1;
      const left = top + stride - 1;
      const right = left + 2;
      const bottom = top + 2 * stride;
      switch (mask) {
        case 1: edges.set(top, left); break;
        case 2: edges.set(right, top); break;
        case 3: edges.set(right, left); break;
        case 4: edges.set(bottom, right); break;
        case 5: edges.set(top, left).set(bottom, right); break;
        case 6: edges.set(bottom, top); break;
        case 7: edges.set(bottom, left); break;
        case 8: edges.set(left, bottom); break;
        case 9: edges.set(top, bottom); break;
        case 10: edges.set(left, bottom).set(right, top); break;
        case 11: edges.set(right, bottom); break;
        case 12: edges.set(left, right); break;
        case 13: edges.set(top, right); break;
        case 14: edges.set(left, top); break;
      }
    }
  }
  const paths = new three.ShapePath();
  for (const start of edges.keys()) {
    const points = [];
    let p = start;
    do {
      points.push(new three.Vector2((p % stride) / 2, -Math.floor(p / stride) / 2));
      const next = edges.get(p);
      edges.delete(p);
      p = next;
    } while (p !== start && p !== undefined);
    if (points.length < 6) continue;
    points.push(points[0]);
    paths.moveTo(points[0].x, points[0].y);
    simplifyGlyph(points, 0, points.length - 1, paths);
  }
  return paths.toShapes();
}

function simplifyGlyph(points, start, end, path) {
  const a = points[start];
  const b = points[end];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let max = 0.72;
  let split;
  for (let i = start + 1; i < end; i++) {
    const p = points[i];
    const distance = dx || dy ? Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / Math.hypot(dx, dy) : a.distanceTo(p);
    if (distance > max) {
      max = distance;
      split = i;
    }
  }
  if (split) {
    simplifyGlyph(points, start, split, path);
    simplifyGlyph(points, split, end, path);
  } else path.lineTo(b.x, b.y);
}

function createLettering(three, text, finish) {
  const value = text?.trim();
  if (!value || Array.from(value).length > 20) throw new Error('请输入 1 至 20 个字');
  const shapes = glyphOutlines(three, value);
  if (!shapes.length) throw new Error('没有可显示的文字，请换一段内容');
  const geometry = new three.ExtrudeGeometry(shapes, {
    depth: 23, bevelEnabled: true, bevelThickness: 1.8, bevelSize: 1.25, bevelSegments: 3
  });
  const materials = {
    gold: { color: 0xffc151, metalness: 0.72, roughness: 0.22, clearcoat: 0.76, emissive: 0x823800, emissiveIntensity: 0.45 },
    glass: { color: 0x83dfff, metalness: 0.18, roughness: 0.09, transparent: true, opacity: 0.68, clearcoat: 1, side: three.DoubleSide },
    neon: { color: 0x48ffed, emissive: 0x16fcea, emissiveIntensity: 0.8, roughness: 0.3 }
  };
  const face = new three.MeshPhysicalMaterial(materials[finish] || materials.gold);
  const edge = face.clone();
  edge.color.multiplyScalar(0.58);
  edge.emissiveIntensity *= 0.42;
  return new three.Mesh(geometry, [face, edge]);
}

function drawLetterBackdrop(ctx, finish) {
  const light = ctx.createRadialGradient(560, 280, 10, 640, 360, 750);
  light.addColorStop(0, finish === 'gold' ? '#523620' : '#133a5f');
  light.addColorStop(1, '#060917');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 1280, 720);
  if (finish === 'neon') {
    ctx.shadowColor = '#06ffef';
    ctx.shadowBlur = 36;
  }
}

async function createGallery(three, files) {
  if (files.length < 2 || files.length > 24) throw new Error('画廊需要 2 至 24 张图片');
  const room = new three.Group();
  const panels = [];
  const spacing = 5.5;
  let index = 0;
  const frame = new three.MeshStandardMaterial({ color: 0x362d25, roughness: 0.56 });
  const mat = new three.MeshStandardMaterial({ color: 0xfaf5ea, roughness: 0.83 });
  const wall = galleryWall(three);
  try {
    for (const file of files) {
      const panel = new three.Group();
      panels.push(panel);
      room.add(panel);
      const backing = new three.Mesh(new three.PlaneGeometry(spacing, 5.25), wall);
      backing.position.y = 0.47;
      panel.add(backing);
      const image = await readModelImage(file);
      const scale = Math.min(3.94 / image.width, 2.88 / image.height);
      const w = image.width * scale;
      const h = image.height * scale;
      const ctx = document.createElement('canvas').getContext('2d');
      const shrink = Math.min(1, 1280 / Math.max(image.width, image.height));
      ctx.canvas.width = Math.max(1, Math.round(image.width * shrink));
      ctx.canvas.height = Math.max(1, Math.round(image.height * shrink));
      try {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
      } finally {
        image.close();
      }
      const map = new three.CanvasTexture(ctx.canvas);
      map.colorSpace = three.SRGBColorSpace;
      const mount = new three.Mesh(new three.BoxGeometry(w + 0.38, h + 0.38, 0.13), frame);
      mount.position.set(0, 0.24, 0.067);
      const matte = new three.Mesh(new three.PlaneGeometry(w + 0.28, h + 0.28), mat);
      matte.position.set(0, 0.24, 0.133);
      const artwork = new three.Mesh(new three.PlaneGeometry(w, h), new three.MeshBasicMaterial({ map }));
      artwork.position.set(0, 0.24, 0.134);
      const shade = new three.Mesh(new three.PlaneGeometry(w + 0.42, h + 0.44), new three.MeshBasicMaterial({
        color: 0x271d10, transparent: true, opacity: 0.15
      }));
      shade.position.set(0.05, 0.17, 0.002);
      panel.add(shade, mount, matte, artwork);
    }
    // 左右各多放一个相邻画框，使首尾也能连续浏览。
    const first = panels[0].clone();
    const last = panels.at(-1).clone();
    room.add(first, last);
    panels.unshift(last);
    panels.push(first);
    const floor = new three.Mesh(new three.PlaneGeometry(40, 18), new three.MeshStandardMaterial({ color: 0xaf9d84, roughness: 0.4 }));
    floor.position.set(0, -2.15, 9);
    floor.rotation.x = -Math.PI / 2;
    room.add(floor);
    const base = new three.Mesh(new three.BoxGeometry(30, 0.09, 0.045), frame);
    base.position.y = -2.11;
    room.add(base);
  } catch (error) {
    disposeModel(room);
    throw error;
  }
  const stage = createCreativeStage(three, room, (ctx, t, pivot, camera) => {
    camera.position.set(0.85, -0.08, 9.8);
    camera.lookAt(0, 0, 0);
    ctx.fillStyle = '#e9e4da';
    ctx.fillRect(0, 0, 1280, 720);
    panels.forEach((panel, i) => {
      panel.visible = Math.abs(i - index - 1) <= 1;
      panel.position.x = (i - index - 1) * spacing;
    });
  });
  let unbind;
  return {
    draw(ctx, t) {
      stage.draw(ctx, t);
      ctx.save();
      ctx.scale(ctx.canvas.width / 1280, ctx.canvas.height / 720);
      ctx.fillStyle = '#443c34';
      ctx.font = '600 16px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(index + 1).padStart(2, '0') + '   /   ' + String(files.length).padStart(2, '0'), 640, 590);
      ctx.restore();
    },
    bind(canvas, redraw) {
      unbind?.();
      unbind = bindGallery(canvas, step => {
        index = (index + step + files.length) % files.length;
        redraw();
      });
    },
    dispose() {
      unbind?.();
      stage.dispose();
    }
  };
}

function galleryWall(three) {
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.canvas.width = ctx.canvas.height = 512;
  const light = ctx.createRadialGradient(256, 90, 20, 256, 225, 324);
  light.addColorStop(0, '#fffdf6');
  light.addColorStop(0.58, '#ece8df');
  light.addColorStop(1, '#c9c5bd');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 512, 512);
  const map = new three.CanvasTexture(ctx.canvas);
  map.colorSpace = three.SRGBColorSpace;
  return new three.MeshBasicMaterial({ map });
}

function bindGallery(canvas, move) {
  const controller = new AbortController();
  const signal = controller.signal;
  const tab = canvas.getAttribute('tabindex');
  const cursor = canvas.style.cursor;
  const action = canvas.style.touchAction;
  canvas.tabIndex = 0;
  canvas.style.cursor = 'pointer';
  canvas.style.touchAction = 'pan-y';
  let down;
  let lastWheel = -Infinity;
  canvas.addEventListener('pointerdown', event => {
    if (event.button === 0) down = event.clientX;
  }, { signal });
  canvas.addEventListener('pointerup', event => {
    if (down === undefined) return;
    const dx = event.clientX - down;
    down = undefined;
    const rect = canvas.getBoundingClientRect();
    move(Math.abs(dx) > 18 ? -Math.sign(dx) : event.clientX > rect.left + rect.width / 2 ? 1 : -1);
  }, { signal });
  canvas.addEventListener('pointercancel', () => { down = undefined; }, { signal });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    if (event.timeStamp - lastWheel > 250) move(Math.sign(event.deltaX || event.deltaY));
    lastWheel = event.timeStamp;
  }, { signal, passive: false });
  canvas.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  }, { signal });
  return () => {
    controller.abort();
    canvas.style.touchAction = action;
    canvas.style.cursor = cursor;
    if (tab === null) canvas.removeAttribute('tabindex');
    else canvas.setAttribute('tabindex', tab);
  };
}

async function createExplodedView(three, file) {
  const source = await readGlbModel(three, file);
  const model = new three.Group();
  const parts = [];
  try {
    source.updateMatrixWorld(true);
    source.traverse(mesh => {
      if (!mesh.isMesh) return;
      if (mesh.isSkinnedMesh || mesh.isInstancedMesh) throw new Error('爆炸图需要独立的静态零件，请先解除蒙皮和实例关联');
      // 用独立父节点移动每个零件，保留原先所有层级的缩放和旋转。
      const part = new three.Group();
      const copy = mesh.clone(false);
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(mesh.matrixWorld);
      part.add(copy);
      model.add(part);
      parts.push(part);
    });
    if (parts.length < 2) throw new Error('至少需要两个独立零件，单个网格不能拆开展示');
    const bounds = new three.Box3().setFromObject(model);
    const center = bounds.getCenter(new three.Vector3());
    const radius = bounds.getBoundingSphere(new three.Sphere()).radius;
    if (!Number.isFinite(radius) || radius <= 0) throw new Error('模型没有可显示的内容');
    model.position.sub(center);
    const offsets = parts.map((part, i) => {
      const direction = new three.Box3().setFromObject(part).getCenter(new three.Vector3()).sub(center);
      const angle = i * Math.PI * 2 / parts.length;
      if (direction.length() < radius * 0.02) direction.set(Math.cos(angle), Math.sin(angle), 0);
      return direction.normalize().multiplyScalar(radius * 0.65);
    });
    const rotation = { yaw: -0.32, pitch: 0.16, zoom: 1 };
    const stage = createCreativeStage(three, model, (ctx, t, pivot, camera) => {
      const amount = creativeEase(t, 0.06, 0.41) - creativeEase(t, 0.6, 0.95);
      parts.forEach((part, i) => part.position.copy(offsets[i]).multiplyScalar(amount));
      pivot.rotation.set(rotation.pitch, rotation.yaw + Math.sin(Math.PI * t) * 0.5, 0);
      pivot.scale.setScalar(2.75 / (radius * (1 + 0.44 * amount)));
      camera.position.z = 14.2;
      camera.zoom = rotation.zoom;
      drawModelBackdrop(ctx, 280 + amount * 85);
    });
    return { ...bindExhibit(stage, rotation), duration: 6 };
  } catch (error) {
    disposeModel(source);
    throw error;
  }
}
