// 防御潜力对比（T17b 临时）：路径采样点被塔位 3.5 射程覆盖的重数分布
import { MAPS, buildRoadPoints } from '../js/config.js';
import { buildPath } from '../js/path.js';

for (const id of process.argv[2] ? process.argv[2].split(',') : ['pass', 'meadow', 'canyon', 'frost', 'marsh', 'dunes']) {
  const m = MAPS[id] && MAPS[id].mapId ? MAPS[id] : MAPS[id];
  const path = buildPath(buildRoadPoints(m.anchors, m.swing, m.cornerR));
  const hist = [0, 0, 0, 0, 0]; // 0/1/2/3/≥4 重覆盖
  for (const p of path.points) {
    let c = 0;
    for (const s of m.slots) {
      const d2 = (p.x - s.x) ** 2 + (p.y - s.y) ** 2;
      if (d2 <= 3.5 * 3.5) c++;
    }
    hist[Math.min(4, c)]++;
  }
  const total = path.points.length;
  const pct = hist.map((h) => ((h / total) * 100).toFixed(0) + '%');
  console.log(`${id.padEnd(12)} 路径点覆盖 0重=${pct[0]} 1重=${pct[1]} 2重=${pct[2]} 3重=${pct[3]} ≥4重=${pct[4]}`);
}
