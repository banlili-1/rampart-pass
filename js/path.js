// 路线工具：把折线 waypoint 转成可按距离查询的路径
export function buildPath(points) {
  const segs = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segs.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, len, start: total });
    total += len;
  }
  return { points, segs, length: total };
}

export function posAtDist(path, dist) {
  const pts = path.points;
  if (dist <= 0) return { x: pts[0].x, y: pts[0].y };
  if (dist >= path.length) { const p = pts[pts.length - 1]; return { x: p.x, y: p.y }; }
  for (const s of path.segs) {
    if (dist <= s.start + s.len) {
      const t = (dist - s.start) / s.len;
      return { x: s.ax + (s.bx - s.ax) * t, y: s.ay + (s.by - s.ay) * t };
    }
  }
  const p = pts[pts.length - 1];
  return { x: p.x, y: p.y };
}

// T27：零分配版本——把结果写入调用方提供的 out 对象（热路径每帧调用，旧 posAtDist 每次 new 一个 {x,y} 制造 GC 垃圾）；
// 保留 posAtDist 原语义（返回新对象）供测试/外部调用方使用，不能改成共享对象（balance.mjs 等会把返回值存进数组）。
export function posAtDistInto(path, dist, out) {
  const pts = path.points;
  if (dist <= 0) { out.x = pts[0].x; out.y = pts[0].y; return out; }
  if (dist >= path.length) { const p = pts[pts.length - 1]; out.x = p.x; out.y = p.y; return out; }
  const segs = path.segs;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (dist <= s.start + s.len) {
      const t = (dist - s.start) / s.len;
      out.x = s.ax + (s.bx - s.ax) * t;
      out.y = s.ay + (s.by - s.ay) * t;
      return out;
    }
  }
  const p = pts[pts.length - 1];
  out.x = p.x; out.y = p.y;
  return out;
}

// 返回线上最近点及沿程距离
export function nearestOnPath(path, x, y) {
  let best = { d2: Infinity, x: 0, y: 0, dist: 0 };
  for (const s of path.segs) {
    const dx = s.bx - s.ax;
    const dy = s.by - s.ay;
    const l2 = s.len * s.len || 1;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / l2));
    const px = s.ax + dx * t;
    const py = s.ay + dy * t;
    const d2 = (x - px) * (x - px) + (y - py) * (y - py);
    if (d2 < best.d2) best = { d2, x: px, y: py, dist: s.start + s.len * t };
  }
  return best;
}
