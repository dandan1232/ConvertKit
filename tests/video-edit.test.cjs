const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { openConverter } = require('./browser-test-utils.cjs');

async function openEditor(t) {
  const cdn = 'https://cdn.jsdelivr.net/npm/three@0.180.0/';
  const root = path.resolve(path.dirname(require.resolve('three')), '..');
  const page = await openConverter(t, {}, {
    preparePage: async page => {
      await page.route(cdn + '**', route => route.fulfill({
        path: path.join(root, route.request().url().slice(cdn.length)),
        headers: { 'Access-Control-Allow-Origin': '*' }
      }));
    }
  });
  page.setDefaultTimeout(30000);
  return page;
}

// 用两个不同音高检查原声和配乐是否同时存在，中间留一秒静音用于测试停顿剪除。
async function makeFixture() {
  function tone(frequency, gap) {
    const rate = 16000;
    const length = rate * 3;
    const samples = new Int16Array(length);
    for (let i = 0; i < length; i++) {
      if (gap && i > rate * 0.75 && i < rate * 1.85) continue;
      samples[i] = 16000 * Math.sin(i / rate * frequency * Math.PI * 2);
    }
    return new File(['RIFF', new Uint32Array([36 + samples.byteLength]), 'WAVEfmt ',
      new Uint32Array([16]), new Uint16Array([1, 1]), new Uint32Array([rate, rate * 2]),
      new Uint16Array([2, 16]), 'data', new Uint32Array([samples.byteLength]), samples],
    '音调.wav', { type: 'audio/wav' });
  }
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 90;
  const ctx = canvas.getContext('2d');
  const blob = await recordSoundtrack(canvas, 2.6, t => {
    ctx.fillStyle = t < 0.5 ? '#f00' : '#00f';
    ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = '#fff';
    ctx.fillRect(5 + Math.floor(45 * t), 8, 12, 12);
    for (let i = 60; i < 100; i += 8) ctx.fillRect(i, 30, 4, 30);
  }, tone(440, true));
  window.testClip = new File([blob], '录屏.' + blob.type.split('/')[1], { type: blob.type });
  window.testSong = tone(880, false);
}

async function inspect(target) {
  const files = target === 'join' ? [testClip, testClip] : [testClip];
  const { blob, filename } = await editVideo(files, target, {
    speed: 2, rect: [25, 25, 50, 50], music: testSong, device: 'laptop', title: '转换演示',
    cues: [{ start: 0, end: 1, text: 'ConvertKit 2026' }],
    end: ['blur', 'zoom', 'music', 'promo', 'captions'].includes(target) ? 1.15 : null
  });
  const video = document.createElement('video');
  const url = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error(target + ' 输出视频无法解码'));
      video.src = url;
    });
    if (video.duration === Infinity) {
      await new Promise(resolve => { video.onseeked = resolve; video.currentTime = 1e8; });
    }
    // 部分 MP4 刚触发 loadeddata 时首帧仍是透明占位画面。
    await new Promise(resolve => { video.onseeked = resolve; video.currentTime = 0.08; });
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(video, 0, 0);
    const pixel = x => Array.from(ctx.getImageData(x, 44, 1, 1).data);
    const stats = {
      filename, duration: video.duration, width: video.videoWidth, blue: pixel(20)[2],
      subtitle: ctx.getImageData(58, 76, 44, 10).data.some((value, i) => i % 4 === 1 && value > 85),
      contrast: Math.abs(pixel(65)[1] - pixel(69)[1])
    };
    if (target !== 'reverse') {
      const audio = new AudioContext();
      try {
        const decoded = await audio.decodeAudioData(await blob.arrayBuffer());
        const samples = decoded.getChannelData(0);
        stats.sound = samples.some(value => Math.abs(value) > 0.03);
        const strength = frequency => {
          let max = 0;
          const size = Math.floor(decoded.sampleRate / 20);
          for (let i = 0; i < samples.length - size; i += size) {
            let x = 0, y = 0;
            for (let j = 0; j < size; j++) {
              const angle = j * frequency * Math.PI * 2 / decoded.sampleRate;
              x += samples[i + j] * Math.cos(angle);
              y += samples[i + j] * Math.sin(angle);
            }
            max = Math.max(max, Math.hypot(x, y) / size);
          }
          return max;
        };
        if (target === 'music' || target === 'promo') {
          stats.original = strength(440);
          stats.music = strength(880);
        }
      } finally {
        await audio.close();
      }
    }
    return stats;
  } finally {
    URL.revokeObjectURL(url);
  }
}

