// 平衡性验证：用统一 AI 在三张地图 × 各模式下完整模拟（Node 无头）
// 用法：node test/balance.mjs [地图id] [模式id] [局数]
import {
  MAPS, MAP_ORDER, MODES, MODE_ORDER, TOWERS, useMap, dailySeed,
} from '../js/config.js';
import { Game, syncMap, PATH } from '../js/engine.js';
import { posAtDist } from '../js/path.js';

const BUILD_PLAN = ['arrow', 'barracks', 'frost', 'arrow', 'mage', 'tesla', 'artillery', 'support', 'frost', 'mage', 'tesla', 'artillery', 'arrow', 'support', 'frost', 'mage', 'tesla', 'artillery', 'arrow', 'support'];
const BRANCH = { arrow: 'marksman', barracks: 'paladin', mage: 'arcane', artillery: 'heavy', frost: 'glacier', tesla: 'storm', support: 'drum' };

function rankSlots(map) {
  const pts = [];
  for (let d = 0; d < PATH.length; d += 0.2) pts.push(posAtDist(PATH, d));
  return map.slots.map((s) => {
    let cov = 0;
    for (const p of pts) if (Math.hypot(p.x - s.x, p.y - s.y) <= 3.4) cov += 0.2;
    return { id: s.id, y: s.y, cov };
  }).sort((a, b) => b.cov - a.cov);
}

function spend(g, rank, wave, slotCount) {
  let guard = 0;
  const cap = Math.min(slotCount, 5 + Math.floor(wave * 0.45));
  while (guard++ < 100) {
    // 1) 铺塔（未达上限时优先）
    if (g.towers.length < cap) {
      const free = rank.find((r) => !g.towerAt(r.id));
      const type = BUILD_PLAN[g.towers.length] || 'arrow';
      if (free && g.gold >= TOWERS[type].costs[0]) {
        if (g.build(free.id, type).ok) continue;
      }
    }
    // 2) 升级：优先低等级塔（先广后深），辅助塔略后
    let best = null;
    for (const t of g.towers) {
      if (t.level >= 4) continue;
      const cost = TOWERS[t.type].costs[t.level];
      if (g.gold < cost) continue;
      const pri = (t.type === 'support' ? 6 : 0) + t.level * 3 - (rank.find((r) => r.id === t.slotId).cov * 0.15);
      if (!best || pri < best.pri) best = { t, pri };
    }
    if (best) {
      const r = g.upgrade(best.t.slotId, best.t.level === 3 ? BRANCH[best.t.type] : undefined);
      if (r.ok) continue;
    }
    // 3) 兜底：金币够就再建一座
    const free = rank.find((r) => !g.towerAt(r.id));
    if (free) {
      const type = BUILD_PLAN[Math.min(BUILD_PLAN.length - 1, g.towers.length)] || 'arrow';
      if (g.gold >= TOWERS[type].costs[0]) {
        if (g.build(free.id, type).ok) continue;
      }
    }
    break;
  }
}

export function runOnce(mapId, modeId, opts = {}) {
  const map = useMap(mapId);
  syncMap();
  const g = new Game();
  g.setMode(modeId, { dailySeed: opts.dailySeed });
  g.begin();
  const rank = rankSlots(map);
  const dt = 1 / 30;
  const maxFrames = opts.maxFrames || (30 * 60 * 60);
  let frames = 0;
  let prevPhase = g.phase;
  const losses = [];
  let waveLives = g.lives;
  while ((g.phase === 'prepare' || g.phase === 'wave') && frames < maxFrames) {
    if (g.phase === 'prepare') {
      spend(g, rank, g.wave, map.slots.length);
      waveLives = g.lives;
      g.startNextWave(false);
    }
    g.update(dt);
    frames++;
    if (prevPhase === 'wave' && g.phase !== 'wave' && g.phase !== 'defeat') {
      losses.push([g.wave, waveLives - g.lives]);
    }
    prevPhase = g.phase;
  }
  const res = g.result || { victory: false, stars: 0, lives: g.lives, wave: g.wave, wavesCleared: g.wavesCleared };
  return {
    mapId, modeId, phase: g.phase, waves: g.wave, cleared: g.wavesCleared, lives: g.lives,
    gold: g.gold, kills: g.stats.kills, leaks: g.stats.leaks, stars: res.stars || 0,
    time: Math.round(g.totalTime), towers: g.towers.length, losses,
  };
}

// 直接运行时的汇总输出
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('test/balance.mjs')) {
  const aMap = process.argv[2];
  const aMode = process.argv[3];
  const runs = Number(process.argv[4] || 2);
  const maps = aMap ? [aMap] : MAP_ORDER;
  const modes = aMode ? [aMode] : ['normal', 'hard', 'iron', 'endless'];
  for (const mid of maps) {
    for (const md of modes) {
      if (!MODES[md]) continue;
      for (let r = 0; r < runs; r++) {
        const out = runOnce(mid, md, { dailySeed: dailySeed() });
        console.log(`${mid.padEnd(6)} ${md.padEnd(7)} run${r + 1}: ${out.phase.padEnd(7)} wave=${out.waves} cleared=${out.cleared} lives=${String(out.lives).padStart(2)} stars=${out.stars} gold=${out.gold} towers=${out.towers} t=${out.time}s | per-wave loss: ${out.losses.filter((x) => x[1] > 0).map((x) => `W${x[0]}-${x[1]}`).join(' ') || 'none'}`);
      }
    }
  }
}
