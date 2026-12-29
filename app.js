// ConvertKit - 文件格式转换核心逻辑

// DOM 元素
const uploadZone = document.getElementById('upload-zone');
const fileInput = document.getElementById('file-input');
const quickTools = document.getElementById('quick-tools');
const quickInput = document.getElementById('quick-input');
const fileInfo = document.getElementById('file-info');
const fileName = document.getElementById('file-name');
const fileSize = document.getElementById('file-size');
const addFilesButton = document.getElementById('add-files');
const removeFileBtn = document.getElementById('remove-file');
const sourceFormat = document.getElementById('source-format');
const targetFormat = document.getElementById('target-format');
const convertButton = document.getElementById('convert-button');
const progressContainer = document.getElementById('progress-container');
const progressFill = document.getElementById('progress-fill');
const progressText = document.getElementById('progress-text');
const statusMessage = document.getElementById('status-message');
const batchControls = document.getElementById('batch-controls');
const batchMode = document.getElementById('batch-mode');
const batchModeField = document.getElementById('batch-mode-field');
const mergeModeOption = batchMode.querySelector('option[value="merge"]');
const batchSummary = document.getElementById('batch-summary');
const batchHint = document.getElementById('batch-hint');
const batchFileList = document.getElementById('batch-file-list');
const batchResults = document.getElementById('batch-results');
const batchResultsHeading = document.getElementById('batch-results-heading');
const batchResultsSummary = document.getElementById('batch-results-summary');
const batchResultsList = document.getElementById('batch-results-list');
const batchResultsDownload = document.getElementById('batch-results-download');
const pageRangeField = document.getElementById('page-range-field');
const pageRangeInput = document.getElementById('page-range');
const convertButtonLabel = document.getElementById('convert-button-label');
const imageOptions = document.getElementById('image-options');
const epubOptions = document.getElementById('epub-options');
const epubBooks = document.getElementById('epub-books');
const epubFields = new WeakMap();
let mergedBook = {};
const imageTargets = ['jpg', 'png', 'webp', 'splitpdf', 'ico'];
const combinedImages = ['pdf', 'stack', 'collage'];
const cancelButton = document.getElementById('cancel-conversion');
let conversionController;
cancelButton.addEventListener('click', () => conversionController?.abort());

let currentFiles = [];
let isConverting = false;
let currentBatch = null;
let draggedFileIndex = null;
const libraryLoads = new Map();

const formatOptions = {
  sound: { label: '音频', targets: ['spectrum', 'subtitles'] },
  xlsx: { label: 'Excel (XLSX)', targets: ['csv', 'json', 'certificates', 'ranking'] },
  glb: { label: '3D 模型 GLB', targets: ['modelpng', 'photoshoot', 'spin', 'explode', 'glbcompress', 'stl'] },
  video: { label: '视频', targets: ['promo', 'tutorial', 'grid', 'frame', 'gif', 'pdf', 'clip', 'speed', 'reverse',
    'music', 'subtitles', 'captions', 'blur', 'trimquiet', 'zoom', 'silent', 'compress', 'audio'] },
  pdf: { label: 'PDF', targets: ['docx'] },
  jpg: { label: '图片', targets: imageTargets },
  docx: { label: 'Word (DOCX)', targets: ['md', 'txt'] },
  md: { label: 'Markdown', targets: ['html', 'txt', 'epub'] },
  markdown: { label: 'Markdown', targets: ['html', 'txt', 'epub'] },
  html: { label: 'HTML', targets: ['md', 'txt', 'epub'] },
  htm: { label: 'HTML', targets: ['md', 'txt', 'epub'] },
  txt: { label: '纯文本', targets: ['html', 'md', 'epub'] }
};

const targetLabels = {
  ...editLabels,
  tutorial: '录屏转图文教程 PDF',
  subtitles: '语音识别为 SRT 字幕',
  certificates: '批量生成证书 PDF',
  scan: '纸张纠偏扫描 PNG',
  cleanmeta: '清除图片拍摄信息',
  ocr: '识别文字 TXT',
  pdflong: '拼成长图 PNG',
  pdfcompress: '压缩 PDF',
  pdfdiff: '对比两份 PDF',
  wordimages: '提取图片 ZIP',
  csv: 'CSV 表格',
  json: 'JSON 数据',
  stl: '导出 STL 模型',
  spinpage: '360° 商品展示 HTML',
  glbcompress: '压缩 GLB 贴图',
  grid: '九宫格 JPG',
  frame: '截取一帧 PNG',
  gif: '短动图 GIF',
  clip: '裁剪视频',
  silent: '去除声音',
  compress: '压缩视频',
  audio: '提取音频 WAV',
  jpg: 'JPG · 压缩 / 调整',
  png: 'PNG · 调整尺寸',
  webp: 'WebP · 压缩 / 调整',
  splitpdf: '长图分页 PDF',
  ico: '网站图标 ICO',
  stack: '拼成长图 PNG',
  collage: '九宫格 PNG',
  pages: '逐页转 PNG',
  html: 'HTML',
  md: 'Markdown',
  txt: '纯文本',
  docx: 'Word (DOCX)',
  epub: 'EPUB'
};

function loadBrowserLibrary(url, globalName, componentLabel) {
  if (globalThis[globalName]) return Promise.resolve(globalThis[globalName]);
  if (!libraryLoads.has(url)) {
    const loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      script.onload = () => {
        if (globalThis[globalName]) {
          resolve(globalThis[globalName]);
        } else {
          reject(new Error(componentLabel + '加载失败，请检查网络后重试'));
        }
      };
      script.onerror = () => reject(new Error(componentLabel + '加载失败，请检查网络后重试'));
      script.addEventListener('load', () => script.remove());
      script.addEventListener('error', () => script.remove());
      document.head.append(script);
    }).catch(error => {
      libraryLoads.delete(url);
      throw error;
    });
    libraryLoads.set(url, loading);
  }
  return libraryLoads.get(url);
}

// 文件大小格式化
function formatFileSize(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
}

// 获取文件扩展名
function getFileExtension(filename) {
  return filename.slice((filename.lastIndexOf('.') - 1 >>> 0) + 2).toLowerCase();
}

function normalizeSourceExtension(extension) {
  if (['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac'].includes(extension)) return 'sound';
  if (['mp4', 'mov', 'webm', 'm4v'].includes(extension)) return 'video';
  if (extension === 'markdown') return 'md';
  if (extension === 'htm') return 'html';
  if (['jpeg', 'png', 'webp'].includes(extension)) return 'jpg';
  return extension;
}

function isImageSelection() {
  return currentFiles.length > 0 && currentFiles.every(file =>
    normalizeSourceExtension(getFileExtension(file.name)) === 'jpg');
}

// 点击上传区域
uploadZone.addEventListener('click', openFilePicker);
addFilesButton.addEventListener('click', openFilePicker);

function openFilePicker() {
  if (!isConverting) fileInput.click();
}

