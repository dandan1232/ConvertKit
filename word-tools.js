const mammothBrowserUrl = 'https://cdn.jsdelivr.net/npm/mammoth@1.13.0/mammoth.browser.min.js';

async function readWordHtml(file) {
  const reader = await loadBrowserLibrary(mammothBrowserUrl, 'mammoth', 'Word 读取组件');

  try {
    const result = await reader.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, {
      externalFileAccess: false,
      includeEmbeddedStyleMap: false,
      convertImage: () => []
    });
    return result.value;
  } catch (error) {
    throw new Error('无法读取此 Word 文件，请确认它是有效的 .docx 文档', { cause: error });
  }
}

function wordMarkdownLink(href) {
  let target = href.trim();
  if (!target.startsWith('#')) {
    let url;
    try {
      url = new URL(target);
    } catch {
      return '';
    }
    if (!['https:', 'http:', 'mailto:'].includes(url.protocol)) return '';
    target = url.href;
  }

  return target.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/[<>\\\s]/g, encodeURIComponent);
}

async function docxToMarkdown(file) {
  const template = document.createElement('template');
  template.innerHTML = await readWordHtml(file);

  for (const anchor of template.content.querySelectorAll('a[href]')) {
    const target = wordMarkdownLink(anchor.getAttribute('href'));
    if (target) anchor.setAttribute('href', target);
    else anchor.removeAttribute('href');
  }

  const textNodes = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  while (textNodes.nextNode()) {
    const node = textNodes.currentNode;
    node.data = node.data.replace(/[\\`*_[\]<>]/g, '\\$&');
  }

  return htmlToMd(template.innerHTML);
}

async function docxToText(file) {
  return htmlToTxt(await readWordHtml(file));
}
