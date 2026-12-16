// 渲染层冒烟测试：Node 中用 mock canvas/ctx 驱动真实 Renderer，验证烘焙与完整渲染不抛异常
function mockGrad() { return { addColorStop() {} }; }
function mockCtx(canvas) {
  const base = {
    canvas,
    _sd: 0, // P0 回归：save/restore 配平计数（ctx.save 未闭合会泄漏画布状态栈 → 真实浏览器中画面逐帧漂移/丢失只剩贴图）
    save() { this._sd++; },
    restore() { this._sd--; if (this._sd < 0) throw new Error('ctx.restore() underflow (restore 多于 save)'); },
    reset() { this._sd = 0; },
    createLinearGradient: mockGrad, createRadialGradient: mockGrad,
    // T23：纹理 pattern（_mkTile 32×32 程序化瓦片）：返回桩对象以覆盖 TEX 叠加路径
    createPattern: () => ({ pattern: true }),
    measureText: () => ({ width: 10 }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    // 模拟真实浏览器的参数校验（负半径会在浏览器抛 DOMException）
    arc(x, y, r, a, b) { if (!(r >= 0)) throw new Error('IndexSizeError: arc radius ' + r); },
    ellipse(x, y, rx, ry) { if (!(rx >= 0) || !(ry >= 0)) throw new Error('IndexSizeError: ellipse radius ' + rx + ',' + ry); },
    arcTo(x1, y1, x2, y2, r) { if (!(r >= 0)) throw new Error('IndexSizeError: arcTo radius ' + r + ' @ctx=' + JSON.stringify({ x1, y1, x2, y2 })); },
  };
  return new Proxy(base, {
    get(t, p) {
      if (p in t) return t[p];
      return () => {};
    },
    set(t, p, v) { t[p] = v; return true; },
  });
}
globalThis.document = {
  createElement() {
    const c = { width: 0, height: 0, style: {} };
    c.getContext = () => mockCtx(c);
    return c;
  },
};

const { Renderer } = await import('../js/renderer.js');
const { Game, getTowerStats } = await import('../js/engine.js');
const { SLOTS, TOWERS, WAVES, ENEMIES } = await import('../js/config.js');

const canvas = document.createElement('canvas');
canvas.width = 2048; canvas.height = 768;
let err = 0;
const origErr = console.error;
console.error = (...a) => { err++; origErr(...a); };
const origWarn = console.warn;
console.warn = (...a) => { origWarn(...a); };
const renderer = new Renderer(canvas);
console.log('[smoke] 静态层烘焙完成');

// 场景 1：全部 12 槽位不同塔 + 满级分支 + 全部敌人 + 特效
const g = new Game();
g.begin();
g.gold = 99999;
const plan = [
  ['A', 'arrow', 4, 'marksman'], ['B', 'arrow', 4, 'repeater'], ['C', 'arrow', 3, null],
  ['D', 'barracks', 4, 'paladin'], ['E', 'barracks', 4, 'berserker'], ['F', 'barracks', 2, null],
  ['G', 'mage', 4, 'pyro'], ['H', 'mage', 4, 'arcane'], ['I', 'mage', 3, null],
  ['J', 'artillery', 4, 'heavy'], ['K', 'artillery', 4, 'oil'], ['L', 'artillery', 3, null],
];
for (const [slot, type, lvl, br] of plan) {
  let r = g.build(slot, type);
  if (!r.ok) throw new Error('build failed ' + slot + ' ' + r.error);
  while (g.towerAt(slot).level < Math.min(lvl, 3)) {
    r = g.upgrade(slot);
    if (!r.ok) throw new Error('upgrade failed ' + slot + ' ' + r.error);
  }
  if (lvl === 4) {
    r = g.upgrade(slot, br);
    if (!r.ok) throw new Error('branch failed ' + slot + ' ' + r.error);
  }
}

const enemyTypes = Object.keys(ENEMIES);
for (let i = 0; i < enemyTypes.length; i++) {
  const e = g.spawnEnemy(enemyTypes[i], { dist: 6 + i * 7.5, hpScale: 1.2 });
  if (e) { e.hp = e.maxHp * (i % 2 ? 0.45 : 0.9); }
}
// 触发各种状态：灼烧/眩晕/受击/减速/加速
for (const e of g.enemies) {
  e.burn = e.burn || []; e.burn.push({ dps: 4, remaining: 2 });
  if (e.type === 'scout') e.flash = 0.08;
  if (e.type === 'shield') e.stunUntil = 3.0;
  if (e.type === 'boss') e.summonIdx = 2;
  if (e.type === 'warlord') e.summonIdx = 1;
  if (e.type === 'titan') e.summonIdx = 2;
  if (e.type === 'wolf') { e.slowUntil = 999; e.slowFactor = 0.4; }
  if (e.type === 'shaman') { e.hasteUntil = 999; e.hasteSpeed = 0.3; e.hasteDmg = 0.3; }
}

const views = [
  { hoverSlot: 'A', selectedSlot: null, selectedType: null, preview: { x: 3.5, y: 1.5, range: 3.5 } },
  { hoverSlot: null, selectedSlot: 'G', selectedType: null, preview: { x: 9.5, y: 5.5, range: 3.6 } },
  null,
];
let t = 0;
for (let frame = 0; frame < 240; frame++) {
  t += 1 / 30;
  // 交替慢速/暂停态：直接以 time 驱动渲染
  try {
    renderer.render(g, views[frame % 3], t);
    if (renderer.ctx._sd !== 0) throw new Error('ctx.save/restore 不配平（depth=' + renderer.ctx._sd + '）— 画布状态栈泄漏');
  } catch (e) {
    console.error('[smoke] render frame', frame, 'threw:', e && e.stack || e);
    process.exitCode = 1;
    break;
  }
  if (frame === 60) { g.paused = false; }
}
// 大量特效/粒子路径
for (const type of ['tracer', 'beam', 'explosion', 'ring', 'puff', 'text']) {
  // 不直接构造；已由引擎 fire 覆盖。
}
console.log('[smoke] 240 帧完整渲染完成, effects=' + g.effects.length + ' zones=' + g.zones.length + ' fx=' + renderer._fx.length);

// 触发击杀碎屑 & 受击火花：连续模拟
for (let frame = 0; frame < 60; frame++) {
  t += 1 / 30;
  g.update(1 / 30);
  try { renderer.render(g, null, t); } catch (e2) { console.error('[smoke] tick render threw:', e2 && e2.stack || e2); process.exitCode = 1; break; }
}
console.log('[smoke] 实时 update+render 60 帧完成, fx=' + renderer._fx.length + ', 错误计数=' + err);

// 延展场景烘焙冒烟：2:1 桌面与竖屏两种画布尺寸（覆盖 _bakeOuterBackdrop / _bakeOuterForeground / _bakeAtmosphere）
for (const [cw, ch] of [[2048, 1024], [2048, 2731]]) {
  try {
    renderer.w = cw;
    renderer.h = ch;
    renderer.padX = 0;
    renderer.padY = (ch - 768) / 2;
    renderer._bakeScene();
    renderer.render(g, views[1], t + 0.2);
    console.log('[smoke] 延展场景 ' + cw + 'x' + ch + ' 烘焙+渲染 OK');
  } catch (e) {
    console.error('[smoke] 延展场景烘焙失败', cw, ch, e && e.stack || e);
    process.exitCode = 1;
  }
}

// 全部塔型 × 等级 × 分支直接绘制（含新增冰霜/电塔/军旗 3 类）
const { TOWER_ORDER, MAPS, MAP_ORDER, useMap } = await import('../js/config.js');
const { syncMap } = await import('../js/engine.js');
let fi = 0;
for (const type of TOWER_ORDER) {
  const def = TOWERS[type];
  const branches = Object.keys(def.branches || {});
  const variants = [[1, null], [2, null], [3, null], [4, branches[0]], [4, branches[1]]];
  for (const [lvl, br] of variants) {
    const ft = { id: 900 + fi++, slotId: 'A', x: 4 + (fi % 10) * 1.4, y: 6, type, level: lvl, branch: br, cd: 0.2, invested: 100 };
    try {
      renderer.drawTower(renderer.ctx, ft, 1.234 + fi * 0.13, null);
    } catch (e) {
      console.error('[smoke] drawTower 失败', type, lvl, br, e && e.stack || e);
      process.exitCode = 1;
    }
  }
}
console.log('[smoke] 全塔型 × 分支绘制完成 (' + fi + ' 种形态)');

// 三张地图 × 实际对局：setMap 烘焙 + 新塔/技能/英雄/新敌人渲染
for (const mid of MAP_ORDER) {
  try {
    const map = useMap(mid);
    syncMap();
    renderer.setMap(map);
    const g2 = new Game();
    g2.setMode('normal', {});
    g2.begin();
    g2.gold = 99999;
    const plan = [['A', 'arrow'], ['B', 'frost'], ['C', 'tesla'], ['D', 'support'], ['E', 'barracks'], ['F', 'mage'], ['G', 'artillery']];
    for (const [slot, type] of plan) {
      if (g2.build(slot, type).ok && type !== 'support') g2.upgrade(slot);
    }
    g2.castSkill('meteor', 8, 5);
    g2.castSkill('frostnova', 12, 6);
    g2.castSkill('reinforce', 10, 6);
    g2.heroMoveTo(14, 6);
    g2.startNextWave(false);
    for (let f = 0; f < 200; f++) {
      g2.update(1 / 30);
      renderer.render(g2, { heroSelected: true, skillPreview: { x: 10, y: 5, range: 1.7, color: '#ff8c42' } }, 2 + f / 30);
      if (renderer.ctx._sd !== 0) throw new Error('ctx.save/restore 不配平（depth=' + renderer.ctx._sd + '）@frame ' + f);
    }
    console.log('[smoke] 地图 ' + mid + '：setMap 烘焙 + 对局 200 帧 OK（塔' + g2.towers.length + ' 敌' + g2.enemies.length + ' 英雄' + (g2.hero.alive ? '存活' : '阵亡') + '）');
  } catch (e) {
    console.error('[smoke] 地图对局冒烟失败', mid, e && e.stack || e);
    process.exitCode = 1;
  }
}
// —— P0 回归：强制 lowFx 档全 16 图 × 全塔型/全分支 × 全敌型（含重骑 _eCavalry 等高复杂度绘制）——
// 覆盖：a) lowFx 平涂分支无异常；b) ctx.save/restore 严格配平（防画布状态栈泄漏 → 画面漂移/只剩贴图）
for (const mid of MAP_ORDER) {
  try {
    const map = useMap(mid);
    syncMap();
    renderer.setMap(map);
    renderer.lowFx = true;
    const gl = new Game();
    gl.setMode('normal', {});
    gl.begin();
    gl.gold = 99999999;
    gl.lives = 99999;
    const planL = [['A', 'arrow', 'marksman'], ['B', 'arrow', 'repeater'], ['C', 'barracks', 'paladin'], ['D', 'barracks', 'berserker'],
      ['E', 'mage', 'pyro'], ['F', 'mage', 'arcane'], ['G', 'artillery', 'heavy'], ['H', 'artillery', 'oil'],
      ['I', 'frost', null], ['J', 'tesla', null], ['K', 'support', null], ['L', 'barracks', null]];
    for (const [slot, type, br] of planL) {
      if (!gl.build(slot, type).ok) continue;
      while (gl.towerAt(slot).level < 3) { if (!gl.upgrade(slot).ok) break; }
      if (br) gl.upgrade(slot, br);
    }
    gl.startNextWave(false);
    const typesL = Object.keys(ENEMIES);
    for (let i = 0; i < typesL.length; i++) {
      const e = gl.spawnEnemy(typesL[i], { dist: 3 + i * 0.7, hpScale: 1 });
      if (e) e.hp = e.maxHp * 0.5;
    }
    gl.castSkill('meteor', 8, 5);
    gl.castSkill('frostnova', 12, 6);
    gl.castSkill('reinforce', 10, 6);
    gl.heroMoveTo(14, 6);
    let t0 = 30;
    for (let f = 0; f < 150; f++) {
      t0 += 1 / 30;
      gl.update(1 / 30);
      renderer.render(gl, { heroSelected: true, skillPreview: { x: 10, y: 5, range: 1.7, color: '#ff8c42' } }, t0);
      if (renderer.ctx._sd !== 0) throw new Error('lowFx 下 ctx.save/restore 不配平（depth=' + renderer.ctx._sd + '）@frame ' + f);
    }
    renderer.lowFx = false;
    console.log('[smoke] lowFx 强制模式 地图 ' + mid + '：全塔型/分支 + 全敌型 150 帧 OK（敌' + gl.enemies.length + ' 塔' + gl.towers.length + '，save/restore 配平）');
  } catch (e) {
    renderer.lowFx = false;
    console.error('[smoke] lowFx 强制模式冒烟失败', mid, e && e.stack || e);
    process.exitCode = 1;
  }
}
useMap('pass');
syncMap();
renderer.setMap(MAPS.pass);

// —— T18b 桩自验：骑士前摇（windup）+ 剑气弹道（heroWaves）渲染不炸 ——
// 工程侧（engine.js）落地前用桩数据驱动 renderer 全部分支；不修改引擎
try {
  const g3 = new Game();
  g3.begin();
  g3.hero.windupT = 0.1; g3.hero.windupMax = 0.25;
  g3.heroWaves = [
    { x: 10, y: 5, face: 1, kind: 'heroWave', angle: 0.2 },                                        // 逐帧位移型
    { x: 12.5, y: 4.5, face: 1, kind: 'heroWave', x0: 10, y0: 5, x1: 15, y1: 4.2, t: 0.12, ttl: 0.4 }, // 弹道插值型
    { x: 14, y: 6, face: -1, kind: 'heroWave', expired: true },                                    // 落空渐隐型
    { kind: 'heroWave', x: 9, y: 6.2, lastX: 8.9, lastY: 6.2, speed: 9, ttl: 1.0, face: 1, vx: 9, vy: 0, expired: false, done: false }, // T18a 引擎真实形状（vx/vy 朝向 + ttl 倒计时）
  ];
  for (let f = 0; f < 30; f++) {
    g3.hero.windupT = Math.min(g3.hero.windupMax, 0.01 + f * 0.01); // 前摇推进
    g3.heroWaves[0].x += 0.12;
    const w1 = g3.heroWaves[1]; if (w1 && w1.t != null) w1.t += 1 / 30;
    const w4 = g3.heroWaves[3]; if (w4) { w4.x += w4.vx / 30; w4.ttl -= 1 / 30; } // 引擎形状逐帧推进
    if (f === 20 && g3.heroWaves.length > 1) g3.heroWaves.splice(1, 1); // 移除一枚 → 消失爆闪分支
    renderer.render(g3, { heroSelected: true }, 6 + f / 30);
  }
  g3.hero.windupT = 0; g3.heroWaves = [];
  renderer.render(g3, null, 7.5); // 全部消失 → 爆闪/渐隐结算路径
  g3.hero.hurtT = 7.4;            // 受伤泛红分支（放大包裹内）
  renderer.render(g3, null, 7.52);
  console.log('[smoke] T18b 桩自验：前摇 + heroWaves 渲染 OK, fx=' + renderer._fx.length);
  // lowFx 分支：直线光点弹道 + 前摇省略光点汇聚
  const savedLow = renderer.lowFx;
  renderer.lowFx = true;
  g3.hero.windupT = 0.15; g3.hero.windupMax = 0.25;
  g3.heroWaves = [{ x: 11, y: 5, face: 1, kind: 'heroWave' }];
  for (let f = 0; f < 10; f++) { g3.heroWaves[0].x += 0.15; renderer.render(g3, null, 8 + f / 30); }
  renderer.lowFx = savedLow;
  g3.hero.windupT = 0; g3.heroWaves = [];
  renderer.render(g3, null, 9);
  console.log('[smoke] T18b lowFx 分支：直线光点 + 简化前摇 OK');
} catch (e) {
  console.error('[smoke] T18b 桩自验失败', e && e.stack || e);
  process.exitCode = 1;
}
