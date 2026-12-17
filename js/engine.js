// 纯逻辑引擎：不依赖 DOM，可在浏览器与 Node 中运行（便于无头模拟）
import {
  SLOTS, TOWERS, ENEMIES, WAVES, TOTAL_WAVES, PATH_POINTS, ACTIVE_MAP,
  START_GOLD, START_LIVES, SELL_RATE, PREP_TIME, LATE_PREP_TIME, LATE_FROM_WAVE,
  EARLY_BONUS, EARLY_KILL_BONUS_PCT, hpScaleFor, mapHpScale, GROUP_PAUSE, GROUP_GAP, RESPAWN_TIME, BLOCK_RADIUS,
  waveReward, MODES, SKILLS, HERO, HERO_XP, HERO_GROWTH, HERO_SKILL, GUARD_STATS, SOLDIER_AI, DAILY_WAVES, COLS, ROWS,
  generateEndlessGroups, generateDailyGroups, dailySeed, MAPS,
} from './config.js';
import { buildPath, posAtDistInto, nearestOnPath } from './path.js';

export const PATH = buildPath(PATH_POINTS);
// T27：热路径寻路复用暂存对象（零分配；各自独占，避免嵌套调用互相覆盖）
const _ptSpawn = { x: 0, y: 0 }, _ptMove = { x: 0, y: 0 }, _ptPred = { x: 0, y: 0 };
const SLOT_BY_ID = Object.fromEntries(SLOTS.map((s) => [s.id, s]));

// T24：对局快照 schema 版本。快照结构（字段增删 / 引用方式 / 语义）变更时必须 +1；
// 旧版本或未来版本快照在 importState / 存档包装层会被静默丢弃。
export const SAVE_SCHEMA = 2;

// 切换活动地图后同步路径与塔位索引（由 useMap 调用方依次调用）
export function syncMap() {
  const p = buildPath(PATH_POINTS);
  PATH.points = p.points;
  PATH.segs = p.segs;
  PATH.length = p.length;
  for (const k of Object.keys(SLOT_BY_ID)) delete SLOT_BY_ID[k];
  for (const s of SLOTS) SLOT_BY_ID[s.id] = s;
}

// T28：兵营阵位（最多 6 名：L1 3 → L2 4 → L3 5 → L4 分支 6）；前 3 位沿用原三角阵，后 3 位为两翼 + 后阵
const SOLDIER_OFFSETS = [
  { dx: -0.24, dy: -0.12 },
  { dx: 0.24, dy: -0.12 },
  { dx: 0, dy: 0.2 },
  { dx: -0.50, dy: 0.10 },
  { dx: 0.50, dy: 0.10 },
  { dx: 0, dy: -0.40 },
];

export function getTowerStats(tower) {
  const def = TOWERS[tower.type];
  if (tower.level >= 4) return { ...def.branches[tower.branch].stats };
  return { ...def.levels[tower.level - 1] };
}

export function getTowerTitle(tower) {
  const def = TOWERS[tower.type];
  if (tower.level >= 4) return def.branches[tower.branch].name;
  return def.name;
}

export function towerRange(tower) {
  if (tower.type === 'barracks') return 1.15;
  return getTowerStats(tower).range;
}

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

export class Game {
  constructor() {
    this.enemySeq = 1;
    this.soldierSeq = 1;
    this.towerSeq = 1;
    this.modeId = 'normal';
    this.dailySeedVal = null;
    this.onEvent = null;
    this.reset();
  }

  emit(type, data) {
    if (this.onEvent) { try { this.onEvent(type, data || {}); } catch (e) { /* 忽略音频回调异常 */ } }
  }

  // T20a：音效事件节流发射——只记账不改逻辑；_sndGate 为 lastEmit 表（reset 时清空，无逐帧分配）
  // gateKey 允许同一事件名内按子类（如步行/飞行、塔种）分开节流
  _sndEmit(type, data, gateKey, throttle) {
    const now = this.time;
    const k = gateKey || type;
    if (now - (this._sndGate[k] || -1e9) < throttle) return;
    this._sndGate[k] = now;
    this.emit(type, data || {});
  }

  // 设置模式后重置（地图由 config.useMap 决定，UI 负责依次调用）
  setMode(modeId, opts = {}) {
    this.modeId = MODES[modeId] ? modeId : 'normal';
    if (opts.dailySeed != null) this.dailySeedVal = opts.dailySeed;
    this.reset();
  }

  reset() {
    const mode = MODES[this.modeId] || MODES.normal;
    const map = ACTIVE_MAP;
    this.mode = mode;
    this.gold = Math.max(0, Math.round((map.startGold || START_GOLD) * (mode.goldMult ?? 1)));
    this.lives = Math.max(mode.minLives || 1, Math.round((map.startLives || START_LIVES) * (mode.livesMult ?? 1)));
    this.startGold = this.gold;
    this.startLives = this.lives;
    this.maxGold = this.gold;
    this._bossHpMult = (mode.hpMult || 1) * ((map.balance && map.balance.bossMult) || 1);
    this.wave = 0; // 已完成/当前波次
    this.wavesCleared = 0;
    this.phase = 'menu'; // menu | prepare | wave | victory | defeat
    this.prepareTimer = 0;
    this.speed = 1;
    this.paused = false;
    this.time = 0;
    this.totalTime = 0;
    this.waveTime = 0;
    this.enemies = [];
    this.towers = [];
    this.soldiers = [];
    this.guards = [];
    this.projectiles = [];
    this.zones = [];
    this.effects = [];
    this.spawnQueue = [];
    this.spawnPtr = 0;
    this.stats = { kills: 0, leaks: 0, damage: 0 };
    this.result = null;
    this.lastReward = 0;
    // T15：波内提前出波——补记的波间奖励与击杀赏金加成窗口
    this.deferredWaveReward = 0;
    // T15 修复：已提前召唤、等待该波敌人清空才结算的奖励队列 [{wave, reward}]
    this.pendingWaveRewards = [];
    this.earlyKillActive = false;
    // T18a：骑士剑气弹道（≤5 同屏，渲染由 renderer 读 game.heroWaves）
    this.heroWaves = [];
    this.enemySeq = 1;
    this.soldierSeq = 1;
    this.towerSeq = 1;
    this.skillCd = { meteor: 0, frostnova: 0, reinforce: 0 };
    this._sndGate = {}; // T20a 音效事件节流表（lastEmit）
    // T14：主动技能金币化 + 每关限次（按 SKILLS.usesPerRound 初始化，所有模式同规则）
    this.skillUses = {};
    for (const id of Object.keys(SKILLS)) {
      const n = SKILLS[id].usesPerRound;
      this.skillUses[id] = (typeof n === 'number' && n > 0) ? n : Infinity;
    }
    this.skillsUsed = 0;
    this.buildCounts = {};
    this.bossKilled = {};
    // T22：英雄成长线与盾墙（heroKills=骑士击杀数；earlyCalls=波内提前召唤次数，供行为成就判定）
    this.heroKills = 0;
    this.earlyCalls = 0;
    this.heroCd = { shieldwall: 0 };
    this.hero = this.makeHero();
    // T22：phase 事件（audio-director 的 BGM 分场景切换订阅；menu 起始态也广播一次）
    this.emit('phase', { phase: 'menu' });
  }

  makeHero() {
    const hs = (ACTIVE_MAP.scene && ACTIVE_MAP.scene.heroStart) || { x: 8, y: 8 };
    return {
      id: 'hero', x: hs.x, y: hs.y, homeX: hs.x, homeY: hs.y,
      hp: HERO.hp, maxHp: HERO.hp, dmg: HERO.damage, cd: HERO.cooldown, range: HERO.range,
      atkTimer: 0, alive: true, respawn: 0, moveTarget: null, face: 1, hurtT: -9,
      target: null, retargetT: 0, // T16：迎击/追击（target=当前追击目标，retargetT=索敌节流）
      // T18a：攻击前摇（windupT 0→windupMax 递增；windupTarget=前摇锁定的目标引用，null=无前摇）
      windupT: 0, windupMax: HERO.windup, windupTarget: null,
      // T22：成长字段（xp=累计经验，level 从 1 起步，成长乘数即时作用于 dmg/maxHp；shieldUntil=盾墙生效截止时间）
      xp: 0, level: 1, shieldUntil: 0,
    };
  }

  // ================= T24：进行中对局快照（导出 / 导入） =================
  // 引用重建约定：对象间引用一律序列化为 id（敌人 id / 士兵 id / 塔 id），导入时用 id→对象映射表还原；
  // 目标对象已不存在（如已被击杀并从 enemies 移除）的悬空引用还原为 null（引擎各调用点均按 null 自愈）。
  // 不存档内容：enemies.def / 各类配置表（按 type 重新查表）、effects（纯视觉）、_sndGate（音效节流瞬态）、
  // paused（恢复后总为 false）、已死亡/已泄漏敌人、已过期士兵、已命中的弹道/剑气。

  exportState() {
    const fn = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    const enemyId = (e) => (e && typeof e.id === 'number' ? e.id : null);
    const soldierId = (s) => (s && typeof s.id === 'number' ? s.id : null);
    const hero = this.hero || {};
    return {
      schema: SAVE_SCHEMA,
      mapId: ACTIVE_MAP.id,
      modeId: this.modeId,
      dailySeedVal: this.dailySeedVal ?? null,
      // ---- 标量 / 计时 ----
      gold: this.gold, lives: this.lives, startGold: this.startGold, startLives: this.startLives, maxGold: this.maxGold,
      wave: this.wave, wavesCleared: this.wavesCleared, phase: this.phase,
      prepareTimer: this.prepareTimer, speed: this.speed,
      time: this.time, totalTime: this.totalTime, waveTime: this.waveTime,
      spawnPtr: this.spawnPtr,
      stats: { kills: this.stats.kills, leaks: this.stats.leaks, damage: this.stats.damage },
      result: this.result ? JSON.parse(JSON.stringify(this.result)) : null,
      lastReward: this.lastReward, deferredWaveReward: this.deferredWaveReward, earlyKillActive: !!this.earlyKillActive,
      pendingWaveRewards: (this.pendingWaveRewards || []).map((x) => ({ wave: x.wave, reward: x.reward })),
      // ---- 序列号 / 技能 / 统计 ----
      enemySeq: this.enemySeq, soldierSeq: this.soldierSeq, towerSeq: this.towerSeq,
      skillCd: { ...this.skillCd },
      // Infinity（不限次）JSON 无法表示，统一记为 null，导入时还原为 Infinity
      skillUses: Object.fromEntries(Object.keys(SKILLS).map((id) => {
        const n = this.skillUses ? this.skillUses[id] : undefined;
        return [id, (n === Infinity || n == null) ? null : fn(n, 0)];
      })),
      skillsUsed: this.skillsUsed,
      buildCounts: { ...this.buildCounts },
      bossKilled: { ...this.bossKilled },
      heroKills: this.heroKills || 0, earlyCalls: this.earlyCalls || 0,
      heroCd: { ...this.heroCd },
      // ---- 波次出场队列 ----
      spawnQueue: this.spawnQueue.map((q) => ({ t: q.t, type: q.type, hpScale: q.hpScale })),
      // ---- 敌人（引用：engagedBy → 士兵 id）----
      enemies: this.enemies.filter((e) => !e.dead && !e.leaked).map((e) => ({
        id: e.id, type: e.type, waveNo: e.waveNo || 0, hp: e.hp, maxHp: e.maxHp, hpScale: e.hpScale, dist: e.dist, x: e.x, y: e.y,
        engagedBy: soldierId(e.engagedBy),
        stunUntil: e.stunUntil, burn: (e.burn || []).map((b) => ({ dps: b.dps, remaining: b.remaining })),
        meleeTimer: e.meleeTimer, lastHit: e.lastHit, healTimer: e.healTimer, hasteTimer: e.hasteTimer,
        hasteUntil: e.hasteUntil, hasteSpeed: e.hasteSpeed, hasteDmg: e.hasteDmg,
        slowUntil: e.slowUntil, slowFactor: e.slowFactor, tauntUntil: e.tauntUntil,
        summonIdx: e.summonIdx, flash: e.flash, lastHitSource: e.lastHitSource || null,
      })),
      // ---- 塔（引用：soldiers → 士兵 id 列表；非兵营为 null）----
      towers: this.towers.map((t) => ({
        id: t.id, slotId: t.slotId, type: t.type, level: t.level, branch: t.branch ?? null,
        cd: fn(t.cd), invested: t.invested,
        rally: t.rally ? { x: t.rally.x, y: t.rally.y } : null,
        soldierIds: Array.isArray(t.soldiers) ? t.soldiers.map(soldierId).filter((v) => v != null) : null,
      })),
      // ---- 士兵 / 民兵（引用：towerId → 塔 id，engagedEnemy / target → 敌人 id；guard 额外带 life）----
      soldiers: this.soldiers.filter((s) => !s.expired && !s.removed).map((s) => ({
        id: s.id, guard: !!s.guard, towerId: s.tower ? s.tower.id : null, idx: s.idx,
        homeX: s.homeX, homeY: s.homeY, x: s.x, y: s.y, hp: s.hp, maxHp: s.maxHp, dmg: s.dmg, cd: s.cd,
        atkTimer: s.atkTimer, alive: !!s.alive, respawn: s.respawn,
        engagedEnemy: enemyId(s.engagedEnemy), target: enemyId(s.target), retargetT: fn(s.retargetT),
        life: s.guard ? fn(s.life) : null,
      })),
      // ---- 炮塔弹道 / 火油区域 / 骑士剑气（剑气 target → 敌人 id）----
      projectiles: this.projectiles.filter((p) => !p.done).map((p) => ({
        x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, t: p.t, ttl: p.ttl, splash: p.splash, damage: p.damage,
        oil: !!p.oil, zoneDps: p.zoneDps, zoneDuration: p.zoneDuration, zoneRadius: p.zoneRadius, kind: p.kind,
      })),
      zones: this.zones.map((z) => ({ x: z.x, y: z.y, r: z.r, remaining: z.remaining, dps: z.dps, air: !!z.air, venom: !!z.venom })),
      heroWaves: this.heroWaves.filter((w) => !w.done).map((w) => ({
        x: w.x, y: w.y, target: enemyId(w.target), lastX: w.lastX, lastY: w.lastY, speed: w.speed, ttl: w.ttl,
        kind: w.kind || 'heroWave', face: w.face, vx: w.vx, vy: w.vy, expired: !!w.expired,
      })),
      // ---- 骑士（引用：target / windupTarget → 敌人 id；成长字段 level/xp 与已折算的 dmg/maxHp 原样存回）----
      hero: {
        id: 'hero', x: hero.x, y: hero.y, homeX: hero.homeX, homeY: hero.homeY,
        hp: hero.hp, maxHp: hero.maxHp, dmg: hero.dmg, cd: hero.cd, range: hero.range,
        atkTimer: hero.atkTimer, alive: hero.alive !== false, respawn: hero.respawn,
        moveTarget: hero.moveTarget ? { x: hero.moveTarget.x, y: hero.moveTarget.y } : null,
        face: hero.face, hurtT: hero.hurtT,
        target: enemyId(hero.target), retargetT: fn(hero.retargetT),
        windupT: hero.windupT, windupMax: hero.windupMax, windupTarget: enemyId(hero.windupTarget),
        xp: hero.xp, level: hero.level, shieldUntil: hero.shieldUntil,
      },
    };
  }