// 独立选择器限制快捷入口的文件类型，不影响常规拖放和「继续添加」。
quickTools.addEventListener('click', event => {
  const button = event.target.closest('button[data-target]');
  if (!button || isConverting || currentFiles.length) return;
  if (button.dataset.target === 'text3d') {
    appendFiles([new File(['ConvertKit'], '立体字.txt', { type: 'text/plain' })], 'text3d');
    const text = document.getElementById('letter-text');
    text.value = 'ConvertKit';
    text.focus();
    text.select();
    return;
  }
  quickInput.accept = button.dataset.accept;
  quickInput.multiple = button.hasAttribute('data-many');
  quickInput.dataset.target = button.dataset.target;
  quickInput.click();
});
quickInput.addEventListener('change', () => {
  if (quickInput.dataset.target === 'pdf' && quickInput.accept === '.pdf') batchMode.value = 'merge';
  if (!currentFiles.length) appendFiles(quickInput.files, quickInput.dataset.target);
  quickInput.value = '';
});

// 支持键盘打开文件选择器
uploadZone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    openFilePicker();
  }
});

function isFileDrag(event) {
  return event.dataTransfer?.types.includes('Files');
}

// 外部文件可放到选择区或已选文件区域。
for (const dropZone of [uploadZone, fileInfo, batchFileList]) {
  for (const eventName of ['dragenter', 'dragover']) {
    dropZone.addEventListener(eventName, event => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = isConverting ? 'none' : 'copy';
      dropZone.classList.toggle('dragover', !isConverting);
    });
  }
  dropZone.addEventListener('dragleave', event => {
    if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('dragover');
  });
  dropZone.addEventListener('drop', event => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dropZone.classList.remove('dragover');
    appendFiles(event.dataTransfer.files);
  });
}

fileInput.addEventListener('change', () => {
  appendFiles(fileInput.files);
  fileInput.value = '';
});

function appendFiles(fileList, requestedTarget) {
  if (isConverting || !fileList.length) return;

  const hadFiles = currentFiles.length > 0;
  const previousTarget = targetFormat.selectedOptions[0];
  currentFiles = currentFiles.concat(Array.from(fileList));
  pageRangeInput.value = '';
  renderFileSelection(previousTarget);
  if (requestedTarget) {
    if (Array.from(targetFormat.options).some(option => option.value === requestedTarget)) {
      targetFormat.value = requestedTarget;
      updateConvertButton();
    } else {
      showStatus(requestedTarget === 'book'
        ? '翻书视频需要一份多页 PDF 或至少两张图片。可点「继续添加」再选择翻书视频。'
        : '所选文件不适用该工具，请选择可用的目标格式。', 'error');
    }
    fileInfo.scrollIntoView({ block: 'start' });
  }
  if (!hadFiles) addFilesButton.focus({ preventScroll: true });
}

function renderFileSelection(previousTarget) {
  quickTools.hidden = true;
  studioPanel.clear();
  clearBatchResults();
  const file = currentFiles[0];

  // 显示文件信息
  const totalSize = currentFiles.reduce((sum, item) => sum + item.size, 0);
  fileName.textContent = currentFiles.length === 1 ? file.name : currentFiles.length + ' 个文件';
  fileSize.textContent = currentFiles.length === 1 ? formatFileSize(file.size) : '总大小 ' + formatFileSize(totalSize);

  // 隐藏上传区，显示文件信息
  uploadZone.hidden = true;
  fileInfo.hidden = false;

  // 检测源格式
  const ext = normalizeSourceExtension(getFileExtension(file.name));
  const source = formatOptions[ext];
  const extensions = currentFiles.map((item) => normalizeSourceExtension(getFileExtension(item.name)));
  const sameExtension = extensions.every((item) => item === ext);
  sourceFormat.textContent = currentFiles.length > 1
    ? (sameExtension && source ? source.label + ' × ' + currentFiles.length : '混合格式')
    : (source?.label || ext.toUpperCase());

  batchControls.hidden = currentFiles.length < 2;
  batchSummary.textContent = currentFiles.length > 1 ? '已选 ' + currentFiles.length + ' 个文件' : '';
  if (currentFiles.length === 1 && isImageSelection()) sourceFormat.textContent = getFileExtension(file.name).toUpperCase();
  updateBatchMode();

  if (previousTarget?.value) {
    // 提取页面和合并 PDF 共用扩展名，操作名称一致才恢复选择。
    const matchingTarget = Array.from(targetFormat.options).some(option =>
      option.value === previousTarget.value && option.text === previousTarget.text);
    if (matchingTarget) targetFormat.value = previousTarget.value;
  }

  if (!source || extensions.some((item) => !formatOptions[item])) {
    showStatus('列表里有暂不支持的文件格式，请移除后再试', 'error');
  } else {
    hideStatus();
  }

  updateConvertButton();
}

function updateBatchMode() {
  const extensions = currentFiles.map((file) => normalizeSourceExtension(getFileExtension(file.name)));
  const sameExtension = extensions.length > 0 && extensions.every((item) => item === extensions[0]);
  const firstTargets = formatOptions[extensions[0]]?.targets || [];
  const pdfOutput = sameExtension && extensions[0] === 'pdf';
  const imagesOnly = sameExtension && extensions[0] === 'jpg';
  const hasWordFiles = extensions.includes('docx');
  const singleOnly = extensions.some(ext => ['video', 'sound', 'glb', 'xlsx'].includes(ext));
  batchModeField.hidden = imagesOnly || singleOnly;
  mergeModeOption.disabled = hasWordFiles;
  if (currentFiles.length > 1 && hasWordFiles && batchMode.value === 'merge') {
    batchMode.value = 'individual';
  }

  if (sameExtension && extensions[0] === 'video' && currentFiles.length > 1) {
    updateTargetOptions(['join']);
    targetFormat.value = 'join';
    batchHint.textContent = '可上下调整 2 至 8 段视频的拼接顺序。需要编辑单段时请移除其余片段。';
  } else if (singleOnly) {
    updateTargetOptions(currentFiles.length === 1 ? firstTargets : [], '截图讲义 PDF');
    batchHint.textContent = '视频请单独选择或仅与视频拼接。音频、表格、GLB 模型请一次处理一个。';
  } else if (imagesOnly) {
    const combined = currentFiles.length > 1 ? combinedImages : ['pdf'];
    const creative = currentFiles.length === 1
      ? ['cover', 'device', 'logo', 'packaging', 'depth', 'terrain', 'stl', 'ocr', 'scan', 'cleanmeta']
      : ['book', 'album', 'gallery', 'spinpage'];
    updateTargetOptions([...combined, ...creative, ...imageTargets], '合成 PDF');
    batchHint.textContent = '可调整顺序。合成、拼图和视频按列表生成一个文件，逐张转换后打包为 ZIP。';
  } else if (currentFiles.length < 2 || batchMode.value === 'merge') {
    const targets = pdfOutput ? [...firstTargets, 'pdf'] : [...firstTargets];
    if (currentFiles.length === 1) {
      if (pdfOutput) targets.push('pages', 'pdflong', 'pdfcompress', 'ocr', 'cover', 'book', 'album');
      if (hasWordFiles) targets.push('wordimages');
      if (extensions[0] === 'txt') targets.push('text3d');
    }
    if (pdfOutput && currentFiles.length === 2) targets.push('pdfdiff');
    const pdfLabel = currentFiles.length === 1 ? '提取页面（PDF）' : '合并 PDF';
    updateTargetOptions(sameExtension ? targets : [], pdfLabel);
    batchHint.textContent = sameExtension
      ? '按列表顺序合并内容，可拖动或使用上下移动按钮。'
      : '合并模式要求所有文件使用同一种源格式。';
  } else {
    const commonTargets = currentFiles
      .map((file) => formatOptions[normalizeSourceExtension(getFileExtension(file.name))]?.targets || [])
      .reduce((common, targets) => common.filter((target) => targets.includes(target)));
    if (pdfOutput && currentFiles.length === 2) commonTargets.push('pdfdiff');
    updateTargetOptions(commonTargets);
    batchHint.textContent = commonTargets.length
      ? '逐个转换，成功的文件可以一起打包下载。'
      : '这些文件没有共同的目标格式，请分开选择后转换。';
  }

  targetFormat.disabled = isConverting || targetFormat.options.length <= 1;
  renderBatchFileList();
}

