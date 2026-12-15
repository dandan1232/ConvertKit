// 合成时只保留已经缩小的书页。每张素材按原始比例放入画面，留白补齐。
async function createPhotoScene(files, target, range, signal) {
  const coverOnly = target === 'cover';
  const album = target === 'album';
  const pages = [];
  const limit = album ? 24 : 13;
  async function collect(count, load) {
    if (count > limit) throw new Error('一次最多使用 ' + limit + ' 张图片或页面，请减少数量');
    if (!coverOnly && count < 2) throw new Error('请至少选择两张图片或两页 PDF');
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      showProgress('正在准备第 ' + (i + 1) + ' / ' + count + ' 页');
      const source = await load(i);
      const width = album ? 1280 : 800;
      const height = album ? 720 : 1080;
      const ctx = imageSurface(width, height);
      ctx.fillStyle = album ? '#182337' : '#faf7ef';
      ctx.fillRect(0, 0, width, height);
      const scale = Math.min(width / source.width, height / source.height);
      const w = source.width * scale;
      const h = source.height * scale;
      ctx.drawImage(source, (width - w) / 2, (height - h) / 2, w, h);
      source.width = 0;
      pages.push(ctx.canvas);
    }
  }
  if (getFileExtension(files[0].name) === 'pdf') {
    await withPdfDocument(files[0], async (pdf) => {
      const indices = parsePdfPageRange(
        range.trim() || (coverOnly ? '1' : '1-' + pdf.numPages),
        pdf.numPages
      );
      if (coverOnly && indices.length !== 1) throw new Error('封面请选择一个页码');
      await collect(indices.length, (i) => renderPdfPage(pdf, indices[i] + 1, 1600));
    });
  } else {
    await collect(files.length, (i) => loadMediaImage(files[i]));
  }
  signal.throwIfAborted();
  if (album) return createAlbum(pages);
  const cover = pages[0];
  const spreads = [];
  for (let i = 1; i < pages.length; i += 2) {
    const pair = imageSurface(1600, 1080);
    pair.fillStyle = '#faf7ef';
    pair.fillRect(0, 0, 1600, 1080);
    pair.drawImage(pages[i], pages[i + 1] ? 0 : 800, 0);
    if (pages[i + 1]) pair.drawImage(pages[i + 1], 800, 0);
    pages[i].width = 0;
    if (pages[i + 1]) pages[i + 1].width = 0;
    spreads.push(pair.canvas);
  }
  return createBook(cover, spreads);
}

function createAlbum(pages) {
  return {
    duration: pages.length * 2,
    draw(ctx, progress) {
      const pos = progress * pages.length;
      const i = Math.min(pages.length - 1, Math.floor(pos));
      ctx.drawImage(pages[i], 0, 0);
      if (pages[i + 1] && pos - i > 0.75) {
        ctx.save();
        ctx.globalAlpha = (pos - i - 0.75) * 4;
        ctx.drawImage(pages[i + 1], 0, 0);
        ctx.restore();
      }
    }
  };
}

