// 引擎机制验证（T11 迎击追击 / T14 技能金币化 / T13a regen·split·summon / T15 提前出波 / T16 骑士迎击追击 / T22 成长线·盾墙·行为成就）
import { Game, syncMap, PATH } from '../js/engine.js';
import { useMap, SKILLS, EARLY_KILL_BONUS_PCT, EARLY_BONUS, waveReward, HERO, HERO_XP, HERO_GROWTH, HERO_SKILL, MAP_ORDER, TOWERS, GUARD_STATS } from '../js/config.js';
import { posAtDist } from '../js/path.js';
import { store } from '../js/store.js';

let fails = 0;
const ok = (c, m) => { if (c) console.log('  ✓ ' + m); else { fails++; console.log('  ✗ ' + m); } };

useMap('pass'); syncMap();
const g = new Game();
g.begin();
g.gold = 1000;
g.phase = 'wave';
g.wave = 1;

// ---- T14：金币化 + 限次 ----
const uses0 = g.skillUses.meteor;
ok(uses0 === SKILLS.meteor.usesPerRound, `skillUses 初始化 meteor=${uses0}`);
const r1 = g.castSkill('meteor', 10, 5);
ok(r1.ok && g.gold === 1000 - SKILLS.meteor.goldCost, `施放成功扣费 gold=${g.gold}`);
g.skillCd.meteor = 0; g.skillUses.meteor = 0;
const r2 = g.castSkill('meteor', 10, 5);
ok(!r2.ok && r2.error === '本次机会已用完', `次数耗尽拒绝: ${r2.error}`);
g.skillUses.meteor = 1; g.gold = 50;
const r3 = g.castSkill('meteor', 10, 5);
ok(!r3.ok && /金币不足/.test(r3.error), `金币不足拒绝: ${r3.error}`);
g.gold = 500; g.skillUses.frostnova = 1; g.skillCd.frostnova = 0;
const r4 = g.castSkill('frostnova', 10, 5);
ok(r4.ok && g.skillUses.frostnova === 0 && g.gold === 500 - 110, `frostnova 扣费+扣次数 OK`);

// ---- T13a：regen ----
g.enemies.length = 0;
const pil = g.spawnEnemy('pilgrim', { dist: 10, hpScale: 1 });
pil.hp = pil.maxHp * 0.5;
g.time = 100; pil.lastHit = 100 - 2.0; // 脱战 2s > delay 1.6s
const hpBefore = pil.hp;
g.update(1 / 30);
ok(pil.hp > hpBefore, `pilgrim 脱战回血 ${hpBefore.toFixed(1)} -> ${pil.hp.toFixed(1)}`);
pil.lastHit = g.time - 0.5; // 0.5s < delay
const hpB2 = pil.hp;
g.update(1 / 30);
ok(Math.abs(pil.hp - hpB2) < 1e-9, '未脱战（<1.6s）不回血');
// 灼烧刷新 lastHit
pil.lastHit = g.time - 2; pil.burn.push({ dps: 10, remaining: 2 });
const lh = pil.lastHit;
g.update(1 / 30);
ok(pil.lastHit > lh, '灼烧 tick 经 applyDamage 刷新 lastHit');

// ---- T13a：idol summon + split ----
g.enemies.length = 0; g.soldiers.length = 0; g.guards.length = 0;
const idol = g.spawnEnemy('idol', { dist: 5, hpScale: 1 });
idol.hp = idol.maxHp * 0.6; // 越过 66% 阈值
g.time += 0.1;
g.update(1 / 30);
const breakers = g.enemies.filter((e) => e.type === 'breaker').length;
ok(breakers === 2, `idol 66% 召唤 2 breaker（实际 ${breakers}）`);
idol.hp = 0; g.killEnemy(idol);
const echoes = g.enemies.filter((e) => e.type === 'idolEcho').length;
ok(echoes === 2, `idol 死亡分裂 2 idolEcho（实际 ${echoes}）`);

