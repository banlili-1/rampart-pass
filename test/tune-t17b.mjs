// T17b 临时调参脚本：内存中覆盖关卡 balance，扫参定位 sim 可过线区间（不入库）
import { Game, syncMap } from '../js/engine.js';
import { TOWERS, ENEMIES, MAPS, useMap, buildRoadPoints } from '../js/config.js';
import { buildPath } from '../js/path.js';

const TYPE_CYCLE_GROUND = ['arrow', 'mage', 'tesla', 'frost', 'barracks', 'artillery', 'support',
  'arrow', 'mage', 'artillery', 'tesla', 'frost', 'barracks', 'mage', 'arrow', 'support',
  'artillery', 'tesla', 'mage', 'frost'];
const BRANCH = { arrow: 'marksman', barracks: 'paladin', mage: 'arcane', artillery: 'heavy', frost: 'glacier', tesla: 'storm', support: 'drum' };

function planFor(map) {
  const path = buildPath(buildRoadPoints(map.anchors, map.swing, map.cornerR));
  // 与 sim.mjs 一致：按「路径覆盖时长」降序
  return map.slots
    .map((s) => {
      let cov = 0;
      for (const p of path.points) {
        const d2 = (p.x - s.x) * (p.x - s.x) + (p.y - s.y) * (p.y - s.y);
        if (d2 <= 3.6 * 3.6) cov += 0.2;
      }
      return { id: s.id, cov };
    })
    .sort((a, b) => b.cov - a.cov)
    .map((s, i) => [s.id, TYPE_CYCLE_GROUND[i % TYPE_CYCLE_GROUND.length]]);
}

function spend(g, plan) {
  let guard = 0;
  while (guard++ < 300) {
    const next = plan.find(([slot]) => !g.towerAt(slot));
    const n = g.towers.length;
    const buildCost = next ? TOWERS[next[1]].costs[0] : Infinity;
    const buildScore = next ? (n < 4 ? 2000 : n < 8 ? 900 : n < 12 ? 400 : 120) - buildCost / 2 : -Infinity;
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
function branchOf(t, plan) {
  if (t.type === 'arrow' && t.slotId !== plan[0]?.[0]) return 'repeater';
  return BRANCH[t.type];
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

function runLevel(id, verbose) {
  let seed = 0x9e3779b1 ^ [...id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 0);
  Math.random = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const map = MAPS[id];
  useMap(id);
  syncMap();
  const g = new Game();
  g.begin();
  const dt = 1 / 30;
  const plan = planFor(map);
  const log = [];
  let prevPhase = g.phase, waveStartLives = g.lives, frames = 0;
  while ((g.phase === 'prepare' || g.phase === 'wave') && frames < 30 * 60 * 60) {
    if (g.phase === 'prepare') { spend(g, plan); waveStartLives = g.lives; g.startNextWave(false); }
    g.update(dt);
    if (g.phase === 'wave' && frames % 15 === 0) castSkills(g);
    frames++;
    if (prevPhase === 'wave' && g.phase !== 'wave') log.push(`  W${String(g.wave).padStart(2)} lives=${String(g.lives).padStart(2)} lost=${waveStartLives - g.lives}`);
    prevPhase = g.phase;
  }
  const res = g.result || {};
  console.log(`${id} hpMult=${map.balance.hpMult} lateExtra=${map.balance.lateExtra} → ${g.phase === 'victory' ? '✓' : '✗ ' + g.phase} waves=${g.wave}/${map.waves.length} lives=${g.lives} stars=${res.stars ?? '-'} leaks=${res.leaks ?? '-'} towers=${g.towers.length} [${g.towers.map((t) => `${t.slotId}:${t.type}${t.level}`).join(' ')}]`);
  if (verbose || g.phase !== 'victory') console.log(log.join('\n'));
  return g;
}

const [id, mults] = [process.argv[2], process.argv[3] || ''];
for (const combo of mults.split(';').filter(Boolean)) {
  const [hp, late] = combo.split(',').map(Number);
  const b = MAPS[id].balance;
  const keep = { ...b };
  if (hp) b.hpMult = hp;
  if (late) b.lateExtra = late;
  runLevel(id, !!process.env.TUNE_VERBOSE);
  Object.assign(b, keep);
}
