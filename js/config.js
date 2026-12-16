// 《隘口守卫》全部数值配置（数据驱动，调平衡只改这里）
// 结构：基础常量 → 路径生成 → 防御塔/敌人/技能/英雄/模式/成就 → 多关卡（地图 + 波次）→ 活动上下文（useMap）

export const COLS = 32;
export const ROWS = 12;
export const CELL = 64; // 逻辑像素/格

// ================= 路径生成 =================

// 经典关（赤岩隘口）路线锚点：v0.10 蜿蜒化前的六点原值保留（仅作历史参考，路径以 MAP_DEFS.pass 为准）
export const ROAD_ANCHORS = [
  { x: 1.5, y: 2.5 },
  { x: 28.5, y: 2.5 },
  { x: 28.5, y: 8.5 },
  { x: 1.5, y: 8.5 },
  { x: 1.5, y: 10.5 },
  { x: 26.5, y: 10.5 },
];

// 每段正弦摆动参数（沿左法线 n=(-dy,dx)）：A 振幅、bias 偏移、k/φ 双正弦相位
const ROAD_SWING = [
  { A: 0.20, bias: 0.06, k1: 3, p1: 0.6, k2: 6.5, p2: 2.1 },   // P0→P1 →
  { A: 0.20, bias: -0.06, k1: 1, p1: 1.4, k2: 2.5, p2: 0.3 }, // P1→P2 ↓
  { A: 0.20, bias: 0.06, k1: 3, p1: 2.6, k2: 6.0, p2: 4.4 },  // P2→P3 ←
  { A: 0.12, bias: 0, k1: 1, p1: 0.9, k2: 2.0, p2: 1.7 },     // P3→P4 ↓
  { A: 0.12, bias: -0.03, k1: 3, p1: 1.1, k2: 6.0, p2: 3.3 }, // P4→P5 →
];

// 纯函数：锚点 → 弯曲乡间小路采样点（无 DOM / 无 Math.random，Node 可跑）
// 1) 中间拐角做半径 R=0.5 格圆角（二次贝塞尔取 5 点）；
// 2) 直段按双正弦 + bias 沿左法线摆动，端点 W(s)=0 保证首尾精确落在锚点；
// 3) 采样步长 Δs=0.2 格，首点=P0、末点=最后锚点。
export function buildRoadPoints(anchors, swing) {
  const SW = swing || ROAD_SWING;
  const R = 0.5;
  const STEP = 0.2;
  const TAU = Math.PI * 2;
  const smooth = (x) => {
    const t = Math.max(0, Math.min(1, x));
    return t * t * (3 - 2 * t);
  };
  const out = [];
  const push = (x, y) => {
    if (out.length) {
      const last = out[out.length - 1];
      if (Math.abs(x - last.x) < 1e-7 && Math.abs(y - last.y) < 1e-7) return;
    }
    out.push({ x, y });
  };
  const n = anchors.length;
  push(anchors[0].x, anchors[0].y);
  for (let i = 0; i < n - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L = Math.hypot(dx, dy);
    const ux = dx / L;
    const uy = dy / L;
    const nx = -uy; // 左法线
    const ny = ux;
    const s0 = i >= 1 ? R : 0;        // 起点圆角裁切
    const s1 = i <= n - 3 ? L - R : L; // 终点圆角裁切
    const Lt = s1 - s0;
    const sw = SW[i] || { A: 0, bias: 0, k1: 1, p1: 0, k2: 1, p2: 0 };
    const steps = Math.max(1, Math.ceil(Lt / STEP));
    for (let k = 0; k <= steps; k++) {
      const ss = Math.min(Lt, k * STEP);
      const u = Lt > 0 ? ss / Lt : 0;
      const W = smooth(ss / 0.6) * smooth((Lt - ss) / 0.6);
      const wave = 0.62 * Math.sin(TAU * sw.k1 * u + sw.p1) + 0.38 * Math.sin(TAU * sw.k2 * u + sw.p2);
      const d = W * (sw.A * wave + sw.bias);
      const s = s0 + ss;
      push(a.x + ux * s + nx * d, a.y + uy * s + ny * d);
    }
    // 拐角圆角：Q0(裁切点) → 控制点=锚点 → Q2(下一段裁切点)，二次贝塞尔取 8 点
    // （v0.11：4 点时近直线拐角弦长可达 0.25 超 road-check 0.23 上限，加密到 8 点）
    if (i <= n - 3) {
      const c = anchors[i + 1];
      const next = anchors[i + 2];
      const l2 = Math.hypot(next.x - c.x, next.y - c.y);
      const vx = (next.x - c.x) / l2;
      const vy = (next.y - c.y) / l2;
      const q0x = c.x - ux * R, q0y = c.y - uy * R;
      const q2x = c.x + vx * R, q2y = c.y + vy * R;
      for (let j = 1; j <= 8; j++) {
        const t = j / 8;
        const it = 1 - t;
        const x = it * it * q0x + 2 * it * t * c.x + t * t * q2x;
        const y = it * it * q0y + 2 * it * t * c.y + t * t * q2y;
        push(x, y);
      }
    }
  }
  const last = anchors[n - 1];
  push(last.x, last.y);
  if (out.length) { out[0].x = anchors[0].x; out[0].y = anchors[0].y; }
  if (out.length) { out[out.length - 1].x = last.x; out[out.length - 1].y = last.y; }
  return out;
}

// ================= 经济 / 节奏常量 =================

export const SELL_RATE = 0.7;
export const PREP_TIME = 12;
export const LATE_PREP_TIME = 10;
export const LATE_FROM_WAVE = 12; // 第 12 波起准备期缩短为 10s
export const EARLY_BONUS = 10; // 波间提前开波奖励
export const EARLY_KILL_BONUS_PCT = 0.15; // 波内提前召唤下一波：至下一波全部入场期间击杀赏金加成
export const HP_SCALE_PER_WAVE = 0.10;
// 后期额外成长（可调）：默认关卡第 11 波起，每波在基础成长上再乘 (1 + extra * 超额波数)
export const BALANCE = {
  hpScalePerWave: HP_SCALE_PER_WAVE,
  lateFrom: 11,
  lateExtra: 0.2,
};

export const GROUP_PAUSE = 2.5; // 波内两组之间的停顿
export const GROUP_GAP = {
  swarm: 0.6, bat: 0.55, wolf: 0.6, scout: 0.7, militia: 1.0, shield: 1.0, flyer: 1.0,
  priest: 1.0, splitter: 1.0, boss: 1.0, golem: 1.2, shaman: 1.0, cavalry: 1.0, warlord: 1.0, titan: 1.0,
  pilgrim: 1.0, breaker: 0.9, idol: 1.0, idolEcho: 1.0,
};

// 兵营 / 士兵
export const RESPAWN_TIME = 8;
export const BLOCK_RADIUS = 0.9;    // 士兵与敌接敌（锁定）半径
export const GUARD_STATS = { soldierHp: 200, soldierDmg: 22, soldierCd: 0.85, blockCap: 2, range: 2.4, soldierCount: 3 };
// 士兵 AI（v0.10 迎击/追击）：speed 移动速度；leash 离 rally 点追击上限（到顶返回重置）；
// retarget 索敌节流秒数（避免每帧全扫 enemies）。兵营士兵的迎击半径取兵营 levels/branches 的 range 字段。
export const SOLDIER_AI = { speed: 2.2, leash: 2.6, retarget: 0.25 };

export function waveReward(n) {
  return 25 + 5 * n;
}

// ================= 防御塔 =================

// 防御塔：costs = [建造(L1), L1→L2, L2→L3, L3→L4(分支)]
// levels[0..2] 对应 L1..L3；branches 为 L4 二选一
export const TOWERS = {
  arrow: {
    name: '箭塔', en: 'Arrow Tower',
    glyph: '箭',
    role: '物理单体 · 可对空', roleEn: 'Single-target physical · hits air',
    color: '#8a6239',
    accent: '#e2b552',
    costs: [70, 60, 90, 140],
    levels: [
      { damage: 22, cooldown: 0.8, range: 3.5, targets: 1 },
      { damage: 34, cooldown: 0.75, range: 3.8, targets: 1 },
      { damage: 50, cooldown: 0.7, range: 4.15, targets: 1 },
    ],
    branches: {
      marksman: {
        name: '神射手塔', en: 'Marksman Tower', glyph: '神', color: '#2f7d3a',
        desc: '射程 +20%，伤害 ×2.5，25% 暴击', descEn: 'Range +20%, damage ×2.5, 25% crit',
        stats: { damage: 125, cooldown: 0.7, range: 5.0, targets: 1, crit: 0.25, critMult: 2 },
      },
      repeater: {
        name: '连弩塔', en: 'Repeater Tower', glyph: '连', color: '#c0392b',
        desc: '同时攻击 3 个目标，攻速 +50%', descEn: 'Attacks 3 targets, attack speed +50%',
        stats: { damage: 50, cooldown: 0.467, range: 4.2, targets: 3 },
      },
    },
  },
  barracks: {
    name: '兵营', en: 'Barracks',
    glyph: '兵',
    role: '召唤士兵阻挡 · 仅对地', roleEn: 'Soldiers block the path · ground only',
    color: '#8b5e34',
    accent: '#d8b26a',
    costs: [80, 70, 100, 150],
    // T28：兵营每升一级士兵数量 +1（L1 3 → L2 4 → L3 5 → L4 分支 6）；GUARD_STATS（紧急增援）仍为 3 名援兵
    levels: [
      { soldierHp: 120, soldierDmg: 14, soldierCd: 0.9, blockCap: 2, range: 2.4, soldierCount: 3 },
      { soldierHp: 200, soldierDmg: 22, soldierCd: 0.85, blockCap: 2, range: 2.8, soldierCount: 4 },
      { soldierHp: 300, soldierDmg: 32, soldierCd: 0.8, blockCap: 2, range: 3.2, soldierCount: 5 },
    ],
    branches: {
      paladin: {
        name: '圣骑士团', en: 'Paladin Order', glyph: '圣', color: '#2c5f9e',
        desc: '6 名圣骑士：士兵生命 +100%，拦截 3 名，周围友军减伤 15%，迎击半径 3.5', descEn: '6 paladins: soldier HP +100%, block 3, nearby allies take 15% less damage, engage range 3.5',
        stats: { soldierHp: 600, soldierDmg: 40, soldierCd: 0.8, blockCap: 3, range: 3.5, soldierCount: 6, auraRadius: 2.5, auraReduce: 0.15 },
      },
      berserker: {
        name: '狂战士营', en: 'Berserker Camp', glyph: '狂', color: '#a52a2a',
        desc: '6 名狂战士：士兵伤害 +150%，攻速 +30%，迎击半径 3.3', descEn: '6 berserkers: soldier damage +150%, attack speed +30%, engage range 3.3',
        stats: { soldierHp: 300, soldierDmg: 78, soldierCd: 0.615, blockCap: 2, range: 3.3, soldierCount: 6 },
      },
    },
  },
  mage: {
    name: '法师塔', en: 'Mage Tower',
    glyph: '法',
    role: '魔法伤害 · 无视护甲 · 可对空', roleEn: 'Magic damage · ignores armor · hits air',
    color: '#5b4a8a',
    accent: '#a58de0',
    costs: [100, 90, 130, 180],
    levels: [
      { damage: 32, cooldown: 1.3, range: 3.2, targets: 1 },
      { damage: 48, cooldown: 1.25, range: 3.5, targets: 1 },
      { damage: 70, cooldown: 1.2, range: 3.9, targets: 1 },
    ],
    branches: {
      pyro: {
        name: '炎法师塔', en: 'Pyromancer Tower', glyph: '炎', color: '#d35400',
        desc: '命中附加 3 秒灼烧（每秒 15% 伤害，可叠 2 层）', descEn: 'Hits burn for 3s (15% damage per second, stacks twice)',
        stats: { damage: 70, cooldown: 1.15, range: 4.5, targets: 1, burnMult: 0.15, burnDuration: 3, burnStacks: 2 },
      },
      arcane: {
        name: '奥术塔', en: 'Arcane Tower', glyph: '奥', color: '#7b2fa8',
        desc: '伤害 ×2.2，对护甲单位 +50%，10% 眩晕 1 秒', descEn: 'Damage ×2.2, +50% vs armored, 10% chance to stun 1s',
        stats: { damage: 155, cooldown: 1.2, range: 4.55, targets: 1, armorBonus: 0.5, stunChance: 0.1, stunDuration: 1 },
      },
    },
  },
  artillery: {
    name: '炮塔', en: 'Cannon Tower',
    glyph: '炮',
    role: '物理范围溅射 · 仅对地', roleEn: 'Splash physical damage · ground only',
    color: '#4a4f58',
    accent: '#9aa3ad',
    costs: [120, 100, 150, 200],
    levels: [
      { damage: 40, cooldown: 2.2, range: 4.2, minRange: 1.5, splash: 1.2, targets: 1 },
      { damage: 70, cooldown: 2.0, range: 4.5, minRange: 1.5, splash: 1.3, targets: 1 },
      { damage: 110, cooldown: 1.9, range: 4.9, minRange: 1.5, splash: 1.4, targets: 1 },
    ],
    branches: {
      heavy: {
        name: '重炮塔', en: 'Heavy Mortar', glyph: '重', color: '#33383f',
        desc: '溅射 +50%，伤害 +60%，攻速 −20%', descEn: 'Splash +50%, damage +60%, attack speed −20%',
        stats: { damage: 176, cooldown: 2.375, range: 6.0, minRange: 1.5, splash: 2.1, targets: 1 },
      },
      oil: {
        name: '火油炮', en: 'Fire Oil Mortar', glyph: '油', color: '#c05621',
        desc: '落点生成 4 秒燃烧区（每秒 40% 伤害）', descEn: 'Impact leaves a 4s burning zone (40% damage per second)',
        stats: { damage: 110, cooldown: 1.9, range: 5.8, minRange: 1.5, splash: 1.4, zoneDps: 44, zoneDuration: 4, zoneRadius: 1.6, targets: 1 },
      },
    },
  },
  frost: {
    name: '冰霜塔', en: 'Frost Tower',
    glyph: '冰',
    role: '范围减速 · 魔法伤害 · 可对空', roleEn: 'Area slow · magic damage · hits air',
    color: '#3f7d9e',
    accent: '#9fe8ff',
    costs: [90, 80, 110, 160],
    levels: [
      { damage: 14, cooldown: 1.6, range: 3.2, splash: 1.25, slow: 0.30, slowDuration: 1.8, targets: 1 },
      { damage: 22, cooldown: 1.5, range: 3.5, splash: 1.35, slow: 0.36, slowDuration: 2.0, targets: 1 },
      { damage: 34, cooldown: 1.4, range: 3.9, splash: 1.45, slow: 0.42, slowDuration: 2.2, targets: 1 },
    ],
    branches: {
      glacier: {
        name: '冰川塔', en: 'Glacier Tower', glyph: '川', color: '#2f9fd0',
        desc: '减速 55%，12% 概率冻结 0.9 秒，范围略大', descEn: 'Slow 55%, 12% chance to freeze for 0.9s, larger area',
        stats: { damage: 48, cooldown: 1.4, range: 4.5, splash: 1.5, slow: 0.55, slowDuration: 2.6, freezeChance: 0.12, freezeDuration: 0.9, targets: 1 },
      },
      blizzard: {
        name: '暴雪塔', en: 'Blizzard Tower', glyph: '暴', color: '#6f8fd8',
        desc: '超大范围溅射并减速 48%，同时打击 2 个目标', descEn: 'Huge splash with 48% slow, hits 2 targets',
        stats: { damage: 40, cooldown: 1.5, range: 4.6, splash: 2.0, slow: 0.48, slowDuration: 2.4, targets: 2 },
      },
    },
  },
  tesla: {
    name: '电塔', en: 'Tesla Tower',
    glyph: '电',
    role: '链式闪电 · 魔法伤害 · 可对空', roleEn: 'Chain lightning · magic damage · hits air',
    color: '#4a5a8a',
    accent: '#ffe066',
    costs: [110, 95, 130, 190],
    levels: [
      { damage: 24, cooldown: 1.5, range: 3.2, chains: 2, chainRange: 1.6, falloff: 0.70, targets: 1 },
      { damage: 38, cooldown: 1.4, range: 3.5, chains: 2, chainRange: 1.7, falloff: 0.72, targets: 1 },
      { damage: 56, cooldown: 1.3, range: 3.9, chains: 3, chainRange: 1.8, falloff: 0.75, targets: 1 },
    ],
    branches: {
      storm: {
        name: '雷暴塔', en: 'Storm Tower', glyph: '雷', color: '#7a5cff',
        desc: '闪电连锁 4 个目标，15% 概率麻痹 0.6 秒', descEn: 'Chains to 4 targets, 15% chance to paralyze for 0.6s',
        stats: { damage: 82, cooldown: 1.25, range: 4.5, chains: 4, chainRange: 2.0, falloff: 0.80, stunChance: 0.15, stunDuration: 0.6, targets: 1 },
      },
      overload: {
        name: '超载塔', en: 'Overload Tower', glyph: '超', color: '#e0a020',
        desc: '单发超高伤害，对护甲单位 +40%', descEn: 'Massive single hit, +40% vs armored',
        stats: { damage: 170, cooldown: 1.8, range: 4.5, chains: 2, chainRange: 1.8, falloff: 0.55, armorBonus: 0.4, targets: 1 },
      },
    },
  },
  support: {
    name: '军旗塔', en: 'Banner Tower',
    glyph: '旗',
    role: '强化光环 · 提升周围塔伤害与攻速', roleEn: 'Aura · boosts damage and speed of nearby towers',
    color: '#7a6a3a',
    accent: '#ffd54f',
    costs: [95, 85, 120, 170],
    levels: [
      { range: 2.4, auraDmg: 0.12, auraRate: 0.08 },
      { range: 2.7, auraDmg: 0.18, auraRate: 0.12 },
      { range: 3.0, auraDmg: 0.25, auraRate: 0.16 },
    ],
    branches: {
      drum: {
        name: '战鼓塔', en: 'War Drum Tower', glyph: '鼓', color: '#b03a2e',
        desc: '攻速光环：周围塔伤害 +25%，攻速 +35%', descEn: 'Rhythm aura: nearby towers +25% damage, +35% attack speed',
        stats: { range: 3.5, auraDmg: 0.25, auraRate: 0.35 },
      },
      radiance: {
        name: '圣光塔', en: 'Radiance Tower', glyph: '耀', color: '#c9a227',
        desc: '远程光环：周围塔伤害 +50%，射程 +15%', descEn: 'Long aura: nearby towers +50% damage, +15% range',
        stats: { range: 3.5, auraDmg: 0.50, auraRate: 0.10, auraRange: 0.15 },
      },
    },
  },
};