// ---- T11：士兵迎击 / 追击 / leash ----
g.enemies.length = 0; g.soldiers.length = 0; g.guards.length = 0;
g.towers.length = 0;
g.towers.push({ id: 999, slotId: 'A', x: 4.0, y: 0.8, type: 'barracks', level: 3, branch: null, cd: 0, invested: 300, rally: { x: 4.0, y: 2.0 }, soldiers: [] });
const tw = g.towers[0];
g.spawnSoldiers(tw);
ok(g.soldiers.length === TOWERS.barracks.levels[2].soldierCount && g.soldiers.length === 5, `兵营 L3 士兵数 = 5（T28 每级 +1：3/4/5/6；实际 ${g.soldiers.length}）`);
const foe = g.spawnEnemy('militia', { dist: 3.2, hpScale: 1 }); // 距 rally 约 3 格内
g.phase = 'wave'; g.wave = 1; g.time += 1;
for (let i = 0; i < 60; i++) g.update(1 / 30); // 2s
ok(foe.engagedBy != null || foe.dead, '士兵越过 BLOCK_RADIUS 迎击并锁定/击杀敌人');
const s0 = g.soldiers[0];
const farFromHome = Math.hypot(s0.x - s0.homeX, s0.y - s0.homeY);
ok(farFromHome <= 2.61, `士兵位移受 leash 约束 (${farFromHome.toFixed(2)} ≤ 2.6)`);
// 追击恢复：敌人脱离后士兵返回驻点
g.enemies.length = 0;
for (let i = 0; i < 120; i++) g.update(1 / 30);
const backHome = Math.hypot(s0.x - s0.homeX, s0.y - s0.homeY);
ok(backHome < 0.1, `无目标时士兵返回驻点 (${backHome.toFixed(3)})`);
// 飞行不可拦截
const bat = g.spawnEnemy('bat', { dist: 3.0, hpScale: 1 });
for (let i = 0; i < 60; i++) g.update(1 / 30);
ok(bat.engagedBy == null, '飞行敌人不被士兵拦截');

// ---- T16：守关骑士迎击 / 追击 / 驻点 / 手动优先 ----
{
  g.enemies.length = 0; g.soldiers.length = 0; g.guards.length = 0; g.towers.length = 0;
  const h = g.hero;
  h.alive = true; h.hp = h.maxHp; h.respawn = 0;
  h.homeX = 4.0; h.homeY = 2.0; h.x = h.homeX; h.y = h.homeY;
  h.moveTarget = null; h.target = null; h.retargetT = 0;
  g.phase = 'wave'; g.wave = 1; g.time += 1;
  // 占位波次条目：防止清场断言触发 onWaveCleared 切回 prepare（敌人冻结会破坏追击断言）
  g.spawnQueue = [{ t: 1e9, type: 'militia', hpScale: 1 }];
  g.spawnPtr = 0;
  // a) 驻点附近地面敌人 → 骑士主动位移接近并进入攻击
  const foe = g.spawnEnemy('militia', { dist: 3.2, hpScale: 8 });
  for (let i = 0; i < 90; i++) g.update(1 / 30); // 3s
  ok(foe.dead || foe.hp < foe.maxHp, '骑士迎击：目标受击/被击杀');
  ok(foe.dead || Math.hypot(h.x - h.homeX, h.y - h.homeY) > 0.4, '骑士离开驻点位移迎敌');
  // b) 敌人持续走远 → 追击受 leash 约束；脱离迎击范围后返回驻点
  g.enemies.length = 0;
  const runner = g.spawnEnemy('militia', { dist: 3.0, hpScale: 60 }); // 高血量确保存活走远
  let maxLeash = 0, chased = false;
  for (let i = 0; i < 360; i++) { // 12s
    g.update(1 / 30);
    maxLeash = Math.max(maxLeash, Math.hypot(h.x - h.homeX, h.y - h.homeY));
    if (Math.hypot(h.x - runner.x, h.y - runner.y) < h.range + runner.def.radius + 0.2) chased = true;
  }
  ok(chased, '骑士追击行进中的敌人（进入攻击范围）');
  ok(maxLeash <= HERO.leashRadius + 0.1, `追击位移受 leash 约束 (${maxLeash.toFixed(2)} ≤ ${HERO.leashRadius})`);
  g.enemies.length = 0;
  for (let i = 0; i < 120; i++) g.update(1 / 30); // 4s 返程
  const backHome = Math.hypot(h.x - h.homeX, h.y - h.homeY);
  ok(backHome <= 0.55, `无目标时骑士返回驻点 (${backHome.toFixed(3)} ≤ 0.5)`);
  // b-2) leash 到顶：临时扩大迎击半径，追击直至 leash 上限触发放弃返回
  HERO.engageRadius = 8;
  const runner2 = g.spawnEnemy('militia', { dist: 3.0, hpScale: 60 });
  let maxLeash2 = 0;
  for (let i = 0; i < 420; i++) { // 14s
    g.update(1 / 30);
    maxLeash2 = Math.max(maxLeash2, Math.hypot(h.x - h.homeX, h.y - h.homeY));
  }
  HERO.engageRadius = 3.2;
  ok(maxLeash2 > 3.6 && maxLeash2 <= HERO.leashRadius + 0.1, `leash 到顶约束生效 (${maxLeash2.toFixed(2)} ∈ (3.6, ${HERO.leashRadius + 0.1}])`);
  g.enemies.length = 0;
  for (let i = 0; i < 180; i++) g.update(1 / 30);
  ok(Math.hypot(h.x - h.homeX, h.y - h.homeY) <= 0.55, 'leash 到顶放弃目标后返回驻点');
  // c) 玩家手动 moveTarget 优先于自动行为，且不被自动改写
  const manual = { x: 10, y: 6 };
  const e2 = g.spawnEnemy('militia', { dist: 3.0, hpScale: 5 });
  h.x = h.homeX; h.y = h.homeY; h.target = null; h.retargetT = 0;
  h.moveTarget = { x: manual.x, y: manual.y };
  const d0 = Math.hypot(h.x - manual.x, h.y - manual.y);
  let kept = true;
  for (let i = 0; i < 60; i++) {
    g.update(1 / 30);
    if (!h.moveTarget || h.moveTarget.x !== manual.x || h.moveTarget.y !== manual.y) kept = false;
  }
  const d1 = Math.hypot(h.x - manual.x, h.y - manual.y);
  ok(d1 < d0, `手动指令优先：骑士朝手动目标移动 (${d0.toFixed(2)} -> ${d1.toFixed(2)})`);
  ok(kept && h.moveTarget != null, '自动行为不改写玩家手动目标');
  // c-2) 手动目标到达后驻点更新为到达点，恢复自动行为
  const arrive = { x: 5.5, y: 3.0 };
  h.x = h.homeX; h.y = h.homeY;
  h.moveTarget = { x: arrive.x, y: arrive.y };
  let guard = 0;
  while (h.moveTarget && guard++ < 600) g.update(1 / 30);
  ok(Math.abs(h.homeX - arrive.x) < 0.1 && Math.abs(h.homeY - arrive.y) < 0.1, `到达后驻点更新 (${h.homeX},${h.homeY})`);
  // d) 飞行敌人不被迎击（骑士留守驻点）
  g.enemies.length = 0;
  h.homeX = 4.0; h.homeY = 2.0; h.x = h.homeX; h.y = h.homeY;
  h.target = null; h.retargetT = 0;
  const bat2 = g.spawnEnemy('bat', { dist: 3.0, hpScale: 5 });
  for (let i = 0; i < 60; i++) g.update(1 / 30);
  const stay = Math.hypot(h.x - h.homeX, h.y - h.homeY);
  ok(stay <= 0.15, `飞行敌人不触发迎击，骑士留守 (${stay.toFixed(3)})`);
  ok(bat2.dead || bat2.hp === bat2.maxHp, '骑士未攻击飞行敌人');
}