function createBook(cover, spreads) {
  const navy = '#0c3144';
  const duration = spreads.length ? 3 + spreads.length * 2.5 : 0;
  const { sin, cos, PI, abs, min, max, pow } = Math;
  const mix = (a, b, t) => a + (b - a) * t;
  const clamp = (t) => max(0, min(1, t));
  function smooth(value) {
    const t = clamp(value);
    return t * t * (3 - 2 * t);
  }
  const rect = (g, color, x, y, w, h) => {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  };
  const grad = (g, x, y, X, Y, ...cols) => {
    const v = g.createLinearGradient(x, y, X, Y);
    cols.forEach((c, i) => v.addColorStop(i / (cols.length - 1), c));
    return v;
  };
  function poly(g, col, ...xy) {
    g.beginPath();
    g.moveTo(xy[0], xy[1]);
    for (let j = 2; j < xy.length; j += 2) g.lineTo(xy[j], xy[j + 1]);
    g.closePath();
    g.fillStyle = col;
    g.fill();
  }
  let seed = 113;
  function rnd() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function grain(g, amount) {
    const f = g.getImageData(0, 0, g.canvas.width, g.canvas.height),
      a = f.data;
    for (let i = 0; i < a.length; i += 4) {
      let noise = (rnd() + rnd() - 1) * amount;
      a[i] += noise;
      a[i + 1] += noise;
      a[i + 2] += noise;
    }
    g.putImageData(f, 0, 0);
  }
  function studio() {
    const g = imageSurface(1280, 720);
    rect(g, grad(g, 0, 0, 1190, 860, '#dde3d8', '#e8e9db', '#a1b6b9'), 0, 0, 1280, 720);
    g.save();
    g.filter = 'blur(23px)';
    poly(g, '#fff6dc78', -150, -25, 887, -42, 555, 846, -139, 796);
    poly(g, '#526e804a', 660, -68, 755, -24, 292, 838, 222, 796);
    poly(g, '#526e8044', -165, 456, -173, 390, 1415, -31, 1392, 46);
    for (let i = 0; i < 80; i++) {
      const x = rnd() * 540 - 146,
        y = rnd() * 390 - 127 - x * 0.4;
      g.beginPath();
      g.ellipse(x, y, 36 + rnd() * 88, 13 + rnd() * 23, rnd() * 3, 0, PI * 2);
      g.fillStyle = '#26445b31';
      g.fill();
    }
    g.restore();
    grain(g, 8);
    return g.canvas;
  }
  const desk = duration ? studio() : null;
  const W = 400,
    H = 540;
  function draw(ctx, progress) {
    const t = progress * duration;
    const scale = ctx.canvas.height / 720;
    ctx.setTransform(scale, 0, 0, scale, ctx.canvas.width / 2 - 640 * scale, 0);
    if (desk) ctx.drawImage(desk, 0, 0);
    else ctx.clearRect(0, 0, 1280, 720);
    const ease = (a, b) => smooth((t - a) / (b - a));
    const open = duration ? ease(1.03, 2.67) - ease(duration - 1.68, duration - 0.1) : 0;
    const camera = duration ? ease(0.47, 2.52) - ease(duration - 1.96, duration - 0.09) : 0;
    const index = max(0, Math.floor((t - 3.62) / 2.5));
    const left = spreads[index];
    const nextSpread = spreads[index + 1];
    const turn = nextSpread ? ease(3.62 + 2.5 * index, 5.19 + 2.5 * index) : 0;
    const phase = 2 * PI * progress;
    const yaw = mix(-0.54 + 0.45 * sin(phase), 0.16 * cos(phase - 0.6), camera);
    const raised = sin(open * PI),
      curled = sin(turn * PI);
    const tilt =
      mix(0.48 + 0.085 * cos(phase), 0.333 + 0.068 * sin(phase), camera) - 0.155 * raised - 0.1 * curled;
    const rot = mix(0.114, -0.038 + 0.056 * cos(phase + 1), camera);
    const zoom =
      mix(1.08 + 0.035 * sin(phase), 0.981 - 0.021 * cos(phase), camera) - 0.117 * raised - 0.073 * curled;
    const centerY = 352 + 45 * raised + 23 * curled;
    const cy = cos(yaw),
      sy = sin(yaw),
      st = sin(tilt),
      ct = cos(tilt);
    const mid = 200 * (1 - smooth((open - 0.17) / 0.75));
    const cr = cos(rot) * zoom,
      sr = sin(rot) * zoom;
    const v = [-sr * ct, cr * ct];
    function point(x, y, z) {
      const a = cy * (x - mid) + sy * (z + 15);
      const b = ct * y + st * (sy * (x - mid) - cy * (z + 15));
      return [640 + cr * a - sr * b, centerY + sr * a + cr * b];
    }
    function face(col, a, b, c, d) {
      poly(ctx, col, ...point(...a), ...point(...b), ...point(...c), ...point(...d));
    }
    function column(a, b, col) {
      face(col, [a[0], -H / 2, a[1]], [b[0], -H / 2, b[1]], [b[0], H / 2, b[1]], [a[0], H / 2, a[1]]);
    }
    function texture(image, sx, sw, start, end, shade = 0) {
      let [x, y] = point(start[0], -H / 2, start[1]);
      let [X, Y] = point(end[0], -H / 2, end[1]);
      let ax = (X - x) / sw,
        ay = (Y - y) / sw;
      const length = abs(ax * v[1] - ay * v[0]);
      if (length * sw < 0.025) return;
      const extra = sw < 800 ? min(0.86 / length, sw * 0.65) : 0;
      ctx.save();
      ctx.transform(ax, ay, v[0] / 2, v[1] / 2, x, y);
      ctx.drawImage(image, sx, 0, sw, 1080, 0, 0, sw + extra, 1080);
      if (shade)
        rect(
          ctx,
          shade > 0 ? 'rgba(9,18,36,' + shade + ')' : 'rgba(255,242,208,' + -shade + ')',
          0,
          0,
          sw + extra,
          1080
        );
      ctx.restore();
    }
    const theta = open * PI,
      co = cos(theta),
      si = sin(theta);
    const hinge = (x, z) => [x * co - z * si, x * si + z * co];
    const front = cy * co + sy * si > 0;
    // 来自左上角的光照。封面移动时投影跟着移动。
    function shadow(a, b, blur, opacity, dx = 0, dy = 0) {
      ctx.save();
      ctx.shadowColor = 'rgba(12,30,38,' + opacity + ')';
      ctx.shadowBlur = blur * scale;
      ctx.shadowOffsetX = (dx + 2000) * scale;
      ctx.shadowOffsetY = dy * scale;
      ctx.translate(-2000, 0);
      column(a, b, '#172429');
      ctx.restore();
    }
    shadow([-1, -41], [W + 3, -41], 49, 0.42, 21, 34);
    shadow([0, -40], [W, -40], 14, 0.51, 5, 9);
    shadow([0, -40], [W * co + si * 107, -40 - 100 * si], 24 + si * 70, 0.39 * (1 - si * 0.6), 9, 15);
    if (co < 0) shadow([0, -33], [W * co, -33], 33, 0.35 * -co, 9, 15);
    function band(x0, z0, x1, z1, colors) {
      face(colors, [x0, 270, z0], [x1, 270, z0], [x1, 270, z1], [x0, 270, z1]);
    }
    // 封底和书页边缘。
    column([-1, -38], [402, -38], navy);
    band(-1, -42, 402, -37, '#102b37');
    column([402, -42], [402, -37], '#0e2635');
    band(0, -38, 396, 1, '#d8ceaf');
    for (let k = -37; k < 1; k += 1.32) {
      band(0, k, 396, k + 0.7, 'rgba(68,49,28,' + (0.13 + 0.075 * cos(k * 5)) + ')');
    }
    if (sy < 0) {
      column([396, -38], [396, 0], '#f5ecd4');
      for (let k = -36; k < 0; k += 1.3) column([396, k], [396, k + 0.6], '#49372538');
    } else column([0, -39], [0, 3], navy);
    const right = turn === 0 ? left : nextSpread;
    if (right) texture(right, 800, 800, [0, 0], [396, 0]);
    function gutter(side, z, weight, width) {
      const a = point(0, 0, z),
        b = point(side * width, 0, z);
      const color = grad(
        ctx,
        ...a,
        ...b,
        'rgba(20,14,12,' + weight + ')',
        'rgba(49,31,25,' + weight * 0.24 + ')',
        'rgba(40,23,14,0)'
      );
      column([0, z], [side * width, z], color);
    }
    gutter(1, 0, 0.38, 46);
    if (si > 0.01 && co > -0.25) {
      const width = min(395, 400 * max(0, co + 0.39 * si));
      if (width > 0) gutter(1, 0, 0.61 * min(1, si * 6), width);
    }
    const sa = hinge(0, 7),
      sb = hinge(W, 7),
      ia = hinge(0, -6),
      ib = hinge(W, -6);
    column(sa, ia, '#132935');
    column(sb, ib, '#e3d5b4');
    face('#192a33', [sa[0], 270, sa[1]], [sb[0], 270, sb[1]], [ib[0], 270, ib[1]], [ia[0], 270, ia[1]]);
    for (let i = -5; i < 4; i += 1.7) {
      const a = hinge(0, i),
        b = hinge(W, i),
        c = hinge(W, i + 1.1),
        d = hinge(0, i + 1.1);
      face('#efdbb8', [a[0], 270, a[1]], [b[0], 270, b[1]], [c[0], 270, c[1]], [d[0], 270, d[1]]);
    }
    if (front) {
      texture(cover, 0, 800, sa, sb, 0.32 * si);
      const edge = hinge(40, 7);
      const spine = grad(
        ctx,
        ...point(sa[0], 0, sa[1]),
        ...point(edge[0], 0, edge[1]),
        '#09182b88',
        '#ffffff23',
        '#00000041',
        '#fff6d530',
        '#ffffff00'
      );
      column(sa, edge, spine);
      const gloss = grad(
        ctx,
        ...point(sa[0], -220, sa[1]),
        ...point(sb[0], 228, sb[1]),
        '#ffffff17',
        '#ffffff00',
        '#0913321a'
      );
      column(sa, sb, gloss);
    } else {
      texture(left, 0, 800, ib, ia, 0.16 * si);
      if (open === 1) gutter(-1, 6, 0.42, 56);
    }
    // 纸张沿宽度弯曲，各段弧长保持不变。
    if (turn > 0) {
      const n = 80,
        lift = sin(turn * PI),
        a0 = PI * turn;
      let last = [0, 1 + 6 * turn];
      if (turn < 0.5) gutter(1, 0, 0.48 * lift, 392 * pow(1 - turn * 2, 0.5));
      if (turn > 0.5 && turn < 1) gutter(-1, 6, 0.49 * lift, 392 * pow(turn * 2 - 1, 0.5));
      if (turn === 1) {
        texture(nextSpread, 0, 800, [-400, 7], [0, 7]);
        gutter(-1, 7, 0.42, 56);
      } else {
        for (let i = 0; i < n; i++) {
          const u = (i + 0.5) / n;
          const angle = a0 + lift * (0.69 - 1.38 * u + 0.22 * sin(2 * PI * u));
          const dl = mix(396, 400, turn) / n;
          const next = [last[0] + dl * cos(angle), last[1] + dl * sin(angle)];
          const outside = cy * cos(angle) + sy * sin(angle) > 0;
          const light = (outside ? 1 : -1) * (0.89 * cos(angle) + 0.39 * sin(angle));
          let shade = 0.31 * (0.89 - light) + 0.32 * pow(1 - u, 19) - 0.12 * lift * pow(max(0, light), 12);
          if (outside) texture(left, 800 + i * 10, 10, last, next, shade);
          else texture(nextSpread, 790 - i * 10, 10, next, last, shade);
          last = next;
        }
      }
    }
  }

  return { duration, draw };
}