  // 导入快照：先完整校验并在局部构建全部对象，全部通过后才一次性就地提交；
  // 任一校验失败返回 false 且不改动当前任何状态。
  // 前置条件：调用方已按 snap.mapId / snap.modeId 走完 useMap + syncMap（ACTIVE_MAP / PATH / SLOT_BY_ID / TOWERS 等上下文就绪）。
  importState(snap) {
    if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return false;
    if (snap.schema !== SAVE_SCHEMA) return false;
    const mode = MODES[snap.modeId];
    if (typeof snap.modeId !== 'string' || !mode) return false;
    if (typeof snap.mapId !== 'string' || !MAPS[snap.mapId] || ACTIVE_MAP.id !== snap.mapId) return false;
    if (snap.phase !== 'prepare' && snap.phase !== 'wave') return false;
    const fin = (v) => typeof v === 'number' && Number.isFinite(v);
    const num = (v, d = 0) => (fin(v) ? v : d);
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

    for (const k of ['gold', 'lives', 'startGold', 'startLives', 'maxGold', 'wave', 'wavesCleared', 'prepareTimer',
      'time', 'totalTime', 'waveTime', 'spawnPtr', 'lastReward', 'deferredWaveReward', 'skillsUsed', 'heroKills', 'earlyCalls']) {
      if (!fin(snap[k])) return false;
    }
    const wc = mode.endless ? Infinity : mode.daily ? DAILY_WAVES : TOTAL_WAVES;
    if (snap.gold < 0 || snap.lives < 1) return false;
    if (!Number.isInteger(snap.wave) || snap.wave < 0 || snap.wave > wc) return false;
    if (snap.phase === 'wave' && snap.wave < 1) return false;
    if (snap.phase === 'prepare' && wc !== Infinity && snap.wave >= wc) return false;
    for (const k of ['enemies', 'towers', 'soldiers', 'spawnQueue', 'projectiles', 'zones', 'heroWaves']) {
      if (!Array.isArray(snap[k])) return false;
    }
    if (!isObj(snap.stats) || !fin(snap.stats.kills) || !fin(snap.stats.leaks) || !fin(snap.stats.damage)) return false;
    if (!isObj(snap.skillCd) || !isObj(snap.skillUses)) return false;
    const hr = snap.hero;
    if (!isObj(hr) || !fin(hr.x) || !fin(hr.y) || !fin(hr.hp) || !fin(hr.maxHp) || hr.maxHp <= 0 || !fin(hr.level) || !fin(hr.xp)) return false;

    try {
      const map = ACTIVE_MAP;
      // 1) 敌人
      const enemyById = new Map();
      const enemies = [];
      const engRaw = [];
      for (const raw of snap.enemies) {
        if (!isObj(raw) || !fin(raw.id) || !ENEMIES[raw.type] || enemyById.has(raw.id)) return false;
        const maxHp = Math.max(1, num(raw.maxHp, 1));
        const e = {
          id: raw.id, type: raw.type, def: ENEMIES[raw.type], waveNo: Math.round(num(raw.waveNo, snap.wave || 1)),
          hp: Math.max(0, Math.min(maxHp, num(raw.hp, maxHp))), maxHp, hpScale: num(raw.hpScale, 1),
          dist: num(raw.dist, 0), x: num(raw.x, 0), y: num(raw.y, 0), engagedBy: null,
          stunUntil: num(raw.stunUntil), burn: [], meleeTimer: num(raw.meleeTimer, 0.6), lastHit: num(raw.lastHit, -99),
          healTimer: num(raw.healTimer), hasteTimer: num(raw.hasteTimer), hasteUntil: num(raw.hasteUntil),
          hasteSpeed: num(raw.hasteSpeed), hasteDmg: num(raw.hasteDmg), slowUntil: num(raw.slowUntil), slowFactor: num(raw.slowFactor),
          tauntUntil: num(raw.tauntUntil), summonIdx: Math.max(0, Math.round(num(raw.summonIdx))), flash: num(raw.flash),
          dead: false, leaked: false, lastHitSource: typeof raw.lastHitSource === 'string' ? raw.lastHitSource : null,
        };
        if (Array.isArray(raw.burn)) {
          for (const b of raw.burn) if (isObj(b)) e.burn.push({ dps: num(b.dps), remaining: num(b.remaining) });
        }
        enemies.push(e); enemyById.set(e.id, e);
        if (raw.engagedBy != null) engRaw.push([e, raw.engagedBy]);
      }

      // 2) 塔
      const towerById = new Map();
      const towerRaw = new Map();
      const towers = [];
      for (const raw of snap.towers) {
        if (!isObj(raw) || !fin(raw.id) || towerById.has(raw.id)) return false;
        const slot = SLOT_BY_ID[raw.slotId];
        const def = TOWERS[raw.type];
        if (!slot || !def) return false;
        const level = Math.max(1, Math.min(4, Math.round(num(raw.level, 1))));
        let branch = raw.branch != null ? String(raw.branch) : null;
        if (level >= 4) { if (!branch || !def.branches || !def.branches[branch]) return false; }
        else branch = null;
        const t = {
          id: raw.id, slotId: slot.id, x: slot.x, y: slot.y, type: raw.type, level, branch,
          cd: Math.max(0, num(raw.cd)), invested: num(raw.invested),
        };
        if (raw.type === 'barracks') {
          if (isObj(raw.rally)) t.rally = { x: num(raw.rally.x, slot.x), y: num(raw.rally.y, slot.y) };
          else { const r = nearestOnPath(PATH, t.x, t.y); t.rally = { x: r.x, y: r.y }; }
        }
        towers.push(t); towerById.set(t.id, t); towerRaw.set(t.id, raw);
      }

      // 3) 士兵 / 民兵
      const soldierById = new Map();
      const soldiers = [];
      for (const raw of snap.soldiers) {
        if (!isObj(raw) || !fin(raw.id) || soldierById.has(raw.id)) return false;
        const guard = !!raw.guard;
        const tw = raw.towerId != null ? (towerById.get(raw.towerId) || null) : null;
        if (!guard && !tw) return false; // 正规士兵必属某座兵营
        if (raw.towerId != null && !tw) return false;
        const s = {
          id: raw.id, tower: guard ? null : tw, idx: Math.max(0, Math.round(num(raw.idx))),
          homeX: num(raw.homeX), homeY: num(raw.homeY), x: num(raw.x), y: num(raw.y),
          hp: num(raw.hp, 1), maxHp: Math.max(1, num(raw.maxHp, 1)), dmg: num(raw.dmg), cd: Math.max(0.05, num(raw.cd, 1)),
          atkTimer: num(raw.atkTimer), alive: raw.alive !== false, respawn: num(raw.respawn),
          engagedEnemy: raw.engagedEnemy != null ? (enemyById.get(raw.engagedEnemy) || null) : null,
          target: raw.target != null ? (enemyById.get(raw.target) || null) : null,
          retargetT: num(raw.retargetT),
        };
        if (guard) { s.guard = true; s.life = Math.max(0, num(raw.life, 0)); }
        soldiers.push(s); soldierById.set(s.id, s);
      }

      // 4) 兵营 ↔ 士兵归属重建（tower.soldiers）
      for (const t of towers) {
        if (t.type !== 'barracks') continue;
        const raw = towerRaw.get(t.id);
        t.soldiers = [];
        const ids = Array.isArray(raw.soldierIds) ? raw.soldierIds : [];
        for (const sid of ids) {
          const s = soldierById.get(sid);
          if (s && !s.guard && s.tower === t && !t.soldiers.includes(s)) t.soldiers.push(s);
        }
      }
      // 5) 敌人 ↔ 士兵互锁重建（enemy.engagedBy ↔ soldier.engagedEnemy）
      for (const [e, sid] of engRaw) {
        const s = soldierById.get(sid);
        if (!s) continue;
        e.engagedBy = s;
        if (!s.engagedEnemy) s.engagedEnemy = e;
      }

      // 6) 炮塔弹道 / 火油区域 / 骑士剑气
      const projectiles = [];
      for (const raw of snap.projectiles) {
        if (!isObj(raw) || !fin(raw.x0) || !fin(raw.y0) || !fin(raw.x1) || !fin(raw.y1) || !fin(raw.t) || !fin(raw.ttl) || !fin(raw.splash) || !fin(raw.damage)) return false;
        projectiles.push({
          x0: num(raw.x0), y0: num(raw.y0), x1: num(raw.x1), y1: num(raw.y1),
          t: Math.max(0, num(raw.t)), ttl: Math.max(0.01, num(raw.ttl, 0.3)),
          splash: num(raw.splash), damage: num(raw.damage), oil: !!raw.oil,
          zoneDps: num(raw.zoneDps), zoneDuration: num(raw.zoneDuration), zoneRadius: num(raw.zoneRadius),
          kind: typeof raw.kind === 'string' ? raw.kind : 'normal',
        });
      }
      const zones = [];
      for (const raw of snap.zones) {
        if (!isObj(raw) || !fin(raw.x) || !fin(raw.y) || !fin(raw.r) || !fin(raw.remaining) || !fin(raw.dps)) return false;
        if (raw.remaining <= 0) continue;
        zones.push({ x: raw.x, y: raw.y, r: Math.max(0.05, raw.r), remaining: raw.remaining, dps: num(raw.dps), air: !!raw.air, venom: !!raw.venom });
      }
      const heroWaves = [];
      for (const raw of snap.heroWaves) {
        if (!isObj(raw) || !fin(raw.x) || !fin(raw.y) || !fin(raw.lastX) || !fin(raw.lastY) || !fin(raw.speed) || !fin(raw.ttl)) return false;
        heroWaves.push({
          x: num(raw.x), y: num(raw.y), target: raw.target != null ? (enemyById.get(raw.target) || null) : null,
          lastX: num(raw.lastX, num(raw.x)), lastY: num(raw.lastY, num(raw.y)),
          speed: Math.max(0.1, num(raw.speed, HERO.waveSpeed)), ttl: num(raw.ttl, 1),
          kind: typeof raw.kind === 'string' ? raw.kind : 'heroWave', face: num(raw.face, 1),
          vx: num(raw.vx), vy: num(raw.vy), expired: !!raw.expired,
        });
      }

      // 7) 骑士（含成长线 level/xp/dmg/maxHp 原样还原）
      const hero = { ...this.makeHero() };
      for (const k of ['x', 'y', 'homeX', 'homeY', 'hp', 'maxHp', 'dmg', 'cd', 'range', 'atkTimer', 'respawn', 'face', 'hurtT',
        'retargetT', 'windupT', 'windupMax', 'xp', 'level', 'shieldUntil']) {
        if (fin(hr[k])) hero[k] = hr[k];
      }
      hero.id = 'hero';
      hero.maxHp = Math.max(1, hero.maxHp);
      hero.level = Math.max(1, Math.round(hero.level));
      hero.alive = hr.alive !== false;
      hero.hp = Math.max(0, Math.min(hero.maxHp, hero.hp));
      if (hero.alive && hero.hp <= 0) hero.hp = Math.min(hero.maxHp, 1);
      if (!hero.alive) hero.respawn = Math.max(0, num(hr.respawn, HERO.respawn));
      hero.moveTarget = isObj(hr.moveTarget) && fin(hr.moveTarget.x) && fin(hr.moveTarget.y)
        ? { x: hr.moveTarget.x, y: hr.moveTarget.y } : null;
      hero.target = hr.target != null ? (enemyById.get(hr.target) || null) : null;
      hero.windupTarget = hr.windupTarget != null ? (enemyById.get(hr.windupTarget) || null) : null;
      if (!hero.windupTarget) hero.windupT = 0;

      // 8) 技能 / 冷却 / 计数 / 队列
      const skillCd = {};
      const skillUses = {};
      for (const id of Object.keys(SKILLS)) {
        skillCd[id] = Math.max(0, num(snap.skillCd[id]));
        const v = snap.skillUses[id];
        if (v === null || v === Infinity) skillUses[id] = Infinity;
        else if (fin(v)) skillUses[id] = Math.max(0, v);
        else { const d = SKILLS[id].usesPerRound; skillUses[id] = (typeof d === 'number' && d > 0) ? d : Infinity; }
      }
      const heroCd = { shieldwall: Math.max(0, isObj(snap.heroCd) ? num(snap.heroCd.shieldwall) : 0) };
      const spawnQueue = [];
      for (const raw of snap.spawnQueue) {
        if (!isObj(raw) || !ENEMIES[raw.type] || !fin(raw.t) || !fin(raw.hpScale)) return false;
        spawnQueue.push({ t: raw.t, type: raw.type, hpScale: raw.hpScale });
      }
      const buildCounts = {};
      if (isObj(snap.buildCounts)) for (const k of Object.keys(snap.buildCounts)) if (fin(snap.buildCounts[k])) buildCounts[k] = snap.buildCounts[k];
      const bossKilled = {};
      if (isObj(snap.bossKilled)) for (const k of Object.keys(snap.bossKilled)) if (snap.bossKilled[k]) bossKilled[k] = true;
      const result = isObj(snap.result) ? JSON.parse(JSON.stringify(snap.result)) : null;
      const maxId = (arr) => arr.reduce((m, o) => Math.max(m, o.id + 1), 1);

      // ---- 全部校验 / 构建完成：一次性就地提交（此后不再有失败分支）----
      this.modeId = snap.modeId;
      this.mode = mode;
      this.dailySeedVal = snap.dailySeedVal ?? null;
      this._bossHpMult = (mode.hpMult || 1) * ((map.balance && map.balance.bossMult) || 1);
      this.gold = snap.gold; this.lives = snap.lives;
      this.startGold = snap.startGold; this.startLives = snap.startLives; this.maxGold = snap.maxGold;
      this.wave = snap.wave; this.wavesCleared = snap.wavesCleared; this.phase = snap.phase;
      this.prepareTimer = Math.max(0, snap.prepareTimer);
      this.speed = snap.speed === 2 ? 2 : 1;
      this.paused = false; // 暂停不由快照还原：刷新后总是回到可继续游玩状态
      this.time = snap.time; this.totalTime = snap.totalTime; this.waveTime = snap.waveTime;
      this.spawnQueue = spawnQueue;
      this.spawnPtr = Math.max(0, Math.min(spawnQueue.length, Math.round(snap.spawnPtr)));
      this.stats = { kills: snap.stats.kills, leaks: snap.stats.leaks, damage: snap.stats.damage };
      this.result = result;
      this.lastReward = snap.lastReward; this.deferredWaveReward = snap.deferredWaveReward; this.earlyKillActive = !!snap.earlyKillActive;
      this.pendingWaveRewards = (Array.isArray(snap.pendingWaveRewards) ? snap.pendingWaveRewards : [])
        .filter((x) => isObj(x) && fin(x.wave) && fin(x.reward))
        .map((x) => ({ wave: Math.round(x.wave), reward: x.reward }));
      this.enemies = enemies;
      this.towers = towers;
      this.soldiers = soldiers;
      this.guards = soldiers.filter((s) => s.guard);
      this.projectiles = projectiles;
      this.zones = zones;
      this.heroWaves = heroWaves;
      this.effects = []; // 纯视觉特效不存档（恢复后按需重绘）
      this.enemySeq = Math.max(1, num(snap.enemySeq, 1), maxId(enemies));
      this.soldierSeq = Math.max(1, num(snap.soldierSeq, 1), maxId(soldiers));
      this.towerSeq = Math.max(1, num(snap.towerSeq, 1), maxId(towers));
      this.skillCd = skillCd;
      this.skillUses = skillUses;
      this.skillsUsed = snap.skillsUsed;
      this.buildCounts = buildCounts;
      this.bossKilled = bossKilled;
      this.heroKills = snap.heroKills;
      this.earlyCalls = snap.earlyCalls;
      this.heroCd = heroCd;
      this.hero = hero;
      this._sndGate = {}; // 音效节流表为瞬态，重置
      this.emit('phase', { phase: this.phase === 'wave' ? 'wave' : 'prepare' }); // 通知音频等订阅方切换 BGM 场景
      return true;
    } catch (e) {
      return false;
    }
  }