function renderBatchFileList() {
  batchFileList.replaceChildren();
  const canReorder = currentFiles.length > 1 && (batchMode.value === 'merge' || isImageSelection() || targetFormat.value === 'join');
  currentFiles.forEach((file, index) => {
    const item = document.createElement('li');
    const name = document.createElement('span');
    const actions = document.createElement('div');

    item.dataset.index = index;
    item.draggable = canReorder && !isConverting;
    name.textContent = file.name + ' · ' + formatFileSize(file.size);
    actions.className = 'batch-file-actions';
    if (canReorder) {
      actions.append(
        batchFileButton('up', '上移', file.name, index === 0),
        batchFileButton('down', '下移', file.name, index === currentFiles.length - 1)
      );
    }
    actions.append(batchFileButton('remove', '移除', file.name));

    item.append(name, actions);
    batchFileList.append(item);
  });
}

function batchFileButton(action, label, filename, atBoundary = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.dataset.action = action;
  button.disabled = isConverting || atBoundary;
  button.setAttribute('aria-label', label + ' ' + filename);
  return button;
}

function moveBatchFile(from, to) {
  if (!currentFiles[from] || !currentFiles[to] || from === to) return;
  hideStatus();
  studioPanel.clear();
  clearBatchResults();
  const [file] = currentFiles.splice(from, 1);
  currentFiles.splice(to, 0, file);
  renderBatchFileList();
}

function updateTargetOptions(targets, pdfLabel) {
  targetFormat.replaceChildren(new Option('-- 选择格式 --', ''));

  targets.forEach((format) => {
    targetFormat.add(new Option(format === 'pdf' ? pdfLabel : targetLabels[format] || studioTargets[format].label, format));
  });
}

function resetSelection() {
  if (isConverting) return;

  studioPanel.clear();
  clearBatchResults();
  currentFiles = [];
  mergedBook = {};
  epubBooks.replaceChildren();
  fileInput.value = '';
  pageRangeInput.value = '';
  for (const input of imageOptions.querySelectorAll('input')) input.value = '';
  for (const input of document.querySelectorAll('.tool-options input[type="file"]')) input.value = '';
  document.getElementById('cert-column').value = '';
  document.getElementById('letter-text').value = '';
  document.getElementById('song-title').value = '';
  document.getElementById('ranking-title').value = '';
  document.getElementById('ranking-unit').value = '';
  document.getElementById('tutorial-title').value = '';

  uploadZone.hidden = false;
  quickTools.hidden = false;
  fileInfo.hidden = true;
  batchControls.hidden = true;

  sourceFormat.textContent = '自动检测';
  targetFormat.disabled = true;
  updateTargetOptions([]);

  hideStatus();
  updateConvertButton();
}

// 移除全部文件
removeFileBtn.addEventListener('click', resetSelection);

// 从批量列表中移除单个文件
batchFileList.addEventListener('click', (event) => {
  if (isConverting) return;

  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const index = Number(button.closest('li').dataset.index);
  const action = button.dataset.action;
  if (action === 'up' || action === 'down') {
    const destination = index + (action === 'up' ? -1 : 1);
    moveBatchFile(index, destination);
    const item = batchFileList.children[destination];
    const nextButton = item?.querySelector('button[data-action="' + action + '"]:enabled')
      || item?.querySelector('button:enabled');
    nextButton?.focus();
    return;
  }

  currentFiles.splice(index, 1);
  if (currentFiles.length === 0) {
    resetSelection();
  } else {
    renderFileSelection();
  }
});

batchFileList.addEventListener('dragstart', event => {
  const item = event.target.closest('li[draggable="true"]');
  if (isConverting || !item) return;
  draggedFileIndex = Number(item.dataset.index);
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', '');
});
batchFileList.addEventListener('dragover', event => {
  if (!isFileDrag(event) && draggedFileIndex !== null && !isConverting && event.target.closest('li')) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }
});
batchFileList.addEventListener('drop', event => {
  const item = event.target.closest('li');
  if (isFileDrag(event) || draggedFileIndex === null || isConverting || !item) return;
  event.preventDefault();
  moveBatchFile(draggedFileIndex, Number(item.dataset.index));
  draggedFileIndex = null;
});
batchFileList.addEventListener('dragend', () => { draggedFileIndex = null; });

// 格式选择变化
targetFormat.addEventListener('change', () => {
  if (isConverting) return;
  studioPanel.clear();
  clearBatchResults();
  hideStatus();
  updateConvertButton();
});
imageOptions.addEventListener('input', () => {
  clearBatchResults();
  hideStatus();
});
pageRangeInput.addEventListener('input', () => {
  studioPanel.clear();
  hideStatus();
  updateConvertButton();
});
batchMode.addEventListener('change', () => {
  if (isConverting) return;
  hideStatus();
  clearBatchResults();
  updateBatchMode();
  updateConvertButton();
});

// 仅启用当前工具对应的选项，隐藏的输入不参与校验。
function updateToolFields(id, target) {
  const panel = document.getElementById(id);
  let visible = false;
  for (const field of panel.querySelectorAll('[data-tools]')) {
    field.hidden = !field.dataset.tools.split(' ').includes(target);
    if (!field.hidden) visible = true;
  }
  panel.hidden = !visible;
  panel.disabled = isConverting;
}

const narration = document.getElementById('tutorial-narration');
narration.addEventListener('change', () => {
  hideStatus();
  updateConvertButton();
});

// 以文件对象区分每本书，重名文件、追加文件和批量重试不会共用作者。
function updateEpubOptions(target) {
  epubOptions.hidden = target !== 'epub';
  epubOptions.disabled = isConverting;
  if (epubOptions.hidden) {
    epubBooks.replaceChildren();
    return;
  }
  const merge = currentFiles.length > 1 && batchMode.value === 'merge';
  const books = merge ? [mergedBook] : currentFiles;
  const titles = new Set();
  const groups = books.map(book => {
    let group = epubFields.get(book);
    if (!group) {
      group = document.getElementById('epub-book-template').content.firstElementChild.cloneNode(true);
      const base = (merge ? currentFiles[0] : book).name.replace(/\.[^.]+$/, '') || '未命名';
      const title = group.querySelector('[name="title"]');
      let name = merge ? base + ' · 合集' : base;
      let number = 2;
      while (titles.has(name)) name = base + ' (' + number++ + ')';
      title.value = title.placeholder = name;
      epubFields.set(book, group);
    }
    group.querySelector('legend').textContent = merge ? '合并为一本 · ' + currentFiles.length + ' 份文件' : book.name;
    const title = group.querySelector('[name="title"]');
    titles.add(title.value.trim() || title.placeholder);
    return group;
  });
  epubBooks.replaceChildren(...groups);
}