// ---- T15：波内提前出波 + 击杀赏金加成 ----
{
  const g3 = new Game();
  g3.begin();
  g3.gold = 0;
  const r0 = g3.startNextWave(false);
  ok(r0.ok && g3.phase === 'wave' && g3.wave === 1, `进入第 1 波 (phase=${g3.phase})`);
  ok(g3.spawnPtr < g3.spawnQueue.length, '第 1 波入场中');
  // a) 敌人未全部入场时提前调用被拒
  const rj = g3.startNextWave(true);
  ok(rj.ok === false && !!rj.error, `未全部入场提前出波被拒: ${rj.error}`);
  // 推进至本波全部入场（场上仍有存活敌人）
  let guard = 0;
  while (g3.spawnPtr < g3.spawnQueue.length && guard++ < 6000) g3.update(1 / 30);
  ok(g3.spawnPtr >= g3.spawnQueue.length && g3.enemies.length > 0, '本波全部入场且场上仍有敌人');
  // b-1) 加成窗口开启前：击杀赏金为原额
  g3.enemies.length = 0;
  const e1 = g3.spawnEnemy('militia', { dist: 2, hpScale: 1 });
  const goldA = g3.gold;
  g3.killEnemy(e1);
  ok(g3.gold === goldA + e1.def.bounty, `窗口前击杀赏金原额 +${e1.def.bounty}`);
  // b-2) 提前召唤第 2 波成功，窗口内击杀赏金 ×(1+15%)
  const goldPreCall = g3.gold;
  const rOk = g3.startNextWave(true);
  ok(rOk.ok && g3.phase === 'wave' && g3.wave === 2, `提前出波成功 wave=${g3.wave}`);
  ok(g3.earlyKillActive === true, '击杀赏金加成窗口开启');
  // T15 修复：提前召唤只记账不立即到账；第 1 波敌人已清空，下一帧结算该波奖励
  ok(g3.gold === goldPreCall && g3.deferredWaveReward === waveReward(1) && g3.pendingWaveRewards.length === 1,
    `提前召唤仅记账（gold=${g3.gold} deferred=${g3.deferredWaveReward} pending=${g3.pendingWaveRewards.length}）`);
  g3.update(1 / 30); // 触发结算：第 1 波已无存活敌人
  ok(g3.gold === goldPreCall + waveReward(1) && g3.deferredWaveReward === 0 && g3.pendingWaveRewards.length === 0,
    `第 1 波清空后奖励到账 +${waveReward(1)}（gold=${g3.gold}，队列清空）`);
  const e2 = g3.spawnEnemy('militia', { dist: 2, hpScale: 1 });
  const goldB = g3.gold;
  g3.killEnemy(e2);
  const expB = goldB + Math.round(e2.def.bounty * (1 + EARLY_KILL_BONUS_PCT));
  ok(g3.gold === expB, `窗口内击杀赏金 +${expB - goldB}（原 ${e2.def.bounty} × 1.15）`);
  // b-3) 第 2 波全部入场后窗口关闭，赏金恢复原额
  guard = 0;
  while (g3.spawnPtr < g3.spawnQueue.length && guard++ < 6000) {
    g3.update(1 / 30);
    for (const e of g3.enemies) g3.killEnemy(e); // 边入场边击杀，防漏怪掉血
  }
  ok(g3.earlyKillActive === false, '下一波全部入场后加成窗口关闭');
  const e3 = g3.spawnEnemy('militia', { dist: 2, hpScale: 1 });
  const goldC = g3.gold;
  g3.killEnemy(e3);
  ok(g3.gold === goldC + e3.def.bounty, '窗口关闭后击杀赏金恢复原额');
  // c) 波次计数与波间经济：第 1 波奖励已在清空时单独到账，清场只发当前（第 2）波奖励
  const goldD = g3.gold;
  g3.enemies.length = 0;
  guard = 0;
  while (g3.phase === 'wave' && guard++ < 6000) {
    g3.update(1 / 30);
    for (const e of g3.enemies) g3.killEnemy(e);
  }
  ok(g3.phase === 'prepare' && g3.wavesCleared === 2, `清场进入波间 wavesCleared=${g3.wavesCleared}`);
  const expReward = waveReward(2);
  ok(g3.lastReward === expReward, `清场奖励仅当前波 ${g3.lastReward}（期望 ${expReward}，第 1 波已即结算）`);
  ok(g3.gold === goldD + expReward, '当前波奖励全额入账（无重复补发）');
  // a-2) 最后一波不可提前召唤（波号不越界），并正常结算胜利
  let guard2 = 0;
  let lastWaveRejected = false;
  while (g3.phase !== 'victory' && g3.phase !== 'defeat' && guard2++ < 60000) {
    if (g3.phase === 'prepare') g3.startNextWave(false);
    if (g3.phase === 'wave' && g3.wave === g3.waveCount()) {
      while (g3.spawnPtr < g3.spawnQueue.length) { // 快进至全部入场
        g3.waveTime = g3.spawnQueue[g3.spawnPtr].t + 0.01;
        g3.updateSpawns();
      }
      if (!lastWaveRejected && g3.enemies.length > 0) {
        const rl = g3.startNextWave(true);
        lastWaveRejected = rl.ok === false && /最后一波/.test(rl.error || '');
      }
    }
    g3.update(1 / 30);
    for (const e of g3.enemies) g3.killEnemy(e);
  }
  ok(lastWaveRejected, '最后一波提前召唤被拒');
  ok(g3.phase === 'victory', `最后一波正常结算胜利（phase=${g3.phase}）`);
}

