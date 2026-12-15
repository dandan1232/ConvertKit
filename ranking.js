function parseRankingTable(rows) {
  const header = rows.shift();
  if (!header || header.length < 3 || rows.length < 2) {
    throw new Error('首表需要标题行、至少两个时间点和两个对象，请参考示例表格');
  }
  const nameColumn = /^(名称|名字|姓名|对象|城市|地区|区域|品牌|类别|项目|团队|部门|产品|商品|选手|渠道|公司|name|entity|category|item|region|product)$/i.test(header[1]);
  const valueColumn = /^(数值|值|数据|金额|销售额|销量|数量|分数|得分|业绩|value|amount|count|score|sales)$/i.test(header[2]);
  const long = header.length === 3 && (nameColumn && valueColumn
    || (nameColumn || valueColumn) && rows.some(row => Number.isNaN(Number(row[1].replace(/[,，]/g, '')))));
  const names = new Set();
  const periods = new Map();
  if (!long) {
    for (const name of header.slice(1)) {
      if (!name) throw new Error('请在首行填写每个对象的名称');
      if (names.has(name)) throw new Error('首行名称“' + name + '”重复，请改成不同的名称');
      names.add(name);
    }
  }
  let decimals = 0;
  for (const [index, row] of rows.entries()) {
    const time = row[0];
    if (!time) throw new Error('第 ' + (index + 2) + ' 行缺少时间');
    if (!long && periods.has(time)) throw new Error('时间“' + time + '”重复，宽表每个时间只能占一行');
    if (!periods.has(time)) periods.set(time, new Map());
    const values = periods.get(time);
    for (let i = long ? 2 : 1; i < row.length; i++) {
      const name = long ? row[1] : header[i];
      if (!name) throw new Error('第 ' + (index + 2) + ' 行缺少名称');
      const raw = row[i].replaceAll('，', ',');
      if (!raw) continue;
      if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)) {
        throw new Error('“' + time + '”的“' + name + '”不是有效数字，请检查表格');
      }
      const number = Number(raw.replaceAll(',', ''));
      const sum = (values.get(name) || 0) + number;
      if (!Number.isFinite(sum) || Math.abs(sum) > Number.MAX_SAFE_INTEGER) {
        throw new Error('“' + time + '”的“' + name + '”数值过大，请先换算单位');
      }
      const [mantissa, exponent] = String(number).split('e');
      decimals = Math.max(decimals, (mantissa.split('.')[1]?.length || 0) - Number(exponent || 0));
      names.add(name);
      values.set(name, sum);
    }
    if (names.size > 200 || periods.size > 240) throw new Error('请将首表缩减到 200 个对象、240 个时间点以内');
  }
  for (const [time, values] of periods) {
    if (!values.size) throw new Error('时间“' + time + '”没有可用的数值');
  }
  const series = Array.from(periods.values());
  const labels = Array.from(names).filter(name => series.some(values => values.has(name)));
  if (periods.size < 2 || labels.length < 2) throw new Error('排行榜至少需要两个时间点和两个有数值的对象');
  return {
    labels, decimals: Math.min(6, decimals),
    nameLabel: long ? header[1] : '名称', valueLabel: long ? header[2] : '数值',
    times: Array.from(periods.keys()),
    frames: series.map(values => labels.map(name => values.get(name)))
  };
}

const rankingPalette = ['#235de1', '#128c84', '#e7803f', '#6758c9', '#c25277', '#2184b7',
  '#819633', '#c5942b', '#496887', '#b45042', '#329cbb', '#766299'];