epubOptions.addEventListener('input', event => {
  event.target.setCustomValidity('');
  clearBatchResults();
  hideStatus();
});

function epubMetadata(book) {
  const fields = epubFields.get(book).elements;
  return {
    title: fields.title.value.trim() || fields.title.placeholder,
    author: fields.author.value.trim(),
    language: fields.language.value.trim() || 'zh-CN'
  };
}

// 更新转换按钮状态
function updateConvertButton() {
  const target = targetFormat.value;
  updateEpubOptions(target);
  updateToolFields('office-options', target);
  updateToolFields('exhibit-options', target);
  const tutorial = target === 'tutorial';
  const tutorialPanel = document.getElementById('tutorial-options');
  tutorialPanel.hidden = !tutorial;
  tutorialPanel.disabled = isConverting;
  document.getElementById('tutorial-srt-field').hidden = narration.value !== 'srt';
  document.getElementById('tutorial-speech-hint').hidden = narration.value !== 'speech';
  updateToolFields('model-options', tutorial && narration.value === 'speech' ? 'subtitles' : target);
  scanPanel.update(target === 'scan' ? currentFiles[0] : null);
  const source = currentFiles.length === 1 && normalizeSourceExtension(getFileExtension(currentFiles[0].name));
  const previewMedia = source === 'video' || (source === 'sound' && target === 'subtitles');
  videoPanel.update(previewMedia ? currentFiles[0] : null, target, isConverting, source === 'sound');
  editorPanel.update(source === 'video' ? currentFiles[0] : null, target, isConverting);
  studioPanel.update(target, isConverting);
  const stlHint = document.getElementById('stl-hint');
  stlHint.hidden = target !== 'stl';
  if (!stlHint.hidden) stlHint.textContent = source === 'glb'
    ? '仅导出几何形状。按米转毫米，Z 轴朝上，不包含颜色和贴图。'
    : '生成浮雕，越亮越高。长边 100 毫米，底厚 1.5 毫米，最高凸起 3 毫米。';
  const sized = ['jpg', 'webp'].includes(target);
  imageOptions.hidden = !isImageSelection() || !['jpg', 'png', 'webp', 'stack', 'collage', 'splitpdf'].includes(target);
  imageOptions.disabled = isConverting;
  document.getElementById('size-field').hidden = !sized;
  document.getElementById('image-kb').disabled = !sized;
  document.getElementById('image-hint').textContent = ({
    splitpdf: '按 A4 高度分页，可能切到文字。最后一页留白。',
    stack: '按列表从上到下拼接，自动统一宽度。',
    collage: '选择 2 至 9 张图片。每张图居中裁成正方形，空位补白。'
  })[target] || (sized ? '超出目标大小时先调整画质，必要时缩小尺寸。' : '等比缩小，保留透明背景。');
  const pdfOutput = targetFormat.value === 'pdf';
  const imageOutput = pdfOutput && isImageSelection();
  const extracting = pdfOutput && source === 'pdf';
  const pageImages = target === 'pdfdiff' || (source === 'pdf' &&
    (['pages', 'pdflong', 'ocr'].includes(target) || studioTargets[target]));
  pageRangeField.hidden = !extracting && !pageImages;
  pageRangeInput.disabled = isConverting || pageRangeField.hidden;
  pageRangeInput.placeholder = target === 'cover' ? '留空使用第 1 页'
    : target === 'pages' ? '留空导出全部页面，多页打包为 ZIP' : pageImages ? '留空使用全部页面' : '';
  convertButtonLabel.textContent = target === 'terrain' ? '导出 GLB'
    : target === 'photoshoot' ? '打包下载 7 张商品图'
    : tutorial ? '导出图文教程 PDF'
    : studioTargets[target] ? (studioTargets[target].movie ? '导出视频' : '导出 PNG')
    : imageOutput ? '生成 PDF'
    : pdfOutput && source !== 'video' ? (extracting ? '提取页面' : '合并 PDF') : '开始转换';
  convertButton.disabled = isConverting || !currentFiles.length || !targetFormat.value
    || (extracting && !pageRangeInput.value.trim());
}

function setConversionInProgress(inProgress) {
  isConverting = inProgress;
  fileInput.disabled = inProgress;
  addFilesButton.disabled = inProgress;
  removeFileBtn.disabled = inProgress;
  batchMode.disabled = inProgress;
  targetFormat.disabled = inProgress || targetFormat.options.length <= 1;
  draggedFileIndex = null;
  renderBatchFileList();
  batchResultsDownload.disabled = inProgress;
  batchResultsList.querySelectorAll('button').forEach(button => { button.disabled = inProgress; });
  updateConvertButton();
}