// ---- T18a：提前出波误判修复回归（自然开波 / 波间手动开波均不激活加成窗口）----
{
  const g4 = new Game();
  g4.begin();
  g4.gold = 0;
  const r1 = g4.startNextWave(false);
  ok(r1.ok && g4.phase === 'wave' && g4.wave === 1, `进入第 1 波 (wave=${g4.wave})`);
  let gd = 0;
  while (g4.spawnPtr < g4.spawnQueue.length && gd++ < 6000) g4.update(1 / 30);
  g4.enemies.length = 0;
  gd = 0;
  while (g4.phase === 'wave' && gd++ < 6000) g4.update(1 / 30);
  ok(g4.phase === 'prepare' && g4.wave === 1, '第 1 波清场进入波间');
  // a) 波间手动点击「下一波」按钮（early=true）→ +EARLY_BONUS 提前奖励，但不激活击杀加成窗口
  const goldP = g4.gold;
  const rp = g4.startNextWave(true);
  ok(rp.ok && g4.phase === 'wave' && g4.wave === 2, `波间手动开波 wave=${g4.wave}`);
  ok(g4.gold === goldP + EARLY_BONUS, `波间手动开波 +${EARLY_BONUS} 提前奖励 (gold=${g4.gold})`);
  ok(g4.earlyKillActive === false, '波间手动开波不激活击杀赏金窗口');
  gd = 0;
  while (g4.spawnPtr < g4.spawnQueue.length && gd++ < 6000) g4.update(1 / 30);
  const eA = g4.spawnEnemy('militia', { dist: 2, hpScale: 1 });
  const goldA = g4.gold;
  g4.killEnemy(eA);
  ok(g4.gold === goldA + eA.def.bounty, '波间手动开波后击杀赏金原额');
  // b) 清场 → 波间倒计时自然到 0 自动开波 → 无窗口、原额赏金、波间奖励无补发
  g4.enemies.length = 0;
  gd = 0;
  while (g4.phase === 'wave' && gd++ < 6000) g4.update(1 / 30);
  ok(g4.phase === 'prepare' && g4.wavesCleared === 2, `第 2 波清场进入波间 (wavesCleared=${g4.wavesCleared})`);
  ok(g4.lastReward === waveReward(2), `正常清场波间奖励无补发 (${g4.lastReward} = waveReward(2))`);
  ok(g4.deferredWaveReward === 0, '正常清场无补记奖励 deferredWaveReward=0');
  g4.prepareTimer = 0.01;
  g4.update(1 / 30);
  ok(g4.phase === 'wave' && g4.wave === 3 && g4.earlyKillActive === false, `倒计时自然开波 wave=${g4.wave} 且不激活窗口`);
  gd = 0;
  while (g4.spawnPtr < g4.spawnQueue.length && gd++ < 6000) g4.update(1 / 30);
  const eB = g4.spawnEnemy('militia', { dist: 2, hpScale: 1 });
  const goldB = g4.gold;
  g4.killEnemy(eB);
  ok(g4.gold === goldB + eB.def.bounty, '自然开波后击杀赏金原额');
}

