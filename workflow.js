// 目录沿用常用工具的文件选择器，按来源限制可选格式和数量。
(() => {
  const toggle = document.getElementById('tools-toggle');
  const directory = document.getElementById('tool-directory');
  const search = document.getElementById('tool-search');
  const list = document.getElementById('tool-list');
  const photos = '.jpg,.jpeg,.png,.webp';
  const video = '.mp4,.webm,.mov,.m4v';
  const audio = '.mp3,.wav,.m4a,.ogg,.flac,.aac';
  const pages = '.pdf,' + photos;
  const labels = {
    device: '截图套设备', book: '3D 翻书视频', promo: '录屏转 3D 宣传片', text3d: '制作 3D 立体字',
    grid: '视频九宫格', gif: '视频转 GIF', pages: 'PDF 转 PNG', ocr: '图片或 PDF 识字 OCR',
    docx: 'PDF 转 Word', wordimages: '提取 Word 图片 ZIP', subtitles: '自动字幕 SRT', depth: '照片景深动画'
  };
  function group(title, accept, targets, many = [], names = {}) {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = title;
    section.append(heading);
    for (const target of targets) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = names[target] || labels[target] || targetLabels[target] || studioTargets[target].label;
      button.dataset.target = target;
      button.dataset.accept = accept;
      button.toggleAttribute('data-many', many.includes(target));
      const fullLabel = targetLabels[target] || studioTargets[target]?.label || '';
      button.dataset.search = [title, accept, button.textContent, fullLabel].join(' ').toLowerCase();
      section.append(button);
    }
    list.append(section);
  }
  group('3D 创作', photos, ['text3d', 'device', 'packaging', 'logo', 'depth', 'gallery', 'spinpage', 'terrain', 'stl'],
    ['gallery', 'spinpage'], { stl: '图片浮雕 STL' });
  group('图片与 PDF', pages, ['cover', 'book', 'album', 'ocr'], ['book', 'album']);
  group('音乐与音频', audio, formatOptions.sound.targets);
  group('视频编辑', video, ['join', ...formatOptions.video.targets],
    ['join'], { pdf: '截图讲义 PDF' });
  group('GLB 模型', '.glb', formatOptions.glb.targets);
  group('PDF 文档', '.pdf', ['pdf', 'pages', 'pdflong', 'pdfcompress', 'pdfdiff', 'docx'],
    ['pdf', 'pdfdiff'], { pdf: '合并或提取 PDF' });
  group('图片处理', photos, ['scan', 'cleanmeta', ...imageTargets, ...combinedImages],
    [...imageTargets, ...combinedImages], { pdf: '图片合成 PDF' });
  group('Excel 表格', '.xlsx', formatOptions.xlsx.targets);
  group('Word 文档', '.docx', ['wordimages', ...formatOptions.docx.targets]);
  group('Markdown 文档', '.md,.markdown', formatOptions.md.targets);
  group('HTML 网页', '.html,.htm', formatOptions.html.targets);
  group('TXT 文本', '.txt', formatOptions.txt.targets);

  function filter() {
    const terms = search.value.toLowerCase().trim().split(/\s+/);
    for (const section of list.children) {
      let found = false;
      for (const button of section.querySelectorAll('button')) {
        button.hidden = !terms.every(term => button.dataset.search.includes(term));
        if (!button.hidden) found = true;
      }
      section.hidden = !found;
    }
    list.scrollTop = 0;
    document.getElementById('tool-empty').hidden = Boolean(list.querySelector('section:not([hidden])'));
  }
  toggle.addEventListener('click', () => {
    const open = directory.hidden;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? '返回常用工具' : '查看全部工具';
    document.getElementById('tools-title').textContent = open ? '全部工具' : '常用工具';
    quickTools.querySelector('.format-cloud').hidden = open;
    directory.hidden = !open;
    search.value = '';
    filter();
    if (open && matchMedia('(pointer: fine)').matches) search.focus();
    else toggle.focus();
  });
  search.addEventListener('input', filter);
  directory.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !search.value) toggle.click();
    if (event.key === 'Enter' && event.target === search) list.querySelector('button:not([hidden])')?.click();
  });
})();