  begin() {
    if (this.phase !== 'menu') return;
    this.phase = 'prepare';
    this.wave = 0;
    this.prepareTimer = PREP_TIME;
    this.emit('begin', { mapId: ACTIVE_MAP.id, baseMapId: ACTIVE_MAP.mapId || ACTIVE_MAP.id, modeId: this.modeId });
    this.emit('phase', { phase: 'prepare' }); // T22：phase 流转（audio BGM 分场景）
  }

  waveCount() {
    const mode = this.mode || MODES.normal;
    if (mode.endless) return Infinity;
    if (mode.daily) return DAILY_WAVES;
    return TOTAL_WAVES;
  }

  getWaveGroups(n) {
    const mode = this.mode || MODES.normal;
    if (mode.endless) return generateEndlessGroups(n, ACTIVE_MAP.mapId || ACTIVE_MAP.id);
    if (mode.daily) return generateDailyGroups(n, this.dailySeedVal || dailySeed());
    const w = WAVES[n - 1];
    return (w && w.groups) || [];
  }

  towerAt(slotId) {
    return this.towers.find((t) => t.slotId === slotId) || null;
  }

  // ---------- 玩家操作 ----------

  build(slotId, type) {
    if (this.phase !== 'prepare' && this.phase !== 'wave') return { ok: false, error: '当前不可建造' };
    const slot = SLOT_BY_ID[slotId];
    if (!slot) return { ok: false, error: '无效塔位' };
    if (this.towerAt(slotId)) return { ok: false, error: '塔位已占用' };
    const def = TOWERS[type];
    if (!def) return { ok: false, error: '未知塔种' };
    const cost = def.costs[0];
    if (this.gold < cost) return { ok: false, error: `金币不足（差 ${cost - this.gold}）` };
    this.gold -= cost;
    const t = {
      id: this.towerSeq++, slotId, x: slot.x, y: slot.y, type,
      level: 1, branch: null, cd: 0, invested: cost,
    };
    if (type === 'barracks') {
      const rally = nearestOnPath(PATH, t.x, t.y);
      t.rally = { x: rally.x, y: rally.y };
    }
    this.towers.push(t);
    this.buildCounts[type] = (this.buildCounts[type] || 0) + 1;
    if (type === 'barracks') this.spawnSoldiers(t);
    this.addEffect({ type: 'ring', x: slot.x, y: slot.y, r0: 0.3, r1: 0.95, color: '#ffe08a', ttl: 0.3, max: 0.3 });
    this.emit('build', { type });
    return { ok: true };
  }

  upgrade(slotId, branchId) {
    if (this.phase !== 'prepare' && this.phase !== 'wave') return { ok: false, error: '当前不可升级' };
    const t = this.towerAt(slotId);
    if (!t) return { ok: false, error: '该塔位没有塔' };
    const def = TOWERS[t.type];
    if (t.level >= 4) return { ok: false, error: '已满级' };
    let cost;
    if (t.level === 3) {
      if (!branchId || !def.branches[branchId]) return { ok: false, error: '请选择进阶分支' };
      cost = def.costs[3];
      if (this.gold < cost) return { ok: false, error: `金币不足（差 ${cost - this.gold}）` };
      this.gold -= cost;
      t.invested += cost;
      t.level = 4;
      t.branch = branchId;
    } else {
      cost = def.costs[t.level];
      if (this.gold < cost) return { ok: false, error: `金币不足（差 ${cost - this.gold}）` };
      this.gold -= cost;
      t.invested += cost;
      t.level += 1;
    }
    if (t.type === 'barracks') this.syncSoldiers(t, true);
    this.addEffect({ type: 'ring', x: t.x, y: t.y, r0: 0.3, r1: 1.0, color: '#ffe08a', ttl: 0.35, max: 0.35 });
    this.emit('upgrade', { type: t.type, level: t.level });
    return { ok: true };
  }

  sell(slotId) {
    if (this.phase !== 'prepare' && this.phase !== 'wave') return { ok: false, error: '当前不可出售' };
    if (this.mode && this.mode.noSell) return { ok: false, error: '铁人模式不可出售防御塔' };
    const t = this.towerAt(slotId);
    if (!t) return { ok: false, error: '该塔位没有塔' };
    const refund = Math.round(t.invested * SELL_RATE);
    this.gold += refund;
    if (t.soldiers) {
      for (const s of t.soldiers) {
        if (s.engagedEnemy) {
          s.engagedEnemy.engagedBy = null;
          s.engagedEnemy = null;
        }
        s.removed = true;
      }
      this.soldiers = this.soldiers.filter((s) => !s.removed);
    }
    this.towers = this.towers.filter((x) => x !== t);
    this.addText(t.x, t.y - 0.8, `+${refund}`, '#ffd54f');
    this.emit('sell', {});
    return { ok: true, refund };
  }

