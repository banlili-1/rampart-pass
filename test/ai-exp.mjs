// AI 策略实验：coverage-sort + 变体 spend 策略
import { Game, syncMap } from '../js/engine.js';
import { TOWERS, MAPS, useMap, buildRoadPoints } from '../js/config.js';
import { buildPath } from '../js/path.js';

const TYPE_CYCLE_GROUND = ['arrow', 'mage', 'tesla', 'frost', 'barracks', 'artillery', 'support',
  'arrow', 'mage', 'artillery', 'tesla', 'frost', 'barracks', 'mage', 'arrow', 'support',
  'artillery', 'tesla', 'mage', 'frost'];
const BRANCH = { arrow: 'marksman', barracks: 'paladin', mage: 'arcane', artillery: 'heavy', frost: 'glacier', tesla: 'storm', support: 'drum' };

function planFor(map) {
  const path = buildPath(buildRoadPoints(map.anchors, map.swing, map.cornerR));
  return map.slots.map((s) => {
    let cov = 0;
    for (const p of path.points) { const d2=(p.x-s.x)**2+(p.y-s.y)**2; if (d2<=12.96) cov+=0.2; }
    return { id: s.id, cov };
  }).sort((a,b)=>b.cov-a.cov).map((s,i)=>[s.id, TYPE_CYCLE_GROUND[i%TYPE_CYCLE_GROUND.length]]);
}

function branchOf(t, plan) {
  if (t.type === 'arrow' && t.slotId !== plan[0]?.[0]) return 'repeater';
  return BRANCH[t.type];
}

// variant: 'base' | 'wide'（更早铺量）| 'wide2'（铺量+保留金币阈值更低放技能）
function spend(g, plan, variant) {
  const th = variant === 'base' ? [4,8,12,2000,900,400,120]
    : variant === 'wide' ? [4,14,18,2000,900,700,300]
    : [4,10,16,2000,900,600,250];
  const [t1,t2,t3,b1,b2,b3,b4] = th;
  let guard = 0;
  while (guard++ < 300) {
    const next = plan.find(([slot]) => !g.towerAt(slot));
    const n = g.towers.length;
    const buildCost = next ? TOWERS[next[1]].costs[0] : Infinity;
    const buildScore = next ? (n < t1 ? b1 : n < t2 ? b2 : n < t3 ? b3 : b4) - buildCost / 2 : -Infinity;
    let up = null; let upScore = -Infinity;
    for (const t of g.towers) {
      if (t.level >= 4) continue;
      const cost = TOWERS[t.type].costs[t.level];
      if (g.gold < cost) continue;
      const score = 500 + t.level * 200 - cost / 2;
      if (score > upScore) { upScore = score; up = { t, score }; }
    }
    if (next && buildScore >= upScore && g.gold >= buildCost) { if (g.build(next[0], next[1]).ok) continue; }
    if (up) { const r = g.upgrade(up.t.slotId, up.t.level === 3 ? branchOf(up.t, plan) : undefined); if (r.ok) continue; }
    if (next && g.gold >= buildCost) { if (g.build(next[0], next[1]).ok) continue; }
    break;
  }
}

function castSkills(g) {
  if (g.gold <= 450) return;
  const alive = g.enemies.filter((e) => !e.dead && !e.leaked);
  if (!alive.length) return;
  const front = alive.reduce((a, b) => (b.dist > a.dist ? b : a));
  if ((g.skillCd.meteor || 0) <= 0.001) g.castSkill('meteor', front.x, front.y);
  if ((g.skillCd.frostnova || 0) <= 0.001) g.castSkill('frostnova', front.x, front.y);
  if ((g.skillCd.reinforce || 0) <= 0.001) {
    const mid = alive.reduce((a, b) => (b.dist < a.dist ? b : a));
    g.castSkill('reinforce', mid.x, mid.y);
  }
}

function runLevel(id, variant) {
  let seed = 0x9e3779b1 ^ [...id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 0);
  Math.random = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const map = MAPS[id];
  useMap(id); syncMap();
  const g = new Game(); g.begin();
  const plan = planFor(map);
  let frames = 0;
  while ((g.phase === 'prepare' || g.phase === 'wave') && frames < 30 * 60 * 60) {
    if (g.phase === 'prepare') { spend(g, plan, variant); g.startNextWave(false); }
    g.update(1 / 30);
    if (g.phase === 'wave' && frames % 15 === 0) castSkills(g);
    frames++;
  }
  return g;
}

const ids = process.argv[2].split(',');
const variants = (process.argv[3] || 'base,wide,wide2').split(',');
for (const id of ids) for (const v of variants) {
  const g = runLevel(id, v);
  const res = g.result || {};
  console.log(`${id.padEnd(12)} ${v.padEnd(5)} → ${g.phase==='victory'?'✓':'✗ '+g.phase} waves=${g.wave}/${MAPS[id].waves.length} lives=${g.lives} stars=${res.stars??'-'} leaks=${res.leaks??'-'} towers=${g.towers.length}`);
}
