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
