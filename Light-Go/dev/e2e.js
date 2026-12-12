// 端到端：用真实单应(透视)渲染，模拟摄像头拍摄
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const s = html.indexOf('/*==CORE_START==*/'), e = html.indexOf('/*==CORE_END==*/');
const CORE = new Function(html.slice(s, e) + '; return CORE;')();

let pass = 0, fail = 0, fails = [];
function ok(c, m) { if (c) pass++; else { fail++; fails.push(m); console.log('  FAIL ' + m); } }

function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [
    A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
    B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
    C / det, -(a * h - b * g) / det, (a * e - b * d) / det
  ];
}

// 真实单应：把 size×size 的码面映射到任意四边形
function render(grid, size, bits, o) {
  const W = o.W, H = o.H, cell = o.cell, ang = (o.ang || 0) * Math.PI / 180;
  const jit = (o.jitter || 0) * cell;
  const pal = CORE.PALETTES[bits];
  const rgb = pal.map(h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
  const half = size * cell / 2;
  let cs = [[-half, -half], [half, -half], [half, half], [-half, half]];
  cs = cs.map(([x, y]) => {
    const xr = x * Math.cos(ang) - y * Math.sin(ang), yr = x * Math.sin(ang) + y * Math.cos(ang);
    const jx = (Math.random() - 0.5) * 2 * jit, jy = (Math.random() - 0.5) * 2 * jit;
    return { x: xr + jx + W / 2, y: yr + jy + H / 2 };
  });
  const t = CORE.squareToQuad(cs[0], cs[1], cs[2], cs[3]); // (0,0),(1,0),(1,1),(0,1)
  const M = [t.a, t.b, t.c, t.d, t.e, t.f, t.g, t.h, 1];
  const Mi = inv3(M);
  const out = new Uint8ClampedArray(W * H * 4);
  const gain = o.gain === undefined ? 1 : o.gain;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o4 = (y * W + x) * 4;
    let col = [255, 255, 255];
    const w = Mi[6] * x + Mi[7] * y + Mi[8];
    if (Math.abs(w) > 1e-9) {
      const u = (Mi[0] * x + Mi[1] * y + Mi[2]) / w;
      const v = (Mi[3] * x + Mi[4] * y + Mi[5]) / w;
      if (u >= 0 && u < 1 && v >= 0 && v < 1) {
        const mx = Math.min(size - 1, Math.floor(u * size)), my = Math.min(size - 1, Math.floor(v * size));
        col = rgb[grid[my * size + mx]] || [0, 0, 0];
      }
    }
    out[o4] = col[0] * gain; out[o4 + 1] = col[1] * gain; out[o4 + 2] = col[2] * gain; out[o4 + 3] = 255;
  }
  if (o.blur) {
    const tmp = Uint8ClampedArray.from(out);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const oo = ((y + j) * W + (x + i)) * 4, ww = (i === 0 ? 2 : 1) * (j === 0 ? 2 : 1);
        r += tmp[oo] * ww; g += tmp[oo + 1] * ww; b += tmp[oo + 2] * ww;
      }
      const oo = (y * W + x) * 4;
      out[oo] = r / 16; out[oo + 1] = g / 16; out[oo + 2] = b / 16;
    }
  }
  if (o.noise) for (let i = 0; i < W * H; i++) {
    const n = (Math.random() - 0.5) * o.noise;
    out[i * 4] += n; out[i * 4 + 1] += n; out[i * 4 + 2] += n;
  }
  return out;
}

function run(cs, tag) {
  const cap = CORE.capacity(cs.v, cs.b, cs.ec === undefined ? 1 : cs.ec);
  if (cap.plenMax < 20) { console.log('  跳过 ' + tag); return; }
  const plen = Math.min(cap.plenMax, cs.plen || 80);
  const payload = new Uint8Array(plen);
  for (let i = 0; i < plen; i++) payload[i] = (Math.random() * 256) | 0;
  const g = CORE.buildGrid(cs.v, cs.b, cs.ec === undefined ? 1 : cs.ec,
    { fid: 0x0abcde, idx: 3, total: 9, plen, chunk: cap.plenMax }, payload);
  const W = 1280, H = 960;
  const img = render(g.grid, g.size, cs.b, { W, H, cell: cs.cell, ang: cs.ang, jitter: cs.jitter, blur: cs.blur, noise: cs.noise, gain: 0.92 });
  const dbg = {};
  const t0 = Date.now();
  const res = CORE.decodeFrame(img, W, H, dbg);
  const dt = Date.now() - t0;
  const label = `${tag} bits=${cs.b} v=${cs.v} cell=${cs.cell} ang=${cs.ang || 0} jit=${cs.jitter || 0}`;
  if (!res) { ok(false, label + ' 失败 ' + JSON.stringify(dbg)); return; }
  ok(res.idx === 3 && res.total === 9 && res.chunk === cap.plenMax, label + ' 头');
  ok(Buffer.compare(Buffer.from(res.payload), Buffer.from(payload)) === 0, label + ' 负载');
  console.log(`  ok ${label} ${dt}ms bad=${(dbg.badRatio * 100).toFixed(1)}% blk=${dbg.blocks}`);
}

const cases = [
  { tag: '理想', b: 1, v: 4, cell: 10, blur: 0, noise: 0 },
  { tag: '理想', b: 2, v: 4, cell: 10, blur: 0, noise: 0 },
  { tag: '常规', b: 1, v: 10, cell: 8, blur: 1, noise: 8 },
  { tag: '常规', b: 2, v: 10, cell: 8, blur: 1, noise: 6 },
  { tag: '常规', b: 3, v: 10, cell: 8, blur: 1, noise: 5 },
  { tag: '常规', b: 4, v: 8, cell: 9, blur: 1, noise: 4 },
  { tag: '斜拍', b: 2, v: 8, cell: 8, blur: 1, noise: 6, ang: 12, jitter: 1.5 },
  { tag: '斜拍', b: 2, v: 12, cell: 7, blur: 1, noise: 5, ang: 20, jitter: 2 },
  { tag: '斜拍', b: 1, v: 16, cell: 6, blur: 1, noise: 6, ang: -8, jitter: 2 },
  { tag: '极限', b: 1, v: 20, cell: 5, blur: 1, noise: 5, ang: 4, jitter: 1.5 },
  { tag: '翻转', b: 2, v: 6, cell: 9, blur: 1, noise: 4, ang: 180 },
  { tag: '翻转', b: 3, v: 8, cell: 8, blur: 1, noise: 4, ang: 90 },
  { tag: '纠错L', b: 2, v: 10, cell: 8, blur: 1, noise: 4, ec: 0, ang: 6 },
  { tag: '纠错H', b: 2, v: 10, cell: 8, blur: 1, noise: 10, ec: 2, ang: 6 },
  { tag: '高密', b: 4, v: 16, cell: 5, blur: 1, noise: 3, ang: 3, jitter: 1 },
  { tag: '高密', b: 2, v: 25, cell: 4, blur: 1, noise: 4 },
];

for (const c of cases) run(c, c.tag);
console.log(`\n通过 ${pass} 失败 ${fail}`);
if (fail) fails.slice(0, 10).forEach(f => console.log(' - ' + f));