// ---- T18a：骑士攻击过程 = 前摇 → 剑气弹道 → 命中 ----
{
  const g5 = new Game();
  g5.begin();
  g5.gold = 0;
  g5.startNextWave(false);
  // 占位波次条目：防止清场断言切回 prepare
  g5.spawnQueue = [{ t: 1e9, type: 'militia', hpScale: 1 }];
  g5.spawnPtr = 0;
  const h = g5.hero;
  h.homeX = 4.0; h.homeY = 2.0; h.x = h.homeX; h.y = h.homeY;
  h.target = null; h.retargetT = 0; h.moveTarget = null; h.atkTimer = 0;
  const foe = g5.spawnEnemy('militia', { dist: 3.2, hpScale: 50 });
  let gd = 0;
  while (!h.windupTarget && gd++ < 600) g5.update(1 / 30);
  ok(h.windupTarget === foe, '骑士锁定目标进入前摇');
  ok(h.windupMax === HERO.windup && h.windupT >= 0 && h.windupT <= h.windupMax, `前摇字段就绪 (windupT=${h.windupT.toFixed(2)}/${h.windupMax})`);
  const hp0 = foe.hp;
  for (let i = 0; i < 3; i++) g5.update(1 / 30);
  ok(h.windupTarget === foe && foe.hp === hp0, '前摇期间目标不掉血');
  gd = 0;
  while (!g5.heroWaves.length && gd++ < 600) g5.update(1 / 30);
  ok(g5.heroWaves.length === 1 && g5.heroWaves[0].kind === 'heroWave', '前摇完成生成 heroWave 弹道');
  ok(foe.hp === hp0, '弹道飞行中目标仍未掉血');
  const w0 = g5.heroWaves[0];
  ok(['x', 'y', 'face', 'vx', 'vy', 'expired'].every((k) => k in w0), '弹道含 x/y/face/vx/vy/expired 渲染字段');
  gd = 0;
  while (foe.hp === hp0 && gd++ < 600) g5.update(1 / 30);
  const dealt = hp0 - foe.hp;
  ok(Math.abs(dealt - HERO.damage) < 1e-6, `弹道命中伤害 ${dealt}（期望 ${HERO.damage}）`);
  ok(w0.done === true && w0.expired === false, '命中弹道正常消散（非落空 expired）');
  ok(g5.heroWaves.length === 0, '命中后弹道移除');
  // 目标死亡：弹道飞向最后坐标后消散（expired=true），不造成伤害
  g5.killEnemy(foe);
  const foe2 = g5.spawnEnemy('militia', { dist: 3.2, hpScale: 50 });
  gd = 0;
  while (!g5.heroWaves.length && gd++ < 600) g5.update(1 / 30);
  ok(g5.heroWaves.length === 1, '第二轮攻击发射剑气');
  const w1 = g5.heroWaves[0];
  g5.killEnemy(foe2);
  gd = 0;
  while (g5.heroWaves.length && gd++ < 600) g5.update(1 / 30);
  ok(g5.heroWaves.length === 0 && w1.done === true && w1.expired === true, '目标死亡后弹道消散且标记 expired');
  ok(g5.enemies.every((e) => !e.dead), '落空弹道未对任何敌人造成伤害');
  // 前摇取消：前摇中目标远离（超出 range×1.6）→ 取消前摇、无弹道、无伤害
  const foe3 = g5.spawnEnemy('militia', { dist: 3.2, hpScale: 50 });
  gd = 0;
  while (!h.windupTarget && gd++ < 600) g5.update(1 / 30);
  ok(h.windupTarget === foe3, '重新锁定目标进入前摇');
  foe3.dist = 40; // 瞬移远离 → 下帧位置更新后超出取消距离
  gd = 0;
  while (h.windupTarget && gd++ < 600) g5.update(1 / 30);
  ok(h.windupTarget === null && h.windupT === 0, '目标远离后前摇取消');
  ok(g5.heroWaves.length === 0 && foe3.hp === foe3.maxHp, '取消前摇未发射弹道、目标无伤');
}

