// 商品保持直立，转台改变朝向，相机改变俯仰。光源与地面始终在同一个空间里。
async function createProductStudio(file, options = {}, signal, progress = () => {}) {
  signal?.throwIfAborted();
  progress('正在读取商品模型…');
  const three = await loadModelModule('build/three.module.js');
  signal?.throwIfAborted();
  const model = await readGlbModel(three, file);
  const scene = new three.Scene();
  const turntable = new three.Group();
  const subject = new three.Group();
  scene.add(turntable);
  turntable.add(subject);
  subject.add(model);
  const view = { yaw: -0.41, pitch: 0.31, zoom: 1 };
  const camera = new three.PerspectiveCamera(24, 1, 0.02, 100);
  let renderer;
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.traverse(node => node.shadow?.dispose());
    disposeModel(scene);
    scene.environment?.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
  }

  try {
    signal?.throwIfAborted();
    const bounds = new three.Box3().setFromObject(model, true);
    const size = bounds.getSize(new three.Vector3());
    const span = Math.max(size.x, size.y, size.z);
    let meshCount = 0;
    model.traverse(node => {
      if (node.isLight) node.visible = false;
      if (!node.isMesh) return;
      node.castShadow = node.receiveShadow = true;
      meshCount++;
    });
    if (!meshCount || !Number.isFinite(span) || span <= 0) throw new Error('模型没有可拍摄的网格');
    model.position.sub(bounds.getCenter(new three.Vector3()));
    subject.scale.setScalar(5 / span);
    size.multiplyScalar(5 / span);
    progress('正在布置灯光与阴影…');
    renderer = createModelRenderer(three);
    const dramatic = options.lighting === 'dramatic';
    const dark = options.background === 'dark';
    const transparent = options.background === 'transparent';
    const contact = studioContactShadow(three, renderer, scene, size.y);
    turntable.add(contact);
    const floor = lightProduct(three, scene, renderer, dramatic, dark, size.y);
    const opacity = floor.material.opacity;
    // 只让投影在画幅边缘渐隐，透明底拼贴时不会出现截断的阴影边线。
    const resolution = { value: 0 };
    for (const surface of [floor, contact]) {
      surface.material.onBeforeCompile = shader => {
        shader.uniforms.photoSize = resolution;
        shader.fragmentShader = 'uniform float photoSize;\n' + shader.fragmentShader.replace(
          '#include <tonemapping_fragment>',
          `vec2 edge = abs(gl_FragCoord.xy / photoSize * 2.0 - 1.0);
          gl_FragColor.a *= 1.0 - smoothstep(0.59, 0.985, max(edge.x, edge.y));
          #include <tonemapping_fragment>`
        );
      };
    }
    signal?.throwIfAborted();

    function render(ctx, pose) {
      if (disposed || renderer.getContext().isContextLost()) throw new Error('摄影棚已关闭，请重新生成预览');
      const { width, height } = ctx.canvas;
      const side = Math.min(width, height);
      if (renderer.domElement.width !== side) renderer.setSize(side, side, false);
      resolution.value = side;
      floor.material.opacity = opacity * (0.24 + 0.76 * Math.cos(pose.pitch));
      turntable.rotation.y = pose.yaw;
      composeProductShot(three, camera, size, pose);
      renderer.render(scene, camera);
      ctx.save();
      try {
        ctx.clearRect(0, 0, width, height);
        if (!transparent) {
          if (dark) {
            const backdrop = ctx.createRadialGradient(width * 0.4, height * 0.32, 0, width / 2, height / 2, side * 0.75);
            backdrop.addColorStop(0, '#404957');
            backdrop.addColorStop(0.65, '#1c212b');
            backdrop.addColorStop(1, '#0c0f14');
            ctx.fillStyle = backdrop;
          } else ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(renderer.domElement, (width - side) / 2, (height - side) / 2);
      } finally {
        ctx.restore();
      }
    }

    async function exportZip(exportSignal, report = () => {}) {
      exportSignal?.throwIfAborted();
      const zip = createZip();
      const shots = [
        ['01-当前视角', { ...view }],
        ['02-正面', { yaw: 0, pitch: 0.055 }],
        ['03-左前方', { yaw: 0.78, pitch: 0.21 }],
        ['04-右前方', { yaw: -0.82, pitch: 0.17 }],
        ['05-侧面', { yaw: -Math.PI / 2, pitch: 0.07 }],
        ['06-背面', { yaw: Math.PI, pitch: 0.095 }],
        ['07-俯视', { yaw: 0, pitch: 1.43 }]
      ];
      const ctx = imageSurface(2048, 2048);
      try {
        for (const [i, [label, pose]] of shots.entries()) {
          report('正在生成商品图 ' + (i + 1) + ' / ' + shots.length + ' · ' + label.slice(3));
          exportSignal?.throwIfAborted();
          render(ctx, pose);
          const image = await imageCanvasBlob(ctx.canvas, 'image/png');
          exportSignal?.throwIfAborted();
          zip.file(label + '.png', image);
        }
        report('正在打包高清商品图…');
        exportSignal?.throwIfAborted();
        const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
        exportSignal?.throwIfAborted();
        return blob;
      } finally {
        ctx.canvas.width = 0;
        if (!disposed) renderer.setSize(1280, 1280, false);
      }
    }
    return { ...bindExhibit({ draw: ctx => render(ctx, view), dispose }, view), exportZip };
  } catch (error) {
    dispose();
    throw error;
  }
}

