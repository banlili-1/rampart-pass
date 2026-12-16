// T24：进行中对局快照（exportState / importState）探针
// 覆盖：中途快照 → 新 Game 实例恢复 → 字段全等 + 引用重建 + 恢复后并行推进逐帧等价；
//       非法/损坏/版本不符快照返回 false 且不改动当前状态；hard/iron/endless/daily 模式往返；
//       skillUses=Infinity 往返；地图上下文不匹配拒绝。
import { Game, syncMap, SAVE_SCHEMA, PATH } from '../js/engine.js';
import {
  useMap, SLOTS, TOWERS, ENEMIES, MODES, MAPS, SKILLS, HERO, HERO_GROWTH, HERO_SKILL, DAILY_WAVES,
  TOTAL_WAVES, dailyMapId, dailySeed,
} from '../js/config.js';

let fails = 0;
const ok = (c, m) => { if (c) console.log('  ✓ ' + m); else { fails++; console.log('  ✗ ' + m); } };
const J = (o) => JSON.stringify(o);
const clone = (o) => JSON.parse(JSON.stringify(o));
const dt = 1 / 30;

// 固定种子 PRNG，可回放：同一状态的两个实例在每帧消费完全相同的随机序列
let rngState = 1;
const origRandom = Math.random;
Math.random = () => {
  rngState = (rngState + 0x6D2B79F5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const resetRng = (s) => { rngState = s >>> 0; };

function setup(mapId, modeId = 'normal', dailySeedVal = null) {
  useMap(mapId); syncMap();
  const g = new Game();
  g.modeId = modeId;
  g.dailySeedVal = dailySeedVal;
  g.reset();
  g.begin();
  return g;
}

// ============ 1. 中途对局快照 → 新实例恢复 ============
console.log('[1] 中途对局快照 / 恢复（pass · normal · 波次进行中）');
resetRng(0xC0FFEE);
const g1 = setup('pass', 'normal');
g1.gold = 5000;
// 铺多种塔并升级出分支（覆盖：兵营士兵/圣骑士光环、炮塔火油、法师灼烧、冰霜减速、电塔眩晕）
const plan = [
  ['A', 'barracks'], ['B', 'arrow'], ['C', 'mage'], ['D', 'artillery'], ['E', 'frost'], ['F', 'tesla'],
];
let setupOk = true;
for (const [sid, type] of plan) {
  const r = g1.build(sid, type);
  if (!r.ok) { setupOk = false; console.log('    build fail', sid, type, r.error); }
}
const up = (slot, branch) => { const r = g1.upgrade(slot, branch); if (!r.ok) { setupOk = false; console.log('    upgrade fail', slot, branch, r.error); } };
up('B'); up('B'); up('B', 'marksman');
up('A'); up('A'); up('A', 'paladin');
up('C'); up('C'); up('C', 'pyro');
up('D'); up('D'); up('D', 'oil');
up('F'); up('F'); up('F', 'storm');
ok(setupOk && g1.towers.length === 6, `建塔/升级完成（${g1.towers.length} 塔，含 4 级分支：paladin/marksman/pyro/oil/storm）`);
ok(g1.towers.find((t) => t.slotId === 'A').soldiers.length === TOWERS.barracks.branches.paladin.stats.soldierCount && TOWERS.barracks.branches.paladin.stats.soldierCount === 6, `兵营 A（圣骑士 L4）拥有 ${TOWERS.barracks.branches.paladin.stats.soldierCount} 名士兵引用（T28：每级 +1）`);
g1.gold = 2500;

// 操作脚本驱动到「波次进行中 + 多敌 + 士兵接敌 + 已提前出波」的帧后快照
let snapFrame = -1;
let loopFlags = null;
let earlyAt = -100;
let xpGiven = false;
for (let f = 0; f < 30 * 300; f++) {
  if (g1.phase === 'victory' || g1.phase === 'defeat') break;
  if (g1.phase === 'prepare') g1.startNextWave(false);
  const alive = g1.enemies.filter((e) => !e.dead && !e.leaked);
  if (f > 10 && f % 3 === 0) {
    const front = alive.length ? alive.reduce((a, b) => (b.dist > a.dist ? b : a)) : null;
    if (front && g1.wave >= 2 && g1.wave <= 4) {
      if ((g1.skillCd.meteor || 0) <= 0.001 && g1.skillUses.meteor > 0 && g1.gold >= SKILLS.meteor.goldCost) g1.castSkill('meteor', front.x, front.y);
      if ((g1.skillCd.frostnova || 0) <= 0.001 && g1.skillUses.frostnova > 0 && g1.gold >= SKILLS.frostnova.goldCost) g1.castSkill('frostnova', front.x, front.y);
    }
    if (g1.hero.alive && front && f % 30 === 0) g1.heroMoveTo(front.x, front.y);
    // 第 5 波（盾卫 6 + 民兵 6，抗打且量大）敌人全部入场后提前召唤第 6 波（制造 deferredWaveReward / earlyKillActive / earlyCalls）
    // T28：兵营每级 +1（圣骑士 6 名）后第 5 波清场更快，原 `enemies.length >= 3` 触发条件可能错过全部入场瞬间；
    // 改为「本波全部入场且仍有存活敌人」即提前召唤第 6 波（后续多敌/接敌状态由第 6 波入场补齐）
    if (g1.phase === 'wave' && g1.wave === 5 && g1.spawnPtr >= g1.spawnQueue.length && g1.enemies.some((e) => !e.dead && !e.leaked)) {
      if (g1.startNextWave(true).ok) earlyAt = f;
    }
  }
  if (!xpGiven && f > 200 && g1.hero.level < 2) { g1.heroGainXp(25); xpGiven = true; }
  if (g1.gold > 3000) g1.gold = 3000;
  g1.update(dt);

  const t = g1.time;
  const al = g1.enemies.filter((e) => !e.dead && !e.leaked);
  const engagedNow = al.some((e) => e.engagedBy) && g1.soldiers.some((s) => s.engagedEnemy);
  const fl = {
    enemies3: al.length >= 3, engaged: engagedNow, wave4: g1.wave >= 4, early: g1.earlyCalls >= 1 && g1.deferredWaveReward > 0,
    earlyActive: g1.earlyKillActive && (f - earlyAt) <= 45, midWave: g1.spawnPtr > 0 && g1.spawnPtr < g1.spawnQueue.length,
    towerCd: g1.towers.some((tw) => tw.cd > 0), heroLv: g1.hero.level >= 2, skills: g1.skillsUsed >= 2,
  };
  if (g1.phase === 'wave' && fl.enemies3 && fl.engaged && fl.wave4 && fl.early) {
    // 优先在提前出波赏金窗口内（earlyKillActive）且仍在刷怪时定格
    if (fl.earlyActive && fl.midWave) { snapFrame = f; loopFlags = fl; break; }
    if (snapFrame < 0) { snapFrame = f; loopFlags = fl; }
  }
  if (snapFrame >= 0 && (f - snapFrame) > 60) break;
  if (g1.phase === 'wave' && g1.wave >= 9) { if (snapFrame < 0) { snapFrame = f; loopFlags = fl; } break; }
}
console.log(`    快照帧=${snapFrame} wave=${g1.wave} phase=${g1.phase} 循环条件=${J(loopFlags)}`);
ok(g1.phase === 'wave' && g1.wave >= 3, `快照处于波次进行中（wave=${g1.wave} phase=${g1.phase}）`);
ok(g1.towers.length === 6 && g1.towers.some((t) => t.level === 4 && t.branch === 'oil'), '快照含多塔与 4 级分支');
ok(g1.enemies.filter((e) => !e.dead && !e.leaked).length >= 3, `快照含多敌（${g1.enemies.length}）`);
ok(g1.earlyCalls >= 1 && g1.deferredWaveReward > 0, `快照含提前出波状态（earlyCalls=${g1.earlyCalls} deferredWaveReward=${g1.deferredWaveReward} earlyKillActive=${g1.earlyKillActive}）`);

// —— 快照前状态富集（确定性补齐各种状态计时，确保恢复后所有行为字段都被覆盖）——
// 骑士：护盾/等级/目标/前摇/移动指令；技能次数与冷却
g1.hero.shieldUntil = g1.time + 2.4;
g1.heroCd.shieldwall = 12.5;
if (g1.hero.level < 2) g1.heroGainXp(25);
g1.skillCd.meteor = 17.25;
g1.castSkill('reinforce', PATH.points[Math.min(6, PATH.points.length - 1)].x, PATH.points[Math.min(6, PATH.points.length - 1)].y);

// 注入覆盖各类特殊状态字段的敌人（治疗/加速/召唤阈值/眩晕/减速/灼烧/嘲讽/受击闪光/最后命中来源）
const sp = (type, dist, hpFrac) => { const e = g1.spawnEnemy(type, { dist, hpScale: 1.15 }); if (hpFrac != null) e.hp = Math.round(e.maxHp * hpFrac); return e; };
const ePriest = sp('priest', 14, 0.55); ePriest.healTimer = 0.37; ePriest.meleeTimer = 0.42; ePriest.lastHit = g1.time - 0.3;
const eShaman = sp('shaman', 4, 0.8); eShaman.hasteTimer = 0.21; eShaman.hasteUntil = g1.time + 2.5; eShaman.hasteSpeed = 0.3; eShaman.hasteDmg = 0.25;
const eIdol = sp('idol', 18, 0.5); eIdol.summonIdx = 1;
const eShield = sp('shield', 7, 0.9); eShield.stunUntil = g1.time + 1.7; eShield.flash = 0.08; eShield.lastHitSource = 'hero';
const eCav = sp('cavalry', 9, 0.7); eCav.slowUntil = g1.time + 2.2; eCav.slowFactor = 0.36; eCav.tauntUntil = g1.time + 1.1; eCav.burn.push({ dps: 10.5, remaining: 1.2 }, { dps: 21, remaining: 0.4 });
const eFly = sp('flyer', 11, 0.65); eFly.hasteUntil = g1.time + 1.4; eFly.hasteSpeed = 0.2; eFly.hasteDmg = 0.15;
// 保证 references 覆盖：在途炮弹（火油）+ 火油区 + 在途剑气（锁定一名地面敌人）+ 骑士前摇/追击/移动指令
g1.projectiles.push({ x0: 10, y0: 5, x1: 11, y1: 5.5, t: 0.1, ttl: 0.6, splash: 1.4, damage: 110, oil: true, zoneDps: 44, zoneDuration: 4, zoneRadius: 1.6, kind: 'oil' });
g1.zones.push({ x: 11, y: 5.5, r: 1.6, remaining: 3.2, dps: 44 });
const hwTgt = g1.enemies.find((e) => !e.dead && !e.leaked && !e.def.flying && !e.guard);
g1.heroWaves.push({ x: g1.hero.x, y: g1.hero.y - 0.2, target: hwTgt, lastX: hwTgt.x, lastY: hwTgt.y, speed: HERO.waveSpeed, ttl: 1.5, kind: 'heroWave', face: 1, vx: 0, vy: 0, expired: false });
g1.hero.windupTarget = hwTgt; g1.hero.windupT = 0.12; g1.hero.windupMax = HERO.windup; g1.hero.target = hwTgt; g1.hero.moveTarget = { x: 12, y: 6 }; g1.hero.atkTimer = 0.4;

const snap = g1.exportState();
// 覆盖断言
ok(!!snap.hero.windupTarget && snap.hero.windupT === 0.12, '快照含 hero.windupTarget 引用（id）与 windupT');
ok(snap.heroWaves.length >= 1 && snap.heroWaves[0].target === hwTgt.id, '快照含在途剑气及其目标 id');
ok(snap.projectiles.length >= 1 && snap.zones.length >= 1, `快照含在途炮弹(${snap.projectiles.length})与火油区(${snap.zones.length})`);
ok(snap.soldiers.some((s) => s.guard && s.life > 0) && snap.guards === undefined, '快照含民兵 guard（带 life）');
ok(snap.enemies.some((e) => e.engagedBy != null), '快照含敌人 engagedBy 士兵 id');
ok(snap.enemies.some((e) => e.burn.length >= 2) && snap.enemies.some((e) => e.slowUntil > 0 && e.slowFactor > 0), '快照含灼烧层与减速状态');
ok(snap.enemies.some((e) => e.stunUntil > 0) && snap.enemies.some((e) => e.tauntUntil > 0), '快照含眩晕/嘲讽计时');
ok(snap.enemies.some((e) => e.type === 'priest' && e.healTimer === 0.37) && snap.enemies.some((e) => e.type === 'shaman' && e.hasteTimer === 0.21), '快照含祭司 healTimer / 萨满 hasteTimer 等杂项计时');
ok(snap.enemies.some((e) => e.type === 'idol' && e.summonIdx === 1), '快照含 Boss 召唤进度 summonIdx');
ok(snap.enemies.some((e) => e.type === 'flyer' && e.hasteUntil > 0 && e.hasteSpeed === 0.2), '快照含飞行敌人加速状态');
ok(snap.earlyCalls >= 1 && snap.deferredWaveReward > 0, `快照含提前出波状态（earlyCalls=${snap.earlyCalls} deferred=${snap.deferredWaveReward} earlyKillActive=${snap.earlyKillActive}）`);
ok(snap.skillUses.meteor < SKILLS.meteor.usesPerRound && snap.skillCd.meteor === 17.25 && snap.buildCounts.barracks === 1, '快照含技能次数/冷却/建塔计数');
ok(J(clone(snap)) === J(snap), '快照可 JSON 往返且稳定（无 undefined/NaN/Infinity 泄漏）');

// 新实例恢复（模拟真实流程：先 useMap + syncMap 建立上下文，再 importState 就地恢复）
const snapJson = J(snap);
useMap('pass'); syncMap();
const g2 = new Game();
const imp = g2.importState(JSON.parse(snapJson));
ok(imp === true, 'importState 返回 true');
ok(J(g2.exportState()) === snapJson, '恢复后 exportState 与原始快照深度全等（全部标量/计时/计数/实体字段）');
ok(g2.paused === false && g2.speed === g1.speed, `恢复后 speed=${g2.speed} paused=${g2.paused}`);
ok(g2.mode === MODES.normal && g2.modeId === 'normal' && g2._bossHpMult === g1._bossHpMult, 'mode / _bossHpMult 派生上下文恢复');
ok(g2.effects.length === 0, 'effects 不存档（恢复后为空，纯视觉可丢弃）');

// 引用重建（对象身份）
const enemiesSet = new Set(g2.enemies), soldiersSet = new Set(g2.soldiers), towersSet = new Set(g2.towers);
let refOk = true; let refWhy = '';
const chk = (c, why) => { if (!c) { refOk = false; if (!refWhy) refWhy = why; } };
for (const e of g2.enemies) {
  chk(e.def === ENEMIES[e.type], 'enemy.def 查表还原');
  chk(e.engagedBy === null || soldiersSet.has(e.engagedBy), 'enemy.engagedBy ∈ soldiers');
  if (e.engagedBy) chk(e.engagedBy.engagedEnemy === e, 'enemy.engagedBy ↔ soldier.engagedEnemy 互锁');
}
for (const s of g2.soldiers) {
  chk(s.engagedEnemy === null || enemiesSet.has(s.engagedEnemy), 'soldier.engagedEnemy ∈ enemies');
  chk(s.target === null || enemiesSet.has(s.target), 'soldier.target ∈ enemies');
  if (s.guard) chk(s.tower === null && g2.guards.includes(s), 'guard: tower=null 且 ∈ guards');
  else chk(towersSet.has(s.tower) && s.tower.soldiers.includes(s), '士兵.tower ∈ towers 且 tower.soldiers 含该士兵');
}
for (const t of g2.towers) {
  if (t.type === 'barracks') {
    const expN = t.level >= 4 ? TOWERS.barracks.branches[t.branch].stats.soldierCount : TOWERS.barracks.levels[t.level - 1].soldierCount;
    chk(Array.isArray(t.soldiers) && t.soldiers.length === expN, '兵营 soldiers 数组重建（数量与恢复后的等级一致）');
    for (const s of t.soldiers) chk(s.tower === t && !s.guard, 'tower.soldiers 归属一致');
  } else chk(t.soldiers === undefined, '非兵营无 soldiers 字段');
}
for (const w of g2.heroWaves) chk(w.target === null || enemiesSet.has(w.target), 'heroWave.target ∈ enemies');
chk(g2.hero.target === null || enemiesSet.has(g2.hero.target), 'hero.target ∈ enemies');
chk(g2.hero.windupTarget === null || enemiesSet.has(g2.hero.windupTarget), 'hero.windupTarget ∈ enemies');
chk(g2.hero.windupTarget && g2.hero.windupTarget.id === hwTgt.id, 'hero.windupTarget 指向正确敌人');
chk(g2.hero.moveTarget && g2.hero.moveTarget.x === 12 && g2.hero.moveTarget.y === 6, 'hero.moveTarget 还原（非共享引用）');
ok(refOk, `引用重建全部正确（id→对象，def 查表）${refWhy ? ' · ' + refWhy : ''}`);
ok(g2.hero.moveTarget !== g1.hero.moveTarget && g2.towers !== g1.towers, '恢复对象均为新实例（不共享引用）');

// 恢复后并行推进逐帧等价（同 RNG 序列 → 结果逐帧 bit 级一致）
let parallelOk = true; let diffAt = -1; let frameErr = '';
try {
  for (let i = 0; i < 300; i++) {
    resetRng(0x51F15E + i);
    g1.update(dt);
    resetRng(0x51F15E + i);
    g2.update(dt);
    if (J(g1.exportState()) !== J(g2.exportState())) { parallelOk = false; diffAt = i; break; }
  }
} catch (e) { parallelOk = false; frameErr = String(e && e.stack || e); }
ok(parallelOk, `恢复后并行推进 300 帧（10s）逐帧状态全等${parallelOk ? '' : ` · 首异帧 ${diffAt} ${frameErr.slice(0, 200)}`}`);
ok(g2.phase === 'wave' || g2.phase === 'prepare' || g2.phase === 'victory' || g2.phase === 'defeat', `恢复后 update 不抛错（300 帧后 phase=${g2.phase} wave=${g2.wave} lives=${g2.lives} gold=${g2.gold} kills=${g2.stats.kills}）`);
// 继续推进直到本波清场或结算，验证后续波次生成（每日/无尽种子）不回归
let endOk = true; let endErr = '';
try {
  // T28：不改逻辑、不花金币续推到终局（6 圣骑士更耐打 → 波次推进到终局帧数略增，帧预算 400s→900s）
  for (let i = 0; i < 30 * 900 && (g2.phase === 'prepare' || g2.phase === 'wave'); i++) g2.update(dt);
} catch (e) { endOk = false; endErr = String(e && e.message || e); }
ok(endOk && (g2.phase === 'prepare' || g2.phase === 'victory' || g2.phase === 'defeat'), `恢复后可持续推进至阶段结束（phase=${g2.phase} wave=${g2.wave}${endErr ? ' ' + endErr : ''}）`);

// ============ 2. 非法 / 损坏 / 版本不符快照：拒绝且不改动状态 ============
console.log('[2] 非法 / 损坏 / 版本不符快照校验');
resetRng(4242);
const g3 = setup('pass', 'normal');
g3.gold = 500;
g3.build('C', 'arrow'); g3.build('D', 'barracks'); g3.startNextWave(false);
for (let i = 0; i < 90; i++) g3.update(dt);
const before3 = J(g3.exportState());
ok(g3.phase === 'wave' && g3.enemies.length > 0, `测试基线对局（wave=${g3.wave} enemies=${g3.enemies.length}）`);

const bads = [];
const add = (name, v) => bads.push([name, v]);
add('null', null); add('undefined', undefined); add('number', 42); add('string', 'garbage'); add('array', []);
add('空对象', {});
add('schema=0', { ...clone(snap), schema: 0 });
add('schema=2（未来版本）', { ...clone(snap), schema: 2 });
add('schema 缺失', (() => { const c = clone(snap); delete c.schema; return c; })());
add('mapId 不存在', { ...clone(snap), mapId: 'no_such_map' });
add('modeId 不存在', { ...clone(snap), modeId: 'no_such_mode' });
add('phase=menu', { ...clone(snap), phase: 'menu' });
add('phase=victory', { ...clone(snap), phase: 'victory' });
add('phase=defeat', { ...clone(snap), phase: 'defeat' });
add('lives=0', { ...clone(snap), lives: 0 });
add('gold<0', { ...clone(snap), gold: -1 });
add('wave=-1', { ...clone(snap), wave: -1 });
add('wave 小数', { ...clone(snap), wave: 2.5 });
add('wave=999', { ...clone(snap), wave: 999 });
add('wave 超出当前关卡总波数（mode=iron）', { ...clone(snap), modeId: 'iron', wave: TOTAL_WAVES + 1 });
add('wave 超出每日总波数（mode=daily）', { ...clone(snap), modeId: 'daily', wave: DAILY_WAVES + 1 });
add('wave=0 但 phase=wave', { ...clone(snap), phase: 'wave', wave: 0 });
add('gold 字符串', { ...clone(snap), gold: '100' });
add('gold NaN', { ...clone(snap), gold: NaN });
add('time 缺失', (() => { const c = clone(snap); delete c.time; return c; })());
add('prepareTimer=Infinity', { ...clone(snap), prepareTimer: Infinity });
add('stats 缺失', (() => { const c = clone(snap); delete c.stats; return c; })());
add('stats.kills 非数', { ...clone(snap), stats: { kills: 'x', leaks: 0, damage: 0 } });
add('enemies 非数组', { ...clone(snap), enemies: {} });
add('enemies 含 null', { ...clone(snap), enemies: [null] });
add('enemies 未知类型', { ...clone(snap), enemies: [{ ...clone(snap.enemies[0]), id: 9001, type: 'not_a_type' }] });
add('enemies 重复 id', (() => { const c = clone(snap); c.enemies = [clone(c.enemies[0]), clone(c.enemies[0])]; return c; })());
add('towers 非数组', { ...clone(snap), towers: 'x' });
add('tower 非法塔位', (() => { const c = clone(snap); c.towers = [{ id: 1, slotId: 'ZZ', type: 'arrow', level: 1, branch: null, cd: 0, invested: 70, rally: null, soldierIds: null }]; c.soldiers = []; return c; })());
add('tower 未知塔种', (() => { const c = clone(snap); c.towers = [{ id: 1, slotId: 'A', type: 'laser', level: 1, branch: null, cd: 0, invested: 70, rally: null, soldierIds: null }]; c.soldiers = []; return c; })());
add('tower Lv4 缺分支', (() => {
  const c = clone(snap);
  c.towers = [{ id: 1, slotId: 'A', type: 'arrow', level: 4, branch: null, cd: 0, invested: 360, rally: null, soldierIds: null }];
  c.soldiers = []; c.guards = []; return c;
})());
add('tower Lv4 分支不存在', (() => {
  const c = clone(snap);
  c.towers = [{ id: 1, slotId: 'A', type: 'arrow', level: 4, branch: 'paladin', cd: 0, invested: 360, rally: null, soldierIds: null }];
  c.soldiers = []; return c;
})());
add('soldiers 非数组', { ...clone(snap), soldiers: null });
add('soldier 孤儿（无塔正规兵）', (() => {
  const c = clone(snap);
  c.soldiers = [{ id: 5000, guard: false, towerId: null, idx: 0, homeX: 1, homeY: 1, x: 1, y: 1, hp: 10, maxHp: 10, dmg: 1, cd: 1, atkTimer: 0, alive: true, respawn: 0, engagedEnemy: null, target: null, retargetT: 0, life: null }];
  c.towers = c.towers.filter((t) => t.type !== 'barracks'); return c;
})());
add('soldier towerId 不存在', (() => {
  const c = clone(snap);
  c.soldiers = [{ id: 5001, guard: true, towerId: 987654, idx: 0, homeX: 1, homeY: 1, x: 1, y: 1, hp: 10, maxHp: 10, dmg: 1, cd: 1, atkTimer: 0, alive: true, respawn: 0, engagedEnemy: null, target: null, retargetT: 0, life: 5 }];
  return c;
})());
add('projectiles 含 null', { ...clone(snap), projectiles: [null] });
add('zones 含坏项', { ...clone(snap), zones: [{ x: 'a' }] });
add('heroWaves 含坏项', { ...clone(snap), heroWaves: [7] });
add('spawnQueue 未知敌人', { ...clone(snap), spawnQueue: [{ t: 0, type: 'ufo', hpScale: 1 }] });
add('spawnQueue hpScale 缺失', { ...clone(snap), spawnQueue: [{ t: 0, type: 'militia' }] });
add('skillCd 缺失', (() => { const c = clone(snap); delete c.skillCd; return c; })());
add('skillUses=null', { ...clone(snap), skillUses: null });
add('hero 缺失', (() => { const c = clone(snap); delete c.hero; return c; })());
add('hero.hp 非数', { ...clone(snap), hero: { ...clone(snap.hero), hp: 'x' } });
add('hero.maxHp=0', { ...clone(snap), hero: { ...clone(snap.hero), maxHp: 0 } });
add('hero.level 缺失', (() => { const c = clone(snap); delete c.hero.level; return c; })());
add('enemy.x 为对象（污染）后仍可安全净化或拒绝', null); // 占位：不适用严格拒绝（数值字段容错净化），跳过
bads.pop();

let allRejected = true;
for (const [name, bad] of bads) {
  let r = true;
  try { r = g3.importState(bad); } catch (e) { r = 'THROW:' + e.message; }
  if (r !== false) { allRejected = false; console.log('    ✗ 未被拒绝:', name, '→', r); }
}
ok(allRejected, `${bads.length} 种非法/损坏/版本不符快照全部返回 false`);
ok(J(g3.exportState()) === before3, '全部失败导入后当前对局状态未被改动（字节级一致）');

// 地图上下文不匹配：ACTIVE_MAP 与快照 mapId 不一致 → 拒绝且不改状态
useMap('meadow'); syncMap();
const gWrongCtx = new Game();
gWrongCtx.begin();
const ctxBefore = J(gWrongCtx.exportState());
const rWrong = gWrongCtx.importState(clone(snap));
ok(rWrong === false && J(gWrongCtx.exportState()) === ctxBefore, '上下文地图不匹配（meadow 上下文导入 pass 快照）→ false 且不改状态');
// 切回匹配上下文后可正常导入（同一快照）
useMap('pass'); syncMap();
const gBack = new Game();
ok(gBack.importState(clone(snap)) === true && J(gBack.exportState()) === snapJson, '切回匹配地图上下文后同一快照导入成功且全等');

// ============ 3. skillUses=Infinity 往返 ============
console.log('[3] skillUses=Infinity 往返 / 边界');
{
  const c = clone(snap);
  c.skillUses.meteor = null;       // null ↔ Infinity
  c.skillUses.frostnova = 0;       // 0 次保留
  c.skillUses.reinforce = 1;
  c.skillCd.meteor = 12.5;
  const gc = setup('pass', 'normal');
  const r = gc.importState(c);
  ok(r === true && gc.skillUses.meteor === Infinity && gc.skillUses.frostnova === 0 && gc.skillUses.reinforce === 1, 'skillUses null→Infinity、0/有限次数原样还原');
  const re = gc.exportState();
  ok(re.skillUses.meteor === null && re.skillUses.frostnova === 0 && re.skillCd.meteor === 12.5, '再次导出：Infinity→null、冷却值保持');
  gc.gold = 9999; gc.skillCd.meteor = 0;
  const cast = gc.castSkill('meteor', 10, 5);
  ok(cast.ok && gc.skillUses.meteor === Infinity, '恢复后不限次技能可继续施放且次数保持 Infinity');
  gc.skillCd.meteor = 0; gc.skillUses.frostnova = 0;
  ok(gc.castSkill('frostnova', 10, 5).ok === false, '恢复后 0 次技能仍被拒绝');
}
// 缺失的 skillUses 键回落配置默认次数（容错）
{
  const c = clone(snap); delete c.skillUses.reinforce;
  const gc = setup('pass', 'normal');
  ok(gc.importState(c) === true && gc.skillUses.reinforce === SKILLS.reinforce.usesPerRound, '缺失 skillUses 键回落 usesPerRound 默认值');
}

// ============ 4. 各模式往返（hard / iron / endless / daily） ============
console.log('[4] 模式往返（hard / iron / endless / daily）');
function driveToWave(g, targetWave, maxFrames = 30 * 900) {
  for (let f = 0; f < maxFrames; f++) {
    if (g.phase === 'victory' || g.phase === 'defeat') return false;
    if (g.phase === 'prepare') {
      // 自动补塔：用现有金币在空位建造（保证能推进到目标波）
      const order = ['arrow', 'mage', 'barracks', 'frost', 'tesla', 'artillery', 'support', 'arrow', 'mage', 'tesla'];
      for (const slot of SLOTS) {
        if (g.towerAt(slot.id)) continue;
        const type = order[g.towers.length % order.length];
        if (g.build(slot.id, type).ok) break;
      }
      for (const tw of g.towers) {
        if (tw.level >= 4) continue;
        if (tw.level === 3) { if (g.upgrade(tw.slotId, Object.keys(TOWERS[tw.type].branches)[0]).ok) break; }
        else if (g.upgrade(tw.slotId).ok) break;
      }
      g.startNextWave(false);
    }
    g.update(dt);
    if (g.phase === 'wave' && g.wave === targetWave && g.enemies.length >= 1 && g.time > 0) return true;
  }
  return false;
}

function roundTrip(g, label, compareFrames = 150) {
  const s = g.exportState();
  const json = J(s);
  // 以全新地图上下文 + 全新 Game 恢复
  useMap(s.mapId); syncMap();
  const g2 = new Game();
  g2.reset(); // 故意置为菜单态，importState 应就地覆盖
  const r = g2.importState(JSON.parse(json));
  ok(r === true, `${label}: 导入成功`);
  ok(J(g2.exportState()) === json, `${label}: 恢复后 exportState 全等`);
  ok(g2.modeId === g.modeId && g2.mode === MODES[g.modeId] && g2.dailySeedVal === g.dailySeedVal, `${label}: modeId/dailySeedVal/mode 还原（${g2.modeId}, seed=${g2.dailySeedVal}）`);
  ok(g2.waveCount() === g.waveCount() && J(g2.getWaveGroups(g.wave + 1)) === J(g.getWaveGroups(g.wave + 1)), `${label}: waveCount=${g2.waveCount()} 与下一波编组一致`);
  let same = true; let diffAt = -1;
  try {
    for (let i = 0; i < compareFrames; i++) {
      resetRng(0x9E37 + i * 7919);
      g.update(dt);
      resetRng(0x9E37 + i * 7919);
      g2.update(dt);
      if (J(g.exportState()) !== J(g2.exportState())) { same = false; diffAt = i; break; }
    }
  } catch (e) { same = false; diffAt = 'EX:' + e.message; }
  ok(same, `${label}: 恢复后并行推进 ${compareFrames} 帧逐帧全等${same ? '' : '（首异 ' + diffAt + '）'}`);
  return g2;
}

// hard（正常战役关 pass_dusk）
{
  resetRng(101);
  const g = setup('pass_dusk', 'hard');
  g.gold = 1200;
  const built = driveToWave(g, 4);
  ok(built && g.phase === 'wave' && g.wave === 4, `hard: 推进到第 4 波进行中（phase=${g.phase} wave=${g.wave} lives=${g.lives}）`);
  roundTrip(g, 'hard');
}
// iron（1 命，禁止出售）
{
  resetRng(202);
  const g = setup('pass', 'iron');
  g.gold = 2000;
  for (const [sid, type] of [['A', 'arrow'], ['B', 'arrow'], ['C', 'mage'], ['D', 'barracks'], ['E', 'frost'], ['F', 'tesla']]) g.build(sid, type);
  g.upgrade('A'); g.upgrade('A'); g.upgrade('A', 'marksman');
  const built = driveToWave(g, 2);
  ok(built && g.phase === 'wave' && g.wave === 2 && g.lives === 1, `iron: 推进到第 2 波进行中（phase=${g.phase} lives=${g.lives}）`);
  ok(g.sell('A').ok === false, 'iron: noSell 语义保持');
  roundTrip(g, 'iron');
}
// endless（Infinity 波数；第 12 波含 Boss）
{
  resetRng(303);
  const g = setup('canyon', 'endless');
  g.gold = 2500;
  const okDrive = driveToWave(g, 12, 30 * 1800);
  ok(okDrive && g.wave === 12 && g.waveCount() === Infinity, `endless: 推进到第 12 波（phase=${g.phase} wave=${g.wave} waveCount=${g.waveCount()}）`);
  ok(!Number.isFinite(g.waveCount()), 'endless: waveCount 为 Infinity');
  const g2 = roundTrip(g, 'endless');
  ok(g2.waveCount() === Infinity && g2.getWaveGroups(13).length > 0 && g2.getWaveGroups(20).length > 0, 'endless: 恢复后后续无尽波次生成正常（13/20 波）');
}
// daily（固定种子 + 轮换地图；用非今天的种子模拟跨天恢复）
{
  resetRng(404);
  const seedVal = 20251231;
  const mapId = dailyMapId(seedVal);
  const g = setup(mapId, 'daily', seedVal);
  g.gold = 1800;
  const okDrive = driveToWave(g, 3, 30 * 1200);
  ok(okDrive && g.wave === 3 && g.dailySeedVal === seedVal, `daily: 推进到第 3 波（map=${mapId} phase=${g.phase} wave=${g.wave}）`);
  const g2 = roundTrip(g, 'daily');
  ok(g2.dailySeedVal === seedVal && J(g2.getWaveGroups(4)) === J(g.getWaveGroups(4)), 'daily: 恢复后 dailySeedVal 保留，后续波次按原种子生成（跨天不漂移）');
}

// ============ 5. prepare 阶段快照（波间倒计时中途） ============
console.log('[5] prepare 阶段（波间倒计时）快照往返');
{
  resetRng(505);
  const g = setup('meadow', 'normal');
  g.gold = 900;
  g.build(SLOTS[0].id, 'arrow'); g.build(SLOTS[1].id, 'barracks');
  g.startNextWave(false);
  // 打完第 1 波回到 prepare（带波间奖励与倒计时）
  let guard = 0;
  while (g.phase === 'wave' && guard++ < 30 * 200) g.update(dt);
  ok(g.phase === 'prepare' && g.wave === 1 && g.prepareTimer > 0 && g.lastReward > 0, `prepare 基线（wave=${g.wave} prepareTimer=${g.prepareTimer.toFixed(2)} lastReward=${g.lastReward}）`);
  for (let i = 0; i < 45; i++) g.update(dt);
  const timerAt = g.prepareTimer;
  {
    // 导入瞬间（并行推进前）倒计时必须逐位还原
    const s = g.exportState();
    useMap(s.mapId); syncMap();
    const gr = new Game();
    const r = gr.importState(clone(s));
    ok(r === true && gr.phase === 'prepare' && gr.prepareTimer === timerAt && timerAt > 0, `prepare: 导入瞬间倒计时精确还原（${gr.prepareTimer.toFixed(3)}s / 原 ${timerAt.toFixed(3)}s）`);
  }
  roundTrip(g, 'prepare');
}

// ============ 6. 暂停 / 加速语义 ============
console.log('[6] speed / paused 语义');
{
  const c = clone(snap);
  c.speed = 2; c.paused = true;
  const gp = setup('pass', 'normal');
  ok(gp.importState(c) === true && gp.speed === 2 && gp.paused === false, '恢复后 speed=2 保留、paused 强制归 false（暂停界面不由快照还原）');
  const c2 = clone(snap); c2.speed = 7;
  ok(gp.importState(c2) === true && gp.speed === 1, '非法 speed 值回落 1');
}

console.log(fails ? `\n=== save-resume-probe: ${fails} 项失败 ===` : '\n=== save-resume-probe: ALL PASS ===');
Math.random = origRandom;
if (fails) process.exitCode = 1;