// ---- T22a：英雄成长线（击杀归因 / 经验 / 升级属性 / 等比回复） ----
{
  const g6 = new Game();
  g6.begin();
  g6.startNextWave(false);
  // 占位波次条目：防止清场断言切回 prepare
  g6.spawnQueue = [{ t: 1e9, type: 'militia', hpScale: 1 }];
  g6.spawnPtr = 0;
  const h = g6.hero;
  ok(h.level === 1 && h.xp === 0, `英雄 Lv1 起步 xp=0 (Lv=${h.level})`);
  ok(h.dmg === HERO.damage && h.maxHp === HERO.hp, 'Lv1 无成长加成');
  // Lv1 盾墙未解锁
  const rLocked = g6.castHeroSkill();
  ok(!rLocked.ok && /Lv2/.test(rLocked.error), `Lv1 盾墙被拒: ${rLocked.error}`);
  // 骑士击杀归因：致命一击 source='hero' → 经验 + heroKills
  const e1 = g6.spawnEnemy('militia', { dist: 20, hpScale: 1 });
  g6.applyDamage(e1, 999, 'physical', { source: 'hero' });
  ok(e1.dead && g6.heroKills === 1, '骑士击杀归因 heroKills=1');
  ok(g6.hero.xp === HERO_XP.militia, `击杀小怪 +${HERO_XP.militia} xp (xp=${g6.hero.xp})`);
  // 非骑士致命一击不给经验
  const e2 = g6.spawnEnemy('scout', { dist: 20, hpScale: 1 });
  g6.applyDamage(e2, 999, 'magic');
  ok(g6.heroKills === 1 && g6.hero.xp === HERO_XP.militia, '非骑士击杀不计经验');
  // 累计经验越阈升级：19 + wolf(5) = 24 ≥ 20 → Lv2，属性即时生效
  g6.hero.xp = HERO_GROWTH.thresholds[0] - 1;
  const e3 = g6.spawnEnemy('wolf', { dist: 20, hpScale: 1 });
  g6.applyDamage(e3, 999, 'physical', { source: 'hero' });
  ok(h.level === 2, `累计经验越阈升级 Lv=${h.level}`);
  ok(Math.abs(h.dmg - HERO.damage * (1 + HERO_GROWTH.atkPerLevel)) < 1e-6, `Lv2 攻击 +8% (${h.dmg.toFixed(2)})`);
  ok(h.maxHp === Math.round(HERO.hp * (1 + HERO_GROWTH.hpPerLevel)), `Lv2 生命 +6% (${h.maxHp})`);
  ok(h.hp === h.maxHp, '满血升级不溢出');
  // 掉血后升级：当前生命按新上限等比回复（比例不变）
  g6.hero.xp = 0;
  const e4 = g6.spawnEnemy('golem', { dist: 20, hpScale: 1 });
  e4.hp = 1; // 保底下次命中直接击杀
  h.hp = h.maxHp * 0.5;
  const ratio0 = h.hp / h.maxHp;
  g6.hero.xp = HERO_GROWTH.thresholds[1] - (HERO_XP.golem - 1);
  g6.applyDamage(e4, 999, 'physical', { source: 'hero' }); // golem +10 xp → 越过 45 升 Lv3
  ok(h.level === 3, `二次升级 Lv=${h.level}`);
  const ratio1 = h.hp / h.maxHp;
  ok(Math.abs(ratio1 - ratio0) < 1e-6, `升级等比回复（血量比例 ${ratio0.toFixed(3)} → ${ratio1.toFixed(3)}）`);
}