// 转换按钮点击
convertButton.addEventListener('click', async () => {
  if (isConverting || !currentFiles.length || !targetFormat.value) return;

  const files = currentFiles.slice();
  const sourceExt = normalizeSourceExtension(getFileExtension(files[0].name));
  const targetExt = targetFormat.value;
  if (targetExt === 'epub') {
    for (const input of epubBooks.querySelectorAll('[name="language"]')) {
      try {
        Intl.getCanonicalLocales(input.value.trim() || 'zh-CN');
      } catch {
        input.setCustomValidity('请填写语言代码，例如 zh-CN、en 或 ja。');
        input.reportValidity();
        return;
      }
    }
  }
  const extraOffice = ['certificates', 'scan', 'cleanmeta'].includes(targetExt);
  if (extraOffice || ['wordimages', 'pdflong', 'pdfcompress', 'pdfdiff', 'ocr', 'csv', 'json'].includes(targetExt)) {
    await runConversion('正在处理文档...', async signal => {
      const output = extraOffice ? await convertExtraOffice(files, targetExt, {
        corners: scanPanel.corners(),
        template: document.getElementById('cert-template').files[0],
        column: document.getElementById('cert-column').value,
        x: document.getElementById('cert-x').valueAsNumber,
        y: document.getElementById('cert-y').valueAsNumber,
        size: document.getElementById('cert-size').valueAsNumber, signal
      }, showProgress) : await convertOffice(files, targetExt, {
        range: pageRangeInput.value,
        quality: Number(document.getElementById('pdf-quality').value),
        lang: document.getElementById('ocr-lang').value, signal
      }, showProgress);
      signal.throwIfAborted();
      downloadFile(output.blob, output.filename);
      showStatus(output.blob === files[0] ? '压缩后没有更小，已下载原件。'
        : '✅ 已下载 ' + output.filename + '（' + formatFileSize(output.blob.size) + '）', 'success');
    }, true);
    return;
  }
  if (targetExt === 'glbcompress' || targetExt === 'spinpage') {
    const compress = targetExt === 'glbcompress';
    await runConversion(compress ? '正在压缩贴图...' : '正在制作离线展示页...', async signal => {
      const blob = compress
        ? await compressGlb(files[0], { signal, maxSize: Number(document.getElementById('map-size').value) })
        : await makeSpinPage(files, signal, showProgress);
      signal.throwIfAborted();
      const filename = compress ? files[0].name.replace(/\.glb$/i, '-small.glb') : 'convertkit-360.html';
      downloadFile(blob, blob === files[0] ? files[0].name : filename);
      showStatus(blob === files[0] ? '没有可进一步压缩的贴图，已下载原件。'
        : '✅ 已下载 ' + filename + '（' + formatFileSize(blob.size) + '）', 'success');
    }, true);
    return;
  }
  if (targetExt === 'stl') {
    await runConversion('正在生成 STL 模型...', async () => {
      const output = await exportStl(files[0]);
      downloadFile(output, files[0].name.replace(/\.[^.]+$/, '.stl'));
      showStatus('✅ 已下载 STL 模型', 'success');
    });
    return;
  }
  if (studioTargets[targetExt]) {
    await studioPanel.run(false);
    return;
  }
  if (targetExt === 'tutorial') {
    if (!videoPanel.validate()) return;
    await runConversion('正在分析录屏...', async signal => {
      const result = await createVideoTutorial(files[0], {
        ...videoPanel.options(signal),
        title: document.getElementById('tutorial-title').value.trim(),
        maxSteps: Number(document.getElementById('tutorial-steps').value),
        narration: narration.value,
        language: document.getElementById('speech-language').value,
        subtitle: document.getElementById('tutorial-srt').files[0]
      }, showProgress);
      signal.throwIfAborted();
      downloadFile(result.blob, result.filename);
      showStatus((result.note || '') + '已下载 ' + result.filename + '（' + formatFileSize(result.blob.size) + '）', 'success');
    }, true);
    return;
  }
  if (targetExt === 'subtitles') {
    if (!videoPanel.validate()) return;
    await runConversion('正在准备语音识别...', async signal => {
      const output = await transcribeFile(files[0], {
        ...videoPanel.options(signal), language: document.getElementById('speech-language').value
      }, showProgress);
      signal.throwIfAborted();
      downloadFile(output.blob, output.filename);
      showStatus('已下载 ' + output.filename + '，字幕使用原文件时间，请校对后使用。', 'success');
    }, true);
    return;
  }
  if (sourceExt === 'video') {
    if (targetExt !== 'join' && !videoPanel.validate()) return;
    await runConversion('正在读取视频...', async signal => {
      const output = editLabels[targetExt]
        ? await editorPanel.convert(files, targetExt, signal)
        : await convertVideo(files[0], targetExt, videoPanel.options(signal), showProgress);
      signal.throwIfAborted();
      downloadFile(output.blob, output.filename);
      showStatus('✅ 已下载 ' + output.filename + '（' + formatFileSize(output.blob.size) + '）', 'success');
    }, true);
    return;
  }
  if (!imageOptions.hidden && [...imageOptions.querySelectorAll('input')].some(input => !input.reportValidity())) return;
  const imageOutput = sourceExt === 'jpg' && combinedImages.includes(targetExt);
  const isMerge = sourceExt !== 'jpg' && files.length > 1 && batchMode.value === 'merge';
  const pageRange = pageRangeInput.value;
  const isBatch = files.length > 1 && !isMerge && !imageOutput;

  clearBatchResults();
  const progressMessage = imageOutput ? '正在合成图片...'
    : isMerge ? '正在合并并转换...' : '正在转换 ' + files.length + ' 个文件...';
  await runConversion(progressMessage, async () => {
    if (isBatch) {
      currentBatch = { targetExt, entries: await convertBatchIndividually(files, targetExt) };
      renderBatchResults();
      if (currentBatch.entries.every(entry => entry.success)) await downloadBatchResults(currentBatch.entries);
      return;
    }

    let result;
    if (imageOutput && targetExt === 'pdf') {
      const pages = [];
      for (const file of files) {
        if (getFileExtension(file.name) === 'webp') {
          const { blob, filename } = await convertImages([file], 'png');
          pages.push(new File([blob], filename, { type: blob.type }));
        } else pages.push(file);
      }
      result = {
        success: true,
        blob: await imagesToPdf(pages),
        filename: files.length === 1 ? files[0].name.replace(/\.[^.]+$/i, '.pdf') : 'convertkit-images.pdf'
      };
    } else if (imageOutput) {
      result = { success: true, ...await convertImages(files, targetExt, getImageOptions()) };
    } else if (sourceExt === 'pdf' && targetExt === 'pages') {
      result = { success: true, ...await exportPdfImages(files[0], pageRange) };
    } else if (sourceExt === 'pdf' && targetExt === 'pdf' && !isMerge) {
      result = {
        success: true,
        blob: await extractPdfPages(files[0], pageRange),
        filename: files[0].name.replace(/\.pdf$/i, '-pages.pdf')
      };
    } else {
      result = isMerge
        ? await mergeAndConvert(files, sourceExt, targetExt)
        : await convertFile(files[0], getFileExtension(files[0].name), targetExt);
    }

    if (result.success) {
      downloadFile(result.blob, result.filename);
      showStatus('✅ 转换成功！文件已下载', 'success');
    } else {
      showStatus(`❌ ${result.error}`, 'error');
    }
  });

  if (isBatch && currentBatch && document.activeElement === document.body) batchResultsHeading.focus();
});

async function runConversion(message, operation, canCancel = false) {
  conversionController = new AbortController();
  cancelButton.hidden = !canCancel;
  setConversionInProgress(true);
  showProgress(message);

  try {
    await operation(conversionController.signal);
  } catch (error) {
    if (conversionController.signal.aborted) {
      showStatus('已取消转换', 'info');
      return;
    }
    showStatus(`❌ 转换失败: ${error.message}`, 'error');
    console.error('转换错误:', error);
  } finally {
    conversionController = null;
    cancelButton.hidden = true;
    hideProgress();
    setConversionInProgress(false);
  }
}

function clearBatchResults() {
  if (!currentBatch) return;

  currentBatch = null;
  batchResults.hidden = true;
  batchResultsList.replaceChildren();
  batchResultsSummary.textContent = '';
  hideStatus();
}

function renderBatchResults() {
  const { entries } = currentBatch;
  const successCount = entries.filter(entry => entry.success).length;
  batchResults.hidden = false;
  batchResultsSummary.textContent = `${successCount} 个成功，${entries.length - successCount} 个失败`;
  batchResultsDownload.hidden = successCount === 0;
  batchResultsList.replaceChildren();

  entries.forEach((entry, index) => {
    const item = document.createElement('li');
    const details = document.createElement('div');
    const name = document.createElement('p');
    const status = document.createElement('p');

    name.className = 'batch-result-name';
    name.textContent = entry.file.name;
    status.className = entry.success ? 'batch-result-status success' : 'batch-result-status error';
    status.textContent = entry.success ? '转换成功' : '失败：' + (entry.error || '文件转换失败');
    details.append(name, status);
    item.append(details);
    if (!entry.success) {
      const retry = batchFileButton('retry', '重试', entry.file.name);
      retry.dataset.index = index;
      item.append(retry);
    }
    batchResultsList.append(item);
  });
}

batchResultsList.addEventListener('click', async event => {
  const button = event.target.closest('button[data-index]');
  if (isConverting || !currentBatch || !button) return;

  const { entries, targetExt } = currentBatch;
  const index = Number(button.dataset.index);
  const entry = entries[index];
  if (!entry || entry.success) return;

  await runConversion('正在重试：' + entry.file.name, async () => {
    entries[index] = await convertBatchFile(entry.file, targetExt);
    renderBatchResults();
  });

  if (document.activeElement === document.body) {
    const retryButton = batchResultsList.querySelector('button[data-index="' + index + '"]');
    (retryButton || batchResultsDownload).focus();
  }
});