export const TOWER_ORDER = ['arrow', 'barracks', 'mage', 'artillery', 'frost', 'tesla', 'support'];

// ================= 敌人 =================

// 敌人：armor 为物理解伤百分比；flying 无视阻挡且仅对空塔可打
export const ENEMIES = {
  militia: {
    name: '民兵', en: 'Militia', hp: 60, speed: 1.8, armor: 0, bounty: 5, leak: 1, melee: 8,
    radius: 0.24, color: '#c08a55',
  },
  scout: {
    name: '斥候', en: 'Scout', hp: 45, speed: 3.2, armor: 0, bounty: 7, leak: 1, melee: 6,
    radius: 0.21, color: '#e6b84c',
  },
  swarm: {
    name: '群鼠', en: 'Rat Swarm', hp: 25, speed: 2.4, armor: 0, bounty: 3, leak: 1, melee: 4,
    radius: 0.16, color: '#9aa0a6',
  },
  shield: {
    name: '盾卫', en: 'Shieldbearer', hp: 150, speed: 1.3, armor: 0.35, bounty: 12, leak: 2, melee: 14,
    radius: 0.29, color: '#708090',
  },
  flyer: {
    name: '翼骑', en: 'Sky Rider', hp: 90, speed: 2.3, armor: 0, bounty: 10, leak: 2, melee: 0,
    radius: 0.25, color: '#7fb2d9', flying: true,
  },
  priest: {
    name: '祭司', en: 'Priest', hp: 120, speed: 1.4, armor: 0.1, bounty: 15, leak: 2, melee: 8,
    radius: 0.25, color: '#d8d0f2', heal: { radius: 2.5, pct: 0.05, interval: 5 },
  },
  splitter: {
    name: '裂体', en: 'Splitter', hp: 110, speed: 1.6, armor: 0, bounty: 10, leak: 1, melee: 10,
    radius: 0.27, color: '#7bbf5a', split: { type: 'splitterSmall', count: 2 },
  },
  splitterSmall: {
    name: '裂体·小', en: 'Splitter Spawn', hp: 33, speed: 2.2, armor: 0, bounty: 2, leak: 1, melee: 5,
    radius: 0.18, color: '#a6d980',
  },
  boss: {
    name: '巨像', en: 'Colossus', hp: 2000, speed: 1.0, armor: 0.5, bounty: 150, leak: 5, melee: 40,
    radius: 0.46, color: '#6b4040', boss: true,
    summonAt: [0.75, 0.5, 0.25], summonType: 'swarm', summonCount: 6,
  },
  // ---- 扩展敌人 ----
  wolf: {
    name: '荒原狼', en: 'Dire Wolf', hp: 78, speed: 3.5, armor: 0, bounty: 8, leak: 1, melee: 10,
    radius: 0.22, color: '#8a7a6a',
  },
  bat: {
    name: '蝠群', en: 'Bat Swarm', hp: 42, speed: 3.0, armor: 0, bounty: 4, leak: 1, melee: 0,
    radius: 0.16, color: '#6b5b8a', flying: true,
  },
  cavalry: {
    name: '铁甲重骑', en: 'Iron Rider', hp: 230, speed: 2.5, armor: 0.30, bounty: 18, leak: 2, melee: 16,
    radius: 0.28, color: '#5f6b7a',
  },
  shaman: {
    name: '战鼓萨满', en: 'War Drummer', hp: 150, speed: 1.5, armor: 0.1, bounty: 18, leak: 2, melee: 8,
    radius: 0.25, color: '#a06a3a',
    haste: { radius: 2.4, speed: 0.3, damage: 0.3, interval: 6, duration: 2.6 },
  },
  golem: {
    name: '石魔像', en: 'Stone Golem', hp: 340, speed: 0.9, armor: 0.55, bounty: 24, leak: 2, melee: 26,
    radius: 0.33, color: '#9aa0a0',
  },
  warlord: {
    name: '战争领主', en: 'Warlord', hp: 2800, speed: 1.05, armor: 0.45, bounty: 220, leak: 6, melee: 55,
    radius: 0.50, color: '#7a3a3a', boss: true,
    summonAt: [0.7, 0.4], summonType: 'wolf', summonCount: 4,
  },
  titan: {
    name: '熔岩泰坦', en: 'Lava Titan', hp: 4600, speed: 0.9, armor: 0.55, bounty: 320, leak: 8, melee: 90,
    radius: 0.54, color: '#8a3a20', boss: true,
    summonAt: [0.72, 0.45, 0.2], summonType: 'golem', summonCount: 2,
  },
  // ---- T13a 新敌人（回血 / 拆阵 / 缚魂 Boss 线） ----
  pilgrim: {
    name: '白骨行者', en: 'Bone Pilgrim', hp: 240, speed: 1.55, armor: 0.10, bounty: 20, leak: 2, melee: 14,
    radius: 0.28, color: '#d8cfae',
    regen: { pct: 0.02, delay: 1.6 },
  },
  breaker: {
    name: '破阵者', en: 'Linebreaker', hp: 200, speed: 1.8, armor: 0.20, bounty: 16, leak: 2, melee: 42,
    radius: 0.29, color: '#a4342c',
  },
  idol: {
    name: '缚魂巨像', en: 'Soul Idol', hp: 2800, speed: 0.95, armor: 0.40, bounty: 260, leak: 6, melee: 55,
    radius: 0.50, color: '#5d6e46', boss: true,
    summonAt: [0.66, 0.33], summonType: 'breaker', summonCount: 2,
    split: { type: 'idolEcho', count: 2 },
  },
  idolEcho: {
    name: '缚魂残像', en: 'Idol Echo', hp: 950, speed: 2.0, armor: 0.12, bounty: 60, leak: 3, melee: 24,
    radius: 0.34, color: '#7d8f63',
  },
};

export const ENEMY_TRAITS = {
  militia: { zh: '无特性', en: 'No traits' },
  scout: { zh: '移速快；兵营阻挡 + 后方输出', en: 'Fast; block with barracks, finish from behind' },
  swarm: { zh: '数量多、单体弱；怕溅射', en: 'Numerous and weak; weak to splash' },
  shield: { zh: '物理减伤 35%；用法师塔', en: '35% physical resist; use mages' },
  flyer: { zh: '无视阻挡，仅对空塔可打', en: 'Flies; only air-capable towers hit it' },
  priest: { zh: '每 5s 治疗周围敌人；优先击杀', en: 'Heals nearby enemies every 5s; kill first' },
  splitter: { zh: '死亡分裂 2 个裂体·小', en: 'Splits into 2 small splitters on death' },
  splitterSmall: { zh: '分裂产物', en: 'Split spawn' },
  boss: { zh: 'Boss：75/50/25% 血量召唤群鼠', en: 'Boss: summons rats at 75/50/25% HP' },
  wolf: { zh: '高速狼群；拦截或减速克制', en: 'Fast pack; block or slow them' },
  bat: { zh: '飞行集群；怕溅射与对空', en: 'Flying swarm; weak to splash and anti-air' },
  cavalry: { zh: '高速重甲；魔法与减速克制', en: 'Fast and armored; counter with magic and slow' },
  shaman: { zh: '每 6s 为周围敌人加速并增伤', en: 'Every 6s hastes and empowers nearby enemies' },
  golem: { zh: '极高物理减伤；用法师/超载塔', en: 'Heavy physical resist; use mages or overload' },
  warlord: { zh: 'Boss：70/40% 血量召唤荒原狼', en: 'Boss: summons dire wolves at 70/40% HP' },
  titan: { zh: 'Boss：72/45/20% 血量召唤石魔像', en: 'Boss: summons golems at 72/45/20% HP' },
  pilgrim: { zh: '脱战 1.6s 后每秒回复 2% 生命；灼烧与爆发伤害克制', en: 'Regenerates 2%/s after 1.6s without damage; counter with burn and burst' },
  breaker: { zh: '重锤专拆士兵；冰霜减速+双兵营轮换克制', en: 'Smashes blockers; counter with frost slow and rotating barracks' },
  idol: { zh: 'Boss：66/33% 血量召唤破阵者，死亡分裂为 2 个缚魂残像', en: 'Boss: summons Linebreakers at 66/33% HP, splits into 2 Echoes on death' },
  idolEcho: { zh: '巨像分裂产物：速度快、血量中等', en: 'Idol split spawn: fast, mid HP' },
};

// ================= 主动技能 / 英雄 =================

export const SKILLS = {
  meteor: {
    id: 'meteor', name: '陨石火雨', en: 'Meteor Strike', glyph: '陨', color: '#ff8c42',
    cooldown: 35, radius: 1.7, damage: 170, burnDps: 34, burnDuration: 2.5,
    goldCost: 130, usesPerRound: 3,
    desc: '点击落点：范围魔法伤害并点燃 2.5 秒。耗费 130 金币，每关限用 3 次', descEn: 'Click target: area magic damage and burn for 2.5s. Costs 130 gold, 3 uses per stage',
  },
  frostnova: {
    id: 'frostnova', name: '寒冰新星', en: 'Frost Nova', glyph: '霜', color: '#7fd8ff',
    cooldown: 28, radius: 2.2, damage: 60, slow: 0.6, slowDuration: 3.5,
    goldCost: 110, usesPerRound: 4,
    desc: '点击落点：范围魔法伤害并减速 60%，持续 3.5 秒。耗费 110 金币，每关限用 4 次', descEn: 'Click target: area magic damage and 60% slow for 3.5s. Costs 110 gold, 4 uses per stage',
  },
  reinforce: {
    id: 'reinforce', name: '紧急增援', en: 'Reinforce', glyph: '援', color: '#ffd54f',
    cooldown: 45, count: 3, duration: 14,
    goldCost: 150, usesPerRound: 2,
    desc: '点击落点：召唤 3 名民兵协防 14 秒。耗费 150 金币，每关限用 2 次', descEn: 'Click target: summon 3 militia guards for 14s. Costs 150 gold, 2 uses per stage',
  },
};
export const SKILL_ORDER = ['meteor', 'frostnova', 'reinforce'];

export const HERO = {
  name: '守关骑士', en: 'Knight', glyph: '骑',
  hp: 420, damage: 34, cooldown: 0.8, range: 1.7, speed: 2.4, respawn: 16, contactRadius: 0.62,
  // T16：迎击/追击（驻点 = 玩家最近一次 heroMoveTo 到达点或初始 home）
  // engageRadius：驻点索敌半径（+敌 radius），内有地面敌人即主动移动接近至攻击范围开打；
  // leashRadius：离驻点追击上限，到顶放弃目标返回驻点（语义与士兵 leash 一致）
  engageRadius: 3.2, leashRadius: 4.2,
  // T18a：攻击过程（前摇 → 剑气弹道 → 命中）
  // windup：前摇时长（索敌命中目标后锁定，期间移动减速 50%、不造成伤害）
  // windupCancelMult：前摇取消距离倍率（目标超出 range×该值即取消前摇）
  // waveSpeed / waveHitDist：剑气弹道飞行速度（格/s）与命中判定距离（格）
  windup: 0.25, windupCancelMult: 1.6, waveSpeed: 8, waveHitDist: 0.3,
  desc: '可移动英雄：自动迎击与追击驻点附近的地面敌人；被围攻会受伤，倒下后 16 秒复归',
  descEn: 'Mobile hero: auto engages and chases ground enemies near its post; takes contact damage and respawns after 16s',
};

// T22 英雄成长线：击杀经验表（写死在此，调平衡只改这里）
// 档位：小怪 3 / 中甲与精英 5 / 飞行 4 / 石魔像级 10 / Boss 50；未知类型回落 3
export const HERO_XP = {
  militia: 3, scout: 3, swarm: 3, splitterSmall: 3,
  shield: 5, cavalry: 5, priest: 5, shaman: 5, splitter: 5, pilgrim: 5, breaker: 5,
  flyer: 4, bat: 4,
  golem: 10, idolEcho: 10,
  boss: 50, warlord: 50, titan: 50, idol: 50,
};

// T22 升级阈值与成长幅度：累计经验达到 thresholds[n-1] 升到 Lv(n+1)，Lv6 封顶；
// 每级攻击 +8% / 生命 +6%（乘法叠乘在 HERO 基础值上，升级即时生效）
export const HERO_GROWTH = {
  thresholds: [20, 45, 80, 125, 180], // 升到 Lv2..Lv6 所需累计经验
  atkPerLevel: 0.08,
  hpPerLevel: 0.06,
};

// T22 英雄专属主动技能「盾墙」（Lv2 解锁；独立冷却，不走 SKILLS 金币体系）
export const HERO_SKILL = {
  id: 'shieldwall', name: '盾墙', en: 'Shield Wall', glyph: '盾', color: '#7fd0ff',
  unlockLevel: 2, cooldown: 18, tauntRadius: 2.2, duration: 3, damageReduce: 0.5,
  desc: 'Lv2 解锁：骑士周围 2.2 格内的敌人强制转火攻击骑士，持续 3 秒，期间骑士受到的伤害 −50%。冷却 18 秒',
  descEn: 'Unlock at Lv2: taunts enemies within 2.2 cells to attack the Knight for 3s; the Knight takes 50% less damage. Cooldown 18s',
};

// ================= 难度 / 模式 =================

