const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { openConverter, readDownload } = require('./browser-test-utils.cjs');

test('从首页用示例表格预览，修改设置后可导出并播放排行榜视频', async t => {
  const page = await openConverter(t, { viewport: { width: 375, height: 812 } });
  page.setDefaultTimeout(45000);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), page.click('.format-cloud [data-target="ranking"]')
  ]);
  assert.equal(chooser.isMultiple(), false);
  await chooser.setFiles(path.resolve(__dirname, '../examples/ranking.xlsx'));
  assert.equal(await page.inputValue('#target-format'), 'ranking');
  await page.fill('#ranking-title', '门店月销售额');
  await page.fill('#ranking-unit', '万元');
  await page.selectOption('#ranking-duration', '6');
  await page.click('#studio-preview');
  await page.waitForSelector('#studio-canvas[data-target="ranking"]');
  assert.equal(await page.getAttribute('#studio-seek', 'max'), '6');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await page.selectOption('#ranking-limit', '3');
  assert.ok(await page.isHidden('#studio-canvas'));
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#convert-button')]);
  assert.match(file.suggestedFilename(), /-ranking\.(mp4|webm)$/);
  const result = await page.evaluate(async bytes => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(new Blob([bytes]));
    try {
      await new Promise((resolve, reject) => {
        video.onloadeddata = resolve;
        video.onerror = () => reject(new Error('无法解码排行榜'));
        video.src = url;
      });
      await resolveMediaDuration(video);
      return [video.videoWidth, video.videoHeight, Math.round(video.duration)];
    } finally {
      URL.revokeObjectURL(url);
    }
  }, new Uint8Array(await readDownload(file)));
  assert.deepEqual(result, [1280, 720, 6]);
});

async function openRanking(t) {
  const page = await openConverter(t);
  await page.evaluate(() => {
    window.rankingWorkbook = async rows => {
      const zip = createZip();
      zip.file('xl/workbook.xml', '<workbook xmlns:r="urn:rel"><sheets><sheet name="销售" r:id="id1"/></sheets></workbook>');
      zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="id1" Target="worksheets/sheet1.xml"/></Relationships>');
      const xml = rows.map((row, r) => '<row>' + row.map((cell, i) => {
        if (cell == null) return '';
        const ref = String.fromCharCode(65 + i) + (r + 1);
        return typeof cell === 'number' ? '<c r="' + ref + '"><v>' + cell + '</v></c>'
          : '<c r="' + ref + '" t="inlineStr"><is><t>' + (cell ?? '') + '</t></is></c>';
      }).join('') + '</row>').join('');
      zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>' + xml + '</sheetData></worksheet>');
      return new File([await zip.generateAsync({ type: 'blob' })], '分店业绩.xlsx');
    };
    // 在真实画布上同时检查可见文字、像素变化和拖回原时间点的确定性。
    window.readRanking = (scene, t) => {
      const ctx = imageSurface(1280, 720);
      const text = [];
      const print = ctx.fillText.bind(ctx);
      ctx.fillText = (...args) => { text.push(args[0]); print(...args); };
      scene.draw(ctx, t);
      const rgba = ctx.getImageData(0, 0, 1280, 720).data;
      let hash = 0, colored = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        hash = (Math.imul(hash, 31) + rgba[i]) >>> 0;
        // 单独统计店一的蓝色条形，排除店二的青绿色和底部进度条。
        if (i >= 166 * 1280 * 4 && i < 604 * 1280 * 4 &&
            rgba[i + 2] > 210 && rgba[i + 1] < 120 && rgba[i] < 70) colored++;
      }
      ctx.canvas.width = 0;
      return { text, hash, colored };
    };
  });
  return page;
}

test('宽表按实际交点换位，画面有条长变化且反向拖动可精确复现', async t => {
  const page = await openRanking(t);
  const result = await page.evaluate(async () => {
    const file = await rankingWorkbook([
      ['月份', '店,一', '店二', '店三'], ['三月', 90, 70, 5], ['六月', 10, 120, 8]
    ]);
    const scene = await createRankingScene(file, { title: '季度排名', unit: '万元', limit: 2, duration: 8 });
    try {
      return { duration: scene.duration, first: readRanking(scene, 0), early: readRanking(scene, 0.38),
        middle: readRanking(scene, 0.5), last: readRanking(scene, 1), rewind: readRanking(scene, 0.38) };
    } finally {
      scene.dispose();
    }
  });
  assert.equal(result.duration, 8);
  assert.deepEqual(result.first.text, ['三月', '01', '店,一', '90', '02', '店二', '70']);
  assert.equal(result.early.text[2], '店二');
  assert.deepEqual(result.middle.text.slice(1), ['01', '店二', '95', '02', '店,一', '50']);
  assert.deepEqual(result.last.text, ['六月', '01', '店二', '120', '02', '店,一', '10']);
  assert.ok(result.first.colored > result.last.colored + 5000);
  assert.deepEqual(result.early, result.rewind);
});

test('长表按首次出现的时间顺序，合计同一期同名对象，空值缺席且保留微小负值', async t => {
  const page = await openRanking(t);
  const result = await page.evaluate(async () => {
    const file = await rankingWorkbook([
      ['时间', '名称', '数值'], ['Q2', '华南', 90], ['Q2', '华东', '1,000'], ['Q2', '华南', 910],
      ['Q1', '华东', 9000000], ['Q1', '华北', -0.02], ['Q1', '华南', null]
    ]);
    const scene = await createRankingScene(file);
    try {
      return [readRanking(scene, 0).text, readRanking(scene, 1).text];
    } finally {
      scene.dispose();
    }
  });
  assert.deepEqual(result, [
    ['Q2', '01', '华南', '1,000', '02', '华东', '1,000'],
    ['Q1', '01', '华东', '9,000,000', '02', '华北', '-0.02']
  ]);
});

test('重复列名、空时间点、无效数字、格式错误和取消操作均有提示', async t => {
  const page = await openRanking(t);
  const run = (rows, options, cancel) => page.evaluate(async ({ rows, options, cancel }) =>
    createRankingScene(await rankingWorkbook(rows), options, cancel ? AbortSignal.abort() : undefined),
  { rows, options, cancel });
  const header = ['月份', '一店', '二店'];
  const data = [header, ['一月', 1, 2], ['二月', 3, 4]];
  await assert.rejects(run([['时间', '一店', '一店'], ...data.slice(1)]), /一店.*重复/);
  await assert.rejects(run([header, data[1], ['二月', '', '']]), /二月.*没有可用/);
  await assert.rejects(run([header, data[1], ['二月', '12,3', 3]]), /二月.*一店.*数字/);
  await assert.rejects(run([header, data[1]]), /两个时间点/);
  await assert.rejects(run(data, { duration: 200 }), /时长/);
  await assert.rejects(run(data, { limit: 0 }), /名次/);
  await assert.rejects(run(data, {}, true), /AbortError|aborted|取消/);
});
