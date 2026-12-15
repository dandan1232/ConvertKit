const assert = require('node:assert/strict');
const { test } = require('node:test');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

// 两声道故意使用相反相位，简单相加会误判为静音。
function stereoFixture() {
  const rate = 22050;
  const samples = rate * 2;
  const wav = Buffer.alloc(44 + samples * 4);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 0; i < samples; i++) {
    const seconds = i / rate;
    const hz = seconds < 0.4 ? 0 : seconds < 1 ? 220 : 4800;
    const value = Math.round(24000 * Math.sin(seconds * 2 * Math.PI * hz));
    wav.writeInt16LE(value, i * 4 + 44);
    wav.writeInt16LE(-value, i * 4 + 46);
  }
  return new Uint8Array(wav);
}

test('工具页从 WAV 预览、暂停，导出视频仍包含可解码的音轨', async t => {
  const page = await openConverter(t);
  page.setDefaultTimeout(30000);
  await page.setInputFiles('#file-input', {
    name: '音乐.wav', mimeType: 'audio/wav', buffer: Buffer.from(stereoFixture())
  });
  await page.selectOption('#target-format', 'spectrum');
  await page.fill('#song-title', '落日余晖');
  await page.click('#studio-preview');
  await page.waitForSelector('#studio-canvas');
  await page.click('#studio-play');
  await page.waitForFunction(() => document.getElementById('studio-seek').valueAsNumber > 0.15);
  await page.click('#studio-play');
  assert.equal(await page.textContent('#studio-play'), '播放');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.match(download.suggestedFilename(), /-spectrum\.(mp4|webm)$/);
  const { duration, audible } = await page.evaluate(async bytes => {
    const audio = await new OfflineAudioContext(2, 1, 22050).decodeAudioData(bytes.buffer);
    return { duration: audio.duration, audible: audio.getChannelData(0).some(x => Math.abs(x) > 0.03) };
  }, new Uint8Array(await readDownload(download)));
  assert.ok(audible);
  assert.ok(duration > 1.6 && duration < 2.5);
});

test('真实 WAV 的静音、低频和高频预览有对应变化，回拖可复现相同画面', async t => {
  const page = await openConverter(t);
  const result = await page.evaluate(async wav => {
    const audio = new File([wav], '潮汐.wav', { type: 'audio/wav' });
    const scene = await createAudioArt(audio);
    const ctx = imageSurface(1280, 720);
    function sample(t) {
      scene.draw(ctx, t);
      const pixels = ctx.getImageData(710, 325, 486, 160).data;
      const heights = Array(54).fill(0);
      for (let i = 0; i < heights.length; i++) {
        for (let y = 0; y < 160; y++) {
          const offset = (y * 486 + i * 9 + 3) * 4;
          if (pixels[offset] > 200 || pixels[offset + 1] > 180) heights[i]++;
        }
      }
      const peak = Math.max(...heights);
      return { peak, band: heights.indexOf(peak) };
    }
    try {
      return { duration: scene.duration, silent: sample(0.1), low: sample(0.35),
        high: sample(0.8), rewind: sample(0.35) };
    } finally {
      scene.dispose();
    }
  }, stereoFixture());
  assert.equal(result.duration, 2);
  assert.ok(result.silent.peak < 12);
  assert.ok(result.low.peak > 120 && result.low.band < 12);
  assert.ok(result.high.peak > 120 && result.high.band > 30);
  assert.deepEqual(result.rewind, result.low);
});

test('竖版封面等比居中并绘制标题，损坏音频和取消操作有明确反馈', async t => {
  const page = await openConverter(t);
  const result = await page.evaluate(async wav => {
    const cover = imageSurface(80, 160);
    cover.fillStyle = 'lime';
    cover.fillRect(0, 0, 80, 160);
    const image = await imageCanvasBlob(cover.canvas, 'image/png');
    const audio = new File([wav], 'sample.wav', { type: 'audio/wav' });
    const scene = await createAudioArt(audio, {
      title: '海岸边的日落', cover: new File([image], '封面.png', { type: image.type })
    });
    try {
      const ctx = imageSurface(1280, 720);
      scene.draw(ctx, 0.45);
      const green = x => ctx.getImageData(x, 360, 1, 1).data[1];
      const text = ctx.getImageData(710, 180, 486, 100).data;
      return [green(284), green(130), text.some((value, i) => i % 4 === 0 && value > 230)];
    } finally {
      scene.dispose();
    }
  }, stereoFixture());
  assert.equal(result[0], 255);
  assert.ok(result[1] < 80);
  assert.equal(result[2], true);
  await assert.rejects(page.evaluate(() => createAudioArt(new File(['bad'], '损坏.mp3'))), /无法解码/);
  await assert.rejects(page.evaluate(() =>
    createAudioArt(new File([], '取消.wav'), {}, AbortSignal.abort())), /已取消/);
});
