// 双侧塔位布局开发辅助（T17a）：沿路径两侧生成候选塔位并贪心选取
// 用法：node test/slot-dev.mjs [pass,meadow,canyon] [targetCount,...]
// 约束：距路径 ≥0.90（校验线 0.85 + 余量）、塔位间距 ≥1.35（校验线 1.2 + 余量）、
//       界内 0.6 边距、避开田块/池塘/风车/出生区/基地区/英雄初始点
import { MAP_DEFS, buildRoadPoints, COLS, ROWS } from '../js/config.js';
import { buildPath, nearestOnPath, posAtDist } from '../js/path.js';

const ids = (process.argv[2] || 'pass,meadow,canyon').split(',');
const targets = (process.argv[3] || '15,19,25').split(',').map(Number);

const M = 0.4; // 场景矩形外扩余量
function sceneBlocked(m, x, y) {
  const sc = m.scene;
  for (const f of Object.values(sc.fields || {})) {
    if (!f) continue;
    if (x > f.x0 - M && x < f.x1 + M && y > f.y0 - M && y < f.y1 + M) return 'field';
  }
  const p = sc.pond;
  if (p) {
    const dx = (x - p.x) / (p.rx + 0.7), dy = (y - p.y) / (p.ry + 0.7);
    if (dx * dx + dy * dy < 1) return 'pond';
  }
  if (sc.windmill && Math.hypot(x - sc.windmill.x, y - sc.windmill.y) < 1.15) return 'windmill';
  // 溪流（水体判定半宽 0.25，视觉笔画略宽，取 0.55 余量）+ 泉池
  const stream = sc.stream || [];
  for (let i = 0; i < stream.length - 1; i++) {
    const ax = stream[i][0], ay = stream[i][1], bx = stream[i + 1][0], by = stream[i + 1][1];
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    if (Math.hypot(x - (ax + dx * t), y - (ay + dy * t)) < 0.55) return 'stream';
  }
  if (sc.spring && Math.hypot(x - sc.spring.x / 64, y - sc.spring.y / 64) < 1.0) return 'spring';
  for (const r of [sc.spawnRect, sc.baseRect]) {
    if (x > r.x0 - 0.8 && x < r.x1 + 0.8 && y > r.y0 - 0.8 && y < r.y1 + 0.8) return 'rect';
  }
  if (sc.heroStart && Math.hypot(x - sc.heroStart.x, y - sc.heroStart.y) < 1.5) return 'hero';
  return null;
}

for (let mi = 0; mi < ids.length; mi++) {
  const id = ids[mi];
  const target = targets[mi] || 15;
  const m = MAP_DEFS[id];
  const pts = buildRoadPoints(m.anchors, m.swing, m.cornerR);
  const path = buildPath(pts);
  const L = path.length;
  const chosen = [];
  const minPair = 1.35, minPathD = 0.90;

  const tryPlace = (s, side) => {
    const c = posAtDist(path, s);
    // 法线方向（沿路径切线的左法线；side=+1 左 / -1 右）
    const a = posAtDist(path, Math.max(0, s - 0.25));
    const b = posAtDist(path, Math.min(L, s + 0.25));
    let tx = b.x - a.x, ty = b.y - a.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const nx = -ty, ny = tx;
    for (const o of [1.15, 1.05, 1.25, 1.35]) {
      const x = c.x + nx * o * side;
      const y = c.y + ny * o * side;
      if (x < 0.6 || x > COLS - 0.6 || y < 0.6 || y > ROWS - 0.6) continue;
      if (sceneBlocked(m, x, y)) continue;
      if (Math.sqrt(nearestOnPath(path, x, y).d2) < minPathD) continue;
      let ok = true;
      for (const q of chosen) {
        if (Math.hypot(q.x - x, q.y - y) < minPair) { ok = false; break; }
      }
      if (!ok) continue;
      return { x: +x.toFixed(2), y: +y.toFixed(2), s: +s.toFixed(1), side };
    }
    return null;
  };

  for (let k = 0; k < target; k++) {
    const s = 1.2 + (k * (L - 2.4)) / Math.max(1, target - 1);
    const side = k % 2 === 0 ? 1 : -1;
    let got = tryPlace(s, side) || tryPlace(s, -side);
    if (!got) {
      for (const ds of [0.5, -0.5, 1.0, -1.0, 1.5, -1.5]) {
        got = tryPlace(s + ds, side) || tryPlace(s + ds, -side);
        if (got) break;
      }
    }
    if (got) chosen.push(got);
  }

  // 诊断
  let minD = 99, minGap = 99;
  for (const q of chosen) minD = Math.min(minD, Math.sqrt(nearestOnPath(path, q.x, q.y).d2));
  for (let i = 0; i < chosen.length; i++) for (let j = i + 1; j < chosen.length; j++)
    minGap = Math.min(minGap, Math.hypot(chosen[i].x - chosen[j].x, chosen[i].y - chosen[j].y));
  let cov = 0;
  for (const p of path.points) {
    if (chosen.some((q) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2 <= 3.6 * 3.6)) cov += 0.2;
  }
  console.log(`[${id}] 目标${target} 实得${chosen.length} 路径长${L.toFixed(1)} 覆盖${(cov / L * 100).toFixed(0)}% minPathD=${minD.toFixed(3)} minPairGap=${minGap.toFixed(2)}`);
  console.log('  ' + chosen.map((q, i) => `${String.fromCharCode(65 + i)}(${q.side > 0 ? 'L' : 'R'})${q.x},${q.y}`).join('  '));

  // ASCII 预览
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
  chosen.forEach((q, i) => {
    const gx = Math.min(W - 1, Math.max(0, Math.round(q.x * W / 32)));
    const gy = Math.min(H - 1, Math.max(0, Math.round(q.y * H / 12)));
    grid[gy][gx] = String.fromCharCode(65 + (i % 26)).toLowerCase() === String.fromCharCode(65 + (i % 26)) ? String.fromCharCode(65 + (i % 26)) : '?';
    grid[gy][gx] = i < 26 ? String.fromCharCode(65 + i) : '+';
  });
  const a0 = m.anchors[0], aN = m.anchors[m.anchors.length - 1];
  grid[Math.round(a0.y * H / 12)][Math.round(a0.x * W / 32)] = 'S';
  grid[Math.round(aN.y * H / 12)][Math.round(aN.x * W / 32)] = 'E';
  console.log(grid.map((r) => r.join('')).join('\n') + '\n');
}
