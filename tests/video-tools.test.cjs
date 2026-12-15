const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

async function openVideoTools(t) {
  const page = await openConverter(t);
  page.setDefaultTimeout(30000);
  return page;
}

// 在本机生成红、蓝两段画面和一条正弦波音轨，测试不依赖外部素材或 FFmpeg。
async function recordFixture() {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 90;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(24);
  const audio = new AudioContext();
  const destination = audio.createMediaStreamDestination();
  const tone = audio.createOscillator();
  tone.connect(destination);
  tone.start();
  stream.addTrack(destination.stream.getAudioTracks()[0]);
  try {
    // 首次打开音频设备时浏览器可能延迟启动。等真正产生样本再计时。
    await audio.resume();
    for (let i = 0; audio.currentTime < 0.2 && i < 200; i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8,opus' });
    const parts = [];
    let started = false;
    recorder.onstart = () => { started = true; };
    const done = new Promise((resolve, reject) => {
      recorder.ondataavailable = event => parts.push(event.data);
      recorder.onstop = resolve;
      recorder.onerror = event => reject(event.error);
    });
    recorder.start();
    for (let i = 0; i < 50 || (!started && i < 180); i++) {
      ctx.fillStyle = i < 25 ? 'red' : 'blue';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    recorder.stop();
    await done;
    window.videoFixture = new File(parts, '录屏.webm', { type: 'video/webm' });
  } finally {
    stream.getTracks().forEach(track => track.stop());
    await audio.close();
  }
}

test('从真实视频导出截图、九宫格、动图、PDF 和音视频', { timeout: 120000 }, async t => {
  const page = await openVideoTools(t);
  await page.evaluate(recordFixture);
  await page.evaluate(() => appendFiles([videoFixture]));
  await page.selectOption('#target-format', 'pdf');
  assert.equal(await page.locator('#page-range').isHidden(), true);
  await page.click('#mark-page');
  assert.equal(await page.inputValue('#clip-times'), '0');
  await page.selectOption('#target-format', 'frame');
  await page.fill('#clip-start', '0.3');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.equal((await readDownload(download)).toString('ascii', 1, 4), 'PNG');
  await page.click('#remove-file');
  assert.equal(await page.locator('#video-preview').getAttribute('src'), null);
  const images = await page.evaluate(async () => {
    const outputs = {};
    for (const target of ['frame', 'grid', 'gif']) {
      const { blob, filename } = await convertVideo(videoFixture, target, { start: target === 'frame' ? 0 : 0.3, end: 1.3 });
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const red = ctx.getImageData(40, 30, 1, 1).data[0];
      outputs[target] = { filename, type: blob.type, width: bitmap.width, height: bitmap.height, red };
      bitmap.close();
    }
    for (const times of ['', '0.2，1.2, 0.5']) {
      const { blob } = await convertVideo(videoFixture, 'pdf', { times });
      const pdf = await PDFLib.PDFDocument.load(await blob.arrayBuffer());
      outputs[times ? 'custom' : 'default'] = pdf.getPageCount();
    }
    return outputs;
  });
  assert.equal(images.frame.type, 'image/png');
  assert.equal(images.grid.filename, '录屏-grid.jpg');
  assert.equal(images.grid.type, 'image/jpeg');
  assert.equal(images.grid.width, images.frame.width * 3);
  assert.equal(images.grid.height, images.frame.height * 3);
  assert.equal(images.gif.type, 'image/gif');
  for (const image of [images.frame, images.grid, images.gif]) assert.ok(image.red > 220);
  assert.equal(images.default, 9);
  assert.equal(images.custom, 3);

  for (const target of ['audio', 'clip', 'silent', 'compress']) {
    const output = await page.evaluate(async target => {
      const { blob } = await convertVideo(videoFixture, target, { start: 0.2, end: 1.4 });
      const result = { type: blob.type };
      if (target !== 'audio') {
        const video = document.createElement('video');
        const url = URL.createObjectURL(blob);
        video.muted = true;
        await new Promise((resolve, reject) => {
          video.onloadeddata = resolve;
          video.onerror = () => reject(new Error(video.error.message));
          video.src = url;
        });
        result.width = video.videoWidth;
        result.duration = video.duration;
        const stream = video.captureStream();
        result.tracks = stream.getAudioTracks().length;
        stream.getTracks().forEach(track => track.stop());
        URL.revokeObjectURL(url);
      }
      if (target !== 'silent') {
        const ctx = new AudioContext();
        const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
        result.hasSound = audio.getChannelData(0).some(sample => Math.abs(sample) > 0.1);
        result.audioDuration = audio.duration;
        await ctx.close();
      }
      return result;
    }, target);
    if (target === 'audio') {
      assert.equal(output.type, 'audio/wav');
      assert.ok(Math.abs(output.audioDuration - 1.2) < 0.01);
    } else {
      assert.match(output.type, /^video\/(webm|mp4)$/);
      assert.equal(output.width, 160);
      assert.ok(Math.abs(output.duration - 1.2) < 0.6, target + ' 时长为 ' + output.duration);
      assert.equal(output.tracks, target === 'silent' ? 0 : 1);
    }
    if (target !== 'silent') assert.ok(output.hasSound, target + ' 应保留声音');
  }

  await assert.rejects(page.evaluate(() => convertVideo(videoFixture, 'frame', { start: 9999 })), /起止时间/);
  await assert.rejects(page.evaluate(() => convertVideo(videoFixture, 'pdf', { times: '1,,2' })), /截图秒数/);
  await assert.rejects(page.evaluate(() => convertVideo(videoFixture, 'clip', { start: 2, end: 1 })), /起止时间/);
  await assert.rejects(page.evaluate(() => {
    const controller = new AbortController();
    return convertVideo(videoFixture, 'clip', { signal: controller.signal }, message => {
      if (message.includes('录制')) controller.abort();
    });
  }), /取消视频转换/);
});

test('损坏的视频和取消的任务给出明确提示', async t => {
  const page = await openVideoTools(t);
  await assert.rejects(page.evaluate(() =>
    convertVideo(new File(['bad'], '坏视频.mp4'), 'frame')), /无法读取视频/);
  await assert.rejects(page.evaluate(() => {
    const controller = new AbortController();
    controller.abort();
    return convertVideo(new File([], '测试.mp4'), 'grid', { signal: controller.signal });
  }), /已取消视频转换/);
});
