// 路径自检（v0.10 蜿蜒化后重写）：node test/road-check.mjs
// 校验赤岩隘口（MAP_DEFS.pass）新路径的采样确定性、弦长、自交护栏与塔位间距
import { MAPS, buildRoadPoints } from '../js/config.js';
import { buildPath, nearestOnPath } from '../js/path.js';

const map = MAPS.pass;
const anchors = map.anchors;
const pts = buildRoadPoints(anchors, map.swing, map.cornerR);
const path = buildPath(pts);
const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };

const p0 = pts[0];
const pN = pts[pts.length - 1];
const a0 = anchors[0];
const aN = anchors[anchors.length - 1];
ok(Math.abs(p0.x - a0.x) < 1e-9 && Math.abs(p0.y - a0.y) < 1e-9, '首点≠P0');
ok(Math.abs(pN.x - aN.x) < 1e-9 && Math.abs(pN.y - aN.y) < 1e-9, '末点≠P9');
ok(pts.length >= 380 && pts.length <= 520, `点数 ${pts.length} 不在 [380,520]`);
ok(path.length >= 85 && path.length <= 95, `PATH.length ${path.length.toFixed(3)} 超出 [85,95]`);

let maxStep = 0; let minStep = Infinity;
for (let i = 1; i < pts.length; i++) {
  const s = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  if (s > maxStep) maxStep = s;
  if (s < minStep) minStep = s;
}
// 采样参数 Δs=0.2；法向摆动使相邻弦长略大于 0.2（≤0.23）
ok(maxStep <= 0.23, `最大弦长 ${maxStep.toFixed(4)} > 0.23`);

// 自交护栏：非相邻采样点（沿程索引差 >4）最小间距 ≥0.45（相邻弯道圆角处约 0.78）
let minSelf = Infinity; let minPair = '';
for (let i = 0; i < pts.length; i++) {
  for (let j = i + 5; j < pts.length; j++) {
    const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
    if (d < minSelf) { minSelf = d; minPair = `${i},${j}`; }
  }
}
ok(minSelf >= 0.45, `非相邻采样点最小间距 ${minSelf.toFixed(3)}@(${minPair}) < 0.45（疑似自交）`);

// 锚点间距 ≥2（采样过密护栏）
for (let i = 0; i < anchors.length - 1; i++) {
  const d = Math.hypot(anchors[i + 1].x - anchors[i].x, anchors[i + 1].y - anchors[i].y);
  ok(d >= 2, `锚点 ${i}->${i + 1} 间距 ${d.toFixed(2)} < 2`);
}

// 塔位到路径最小距离 ≥0.85
let minSlotDist = Infinity; let minSlotId = '';
for (const s of map.slots) {
  const d = Math.sqrt(nearestOnPath(path, s.x, s.y).d2);
  if (d < minSlotDist) { minSlotDist = d; minSlotId = s.id; }
}
ok(minSlotDist >= 0.85, `塔位 ${minSlotId} 距路径 ${minSlotDist.toFixed(3)} < 0.85`);

// 起终点方位：起点右上出发、终点向右入城
const second = pts[Math.min(8, pts.length - 1)];
const prev = pts[Math.max(0, pts.length - 9)];
ok(second.x > p0.x, '起点出发方向应为向右');
ok(pN.x > prev.x, '终点进入方向应为向右（城门朝左）');

// 纯函数可重复（确定性）
const again = buildRoadPoints(anchors, map.swing, map.cornerR);
ok(again.length === pts.length && again[7].x === pts[7].x && again[7].y === pts[7].y, 'buildRoadPoints 非确定性');

console.log(JSON.stringify({
  points: pts.length,
  step: [Number(minStep.toFixed(4)), Number(maxStep.toFixed(4))],
  length: Number(path.length.toFixed(3)),
  anchors: anchors.length,
  minSelfGap: Number(minSelf.toFixed(3)),
  minSlotDist: Number(minSlotDist.toFixed(3)), minSlotId,
}, null, 1));
if (fails.length) { console.error('FAIL:\n - ' + fails.join('\n - ')); process.exit(1); }
console.log('road-check: ALL OK');
