// 开发验收用美术画廊（T23 验收版）：直接驱动真实 Renderer，2× 缩放下查看全部塔形态 / 20 敌型 / 骑士三状态
import { ENEMIES, CELL, HERO } from '../js/config.js';
import { Renderer } from '../js/renderer.js?v=37';

const root = document.getElementById('root');
window.addEventListener('error', (ev) => {
  document.title = 'ERR: ' + (ev.message || ev.error);
  const pre = document.createElement('pre');
  pre.style.color = '#ffb3a8';
  pre.textContent = 'ERR: ' + (ev.message || ev.error) + '\n' + (ev.error && ev.error.stack || '');
  document.body.appendChild(pre);
});
const baseCanvas = document.createElement('canvas');
baseCanvas.width = 2048; baseCanvas.height = 768;
const renderer = new Renderer(baseCanvas);

function panel(title) {
  const h = document.createElement('h2');
  h.textContent = title;
  root.appendChild(h);
  const cv = document.createElement('canvas');
  cv.width = 1536; cv.height = 560;
  root.appendChild(cv);
  return cv;
}
function grass(ctx) {
  const g = ctx.createLinearGradient(0, 0, 2048, 768);
  g.addColorStop(0, '#a6cc80'); g.addColorStop(0.55, '#8fbf70'); g.addColorStop(1, '#7fb268');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 2048, 768);
}
function label(ctx, text, px, py) {
  ctx.fillStyle = '#2f4a2a';
  ctx.font = 'bold 12px "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, px, py);
}

// ---------------- 塔形态（35 形态，两面板） ----------------
const TOWER_GROUPS = [
  ['塔形态 A · 箭塔系 / 兵营系', [
    ['arrow', 1, null, '箭塔 L1'], ['arrow', 2, null, '箭塔 L2'], ['arrow', 3, null, '箭塔 L3'], ['arrow', 4, 'marksman', '神射手塔'], ['arrow', 4, 'repeater', '连弩塔'],
    ['barracks', 1, null, '兵营 L1'], ['barracks', 2, null, '兵营 L2'], ['barracks', 3, null, '兵营 L3'], ['barracks', 4, 'paladin', '圣骑士团'], ['barracks', 4, 'berserker', '狂战士营'],
  ]],
  ['塔形态 B · 法师塔系 / 炮塔系', [
    ['mage', 1, null, '法师塔 L1'], ['mage', 2, null, '法师塔 L2'], ['mage', 3, null, '法师塔 L3'], ['mage', 4, 'pyro', '炎法师塔'], ['mage', 4, 'arcane', '奥术塔'],
    ['artillery', 1, null, '炮塔 L1'], ['artillery', 2, null, '炮塔 L2'], ['artillery', 3, null, '炮塔 L3'], ['artillery', 4, 'heavy', '重炮塔'], ['artillery', 4, 'oil', '火油炮'],
  ]],
  ['塔形态 C · 冰霜 / 特斯拉 / 圣光系', [
    ['frost', 1, null, '冰霜塔 L1'], ['frost', 2, null, '冰霜塔 L2'], ['frost', 3, null, '冰霜塔 L3'], ['frost', 4, 'glacier', '冰川塔'], ['frost', 4, 'blizzard', '暴雪塔'],
    ['tesla', 1, null, '特斯拉 L1'], ['tesla', 2, null, '特斯拉 L2'], ['tesla', 3, null, '特斯拉 L3'], ['tesla', 4, 'storm', '雷暴塔'], ['tesla', 4, 'overload', '超载塔'],
    ['support', 1, null, '军旗塔 L1'], ['support', 2, null, '军旗塔 L2'], ['support', 3, null, '军旗塔 L3'], ['support', 4, 'drum', '战鼓塔'], ['support', 4, 'radiance', '圣光塔'],
  ]],
  ['塔形态 D · 炼金塔系 / 巨弩塔系（T36 新增）', [
    ['venom', 1, null, '炼金塔 L1'], ['venom', 2, null, '炼金塔 L2'], ['venom', 3, null, '炼金塔 L3'], ['venom', 4, 'plague', '瘟疫塔'], ['venom', 4, 'corrode', '蚀甲塔'],
    ['ballista', 1, null, '巨弩塔 L1'], ['ballista', 2, null, '巨弩塔 L2'], ['ballista', 3, null, '巨弩塔 L3'], ['ballista', 4, 'tyrant', '弑君巨弩'], ['ballista', 4, 'shatter', '裂城弩'],
  ]],
];
for (const [title, list] of TOWER_GROUPS) {
  const cv = panel(title);
  const ctx = cv.getContext('2d');
  const Z = 1.5;
  ctx.setTransform(Z, 0, 0, Z, 0, 0);
  grass(ctx);
  list.forEach((it, i) => {
    const col = i % 5, row = Math.floor(i / 5);
    const px = 95 + col * 198, py = 110 + row * 210;
    const t = { id: 100 + i, slotId: 'X' + i, x: px / CELL, y: py / CELL, type: it[0], level: it[1], branch: it[2] };
    renderer.aim.set(t.id, { cur: 0.55, tgt: 0.55 });
    try { renderer.drawTower(ctx, t, 2.1, null); } catch (err) { document.title = 'ERR drawTower ' + it[0] + ': ' + err.message; }
    label(ctx, it[3], px, py + 62);
  });
}

