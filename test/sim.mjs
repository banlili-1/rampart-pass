// 无头模拟：逐关 AI 验证全部 12 关可通关性（普通难度，正常经济）
// 用法：node test/sim.mjs            → 跑全部关卡
//       node test/sim.mjs pass_night → 只跑指定关卡（可逗号分隔多个）
import { Game, getTowerTitle, syncMap } from '../js/engine.js';
import { TOWERS, ENEMIES, MAPS, MAP_ORDER, useMap } from '../js/config.js';
import { buildPath } from '../js/path.js';
import { buildRoadPoints } from '../js/config.js';

// 通用塔种循环：前 4 位全部可对空（arrow/mage/tesla/frost），保证空袭关前期不裸奔
const TYPE_CYCLE_GROUND = ['arrow', 'mage', 'tesla', 'frost', 'barracks', 'artillery', 'support',
  'arrow', 'mage', 'artillery', 'tesla', 'frost', 'barracks', 'mage', 'arrow', 'support',
  'artillery', 'tesla', 'mage', 'frost', 'venom', 'ballista'];
// 空袭关（飞行占比高）：几乎全程对空火力，仅留 1 座兵营处理地面杂兵
const TYPE_CYCLE_AIR = ['arrow', 'mage', 'tesla', 'frost', 'arrow', 'mage', 'tesla', 'barracks',
  'arrow', 'mage', 'tesla', 'frost', 'arrow', 'mage', 'tesla', 'support',
  'arrow', 'mage', 'tesla', 'frost', 'venom'];
const BRANCH = {
  arrow: 'marksman', barracks: 'paladin', mage: 'arcane', artillery: 'heavy',
  frost: 'glacier', tesla: 'storm', support: 'drum', venom: 'corrode', ballista: 'tyrant',
};

// 按地图塔位生成建造序：按「路径覆盖时长」降序（U 型弯 / 双排覆盖优先）；
// 塔种按关卡飞行敌人占比选择对空循环或地面循环
function planFor(map) {
  let flying = 0, total = 0;
  for (const w of map.waves) {
    for (const [type, count] of w.groups) {
      total += count;
      if (ENEMIES[type] && ENEMIES[type].flying) flying += count;
    }
  }
  // v0.10：仅当飞行敌人占绝对多数（≥45%，如空袭主题关）才切对空循环；
  // 中低飞行占比关一律走地面循环——前 4 位塔全可对空，且兵营第 5 位early拦截高速地面波（蜿蜒弯道依赖迎击线）
  const cycle = flying / Math.max(1, total) >= 0.45 ? TYPE_CYCLE_AIR : TYPE_CYCLE_GROUND;
  const path = buildPath(buildRoadPoints(map.anchors, map.swing, map.cornerR));
  const slots = map.slots
    .map((s) => {
      let cov = 0;
      for (const p of path.points) {
        const d2 = (p.x - s.x) * (p.x - s.x) + (p.y - s.y) * (p.y - s.y);
        if (d2 <= 3.6 * 3.6) cov += 0.2; // 每个采样点 ≈ 0.2 格路径
      }
      return { id: s.id, cov };
    })
    .sort((a, b) => b.cov - a.cov)
    .map((s) => s.id);
  return slots.map((slot, i) => [slot, cycle[i % cycle.length]]);
}

// 建造 vs 升级综合评分：先铺 8 座（对空广覆盖）→ 深度推满分支 → 再扩量
function spend(g, plan) {
  let guard = 0;
  while (guard++ < 300) {
    const next = plan.find(([slot]) => !g.towerAt(slot));
    const n = g.towers.length;
    const buildCost = next ? TOWERS[next[1]].costs[0] : Infinity;
    const buildScore = next
      ? (n < 4 ? 2000 : n < 8 ? 900 : n < 12 ? 400 : 120) - buildCost / 2
      : -Infinity;
    let up = null; let upScore = -Infinity;
    for (const t of g.towers) {
      if (t.level >= 4) continue;
      const cost = TOWERS[t.type].costs[t.level];
      if (g.gold < cost) continue;
      const score = 500 + t.level * 200 - cost / 2;
      if (score > upScore) { upScore = score; up = { t, score }; }
    }
    if (next && buildScore >= upScore && g.gold >= buildCost) {
      if (g.build(next[0], next[1]).ok) continue;
    }
    if (up) {
      const r = g.upgrade(up.t.slotId, up.t.level === 3 ? branchOf(up.t, plan) : undefined);
      if (r.ok) continue;
    }
    if (next && g.gold >= buildCost) {
      if (g.build(next[0], next[1]).ok) continue;
    }
    break;
  }
}

// 分支选择：第一座箭塔走神射手（单体爆发），第二座起走连弩（对空集群）；其余固定
function branchOf(t, plan) {
  if (t.type === 'arrow' && t.slotId !== plan[0]?.[0]) return 'repeater';
  return BRANCH[t.type];
}

// 主动技能：就绪即施放在最前方敌人身上（陨石 / 寒冰新星），增援落在路径中段
// T14：技能金币化后，AI 仅在金币大幅富余（>450）时放技能，避免挤占铺塔/升级资金；次数/费用由 castSkill 兜底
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

function runLevel(id) {
  // 引擎内暴击/眩晕/冻结依赖 Math.random —— 这里替换为固定种子 PRNG，保证逐关结果可复现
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
  let prevPhase = g.phase;
  let frames = 0;
  let waveStartLives = g.lives;

  while ((g.phase === 'prepare' || g.phase === 'wave') && frames < 30 * 60 * 60) {
    if (g.phase === 'prepare') {
      spend(g, plan);
      waveStartLives = g.lives;
      g.startNextWave(false);
    }
    g.update(dt);
    if (g.phase === 'wave' && frames % 15 === 0) castSkills(g);
    frames++;
    if (prevPhase === 'wave' && g.phase !== 'wave') {
      log.push(`  W${String(g.wave).padStart(2)} lives=${String(g.lives).padStart(2)} lost=${waveStartLives - g.lives} gold=${String(g.gold).padStart(4)} towers=${g.towers.length}`);
    }
    prevPhase = g.phase;
  }
  return { g, log, frames };
}

const only = (process.argv[2] || '').split(',').map((s) => s.trim()).filter(Boolean);
const ids = only.length ? only : MAP_ORDER;
const rows = [];
let failed = 0;

for (const id of ids) {
  const { g, log, frames } = runLevel(id);
  const map = MAPS[id];
  const res = g.result || {};
  const ok = g.phase === 'victory';
  const waves = map.waves.length;
  const row = `${ok ? '✓' : '✗'} ${id.padEnd(14)} waves=${String(g.wave).padStart(2)}/${waves} lives=${String(g.lives).padStart(2)} stars=${res.stars ?? '-'} kills=${String(res.kills ?? '-').padStart(4)} leaks=${String(res.leaks ?? '-').padStart(3)} towers=${g.towers.length} time=${Math.round(g.totalTime)}s frames=${frames}`;
  rows.push(row);
  if (process.env.SIM_VERBOSE || !ok) {
    rows.push(...log.map((l) => '    ' + l));
    if (!ok) rows.push(`    phase=${g.phase} towers: ${g.towers.map((t) => `${t.slotId}:${getTowerTitle(t)}(${t.level})`).join(', ')}`);
  }
  if (!ok) failed++;
}

console.log('=== 逐关 AI 验证（普通难度 · 正常经济）===');
console.log(rows.join('\n'));
const passN = ids.length - failed;
console.log(`=== 结果：${passN}/${ids.length} 关 victory ===`);
if (failed) process.exitCode = 1;