export const MODES = {
  normal: {
    id: 'normal', name: '普通', en: 'Normal', desc: '标准体验：关卡默认金币与生命', descEn: 'Standard run with default gold and lives',
    goldMult: 1, livesMult: 1, hpMult: 1, speedMult: 1, starMode: true,
  },
  hard: {
    id: 'hard', name: '困难', en: 'Hard', desc: '金币 −15%，生命 −20%，敌人生命 +15%、移速 +4%', descEn: '−15% gold, −20% lives, +15% enemy HP, +4% speed',
    goldMult: 0.85, livesMult: 0.8, hpMult: 1.15, speedMult: 1.04, starMode: true,
  },
  iron: {
    id: 'iron', name: '铁人', en: 'Iron', desc: '仅 1 点生命，不可出售防御塔，漏怪即败', descEn: 'Only 1 life, no selling towers — one leak ends the run',
    goldMult: 1, livesMult: 0, minLives: 1, hpMult: 1, speedMult: 1, noSell: true, starMode: true,
  },
  endless: {
    id: 'endless', name: '无尽', en: 'Endless', desc: '波次无限递增并周期出现 Boss，挑战最高波数', descEn: 'Endless waves with periodic bosses; survive as long as you can',
    goldMult: 1.1, livesMult: 1, hpMult: 1, speedMult: 1, endless: true, starMode: false,
  },
  daily: {
    id: 'daily', name: '每日挑战', en: 'Daily', desc: '每日固定种子与轮换地图的高压挑战', descEn: 'Fixed daily seed and rotating map with tougher waves',
    goldMult: 1, livesMult: 0.75, minLives: 12, hpMult: 1.15, speedMult: 1.03, daily: true, starMode: true,
  },
};
export const MODE_ORDER = ['normal', 'hard', 'iron', 'endless', 'daily'];
export const DAILY_WAVES = 15;

// ================= 成就 =================

export const ACHIEVEMENTS = [
  { id: 'first_win', name: '初战告捷', en: 'First Victory', desc: '通关任意关卡', descEn: 'Clear any stage' },
  { id: 'pass_clear', name: '隘口守卫', en: 'Pass Guardian', desc: '通关「赤岩隘口」', descEn: 'Clear Rampart Pass' },
  { id: 'meadow_clear', name: '原野行者', en: 'Field Walker', desc: '通关「风车原野」', descEn: 'Clear Windmill Fields' },
  { id: 'canyon_clear', name: '峡谷征服者', en: 'Canyon Conqueror', desc: '通关「灰烬峡谷」', descEn: 'Clear Ember Canyon' },
  { id: 'frost_clear', name: '霜岭戍卫', en: 'Frost Warden', desc: '通关「雪岭关隘」', descEn: 'Clear Frost Ridge' },
  { id: 'marsh_clear', name: '赤泽涉渡', en: 'Marsh Forager', desc: '通关「红沼泽」', descEn: 'Clear Crimson Marsh' },
  { id: 'dunes_clear', name: '沙海远征', en: 'Dunes Voyager', desc: '通关「黄沙古道」', descEn: 'Clear Golden Dunes' },
  { id: 'iron_will', name: '铁人意志', en: 'Iron Will', desc: '以铁人模式通关任意关卡', descEn: 'Clear any stage in Iron mode' },
  { id: 'endless_20', name: '无尽挑战者', en: 'Endless Challenger', desc: '无尽模式坚持到第 20 波', descEn: 'Reach wave 20 in Endless mode' },
  { id: 'perfect', name: '滴水不漏', en: 'Flawless', desc: '以三星评价通关任意关卡', descEn: 'Earn 3 stars on any stage' },
  { id: 'all_towers', name: '三军统帅', en: 'Grand Commander', desc: '单局中建造过全部 7 种防御塔', descEn: 'Build all 7 tower types in one run' },
  { id: 'boss_slayer', name: '巨像克星', en: 'Colossus Slayer', desc: '击败巨像', descEn: 'Defeat the Colossus' },
  { id: 'warlord_slayer', name: '领主克星', en: 'Warlord Slayer', desc: '击败战争领主', descEn: 'Defeat the Warlord' },
  { id: 'titan_slayer', name: '泰坦克星', en: 'Titan Slayer', desc: '击败熔岩泰坦', descEn: 'Defeat the Lava Titan' },
  { id: 'idol_slayer', name: '缚魂克星', en: 'Idol Breaker', desc: '击败缚魂巨像', descEn: 'Defeat the Soul Idol' },
  { id: 'campaign_clear', name: '战役全通', en: 'Campaign Complete', desc: '通关战役中的全部关卡', descEn: 'Clear every stage of the campaign' },
  { id: 'skill_master', name: '战术大师', en: 'Tactician', desc: '单局施放主动技能 8 次', descEn: 'Cast active skills 8 times in one run' },
  { id: 'rich', name: '富甲一方', en: 'War Chest', desc: '单局持有金币曾达到 1500', descEn: 'Hold 1500 gold in one run' },
  // T22 行为类成就（P1）
  { id: 'minimalist', name: '极简主义者', en: 'Minimalist', desc: '单关仅使用 ≤3 种塔系通关', descEn: 'Clear a stage using 3 or fewer tower types' },
  { id: 'aggressive_caller', name: '好战者', en: 'Warmonger', desc: '单关提前召唤 ≥5 次并通关', descEn: 'Summon waves early 5+ times and clear the stage' },
  { id: 'knight_ace', name: '骑士王牌', en: 'Knight Ace', desc: '单关骑士击杀 ≥10', descEn: 'Score 10+ kills with the Knight in one stage' },
  { id: 'flawless_campaign', name: '完美战役', en: 'Flawless Campaign', desc: '战役 16 关全部三星通关', descEn: 'Earn 3 stars on all 16 campaign stages' },
  { id: 'hard_will', name: '钢铁意志', en: 'Iron Resolve', desc: '以困难模式通关任意关卡', descEn: 'Clear any stage in Hard mode' },
];

// ================= 多关卡：地图 + 波次 =================