// ---------------- 敌人 20 型（四面板×5） ----------------
const ENEMY_GROUPS = [
  ['敌人形态 · 民兵 斥候 群鼠 盾卫 翼骑', ['militia', 'scout', 'swarm', 'shield', 'flyer']],
  ['敌人形态 · 祭司 裂体 群鼠幼体 巨像 荒原狼', ['priest', 'splitter', 'splitterSmall', 'boss', 'wolf']],
  ['敌人形态 · 蝠群 铁甲重骑 萨满 石魔像 战争领主', ['bat', 'cavalry', 'shaman', 'golem', 'warlord']],
  ['敌人形态 · 熔岩泰坦 白骨行者 破阵者 缚魂巨像 缚魂残像', ['titan', 'pilgrim', 'breaker', 'idol', 'idolEcho']],
  ['敌人形态 · 毒蟾 孢囊 孢芽 岩蟹 焰翼（T36 新增）', ['toad', 'sporepod', 'sporeling', 'rockcrab', 'emberwing']],
  ['敌人形态 · 死灵术士 月沼蟾王 骨龙 发条巨像（T36 新 Boss）', ['necromancer', 'toadKing', 'bonelord', 'clockwork', 'necromancer']],
];
function enemyState(type, i, attack) {
  const def = ENEMIES[type];
  return {
    id: (attack ? 700 : 500) + i, type, def,
    x: (82 + (i % 5) * 156) / CELL, y: (attack ? 150 : 130) / CELL,
    hp: def.hp * (attack ? 0.62 : 0.85), maxHp: def.hp,
    dist: 10 + i * 0.6, burn: type === 'shield' ? [{ dps: 1, remaining: 2 }] : [],
    stunUntil: 0, flash: 0, summonIdx: type === 'boss' ? 1 : 0,
    healTimer: 5, meleeTimer: 1, engagedBy: null, dead: false, leaked: false,
  };
}
for (const [title, list] of ENEMY_GROUPS) {
  const cv = panel(title);
  const ctx = cv.getContext('2d');
  const Z = 2.2;
  ctx.setTransform(Z, 0, 0, Z, 0, 0);
  grass(ctx);
  list.forEach((type, i) => {
    const def = ENEMIES[type];
    const e = enemyState(type, i, false);
    e.x = (78 + i * 124) / CELL; e.y = 120 / CELL;
    try { renderer.drawEnemy(ctx, e, 3.2); } catch (err) { document.title = 'ERR drawEnemy ' + type + ': ' + err.message; }
    label(ctx, (def && def.name || type), 78 + i * 124, 120 + 56);
  });
}
// 攻击/特殊姿态面板（含 Boss 咆哮、盾卫灼烧相）
{
  const cv = panel('敌人形态 · 攻击 / 受击 / 特殊姿态');
  const ctx = cv.getContext('2d');
  const Z = 2.2;
  ctx.setTransform(Z, 0, 0, Z, 0, 0);
  grass(ctx);
  ['militia', 'shield', 'boss', 'breaker', 'idol'].forEach((type, i) => {
    const def = ENEMIES[type];
    const e = enemyState(type, i, true);
    e.x = (95 + i * 152) / CELL; e.y = 130 / CELL;
    e.engagedBy = { alive: true, x: e.x + 0.55, y: e.y + 0.04 };
    e.meleeTimer = 0.94;
    e.flash = i === 1 ? 0.35 : 0;
    if (type === 'boss') e.summonIdx = 1;
    try { renderer.drawEnemy(ctx, e, 3.2); } catch (err) { document.title = 'ERR drawEnemy(attack) ' + type + ': ' + err.message; }
    label(ctx, (def && def.name || type) + ' · 攻击态', 95 + i * 152, 130 + 56);
  });
}

// ---------------- 骑士三状态 ----------------
{
  const cv = panel('骑士特写 · 待机 / 挥剑前摇 / 奔跑');
  const ctx = cv.getContext('2d');
  const Z = 2.6;
  ctx.setTransform(Z, 0, 0, Z, 0, 0);
  grass(ctx);
  const states = [
    { title: '待机', h: { x: 90 / CELL, y: 150 / CELL, face: 1, moveTarget: null, atkTimer: 0, cd: 0.8, windupT: 0, windupMax: 0.25, hurtT: -9 } },
    { title: '挥剑前摇', h: { x: 260 / CELL, y: 150 / CELL, face: 1, moveTarget: null, atkTimer: 0, cd: 0.8, windupT: 0.125, windupMax: 0.25, hurtT: -9 } },
    { title: '奔跑', h: { x: 430 / CELL, y: 150 / CELL, face: 1, moveTarget: { x: 430 / CELL + 1, y: 150 / CELL }, atkTimer: 0.5, cd: 0.8, windupT: 0, windupMax: 0.25, hurtT: -9 } },
  ];
  for (const st of states) {
    const h = Object.assign({ hp: HERO.hp, maxHp: HERO.hp, alive: true }, st.h);
    try { renderer.drawHero(ctx, h, 2.7, null); } catch (err) { document.title = 'ERR drawHero: ' + err.message; }
    label(ctx, st.title, st.h.x * CELL, st.h.y * CELL + 42);
  }
}

// 单面板聚焦：?focus=N 只显示第 N 个面板（0..2 塔，3..6 敌人四组，7 敌人攻击态，8 骑士）
{
  const FOCUS = new URLSearchParams(location.search).get('focus');
  if (FOCUS !== null && FOCUS !== '') {
    const idx = Number(FOCUS);
    [...root.querySelectorAll('h2, canvas')].forEach((el, i) => {
      if (Math.floor(i / 2) !== idx) el.style.display = 'none';
    });
  }
}