// ---- T22b：盾墙（嘲讽 / 减伤 / 冷却） ----
{
  const g7 = new Game();
  g7.begin();
  g7.startNextWave(false);
  g7.spawnQueue = [{ t: 1e9, type: 'militia', hpScale: 1 }];
  g7.spawnPtr = 0;
  const h = g7.hero;
  h.level = 2; // 直接置级，专注验证技能本体
  // 把骑士挪到路径 8 格处，敌人在同一位置入场 → 落入嘲讽半径
  const pt = posAtDist(PATH, 8);
  h.homeX = pt.x; h.homeY = pt.y; h.x = pt.x; h.y = pt.y;
  h.target = null; h.retargetT = 0; h.moveTarget = null;
  const near = g7.spawnEnemy('militia', { dist: 8, hpScale: 8 });
  g7.time += 0.05;
  const r = g7.castHeroSkill();
  ok(r.ok && g7.heroCd.shieldwall === HERO_SKILL.cooldown, `盾墙施放成功 cd=${g7.heroCd.shieldwall}`);
  ok(near.tauntUntil > g7.time, '嘲讽半径内敌人被强制转火');
  // 冷却期内二连放被拒
  const r2 = g7.castHeroSkill();
  ok(!r2.ok && /冷却/.test(r2.error), `冷却期内施放被拒: ${r2.error}`);
  // 被嘲讽敌人停止推进并攻击骑士
  const dist0 = near.dist;
  const hp0 = h.hp;
  for (let i = 0; i < 45; i++) g7.update(1 / 30); // 1.5s → 至少 1 次近战（meleeTimer 1.0s）
  ok(near.dist === dist0, `被嘲讽敌人停止推进 (${near.dist} = ${dist0})`);
  ok(h.hp < hp0, '被嘲讽敌人对骑士造成伤害');
  // 盾墙减伤 50%（damageHero 统一入口）
  h.hp = h.maxHp; h.shieldUntil = g7.time + 2;
  const a0 = h.hp;
  g7.damageHero(100);
  ok(Math.abs((a0 - h.hp) - 50) < 1e-6, `盾墙期间伤害减半 (${a0 - h.hp})`);
  h.shieldUntil = 0;
  const b0 = h.hp;
  g7.damageHero(100);
  ok(Math.abs((b0 - h.hp) - 100) < 1e-6, `盾墙结束后伤害恢复 (${b0 - h.hp})`);
  // 冷却随 update 递减
  const cd0 = g7.heroCd.shieldwall;
  for (let i = 0; i < 10; i++) g7.update(1 / 30);
  ok(g7.heroCd.shieldwall < cd0 && g7.heroCd.shieldwall > 0, `冷却递减 (${cd0.toFixed(1)} → ${g7.heroCd.shieldwall.toFixed(1)})`);
  // 结算快照带 heroKills / heroLevel / earlyCalls
  g7.result = g7.buildResult(true);
  ok(g7.result.heroLevel === 2 && typeof g7.result.heroKills === 'number' && typeof g7.result.earlyCalls === 'number', 'result 含 heroLevel/heroKills/earlyCalls');
}

// ---- T22c：行为类成就判定（store） ----
{
  store.data.achievements = {}; // 仅内存态（Node 无 localStorage，save 静默降级）
  const base = { victory: true, stars: 3, mapId: 'pass', modeId: 'normal', towerTypes: 3, earlyCalls: 5, heroKills: 12, kills: 5, leaks: 0, time: 10, wave: 15, wavesCleared: 15, maxGold: 100, bossKilled: {}, endless: false };
  const rec = store.recordResult({ ...base });
  ok(rec.newAchievements.includes('minimalist'), '极简主义者（≤3 塔系通关）判定');
  ok(rec.newAchievements.includes('aggressive_caller'), '好战者（提前召唤 ≥5 并通关）判定');
  ok(rec.newAchievements.includes('knight_ace'), '骑士王牌（骑士击杀 ≥10）判定');
  ok(rec.newAchievements.includes('first_win'), '原有成就不受影响（first_win）');
  ok(!rec.newAchievements.includes('flawless_campaign'), '未全满不判完美战役');
  // 阈值边界：4 塔系 / 4 次提前召唤 / 9 击杀均不判
  store.data.achievements = {};
  const rec2 = store.recordResult({ ...base, towerTypes: 4, earlyCalls: 4, heroKills: 9 });
  ok(!rec2.newAchievements.includes('minimalist') && !rec2.newAchievements.includes('aggressive_caller') && !rec2.newAchievements.includes('knight_ace'), '阈值边界不误判');
  // 钢铁意志：hard 通关
  store.data.achievements = {};
  const rec3 = store.recordResult({ ...base, modeId: 'hard' });
  ok(rec3.newAchievements.includes('hard_will'), '钢铁意志（hard 通关）判定');
  // 完美战役：16 关全部 3★
  store.data.achievements = {};
  for (const id of MAP_ORDER) {
    for (const m of ['normal', 'hard', 'iron']) store.data.stars[`${id}|${m}`] = 3;
  }
  const rec4 = store.recordResult({ ...base });
  ok(rec4.newAchievements.includes('flawless_campaign'), '完美战役（16 关全 3★）判定');
}

