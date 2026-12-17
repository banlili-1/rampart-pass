// 布局开发辅助（T10b）：输出锚点/路径诊断 + ASCII 预览
// 用法：node test/layout-dev.mjs [pass,meadow,canyon]
import { MAP_DEFS, buildRoadPoints } from '../js/config.js';
import { buildPath, nearestOnPath } from '../js/path.js';

const ids = (process.argv[2] || 'pass,meadow,canyon').split(',');
for (const id of ids) {
  const m = MAP_DEFS[id];
  const pts = buildRoadPoints(m.anchors, m.swing, m.cornerR);
  const path = buildPath(pts);
  let minSpacing = 999, maxTurn = 0; const turnList = [];
  for (let i = 0; i < m.anchors.length - 1; i++) {
    const a = m.anchors[i], b = m.anchors[i + 1];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    minSpacing = Math.min(minSpacing, d);
    if (i > 0) {
      const p = m.anchors[i - 1];
      const a1 = Math.atan2(a.y - p.y, a.x - p.x), a2 = Math.atan2(b.y - a.y, b.x - a.x);
      let t = Math.abs(a2 - a1) * 180 / Math.PI; if (t > 180) t = 360 - t;
      if (t > maxTurn) maxTurn = t;
      if (t > 55) turnList.push(`#${i}:${t.toFixed(0)}deg`);
    }
  }
  let minSelf = Infinity, pair = '';
  for (let i = 0; i < pts.length; i++) for (let j = i + 5; j < pts.length; j++) {
    const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
    if (d < minSelf) { minSelf = d; pair = `${i},${j}`; }
  }
  let maxStep = 0;
  for (let i = 1; i < pts.length; i++) maxStep = Math.max(maxStep, Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const dist = (s) => Math.sqrt(nearestOnPath(path, s.x, s.y).d2);
  const slotInfo = m.slots.map((s) => {
    let cov = 0;
    for (const p of path.points) { const q = (p.x - s.x) ** 2 + (p.y - s.y) ** 2; if (q <= 12.96) cov += 0.2; }
    return `${s.id}:${dist(s).toFixed(2)}/${cov.toFixed(1)}`;
  }).join(' ');
  const minSlot = Math.min(...m.slots.map(dist));
  let minSlotGap = 999;
  for (let i = 0; i < m.slots.length; i++) for (let j = i + 1; j < m.slots.length; j++)
    minSlotGap = Math.min(minSlotGap, Math.hypot(m.slots[i].x - m.slots[j].x, m.slots[i].y - m.slots[j].y));
  console.log(`[${id}] anchors=${m.anchors.length} len=${path.length.toFixed(1)} pts=${pts.length} maxStep=${maxStep.toFixed(3)} selfMin=${minSelf.toFixed(2)}@${pair} anchorGapMin=${minSpacing.toFixed(2)} maxTurn=${maxTurn.toFixed(0)}deg ${turnList.join(',')}`);
  console.log(`  slotMin=${minSlot.toFixed(2)} slotGapMin=${minSlotGap.toFixed(2)}`);
  console.log(`  ${slotInfo}`);
  const W = 64, H = 24;
  const grid = Array.from({ length: H }, () => Array(W).fill('.'));
  const base = m.scene.baseRect;
  for (let gy = 0; gy < H; gy++) for (let gx = 0; gx < W; gx++) {
    const x = (gx + 0.5) * 32 / W, y = (gy + 0.5) * 12 / H;
    if (x > base.x0 && x < base.x1 && y > base.y0 && y < base.y1) grid[gy][gx] = 'B';
  }
  for (const p of pts) {
    const gx = Math.min(W - 1, Math.max(0, Math.round(p.x * W / 32)));
    const gy = Math.min(H - 1, Math.max(0, Math.round(p.y * H / 12)));
    if (grid[gy][gx] === '.' || grid[gy][gx] === 'B') grid[gy][gx] = '#';
  }
  for (const s of m.slots) {
    const gx = Math.min(W - 1, Math.max(0, Math.round(s.x * W / 32)));
    const gy = Math.min(H - 1, Math.max(0, Math.round(s.y * H / 12)));
    grid[gy][gx] = s.id;
  }
  const a0 = m.anchors[0], aN = m.anchors[m.anchors.length - 1];
  grid[Math.round(a0.y * H / 12)][Math.round(a0.x * W / 32)] = 'S';
  grid[Math.round(aN.y * H / 12)][Math.round(aN.x * W / 32)] = 'E';
  console.log(grid.map((r) => r.join('')).join('\n') + '\n');
}
