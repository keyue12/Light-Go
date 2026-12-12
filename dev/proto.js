// 协议级端到端：文件 -> 分片 -> 帧 -> 图像 -> 解码 -> 重组 -> 校验
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const s = html.indexOf('/*==CORE_START==*/'), e = html.indexOf('/*==CORE_END==*/');
const CORE = new Function(html.slice(s, e) + '; return CORE;')();

function render(grid, size, bits, cell, W, H) {
  const q = 4, img = new Uint8ClampedArray(W * H * 4), total = size + q * 2;
  const pal = CORE.PALETTES[bits].map(x => [parseInt(x.slice(1, 3), 16), parseInt(x.slice(3, 5), 16), parseInt(x.slice(5, 7), 16)]);
  const px = (Math.min(W, H) * 0.92) / total, off = (W - px * total) / 2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const mx = Math.floor((x - off) / px) - q, my = Math.floor((y - off) / px) - q;
    let c = [255, 255, 255];
    if (mx >= 0 && my >= 0 && mx < size && my < size) c = pal[grid[my * size + mx]] || [0, 0, 0];
    const o = (y * W + x) * 4, n = (Math.random() - 0.5) * 6;
    img[o] = c[0] + n; img[o + 1] = c[1] + n; img[o + 2] = c[2] + n; img[o + 3] = 255;
  }
  return img;
}

function runTransfer(bytes, bits, ec, ver, label) {
  const name = '示例文件-' + bytes.length + '.bin';
  const sha = CORE.sha256(bytes);
  const cap = CORE.capacity(ver, bits, ec);
  const chunk = cap.plenMax;
  const dataFrames = Math.ceil(bytes.length / chunk) || 1;
  const total = dataFrames + CORE.META_TAIL;
  const fid = 0x1a2b3c;
  let metaBytes = new TextEncoder().encode('V1|' + sha + '|' + bytes.length + '|application/octet-stream|' + name);
  if (metaBytes.length > chunk) { let nm = name; while (nm.length > 1) { nm = nm.slice(0, Math.max(1, nm.length - 4)); metaBytes = new TextEncoder().encode('V1|' + sha + '|' + bytes.length + '|application/octet-stream|' + nm); if (metaBytes.length <= chunk) break; } metaBytes = metaBytes.subarray(0, chunk); }
  const wantName = new TextDecoder().decode(metaBytes).split('|').slice(4).join('|');

  function framePayload(i) {
    if (i < dataFrames) return bytes.subarray(i * chunk, Math.min(bytes.length, (i + 1) * chunk));
    return metaBytes.subarray(0, Math.min(metaBytes.length, chunk));
  }
  // 发送端
  const grids = [];
  for (let i = 0; i < total; i++) {
    const pl = framePayload(i);
    grids.push(CORE.buildGrid(ver, bits, ec, { fid, idx: i, total, plen: pl.length, chunk }, pl));
  }
  // 接收端：模拟发送端循环播放（最多 6 轮，缺的帧下一轮补）
  const W = 1000, H = 1000;
  const chunks = {}; let got = 0, meta = null, decoded = 0, missed = 0;
  for (let pass = 0; pass < 6 && got < dataFrames; pass++) {
    const order = grids.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [order[i], order[j]] = [order[j], order[i]]; }
    for (const i of order) {
      if (i < dataFrames && chunks[i]) continue;
      if (i >= dataFrames && meta) continue;
      const img = render(grids[i].grid, grids[i].size, bits, 9, W, H);
      const res = CORE.decodeFrame(img, W, H, {});
      if (!res) { missed++; continue; }
      decoded++;
      if (res.idx >= total - CORE.META_TAIL) {
        try {
          var fx = new TextDecoder().decode(res.payload).replace(/[\u0000\s]+$/, '').split('|');
          if (fx.length >= 4 && fx[0] === 'V1' && /^[0-9a-f]{64}$/.test(fx[1])) meta = { h: fx[1], s: parseInt(fx[2], 10) || 0, m: fx[3], n: fx.slice(4).join('|') };
        } catch (e) { }
      } else if (!chunks[res.idx]) { chunks[res.idx] = res.payload; got++; }
    }
  }
  // 重组
  let size = 0;
  for (let i = 0; i < dataFrames; i++) size += chunks[i] ? chunks[i].length : 0;
  const buf = new Uint8Array(size); let off = 0;
  for (let i = 0; i < dataFrames; i++) if (chunks[i]) { buf.set(chunks[i], off); off += chunks[i].length; }
  const ok = (got === dataFrames) && meta && meta.h === CORE.sha256(buf.slice(0, off)) && meta.n === wantName;
  console.log(`  ${label}: ${total} 帧 (数据${dataFrames}+元数据${CORE.META_TAIL}) 解码${decoded} 丢${missed} 收${got}/${dataFrames} 元数据${meta ? '有' : '无'} 校验${ok ? '通过' : '失败'}`);
  return ok;
}

let pass = 0, fail = 0;
function ok(c, m) { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } }

function rnd(n) { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (Math.random() * 256) | 0; return b; }

ok(runTransfer(rnd(60), 1, 1, 6, '60B 黑白'), '60B');
ok(runTransfer(rnd(900), 2, 1, 8, '900B 4色'), '900B');
ok(runTransfer(rnd(4000), 2, 1, 12, '4KB 4色'), '4KB');
ok(runTransfer(rnd(9000), 4, 2, 12, '9KB 16色'), '9KB');
ok(runTransfer(rnd(200), 3, 0, 8, '200B 8色 L'), '200B');
ok(runTransfer(rnd(1), 1, 1, 6, '1B 黑白最小'), '1B');
// 中文文件名
const b2 = rnd(500);
(function () {
  const cap = CORE.capacity(8, 2, 1);
  const name = '一个很长的中文文件名用来测试元数据截断-测试测试测试测试.bin';
  const meta = JSON.stringify({ n: name, s: 500, h: CORE.sha256(b2), m: '' });
  ok(new TextEncoder().encode(meta).length <= cap.plenMax, '元数据长度 ' + new TextEncoder().encode(meta).length + ' <= ' + cap.plenMax);
})();

console.log(`\n通过 ${pass} 失败 ${fail}`);
