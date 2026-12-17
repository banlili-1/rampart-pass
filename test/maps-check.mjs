// 多地图布局校验：路径长度、塔位间距、场景元素冲突、起终点朝向（Node 直接运行）
import { MAPS, MAP_ORDER, buildRoadPoints, COLS, ROWS } from '../js/config.js';
import { buildPath, nearestOnPath } from '../js/path.js';

let bad = 0;
const fail = (msg) => { bad++; console.log('  ✗ ' + msg); };

for (const id of MAP_ORDER) {
  const m = MAPS[id];
  const pts = buildRoadPoints(m.anchors, m.swing, m.cornerR);
  const path = buildPath(pts);
  const sc = m.scene;
  console.log(`[map] ${id}: 锚点${m.anchors.length} 路径长${path.length.toFixed(2)} 塔位${m.slots.length} 波次${m.waves.length}`);
  // 塔位：界内 + 距路径 ≥0.85
  let minD = Infinity, minId = '';
  for (const s of m.slots) {
    const d = Math.sqrt(nearestOnPath(path, s.x, s.y).d2);
    if (d < minD) { minD = d; minId = s.id; }
    if (d < 0.85) fail(`塔位 ${s.id} 距路径过近 ${d.toFixed(3)}`);
    if (s.x < 0.5 || s.x > COLS - 0.5 || s.y < 0.5 || s.y > ROWS - 0.5) fail(`塔位 ${s.id} 越界`);
  }
  // 塔位之间最小间距 ≥1.2
  for (let i = 0; i < m.slots.length; i++) for (let j = i + 1; j < m.slots.length; j++) {
    const d = Math.hypot(m.slots[i].x - m.slots[j].x, m.slots[i].y - m.slots[j].y);
    if (d < 1.2) fail(`塔位 ${m.slots[i].id}/${m.slots[j].id} 过近 ${d.toFixed(2)}`);
  }
  // 田块：界内、不与塔位重叠
  for (const [fk, f] of Object.entries(sc.fields || {})) {
    if (!f) continue;
    if (f.x0 < 0.2 || f.x1 > COLS - 0.2 || f.y0 < 0.2 || f.y1 > ROWS - 0.2) fail(`田块 ${fk} 越界`);
    for (const s of m.slots) {
      if (s.x > f.x0 - 0.35 && s.x < f.x1 + 0.35 && s.y > f.y0 - 0.35 && s.y < f.y1 + 0.35) fail(`田块 ${fk} 与塔位 ${s.id} 重叠`);
    }
  }
  // 池塘：界内、不与塔位重叠
  if (sc.pond) {
    const p = sc.pond;
    if (p.x - p.rx < 0.3 || p.x + p.rx > COLS - 0.3 || p.y - p.ry < 0.3 || p.y + p.ry > ROWS - 0.3) fail('池塘越界');
    for (const s of m.slots) {
      const dx = (s.x - p.x) / (p.rx + 0.55), dy = (s.y - p.y) / (p.ry + 0.55);
      if (dx * dx + dy * dy < 1) fail(`池塘与塔位 ${s.id} 重叠`);
    }
  }
  if (sc.windmill) {
    const w = sc.windmill;
    for (const s of m.slots) if (Math.hypot(s.x - w.x, s.y - w.y) < 1.0) fail(`风车与塔位 ${s.id} 过近`);
    if (Math.sqrt(nearestOnPath(path, w.x, w.y).d2) < 0.9) fail('风车距路径过近');
  }
  // 起点 / 终点：起点在左上并向右出发，终点自左向右进入基地
  const first = pts[0], second = pts[Math.min(8, pts.length - 1)];
  const end = pts[pts.length - 1], prev = pts[Math.max(0, pts.length - 9)];
  if (!(second.x > first.x)) fail('起点出发方向应为向右');
  if (!(end.x > prev.x)) fail('终点进入方向应为向右（城门朝左）');
  const base = sc.baseRect;
  if (!(end.x > base.x0 && end.x < base.x1 && end.y > base.y0 && end.y < base.y1)) fail('终点不在基地范围内');
  if (first.x > 3 || first.y > 3.5) fail('起点应位于左上');
  // 波次合法性：敌人类型均存在，数量为正整数
  for (let i = 0; i < m.waves.length; i++) {
    for (const [t, c] of m.waves[i].groups) {
      if (!Object.prototype.hasOwnProperty.call(MAPS.pass ? (await import('../js/config.js')).ENEMIES : {}, t)) fail(`第 ${i + 1} 波敌人类型未知: ${t}`);
      if (!(Number.isInteger(c) && c > 0)) fail(`第 ${i + 1} 波数量非法: ${t}×${c}`);
    }
  }
  console.log(`  最小塔位距路径=${minD.toFixed(3)}(${minId}) 起/终朝向 OK`);
}
if (bad) { console.log(`maps-check: ${bad} 项失败`); process.exitCode = 1; } else console.log('maps-check: ALL OK');