  // T15：开波入口（返回 {ok, error?}）
  // - prepare 阶段 early=true：跳过剩余准备时间，+EARLY_BONUS（原语义不变）
  // - wave 阶段 early=true：本波敌人全部入场后可提前召唤下一波；即刻起至下一波
  //   全部入场期间击杀赏金 ×(1+EARLY_KILL_BONUS_PCT)；本波 waveReward 补记，
  //   随下一波清场一并结算（波间经济语义不破坏）
  startNextWave(early) {
    if (this.phase === 'prepare') {
      // T18a 修复：prepare 路径（波间倒计时自然到 0 / 波间手动开波）绝不激活击杀赏金窗口
      this.earlyKillActive = false;
      if (early && this.wave >= 1) this.gold += EARLY_BONUS;
      this.launchWave(this.wave + 1);
      return { ok: true };
    }
    if (this.phase === 'wave') {
      if (!early) return { ok: false, error: '波次进行中，仅可提前召唤下一波' };
      if (this.spawnPtr < this.spawnQueue.length || this.enemies.length === 0) {
        return { ok: false, error: '本波敌人尚未完全入场' };
      }
      if (this.wave >= this.waveCount()) return { ok: false, error: '已是最后一波' };
      // T15 修复：提前召唤只「记账」，等被提前那一波的敌人清空时立即结算并提示（见 _settlePendingWaveRewards）。
      // 旧行为把 waveReward 拖到下一波清场才发，玩家击杀完当前波后看不到奖励到账，误以为奖励丢失。
      // 记账队列 pendingWaveRewards 按波号追踪，等该波敌人清空那一刻即到账，总额不变。
      const clearedWave = this.wave;
      const reward = waveReward(clearedWave);
      this.deferredWaveReward += reward;
      this.pendingWaveRewards.push({ wave: clearedWave, reward });
      this.earlyKillActive = true;
      this.earlyCalls += 1; // T22：波内提前召唤计数（好战者成就）
      this.emit('earlyWave', { n: clearedWave + 1 });
      this.launchWave(clearedWave + 1);
      return { ok: true };
    }
    return { ok: false, error: '当前不可开波' };
  }

  launchWave(n) {
    this.wave = n;
    this.spawnQueue = this.buildSpawnQueue(n);
    this.spawnPtr = 0;
    this.waveTime = 0;
    this.phase = 'wave';
    this.emit('wave', { n });
    this.emit('phase', { phase: 'wave' }); // T22：phase 流转
  }

  // ---------- 主动技能 / 英雄 ----------

  tickSkills(dt) {
    for (const id of Object.keys(this.skillCd)) {
      if (this.skillCd[id] > 0) this.skillCd[id] = Math.max(0, this.skillCd[id] - dt);
    }
    // T22：英雄专属技能独立冷却
    for (const id of Object.keys(this.heroCd)) {
      if (this.heroCd[id] > 0) this.heroCd[id] = Math.max(0, this.heroCd[id] - dt);
    }
  }

  // ---------- T22 英雄成长线 ----------

  heroAtkMult(level) { return 1 + HERO_GROWTH.atkPerLevel * (level - 1); }
  heroHpMult(level) { return 1 + HERO_GROWTH.hpPerLevel * (level - 1); }

  // 击杀经验入账 + 升级结算（升级即时生效：攻击/上限重算，当前生命按新上限等比回复）
  heroGainXp(amount) {
    const h = this.hero;
    if (!h || !(amount > 0)) return;
    h.xp += amount;
    const th = HERO_GROWTH.thresholds;
    while (h.level - 1 < th.length && h.xp >= th[h.level - 1]) {
      const oldMax = h.maxHp;
      h.level += 1;
      h.maxHp = Math.round(HERO.hp * this.heroHpMult(h.level));
      h.dmg = HERO.damage * this.heroAtkMult(h.level);
      h.hp = h.alive ? Math.min(h.maxHp, h.hp * (h.maxHp / oldMax)) : 0;
      // 升级光效（复用现有 effect 池 ring，不动 renderer）
      this.addEffect({ type: 'ring', x: h.x, y: h.y, r0: 0.3, r1: 1.5, color: '#ffe08a', ttl: 0.5, max: 0.5 });
      this.addEffect({ type: 'ring', x: h.x, y: h.y, r0: 0.2, r1: 1.0, color: '#fff1c9', ttl: 0.35, max: 0.35 });
      this.addText(h.x, h.y - 1.2, `Lv.${h.level}！`, '#ffe08a', 20);
      this.emit('heroLevelUp', { level: h.level }); // audio 接升级音
    }
  }

  // T22：英雄专属技能「盾墙」——嘲讽半径内敌人强制转火 + 骑士减伤，独立冷却无金币消耗
  castHeroSkill() {
    if (this.phase !== 'prepare' && this.phase !== 'wave') return { ok: false, error: '当前不可施放' };
    const h = this.hero;
    if (!h || !h.alive) return { ok: false, error: '骑士倒下中' };
    if (h.level < HERO_SKILL.unlockLevel) return { ok: false, error: `Lv${HERO_SKILL.unlockLevel} 解锁` };
    if ((this.heroCd.shieldwall || 0) > 0.001) return { ok: false, error: '技能冷却中' };
    const now = this.time;
    h.shieldUntil = now + HERO_SKILL.duration;
    this.heroCd.shieldwall = HERO_SKILL.cooldown;
    for (const e of this.enemies) {
      if (e.dead || e.leaked) continue;
      if (dist(e.x, e.y, h.x, h.y) <= HERO_SKILL.tauntRadius + (e.def.radius || 0) * 0.5) {
        e.tauntUntil = now + HERO_SKILL.duration;
      }
    }
    this.addEffect({ type: 'ring', x: h.x, y: h.y, r0: 0.3, r1: HERO_SKILL.tauntRadius, color: HERO_SKILL.color, ttl: 0.5, max: 0.5 });
    this.addText(h.x, h.y - 1.2, '盾墙！', HERO_SKILL.color, 20);
    this.emit('shieldwall', {});
    return { ok: true };
  }

  // T22：骑士受击统一入口（盾墙期间伤害 ×0.5；死亡结算集中在此）
  damageHero(amount) {
    const h = this.hero;
    if (!h || !h.alive || !(amount > 0)) return;
    const mult = h.shieldUntil > this.time ? (1 - HERO_SKILL.damageReduce) : 1;
    h.hp -= amount * mult;
    h.hurtT = this.time;
    if (h.hp <= 0) {
      h.hp = 0;
      h.alive = false;
      h.respawn = HERO.respawn;
      h.moveTarget = null;
      h.target = null;
      h.retargetT = 0;
      h.windupTarget = null;
      h.windupT = 0;
      this.addEffect({ type: 'puff', x: h.x, y: h.y, r: 0.35, color: '#e8dcc0', ttl: 0.35, max: 0.35 });
      this.addText(h.x, h.y - 0.9, '骑士倒下', '#ff8a80', 19);
      this.emit('heroDown', {});
    } else {
      this._sndEmit('knightHurt', {}, 'knightHurt', 0.3); // 接触伤害连续扣血 0.3s 合并计时；死亡帧由 heroDown 覆盖
    }
  }

  castSkill(id, gx, gy) {
    if (this.phase !== 'prepare' && this.phase !== 'wave') return { ok: false, error: '当前不可施放' };
    const def = SKILLS[id];
    if (!def) return { ok: false, error: '未知技能' };
    if ((this.skillCd[id] || 0) > 0.001) return { ok: false, error: '技能冷却中' };
    // T14：次数与金币校验（hero 常驻英雄不受影响）
    const uses = this.skillUses ? this.skillUses[id] : Infinity;
    if (uses !== Infinity && uses <= 0) return { ok: false, error: '本次机会已用完' };
    const cost = def.goldCost || 0;
    if (this.gold < cost) return { ok: false, error: cost ? `金币不足（差 ${cost - this.gold}）` : '金币不足' };
    const x = Math.max(0.6, Math.min(COLS - 0.6, gx));
    const y = Math.max(0.6, Math.min(ROWS - 0.6, gy));
    this.gold -= cost;
    if (uses !== Infinity) this.skillUses[id] = uses - 1;
    this.skillCd[id] = def.cooldown;
    this.skillsUsed += 1;
    this.emit('skill', { id, x, y });
    if (id === 'meteor') {
      // FX 增强 D1：0.35s 预警圈先于爆炸出现（纯视觉，伤害已在释放帧结算）
      this.addEffect({ type: 'warning', x, y, r: def.radius, color: '#ff5a36', ttl: 0.35, max: 0.35 });
      this.addEffect({ type: 'ring', x, y, r0: 0.3, r1: def.radius, color: '#ff8c42', ttl: 0.42, max: 0.42 });
      this.addEffect({ type: 'explosion', x, y, r: def.radius, color: '#ff8c42', variant: 'meteor', ttl: 0.55, max: 0.55 });
      this.addEffect({ type: 'explosion', x: x - def.radius * 0.45, y: y + def.radius * 0.25, r: def.radius * 0.55, color: '#ffd54f', ttl: 0.4, max: 0.4 });
      this.addEffect({ type: 'explosion', x: x + def.radius * 0.5, y: y - def.radius * 0.3, r: def.radius * 0.5, color: '#ffd54f', ttl: 0.45, max: 0.45 });
      this.addText(x, y - 1.0, '陨石火雨！', '#ffb066', 22);
      for (const e of this.enemies) {
        if (e.dead || e.leaked) continue;
        if (dist(e.x, e.y, x, y) <= def.radius + (e.def.radius || 0) * 0.4) {
          this.applyDamage(e, def.damage, 'magic');
          if (!e.dead) {
            if (e.burn.length >= 2) e.burn.shift();
            e.burn.push({ dps: def.burnDps, remaining: def.burnDuration });
          }
        }
      }
    } else if (id === 'frostnova') {
      // FX 增强 D2：寒冰新星专属 variant（冰晶放射 + 霜雾环，纯视觉）
      this.addEffect({ type: 'ring', x, y, r0: 0.3, r1: def.radius, color: '#9fe8ff', ttl: 0.5, max: 0.5 });
      this.addEffect({ type: 'explosion', x, y, r: def.radius * 0.8, color: '#bfeaff', variant: 'frostnova', ttl: 0.5, max: 0.5 });
      this.addText(x, y - 1.0, '寒冰新星！', '#9fe8ff', 22);
      for (const e of this.enemies) {
        if (e.dead || e.leaked) continue;
        if (dist(e.x, e.y, x, y) <= def.radius + (e.def.radius || 0) * 0.4) {
          this.applyDamage(e, def.damage, 'magic');
          if (!e.dead) this.applySlow(e, def.slow, def.slowDuration);
        }
      }
    } else if (id === 'reinforce') {
      this.addEffect({ type: 'ring', x, y, r0: 0.3, r1: 1.2, color: '#ffd54f', ttl: 0.4, max: 0.4 });
      this.addText(x, y - 1.0, '增援抵达！', '#ffd54f', 20);
      for (let i = 0; i < def.count; i++) {
        const off = SOLDIER_OFFSETS[i] || { dx: 0, dy: 0 };
        const s = {
          id: this.soldierSeq++, tower: null, guard: true, idx: i,
          homeX: x + off.dx, homeY: y + off.dy, x: x + off.dx, y: y + off.dy,
          hp: GUARD_STATS.soldierHp, maxHp: GUARD_STATS.soldierHp,
          dmg: GUARD_STATS.soldierDmg, cd: GUARD_STATS.soldierCd,
          atkTimer: 0, alive: true, respawn: 0, engagedEnemy: null, target: null, retargetT: 0, life: def.duration,
        };
        this.soldiers.push(s);
        this.guards.push(s);
      }
    }
    return { ok: true };
  }

  heroMoveTo(gx, gy) {
    const h = this.hero;
    if (!h || !h.alive) return false;
    if (this.phase !== 'prepare' && this.phase !== 'wave') return false;
    h.moveTarget = {
      x: Math.max(0.45, Math.min(COLS - 0.45, gx)),
      y: Math.max(0.45, Math.min(ROWS - 0.45, gy)),
    };
    h.target = null; // T16：手动指令优先，打断自动追击
    this.emit('heroMove', {});
    return true;
  }