function rankingEase(x) {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

// 名次取决于当下数值。仅在两条曲线的实际交点附近平滑换位，拖回任意一帧都能重现。
function rankingFrame(data, t, limit) {
  const pos = Math.max(0, Math.min(1, (t - 0.05) / 0.9)) * (data.times.length - 1);
  const index = Math.min(Math.floor(pos), data.times.length - 2);
  const mix = rankingEase((pos - index - 0.12) / 0.76);
  const a = data.frames[index], b = data.frames[index + 1];
  const entries = [];
  for (let id = 0; id < a.length; id++) {
    if (a[id] == null && b[id] == null) continue;
    const start = a[id] ?? 0, end = b[id] ?? 0;
    const alpha = a[id] == null ? mix : b[id] == null ? 1 - mix : 1;
    if (!alpha) continue;
    entries.push({ id, start, end, alpha, value: start * (1 - mix) + end * mix });
  }
  entries.sort((x, y) => y.value - x.value || x.id - y.id);
  for (const [rank, item] of entries.entries()) {
    item.rank = rank;
    item.position = 0;
    for (const other of entries) {
      if (item === other) continue;
      const first = other.start - item.start;
      const last = other.end - item.end;
      const ahead = first > 0 || (first === 0 && other.id < item.id);
      const finishesAhead = last > 0 || (last === 0 && other.id < item.id);
      if (ahead === finishesAhead) {
        item.position += Number(ahead);
      } else {
        const crossing = first / (first - last);
        const low = Math.max(0, crossing - 0.16), high = Math.min(1, crossing + 0.16);
        const weight = rankingEase((mix - low) / (high - low));
        item.position += ahead ? 1 - weight : weight;
      }
      if (rank >= limit && item.position > limit) break;
    }
  }
  return { entries, index, mix };
}

function rankingLayout(data, title, unit, limit) {
  const ctx = imageSurface(1280, 720);
  const family = '"Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif';
  const font = (weight, size) => weight + ' ' + size + 'px ' + family;
  const digits = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: data.decimals });
  const number = n => n && Math.abs(n) < 1e-6 ? n.toExponential(2) : digits.format(n);
  const fit = (text, width) => {
    if (ctx.measureText(text).width <= width) return text;
    const chars = Array.from(text).slice(0, 80);
    while (chars.length && ctx.measureText(chars.join('') + '…').width > width) chars.pop();
    return chars.join('') + '…';
  };
  const count = Math.min(limit, data.labels.length);
  const row = Math.min(126, 438 / count);
  const top = 166 + (438 - row * count) / 2;
  const nameFont = font(600, count > 8 ? 23 : 27);
  ctx.font = nameFont;
  const names = data.labels.map(label => fit(label, 197));
  const x0 = Math.max(270, 144 + Math.max(...names.map(name => ctx.measureText(name).width)));
  const x1 = 1028, right = 1220;
  const values = data.frames.flat().filter(Number.isFinite);
  const min = Math.min(0, ...values), max = Math.max(0, ...values);
  const raw = Math.max(1e-12, (max - min || 1) / 5);
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * base >= raw) || 10) * base;
  const first = Math.floor(min / step), last = Math.ceil((max || (min ? 0 : 1)) / step);
  const x = value => x0 + (value / step - first) / (last - first) * (x1 - x0);
  const zero = x(0);
  const axis = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 4, notation: 'compact' });
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = '#245de0';
  ctx.fillRect(58, 39, 7, 46);
  ctx.font = font(700, 42);
  ctx.fillStyle = '#152947';
  ctx.fillText(fit(title, 715), 84, 62);
  ctx.fillStyle = '#cdd8e5';
  ctx.fillRect(58, 109, 1162, 1);
  ctx.font = font(500, 19);
  ctx.fillStyle = '#4a627d';
  ctx.fillText('排名', 58, 140);
  ctx.fillText(fit(data.nameLabel, 130), 118, 140);
  ctx.textAlign = 'right';
  ctx.fillText(fit(data.valueLabel + (unit ? '（' + unit + '）' : ''), 162), right, 140);
  ctx.font = font(500, 17);
  ctx.textAlign = 'center';
  for (let i = first; i <= last; i++) {
    const px = Math.round(x(i * step));
    ctx.fillStyle = i === 0 ? '#a9bad0' : '#dee6ee';
    ctx.fillRect(px, 167, 1, 435);
    ctx.fillStyle = '#526982';
    ctx.fillText(axis.format(i * step), px, 140, 96);
  }
  ctx.fillStyle = '#d5dfed';
  ctx.fillRect(58, 639, 1162, 4);
  const end = data.times.length - 1;
  const intervals = Math.min(5, end);
  for (let i = 0; i <= intervals; i++) {
    const k = Math.round(i * end / intervals);
    const px = 58 + k / end * 1162;
    ctx.fillStyle = '#61748e';
    ctx.textAlign = !i ? 'left' : i === intervals ? 'right' : 'center';
    ctx.fillText(fit(data.times[k], Math.min(136, 660 * Math.floor(end / intervals) / end)), px, 673);
  }
  return { background: ctx.canvas, font, nameFont, names, number, x, zero, top, row, count, right };
}