test('本地录制并重读视频剪辑、拼接和带配乐的 3D 宣传片', { timeout: 150000 }, async t => {
  const page = await openEditor(t);
  await page.evaluate(makeFixture);
  await page.evaluate(() => appendFiles([testClip]));
  await page.selectOption('#target-format', 'promo');
  await page.waitForFunction(() => document.querySelector('#video-preview').readyState >= 2);
  await page.fill('#promo-title', '有声宣传片');
  await page.click('#edit-preview');
  await page.waitForSelector('#edit-canvas');
  assert.ok(await page.locator('#video-preview').evaluate(v => Number.isFinite(v.duration) && v.currentTime < 0.1));
  await page.selectOption('#promo-device', 'phone');
  assert.ok(await page.isHidden('#edit-canvas'));
  await page.selectOption('#target-format', 'subtitles');
  await page.evaluate(() => resultQueue.offer(new Blob(['1\n00:00:00,000 --> 00:00:01,000\n你好']), '录屏.srt'));
  await page.click('#continue-result');
  assert.equal(await page.inputValue('#target-format'), 'captions');
  assert.equal(await page.locator('#edit-srt').evaluate(input => input.files[0].name), '录屏.srt');
  await page.click('#edit-preview');
  await page.waitForSelector('#edit-canvas');
  await page.evaluate(() => appendFiles([testClip]));
  assert.equal(await page.inputValue('#target-format'), 'join');
  assert.equal(await page.locator('#batch-file-list [data-action="up"]').count(), 2);
  await page.click('#remove-file');
  const cues = await page.evaluate(() => readStudioCues(new File(['1\n00:00:00,000 --> 00:00:01,300\n字幕示例'], '字幕.srt')));
  assert.deepEqual(cues, [{ start: 0, end: 1.3, text: '字幕示例' }]);
  for (const target of ['speed', 'music', 'reverse', 'blur', 'zoom', 'trimquiet', 'join', 'promo', 'captions']) {
    await t.test(target, async () => {
      const result = await page.evaluate(inspect, target);
      assert.match(result.filename, /\.(mp4|webm)$/);
      assert.ok(result.duration > 0 && Number.isFinite(result.duration));
      assert.equal(result.width, target === 'promo' ? 1280 : 160);
      if (target === 'reverse') assert.ok(result.blue > 180);
      else assert.ok(result.sound, '输出应保留声音');
      if (target === 'speed') assert.ok(result.duration < 2.3);
      if (target === 'join') assert.ok(result.duration > 4);
      if (target === 'blur') assert.ok(result.contrast < 40);
      if (target === 'captions') assert.ok(result.subtitle, '字幕像素应位于画面下方');
      if (target === 'trimquiet') assert.ok(result.duration < 2.45);
      if (target === 'music' || target === 'promo') {
        assert.ok(result.original > 0.02, '应包含原声');
        assert.ok(result.music > 0.01, '应包含背景音乐');
      }
    });
  }
  await assert.rejects(page.evaluate(() =>
    editVideo([testClip], 'blur', { rect: [70, 0, 40, 80] })), /打码区域/);
  await assert.rejects(page.evaluate(() =>
    editVideo([testClip], 'music')), /选择背景音乐/);
  await assert.rejects(page.evaluate(() =>
    editVideo([testClip], 'join')), /2 至 8/);
  await assert.rejects(page.evaluate(() => {
    const controller = new AbortController();
    return editVideo([testClip], 'speed', { speed: 2, signal: controller.signal }, text => {
      if (text.includes('导出')) controller.abort();
    });
  }), /已取消/);
});