batchResultsDownload.addEventListener('click', async () => {
  if (isConverting || !currentBatch || batchResultsDownload.hidden) return;

  await runConversion('正在打包成功文件...', () => downloadBatchResults(currentBatch.entries));
  if (document.activeElement === document.body) batchResultsDownload.focus();
});

async function convertBatchIndividually(files, targetExt) {
  const entries = [];
  for (const [index, file] of files.entries()) {
    showProgress('正在转换 ' + (index + 1) + ' / ' + files.length + '：' + file.name);
    entries.push(await convertBatchFile(file, targetExt));
  }
  return entries;
}

async function convertBatchFile(file, targetExt) {
  try {
    const result = await convertFile(file, getFileExtension(file.name), targetExt);
    return { ...result, file };
  } catch (error) {
    return { file, success: false, error: error?.message };
  }
}

async function downloadBatchResults(entries) {
  showProgress('正在打包成功文件...');
  try {
    downloadFile(await packageBatchResults(entries), 'convertkit-batch.zip');
    showStatus('✅ 已下载成功文件的 ZIP 压缩包', 'success');
  } catch (error) {
    showStatus('❌ ZIP 打包失败：' + error.message, 'error');
  }
}

async function packageBatchResults(entries) {
  const zip = createZip();
  const usedNames = new Set();
  for (const result of entries) {
    if (!result.success) continue;

    let filename = result.filename;
    const base = filename.replace(/\.[^.]+$/, '');
    const extension = filename.slice(base.length);
    let suffix = 2;
    while (usedNames.has(filename)) {
      filename = base + '-' + suffix + extension;
      suffix += 1;
    }
    usedNames.add(filename);
    zip.file(filename, await result.blob.arrayBuffer());
  }

  return zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
}

async function mergeAndConvert(files, sourceExt, targetExt) {
  const extensions = files.map((file) => normalizeSourceExtension(getFileExtension(file.name)));
  if (!extensions.every((extension) => extension === sourceExt)) {
    return { success: false, error: '合并模式要求所有文件使用同一种源格式' };
  }

  if (sourceExt === 'pdf') {
    if (targetExt === 'pdf') {
      return {
        success: true,
        blob: await mergePdfFiles(files),
        filename: 'convertkit-merged.pdf'
      };
    }
    return {
      success: true,
      blob: await pdfFilesToDocx(files),
      filename: 'convertkit-merged.docx'
    };
  }

  const contents = [];
  for (const file of files) {
    const text = await readFileAsText(file);
    const title = file.name.replace(/\.[^.]+$/, '');
    if (sourceExt === 'html' || sourceExt === 'htm') {
      contents.push('<h1>' + escapeHtml(title) + '</h1>' + extractBodyContent(text));
    } else {
      contents.push('# ' + title + '\n\n' + text);
    }
  }

  const separator = sourceExt === 'html' || sourceExt === 'htm'
    ? '\n<hr>\n'
    : sourceExt === 'txt' ? '\n\n====\n\n' : '\n\n---\n\n';
  const mergedText = contents.join(separator);
  const converterGroups = {
    markdown: { html: mdToHtml, txt: mdToTxt, epub: mdToEpub },
    txt: { html: txtToHtml, md: txtToMd, epub: txtToEpub },
    html: { md: htmlToMd, txt: htmlToTxt, epub: htmlToEpub }
  };
  const group = sourceExt === 'md' || sourceExt === 'markdown'
    ? converterGroups.markdown
    : sourceExt === 'txt' ? converterGroups.txt : converterGroups.html;
  const converter = group[targetExt];
  if (!converter) return { success: false, error: '暂不支持这种合并转换' };

  const converted = targetExt === 'epub' ? await converter(mergedText, epubMetadata(mergedBook)) : await converter(mergedText);
  const blob = targetExt === 'epub' ? converted : new Blob([converted], { type: getMimeType(targetExt) });
  return { success: true, blob, filename: 'convertkit-merged.' + targetExt };
}

function escapeHtml(text) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return text.replace(/[&<>"']/g, (character) => entities[character]);
}

function getImageOptions() {
  return {
    width: document.getElementById('image-width').value,
    kb: document.getElementById('size-field').hidden ? 0 : document.getElementById('image-kb').value,
    watermark: document.getElementById('watermark').value
  };
}

// 核心转换函数
async function convertFile(file, sourceExt, targetExt) {
  if (normalizeSourceExtension(sourceExt) === 'jpg') {
    return { success: true, ...await convertImages([file], targetExt, getImageOptions()) };
  }
  // MVP 支持的转换路径
  const converters = {
    // PDF 相关
    'pdf_to_docx': pdfToDocx,

    // Word 相关
    'docx_to_md': docxToMarkdown,
    'docx_to_txt': docxToText,

    // Markdown 相关
    'md_to_html': mdToHtml,
    'markdown_to_html': mdToHtml,
    'md_to_txt': mdToTxt,
    'markdown_to_txt': mdToTxt,
    'md_to_epub': mdToEpub,
    'markdown_to_epub': mdToEpub,

    // HTML 相关
    'html_to_txt': htmlToTxt,
    'htm_to_txt': htmlToTxt,
    'html_to_md': htmlToMd,
    'htm_to_md': htmlToMd,
    'html_to_epub': htmlToEpub,
    'htm_to_epub': htmlToEpub,

    // 纯文本相关
    'txt_to_html': txtToHtml,
    'txt_to_md': txtToMd,
    'txt_to_epub': txtToEpub
  };

  const converterKey = `${sourceExt}_to_${targetExt}`;
  const converter = converters[converterKey];

  if (!converter) {
    return {
      success: false,
      error: `暂不支持 ${sourceExt.toUpperCase()} → ${targetExt.toUpperCase()} 转换`
    };
  }

  try {
    const input = sourceExt === 'pdf' || sourceExt === 'docx' ? file : await readFileAsText(file);
    const converted = targetExt === 'epub' ? await converter(input, epubMetadata(file)) : await converter(input);
    let blob;

    // EPUB 和 DOCX 转换已经返回 Blob，其他格式需要创建 Blob
    if (targetExt === 'epub' || targetExt === 'docx') {
      blob = converted;
    } else {
      blob = new Blob([converted], { type: getMimeType(targetExt) });
    }

    const filename = file.name.replace(/\.[^.]+$/, `.${targetExt}`);

    return { success: true, blob, filename };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

// 读取文件为文本
function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = (e) => reject(new Error('文件读取失败'));
    reader.readAsText(file, 'UTF-8');
  });
}

// 获取 MIME 类型
function getMimeType(ext) {
  const mimeTypes = {
    'html': 'text/html',
    'md': 'text/markdown',
    'txt': 'text/plain',
    'pdf': 'application/pdf',
    'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'epub': 'application/epub+zip'
  };
  return mimeTypes[ext] || 'application/octet-stream';
}

// ========== 转换函数 ==========

// PDF → DOCX
function pdfToDocx(file) {
  return pdfFilesToDocx([file]);
}