// ---- T28：兵营升级士兵数量 +1（L1 3 → L2 4 → L3 5 → L4 分支 6；援兵 GUARD_STATS 仍 3） ----
{
  ok(TOWERS.barracks.levels.map((l) => l.soldierCount).join(',') === '3,4,5'
    && TOWERS.barracks.branches.paladin.stats.soldierCount === 6
    && TOWERS.barracks.branches.berserker.stats.soldierCount === 6
    && GUARD_STATS.soldierCount === 3, '配置：兵营 3/4/5 → 分支 6；援兵保持 3');
  useMap('pass'); syncMap();
  const g8 = new Game();
  g8.begin(); g8.gold = 100000;
  ok(g8.build('A', 'barracks').ok, 'T28：建兵营');
  const t8 = g8.towerAt('A');
  const cnt = () => t8.soldiers.length;
  const soldiersOf = () => g8.soldiers.filter((s) => s.tower === t8);
  ok(cnt() === 3 && soldiersOf().length === 3, `L1 建成 3 名士兵（${cnt()}）`);
  ok(Math.abs(t8.soldiers[0].homeX - (t8.rally.x - 0.24)) < 1e-9 && Math.abs(t8.soldiers[2].homeY - (t8.rally.y + 0.2)) < 1e-9, 'T28：前 3 名沿用原三角阵位');
  ok(g8.upgrade('A').ok && cnt() === 4 && soldiersOf().length === 4, `升 L2 立即 +1（${cnt()}）`);
  const n4 = t8.soldiers[3];
  ok(n4 && n4.alive && n4.hp === 200 && n4.maxHp === 200 && n4.dmg === 22 && n4.idx === 3 && n4.tower === t8 && Math.abs(n4.x - n4.homeX) < 1e-9 && Math.abs(n4.y - n4.homeY) < 1e-9, 'T28：新兵按 L2 属性满血在驻点入列（L2 200HP/22dmg）');
  ok(g8.upgrade('A').ok && cnt() === 5 && soldiersOf().length === 5, `升 L3 再 +1（${cnt()}）`);
  ok(t8.soldiers.every((s) => s.maxHp === 300 && s.dmg === 32), 'T28：升级后全队属性同步 L3（300HP/32dmg）');
  ok(g8.upgrade('A', 'paladin').ok && cnt() === 6 && soldiersOf().length === 6, `升 L4 圣骑士再 +1（${cnt()}）`);
  ok(t8.soldiers.every((s) => s.maxHp === 600 && s.dmg === 40) && t8.soldiers.every((s, i, arr) => arr.indexOf(s) === i), 'T28：圣骑士 6 名均为 600HP/40dmg 且无重复引用');
  ok(new Set(t8.soldiers.map((s) => s.idx)).size === 6 && new Set(t8.soldiers.map((s) => s.id)).size === 6, 'T28：6 名士兵阵位 idx / id 唯一');
  // 新兵可正常参战：清场后令敌人靠近 → 新兵（idx 4/5）被索敌接战或被他人接战；并验证 6 兵同场更新不抛错
  g8.phase = 'wave'; g8.wave = 1; g8.time += 1;
  g8.spawnQueue = [{ t: 1e9, type: 'militia', hpScale: 1 }]; g8.spawnPtr = 0;
  const foe8 = g8.spawnEnemy('militia', { dist: 3.0, hpScale: 8 });
  for (let i = 0; i < 60; i++) g8.update(1 / 30);
  ok(foe8.dead || foe8.hp < foe8.maxHp || foe8.engagedBy, 'T28：6 兵编队正常索敌/接战（引擎更新无异常）');
  // 阵亡→复活：复活后人数不膨胀
  const before = cnt();
  for (const s of t8.soldiers) { s.alive = false; s.respawn = 8; s.engagedEnemy = null; }
  if (foe8.engagedBy) foe8.engagedBy = null;
  for (let i = 0; i < 30 * 9; i++) g8.update(1 / 30);
  ok(cnt() === before && t8.soldiers.every((s) => s.alive), `T28：阵亡 8s 后按原阵位复活，人数不膨胀（${cnt()}）`);
  // 出售整营清除全部士兵
  g8.gold = 0;
  ok(g8.sell('A').ok && soldiersOf().length === 0, 'T28：出售兵营一并清除 6 名士兵');
  // 援兵（紧急增援）仍为 3 名，独立于兵营
  g8.gold = 1000; g8.phase = 'wave';
  const rr = g8.castSkill('reinforce', 6, 3);
  ok(rr.ok && g8.guards.length === GUARD_STATS.soldierCount, `T28：紧急增援仍为 ${GUARD_STATS.soldierCount} 名援兵（实际 ${g8.guards.length}）`);
}

if (fails) { console.log(`engine-probe: ${fails} 项失败`); process.exitCode = 1; }
else console.log('engine-probe: ALL OK');