  updateHero(dt) {
    const h = this.hero;
    if (!h) return;
    const now = this.time;
    if (!h.alive) {
      h.respawn -= dt;
      if (h.respawn <= 0) {
        h.alive = true;
        h.hp = h.maxHp;
        h.x = h.homeX;
        h.y = h.homeY;
        h.moveTarget = null;
        h.atkTimer = 0;
        h.target = null;
        h.retargetT = 0;
        h.windupTarget = null;
        h.windupT = 0;
        this.addEffect({ type: 'ring', x: h.x, y: h.y, r0: 0.3, r1: 1.0, color: '#ffe08a', ttl: 0.4, max: 0.4 });
        this.addText(h.x, h.y - 0.9, '骑士归来', '#ffe08a', 18);
        this.emit('heroRespawn', {});
      }
      return;
    }
    if (h.atkTimer > 0) h.atkTimer -= dt;
    // ---- T18a：攻击过程 = 前摇 → 剑气弹道 → 命中 ----
    if (h.windupTarget) {
      const tgt = h.windupTarget;
      h.windupT += dt;
      // 前摇取消：目标死亡/泄漏，或超出 range×windupCancelMult → 转普通索敌
      if (tgt.dead || tgt.leaked || dist(h.x, h.y, tgt.x, tgt.y) > h.range * HERO.windupCancelMult + (tgt.def.radius || 0)) {
        h.windupTarget = null;
        h.windupT = 0;
      } else if (h.windupT >= h.windupMax) {
        // 前摇完成：发射剑气（heroAttack 事件移到弹道命中时发）
        this.heroWaves.push({
          x: h.x, y: h.y - 0.2, target: tgt, lastX: tgt.x, lastY: tgt.y,
          speed: HERO.waveSpeed, ttl: 1.5, kind: 'heroWave',
          face: tgt.x >= h.x ? 1 : -1, vx: 0, vy: 0, expired: false,
        });
        h.face = tgt.x >= h.x ? 1 : -1;
        h.windupTarget = null;
        h.windupT = 0;
      }
    } else if (h.atkTimer <= 0) {
      // 索敌：射程内最近的地面敌人 → 锁定目标进入前摇（cd 从攻击发起起算，0.8s 覆盖前摇+弹道飞行）
      let best = null, bd = Infinity;
      for (const e of this.enemies) {
        if (e.dead || e.leaked || e.def.flying) continue;
        const d = dist(h.x, h.y, e.x, e.y);
        if (d <= h.range + (e.def.radius || 0) && d < bd) { bd = d; best = e; }
      }
      if (best) {
        h.atkTimer = h.cd;
        h.windupTarget = best;
        h.windupT = 0;
        h.windupMax = HERO.windup;
        h.face = best.x >= h.x ? 1 : -1;
      }
    }
    // 移动：玩家手动指令优先（到达后驻点更新为到达位置，恢复自动行为）
    // T18a：前摇期间移动减速 50%
    const moveSpd = h.windupTarget ? HERO.speed * 0.5 : HERO.speed;
    if (h.moveTarget) {
      const dx = h.moveTarget.x - h.x, dy = h.moveTarget.y - h.y;
      const d = Math.hypot(dx, dy);
      if (d <= 0.06) {
        h.homeX = h.moveTarget.x; // T16：驻点 = 最近一次手动移动的到达点
        h.homeY = h.moveTarget.y;
        h.moveTarget = null;
        h.target = null;
        h.retargetT = 0;
      }
      else {
        const step = Math.min(d, moveSpd * dt);
        h.x += (dx / d) * step;
        h.y += (dy / d) * step;
        if (Math.abs(dx) > 0.01) h.face = dx >= 0 ? 1 : -1;
      }
    } else {
      // ---- T16 迎击 / 追击 ----
      // 索敌（0.25s 节流）：驻点 engageRadius 内最近的未眩晕地面敌人；眩晕者跳过（与接触伤害过滤一致）
      h.retargetT = (h.retargetT == null ? 0 : h.retargetT) - dt;
      if (h.retargetT <= 0 || (h.target && (h.target.dead || h.target.leaked))) {
        h.retargetT = SOLDIER_AI.retarget;
        let best = null, bd = Infinity;
        for (const e of this.enemies) {
          if (e.dead || e.leaked || e.def.flying || e.stunUntil > now) continue;
          if (dist(e.x, e.y, h.homeX, h.homeY) > HERO.engageRadius + (e.def.radius || 0)) continue;
          const d = dist(e.x, e.y, h.x, h.y);
          if (d < bd) { bd = d; best = e; }
        }
        h.target = best;
      }
      // 追击有效性：目标存活且仍在驻点迎击范围内；自身离驻点超 leash 上限则放弃返回
      const tgt = h.target;
      let chase = null;
      if (tgt && !tgt.dead && !tgt.leaked) {
        const dHome = dist(tgt.x, tgt.y, h.homeX, h.homeY);
        if (dHome <= HERO.engageRadius + (tgt.def.radius || 0) && dist(h.x, h.y, h.homeX, h.homeY) < HERO.leashRadius) {
          chase = tgt;
        } else {
          h.target = null;
        }
      }
      if (chase) {
        const dx = chase.x - h.x, dy = chase.y - h.y;
        const d = Math.hypot(dx, dy);
        // 进入攻击范围即站定输出（攻击逻辑复用上方自动攻击）；否则主动接近
        if (d > h.range + (chase.def.radius || 0)) {
          const step = Math.min(d, moveSpd * dt);
          h.x += (dx / d) * step;
          h.y += (dy / d) * step;
          if (Math.abs(dx) > 0.01) h.face = dx >= 0 ? 1 : -1;
        }
      } else {
        // 无目标：回到驻点（>0.5 格才回移，避免边界抖动）
        const dx = h.homeX - h.x, dy = h.homeY - h.y;
        const d = Math.hypot(dx, dy);
        if (d > 0.5) {
          const step = Math.min(d, moveSpd * dt);
          h.x += (dx / d) * step;
          h.y += (dy / d) * step;
          if (Math.abs(dx) > 0.01) h.face = dx >= 0 ? 1 : -1;
        }
      }
    }
    // 近身接触伤害（地面敌人；被眩晕者不造成伤害）
    let dps = 0;
    for (const e of this.enemies) {
      if (e.dead || e.leaked || e.def.flying || e.stunUntil > now) continue;
      if (dist(e.x, e.y, h.x, h.y) <= HERO.contactRadius + (e.def.radius || 0)) {
        dps += (e.def.melee || 0) * 0.45 * (e.hasteUntil > now ? 1 + (e.hasteDmg || 0) : 1);
      }
    }
    if (dps > 0) {
      this.damageHero(dps * dt); // T22：受击统一走 damageHero（盾墙减伤 + 死亡结算集中）
    }
  }

  // T18a：骑士剑气弹道——追踪存活目标（持续更新最后已知坐标），目标死亡/泄漏则
  // 飞向最后坐标后消散（expired=true 供 renderer 区分落空渐隐）；命中距离 ≤ waveHitDist
  updateHeroWaves(dt) {
    if (!this.heroWaves.length) return;
    for (const w of this.heroWaves) {
      if (w.done) continue;
      w.ttl -= dt;
      let tx = w.lastX, ty = w.lastY;
      if (w.target && !w.target.dead && !w.target.leaked) {
        tx = w.target.x; ty = w.target.y;
        w.lastX = tx; w.lastY = ty;
      }
      const dx = tx - w.x, dy = ty - w.y;
      const d = Math.hypot(dx, dy);
      const step = w.speed * dt;
      if (d > 0.001) { w.vx = (dx / d) * w.speed; w.vy = (dy / d) * w.speed; }
      if (Math.abs(dx) > 0.01) w.face = dx >= 0 ? 1 : -1;
      if (d <= Math.max(step, HERO.waveHitDist) || w.ttl <= 0) {
        w.x = tx; w.y = ty;
        w.done = true;
        const hit = w.target && !w.target.dead && !w.target.leaked &&
          dist(w.x, w.y, w.target.x, w.target.y) <= HERO.waveHitDist + (w.target.def.radius || 0);
        if (hit) {
          this.applyDamage(w.target, this.hero.dmg, 'physical', { source: 'hero' }); // T22：骑士击杀归因
          this.emit('heroAttack', {});
          this.addEffect({ type: 'puff', x: w.x, y: w.y - 0.1, r: 0.26, color: '#fff1c9', ttl: 0.2, max: 0.2 });
        } else {
          w.expired = true; // 落空消散（renderer 渐隐，区别于命中爆闪）
          this.addEffect({ type: 'puff', x: w.x, y: w.y - 0.1, r: 0.2, color: '#e8dcc0', ttl: 0.15, max: 0.15 });
        }
      } else {
        w.x += (dx / d) * step;
        w.y += (dy / d) * step;
      }
    }
    this.heroWaves = this.heroWaves.filter((w) => !w.done);
  }

  // ---------- 增益 / 减益 ----------

  applySlow(e, factor, duration) {
    if (!e || e.dead || !(factor > 0) || !(duration > 0)) return;
    const until = this.time + duration;
    if (e.slowUntil > this.time + 0.05) {
      e.slowFactor = Math.max(e.slowFactor, factor);
      e.slowUntil = Math.max(e.slowUntil, until);
    } else {
      e.slowFactor = factor;
      e.slowUntil = until;
    }
  }

  // 支援光环：返回对目标塔的增益（多塔叠加有上限）
  towerBuff(t) {
    let dmg = 1, rate = 1, rangeAdd = 0;
    for (const s of this.towers) {
      if (s.type !== 'support' || s === t) continue;
      const st = getTowerStats(s);
      if (dist(s.x, s.y, t.x, t.y) <= st.range + 0.05) {
        dmg += st.auraDmg || 0;
        rate += st.auraRate || 0;
        rangeAdd = Math.max(rangeAdd, st.auraRange || 0);
      }
    }
    return { dmg: Math.min(dmg, 1.9), rate: Math.min(rate, 1.9), rangeAdd: Math.min(rangeAdd, 0.3) };
  }

  enemySpeed(e) {
    const mode = this.mode || MODES.normal;
    // 关卡级移速倍率（关卡难度递进）× 模式倍率
    let m = (mode.speedMult || 1) * ((ACTIVE_MAP.balance && ACTIVE_MAP.balance.speedMult) || 1);
    if (e.slowUntil > this.time) m *= Math.max(0.15, 1 - (e.slowFactor || 0));
    if (e.hasteUntil > this.time) m *= 1 + (e.hasteSpeed || 0);
    return e.def.speed * m;
  }

  // ---------- 内部：波次与敌人 ----------

  buildSpawnQueue(n) {
    const groups = this.getWaveGroups(n);
    const q = [];
    let t = 0;
    const map = ACTIVE_MAP;
    const mode = this.mode || MODES.normal;
    const hpScale = mapHpScale(n, map) * ((map.balance && map.balance.hpMult) || 1) * (mode.hpMult || 1);
    for (const [type, count] of groups) {
      const gap = GROUP_GAP[type] ?? 1.0;
      for (let k = 0; k < count; k++) {
        q.push({ t, type, hpScale });
        t += gap;
      }
      t = q[q.length - 1].t + GROUP_PAUSE;
    }
    return q;
  }

  spawnEnemy(type, opts = {}) {
    const def = ENEMIES[type];
    if (!def) return null;
    const hpScale = opts.hpScale ?? 1;
    const base = def.boss ? def.hp * this._bossHpMult : def.hp * hpScale;
    const hp = Math.max(1, Math.round(base));
    const d = opts.dist ?? 0;
    const p = posAtDistInto(PATH, d, _ptSpawn);
    const e = {
      id: this.enemySeq++,
      type,
      def,
      waveNo: this.wave, // T15：标记所属波号，供提前召唤后按波结算奖励
      hp,
      maxHp: hp,
      hpScale: def.boss ? 1 : hpScale,
      dist: d,
      x: p.x,
      y: p.y,
      engagedBy: null,
      stunUntil: 0,
      burn: [],
      meleeTimer: 0.6,
      lastHit: -99,
      healTimer: def.heal ? def.heal.interval : 0,
      hasteTimer: def.haste ? def.haste.interval * 0.5 : 0,
      hasteUntil: 0,
      hasteSpeed: 0,
      hasteDmg: 0,
      slowUntil: 0,
      slowFactor: 0,
      tauntUntil: 0,
      summonIdx: 0,
      flash: 0,
      dead: false,
      leaked: false,
    };
    this.enemies.push(e);
    return e;
  }

  updateSpawns() {
    while (this.spawnPtr < this.spawnQueue.length && this.spawnQueue[this.spawnPtr].t <= this.waveTime) {
      const it = this.spawnQueue[this.spawnPtr++];
      this.spawnEnemy(it.type, { hpScale: it.hpScale });
    }
    // T15：下一波全部入场后，提前出波击杀赏金加成窗口关闭
    if (this.earlyKillActive && this.spawnPtr >= this.spawnQueue.length) this.earlyKillActive = false;
  }

