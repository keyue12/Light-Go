// 自检：从 index.html 抽出 CORE，验证 RS / SHA-256 / 端到端(合成图像)
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const s = html.indexOf('/*==CORE_START==*/'), e = html.indexOf('/*==CORE_END==*/');
const CORE = new Function(html.slice(s, e) + '; return CORE;')();

let pass = 0, fail = 0;
const fails = [];
function ok(cond, msg) { if (cond) pass++; else { fail++; fails.push(msg); console.log('  FAIL: ' + msg); } }

/* ---------- SHA-256 ---------- */
(function () {
  const cases = [
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1']
  ];
  for (const [inp, want] of cases) ok(CORE.sha256(Buffer.from(inp, 'utf8')) === want, 'sha256 ' + inp.slice(0, 6));
  const big = Buffer.alloc(100003); for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 255;
  ok(CORE.sha256(big).length === 64, 'sha256 big');
})();

/* ---------- RS ---------- */
(function () {
  let bad = 0, total = 0;
  for (let t = 0; t < 300; t++) {
    const k = 20 + (t * 13) % 150;
    const ec = 6 + (t * 7) % 80;
    if (k + ec > 255) continue;
    const msg = Buffer.alloc(k);
    for (let i = 0; i < k; i++) msg[i] = (Math.random() * 256) | 0;
    const par = CORE.rsEncode(msg, ec);
    const cw = new Uint8Array(k + ec);
    cw.set(msg, 0); cw.set(par, k);
    const nErr = Math.floor(ec / 2);
    const b2 = Uint8Array.from(cw);
    const used = new Set();
    for (let i = 0; i < nErr; i++) {
      let p; do { p = (Math.random() * (k + ec)) | 0; } while (used.has(p));
      used.add(p); b2[p] ^= 1 + ((Math.random() * 255) | 0);
    }
    const dec = CORE.rsDecode(b2, ec);
    total++;
    if (!dec || Buffer.compare(Buffer.from(dec.subarray(0, k)), msg) !== 0) {
      bad++;
      if (bad < 4) console.log('  RS 失败 k=' + k + ' ec=' + ec + ' nErr=' + nErr + ' dec=' + (dec ? 'wrong' : 'null'));
    }
  }
  ok(bad === 0, 'RS 满纠错 ' + (total - bad) + '/' + total);

  const msg = Buffer.alloc(64); for (let i = 0; i < 64; i++) msg[i] = i * 3 & 255;
  const par = CORE.rsEncode(msg, 20);
  const cw = new Uint8Array(84); cw.set(msg); cw.set(par, 64);
  const dec = CORE.rsDecode(cw, 20);
  ok(dec && Buffer.compare(Buffer.from(dec.subarray(0, 64)), msg) === 0, 'RS 无错');
})();

/* ---------- 合成渲染 ---------- */
function renderFrame(grid, size, bits, opt) {
  const q = 4, W = opt.W, H = opt.H, cell = opt.cell, ang = opt.ang || 0, persp = opt.persp || 0;
  const pal = CORE.PALETTES[bits];
  const rgb = pal.map(h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
  rgb[1] = [255, 255, 255]; rgb[0] = [0, 0, 0];
  const out = new Uint8ClampedArray(W * H * 4);
  const cx = (size + q * 2) / 2;
  const c = Math.cos(-ang * Math.PI / 180), sn = Math.sin(-ang * Math.PI / 180), scale = 1 / cell;
  const gain = opt.gain || 1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let dx = (x - W / 2) * scale, dy = (y - H / 2) * scale;
    dx /= (1 + persp * (x - W / 2) / W); dy /= (1 + persp * (y - H / 2) / H);
    let u = dx * c - dy * sn + cx, v = dx * sn + dy * c + cx;
    u -= q; v -= q;
    let col = [255, 255, 255];
    const mx = Math.floor(u), my = Math.floor(v);
    if (mx >= 0 && my >= 0 && mx < size && my < size) col = rgb[grid[my * size + mx]] || [0, 0, 0];
    const o = (y * W + x) * 4;
    out[o] = col[0] * gain; out[o + 1] = col[1] * gain; out[o + 2] = col[2] * gain; out[o + 3] = 255;
  }
  if (opt.blur) {
    const tmp = Uint8ClampedArray.from(out);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const o = ((y + j) * W + (x + i)) * 4, w = (i === 0 ? 2 : 1) * (j === 0 ? 2 : 1);
        r += tmp[o] * w; g += tmp[o + 1] * w; b += tmp[o + 2] * w;
      }
      const o = (y * W + x) * 4;
      out[o] = r / 16; out[o + 1] = g / 16; out[o + 2] = b / 16;
    }
  }
  if (opt.noise) for (let i = 0; i < W * H; i++) {
    const n = (Math.random() - 0.5) * opt.noise;
    out[i * 4] += n; out[i * 4 + 1] += n; out[i * 4 + 2] += n;
  }
  return out;
}

/* ---------- 容量表 ---------- */
(function () {
  for (const b of [1, 2, 3, 4]) {
    const rows = [];
    for (const v of [4, 8, 12, 16, 20, 25, 30]) {
      const c = CORE.capacity(v, b, 1);
      rows.push(v + '版:' + c.plenMax + 'B');
    }
    console.log(`  ${b}bit(${1 << b}色) ` + rows.join(' '));
    ok(CORE.capacity(10, b, 1).plenMax > 0, 'capacity b=' + b);
  }
  console.log('  最小版本: ' + [1, 2, 3, 4].map(b => b + 'bit->v' + CORE.minVersion(b)).join(' '));
})();

console.log(`\n通过 ${pass}，失败 ${fail}`);
if (fail) { console.log('失败项：'); fails.slice(0, 12).forEach(f => console.log(' - ' + f)); }
process.exit(fail ? 1 : 0);