// 只保留当前结果的引用，不从磁盘重新读取下载的文件，也不解压任意归档。
const resultQueue = (() => {
  const next = document.getElementById('continue-result');
  let results = [];
  function clear() {
    next.hidden = true;
    results = [];
  }
  next.addEventListener('click', () => {
    if (!results.length || isConverting) return;
    const files = results.map(({blob, filename}) => new File([blob], filename, { type: blob.type }));
    if (targetFormat.value === 'subtitles') {
      const video = normalizeSourceExtension(getFileExtension(currentFiles[0].name)) === 'video';
      const transfer = new DataTransfer();
      transfer.items.add(files[0]);
      targetFormat.value = video ? 'captions' : 'spectrum';
      targetFormat.dispatchEvent(new Event('change'));
      const input = document.getElementById(video ? 'edit-srt' : 'movie-srt');
      input.files = transfer.files;
      if (!video) document.getElementById('movie-extras').open = true;
      input.focus();
      return;
    }
    resetSelection();
    batchMode.value = 'individual';
    appendFiles(files);
    targetFormat.focus();
  });
  return {
    clear,
    offer(blob, filename) {
      if (targetFormat.value === 'subtitles' && filename.endsWith('.srt') && typeof DataTransfer === 'function') {
        results = [{ blob, filename }];
        next.hidden = false;
        next.textContent = normalizeSourceExtension(getFileExtension(currentFiles[0].name)) === 'video'
          ? '把字幕加到原视频' : '用这份字幕制作频谱视频';
        return;
      }
      const items = currentBatch && filename === 'convertkit-batch.zip'
        ? currentBatch.entries.filter(item => item.success)
        : [{ blob, filename }];
      const supported = items.every(item =>
        Object.hasOwn(formatOptions, normalizeSourceExtension(getFileExtension(item.filename))));
      results = supported ? items : [];
      next.hidden = !results.length;
      next.textContent = results.length > 1 ? '继续转换 ' + results.length + ' 个成功文件' : '用结果继续转换';
    }
  };
})();

(() => {
  const key = 'convertkit.image-presets.v1';
  const list = document.getElementById('image-preset');
  const name = document.getElementById('preset-name');
  const notice = document.getElementById('preset-message');
  const validTargets = ['jpg', 'png', 'webp', 'splitpdf', 'stack', 'collage'];
  let presets = [];
  try {
    const data = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(data)) presets = data.filter(p => p && typeof p.name === 'string' && validTargets.includes(p.target));
  } catch { /* 隐私模式可能禁用存储，普通转换仍可使用。 */ }
  function refresh() {
    list.replaceChildren(new Option('选择已保存的图片设置', ''));
    presets.forEach((p, i) => list.add(new Option(p.name + ' · ' + targetLabels[p.target], String(i))));
    document.getElementById('saved-images').hidden = !presets.length;
  }
  refresh();
  document.getElementById('save-preset').addEventListener('click', () => {
    const label = name.value.trim();
    if (!label) {
      notice.textContent = '请填写模板名称';
      name.focus();
      return;
    }
    if ([...imageOptions.querySelectorAll('input')].some(input => !input.reportValidity())) return;
    const next = presets.filter(p => p.name !== label);
    next.push({ name: label, target: targetFormat.value, ...getImageOptions() });
    try {
      localStorage.setItem(key, JSON.stringify(next));
      presets = next;
      refresh();
      notice.textContent = '已保存到本机';
    } catch {
      notice.textContent = '浏览器无法保存模板，请检查存储权限或剩余空间';
    }
  });
  list.addEventListener('change', () => {
    const preset = presets[list.value];
    if (!preset) return;
    list.value = '';
    if (![...targetFormat.options].some(o => o.value === preset.target)) {
      showStatus('此模板需要多张图片，请继续添加文件', 'error');
      return;
    }
    targetFormat.value = preset.target;
    document.getElementById('image-width').value = preset.width || '';
    document.getElementById('image-kb').value = preset.kb || '';
    document.getElementById('watermark').value = preset.watermark || '';
    name.value = preset.name;
    notice.textContent = '';
    targetFormat.dispatchEvent(new Event('change'));
  });
})();
