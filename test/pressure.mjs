// 逐波压力指数对比（T17b 临时）：Σ 数量×HP×(1+护甲)×速度×关卡倍率 / 塔位覆盖参考
import { ENEMIES, MAPS, mapHpScale } from '../js/config.js';

const ids = process.argv[2] ? process.argv[2].split(',') : ['canyon_dawn', 'canyon_abyss', 'frost', 'marsh', 'dunes', 'frost_polar'];
for (const id of ids) {
  const m = MAPS[id];
  const b = m.balance;
  const rows = [];
  m.waves.forEach((w, i) => {
    const n = i + 1;
    const scale = mapHpScale(n, m);
    let hp = 0, spd = 0, cnt = 0;
    for (const [type, count] of w.groups) {
      const e = ENEMIES[type];
      const s = scale * b.hpMult * (e.boss ? b.bossMult : 1);
      hp += count * e.hp * s * (1 + (e.armor || 0));
      spd += count * e.speed * b.speedMult;
      cnt += count;
    }
    rows.push(`W${String(n).padStart(2)} hp=${(hp / 1000).toFixed(1)}k avgSpd=${(spd / Math.max(1, cnt)).toFixed(2)} n=${cnt}`);
  });
  console.log(`[${id}] hpMult=${b.hpMult} lateExtra=${b.lateExtra}`);
  console.log('  ' + rows.join(' | '));
}
