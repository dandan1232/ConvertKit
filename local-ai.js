(() => {
  // 每次在独立线程内按需加载一个模型。取消时直接结束线程，释放推断占用的内存。
  function inferenceWorker() {
    self.onmessage = async ({ data }) => {
      const speech = data.kind === 'speech';
      const cdn = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/';
      const model = speech ? 'Xenova/whisper-tiny' : 'onnx-community/depth-anything-v2-small';
      const task = speech ? 'automatic-speech-recognition' : 'depth-estimation';
      const sources = [
        ['https://modelscope.cn/models/', speech ? '865e527be164e0ad04e3c3ddb554229e326859b2' : 'e9839653636def4c54d2e7c9878f15f1411d9eec'],
        ['https://huggingface.co/', speech ? '5332fcc35e32a33b86612b9a57a89be7906102b1' : '4472b7362082ad9968fee890ca0f1e5aca36b93d']
      ];
      let loaded = false;
      try {
        const { env, pipeline, RawImage } = await import(cdn + 'transformers.min.js');
        env.allowLocalModels = false;
        env.backends.onnx.wasm.wasmPaths = cdn;
        env.backends.onnx.wasm.numThreads = 1;
        let pipe;
        let lastReport;
        for (const [host, revision] of sources) {
          env.remoteHost = host;
          try {
            pipe = await pipeline(task, model, {
              revision, dtype: 'q8', device: 'wasm',
              progress_callback(event) {
                if (event.status !== 'progress') return;
                const amount = Number.isFinite(event.progress) ? Math.floor(event.progress) + '%' : '';
                const text = '正在加载模型 ' + event.file + ' ' + amount;
                if (text !== lastReport) self.postMessage({ progress: text });
                lastReport = text;
              }
            });
            break;
          } catch {
            if (host === sources[0][0]) self.postMessage({ progress: '魔搭模型加载失败，正在尝试 Hugging Face…' });
          }
        }
        if (!pipe) throw new Error();
        loaded = true;
        self.postMessage({ loaded, progress: speech ? '正在本机识别语音…' : '正在本机估计画面远近…' });
        if (speech) {
          const result = await pipe(data.samples, {
            language: data.language, task: 'transcribe', return_timestamps: true,
            chunk_length_s: 28, stride_length_s: 4
          });
          self.postMessage({ result: result.chunks || [] });
        } else {
          const image = new RawImage(data.pixels, data.width, data.height, 4).rgb();
          const { depth } = await pipe(image);
          self.postMessage({ result: { values: depth.data, width: depth.width, height: depth.height } });
        }
      } catch {
        self.postMessage({ error: loaded
          ? '本机推断失败，请尝试较小的文件或释放浏览器内存'
          : '无法加载本地模型，请检查能否访问 jsDelivr、魔搭或 Hugging Face，并使用支持 WebAssembly 的新版浏览器' });
      }
    };
  }

  function check(signal) {
    if (signal?.aborted) throw new Error('已取消本地处理');
  }

  async function infer(input, signal, progress) {
    check(signal);
    progress('正在准备本地模型，首次使用需联网下载…');
    const source = new Blob(['(', inferenceWorker.toString(), ')()'], { type: 'text/javascript' });
    const url = URL.createObjectURL(source);
    let worker;
    let timeout;
    let cancel;
    try {
      worker = new Worker(url, { type: 'module' });
      return await new Promise((resolve, reject) => {
        function resetTimeout() {
          clearTimeout(timeout);
          timeout = setTimeout(() => reject(new Error('模型下载超时，请检查网络后重试')), 120000);
        }
        cancel = () => reject(new Error('已取消本地处理'));
        signal?.addEventListener('abort', cancel);
        worker.onerror = () => reject(new Error('浏览器无法启动本地模型，请换用新版 Chrome 或 Edge'));
        worker.onmessage = ({ data }) => {
          if (data.error) reject(new Error(data.error));
          else if (data.progress) {
            if (data.loaded) clearTimeout(timeout);
            else resetTimeout();
            progress(data.progress);
          } else resolve(data.result);
        };
        check(signal);
        resetTimeout();
        worker.postMessage(input, [(input.pixels || input.samples).buffer]);
      });
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
      worker?.terminate();
      URL.revokeObjectURL(url);
    }
  }

  function srtTime(ms) {
    const pad = n => String(n).padStart(2, '0');
    return [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
      .map(pad).join(':') + ',' + String(ms % 1000).padStart(3, '0');
  }

  function subtitleText(chunks, start, end) {
    const lines = [];
    let previous = Math.round(start * 1000);
    for (const [i, chunk] of chunks.entries()) {
      const text = chunk.text?.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const [from, to] = chunk.timestamp || [];
      const next = chunks[i + 1]?.timestamp?.[0];
      const left = Math.max(previous, Math.round((start + (from ?? 0)) * 1000));
      const right = Math.round(Math.min(end, start + (to ?? next ?? (end - start))) * 1000);
      if (!(right > left)) continue;
      lines.push([lines.length + 1, srtTime(left) + ' --> ' + srtTime(right), text].join('\r\n'));
      previous = right;
    }
    if (!lines.length) throw new Error('未识别出有效语音，请检查片段和语言设置');
    return lines.join('\r\n\r\n') + '\r\n';
  }

  async function transcribeFile(file, options = {}, progress = () => {}) {
    const { signal, language = 'chinese' } = options;
    check(signal);
    if (!['chinese', 'english'].includes(language)) throw new Error('请先选择中文或英文');
    const limit = '请选择不超过 128 MB、时长不超过 10 分钟的源文件';
    if (file.size > 128 * 1024 * 1024) throw new Error(limit);
    progress('正在读取音轨…');
    let audio;
    try {
      const decoder = new OfflineAudioContext(1, 1, 16000);
      audio = await decoder.decodeAudioData(await file.arrayBuffer());
    } catch {
      throw new Error('无法读取音轨，请确认文件有声音且浏览器支持解码');
    }
    check(signal);
    if (audio.duration > 600) throw new Error(limit);
    const start = Number(options.start || 0);
    const end = Number(options.end == null || options.end === '' ? audio.duration : options.end);
    if (!(start >= 0 && start < end && end <= audio.duration + 0.1)) throw new Error('请检查起止时间，所选片段应在音轨范围内');
    const first = Math.round(start * audio.sampleRate);
    const stop = Math.min(audio.length, Math.round(end * audio.sampleRate));
    if (stop <= first) throw new Error('所选片段没有音频');
    const samples = new Float32Array(stop - first);
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel);
      for (let i = 0; i < samples.length; i++) samples[i] += data[first + i] / audio.numberOfChannels;
    }
    if (!samples.some(value => Math.abs(value) > 0.001)) throw new Error('选择的片段没有明显声音');
    const chunks = await infer({ kind: 'speech', samples, language }, signal, progress);
    const srt = subtitleText(chunks, start, Math.min(end, audio.duration));
    return {
      filename: file.name.replace(/\.[^.]+$/, '') + '.srt',
      blob: new Blob([srt], { type: 'application/x-subrip;charset=utf-8' })
    };
  }

  async function createDepthScene(file, signal, progress = () => {}) {
    check(signal);
    const source = await loadMediaImage(file);
    const aspect = source.width / source.height;
    const width = Math.max(300, Math.round(512 * Math.min(1, aspect)));
    const height = Math.max(300, Math.round(512 * Math.min(1, 1 / aspect)));
    const ctx = imageSurface(width, height, true);
    ctx.drawImage(source, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const depth = await infer({ kind: 'depth', pixels, width, height }, signal, progress);
    check(signal);
    const three = await loadModelModule('build/three.module.js');
    check(signal);
    return depthScene(three, source, depth);
  }

  // 按深度图反投影为有真实远近的网格，固定原始视角下的构图，再移动透视相机。
  function depthScene(three, image, depth) {
    const renderer = createModelRenderer(three);
    const scene = new three.Scene();
    const ratio = image.width / image.height;
    const width = 2 * Math.min(16 / 9, ratio);
    const geometry = new three.PlaneGeometry(width, width / ratio, 320, 180);
    const positions = geometry.attributes.position;
    const uv = geometry.attributes.uv;
    let min = 255, max = 0;
    for (const value of depth.values) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    for (let i = 0; i < positions.count; i++) {
      const x = Math.round(uv.getX(i) * (depth.width - 1));
      const y = Math.round((1 - uv.getY(i)) * (depth.height - 1));
      const distance = (depth.values[y * depth.width + x] - min) / Math.max(1, max - min);
      const z = 0.68 * distance;
      const projection = 1 - z / 3;
      positions.setXYZ(i, positions.getX(i) * projection, positions.getY(i) * projection, z);
    }
    const texture = new three.CanvasTexture(image);
    texture.colorSpace = three.SRGBColorSpace;
    const material = new three.MeshBasicMaterial({ map: texture, side: three.DoubleSide });
    scene.add(new three.Mesh(geometry, material));
    const camera = new three.PerspectiveCamera(2 * Math.atan(1 / 3) * 180 / Math.PI, 16 / 9, 0.1, 10);
    const backdrop = imageSurface(1280, 720, true);
    const fill = Math.max(1440 / image.width, 880 / image.height);
    backdrop.filter = 'blur(34px) brightness(65%)';
    backdrop.drawImage(image, 640 - image.width * fill / 2, 360 - image.height * fill / 2,
      image.width * fill, image.height * fill);
    return {
      duration: 6,
      draw(ctx, t) {
        if (renderer.getContext().isContextLost()) throw new Error('景深渲染中断，请重新生成');
        const phase = t * Math.PI * 2;
        camera.position.set(Math.sin(phase) * 0.24, Math.cos(phase) * 0.075, 3);
        camera.lookAt(0, 0, 0.32);
        camera.zoom = 1.075 + 0.022 * (1 - Math.cos(phase));
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
        ctx.drawImage(backdrop.canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.drawImage(renderer.domElement, 0, 0, ctx.canvas.width, ctx.canvas.height);
      },
      dispose() {
        disposeModel(scene);
        renderer.dispose();
        renderer.forceContextLoss();
      }
    };
  }

  Object.assign(globalThis, { transcribeFile, createDepthScene });
})();