// 通用波次缩放（按地图的 balance）
export function mapHpScale(n, map) {
  const b = (map && map.balance) || BALANCE;
  let s = 1 + b.hpScalePerWave * (n - 1);
  if (n >= b.lateFrom) s *= 1 + b.lateExtra * (n - b.lateFrom + 1);
  return s;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- 关卡 1：赤岩隘口（经典，15 波，数值与原版一致） ----
const WAVES_PASS = [
  { groups: [['militia', 6]] },                                             // 1  教学：建塔
  { groups: [['militia', 8]] },                                             // 2  教学：升级
  { groups: [['militia', 6], ['scout', 4]] },                               // 3  高速
  { groups: [['swarm', 10], ['militia', 4]] },                              // 4  集群
  { groups: [['shield', 6], ['militia', 6]] },                              // 5  重甲
  { groups: [['militia', 6], ['flyer', 4]] },                               // 6  飞行
  { groups: [['scout', 8], ['shield', 4]] },                                // 7  高速+重甲
  { groups: [['swarm', 12], ['flyer', 3]] },                                // 8  空地混编
  { groups: [['priest', 4], ['militia', 10]] },                             // 9  治疗
  { groups: [['shield', 6], ['scout', 6], ['flyer', 2]] },                  // 10 综合检验
  { groups: [['splitter', 6], ['militia', 8]] },                            // 11 分裂
  { groups: [['priest', 4], ['shield', 6], ['flyer', 4]] },                 // 12 支援+重甲+飞行
  { groups: [['swarm', 14], ['scout', 6]] },                                // 13 高频压力
  { groups: [['splitter', 6], ['priest', 4], ['shield', 4]] },              // 14 混合精锐
  { groups: [['boss', 1], ['militia', 8], ['flyer', 4]] },                  // 15 Boss 终局
];

// v0.11 自然化重构（T10b）：抛弃横排折返模板，锚点沿连续曲线分布——
// 三条横贯段由两条圆弧发夹（R≈2.4/3.1）衔接，段内 y 渐变 ±0.6-1.0，相邻锚点转角 ≤62°，
// 无任何直角折返；锚点间距全部 ≥2。路径总长 ~86（原 89.3，-3.7% 在容差内）
const PASS_ANCHORS = [
  { x: 1.5, y: 2.0 }, { x: 5.5, y: 1.4 }, { x: 10.5, y: 2.7 },
  { x: 16.0, y: 1.7 }, { x: 21.5, y: 2.8 }, { x: 26.0, y: 1.8 },
  { x: 28.7, y: 3.25 }, { x: 28.7, y: 6.35 }, { x: 26.0, y: 7.9 },
  { x: 21.0, y: 8.5 }, { x: 15.0, y: 7.6 }, { x: 9.5, y: 8.6 },
  { x: 4.5, y: 6.7 }, { x: 2.47, y: 7.83 }, { x: 2.47, y: 10.18 },
  { x: 4.5, y: 11.35 }, { x: 9.5, y: 11.1 }, { x: 15.2, y: 11.35 },
  { x: 20.5, y: 10.9 }, { x: 26.4, y: 10.5 },
];
const PASS_SWING = [
  { A: 0.10, bias: 0.03, k1: 1, p1: 0.5, k2: 3.0, p2: 2.1 },   // r1 →（顶段缓波）
  { A: 0.10, bias: -0.04, k1: 1, p1: 2.3, k2: 4.0, p2: 0.8 },
  { A: 0.11, bias: 0.05, k1: 1, p1: 1.2, k2: 4.0, p2: 3.9 },
  { A: 0.11, bias: -0.05, k1: 1, p1: 3.1, k2: 4.0, p2: 1.5 },
  { A: 0.11, bias: 0, k1: 1, p1: 0.9, k2: 3.0, p2: 2.7 },      // r1 →（入弯收敛）
  { A: 0.08, bias: 0, k1: 1, p1: 1.1, k2: 2.0, p2: 0.4 },      // 发夹 1 东弧 ↓
  { A: 0.08, bias: 0.02, k1: 1, p1: 2.1, k2: 2.0, p2: 1.3 },
  { A: 0.08, bias: 0, k1: 1, p1: 0.4, k2: 2.0, p2: 2.5 },
  { A: 0.11, bias: -0.03, k1: 1, p1: 1.9, k2: 3.0, p2: 0.7 },  // r2 ←
  { A: 0.11, bias: 0.04, k1: 1, p1: 0.6, k2: 4.0, p2: 3.2 },
  { A: 0.11, bias: -0.04, k1: 1, p1: 2.7, k2: 4.0, p2: 1.2 },
  { A: 0.11, bias: 0, k1: 1, p1: 1.6, k2: 3.0, p2: 0.3 },
  { A: 0.07, bias: 0, k1: 1, p1: 0.9, k2: 2.0, p2: 1.8 },      // 发夹 2 西弧 ↓
  { A: 0.07, bias: 0.02, k1: 1, p1: 2.3, k2: 2.0, p2: 0.5 },
  { A: 0.07, bias: 0, k1: 1, p1: 1.5, k2: 2.0, p2: 2.9 },
  { A: 0.10, bias: 0, k1: 1, p1: 0.8, k2: 3.0, p2: 1.6 },      // r3 →（底段贴边低幅）
  { A: 0.10, bias: 0.02, k1: 1, p1: 2.5, k2: 3.0, p2: 0.2 },
  { A: 0.11, bias: -0.02, k1: 1, p1: 1.3, k2: 3.0, p2: 2.6 },
  { A: 0.11, bias: 0, k1: 1, p1: 3.2, k2: 3.0, p2: 1.1 },      // r3 →（入城段）
];
// 塔位双侧夹道（T17a，v23）：走廊两侧各布一排——
// A/C/E 压顶段南缘、B/D 压顶段北缘（双侧夹道）；F 卡发夹 1 东弧外缘、G 压发夹 1 底+r2 起点；
// H/I 双夹 r2 南北走廊；I 兼顾溪谷；J 压 r2 西段北缘；K/L 双夹发夹 2 西弧（外/内侧对射，L 兼看 r3 起点）；
// M/N/O 压底段北缘一线护基地口。15 塔位 = 原 12 + 发夹 2 内侧补位，全图无单侧盲区
const PASS_SLOTS = [
  { id: 'A', x: 3.43, y: 2.84 }, { id: 'B', x: 8.70, y: 0.98 }, { id: 'C', x: 14.46, y: 3.17 },
  { id: 'D', x: 20.11, y: 1.40 }, { id: 'E', x: 25.80, y: 3.03 }, { id: 'F', x: 29.85, y: 5.95 },
  { id: 'G', x: 23.34, y: 7.18 }, { id: 'H', x: 17.73, y: 9.21 }, { id: 'I', x: 11.74, y: 7.05 },
  { id: 'J', x: 7.08, y: 6.30 }, { id: 'K', x: 1.32, y: 9.66 }, { id: 'L', x: 3.60, y: 9.55 },
  { id: 'M', x: 7.59, y: 10.02 }, { id: 'N', x: 13.57, y: 10.23 }, { id: 'O', x: 19.46, y: 9.84 },
];

// ---- 关卡 2：风车原野（中等，22 锚点三条大弧 + 双发夹，20 塔位，18 波） ----
// v0.11 自然化重构（T10b）：开阔原野用大半径缓波——三条横贯段 y 渐变 ±0.7-1.5，
// 两条圆弧发夹（R≈2.4）衔接，相邻锚点转角 ≤67°，无直角；路径总长 ~88（原 102.7，-14% 容差内）
const MEADOW_ANCHORS = [
  { x: 1.5, y: 2.2 }, { x: 5.0, y: 1.5 }, { x: 9.5, y: 3.0 },
  { x: 14.0, y: 1.7 }, { x: 18.5, y: 3.0 }, { x: 23.5, y: 1.7 },
  { x: 28.0, y: 2.2 }, { x: 30.1, y: 3.1 }, { x: 30.1, y: 5.5 },
  { x: 28.0, y: 6.7 }, { x: 23.5, y: 7.6 }, { x: 19.0, y: 6.8 },
  { x: 14.0, y: 7.7 }, { x: 9.0, y: 6.9 }, { x: 5.0, y: 6.4 },
  { x: 2.6, y: 7.7 }, { x: 2.6, y: 10.1 }, { x: 5.0, y: 11.3 },
  { x: 9.5, y: 11.0 }, { x: 14.5, y: 11.2 }, { x: 21.0, y: 10.6 },
  { x: 26.0, y: 9.9 },
];
const MEADOW_SWING = [
  { A: 0.10, bias: 0.03, k1: 1, p1: 0.7, k2: 3.0, p2: 2.2 },   // r1 →（原野大缓波）
  { A: 0.10, bias: -0.04, k1: 1, p1: 2.4, k2: 4.0, p2: 0.9 },
  { A: 0.11, bias: 0.05, k1: 1, p1: 1.3, k2: 4.0, p2: 3.8 },
  { A: 0.10, bias: -0.05, k1: 1, p1: 3.2, k2: 4.0, p2: 1.4 },
  { A: 0.11, bias: 0.04, k1: 1, p1: 0.5, k2: 4.0, p2: 2.6 },
  { A: 0.11, bias: 0, k1: 1, p1: 2.0, k2: 3.0, p2: 0.6 },      // r1 →（入弯收敛）
  { A: 0.07, bias: 0, k1: 1, p1: 1.0, k2: 2.0, p2: 0.5 },      // 发夹 1 东弧 ↓
  { A: 0.08, bias: 0.02, k1: 1, p1: 2.2, k2: 2.0, p2: 1.2 },
  { A: 0.07, bias: 0, k1: 1, p1: 0.3, k2: 2.0, p2: 2.4 },
  { A: 0.11, bias: -0.03, k1: 1, p1: 1.8, k2: 3.0, p2: 0.8 },  // r2 ←
  { A: 0.10, bias: 0.04, k1: 1, p1: 0.5, k2: 4.0, p2: 3.0 },
  { A: 0.11, bias: -0.04, k1: 1, p1: 2.6, k2: 4.0, p2: 1.1 },
  { A: 0.11, bias: 0.04, k1: 1, p1: 1.0, k2: 4.0, p2: 2.8 },
  { A: 0.11, bias: 0, k1: 1, p1: 3.0, k2: 3.0, p2: 0.4 },
  { A: 0.07, bias: 0, k1: 1, p1: 0.8, k2: 2.0, p2: 1.9 },      // 发夹 2 西弧 ↓
  { A: 0.08, bias: 0.02, k1: 1, p1: 2.4, k2: 2.0, p2: 0.6 },
  { A: 0.07, bias: 0, k1: 1, p1: 1.4, k2: 2.0, p2: 2.8 },
  { A: 0.09, bias: 0, k1: 1, p1: 0.9, k2: 3.0, p2: 1.7 },      // r3 →（底段贴边低幅）
  { A: 0.09, bias: 0.02, k1: 1, p1: 2.2, k2: 3.0, p2: 0.3 },
  { A: 0.10, bias: -0.02, k1: 1, p1: 1.5, k2: 3.0, p2: 2.5 },
  { A: 0.10, bias: 0, k1: 1, p1: 3.1, k2: 3.0, p2: 1.0 },      // r3 →（入城段）
];
// 塔位双侧夹道（T17a，v23）：走廊两侧各布一排——
// A-F 南北交替双夹顶段大缓波（A/C/E 南缘、B/D/F 北缘）；G 压发夹 1 西缘；
// H/I/J/K 双夹 r2 南北走廊（I 北缘、J 南缘、K 北缘、L 南缘）；M 压 r2 西段北缘；
// N 压发夹 2 东弧内侧；O/P/Q/R/S 压底段北缘一线（S 补基地入口北口）；T 护基地口南侧。
// 20 塔位 = 原 15 + 基地入口北口补位，弯道内外侧兼顾
const MEADOW_SLOTS = [
  { id: 'A', x: 3.94, y: 2.86 }, { id: 'B', x: 7.75, y: 1.15 }, { id: 'C', x: 12.13, y: 3.42 },
  { id: 'D', x: 16.65, y: 1.23 }, { id: 'E', x: 20.81, y: 3.63 }, { id: 'F', x: 25.32, y: 0.71 },
  { id: 'G', x: 29.08, y: 3.91 }, { id: 'H', x: 28.94, y: 7.49 }, { id: 'I', x: 23.70, y: 6.39 },
  { id: 'J', x: 19.20, y: 8.01 }, { id: 'K', x: 14.56, y: 6.43 }, { id: 'L', x: 9.86, y: 8.20 },
  { id: 'M', x: 6.95, y: 5.46 }, { id: 'N', x: 3.72, y: 9.17 }, { id: 'O', x: 6.19, y: 10.09 },
  { id: 'P', x: 10.42, y: 10.03 }, { id: 'Q', x: 15.38, y: 9.96 }, { id: 'R', x: 19.99, y: 9.58 },
  { id: 'S', x: 23.30, y: 9.30 }, { id: 'T', x: 23.93, y: 11.32 },
];
const WAVES_MEADOW = [
  { groups: [['militia', 8]] },
  { groups: [['militia', 8], ['scout', 4]] },
  { groups: [['wolf', 6], ['militia', 6]] },
  { groups: [['swarm', 12], ['scout', 4]] },
  { groups: [['bat', 8], ['militia', 6]] },
  { groups: [['shield', 5], ['wolf', 6]] },
  { groups: [['cavalry', 4], ['scout', 8]] },
  { groups: [['bat', 10], ['swarm', 10]] },
  { groups: [['shaman', 2], ['wolf', 8], ['militia', 6]] },
  { groups: [['shield', 6], ['cavalry', 4], ['bat', 6]] },
  { groups: [['golem', 3], ['militia', 8]] },
  { groups: [['priest', 3], ['shield', 6], ['flyer', 4]] },
  { groups: [['wolf', 10], ['shaman', 3]] },
  { groups: [['cavalry', 6], ['bat', 10]] },
  { groups: [['golem', 4], ['priest', 3], ['swarm', 10]] },
  { groups: [['splitter', 6], ['shaman', 3], ['flyer', 5]] },
  { groups: [['golem', 4], ['cavalry', 6], ['bat', 8], ['priest', 2]] },
  { groups: [['warlord', 1], ['golem', 2], ['wolf', 8], ['bat', 6]] },
];

// ---- 关卡 3：灰烬峡谷（困难，20 锚点三条险道 + 双回旋弯，26 塔位，20 波） ----
// v0.11 自然化重构（T10b）：峡谷栈道改为三条横贯险道 + 两条 R2.1-2.3 圆弧回旋弯，
// 段内 y 起伏 ±0.75-0.9，相邻锚点转角 ≤63°，无直角折返。
// 注意：12 行地图 + 锚点间距≥2 + 平滑回旋（≥4 格垂直跨度）的几何上限只有三条横贯段，
// 路径总长 ~82（原 134.4，-39%，超出 ±15% 容差——峡谷长度与「无直角」二选一，详见回传报告）
const CANYON_ANCHORS = [
  { x: 1.2, y: 1.9 }, { x: 5.2, y: 1.5 }, { x: 10.2, y: 3.0 },
  { x: 15.2, y: 1.4 }, { x: 20.2, y: 3.0 }, { x: 25.6, y: 1.6 },
  { x: 27.59, y: 2.75 }, { x: 27.59, y: 5.05 }, { x: 25.6, y: 6.2 },
  { x: 20.6, y: 7.0 }, { x: 15.6, y: 6.0 }, { x: 10.6, y: 7.0 },
  { x: 4.6, y: 6.2 }, { x: 2.78, y: 7.25 }, { x: 2.78, y: 9.35 },
  { x: 4.6, y: 10.2 }, { x: 9.6, y: 10.0 }, { x: 14.8, y: 9.7 },
  { x: 20.2, y: 10.1 }, { x: 26.0, y: 9.5 },
];
const CANYON_SWING = [
  { A: 0.10, bias: 0.03, k1: 1, p1: 0.5, k2: 3.0, p2: 2.1 },   // r1 →（险道起伏）
  { A: 0.10, bias: -0.04, k1: 1, p1: 2.3, k2: 4.0, p2: 0.8 },
  { A: 0.11, bias: 0.05, k1: 1, p1: 1.2, k2: 4.0, p2: 3.9 },
  { A: 0.11, bias: -0.05, k1: 1, p1: 3.1, k2: 4.0, p2: 1.5 },
  { A: 0.11, bias: 0.03, k1: 1, p1: 0.9, k2: 4.0, p2: 2.7 },
  { A: 0.07, bias: 0, k1: 1, p1: 1.1, k2: 2.0, p2: 0.4 },      // 回旋弯 1 东弧 ↓
  { A: 0.07, bias: 0.02, k1: 1, p1: 2.1, k2: 2.0, p2: 1.3 },
  { A: 0.07, bias: 0, k1: 1, p1: 0.4, k2: 2.0, p2: 2.5 },
  { A: 0.11, bias: -0.03, k1: 1, p1: 1.9, k2: 3.0, p2: 0.7 },  // r2 ←
  { A: 0.11, bias: 0.04, k1: 1, p1: 0.6, k2: 4.0, p2: 3.2 },
  { A: 0.11, bias: -0.04, k1: 1, p1: 2.7, k2: 4.0, p2: 1.2 },
  { A: 0.11, bias: 0, k1: 1, p1: 1.6, k2: 4.0, p2: 0.3 },
  { A: 0.07, bias: 0, k1: 1, p1: 0.9, k2: 2.0, p2: 1.8 },      // 回旋弯 2 西弧 ↓
  { A: 0.07, bias: 0.02, k1: 1, p1: 2.3, k2: 2.0, p2: 0.5 },
  { A: 0.07, bias: 0, k1: 1, p1: 1.5, k2: 2.0, p2: 2.9 },
  { A: 0.10, bias: 0, k1: 1, p1: 0.8, k2: 3.0, p2: 1.6 },      // r3 →（底段低幅）
  { A: 0.11, bias: 0.02, k1: 1, p1: 2.5, k2: 3.0, p2: 0.2 },
  { A: 0.11, bias: -0.02, k1: 1, p1: 1.3, k2: 3.0, p2: 2.6 },
  { A: 0.11, bias: 0, k1: 1, p1: 3.2, k2: 3.0, p2: 1.1 },      // r3 →（入城段）
];
// 塔位双侧夹道（T17a，v23）：走廊两侧各布一排——
// A-I 南北交替双夹顶段险道（A/C/E/G/I 南缘、B/D/F/H 北缘）；I/J 双夹回旋弯 1（西缘内/东缘外对射）；
// K 卡回旋弯 1 出口；L/M/O/Q 双夹 r2 北缘、N/P 双夹 r2 南缘；R/S 双夹回旋弯 2（东缘内/西缘外对射）；
// T 压回旋弯 2 南出口 + r3 起点；U/W 北缘、V/X/Y 南缘双夹底段（Y 兼护基地口南口）。
// 26 塔位 = 原 20 + 回旋弯 1 东外侧 / 回旋弯 2 西外侧补位，两大回旋弯均实现双侧对射
const CANYON_SLOTS = [
  { id: 'A', x: 3.46, y: 2.83 }, { id: 'B', x: 5.90, y: 0.62 }, { id: 'C', x: 8.24, y: 3.64 },
  { id: 'D', x: 11.46, y: 1.41 }, { id: 'E', x: 15.14, y: 2.63 }, { id: 'F', x: 18.38, y: 1.17 },
  { id: 'G', x: 21.31, y: 3.96 }, { id: 'H', x: 24.13, y: 0.77 }, { id: 'I', x: 26.54, y: 3.46 },
  { id: 'J', x: 29.20, y: 3.90 }, { id: 'K', x: 27.38, y: 6.47 }, { id: 'L', x: 23.64, y: 5.41 },
  { id: 'M', x: 17.62, y: 5.22 }, { id: 'N', x: 14.35, y: 7.49 }, { id: 'O', x: 10.81, y: 5.78 },
  { id: 'P', x: 7.45, y: 7.82 }, { id: 'Q', x: 4.21, y: 5.19 }, { id: 'R', x: 1.25, y: 8.30 },
  { id: 'S', x: 3.92, y: 8.58 }, { id: 'T', x: 5.23, y: 11.34 }, { id: 'U', x: 8.63, y: 8.86 },
  { id: 'V', x: 11.81, y: 11.02 }, { id: 'W', x: 15.09, y: 8.67 }, { id: 'X', x: 18.29, y: 11.06 },
  { id: 'Y', x: 21.78, y: 10.99 }, { id: 'Z', x: 23.74, y: 10.90 },
];
// v22 自然化重平衡（T10c）：回旋弯走廊加宽后双排覆盖密度 -30~35%，路径 -39%，
// 原波次表结构性超压。早期波（塔未铺起的真空期）减半、重骑/魔像后移，晚期爆量波 -20~30%；
// hpMult/成长曲线不动，峡谷仍是全战役最高难度段。
const WAVES_CANYON = [
  { groups: [['militia', 8]] },
  { groups: [['wolf', 4], ['militia', 4]] },
  { groups: [['bat', 6], ['scout', 4]] },
  { groups: [['shield', 4], ['swarm', 8]] },
  { groups: [['cavalry', 2], ['wolf', 5]] },
  { groups: [['shaman', 1], ['militia', 8]] },
  { groups: [['golem', 2], ['bat', 8]] },
  { groups: [['flyer', 4], ['scout', 6], ['swarm', 6]] },
  { groups: [['priest', 2], ['shield', 5], ['cavalry', 3]] },
  { groups: [['golem', 3], ['shaman', 2], ['bat', 8]] },
  { groups: [['splitter', 5], ['wolf', 8]] },
  { groups: [['cavalry', 4], ['flyer', 4], ['golem', 2]] },
  { groups: [['shaman', 2], ['priest', 2], ['shield', 5]] },
  { groups: [['golem', 3], ['bat', 10], ['swarm', 8]] },
  { groups: [['cavalry', 6], ['shaman', 2]] },
  { groups: [['splitter', 6], ['golem', 3], ['flyer', 3]] },
  { groups: [['priest', 3], ['golem', 3], ['bat', 8], ['wolf', 6]] },
  { groups: [['cavalry', 6], ['shaman', 3], ['swarm', 10]] },
  { groups: [['golem', 5], ['splitter', 5], ['bat', 8], ['flyer', 4]] },
  { groups: [['titan', 1], ['golem', 2], ['shaman', 2], ['cavalry', 3]] },
];

// ================= 多关卡：地图（基础定义）+ 关卡（战役） =================

// 地图是可复用的地形资源；关卡引用一张地图，并自带波次、初始资源与难度参数。
// 每关按 MAP_ORDER 顺序解锁，通关后可在结算界面直接进入下一关。

// ---- 新增关卡波次 ----

// 关卡 4：赤岩隘口 · 暮色（复用 pass，18 波）
const WAVES_PASS_DUSK = [
  { groups: [['militia', 8]] },
  { groups: [['militia', 9], ['scout', 5]] },
  { groups: [['wolf', 5], ['militia', 8]] },
  { groups: [['bat', 9], ['scout', 5]] },
  { groups: [['shield', 5], ['militia', 8]] },
  { groups: [['wolf', 7], ['bat', 5]] },
  { groups: [['cavalry', 4], ['scout', 8]] },
  { groups: [['shaman', 1], ['wolf', 6], ['militia', 6]] },
  { groups: [['shield', 6], ['bat', 8]] },
  { groups: [['flyer', 5], ['priest', 2], ['militia', 8]] },
  { groups: [['golem', 3], ['wolf', 6]] },
  { groups: [['cavalry', 4], ['shaman', 2], ['bat', 8]] },
  { groups: [['priest', 2], ['shield', 5], ['flyer', 3]] },
  { groups: [['golem', 2], ['bat', 8], ['swarm', 8]] },
  { groups: [['cavalry', 5], ['shaman', 2], ['wolf', 6]] },
  { groups: [['golem', 4], ['priest', 2], ['cavalry', 4]] },
  { groups: [['splitter', 7], ['shaman', 2], ['bat', 8], ['flyer', 3]] },
  { groups: [['warlord', 1], ['golem', 3], ['cavalry', 4], ['bat', 6]] },
];

// 关卡 5：风车原野 · 暴雨（复用 meadow，20 波）
const WAVES_MEADOW_RAIN = [
  { groups: [['militia', 8]] },
  { groups: [['wolf', 5], ['militia', 8]] },
  { groups: [['bat', 8], ['scout', 6]] },
  { groups: [['shield', 4], ['swarm', 10]] },
  { groups: [['cavalry', 3], ['wolf', 6]] },
  { groups: [['shaman', 1], ['militia', 10], ['scout', 6]] },
  { groups: [['golem', 2], ['bat', 8]] },
  { groups: [['priest', 3], ['shield', 5], ['wolf', 6]] },
  { groups: [['flyer', 4], ['bat', 8], ['swarm', 8]] },
  { groups: [['cavalry', 4], ['shaman', 2], ['militia', 8]] },
  { groups: [['golem', 3], ['splitter', 6]] },
  { groups: [['shaman', 2], ['priest', 3], ['shield', 5]] },
  { groups: [['cavalry', 6], ['bat', 10]] },
  { groups: [['golem', 3], ['flyer', 5], ['wolf', 8]] },
  { groups: [['splitter', 6], ['shaman', 3], ['swarm', 10]] },
  { groups: [['golem', 4], ['priest', 3], ['cavalry', 5]] },
  { groups: [['cavalry', 7], ['bat', 10], ['shaman', 2]] },
  { groups: [['golem', 4], ['flyer', 5], ['shaman', 3]] },
  { groups: [['splitter', 8], ['golem', 3], ['bat', 10], ['priest', 3]] },
  { groups: [['warlord', 1], ['golem', 3], ['cavalry', 5], ['bat', 8]] },
];

// 关卡 6：灰烬峡谷 · 熔炉（复用 canyon，22 波）
// v22 重平衡（T10c）：早期波减半，晚期爆量波 -20~30%
const WAVES_CANYON_ASH = [
  { groups: [['militia', 8]] },
  { groups: [['wolf', 4], ['militia', 4]] },
  { groups: [['bat', 7], ['scout', 4]] },
  { groups: [['shield', 4], ['swarm', 8]] },
  { groups: [['cavalry', 1], ['wolf', 4]] },
  { groups: [['shaman', 1], ['militia', 7], ['bat', 5]] },
  { groups: [['golem', 2], ['bat', 8]] },
  { groups: [['flyer', 4], ['scout', 8], ['swarm', 6]] },
  { groups: [['priest', 3], ['shield', 5], ['cavalry', 4]] },
  { groups: [['golem', 3], ['shaman', 2], ['pilgrim', 2], ['bat', 8]] },
  { groups: [['splitter', 6], ['wolf', 8], ['golem', 1]] },
  { groups: [['cavalry', 6], ['flyer', 4], ['golem', 2]] },
  { groups: [['shaman', 2], ['priest', 3], ['shield', 5]] },
  { groups: [['golem', 4], ['bat', 10], ['swarm', 8]] },
  { groups: [['cavalry', 3], ['shaman', 1], ['wolf', 3], ['breaker', 2]] },
  { groups: [['splitter', 6], ['golem', 3], ['flyer', 4]] },
  { groups: [['priest', 4], ['golem', 4], ['bat', 8], ['wolf', 6]] },
  { groups: [['cavalry', 4], ['shaman', 2], ['swarm', 8]] },
  { groups: [['golem', 4], ['splitter', 4], ['bat', 6], ['flyer', 4]] },
  { groups: [['golem', 4], ['cavalry', 3], ['priest', 3], ['shaman', 2]] },
  { groups: [['golem', 4], ['bat', 9], ['splitter', 5], ['shaman', 2]] },
  { groups: [['titan', 1], ['golem', 2], ['shaman', 2], ['cavalry', 3]] },
];

// 关卡 7：风车原野 · 围城（复用 meadow，23 波）
const WAVES_MEADOW_SIEGE = [
  { groups: [['militia', 10]] },
  { groups: [['wolf', 6], ['scout', 6], ['militia', 4]] },
  { groups: [['bat', 10], ['militia', 8]] },
  { groups: [['shield', 5], ['swarm', 12]] },
  { groups: [['cavalry', 3], ['wolf', 8]] },
  { groups: [['shaman', 2], ['militia', 10], ['bat', 8]] },
  { groups: [['golem', 3], ['bat', 10]] },
  { groups: [['priest', 3], ['shield', 5], ['wolf', 6], ['pilgrim', 4]] },
  { groups: [['cavalry', 5], ['flyer', 5], ['swarm', 8]] },
  { groups: [['golem', 4], ['shaman', 2], ['bat', 10]] },
  { groups: [['splitter', 8], ['wolf', 10], ['scout', 8]] },
  { groups: [['golem', 4], ['priest', 3], ['cavalry', 5]] },
  { groups: [['shaman', 3], ['bat', 12], ['swarm', 10]] },
  { groups: [['cavalry', 5], ['flyer', 6], ['golem', 3]] },
  { groups: [['splitter', 8], ['shaman', 3], ['militia', 6], ['breaker', 4]] },
  { groups: [['golem', 4], ['cavalry', 6], ['bat', 10]] },
  { groups: [['priest', 3], ['golem', 3], ['flyer', 4], ['wolf', 6]] },
  { groups: [['cavalry', 6], ['shaman', 3], ['swarm', 10]] },
  { groups: [['golem', 1], ['splitter', 3], ['bat', 4]] },
  { groups: [['priest', 2], ['shaman', 2], ['cavalry', 2], ['flyer', 3]] },
  { groups: [['golem', 3], ['bat', 7], ['wolf', 7]] },
  { groups: [['golem', 3], ['cavalry', 5], ['shaman', 2], ['priest', 3]] },
  { groups: [['warlord', 1], ['golem', 3], ['cavalry', 4], ['shaman', 2], ['bat', 7]] },
];

// 关卡 8：灰烬峡谷 · 终焉（复用 canyon，25 波）
// v22 重平衡（T10c）：早期波减半，晚期爆量波 -20~30%
const WAVES_CANYON_ABYSS = [
  { groups: [['militia', 10]] },
  { groups: [['wolf', 4], ['scout', 4]] },
  { groups: [['bat', 5], ['swarm', 8]] },
  { groups: [['shield', 4], ['wolf', 5]] },
  { groups: [['cavalry', 1], ['bat', 3]] },
  { groups: [['shaman', 1], ['militia', 8], ['scout', 6]] },
  { groups: [['golem', 2], ['bat', 9]] },
  { groups: [['priest', 2], ['shield', 4], ['cavalry', 2]] },
  { groups: [['flyer', 5], ['bat', 8], ['swarm', 8]] },
  { groups: [['golem', 3], ['shaman', 2], ['wolf', 8]] },
  { groups: [['splitter', 5], ['cavalry', 2]] },
  { groups: [['shaman', 2], ['priest', 3], ['pilgrim', 3], ['bat', 10], ['swarm', 8]] },
  { groups: [['golem', 3], ['cavalry', 3], ['flyer', 4]] },
  { groups: [['splitter', 5], ['wolf', 9], ['shaman', 2]] },
  { groups: [['golem', 3], ['bat', 8], ['priest', 2]] },
  { groups: [['cavalry', 3], ['flyer', 4], ['golem', 1]] },
  { groups: [['shaman', 3], ['priest', 3], ['shield', 6], ['swarm', 10]] },
  { groups: [['golem', 3], ['splitter', 5], ['bat', 8]] },
  { groups: [['cavalry', 3], ['shaman', 1], ['wolf', 5], ['breaker', 2]] },
  { groups: [['titan', 1], ['cavalry', 3]] },
  { groups: [['splitter', 6], ['golem', 3], ['bat', 8]] },
  { groups: [['priest', 1], ['shaman', 1], ['pilgrim', 2], ['flyer', 2]] },
  { groups: [['cavalry', 2], ['pilgrim', 2], ['flyer', 2], ['shaman', 1]] },
  { groups: [['golem', 1], ['pilgrim', 2], ['bat', 6], ['splitter', 3], ['priest', 1]] },
  { groups: [['titan', 1], ['warlord', 1], ['pilgrim', 2], ['bat', 4]] },
];

// 关卡 9：赤岩隘口 · 夜袭（复用 pass，23 波，空袭主题）
const WAVES_PASS_NIGHT = [
  { groups: [['militia', 8]] },
  { groups: [['bat', 8], ['militia', 6]] },
  { groups: [['flyer', 4], ['scout', 6]] },
  { groups: [['wolf', 8], ['bat', 8]] },
  { groups: [['militia', 10], ['swarm', 10]] },
  { groups: [['flyer', 6], ['shield', 5]] },
  { groups: [['bat', 12], ['flyer', 4]] },
  { groups: [['shaman', 2], ['wolf', 8], ['flyer', 4]] },
  { groups: [['cavalry', 4], ['bat', 10]] },
  { groups: [['priest', 3], ['flyer', 6], ['militia', 8]] },
  { groups: [['shield', 6], ['pilgrim', 4], ['bat', 12]] },
  { groups: [['golem', 2], ['flyer', 6], ['bat', 8]] },
  { groups: [['flyer', 8], ['wolf', 8]] },
  { groups: [['cavalry', 5], ['shaman', 2], ['breaker', 4], ['bat', 10]] },
  { groups: [['priest', 3], ['shield', 6], ['flyer', 6]] },
  { groups: [['golem', 3], ['bat', 12], ['swarm', 8]] },
  { groups: [['flyer', 10], ['bat', 8]] },
  { groups: [['splitter', 6], ['shaman', 3], ['bat', 10]] },
  { groups: [['golem', 3], ['priest', 3], ['flyer', 8]] },
  { groups: [['cavalry', 4], ['shaman', 2], ['bat', 8]] },
  { groups: [['golem', 4], ['flyer', 6], ['wolf', 7]] },
  { groups: [['priest', 3], ['shaman', 2], ['cavalry', 3], ['bat', 6]] },
  { groups: [['idol', 1], ['flyer', 4], ['bat', 6]] },   // T13a：终波 warlord → 缚魂巨像
];

// 关卡 10：风车原野 · 双王（复用 meadow，25 波，双王背靠背）
const WAVES_MEADOW_TWIN = [
  { groups: [['militia', 10]] },
  { groups: [['wolf', 8], ['militia', 6]] },
  { groups: [['bat', 10], ['scout', 8]] },
  { groups: [['shield', 6], ['swarm', 12]] },
  { groups: [['cavalry', 3], ['wolf', 7]] },
  { groups: [['shaman', 2], ['militia', 10], ['bat', 8]] },
  { groups: [['golem', 3], ['bat', 10]] },
  { groups: [['priest', 3], ['shield', 6], ['wolf', 8]] },
  { groups: [['flyer', 6], ['bat', 8], ['swarm', 10]] },
  { groups: [['golem', 4], ['shaman', 2], ['cavalry', 4]] },
  { groups: [['splitter', 8], ['wolf', 10]] },
  { groups: [['shaman', 3], ['priest', 3], ['pilgrim', 4], ['bat', 12]] },
  { groups: [['cavalry', 5], ['flyer', 5], ['golem', 3]] },
  { groups: [['golem', 4], ['bat', 12], ['swarm', 10]] },
  { groups: [['cavalry', 5], ['shaman', 2], ['wolf', 7], ['breaker', 2]] },
  { groups: [['splitter', 8], ['golem', 4], ['flyer', 5]] },
  { groups: [['priest', 4], ['golem', 4], ['cavalry', 4]] },
  { groups: [['shaman', 4], ['bat', 12], ['swarm', 12]] },
  { groups: [['cavalry', 6], ['golem', 4], ['flyer', 4]] },
  { groups: [['priest', 4], ['shaman', 4], ['golem', 5]] },
  { groups: [['golem', 5], ['bat', 9], ['splitter', 6]] },
  { groups: [['cavalry', 4], ['shaman', 2], ['wolf', 7]] },
  { groups: [['golem', 4], ['flyer', 5], ['priest', 3]] },
  { groups: [['warlord', 1], ['golem', 3], ['shaman', 3]] },
  { groups: [['titan', 1], ['wolf', 10], ['bat', 10]] },
];

// 关卡 11：灰烬峡谷 · 余烬（复用 canyon，26 波，经济压制）
// v22 重平衡（T10c）：早期真空波（W2-W8）减半防崩盘，中段波轻剪，晚段爆量波重削 +
// 魔像→白骨行者置换（降有效血量），总强度约 -42%（经济压制主题靠波次强度而非数量保留）
const WAVES_CANYON_EMBER = [
  { groups: [['militia', 10]] },
  { groups: [['wolf', 4], ['militia', 4]] },
  { groups: [['bat', 6], ['scout', 4]] },
  { groups: [['shield', 2], ['swarm', 5]] },
  { groups: [['golem', 1], ['wolf', 4]] },
  { groups: [['shaman', 1], ['militia', 4], ['bat', 4]] },
  { groups: [['golem', 2], ['bat', 7]] },
  { groups: [['priest', 3], ['shield', 6], ['cavalry', 3]] },
  { groups: [['flyer', 5], ['scout', 9], ['swarm', 7]] },
  { groups: [['golem', 3], ['shaman', 2], ['bat', 9]] },
  { groups: [['splitter', 6], ['wolf', 9]] },
  { groups: [['cavalry', 1], ['flyer', 2], ['golem', 1]] },
  { groups: [['shaman', 1], ['priest', 2], ['pilgrim', 2], ['shield', 4]] },
  { groups: [['golem', 4], ['bat', 11], ['swarm', 8]] },
  { groups: [['cavalry', 3], ['shaman', 1], ['wolf', 4]] },
  { groups: [['splitter', 5], ['golem', 2], ['flyer', 4]] },
  { groups: [['priest', 2], ['golem', 1], ['bat', 5], ['wolf', 4], ['breaker', 2]] },
  { groups: [['cavalry', 3], ['shaman', 2], ['swarm', 9]] },
  { groups: [['golem', 1], ['splitter', 3], ['bat', 6], ['flyer', 3]] },
  { groups: [['cavalry', 2], ['shaman', 1], ['militia', 6]] },
  { groups: [['golem', 1], ['pilgrim', 2], ['bat', 7], ['splitter', 4]] },
  { groups: [['priest', 1], ['shaman', 1], ['pilgrim', 3], ['flyer', 3]] },
  { groups: [['cavalry', 1], ['pilgrim', 1], ['flyer', 2], ['shaman', 1]] },
  { groups: [['golem', 1], ['pilgrim', 1], ['bat', 5], ['splitter', 3], ['priest', 1]] },
  { groups: [['cavalry', 1], ['shaman', 1], ['wolf', 3], ['flyer', 2]] },
  { groups: [['titan', 1], ['pilgrim', 1], ['shaman', 1], ['cavalry', 1]] },
];

// 关卡 12：灰烬峡谷 · 破晓（复用 canyon，28 波，史诗终局）
// v22 重平衡（T10c）：早期波减半，晚期爆量波 -20~30%（28 波基数保留，双王终波结构不变）
const WAVES_CANYON_DAWN = [
  { groups: [['militia', 10]] },
  { groups: [['wolf', 5], ['scout', 6]] },
  { groups: [['bat', 8], ['swarm', 8]] },
  { groups: [['shield', 4], ['wolf', 5]] },
  { groups: [['cavalry', 2], ['bat', 8]] },
  { groups: [['shaman', 2], ['militia', 9], ['scout', 7]] },
  { groups: [['golem', 2], ['bat', 10]] },
  { groups: [['priest', 3], ['shield', 6], ['cavalry', 3]] },
  { groups: [['flyer', 5], ['bat', 9], ['swarm', 9]] },
  { groups: [['golem', 3], ['shaman', 2], ['wolf', 9]] },
  { groups: [['splitter', 6], ['cavalry', 5]] },
  { groups: [['shaman', 2], ['priest', 3], ['bat', 10], ['swarm', 9]] },
  { groups: [['golem', 2], ['cavalry', 3], ['flyer', 4]] },
  { groups: [['splitter', 5], ['wolf', 8], ['breaker', 2], ['shaman', 2]] },
  { groups: [['golem', 4], ['bat', 9], ['priest', 3]] },
  { groups: [['cavalry', 3], ['flyer', 4], ['golem', 2]] },
  { groups: [['shaman', 3], ['priest', 3], ['shield', 6], ['swarm', 11]] },
  { groups: [['golem', 3], ['splitter', 5], ['bat', 9]] },
  { groups: [['cavalry', 3], ['shaman', 2], ['wolf', 6]] },
  { groups: [['golem', 1], ['flyer', 3], ['bat', 5], ['shaman', 1]] },
  { groups: [['splitter', 5], ['golem', 2], ['pilgrim', 2], ['bat', 6]] },
  { groups: [['priest', 2], ['shaman', 1], ['pilgrim', 4], ['flyer', 3]] },
  { groups: [['cavalry', 2], ['pilgrim', 2], ['flyer', 2], ['shaman', 1]] },
  { groups: [['golem', 1], ['pilgrim', 2], ['bat', 6], ['splitter', 3], ['priest', 1]] },
  { groups: [['cavalry', 2], ['shaman', 1], ['wolf', 5], ['flyer', 2]] },
  { groups: [['golem', 1], ['pilgrim', 1], ['bat', 6], ['swarm', 6], ['shaman', 1]] },
  { groups: [['warlord', 1], ['pilgrim', 1], ['shaman', 1]] },
  { groups: [['titan', 1], ['warlord', 1], ['pilgrim', 2], ['bat', 4]] },
];

// ---- T17b 边荒远征波次表（关卡 13-16） ----

// 关卡 13：雪岭关隘（新图 frost，28 波，R2 按防御档位重校）
const WAVES_FROST = [
  { groups: [['militia', 8]] },
  { groups: [['wolf', 4], ['militia', 5]] },
  { groups: [['bat', 6], ['scout', 5]] },
  { groups: [['militia', 8], ['swarm', 6]] },
  { groups: [['shield', 4], ['wolf', 4]] },
  { groups: [['scout', 6], ['bat', 6]] },
  { groups: [['wolf', 5], ['bat', 5]] },
  { groups: [['shaman', 1], ['militia', 8]] },
  { groups: [['flyer', 3], ['bat', 7], ['wolf', 4]] },              // 14 单位（原 17）
  { groups: [['shield', 4], ['pilgrim', 2], ['militia', 6]] },      // 12（原 15）
  { groups: [['bat', 8], ['wolf', 5]] },                            // golem 移出
  { groups: [['cavalry', 3], ['shaman', 1], ['scout', 6]] },        // cavalry 延后至此
  { groups: [['priest', 2], ['shield', 5], ['wolf', 5]] },
  { groups: [['splitter', 4], ['bat', 8]] },                        // 12（原 22）
  { groups: [['golem', 2], ['cavalry', 2], ['pilgrim', 2]] },       // golem 首秀
  { groups: [['flyer', 3], ['bat', 5], ['shaman', 1]] },
  { groups: [['priest', 2], ['golem', 2], ['wolf', 4]] },
  { groups: [['splitter', 3], ['shaman', 1], ['cavalry', 2]] },
  { groups: [['golem', 2], ['pilgrim', 2], ['bat', 5]] },
  { groups: [['wolf', 8], ['shaman', 2], ['bat', 6]] },             // 风雪狼潮（保留主体）
  { groups: [['cavalry', 3], ['flyer', 3], ['golem', 1]] },
  { groups: [['priest', 2], ['shield', 4], ['pilgrim', 2], ['bat', 4]] },
  { groups: [['golem', 1], ['splitter', 3], ['wolf', 5]] },
  { groups: [['cavalry', 3], ['shaman', 2], ['swarm', 5]] },
  { groups: [['golem', 1], ['flyer', 4], ['bat', 4], ['priest', 2]] },
  { groups: [['splitter', 4], ['golem', 1], ['cavalry', 2], ['shaman', 1]] },
  { groups: [['pilgrim', 3], ['priest', 2], ['bat', 5], ['flyer', 3]] },
  { groups: [['warlord', 1], ['golem', 1], ['wolf', 5], ['bat', 3]] },  // 霜狼王座
];

// 关卡 14：红沼泽（新图 marsh，28 波，R2 按防御档位重校）
const WAVES_MARSH = [
  { groups: [['militia', 8]] },
  { groups: [['wolf', 4], ['militia', 4]] },
  { groups: [['swarm', 8], ['scout', 4]] },
  { groups: [['bat', 6], ['militia', 5]] },
  { groups: [['splitter', 3], ['militia', 5]] },
  { groups: [['shield', 4], ['wolf', 5]] },
  { groups: [['scout', 6], ['bat', 6]] },
  { groups: [['shaman', 1], ['bat', 7]] },
  { groups: [['priest', 2], ['splitter', 4], ['militia', 6]] },     // 12（原 15）
  { groups: [['pilgrim', 2], ['shield', 4], ['swarm', 8]] },        // 14（原 18）
  { groups: [['golem', 1], ['bat', 8]] },                           // golem 1 试探
  { groups: [['splitter', 5], ['priest', 1], ['wolf', 5]] },
  { groups: [['cavalry', 3], ['flyer', 3]] },                       // cavalry 延后
  { groups: [['golem', 2], ['pilgrim', 2], ['bat', 6]] },
  { groups: [['breaker', 2], ['shield', 4], ['militia', 6]] },
  { groups: [['splitter', 5], ['shaman', 1], ['swarm', 7]] },       // 13（原 21）
  { groups: [['priest', 2], ['golem', 2], ['cavalry', 2]] },
  { groups: [['splitter', 5], ['priest', 2], ['swarm', 5]] },       // 蚀骨泥潭 12（原 21）
  { groups: [['cavalry', 3], ['bat', 5], ['pilgrim', 2]] },
  { groups: [['golem', 2], ['breaker', 2], ['wolf', 4]] },
  { groups: [['flyer', 2], ['bat', 4], ['shaman', 1]] },
  { groups: [['priest', 2], ['pilgrim', 2], ['shield', 3]] },
  { groups: [['golem', 1], ['splitter', 2], ['cavalry', 2]] },
  { groups: [['pilgrim', 4], ['priest', 2], ['bat', 4]] },          // 泥沼朝圣 10（原 17）
  { groups: [['cavalry', 2], ['shaman', 2], ['flyer', 3]] },
  { groups: [['golem', 2], ['breaker', 2], ['splitter', 2]] },
  { groups: [['priest', 2], ['golem', 2], ['pilgrim', 2], ['wolf', 5]] },
  { groups: [['idol', 1], ['breaker', 2], ['bat', 5]] },            // 沼心之王（护卫减）
];

// 关卡 15：黄沙古道（新图 dunes，29 波，R2 按防御档位重校）
const WAVES_DUNES = [
  { groups: [['militia', 8]] },
  { groups: [['scout', 5], ['militia', 5]] },
  { groups: [['wolf', 5], ['militia', 5]] },
  { groups: [['shield', 4], ['swarm', 8]] },
  { groups: [['cavalry', 1], ['scout', 6]] },                       // 重骑 1 早期试探（dunes 身份保留）
  { groups: [['bat', 6], ['militia', 6]] },
  { groups: [['shaman', 1], ['wolf', 6]] },
  { groups: [['cavalry', 2], ['shield', 4]] },
  { groups: [['pilgrim', 2], ['militia', 8], ['scout', 5]] },       // 15（原 19）
  { groups: [['golem', 1], ['bat', 8]] },
  { groups: [['cavalry', 3], ['shaman', 1], ['wolf', 6]] },
  { groups: [['priest', 2], ['shield', 5], ['cavalry', 2]] },
  { groups: [['splitter', 5], ['swarm', 8]] },                      // 13（原 18）
  { groups: [['golem', 2], ['shaman', 1], ['bat', 6]] },
  { groups: [['cavalry', 4], ['scout', 5]] },                       // 沙暴冲锋 9（原 16）
  { groups: [['pilgrim', 3], ['priest', 1], ['flyer', 3]] },
  { groups: [['golem', 2], ['cavalry', 2], ['bat', 4]] },
  { groups: [['splitter', 3], ['shaman', 1], ['wolf', 5]] },
  { groups: [['breaker', 2], ['shield', 4], ['militia', 5]] },
  { groups: [['golem', 2], ['cavalry', 2], ['shaman', 1]] },
  { groups: [['flyer', 3], ['bat', 6], ['swarm', 3]] },             // 12（原 26）
  { groups: [['priest', 2], ['golem', 2], ['pilgrim', 2]] },
  { groups: [['cavalry', 3], ['shaman', 2], ['wolf', 4]] },
  { groups: [['golem', 2], ['breaker', 2], ['bat', 4]] },           // 遗迹守军 8（原 17）
  { groups: [['splitter', 5], ['pilgrim', 2], ['flyer', 4]] },
  { groups: [['cavalry', 3], ['golem', 2], ['shaman', 1], ['bat', 4]] },
  { groups: [['priest', 2], ['shield', 4], ['pilgrim', 2], ['swarm', 5]] },  // 13（原 23）
  { groups: [['golem', 3], ['cavalry', 3], ['splitter', 2], ['shaman', 1]] },
  { groups: [['titan', 1], ['golem', 2], ['shaman', 1], ['cavalry', 1]] },   // 沙暴之核
];

// 关卡 16：雪岭关隘 · 极夜（复用 frost，30 波，史诗终局，R2 按防御档位重校）
const WAVES_FROST_POLAR = [
  { groups: [['militia', 9]] },
  { groups: [['wolf', 4], ['scout', 5]] },
  { groups: [['bat', 7], ['swarm', 6]] },
  { groups: [['shield', 4], ['wolf', 5]] },
  { groups: [['cavalry', 2], ['bat', 6]] },
  { groups: [['shaman', 1], ['militia', 8], ['scout', 5]] },        // 14（原 18）
  { groups: [['golem', 1], ['bat', 8]] },
  { groups: [['priest', 2], ['shield', 5], ['wolf', 5]] },
  { groups: [['flyer', 4], ['bat', 6], ['swarm', 6]] },             // 16（原 23）
  { groups: [['golem', 2], ['shaman', 1], ['pilgrim', 2]] },
  { groups: [['splitter', 4], ['cavalry', 3]] },
  { groups: [['priest', 2], ['shield', 4], ['bat', 7]] },           // 13（原 24）
  { groups: [['cavalry', 3], ['flyer', 3], ['golem', 1]] },
  { groups: [['splitter', 4], ['wolf', 7], ['shaman', 1]] },
  { groups: [['wolf', 10], ['shaman', 2], ['bat', 6]] },            // 极夜狼潮 18（原 23）
  { groups: [['golem', 2], ['bat', 7], ['priest', 1]] },
  { groups: [['cavalry', 3], ['flyer', 3], ['pilgrim', 2]] },
  { groups: [['splitter', 4], ['golem', 2], ['shaman', 1]] },
  { groups: [['breaker', 3], ['shield', 5], ['wolf', 5]] },
  { groups: [['golem', 2], ['cavalry', 3], ['bat', 5]] },
  { groups: [['priest', 2], ['pilgrim', 3], ['flyer', 3]] },
  { groups: [['idol', 1], ['pilgrim', 2], ['bat', 6]] },            // 缚魂现世
  { groups: [['golem', 2], ['splitter', 3], ['cavalry', 1]] },
  { groups: [['shaman', 2], ['bat', 7], ['swarm', 6]] },            // 15（原 27）
  { groups: [['breaker', 2], ['golem', 1], ['pilgrim', 2]] },
  { groups: [['cavalry', 4], ['flyer', 3], ['shaman', 1]] },
  { groups: [['golem', 3], ['priest', 2], ['splitter', 3], ['bat', 4]] },  // 12（原 21）
  { groups: [['warlord', 1], ['wolf', 6], ['shaman', 1]] },         // 霜狼王座 8（原 13）
  { groups: [['pilgrim', 3], ['priest', 2], ['golem', 1], ['flyer', 2]] },
  { groups: [['titan', 1], ['idol', 1], ['pilgrim', 1], ['bat', 2]] },  // 双王加冕（护卫再减·旋钮 a）
];

// ---- 基础地图定义（地形 / 场景资源，可被多个关卡复用） ----

export const MAP_DEFS = {
  pass: {
    id: 'pass', name: '赤岩隘口', en: 'Rampart Pass',
    theme: 'green', seed: 20261215,
    anchors: PASS_ANCHORS, swing: PASS_SWING, slots: PASS_SLOTS,
    scene: {
      fields: {
        wheat: { x0: 1.0, x1: 6.2, y0: 5.0, y1: 8.4 },
        veg: { x0: 27.8, x1: 31.3, y0: 9.9, y1: 11.4 },
        pasture: { x0: 23.5, x1: 30.8, y0: 0.5, y1: 1.6 },
      },
      stream: [[11.9, 3.85], [12.5, 4.8], [12.0, 5.9], [10.8, 6.8], [9.0, 7.4], [7.2, 7.0], [5.8, 6.3], [4.6, 6.55], [3.9, 7.4], [3.7, 8.2]],
      pond: { x: 30.2, y: 9.3, rx: 1.2, ry: 0.6 },
      bridge: { x: 4.2, y: 7.05, ang: 0.72 },
      spring: { x: 760, y: 246 },
      mounds: [[25.6, 121.6, 118, 96], [371.2, 435.2, 96, 51.2], [57.6, 384, 51.2, 76.8], [1715.2, 505.6, 57.6, 38.4]],
      spawnRect: { x0: 0.45, x1: 2.55, y0: 0.55, y1: 3.35 },
      baseRect: { x0: 25.35, x1: 27.55, y0: 8.75, y1: 11.05 },
      heroStart: { x: 23.0, y: 9.3 },
      customDecor: false,
    },
  },
  meadow: {
    id: 'meadow', name: '风车原野', en: 'Windmill Fields',
    theme: 'meadow', seed: 20261216,
    anchors: MEADOW_ANCHORS, swing: MEADOW_SWING, slots: MEADOW_SLOTS,
    scene: {
      fields: {
        wheat: { x0: 29.4, x1: 31.4, y0: 7.4, y1: 9.4 },
        veg: { x0: 0.5, x1: 6.2, y0: 5.2, y1: 8.4 },
        pasture: { x0: 27.0, x1: 31.2, y0: 0.4, y1: 1.6 },
      },
      stream: [],
      pond: { x: 1.9, y: 3.4, rx: 1.2, ry: 0.6 },
      bridge: null,
      spring: null,
      mounds: [],
      windmill: { x: 27.8, y: 5.5 },
      spawnRect: { x0: 0.45, x1: 2.55, y0: 0.05, y1: 2.85 },
      baseRect: { x0: 24.85, x1: 27.05, y0: 9.05, y1: 11.35 },
      heroStart: { x: 11.5, y: 8.9 },
      customDecor: true,
    },
  },
  canyon: {
    id: 'canyon', name: '灰烬峡谷', en: 'Ember Canyon',
    theme: 'canyon', seed: 20261217,
    anchors: CANYON_ANCHORS, swing: CANYON_SWING, slots: CANYON_SLOTS,
    scene: {
      fields: { wheat: null, veg: null, pasture: null },
      stream: [],
      pond: { x: 29.5, y: 10.75, rx: 1.25, ry: 0.62 },
      bridge: null,
      spring: null,
      mounds: [],
      spawnRect: { x0: 0.45, x1: 2.55, y0: 0.05, y1: 2.85 },
      baseRect: { x0: 24.85, x1: 27.05, y0: 8.65, y1: 10.95 },
      heroStart: { x: 12.0, y: 8.3 },
      customDecor: true,
    },
  },
  // ---- T17b 边荒远征三图（设计稿 B 方案修订版：塔位 22/22/23 座） ----
  frost: {
    id: 'frost', name: '雪岭关隘', en: 'Frost Ridge', theme: 'frost', seed: 20261218,
    anchors: [
      { x: 1.3, y: 2.1 }, { x: 5.2, y: 3.2 }, { x: 10.2, y: 1.3 },
      { x: 15.6, y: 3.3 }, { x: 20.8, y: 1.3 }, { x: 26.2, y: 2.3 },
      { x: 28.3, y: 4.4 }, { x: 28.3, y: 6.6 }, { x: 26.2, y: 8.4 },
      { x: 20.4, y: 6.8 }, { x: 15.0, y: 8.7 }, { x: 9.6, y: 6.7 },
      { x: 4.4, y: 7.1 }, { x: 2.5, y: 8.4 }, { x: 2.5, y: 10.4 },
      { x: 4.4, y: 11.5 }, { x: 8.0, y: 11.2 }, { x: 13.2, y: 11.4 },
      { x: 18.8, y: 11.0 }, { x: 25.6, y: 10.4 },
    ],
    swing: [
      { A: 0.10, bias: 0.03, k1: 1, p1: 0.5, k2: 3.0, p2: 2.1 },
      { A: 0.10, bias: -0.04, k1: 1, p1: 2.3, k2: 4.0, p2: 0.8 },
      { A: 0.11, bias: 0.05, k1: 1, p1: 1.2, k2: 4.0, p2: 3.9 },
      { A: 0.10, bias: -0.05, k1: 1, p1: 3.1, k2: 4.0, p2: 1.5 },
      { A: 0.11, bias: 0.02, k1: 1, p1: 0.9, k2: 3.0, p2: 2.7 },
      { A: 0.07, bias: 0, k1: 1, p1: 1.1, k2: 2.0, p2: 0.4 },    // 东发夹（环冰湖）
      { A: 0.07, bias: 0.02, k1: 1, p1: 2.1, k2: 2.0, p2: 1.3 },
      { A: 0.07, bias: 0, k1: 1, p1: 0.4, k2: 2.0, p2: 2.5 },
      { A: 0.11, bias: -0.03, k1: 1, p1: 1.9, k2: 3.0, p2: 0.7 },
      { A: 0.11, bias: 0.04, k1: 1, p1: 0.6, k2: 4.0, p2: 3.2 },
      { A: 0.11, bias: -0.04, k1: 1, p1: 2.7, k2: 4.0, p2: 1.2 },
      { A: 0.10, bias: 0, k1: 1, p1: 1.6, k2: 3.0, p2: 0.3 },
      { A: 0.07, bias: 0, k1: 1, p1: 0.9, k2: 2.0, p2: 1.8 },    // 西发夹
      { A: 0.07, bias: 0.02, k1: 1, p1: 2.3, k2: 2.0, p2: 0.5 },
      { A: 0.07, bias: 0, k1: 1, p1: 1.5, k2: 2.0, p2: 2.9 },
      { A: 0.10, bias: 0, k1: 1, p1: 0.8, k2: 3.0, p2: 1.6 },
      { A: 0.10, bias: 0.02, k1: 1, p1: 2.5, k2: 3.0, p2: 0.2 },
      { A: 0.11, bias: -0.02, k1: 1, p1: 1.3, k2: 3.0, p2: 2.6 },
      { A: 0.11, bias: 0, k1: 1, p1: 3.2, k2: 3.0, p2: 1.1 },
    ],
    slots: [
      // 顶段北排
      { id: 'A',  x: 4.0,  y: 0.7 },  { id: 'A2', x: 7.4,  y: 0.6 },  // A2 infill
      { id: 'B',  x: 10.6, y: 0.5 },  // 距路 0.92 全图最紧，slot-dev 复核
      { id: 'C',  x: 16.6, y: 0.7 },  { id: 'C2', x: 19.4, y: 0.6 },  // C2 infill
      { id: 'D',  x: 22.4, y: 0.6 },
      // 走廊层（南压顶段/北压中段）
      { id: 'E',  x: 7.8,  y: 4.7 },  { id: 'F',  x: 13.4, y: 5.0 },
      { id: 'G',  x: 19.2, y: 4.8 },  { id: 'H',  x: 24.2, y: 5.0 },
      // 东发夹内外对射
      { id: 'I',  x: 30.3, y: 3.5 },  { id: 'J',  x: 30.3, y: 6.9 },
      { id: 'K',  x: 26.0, y: 4.7 },
      // 西发夹
      { id: 'L',  x: 1.3,  y: 9.7 },  { id: 'M',  x: 5.2,  y: 9.6 },
      { id: 'M2', x: 3.9,  y: 8.9 },  // infill（摆动余量已计）
      // 走廊层 2（南压中段/北压底段）
      { id: 'N',  x: 9.8,  y: 9.7 },  { id: 'O',  x: 15.6, y: 9.9 },  { id: 'P',  x: 21.4, y: 9.7 },
      // 基地东翼
      { id: 'Q',  x: 28.6, y: 9.3 },  { id: 'B1', x: 26.9, y: 9.7 },  { id: 'R',  x: 27.6, y: 11.1 },
    ],
    scene: {
      fields: { wheat: null, veg: null, pasture: null },
      stream: [[31.2, 8.8], [31.0, 7.6], [31.0, 6.4]],      // 融雪溪
      pond: { x: 30.74, y: 9.4, rx: 0.95, ry: 0.5 },         // 冰湖（设计 30.9 内收 0.16 满足界内护栏）
      bridge: null, spring: null,
      mounds: [[86.4, 121.6, 108, 83], [1216, 428.8, 89.6, 51.2], [1830.4, 614.4, 70.4, 44.8]],  // 雪丘
      spawnRect: { x0: 0.45, x1: 2.55, y0: 0.55, y1: 3.35 },
      baseRect: { x0: 24.5, x1: 26.7, y0: 9.3, y1: 11.6 },
      heroStart: { x: 12.8, y: 9.5 },
      customDecor: true,
    },
  },
  marsh: {
    id: 'marsh', name: '红沼泽', en: 'Crimson Marsh', theme: 'marsh', seed: 20261219,
    anchors: [
      { x: 1.4, y: 2.3 }, { x: 5.4, y: 3.4 }, { x: 10.4, y: 1.3 },
      { x: 15.8, y: 3.3 }, { x: 21.0, y: 1.4 }, { x: 26.0, y: 2.6 },
      { x: 28.2, y: 4.2 }, { x: 28.2, y: 6.4 }, { x: 26.2, y: 7.8 },
      { x: 20.4, y: 6.4 }, { x: 15.2, y: 8.5 }, { x: 10.0, y: 6.6 },
      { x: 4.2, y: 7.0 }, { x: 2.4, y: 8.3 }, { x: 2.4, y: 10.5 },
      { x: 4.4, y: 11.5 }, { x: 8.0, y: 11.2 }, { x: 13.4, y: 11.4 },
      { x: 19.0, y: 11.0 }, { x: 25.4, y: 10.5 },
    ],
    swing: [
      { A: 0.10, bias: 0.03, k1: 1, p1: 0.7, k2: 3.0, p2: 2.2 },
      { A: 0.10, bias: -0.04, k1: 1, p1: 2.4, k2: 4.0, p2: 0.9 },
      { A: 0.11, bias: 0.05, k1: 1, p1: 1.3, k2: 4.0, p2: 3.8 },
      { A: 0.10, bias: -0.05, k1: 1, p1: 3.2, k2: 4.0, p2: 1.4 },
      { A: 0.11, bias: 0.03, k1: 1, p1: 0.5, k2: 4.0, p2: 2.6 },
      { A: 0.06, bias: 0, k1: 1, p1: 1.0, k2: 2.0, p2: 0.5 },    // 东发夹（浊潭贴身弯）
      { A: 0.06, bias: 0.02, k1: 1, p1: 2.2, k2: 2.0, p2: 1.2 },
      { A: 0.06, bias: 0, k1: 1, p1: 0.3, k2: 2.0, p2: 2.4 },
      { A: 0.12, bias: -0.03, k1: 1, p1: 1.8, k2: 3.0, p2: 0.8 }, // 栈桥斜渡段
      { A: 0.12, bias: 0.04, k1: 1, p1: 0.5, k2: 4.0, p2: 3.0 },
      { A: 0.12, bias: -0.04, k1: 1, p1: 2.6, k2: 4.0, p2: 1.1 },
      { A: 0.11, bias: 0, k1: 1, p1: 1.0, k2: 3.0, p2: 0.4 },
      { A: 0.07, bias: 0, k1: 1, p1: 0.8, k2: 2.0, p2: 1.9 },    // 西发夹
      { A: 0.07, bias: 0.02, k1: 1, p1: 2.4, k2: 2.0, p2: 0.6 },
      { A: 0.07, bias: 0, k1: 1, p1: 1.4, k2: 2.0, p2: 2.8 },
      { A: 0.09, bias: 0, k1: 1, p1: 0.9, k2: 3.0, p2: 1.7 },
      { A: 0.09, bias: 0.02, k1: 1, p1: 2.2, k2: 3.0, p2: 0.3 },
      { A: 0.10, bias: -0.02, k1: 1, p1: 1.5, k2: 3.0, p2: 2.5 },
      { A: 0.10, bias: 0, k1: 1, p1: 3.1, k2: 3.0, p2: 1.0 },
    ],
    slots: [
      { id: 'A',  x: 3.6,  y: 0.6 },  { id: 'A2', x: 6.8,  y: 0.6 },  // A2 infill
      { id: 'B',  x: 9.8,  y: 0.5 },  { id: 'C',  x: 16.0, y: 0.7 },
      { id: 'C2', x: 19.4, y: 0.6 },  // C2 infill
      { id: 'D',  x: 22.6, y: 0.6 },
      { id: 'E',  x: 6.6,  y: 4.8 },  { id: 'F',  x: 12.6, y: 5.3 },  // F 正对栈桥
      { id: 'G',  x: 19.0, y: 5.0 },  { id: 'H',  x: 24.0, y: 4.6 },
      { id: 'I',  x: 29.9, y: 3.4 },  { id: 'J',  x: 29.9, y: 6.7 },
      { id: 'K',  x: 25.8, y: 5.0 },
      { id: 'L',  x: 1.2,  y: 9.7 },  { id: 'M',  x: 5.0,  y: 9.8 },
      { id: 'M2', x: 3.8,  y: 8.6 },  // infill
      { id: 'N',  x: 9.8,  y: 9.9 },  { id: 'O',  x: 15.4, y: 10.0 }, { id: 'P',  x: 21.2, y: 9.8 },
      { id: 'Q',  x: 28.4, y: 9.2 },  { id: 'B1', x: 26.6, y: 9.6 },  { id: 'R',  x: 27.4, y: 11.1 },
    ],
    scene: {
      fields: { wheat: null, veg: null, pasture: null },
      stream: [[31.0, 6.3], [30.6, 7.4], [30.0, 8.4]],       // 赤水溪
      pond: { x: 30.84, y: 5.1, rx: 0.85, ry: 0.45 },         // 浊水潭（设计 31.0 内收 0.16 满足界内护栏）
      bridge: { x: 12.8, y: 7.5, ang: -0.10 },                // 栈桥（跨中段路径）
      spring: null,
      mounds: [[192, 96, 96, 70], [960, 512, 76.8, 51.2], [1600, 166.4, 83.2, 57.6]],  // 泥丘
      spawnRect: { x0: 0.45, x1: 2.55, y0: 0.55, y1: 3.35 },
      baseRect: { x0: 24.3, x1: 26.5, y0: 9.4, y1: 11.7 },
      heroStart: { x: 12.6, y: 9.6 },
      customDecor: true,
    },
  },
  dunes: {
    id: 'dunes', name: '黄沙古道', en: 'Golden Dunes', theme: 'dunes', seed: 20261220,
    anchors: [
      { x: 1.3, y: 1.9 }, { x: 4.6, y: 3.0 }, { x: 8.4, y: 1.3 },
      { x: 12.4, y: 3.1 }, { x: 16.4, y: 1.3 }, { x: 20.6, y: 3.1 },
      { x: 24.6, y: 1.5 }, { x: 27.4, y: 3.4 }, { x: 27.4, y: 6.0 },
      { x: 25.0, y: 7.8 }, { x: 20.4, y: 6.4 }, { x: 15.4, y: 8.0 },
      { x: 10.2, y: 6.4 }, { x: 4.6, y: 7.2 }, { x: 2.5, y: 8.5 },
      { x: 2.5, y: 10.6 }, { x: 4.4, y: 11.6 }, { x: 8.6, y: 10.9 },
      { x: 13.0, y: 11.4 }, { x: 17.6, y: 10.5 }, { x: 22.0, y: 11.3 },
      { x: 25.8, y: 10.6 },
    ],
    swing: [
      { A: 0.10, bias: 0.03, k1: 1, p1: 0.6, k2: 3.0, p2: 2.0 },
      { A: 0.10, bias: -0.04, k1: 1, p1: 2.2, k2: 3.2, p2: 0.8 }, // 沙梁段（k2 收敛防 maxStep）
      { A: 0.11, bias: 0.05, k1: 1, p1: 1.1, k2: 3.2, p2: 3.7 },
      { A: 0.10, bias: -0.05, k1: 1, p1: 3.0, k2: 3.2, p2: 1.4 },
      { A: 0.11, bias: 0.04, k1: 1, p1: 0.6, k2: 3.2, p2: 2.5 },
      { A: 0.10, bias: -0.03, k1: 1, p1: 2.8, k2: 3.2, p2: 0.9 },
      { A: 0.11, bias: 0.02, k1: 1, p1: 1.0, k2: 3.0, p2: 2.6 },
      { A: 0.07, bias: 0, k1: 1, p1: 1.1, k2: 2.0, p2: 0.4 },     // 东发夹（绕绿洲）
      { A: 0.07, bias: 0.02, k1: 1, p1: 2.1, k2: 2.0, p2: 1.3 },
      { A: 0.07, bias: 0, k1: 1, p1: 0.4, k2: 2.0, p2: 2.5 },
      { A: 0.11, bias: -0.03, k1: 1, p1: 1.9, k2: 3.0, p2: 0.7 },
      { A: 0.11, bias: 0.04, k1: 1, p1: 0.6, k2: 4.0, p2: 3.2 },
      { A: 0.11, bias: -0.04, k1: 1, p1: 2.7, k2: 4.0, p2: 1.2 },
      { A: 0.11, bias: 0, k1: 1, p1: 1.6, k2: 3.0, p2: 0.3 },
      { A: 0.07, bias: 0, k1: 1, p1: 0.9, k2: 2.0, p2: 1.8 },     // 西发夹
      { A: 0.07, bias: 0.02, k1: 1, p1: 2.3, k2: 2.0, p2: 0.5 },
      { A: 0.07, bias: 0, k1: 1, p1: 1.5, k2: 2.0, p2: 2.9 },
      { A: 0.10, bias: 0, k1: 1, p1: 0.8, k2: 3.0, p2: 1.6 },     // 沙谷弓段
      { A: 0.10, bias: 0.02, k1: 1, p1: 2.5, k2: 3.0, p2: 0.2 },
      { A: 0.11, bias: -0.02, k1: 1, p1: 1.3, k2: 3.0, p2: 2.6 },
      { A: 0.11, bias: 0, k1: 1, p1: 3.2, k2: 3.0, p2: 1.1 },
    ],
    slots: [
      { id: 'A',  x: 3.4,  y: 0.6 },  { id: 'B',  x: 9.2,  y: 0.6 },
      { id: 'C',  x: 15.0, y: 0.6 },  { id: 'D',  x: 21.0, y: 0.6 },  { id: 'E',  x: 26.4, y: 0.7 },
      { id: 'F',  x: 7.0,  y: 4.6 },  { id: 'F2', x: 10.0, y: 4.9 },  // F2 infill
      { id: 'G',  x: 12.8, y: 5.0 },  { id: 'H',  x: 18.6, y: 4.8 },
      { id: 'H2', x: 20.8, y: 5.2 },  // H2 infill
      { id: 'I',  x: 23.0, y: 5.0 },
      { id: 'J',  x: 29.3, y: 3.0 },  { id: 'K',  x: 29.3, y: 6.6 },  { id: 'L',  x: 25.2, y: 4.6 },
      { id: 'M',  x: 1.2,  y: 9.5 },  { id: 'M2', x: 3.8,  y: 9.0 },  // M2 infill（设计 (3.6,8.4) 距路 0.43 过近，东南移至距路 1.06）
      { id: 'N',  x: 5.2,  y: 9.5 },
      { id: 'O',  x: 10.0, y: 9.4 },  { id: 'P',  x: 15.6, y: 9.6 },  { id: 'Q',  x: 21.2, y: 9.4 },
      { id: 'R',  x: 28.4, y: 9.2 },  { id: 'B1', x: 27.0, y: 9.9 },  { id: 'S',  x: 27.4, y: 11.3 },
    ],
    scene: {
      fields: { wheat: null, veg: null, pasture: null },
      stream: [],
      pond: { x: 30.79, y: 4.8, rx: 0.9, ry: 0.5 },           // 绿洲（设计 30.9 内收 0.11 满足界内护栏）
      bridge: null, spring: null,
      mounds: [[128, 160, 115, 77], [896, 614, 96, 58], [1472, 282, 83, 51], [1984, 544, 102, 64]],  // 沙丘
      spawnRect: { x0: 0.45, x1: 2.55, y0: 0.55, y1: 3.35 },
      baseRect: { x0: 24.7, x1: 26.9, y0: 9.5, y1: 11.7 },
      heroStart: { x: 13.4, y: 9.3 },
      customDecor: true,
    },
  },
};
export const MAP_BASE_ORDER = ['pass', 'meadow', 'canyon', 'frost', 'marsh', 'dunes'];

// ---- 关卡（战役）定义：顺序即解锁顺序 ----
// balance: { hpScalePerWave 每波成长, lateFrom/lateExtra 后期额外成长, hpMult 全局生命倍率, speedMult 移速倍率, bossMult Boss 生命倍率 }

export const LEVELS = [
  {
    id: 'pass', mapId: 'pass', name: '赤岩隘口', en: 'Rampart Pass', difficulty: 1, unlock: null,
    desc: '经典蜿蜒古道与十五座双侧塔位，熟悉基础克制与节奏的起点。',
    descEn: 'Classic winding road with 15 two-sided slots — learn the basics here.',
    startGold: 150, startLives: 20,
    balance: { hpScalePerWave: 0.105, lateFrom: 10, lateExtra: 0.22, hpMult: 1.06, speedMult: 1.00, bossMult: 1.05 },
    waves: WAVES_PASS,
  },
  {
    id: 'meadow', mapId: 'meadow', name: '风车原野', en: 'Windmill Fields', difficulty: 2, unlock: 'pass',
    desc: '九曲回环的牧场大道、二十座双侧塔位；荒原狼、蝠群与铁甲重骑登场。',
    descEn: 'A winding country loop with 20 two-sided slots; dire wolves, bats and riders await.',
    startGold: 160, startLives: 20,
    balance: { hpScalePerWave: 0.108, lateFrom: 10, lateExtra: 0.21, hpMult: 1.14, speedMult: 1.00, bossMult: 1.03 },
    waves: WAVES_MEADOW,
  },
  {
    id: 'canyon', mapId: 'canyon', name: '灰烬峡谷', en: 'Ember Canyon', difficulty: 3, unlock: 'meadow',
    desc: '五折回肠的峡谷险道、二十六座双侧塔位；石魔像、战鼓萨满与熔岩泰坦坐镇。',
    descEn: 'A brutal canyon switchback with 26 two-sided slots; golems, war drummers and the Lava Titan.',
    startGold: 175, startLives: 20,
    balance: { hpScalePerWave: 0.113, lateFrom: 9, lateExtra: 0.225, hpMult: 1.26, speedMult: 1.00, bossMult: 1.05 },
    waves: WAVES_CANYON,
  },
  {
    id: 'pass_dusk', mapId: 'pass', name: '赤岩隘口 · 暮色', en: 'Rampart Pass: Dusk', difficulty: 4, unlock: 'canyon',
    desc: '暮色中的旧隘口，狼群与蝠群先至，萨满与重骑随后压上。',
    descEn: 'The old pass at dusk: wolves and bats first, then drummers and iron riders.',
    startGold: 190, startLives: 20,
    balance: { hpScalePerWave: 0.106, lateFrom: 11, lateExtra: 0.17, hpMult: 1.30, speedMult: 1.00, bossMult: 1.10 },
    waves: WAVES_PASS_DUSK,
  },
  {
    id: 'meadow_rain', mapId: 'meadow', name: '风车原野 · 暴雨', en: 'Windmill Fields: Storm', difficulty: 5, unlock: 'pass_dusk',
    desc: '暴雨压境，重骑与萨满轮番冲击，石魔像在后方稳步推进。',
    descEn: 'Storm over the fields — riders and drummers strike while golems grind forward.',
    startGold: 185, startLives: 20,
    balance: { hpScalePerWave: 0.115, lateFrom: 10, lateExtra: 0.205, hpMult: 1.22, speedMult: 1.03, bossMult: 1.12 },
    waves: WAVES_MEADOW_RAIN,
  },
  {
    id: 'canyon_ash', mapId: 'canyon', name: '灰烬峡谷 · 熔炉', en: 'Ember Canyon: Forge', difficulty: 6, unlock: 'meadow_rain',
    desc: '熔炉重燃，重甲与魔像成阵推进，熔岩泰坦在最后现身。',
    descEn: 'The forge is relit: armored ranks and golems advance, and the Lava Titan comes last.',
    startGold: 200, startLives: 20,
    balance: { hpScalePerWave: 0.118, lateFrom: 9, lateExtra: 0.215, hpMult: 1.34, speedMult: 1.04, bossMult: 1.18 },
    waves: WAVES_CANYON_ASH,
  },
  {
    id: 'meadow_siege', mapId: 'meadow', name: '风车原野 · 围城', en: 'Windmill Fields: Siege', difficulty: 7, unlock: 'canyon_ash',
    desc: '围城之战：连续混编攻势，萨满与重骑协同，战争领主亲自压阵。',
    descEn: 'Siege: relentless mixed waves with drummers and riders, led by the Warlord himself.',
    startGold: 220, startLives: 20,
    balance: { hpScalePerWave: 0.117, lateFrom: 9, lateExtra: 0.22, hpMult: 1.36, speedMult: 1.05, bossMult: 1.24 },
    waves: WAVES_MEADOW_SIEGE,
  },
  {
    id: 'canyon_abyss', mapId: 'canyon', name: '灰烬峡谷 · 终焉', en: 'Ember Canyon: Finale', difficulty: 8, unlock: 'meadow_siege',
    desc: '终焉之战：二十五波层层加码，熔岩泰坦与战争领主联袂而来。',
    descEn: 'The finale: 25 escalating waves, with the Lava Titan and the Warlord together at the end.',
    startGold: 225, startLives: 20,
    balance: { hpScalePerWave: 0.123, lateFrom: 9, lateExtra: 0.235, hpMult: 1.50, speedMult: 1.07, bossMult: 1.34 },
    waves: WAVES_CANYON_ABYSS,
  },
  {
    id: 'pass_night', mapId: 'pass', name: '赤岩隘口 · 夜袭', en: 'Rampart Pass: Nightfall', difficulty: 9, unlock: 'canyon_abyss',
    desc: '夜幕下的隘口遭遇连绵空袭，蝠群与翼骑遮月而至——对空布防决定生死。',
    descEn: 'Endless night raids — bat swarms and sky riders darken the pass. Air defense decides all.',
    startGold: 230, startLives: 20,
    balance: { hpScalePerWave: 0.115, lateFrom: 12, lateExtra: 0.24, hpMult: 1.36, speedMult: 1.03, bossMult: 1.32 },
    waves: WAVES_PASS_NIGHT,
  },
  {
    id: 'meadow_twin', mapId: 'meadow', name: '风车原野 · 双王', en: 'Windmill Fields: Twin Kings', difficulty: 10, unlock: 'pass_night',
    desc: '装甲长龙碾过回环牧道，战争领主与熔岩泰坦先后亲临——双王之战场不容有失。',
    descEn: 'Armored columns grind the loop as Warlord and Lava Titan arrive in turn.',
    startGold: 245, startLives: 20,
    balance: { hpScalePerWave: 0.116, lateFrom: 10, lateExtra: 0.245, hpMult: 1.52, speedMult: 1.04, bossMult: 1.40 },
    waves: WAVES_MEADOW_TWIN,
  },
  {
    id: 'canyon_ember', mapId: 'canyon', name: '灰烬峡谷 · 余烬', en: 'Ember Canyon: Embers', difficulty: 11, unlock: 'meadow_twin',
    desc: '低保开局的消耗战：魔像提前压上，双后勤链常态运作——精打细算方能守住余烬。',
    descEn: 'A war of attrition on tight gold: golems come early and supply lines never stop.',
    startGold: 190, startLives: 20,
    balance: { hpScalePerWave: 0.121, lateFrom: 9, lateExtra: 0.245, hpMult: 1.55, speedMult: 1.05, bossMult: 1.42 },
    waves: WAVES_CANYON_EMBER,
  },
  {
    id: 'canyon_dawn', mapId: 'canyon', name: '灰烬峡谷 · 破晓', en: 'Ember Canyon: Daybreak', difficulty: 12, unlock: 'canyon_ember',
    desc: '总攻七连如潮不歇，双王同波联袂而来——撑过黑夜，破晓即是黎明。',
    descEn: 'Seven waves of assault without pause, and both kings arrive together. Hold until daybreak.',
    startGold: 240, startLives: 20,
    balance: { hpScalePerWave: 0.120, lateFrom: 9, lateExtra: 0.23, hpMult: 1.58, speedMult: 1.06, bossMult: 1.40 },
    waves: WAVES_CANYON_DAWN,
  },
  {
    id: 'frost', mapId: 'frost', name: '雪岭关隘', en: 'Frost Ridge', difficulty: 13, unlock: 'canyon_dawn',
    desc: '首张雪原图：寒雾中的冰湖大回环，狼群与蝠群借风雪突袭——重重塔位镇守霜岭哨隘。',
    descEn: 'First snowfield: a great hairpin loop around a frozen lake; wolves and bats strike through the snow.',
    startGold: 250, startLives: 20,
    balance: { hpScalePerWave: 0.118, lateFrom: 12, lateExtra: 0.26, hpMult: 1.30, speedMult: 1.03, bossMult: 1.40 },
    waves: WAVES_FROST,
  },
  {
    id: 'marsh', mapId: 'marsh', name: '红沼泽', en: 'Crimson Marsh', difficulty: 14, unlock: 'frost',
    desc: '红树泥沼间的贴身急弯与栈桥斜渡，裂体与祭司的腐蚀大军自浊水潭涌出，缚魂巨像沉眠沼心。',
    descEn: 'A tight bend and boardwalk traverse through crimson mangroves; splitters and priests rise from the mire.',
    startGold: 255, startLives: 20,
    balance: { hpScalePerWave: 0.119, lateFrom: 12, lateExtra: 0.27, hpMult: 1.50, speedMult: 1.03, bossMult: 1.42 },
    waves: WAVES_MARSH,
  },
  {
    id: 'dunes', mapId: 'dunes', name: '黄沙古道', en: 'Golden Dunes', difficulty: 15, unlock: 'marsh',
    desc: '四波沙梁与遗迹回环，铁甲重骑的沙暴冲锋碾过黄沙古道——熔岩泰坦在沙暴之核中等候。',
    descEn: 'Four dune swells and ruin loops; iron riders charge with the sandstorm — the Titan waits at its core.',
    startGold: 265, startLives: 20,
    balance: { hpScalePerWave: 0.120, lateFrom: 12, lateExtra: 0.28, hpMult: 1.22, speedMult: 1.04, bossMult: 1.44 },
    waves: WAVES_DUNES,
  },
  {
    id: 'frost_polar', mapId: 'frost', name: '雪岭关隘 · 极夜', en: 'Frost Ridge: Polar Night', difficulty: 16, unlock: 'dunes',
    desc: '极夜降临雪岭：狼潮、缚魂与双王在长夜中加冕——撑到黎明，霜岭便是最后的隘口。',
    descEn: 'Polar night falls: wolf tides, the Soul Idol and both kings crowned in darkness. Hold until dawn.',
    startGold: 275, startLives: 20,
    balance: { hpScalePerWave: 0.121, lateFrom: 12, lateExtra: 0.30, hpMult: 1.34, speedMult: 1.05, bossMult: 1.50 },
    waves: WAVES_FROST_POLAR,
  },
];

// 复合关卡视图：{ ...基础地图几何/场景, ...关卡数据 }，旧代码通过 MAPS[id] 访问关卡。
// MAPS[id].mapId 指向 MAP_DEFS 中的基础地图；BASE_MAPS 为纯地图定义别名。
export const BASE_MAPS = MAP_DEFS;
export const MAPS = {};
for (const lv of LEVELS) {
  const base = MAP_DEFS[lv.mapId];
  MAPS[lv.id] = Object.assign({}, base, lv, {
    id: lv.id,
    mapId: lv.mapId,
    mapName: base.name,
    mapEn: base.en,
    theme: base.theme,
    seed: base.seed,
    anchors: base.anchors,
    swing: base.swing,
    slots: base.slots,
    scene: base.scene,
    balance: Object.assign({ hpScalePerWave: 0.1, lateFrom: 11, lateExtra: 0.2, hpMult: 1, speedMult: 1, bossMult: 1 }, lv.balance),
  });
}
export const MAP_ORDER = LEVELS.map((l) => l.id);
export const STAGE_COUNT = LEVELS.length;

// 下一关 id（已是最后一关时返回 null）
export function nextStageId(id) {
  const i = MAP_ORDER.indexOf(id);
  return i >= 0 && i < MAP_ORDER.length - 1 ? MAP_ORDER[i + 1] : null;
}

// ================= 无尽 / 每日挑战 波次生成 =================

export function generateEndlessGroups(n, mapId) {
  const rng = mulberry32((0x9e3779b1 ^ Math.imul(n, 2654435761)) >>> 0);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const basic = ['militia', 'scout', 'swarm'];
  const mid = ['shield', 'flyer', 'wolf', 'bat', 'priest', 'splitter', 'cavalry', 'shaman', 'pilgrim'];
  const hard = ['golem', 'cavalry', 'shaman', 'splitter', 'breaker', 'pilgrim'];
  const groups = [];
  const total = Math.min(44, 6 + Math.round(n * 1.35 + n * n * 0.02));
  if (n > 0 && n % 10 === 0) {
    const bossType = mapId === 'canyon' ? (n >= 30 ? 'titan' : 'warlord')
      : (n >= 30 ? 'titan' : n >= 20 ? 'warlord' : 'boss');
    groups.push([bossType, 1]);
  }
  const c1 = Math.max(2, Math.round(total * 0.3));
  const c2 = Math.max(2, Math.round(total * 0.3));
  const c3 = Math.max(2, total - c1 - c2);
  groups.push([pick(basic), c1]);
  groups.push([pick(n >= 3 ? mid : basic), c2]);
  groups.push([pick(n >= 8 ? hard : n >= 5 ? mid : basic), c3]);
  return groups;
}

export function dailySeed(date) {
  const d = date || new Date();
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

export function dailyMapId(seed) {
  // 每日挑战只轮换基础地图（首关），避免随机到高难复用关导致不可控
  return MAP_BASE_ORDER[seed % MAP_BASE_ORDER.length];
}

export function generateDailyGroups(n, seed) {
  const rng = mulberry32((seed ^ Math.imul(n, 7919)) >>> 0);
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const early = ['militia', 'scout', 'swarm', 'wolf'];
  const midPool = ['shield', 'flyer', 'bat', 'priest', 'splitter', 'cavalry', 'pilgrim'];
  const late = ['golem', 'shaman', 'cavalry', 'splitter', 'breaker', 'pilgrim'];
  const scale = 0.9 + n * 0.14;
  const groups = [];
  groups.push([pick(early), Math.max(4, Math.round(6 * scale))]);
  if (n >= 2) groups.push([pick(n >= 6 ? midPool : early), Math.max(3, Math.round(4 * scale))]);
  if (n >= 5) groups.push([pick(n >= 10 ? late : midPool), Math.max(2, Math.round(3 * scale))]);
  if (n >= 8) groups.push([pick(n >= 12 ? late : midPool), Math.max(2, Math.round(2.5 * scale))]);
  if (n >= 10 && n % 5 === 0 && n < DAILY_WAVES) groups.push(['boss', 1]);
  if (n === DAILY_WAVES) groups.push(['warlord', 1], ['golem', 2]);
  return groups;
}

// ================= 活动上下文（当前地图的活绑定导出，保持旧 API 兼容） =================

export let PATH_POINTS = buildRoadPoints(MAPS.pass.anchors, MAPS.pass.swing);
export let SLOTS = MAPS.pass.slots;
export let WAVES = MAPS.pass.waves;
export let TOTAL_WAVES = MAPS.pass.waves.length;
export let START_GOLD = MAPS.pass.startGold;
export let START_LIVES = MAPS.pass.startLives;
export let ACTIVE_MAP = MAPS.pass;       // 当前关卡（复合对象，含 mapId 指向基础地图）
export let ACTIVE_BASE = MAP_DEFS.pass;  // 当前关卡所使用的基础地图

// 切换活动关卡：更新本模块的活绑定与 BALANCE（渲染器 / 引擎各自通过 syncMap / setMap 同步）
export function useMap(id) {
  const m = MAPS[id] || MAPS.pass;
  const base = MAP_DEFS[m.mapId] || MAP_DEFS.pass;
  ACTIVE_MAP = m;
  ACTIVE_BASE = base;
  PATH_POINTS = buildRoadPoints(m.anchors, m.swing);
  SLOTS = m.slots;
  WAVES = m.waves;
  TOTAL_WAVES = m.waves.length;
  START_GOLD = m.startGold;
  START_LIVES = m.startLives;
  BALANCE.hpScalePerWave = m.balance.hpScalePerWave;
  BALANCE.lateFrom = m.balance.lateFrom;
  BALANCE.lateExtra = m.balance.lateExtra;
  return m;
}

export function hpScaleFor(n) {
  return mapHpScale(n, ACTIVE_MAP);
}