  applyDamage(e, amount, kind, opts = {}) {
    if (!e || e.dead) return;
    e.lastHitSource = (opts && opts.source) || null; // T22：击杀归因（致命一击来源，供骑士经验结算）
    let dmg = amount;
    if (kind === 'physical') dmg *= 1 - (e.def.armor || 0) * (1 - Math.min(1, Math.max(0, opts.armorPierce || 0)));
    e.hp -= dmg;
    e.lastHit = this.time;
    e.flash = 0.1;
    this.stats.damage += dmg;
    if (opts.text) {
      this.addText(e.x, e.y - 0.55, opts.text, opts.color || '#ffd54f', opts.size || 20);
    } else if (dmg >= 1 && this.time - (e._dmgTxtAt || -9) > 0.24) {
      // FX 增强 B3：普通伤害白色小字（纯视觉飘字，不改 dmg/金币；节流 0.24s/敌防刷屏）
      e._dmgTxtAt = this.time;
      this.addEffect({ type: 'text', x: e.x, y: e.y - 0.62, text: String(Math.round(dmg)), color: '#ffffff', size: 13, ttl: 0.7, max: 0.7, dmgText: true });
    }
    if (e.hp <= 0) this.killEnemy(e);
  }

  killEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    // T15：提前出波窗口内的击杀赏金加成（四舍五入）
    let bounty = e.def.bounty;
    if (this.earlyKillActive) bounty = Math.round(bounty * (1 + EARLY_KILL_BONUS_PCT));
    this.gold += bounty;
    this.stats.kills += 1;
    if (e.def.boss) this.bossKilled[e.type] = true;
    // T22：骑士击杀归因 → 英雄经验与击杀计数
    if (e.lastHitSource === 'hero') {
      this.heroKills += 1;
      this.heroGainXp(HERO_XP[e.type] || 3);
    }
    this.addText(e.x, e.y - 0.45, `+${bounty}`, '#ffd54f', 17);
    this.addEffect({ type: 'puff', x: e.x, y: e.y, r: e.def.radius * 1.5, color: e.def.split ? '#8fd25e' : '#e8dcc0', ttl: 0.25, max: 0.25, kind: e.def.split ? 'splat' : 'dust' });
    if (e.engagedBy) {
      e.engagedBy.engagedEnemy = null;
      e.engagedBy = null;
    }
    const split = e.def.split;
    if (split) {
      for (let i = 0; i < split.count; i++) {
        const d = Math.max(0, Math.min(PATH.length - 0.05, e.dist + (i === 0 ? -0.18 : 0.16)));
        this.spawnEnemy(split.type, { dist: d, hpScale: e.hpScale });
      }
    }
    this._sndEmit('enemyDie', { type: e.type }, 'enemyDie', 0.12); // T20a 死亡瞬间（同帧多杀合并节流）
    this.emit('kill', { type: e.type, boss: !!e.def.boss, x: e.x, y: e.y });
  }

  damageSoldier(s, amount) {
    if (!s || !s.alive) return;
    let mult = 1;
    for (const tw of this.towers) {
      if (tw.type !== 'barracks' || tw.branch !== 'paladin' || !tw.soldiers) continue;
      const reduce = TOWERS.barracks.branches.paladin.stats.auraReduce;
      const radius = TOWERS.barracks.branches.paladin.stats.auraRadius;
      for (const p of tw.soldiers) {
        if (p.alive && dist(p.x, p.y, s.x, s.y) <= radius) { mult = 1 - reduce; break; }
      }
      if (mult < 1) break;
    }
    s.hp -= amount * mult;
    if (s.hp <= 0) {
      s.hp = 0;
      s.alive = false;
      if (s.guard) { s.expired = true; s.life = 0; }
      else s.respawn = RESPAWN_TIME;
      const e = s.engagedEnemy;
      if (e) {
        if (e.engagedBy === s) e.engagedBy = null;
        s.engagedEnemy = null;
      }
      s.target = null;
      this.addEffect({ type: 'puff', x: s.x, y: s.y, r: 0.3, color: '#d9c7a3', ttl: 0.3, max: 0.3 });
      this.emit('soldierDown', {});
    } else {
      this._sndEmit('soldierHurt', {}, 'soldierHurt', 0.15); // T20a 士兵掉血（非死亡帧）
    }
  }

  updateEnemies(dt) {
    const now = this.time;
    const len = PATH.length;
    const endPt = PATH.points[PATH.points.length - 1];
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.dead || e.leaked) continue;
      e.flash = Math.max(0, e.flash - dt);

      // 灼烧（魔法伤害，无视护甲）
      if (e.burn.length) {
        for (let b = e.burn.length - 1; b >= 0; b--) {
          const burn = e.burn[b];
          burn.remaining -= dt;
          this.applyDamage(e, burn.dps * dt, 'magic');
          if (burn.remaining <= 0) e.burn.splice(b, 1);
          if (e.dead) break;
        }
        if (e.dead) continue;
      }

      // T13a：脱战回血（距上次受伤 ≥ delay 后按 maxHp×pct 每秒回复；灼烧 tick 会刷新 lastHit 天然克制）
      if (e.def.regen && !e.dead && !e.leaked && this.time - e.lastHit >= e.def.regen.delay && e.hp < e.maxHp) {
        e.hp = Math.min(e.maxHp, e.hp + e.maxHp * e.def.regen.pct * dt);
      }

      // 祭司治疗光环
      if (e.def.heal) {
        e.healTimer -= dt;
        if (e.healTimer <= 0) {
          e.healTimer = e.def.heal.interval;
          const { radius, pct } = e.def.heal;
          let healed = false;
          for (const o of this.enemies) {
            if (o.dead || o.leaked || o === e) continue;
            if (dist(o.x, o.y, e.x, e.y) <= radius && o.hp < o.maxHp) {
              o.hp = Math.min(o.maxHp, o.hp + o.maxHp * pct);
              healed = true;
            }
          }
          if (healed) {
            this.addEffect({ type: 'ring', x: e.x, y: e.y, r0: 0.3, r1: radius, color: '#7ee07e', ttl: 0.5, max: 0.5 });
            this.emit('heal', {});
          }
        }
      }

      // 战鼓萨满：周期性为周围敌人加速并增伤
      if (e.def.haste) {
        e.hasteTimer -= dt;
        if (e.hasteTimer <= 0) {
          e.hasteTimer = e.def.haste.interval;
          const H = e.def.haste;
          let boosted = false;
          for (const o of this.enemies) {
            if (o.dead || o.leaked || o === e) continue;
            if (dist(o.x, o.y, e.x, e.y) <= H.radius) {
              o.hasteUntil = now + H.duration;
              o.hasteSpeed = H.speed;
              o.hasteDmg = H.damage;
              boosted = true;
            }
          }
          if (boosted) {
            this.addEffect({ type: 'ring', x: e.x, y: e.y, r0: 0.3, r1: H.radius, color: '#ffb347', ttl: 0.5, max: 0.5 });
            this.emit('haste', {});
          }
        }
      }

      // Boss 血量阈值召唤
      if (e.def.summonAt) {
        while (e.summonIdx < e.def.summonAt.length && e.hp / e.maxHp <= e.def.summonAt[e.summonIdx]) {
          e.summonIdx += 1;
          for (let k = 0; k < e.def.summonCount; k++) {
            const d = Math.max(0, e.dist - 0.4 - k * 0.35);
            this.spawnEnemy(e.def.summonType, { dist: d, hpScale: e.hpScale });
          }
          this.addEffect({ type: 'ring', x: e.x, y: e.y, r0: 0.4, r1: 1.8, color: '#ff6b6b', ttl: 0.45, max: 0.45 });
          const sn = ENEMIES[e.def.summonType] ? ENEMIES[e.def.summonType].name : '援军';
          this.addText(e.x, e.y - 1.1, `召唤${sn}！`, '#ff8a80', 20);
          this.emit('summon', {});
        }
      }

      if (e.stunUntil > now) continue;

      // T22：盾墙嘲讽——强制转火攻击骑士（脱离士兵锁定、停止推进，原地近战骑士）
      if (e.tauntUntil > now) {
        if (e.engagedBy) {
          if (e.engagedBy.engagedEnemy === e) e.engagedBy.engagedEnemy = null;
          e.engagedBy = null;
        }
        e.meleeTimer -= dt;
        if (e.meleeTimer <= 0) {
          e.meleeTimer = 1.0;
          const dmg = (e.def.melee || 0) * (e.hasteUntil > now ? 1 + (e.hasteDmg || 0) : 1);
          this._sndEmit('enemyMelee', { type: e.type }, 'enemyMelee', 0.15);
          this.damageHero(dmg);
        }
        continue;
      }

      // 被士兵拦截：原地近战
      if (e.engagedBy) {
        const s = e.engagedBy;
        if (!s.alive) {
          e.engagedBy = null;
        } else {
          e.meleeTimer -= dt;
          if (e.meleeTimer <= 0) {
            e.meleeTimer = 1.0;
            const dmg = (e.def.melee || 0) * (e.hasteUntil > now ? 1 + (e.hasteDmg || 0) : 1);
            this._sndEmit('enemyMelee', { type: e.type }, 'enemyMelee', 0.15); // T20a 近战命中帧
            this.damageSoldier(s, dmg);
          }
          continue;
        }
      }

      // 前进（受减速 / 加速 / 模式移速影响）
      e.dist += this.enemySpeed(e) * dt;
      // T20a：敌人前进音效事件（步行/飞行分开节流，各 0.35s 内首个满足者触发；被拦截/眩晕者不走路不发声）
      this._sndEmit('enemyStep', { type: e.type, flying: !!e.def.flying }, e.def.flying ? 'enemyStepF' : 'enemyStep', 0.35);
      if (e.dist >= len) {
        e.leaked = true;
        this.lives -= e.def.leak;
        this.stats.leaks += 1;
        this.addText(endPt.x, endPt.y - 0.9, `-${e.def.leak}`, '#ff6b6b', 22);
        this.emit('leak', { leak: e.def.leak });
        continue;
      }
      const p = posAtDistInto(PATH, e.dist, _ptMove);
      e.x = p.x;
      e.y = p.y;
    }
    if (this.enemies.some((e) => e.dead || e.leaked)) {
      this.enemies = this.enemies.filter((e) => !e.dead && !e.leaked);
    }
  }

  // ---------- 内部：士兵 / 塔 / 弹道 / 区域 ----------

  // T28：生成单名士兵并加入兵营编队（spawnSoldiers / syncSoldiers 共用；fx=true 时补一段入场烟尘）
  _addSoldier(t, idx, st, fx) {
    const off = SOLDIER_OFFSETS[idx] || { dx: 0, dy: 0 };
    const s = {
      id: this.soldierSeq++,
      tower: t,
      idx,
      homeX: t.rally.x + off.dx,
      homeY: t.rally.y + off.dy,
      x: t.rally.x + off.dx,
      y: t.rally.y + off.dy,
      hp: st.soldierHp,
      maxHp: st.soldierHp,
      dmg: st.soldierDmg,
      cd: st.soldierCd,
      atkTimer: 0,
      alive: true,
      respawn: 0,
      engagedEnemy: null,
      target: null,
      retargetT: 0,
    };
    this.soldiers.push(s);
    t.soldiers.push(s);
    if (fx) this.addEffect({ type: 'puff', x: s.x, y: s.y, r: 0.22, color: '#ffe08a', ttl: 0.25, max: 0.25 });
    return s;
  }

  spawnSoldiers(t) {
    const st = getTowerStats(t);
    t.soldiers = [];
    for (let i = 0; i < st.soldierCount; i++) this._addSoldier(t, i, st, false);
  }

  syncSoldiers(t, heal) {
    const st = getTowerStats(t);
    for (const s of t.soldiers) {
      s.maxHp = st.soldierHp;
      s.dmg = st.soldierDmg;
      s.cd = st.soldierCd;
      if (heal && s.alive) s.hp = s.maxHp;
    }
    // T28：士兵数量随兵营等级同步（L1 3 → L2 4 → L3 5 → L4 6）
    // 升阶：按新 soldierCount 在驻点阵位补齐新兵（满血入场，带一小段烟尘）；
    // 兜底：若配置数量变少则从队尾回收士兵并解除接敌互锁（正常升级路径不会走到）。
    const want = Math.max(0, st.soldierCount | 0);
    if (t.soldiers.length < want) {
      let nextIdx = 0;
      for (const s of t.soldiers) if (s.idx >= nextIdx) nextIdx = s.idx + 1;
      while (t.soldiers.length < want) this._addSoldier(t, nextIdx++, st, true);
    } else if (t.soldiers.length > want) {
      while (t.soldiers.length > want) {
        const s = t.soldiers.pop();
        const e = s.engagedEnemy;
        if (e) { if (e.engagedBy === s) e.engagedBy = null; s.engagedEnemy = null; }
        s.target = null;
        s.removed = true;
      }
      this.soldiers = this.soldiers.filter((s) => !s.removed);
    }
  }

  // T11：士兵索敌——迎击半径（兵营 range / GUARD_STATS.range）内最近的未拦截地面敌人；
  // 同伴已接敌目标附近者优先接应；blockCap 满员时原地待命
  findSoldierTarget(s, engageR, blockCap) {
    const squad = s.tower ? s.tower.soldiers : this.guards;
    let engagedCount = 0;
    for (const p of squad) if (p.alive && p.engagedEnemy) engagedCount += 1;
    if (engagedCount >= blockCap) return null;
    let best = null;
    let bestScore = Infinity;
    for (const e of this.enemies) {
      if (e.dead || e.leaked || e.def.flying || e.engagedBy) continue;
      if (dist(e.x, e.y, s.homeX, s.homeY) > engageR + (e.def.radius || 0)) continue;
      // 接应分：目标与同伴当前敌人的距离（越近越优先，上限 3 格封顶），叠加自身距离
      let assist = Infinity;
      for (const p of squad) {
        if (p !== s && p.alive && p.engagedEnemy) {
          assist = Math.min(assist, dist(e.x, e.y, p.engagedEnemy.x, p.engagedEnemy.y));
        }
      }
      const score = Math.min(assist, 3) * 2 + dist(e.x, e.y, s.x, s.y);
      if (score < bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  updateSoldiers(dt) {
    let dirty = false;
    for (const s of this.soldiers) {
      if (s.guard) {
        s.life -= dt;
        if (s.life <= 0) {
          s.alive = false;
          s.expired = true;
          dirty = true;
          const e = s.engagedEnemy;
          if (e) { if (e.engagedBy === s) e.engagedBy = null; s.engagedEnemy = null; }
          s.target = null;
          continue;
        }
      }
      if (!s.alive) {
        if (s.expired || s.guard) continue;
        s.respawn -= dt;
        if (s.respawn <= 0) {
          s.alive = true;
          s.hp = s.maxHp;
          s.x = s.homeX;
          s.y = s.homeY;
          s.engagedEnemy = null;
          s.target = null;
          s.retargetT = 0;
          this.addEffect({ type: 'puff', x: s.x, y: s.y, r: 0.22, color: '#ffe08a', ttl: 0.25, max: 0.25 });
        }
        continue;
      }
      if (s.engagedEnemy) {
        const e = s.engagedEnemy;
        if (e.dead || e.leaked || e.engagedBy !== s) {
          s.engagedEnemy = null;
          if (e.engagedBy === s) e.engagedBy = null;
        } else {
          s.atkTimer -= dt;
          if (s.atkTimer <= 0) {
            s.atkTimer = s.cd;
            const bf = s.tower ? this.towerBuff(s.tower) : null;
            this.applyDamage(e, s.dmg * (bf ? bf.dmg : 1), 'physical');
            this._sndEmit('soldierStrike', {}, 'soldierStrike', 0.15); // T20a 士兵挥击命中帧（对应 renderer _fxSlash 时机）
            this.addEffect({ type: 'tracer', x1: s.x, y1: s.y - 0.15, x2: e.x, y2: e.y, color: '#fff1c9', ttl: 0.07, max: 0.07, kind: 'slash', fromId: s.id });
          }
          continue;
        }
      }
      // ---- v0.10 迎击 / 追击 ----
      const st = s.tower ? getTowerStats(s.tower) : GUARD_STATS;
      const engageR = st.range || 2.0;
      s.retargetT = (s.retargetT == null ? 0 : s.retargetT) - dt;
      if (s.retargetT <= 0 || (s.target && (s.target.dead || s.target.leaked || s.target.engagedBy))) {
        s.retargetT = SOLDIER_AI.retarget;
        s.target = this.findSoldierTarget(s, engageR, st.blockCap);
      }
      const tgt = s.target;
      let chase = null;
      if (tgt && !tgt.dead && !tgt.leaked && !tgt.engagedBy) {
        const dHome = dist(tgt.x, tgt.y, s.homeX, s.homeY);
        const dSelf = dist(s.x, s.y, s.homeX, s.homeY);
        if (dHome <= engageR + (tgt.def.radius || 0) && dSelf < SOLDIER_AI.leash) {
          chase = tgt; // 追击目标（leash 离驻点 2.6 格上限，到顶放弃并返回）
        } else {
          s.target = null;
        }
      }
      if (chase) {
        const d = dist(s.x, s.y, chase.x, chase.y);
        if (d <= BLOCK_RADIUS + (chase.def.radius || 0)) {
          // 接敌锁定（互锁：enemy.engagedBy ↔ soldier.engagedEnemy）
          s.engagedEnemy = chase;
          chase.engagedBy = s;
          chase.meleeTimer = 0.5;
          s.target = null;
        } else {
          const step = Math.min(d, SOLDIER_AI.speed * dt);
          s.x += ((chase.x - s.x) / d) * step;
          s.y += ((chase.y - s.y) / d) * step;
        }
      } else {
        // 无目标：返回驻点（追击超时 / 待命重置）
        const d = dist(s.x, s.y, s.homeX, s.homeY);
        if (d > 0.05) {
          const step = Math.min(d, SOLDIER_AI.speed * dt);
          s.x += ((s.homeX - s.x) / d) * step;
          s.y += ((s.homeY - s.y) / d) * step;
        }
      }
    }
    if (dirty) {
      this.soldiers = this.soldiers.filter((s) => !s.expired);
      this.guards = this.guards.filter((s) => !s.expired);
    }
  }

  fireArrow(t, st, e) {
    let dmg = st.damage;
    let crit = false;
    if (st.crit && Math.random() < st.crit) { crit = true; dmg *= st.critMult; }
    this.addEffect({ type: 'tracer', x1: t.x, y1: t.y - 0.55, x2: e.x, y2: e.y, color: '#ffe8b0', ttl: 0.09, max: 0.09, kind: 'arrow', crit });
    this.applyDamage(e, dmg, 'physical', crit ? { text: `暴击 ${Math.round(dmg)}`, color: '#ffd54f', size: 22 } : {});
    // T20 收口：塔系开火统一走 towerFire 单一事件源（audio 按载荷 type 分档播放），消除与旧 arrow/mage/frost/tesla/cannon 直发的双发窗口
    this._sndEmit('towerFire', { type: t.type }, 'towerFire.' + t.type, 0.08);
    this._sndEmit('towerHit', { type: t.type }, 'towerHit.' + t.type, 0.1); // T20a 箭塔为即时命中（hitscan）
  }

  fireMage(t, st, e) {
    let dmg = st.damage;
    if (st.armorBonus && (e.def.armor || 0) > 0) dmg *= 1 + st.armorBonus;
    const color = t.branch === 'pyro' ? '#ff9d3c' : t.branch === 'arcane' ? '#c39bff' : '#8fc7ff';
    this.addEffect({ type: 'beam', x1: t.x, y1: t.y - 0.75, x2: e.x, y2: e.y, color, ttl: 0.14, max: 0.14, variant: t.branch || 'base' });
    this.applyDamage(e, dmg, 'magic');
    // T20 收口：改走 towerFire 单一事件源
    this._sndEmit('towerFire', { type: t.type }, 'towerFire.' + t.type, 0.08);
    this._sndEmit('towerHit', { type: t.type }, 'towerHit.' + t.type, 0.1); // T20a 法师塔为即时命中
    if (e.dead) return;
    if (st.burnMult) {
      const maxStacks = st.burnStacks || 1;
      if (e.burn.length >= maxStacks) e.burn.shift();
      e.burn.push({ dps: st.damage * st.burnMult, remaining: st.burnDuration });
      this.addEffect({ type: 'puff', x: e.x, y: e.y - 0.15, r: 0.2, color: '#ff8c42', ttl: 0.22, max: 0.22 });
    }
    if (st.stunChance && Math.random() < st.stunChance) {
      e.stunUntil = this.time + st.stunDuration;
      this.addText(e.x, e.y - 0.65, '眩晕', '#c39bff', 18);
    }
  }

  fireVenom(t, st, e) {
    const tx = e.x, ty = e.y;
    this.addEffect({ type: 'ring', x: tx, y: ty, r0: 0.22, r1: st.splash, color: '#a8e05a', ttl: 0.3, max: 0.3, variant: 'venom' });
    this.addEffect({ type: 'puff', x: tx, y: ty, r: st.splash * 0.55, color: '#9bd85a', ttl: 0.35, max: 0.35, kind: 'venom' });
    this._sndEmit('towerFire', { type: t.type }, 'towerFire.' + t.type, 0.08);
    for (const o of this.enemies) {
      if (o.dead || o.leaked) continue;
      if (dist(o.x, o.y, tx, ty) <= st.splash + (o.def.radius || 0) * 0.4) {
        let dmg = st.damage * (o === e ? 1 : 0.78);
        if (st.armorBonus && (o.def.armor || 0) > 0) dmg *= 1 + st.armorBonus;
        this.applyDamage(o, dmg, 'magic');
      }
    }
    this.zones.push({ x: tx, y: ty, r: st.cloudRadius, remaining: st.cloudDuration, dps: st.cloudDps, air: true, venom: true });
    if (this.zones.length > 60) this.zones.splice(0, this.zones.length - 60);
    this._sndEmit('towerHit', { type: t.type }, 'towerHit.' + t.type, 0.1);
  }

  fireBallista(t, st, e) {
    let dmg = st.damage;
    if (st.bossBonus && e.def.boss) dmg *= 1 + st.bossBonus;
    this.addEffect({ type: 'beam', x1: t.x, y1: t.y - 0.86, x2: e.x, y2: e.y - 0.12, color: '#ffe6a0', ttl: 0.12, max: 0.12, variant: 'bolt' });
    this._sndEmit('towerFire', { type: t.type }, 'towerFire.' + t.type, 0.08);
    this.applyDamage(e, dmg, 'physical', { armorPierce: st.armorPierce || 0 });
    if (st.splash) {
      this.addEffect({ type: 'ring', x: e.x, y: e.y, r0: 0.3, r1: st.splash, color: '#ffd88a', ttl: 0.28, max: 0.28 });
      for (const o of this.enemies) {
        if (o.dead || o.leaked || o === e || o.def.flying) continue;
        if (dist(o.x, o.y, e.x, e.y) <= st.splash + (o.def.radius || 0) * 0.4) {
          this.applyDamage(o, st.damage * 0.6, 'physical', { armorPierce: st.armorPierce || 0 });
        }
      }
    }
    this._sndEmit('towerHit', { type: t.type }, 'towerHit.' + t.type, 0.1);
  }

  fireFrost(t, st, e) {
    const tx = e.x, ty = e.y;
    this.addEffect({ type: 'beam', x1: t.x, y1: t.y - 0.75, x2: tx, y2: ty, color: '#9fe8ff', ttl: 0.16, max: 0.16, variant: 'frost' });
    this.addEffect({ type: 'ring', x: tx, y: ty, r0: 0.25, r1: st.splash, color: '#9fe8ff', ttl: 0.28, max: 0.28 });
    // T20 收口：改走 towerFire 单一事件源
    this._sndEmit('towerFire', { type: t.type }, 'towerFire.' + t.type, 0.08);
    for (const o of this.enemies) {
      if (o.dead || o.leaked) continue;
      if (dist(o.x, o.y, tx, ty) <= st.splash + (o.def.radius || 0) * 0.4) {
        this.applyDamage(o, st.damage * (o === e ? 1 : 0.75), 'magic');
        if (o.dead) continue;
        this.applySlow(o, st.slow || 0, st.slowDuration || 0);
        if (st.freezeChance && Math.random() < st.freezeChance) {
          o.stunUntil = Math.max(o.stunUntil, this.time + st.freezeDuration);
          this.addText(o.x, o.y - 0.7, '冻结', '#9fe8ff', 17);
        }
      }
    }
    this._sndEmit('towerHit', { type: t.type }, 'towerHit.' + t.type, 0.1); // T20a 冰霜溅射判定结束后统一发命中事件
  }

  fireTesla(t, st, e) {
    const hit = [e];
    let cur = e;
    let px = t.x, py = t.y - 0.9;
    const maxN = Math.max(1, st.chains || 1);
    // T20 收口：改走 towerFire 单一事件源
    this._sndEmit('towerFire', { type: t.type }, 'towerFire.' + t.type, 0.08);
    for (let i = 0; i < maxN && cur; i++) {
      this.addEffect({ type: 'beam', x1: px, y1: py, x2: cur.x, y2: cur.y - 0.15, color: i === 0 ? '#ffe066' : '#bff0ff', ttl: 0.14, max: 0.14, variant: 'lightning' });
      let dmg = st.damage * Math.pow(st.falloff || 0.7, i);
      if (st.armorBonus && (cur.def.armor || 0) > 0) dmg *= 1 + st.armorBonus;
      const tx = cur.x, ty = cur.y;
      this.applyDamage(cur, dmg, 'magic');
      if (!cur.dead && st.stunChance && i === 0 && Math.random() < st.stunChance) {
        cur.stunUntil = Math.max(cur.stunUntil, this.time + st.stunDuration);
        this.addText(tx, ty - 0.7, '麻痹', '#ffe066', 17);
      }
      px = tx; py = ty - 0.15;
      let nxt = null, nd = Infinity;
      for (const o of this.enemies) {
        if (o.dead || o.leaked || hit.includes(o)) continue;
        const d = dist(o.x, o.y, tx, ty);
        if (d <= (st.chainRange || 1.6) && d < nd) { nd = d; nxt = o; }
      }
      if (nxt) hit.push(nxt);
      cur = nxt;
    }
    this._sndEmit('towerHit', { type: t.type }, 'towerHit.' + t.type, 0.1); // T20a 电塔主目标必中，连锁结束后统一发命中事件
  }

  updateTowers(dt) {
    for (const t of this.towers) {
      if (t.type === 'barracks' || t.type === 'support') continue;
      if (t.cd > 0) t.cd -= dt;
      if (t.cd > 0) continue;
      const raw = getTowerStats(t);
      const bf = this.towerBuff(t);
      const st = {
        ...raw,
        damage: (raw.damage || 0) * bf.dmg,
        cooldown: (raw.cooldown || 1) / bf.rate,
        range: (raw.range || 0) + bf.rangeAdd,
      };

      if (t.type === 'artillery') {
        let target = null;
        for (const e of this.enemies) {
          if (e.dead || e.leaked || e.def.flying) continue;
          const d = dist(t.x, t.y, e.x, e.y);
          if (d <= st.range && d >= st.minRange) {
            if (!target || e.dist > target.dist) target = e;
          }
        }
        if (!target) { t.cd = 0; continue; }
        const speed = 9;
        const flight = Math.max(0.3, Math.min(0.9, dist(t.x, t.y, target.x, target.y) / speed));
        const lead = target.engagedBy || target.stunUntil > this.time ? 0 : this.enemySpeed(target) * flight;
        const pred = posAtDistInto(PATH, Math.min(PATH.length - 0.05, target.dist + lead), _ptPred);
        this.projectiles.push({
          x0: t.x, y0: t.y - 0.35, x1: pred.x, y1: pred.y,
          t: 0, ttl: flight,
          splash: st.splash, damage: st.damage,
          oil: !!st.zoneDps, zoneDps: st.zoneDps || 0, zoneDuration: st.zoneDuration || 0, zoneRadius: st.zoneRadius || 0,
          kind: st.zoneDps ? 'oil' : (st.splash >= 2 ? 'heavy' : 'normal'),
        });
        t.cd = st.cooldown;
        this.addEffect({ type: 'puff', x: t.x, y: t.y - 0.35, r: 0.22, color: '#ffe0a3', ttl: 0.18, max: 0.18 });
        // T20 收口：改走 towerFire 单一事件源
        this._sndEmit('towerFire', { type: t.type }, 'towerFire.' + t.type, 0.08);
        continue;
      }

      const targets = [];
      for (const e of this.enemies) {
        if (e.dead || e.leaked) continue;
        if (dist(t.x, t.y, e.x, e.y) <= st.range) targets.push(e);
      }
      if (!targets.length) { t.cd = 0; continue; }
      targets.sort((a, b) => b.dist - a.dist);

      if (t.type === 'venom') {
        this.fireVenom(t, st, targets[0]);
        t.cd = st.cooldown;
        continue;
      }
      if (t.type === 'ballista') {
        let best = null, bestScore = -Infinity;
        for (const e of this.enemies) {
          if (e.dead || e.leaked || e.def.flying) continue;
          if (dist(t.x, t.y, e.x, e.y) > st.range) continue;
          const score = (e.def.boss ? 1e7 : 0) + e.hp * (1 + (e.def.armor || 0));
          if (score > bestScore) { bestScore = score; best = e; }
        }
        if (!best) { t.cd = 0; continue; }
        this.fireBallista(t, st, best);
        t.cd = st.cooldown;
        continue;
      }
      if (t.type === 'frost') {
        this.fireFrost(t, st, targets[0]);
        t.cd = st.cooldown;
        continue;
      }
      if (t.type === 'tesla') {
        this.fireTesla(t, st, targets[0]);
        t.cd = st.cooldown;
        continue;
      }
      const n = Math.min(st.targets || 1, targets.length);
      for (let i = 0; i < n; i++) {
        const e = targets[i];
        if (e.dead) continue;
        if (t.type === 'arrow') this.fireArrow(t, st, e);
        else this.fireMage(t, st, e);
      }
      t.cd = st.cooldown;
    }
  }

  updateProjectiles(dt) {
    for (const p of this.projectiles) {
      p.t += dt;
      if (p.t < p.ttl) continue;
      p.done = true;
      this.addEffect({ type: 'explosion', x: p.x1, y: p.y1, r: p.splash, color: p.oil ? '#ff8c42' : '#ffe0a3', ttl: 0.35, max: 0.35 });
      // T20a：炮弹落点命中判定（本引擎仅 artillery 走弹道，命中点统一在弹道落地处理处）
      this._sndEmit('towerHit', { type: 'artillery' }, 'towerHit.artillery', 0.1);
      for (const e of this.enemies) {
        if (e.dead || e.leaked || e.def.flying) continue;
        if (dist(e.x, e.y, p.x1, p.y1) <= p.splash + (e.def.radius || 0) * 0.5) {
          this.applyDamage(e, p.damage, 'physical');
        }
      }
      if (p.oil) {
        this.zones.push({ x: p.x1, y: p.y1, r: p.zoneRadius, remaining: p.zoneDuration, dps: p.zoneDps });
      }
    }
    this.projectiles = this.projectiles.filter((p) => !p.done);
  }

  updateZones(dt) {
    if (!this.zones.length) return;
    for (const z of this.zones) {
      z.remaining -= dt;
      for (const e of this.enemies) {
        if (e.dead || e.leaked) continue;
        if (e.def.flying && !z.air) continue;
        if (dist(e.x, e.y, z.x, z.y) <= z.r) this.applyDamage(e, z.dps * dt, 'magic');
      }
    }
    this.zones = this.zones.filter((z) => z.remaining > 0);
  }

  // ---------- 效果 ----------

  addEffect(fx) {
    fx.max = fx.max ?? fx.ttl;
    this.effects.push(fx);
    if (this.effects.length > 400) this.effects.splice(0, this.effects.length - 400);
  }

  addText(x, y, text, color, size) {
    this.addEffect({ type: 'text', x, y, text, color: color || '#fff', size: size || 20, ttl: 0.9, max: 0.9 });
  }

  updateEffects(dt) {
    if (!this.effects.length) return;
    for (const fx of this.effects) fx.ttl -= dt;
    this.effects = this.effects.filter((fx) => fx.ttl > 0);
  }

  // ---------- 主循环 ----------

  update(dtRaw) {
    if (this.paused) return;
    if (this.phase !== 'prepare' && this.phase !== 'wave') return;
    const dt = Math.min(0.1, Math.max(0, dtRaw)) * this.speed;
    this.time += dt;
    this.totalTime += dt;
    if (this.gold > this.maxGold) this.maxGold = this.gold;

    if (this.phase === 'prepare') {
      this.prepareTimer -= dt;
      if (this.prepareTimer <= 0) this.startNextWave(false);
    }

    this.tickSkills(dt);
    if (this.phase === 'wave') {
      this.waveTime += dt;
      this.updateSpawns();
      this.updateZones(dt);
      this.updateTowers(dt);
      this.updateSoldiers(dt);
      this.updateHero(dt);
      this.updateEnemies(dt);
      this.updateProjectiles(dt);
      this.updateHeroWaves(dt);
    } else if (this.phase === 'prepare') {
      this.updateHero(dt);
      this.updateHeroWaves(dt); // 清场瞬间残留剑气继续飞行/消散
    }

    this.updateEffects(dt);
    // T15 修复：每帧检查提前召唤记账队列——某波敌人（含漏怪）全部离场即立即结算该波奖励
    this._settlePendingWaveRewards();
    this.checkState();
  }

  // T15 修复：被提前召唤的波次，其敌人全部离场（击杀或漏怪）时立即结算该波奖励并提示。
  // 结算后从 deferredWaveReward 扣除对应额，避免 onWaveCleared 重复发放；总额不变。
  _settlePendingWaveRewards() {
    if (!this.pendingWaveRewards || !this.pendingWaveRewards.length) return;
    for (let i = this.pendingWaveRewards.length - 1; i >= 0; i--) {
      const item = this.pendingWaveRewards[i];
      const alive = this.enemies.some((e) => e.waveNo === item.wave && !e.dead && !e.leaked);
      if (alive) continue;
      this.gold += item.reward;
      if (this.gold > this.maxGold) this.maxGold = this.gold;
      this.lastReward = item.reward;
      this.deferredWaveReward = Math.max(0, this.deferredWaveReward - item.reward);
      this.pendingWaveRewards.splice(i, 1);
      this.emit('waveRewardPaid', { wave: item.wave, reward: item.reward });
    }
  }

  onWaveCleared() {
    const n = this.wave;
    this.wavesCleared = n;
    // T26 修复：本波奖励 + T15 补记的提前出波波间奖励，无论清场后进入波间还是终局胜利都一并结算。
    // （旧行为：胜利分支提前 return，导致提前召唤终局波时补记奖励与末波奖励双双漏发，deferredWaveReward 残留非 0）
    this.lastReward = waveReward(n) + this.deferredWaveReward;
    this.deferredWaveReward = 0;
    this.earlyKillActive = false;
    this.gold += this.lastReward;
    if (this.gold > this.maxGold) this.maxGold = this.gold;
    if (n >= this.waveCount()) {
      this.phase = 'victory';
      this.result = this.buildResult(true);
      this.emit('victory', {});
      this.emit('phase', { phase: 'over' }); // T22：phase 流转（胜负同归 over）
      return;
    }
    this.phase = 'prepare';
    this.prepareTimer = (n + 1 >= LATE_FROM_WAVE) ? LATE_PREP_TIME : PREP_TIME;
    this.emit('phase', { phase: 'prepare' }); // T22：phase 流转
  }

  checkState() {
    if (this.phase !== 'prepare' && this.phase !== 'wave') return;
    if (this.lives <= 0) {
      this.lives = 0;
      this.phase = 'defeat';
      this.result = this.buildResult(false);
      this.paused = false;
      this.emit('defeat', {});
      this.emit('phase', { phase: 'over' }); // T22：phase 流转
      return;
    }
    if (this.phase === 'wave' && this.spawnPtr >= this.spawnQueue.length && this.enemies.length === 0) {
      this.onWaveCleared();
    }
  }

  buildResult(victory) {
    const mode = this.mode || MODES.normal;
    const maxL = this.startLives || START_LIVES;
    let stars = 0;
    if (victory && mode.starMode) {
      stars = this.lives >= maxL ? 3 : this.lives >= Math.ceil(maxL / 2) ? 2 : 1;
    }
    return {
      victory,
      stars,
      lives: this.lives,
      maxLives: maxL,
      gold: this.gold,
      kills: this.stats.kills,
      leaks: this.stats.leaks,
      time: this.totalTime,
      mapId: ACTIVE_MAP.id,
      baseMapId: ACTIVE_MAP.mapId || ACTIVE_MAP.id,
      modeId: mode.id,
      wave: this.wave,
      wavesCleared: this.wavesCleared,
      endless: !!mode.endless,
      skillsUsed: this.skillsUsed,
      towerTypes: Object.keys(this.buildCounts).length,
      maxGold: this.maxGold,
      bossKilled: { ...this.bossKilled },
      // T22：行为成就统计 + 英雄成长快照
      heroKills: this.heroKills || 0,
      heroLevel: this.hero ? this.hero.level : 1,
      earlyCalls: this.earlyCalls || 0,
    };
  }
}