async function createRankingScene(file, options = {}, signal = new AbortController().signal, progress = () => {}) {
  const limit = Number(options.limit ?? 6);
  const duration = Number(options.duration ?? 15);
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new Error('显示名次请选择 1 到 10');
  if (!(duration >= 3 && duration <= 120)) throw new Error('排行榜视频时长应在 3 到 120 秒之间');
  const title = options.title?.trim() || file.name.replace(/\.xlsx$/i, '') || '动态排行榜';
  const unit = options.unit?.trim() || '';
  signal.throwIfAborted();
  const { rows, width } = await readFirstSheet(file, progress);
  signal.throwIfAborted();
  if (width > 201) throw new Error('排行榜最多支持 200 个对象，请减少列数');
  progress('正在整理各期排名...');
  const data = parseRankingTable(rows.map(row =>
    Array.from({ length: width }, (_, i) => String(row[i] ?? '').trim())));
  signal.throwIfAborted();
  const layout = rankingLayout(data, title, unit, limit);
  const { background, font, nameFont, names, number, x, zero, top, row, count, right } = layout;
  function draw(ctx, t) {
    const { entries, index, mix } = rankingFrame(data, t, count);
    const current = data.times[index + (mix >= 0.5 ? 1 : 0)];
    const progress = (index + mix) / (data.times.length - 1);
    ctx.save();
    ctx.drawImage(background, 0, 0);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#1d55c6';
    ctx.font = font(700, 39);
    ctx.fillText(current, right, 62, 395);
    ctx.fillRect(58, 639, progress * 1162, 4);
    ctx.beginPath();
    ctx.arc(58 + progress * 1162, 641, 7, 0, Math.PI * 2);
    ctx.fill();
    const height = Math.min(50, row * 0.58);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 166, 1280, 438);
    ctx.clip();
    for (let i = entries.length - 1; i >= 0; i--) {
      const item = entries[i];
      if (item.position >= count) continue;
      const y = top + (item.position + 0.5) * row;
      const end = x(item.value);
      const width = Math.abs(end - zero);
      if (!width) continue;
      ctx.globalAlpha = item.alpha * Math.min(1, count - item.position);
      ctx.fillStyle = rankingPalette[item.id % rankingPalette.length];
      ctx.beginPath();
      ctx.roundRect(Math.min(zero, end), y - height / 2, Math.max(1, width), height, Math.min(6, width / 2));
      ctx.fill();
    }
    ctx.restore();
    // 条形交叉时保留独立的名次槽位，名称和数字不会互相遮挡。
    for (const item of entries.slice(0, count)) {
      const y = top + (item.rank + 0.5) * row;
      const offset = Math.min(0.13, Math.max(-0.13, item.position - item.rank)) * row;
      ctx.globalAlpha = item.alpha;
      ctx.fillStyle = item.rank ? '#62758f' : '#1d55c6';
      ctx.textAlign = 'left';
      ctx.font = font(700, count > 8 ? 21 : 24);
      ctx.fillText(String(item.rank + 1).padStart(2, '0'), 61, y);
      ctx.fillStyle = rankingPalette[item.id % rankingPalette.length];
      ctx.fillRect(104, y + offset - 9, 5, 18);
      ctx.fillStyle = '#162b46';
      ctx.font = nameFont;
      ctx.fillText(names[item.id], 118, y + offset);
      ctx.textAlign = 'right';
      ctx.font = font(700, count > 8 ? 25 : 29);
      ctx.fillText(number(item.value), right, y + offset, 163);
    }
    ctx.restore();
  }
  return { duration, draw, dispose() { background.width = 0; } };
}