async function withPdfDocument(file, operation) {
  const baseUrl = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/';
  let pdfjs;
  try {
    pdfjs = await import(baseUrl + 'legacy/build/pdf.min.mjs');
  } catch {
    throw new Error('PDF 读取组件加载失败，请检查网络后刷新页面');
  }
  pdfjs.GlobalWorkerOptions.workerSrc = baseUrl + 'legacy/build/pdf.worker.min.mjs';

  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    cMapUrl: baseUrl + 'cmaps/',
    standardFontDataUrl: baseUrl + 'standard_fonts/',
    wasmUrl: baseUrl + 'wasm/'
  });

  try {
    return await operation(await task.promise);
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('请先解除 PDF 密码保护');
    if (error.name === 'InvalidPDFException') throw new Error('无法读取 PDF，请检查文件是否损坏');
    throw error;
  } finally {
    await task.destroy();
  }
}

async function readPdfPages(file) {
  return withPdfDocument(file, async pdf => {
    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const textContent = await page.getTextContent();
      pages.push(groupPdfTextItems(textContent.items));
    }
    return pages;
  });
}

async function pdfFilesToDocx(files) {
  if (typeof docx === 'undefined') {
    throw new Error('Word 生成组件加载失败，请检查网络后刷新页面');
  }

  const paragraphs = [];
  for (const [fileIndex, file] of files.entries()) {
    const pages = await readPdfPages(file);
    if (!pages.some(lines => lines.length > 0)) {
      const prefix = files.length > 1 ? file.name + '：' : '';
      throw new Error(prefix + '未检测到可提取的文字，扫描件请先做 OCR 文字识别');
    }

    if (files.length > 1) {
      paragraphs.push(new docx.Paragraph({
        children: [new docx.TextRun({ text: file.name, bold: true, size: 30 })],
        pageBreakBefore: fileIndex > 0,
        spacing: { after: 240 }
      }));
    }

    pages.forEach((lines, pageIndex) => {
      lines.forEach((line, lineIndex) => {
        paragraphs.push(new docx.Paragraph({
          children: [new docx.TextRun(line)],
          pageBreakBefore: pageIndex > 0 && lineIndex === 0,
          spacing: { after: 120 }
        }));
      });
    });
  }

  const document = new docx.Document({
    sections: [{ properties: {}, children: paragraphs }]
  });
  return await docx.Packer.toBlob(document);
}

function groupPdfTextItems(items) {
  const lines = [];
  let currentLine = '';
  let currentY = null;
  let lastEndX = null;

  const pushLine = () => {
    if (currentLine.trim()) {
      lines.push(currentLine.trim());
    }
    currentLine = '';
    lastEndX = null;
  };

  items.forEach((item) => {
    const text = item.str || '';
    const x = item.transform?.[4] || 0;
    const y = item.transform?.[5] || 0;
    const startsNewLine = currentY !== null && Math.abs(y - currentY) > 2;

    if (startsNewLine) {
      pushLine();
    }

    if (currentLine && lastEndX !== null && x - lastEndX > 2) {
      currentLine += ' ';
    }

    currentLine += text;
    currentY = y;
    lastEndX = x + (item.width || 0);

    if (item.hasEOL) {
      pushLine();
      currentY = null;
    }
  });

  pushLine();
  return lines;
}

// 只在正文片段中处理强调，避免改写代码、链接地址与图片属性。
function mdEmphasis(text) {
  return text
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/___(.+?)___/g, '<strong><em>$1</em></strong>')
    .replace(/__(.+?)__/g, '<strong>$1</strong>')
    .replace(/_(.+?)_/g, '<em>$1</em>');
}

function mdInline(text) {
  const tokens = /`([^`]+)`|(!?)\[([^\]]*)\]\(([^)]+)\)/g;
  let html = '', start = 0;
  for (const match of text.matchAll(tokens)) {
    const [token, code, image, label, url] = match;
    html += mdEmphasis(text.slice(start, match.index));
    if (code !== undefined) html += '<code>' + escapeHtml(code) + '</code>';
    else if (image) html += '<img src="' + escapeHtml(url) + '" alt="' + escapeHtml(label) + '">';
    else html += '<a href="' + escapeHtml(url) + '">' + mdEmphasis(label) + '</a>';
    start = match.index + token.length;
  }
  return html + mdEmphasis(text.slice(start));
}

// Markdown → HTML
function mdToHtml(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let paragraph = [], items = [];
  function flush() {
    if (paragraph.length) blocks.push('<p>' + paragraph.join('\n') + '</p>');
    if (items.length) blocks.push('<ul>' + items.join('\n') + '</ul>');
    paragraph = [];
    items = [];
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})/);
    const heading = line.match(/^ {0,3}(#{1,3})[ \t]+(.*)$/);
    const item = line.match(/^ {0,3}[-*+][ \t]+(.*)$/);
    if (fence) {
      flush();
      const marker = fence[1];
      const end = new RegExp('^ {0,3}' + marker[0] + '{' + marker.length + ',}[ \\t]*$');
      const start = i + 1;
      while (++i < lines.length && !end.test(lines[i])) { /* 保留围栏中的空行与缩进 */ }
      blocks.push('<pre><code>' + escapeHtml(lines.slice(start, i).join('\n')) + '</code></pre>');
    } else if (heading) {
      flush();
      const level = heading[1].length;
      blocks.push(`<h${level}>${mdInline(heading[2])}</h${level}>`);
    } else if (item) {
      if (paragraph.length) flush();
      items.push('<li>' + mdInline(item[1]) + '</li>');
    } else if (!line.trim()) {
      flush();
    } else {
      if (items.length) flush();
      paragraph.push(mdInline(line));
    }
  }
  flush();
  const html = blocks.join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>转换文档</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      line-height: 1.6;
      max-width: 800px;
      margin: 40px auto;
      padding: 20px;
      color: #333;
    }
    h1, h2, h3 { margin-top: 24px; }
    code { background: #f4f4f4; padding: 2px 6px; border-radius: 3px; }
    pre { background: #f4f4f4; padding: 16px; border-radius: 6px; overflow-x: auto; }
    a { color: #0066cc; }
    img { max-width: 100%; }
  </style>
</head>
<body>
${html}
</body>
</html>`;
}