function composeProductShot(three, camera, size, pose) {
  // 将包围盒的八个角转换到取景器坐标，按最近、最远的角分别计算透视留白。
  const rotation = new three.Euler(pose.pitch, pose.yaw, 0);
  const tan = Math.tan(camera.fov * Math.PI / 360);
  const corners = [];
  let distance = 0;
  for (let i = 0; i < 8; i++) {
    const p = new three.Vector3(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5);
    p.multiply(size).applyEuler(rotation);
    corners.push(p);
    distance = Math.max(distance, p.z + 0.1, p.z + Math.max(Math.abs(p.x), Math.abs(p.y)) / (tan * 0.84));
  }
  const frame = new three.Box2();
  for (const p of corners) {
    const depth = tan * (distance - p.z);
    frame.expandByPoint(new three.Vector2(p.x / depth, p.y / depth));
  }
  const center = frame.getCenter(new three.Vector2());
  camera.rotation.x = -pose.pitch;
  camera.position.set(0, Math.sin(pose.pitch) * distance, Math.cos(pose.pitch) * distance);
  camera.zoom = pose.zoom || 1;
  camera.setViewOffset(2, 2, center.x * camera.zoom, -center.y * camera.zoom, 2, 2);
}

function lightProduct(three, scene, renderer, dramatic, dark, height) {
  // 本地生成的柔光箱反射保留金属质感。由主光、补光、轮廓光分别控制形体和边缘。
  addModelLights(three, scene);
  const [key, rim] = scene.children.filter(node => node.isDirectionalLight);
  const ambient = scene.children.find(node => node.isHemisphereLight);
  ambient.intensity = dramatic ? 0.22 : 0.8;
  scene.environmentIntensity = dramatic ? 0.56 : 0.92;
  key.position.set(dramatic ? -8 : -5, 10, dramatic ? 4 : 7);
  key.color.set(dramatic ? 0xffdfbf : 0xfff9f0);
  key.intensity = dramatic ? 4.3 : 2.65;
  rim.position.set(5, 4, -7);
  rim.color.set(dramatic ? 0x93c8ff : 0xe6eeff);
  rim.intensity = dramatic ? 6.8 : 2.75;
  const fill = new three.DirectionalLight(dramatic ? 0xbfdeff : 0xf2f7ff, dramatic ? 0.4 : 1.15);
  fill.position.set(6, 1, 5);
  scene.add(fill);
  renderer.toneMapping = three.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = three.VSMShadowMap;
  key.castShadow = true;
  key.shadow.mapSize.set(512, 512);
  key.shadow.radius = dramatic ? 8 : 16;
  key.shadow.blurSamples = 12;
  key.shadow.bias = -0.001;
  key.shadow.normalBias = 0.012;
  Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 30 });
  const floor = new three.Mesh(new three.PlaneGeometry(26, 26), new three.ShadowMaterial({
    color: 0x090d16, opacity: dark ? 0.45 : dramatic ? 0.24 : 0.14, depthWrite: false
  }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -height / 2 - 0.004;
  floor.receiveShadow = true;
  scene.add(floor);
  return floor;
}

function studioContactShadow(three, renderer, scene, height) {
  // 从下方采集一次模型离地距离。贴近地面的部位投影更深，随转台同步旋转。
  const camera = new three.OrthographicCamera(-4, 4, 4, -4, 0.05, 1.52);
  camera.position.y = -height / 2 - 0.052;
  camera.rotation.x = Math.PI / 2;
  const depth = new three.MeshDepthMaterial({ side: three.DoubleSide });
  scene.overrideMaterial = depth;
  renderer.setSize(512, 512, false);
  try {
    renderer.render(scene, camera);
  } finally {
    scene.overrideMaterial = null;
    depth.dispose();
  }
  const shadow = imageSurface(512, 512);
  shadow.fillStyle = '#000';
  shadow.fillRect(0, 0, 512, 512);
  shadow.translate(0, 512);
  shadow.scale(1, -1);
  shadow.filter = 'blur(22px)';
  shadow.drawImage(renderer.domElement, 0, 0);
  shadow.globalAlpha = 0.58;
  shadow.filter = 'blur(6px)';
  shadow.drawImage(renderer.domElement, 0, 0);
  const contact = new three.Mesh(new three.PlaneGeometry(8, 8), new three.MeshBasicMaterial({
    color: 0x030610, alphaMap: new three.CanvasTexture(shadow.canvas),
    transparent: true, opacity: 0.49, depthWrite: false, toneMapped: false
  }));
  contact.position.y = -height / 2 - 0.002;
  contact.rotation.x = -Math.PI / 2;
  return contact;
}
