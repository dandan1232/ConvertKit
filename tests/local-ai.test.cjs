const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

// 离线测试仅替换推断库。音轨解码、线程通信、字幕排版和 WebGL 绘制均在真实浏览器运行。
const modelFixture = `
  export const env = { backends: { onnx: { wasm: {} } } };
  export class RawImage {
    constructor(pixels, width, height) { Object.assign(this, { pixels, width, height }); }
    rgb() { return this; }
  }
  export async function pipeline(task, model, config) {
    if (env.remoteHost.includes('modelscope')) throw new Error('模拟首选来源不可用');
    if (config.dtype !== 'q8' || config.device !== 'wasm' || config.revision.length !== 40) throw new Error();
    if (task === 'automatic-speech-recognition') return (samples, options) => {
      if (!(samples instanceof Float32Array) || samples.length !== 16000 ||
          options.language !== 'chinese' || !options.return_timestamps) throw new Error();
      return { chunks: [
        { text: '第一句', timestamp: [0, 0.41] },
        { text: '  第二句 ', timestamp: [0.4, null] }
      ] };
    };
    return raw => {
      const data = new Uint8Array(raw.width * raw.height);
      for (let i = 0; i < data.length; i++) data[i] = raw.pixels[4 * i];
      return { depth: { data, width: raw.width, height: raw.height } };
    };
  }
`;

async function openAIPage(t) {
  const cdn = 'https://cdn.jsdelivr.net/npm/three@0.180.0/';
  const root = path.resolve(path.dirname(require.resolve('three')), '..');
  const headers = { 'Access-Control-Allow-Origin': '*' };
  const page = await openConverter(t, {}, {
    preparePage: async page => {
      await page.route(cdn + '**', route => route.fulfill({
        path: path.join(root, route.request().url().slice(cdn.length)), headers
      }));
      await page.route('**/dist/transformers.min.js', route =>
        route.fulfill({ body: modelFixture, contentType: 'application/javascript', headers }));
    }
  });
  page.setDefaultTimeout(30000);
  return page;
}

test('语音片段生成原时间轴 SRT，处理重叠和没有结束时间的字幕', async t => {
  const page = await openAIPage(t);
  const result = await page.evaluate(async () => {
    const samples = new Int16Array(16000);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 10) * 16000;
    window.sound = new File(['RIFF', new Uint32Array([36 + samples.byteLength]), 'WAVEfmt ',
      new Uint32Array([16]), new Uint16Array([1, 1]), new Uint32Array([8000, 16000]),
      new Uint16Array([2, 16]), 'data', new Uint32Array([samples.byteLength]), samples],
    '语音.wav', { type: 'audio/wav' });
    const messages = [];
    const { blob, filename } = await transcribeFile(sound, { start: 0.5, end: 1.5 }, text => messages.push(text));
    return { filename, text: await blob.text(), messages };
  });
  assert.equal(result.filename, '语音.srt');
  await page.evaluate(() => appendFiles([sound], 'subtitles'));
  await page.fill('#clip-start', '0.5');
  await page.fill('#clip-end', '1.5');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.equal(download.suggestedFilename(), result.filename);
  assert.equal((await readDownload(download)).toString('utf8'), result.text);
  await page.click('#continue-result');
  assert.equal(await page.inputValue('#target-format'), 'spectrum');
  assert.equal(await page.locator('#movie-srt').evaluate(input => input.files[0].text()), result.text);
  assert.match(result.messages.join(','), /Hugging Face/);
  assert.equal(result.text, '1\r\n00:00:00,500 --> 00:00:00,910\r\n第一句\r\n\r\n' +
    '2\r\n00:00:00,910 --> 00:00:01,500\r\n第二句\r\n');
  await assert.rejects(page.evaluate(() => transcribeFile(sound, { end: 100 })), /起止时间/);
  await assert.rejects(page.evaluate(() => transcribeFile(new File(['坏文件'], 'x.wav'))), /无法读取音轨/);
  await assert.rejects(page.evaluate(() => {
    const controller = new AbortController();
    return transcribeFile(sound, { signal: controller.signal }, text => {
      if (text.includes('Hugging Face')) controller.abort();
    });
  }), /已取消/);
});

test('景深网格从单张图生成可循环的 6 秒画面', async t => {
  const page = await openAIPage(t);
  const output = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#163a75';
    ctx.fillRect(0, 0, 1280, 720);
    ctx.fillStyle = '#ef7241';
    ctx.fillRect(350, 120, 520, 360);
    const file = new File([await new Promise(resolve => canvas.toBlob(resolve))], '分层.png');
    appendFiles([file], 'depth');
    const scene = await createDepthScene(file);
    try {
      scene.draw(ctx, 0);
      const first = canvas.toDataURL();
      const center = ctx.getImageData(640, 360, 1, 1).data[0];
      scene.draw(ctx, 0.25);
      const changed = first !== canvas.toDataURL();
      scene.draw(ctx, 1);
      return { duration: scene.duration, changed, center, loop: first === canvas.toDataURL() };
    } finally {
      scene.dispose();
    }
  });
  assert.equal(output.duration, 6);
  assert.ok(output.center > 200);
  assert.ok(output.changed);
  assert.ok(output.loop);
  await page.click('#studio-preview');
  await page.waitForSelector('#studio-canvas[data-target="depth"]');
  assert.equal(await page.getAttribute('#studio-seek', 'max'), '6');
  assert.equal(await page.textContent('#convert-button-label'), '导出视频');
});