// Markdown → TXT
function mdToTxt(markdown) {
  let text = markdown;

  // 移除 Markdown 语法
  text = text.replace(/\*\*\*(.+?)\*\*\*/g, '$1');
  text = text.replace(/\*\*(.+?)\*\*/g, '$1');
  text = text.replace(/\*(.+?)\*/g, '$1');
  text = text.replace(/___(.+?)___/g, '$1');
  text = text.replace(/__(.+?)__/g, '$1');
  text = text.replace(/_(.+?)_/g, '$1');
  text = text.replace(/(!?)\[([^\]\r\n]*)\]\(([^)\r\n]+)\)/g, (match, image, label, url) =>
    image ? '[图片: ' + (label || url) + ']' : label + ' (' + url + ')');
  text = text.replace(/```[^`]+```/g, '');
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/^#+\s+/gm, '');

  return text.trim();
}

// HTML → TXT
function htmlToTxt(html) {
  const body = parseHtmlContent(html);
  const paragraphTags = new Set([
    'address', 'article', 'aside', 'blockquote', 'div', 'dl', 'dt', 'dd', 'figure',
    'figcaption', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'main',
    'nav', 'ol', 'p', 'section', 'table', 'ul'
  ]);

  function nodeToText(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent.replace(/[ \t\r\n\f]+/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.hidden) return '';

    const tag = node.localName;
    if (tag === 'br' || tag === 'hr') return '\n';
    if (tag === 'img') return node.alt || '';
    if (tag === 'pre') return '\n\n' + node.textContent + '\n\n';

    const content = Array.from(node.childNodes).map(nodeToText).join('');
    if (paragraphTags.has(tag)) return '\n\n' + content + '\n\n';
    if (tag === 'li' || tag === 'tr') return '\n' + content + '\n';
    if (tag === 'td' || tag === 'th') return content + '\t';
    return content;
  }

  return Array.from(body.childNodes).map(nodeToText).join('')
    .replace(/ +\n|\n +/g, '\n')
    .replace(/\t\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// HTML → Markdown
function htmlToMd(html) {
  const body = parseHtmlContent(html);

  function processNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = node.tagName.toLowerCase();
      const content = Array.from(node.childNodes).map(processNode).join('');

      switch (tag) {
        case 'h1': return `# ${content}\n\n`;
        case 'h2': return `## ${content}\n\n`;
        case 'h3': return `### ${content}\n\n`;
        case 'h4': return `#### ${content}\n\n`;
        case 'h5': return `##### ${content}\n\n`;
        case 'h6': return `###### ${content}\n\n`;
        case 'p': return `${content}\n\n`;
        case 'strong':
        case 'b': return `**${content}**`;
        case 'em':
        case 'i': return `*${content}*`;
        case 'a': {
          const href = node.getAttribute('href');
          return href ? '[' + content + '](' + href + ')' : content;
        }
        case 'img': {
          const src = node.getAttribute('src');
          return src ? '![' + node.alt + '](' + src + ')' : node.alt;
        }
        case 'code': return `\`${content}\``;
        case 'pre': return `\`\`\`\n${content}\n\`\`\`\n\n`;
        case 'ul':
        case 'ol': return content + '\n';
        case 'li': return `- ${content}\n`;
        case 'br': return '\n';
        default: return content;
      }
    }

    return '';
  }

  return Array.from(body.childNodes).map(processNode).join('').trim();
}

// TXT → HTML
function txtToHtml(text) {
  const paragraphs = text.replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/).map(paragraph => {
    return '<p>' + escapeHtml(paragraph).replace(/\n/g, '<br>') + '</p>';
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>转换文档</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      line-height: 1.6;
      max-width: 800px;
      margin: 40px auto;
      padding: 20px;
      color: #333;
    }
  </style>
</head>
<body>
${paragraphs}
</body>
</html>`;
}

// TXT → Markdown
function txtToMd(text) {
  // 纯文本转 Markdown，保持原样但添加换行
  return text;
}

// ========== EPUB 生成函数 ==========

// Markdown → EPUB
function mdToEpub(markdown, metadata) {
  return generateEpub(mdToHtml(markdown), metadata);
}

// HTML → EPUB
function htmlToEpub(html, metadata) {
  return generateEpub(html, metadata);
}

// TXT → EPUB
function txtToEpub(text, metadata) {
  return generateEpub(txtToHtml(text), metadata);
}

function createZip() {
  if (typeof JSZip === 'undefined') {
    throw new Error('打包组件加载失败，请检查网络后刷新页面');
  }
  return new JSZip();
}

// EPUB 生成核心
async function generateEpub(htmlContent, { title, author, language } = { title: '转换文档', language: 'zh-CN' }) {
  const zip = createZip();
  const body = parseHtmlContent(htmlContent);
  const serializer = new XMLSerializer();
  const bodyXhtml = Array.from(body.childNodes)
    .map(node => serializer.serializeToString(node))
    .join('');

  // 1. mimetype 文件（必须是第一个文件，无压缩）
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  // 2. META-INF/container.xml
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
  zip.folder('META-INF').file('container.xml', containerXml);

  // 3. content.opf (包含元数据和清单)
  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">convertkit-${Date.now()}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:language>${escapeXml(language)}</dc:language>
    ${author ? '<dc:creator>' + escapeXml(author) + '</dc:creator>' : ''}
    <dc:date>${new Date().toISOString().split('T')[0]}</dc:date>
    <meta property="dcterms:modified">${new Date().toISOString().split('.')[0]}Z</meta>
  </metadata>
  <manifest>
    <item id="toc" href="toc.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="content" href="content.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="content"/>
  </spine>
</package>`;
  zip.folder('OEBPS').file('content.opf', contentOpf);

  // 4. toc.xhtml (目录)
  const tocXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(language)}" lang="${escapeXml(language)}">
<head>
  <title>目录</title>
</head>
<body>
  <nav epub:type="toc">
    <h1>目录</h1>
    <ol>
      <li><a href="content.xhtml">${escapeXml(title)}</a></li>
    </ol>
  </nav>
</body>
</html>`;
  zip.folder('OEBPS').file('toc.xhtml', tocXhtml);

  // 5. content.xhtml (实际内容)
  const contentXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escapeXml(language)}" lang="${escapeXml(language)}">
<head>
  <title>${escapeXml(title)}</title>
  <style>
    body {
      font-family: serif;
      line-height: 1.6;
      margin: 1em;
    }
    h1, h2, h3 { margin-top: 1.5em; }
    p { text-indent: 2em; margin: 0.5em 0; }
    code {
      background: #f4f4f4;
      padding: 0.2em 0.4em;
      font-family: monospace;
    }
    pre {
      background: #f4f4f4;
      padding: 1em;
      overflow-x: auto;
      white-space: pre-wrap;
    }
  </style>
</head>
<body>
${bodyXhtml}
</body>
</html>`;
  const parsedContent = new DOMParser().parseFromString(contentXhtml, 'application/xhtml+xml');
  if (parsedContent.documentElement.localName !== 'html' || parsedContent.querySelector('parsererror')) {
    throw new Error('正文包含 EPUB 无法识别的内容，请检查原文件格式');
  }
  zip.folder('OEBPS').file('content.xhtml', contentXhtml);

  // 生成 EPUB 文件
  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 }
  });

  return blob;
}

// 在隔离的模板中解析 HTML，使转换时的标记保持非活动状态。
function parseHtmlContent(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll(
    'base, embed, iframe, link, meta, noscript, object, script, style, template, title'
  ).forEach(node => node.remove());
  return template.content;
}

// 提取 HTML 正文片段以供合并。
function extractBodyContent(html) {
  const template = document.createElement('template');
  template.content.append(parseHtmlContent(html));
  return template.innerHTML;
}

// XML 转义
function escapeXml(text) {
  return text.replace(/&/g, '&amp;')
             .replace(/</g, '&lt;')
             .replace(/>/g, '&gt;')
             .replace(/"/g, '&quot;')
             .replace(/'/g, '&apos;');
}

// 下载文件
function downloadFile(blob, filename) {
  resultQueue.offer(blob, filename);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// 显示进度
function showProgress(text) {
  progressText.textContent = text;
  progressContainer.hidden = false;
  hideStatus();
}

// 隐藏进度
function hideProgress() {
  progressContainer.hidden = true;
}

// 显示状态消息
function showStatus(message, type) {
  statusMessage.textContent = message;
  statusMessage.className = `status-message ${type}`;
  statusMessage.hidden = false;
  hideProgress();
}

// 隐藏状态消息
function hideStatus() {
  resultQueue.clear();
  statusMessage.hidden = true;
}
