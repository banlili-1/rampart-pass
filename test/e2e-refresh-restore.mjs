// T24 浏览器端到端验证（真实 Edge/Chrome + CDP，非无头引擎探针）：
// 真实点击开局 → 建塔/开波/技能 → 真实 Page.reload 刷新 → 校验自动恢复、HUD/技能栏/遮罩同步、toast 文案；
// 再验证：返回主菜单清除快照、战败结算清除快照、损坏/未来版本快照静默丢弃、endless/daily/hard 模式刷新恢复。
//
// 运行方式（见文件末尾说明）：
//   1) 在项目根目录起静态服务： python -m http.server 5197 --bind 127.0.0.1
//   2) 以调试端口启动浏览器： msedge --headless=new --remote-debugging-port=9333 --user-data-dir=<临时目录> about:blank
//   3) node test/e2e-refresh-restore.mjs        （可用环境变量 E2E_URL / CDP_PORT 覆盖默认值）
const CDP_PORT = process.env.CDP_PORT || 9333;
const BASE = process.env.E2E_URL || 'http://127.0.0.1:5197/index.html';
const RUN_KEY = 'rampart-pass-run-v1';

let fails = 0;
const ok = (c, m) => { if (c) console.log('  ✓ ' + m); else { fails++; console.log('  ✗ ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
const page = list.find((t) => t.type === 'page');
if (!page) { console.log('未找到可用的浏览器页面目标'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let msgId = 0;
const pending = new Map();
const exceptions = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params && m.params.exceptionDetails;
    exceptions.push((d && (d.exception && d.exception.description || d.text)) || 'exception');
  }
});
await new Promise((r) => ws.addEventListener('open', r));
const send = (method, params = {}) => new Promise((res) => { const i = ++msgId; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  const res = r.result || {};
  if (res.exceptionDetails) throw new Error('页面脚本异常: ' + JSON.stringify(res.exceptionDetails).slice(0, 600));
  return res.result ? res.result.value : undefined;
}
async function nav(url = BASE, wait = 1700) {
  await send('Page.navigate', { url });
  await sleep(wait);
}
async function reload(wait = 1900) {
  await send('Page.reload', { ignoreCache: true });
  await sleep(wait);
}
// 页面内状态快照（用于对比刷新前后）
const STATE_FN = `(() => {
  const g = window.__rampart.game, ui = window.__rampart.ui;
  const d = (id) => document.getElementById(id);
  const t = g.time;
  return {
    phase: g.phase, wave: g.wave, wavesCleared: g.wavesCleared, gold: g.gold, lives: g.lives, time: g.time, totalTime: g.totalTime,
    waveTime: g.waveTime, prepareTimer: g.prepareTimer, speed: g.speed, paused: g.paused, modeId: g.modeId, dailySeedVal: g.dailySeedVal,
    enemies: g.enemies.map((e) => [e.id, e.type, +e.hp.toFixed(6), +e.x.toFixed(6), +e.y.toFixed(6), +e.dist.toFixed(6), e.engagedBy ? e.engagedBy.id : null]),
    towers: g.towers.map((x) => [x.id, x.slotId, x.type, x.level, x.branch, +x.cd.toFixed(6), x.invested, x.soldiers ? x.soldiers.length : -1]),
    soldiers: g.soldiers.map((s) => [s.id, s.guard ? 1 : 0, s.alive ? 1 : 0, +s.hp.toFixed(4), +s.x.toFixed(6), +s.y.toFixed(6), s.engagedEnemy ? s.engagedEnemy.id : null]),
    projectiles: g.projectiles.length, zones: g.zones.length, heroWaves: g.heroWaves.length,
    hero: { x: g.hero.x, y: g.hero.y, hp: g.hero.hp, maxHp: g.hero.maxHp, dmg: g.hero.dmg, level: g.hero.level, xp: g.hero.xp, alive: g.hero.alive, shieldUntil: g.hero.shieldUntil },
    skillCd: g.skillCd, skillUses: Object.fromEntries(Object.entries(g.skillUses).map(([k, v]) => [k, v === Infinity ? 'inf' : v])), skillsUsed: g.skillsUsed,
    buildCounts: g.buildCounts, heroKills: g.heroKills, earlyCalls: g.earlyCalls, deferredWaveReward: g.deferredWaveReward, earlyKillActive: g.earlyKillActive,
    stats: g.stats, waveCount: String(g.waveCount()),
    heroCd: g.heroCd, spawnPtr: g.spawnPtr, spawnQueueLen: g.spawnQueue.length, enemySeq: g.enemySeq, soldierSeq: g.soldierSeq, towerSeq: g.towerSeq,
    ui: {
      runMapId: ui._runMapId, restored: ui._runRestored,
      startHidden: d('screen-start').hidden, pauseHidden: d('screen-pause').hidden, resultHidden: d('screen-result').hidden, overlayHidden: d('overlay').hidden,
      abilityHidden: d('abilitybar').hidden, toastHidden: d('toast').hidden, toastText: d('toast').textContent,
      hudGold: d('hud-gold').textContent, hudLives: d('hud-lives').textContent, hudWave: d('hud-wave').textContent,
      modeChipHidden: d('hud-mode').hidden, modeChip: d('hud-mode').firstElementChild.textContent,
      btnNextHidden: d('btn-next').hidden, btnNext: d('btn-next').textContent,
      uses: [...document.querySelectorAll('#abilitybar [data-skill]')].map((b) => b.dataset.skill + ':' + (b.querySelector('.sk-uses') ? b.querySelector('.sk-uses').textContent : '')),
      heroLv: (() => { const e = document.querySelector('#abilitybar [data-act="hero"] .sk-lv'); return e ? e.textContent : ''; })(),
      heroSkillLocked: document.querySelector('#abilitybar [data-act="heroskill"]').classList.contains('locked'),
    },
    stored: localStorage.getItem(${JSON.stringify(RUN_KEY)}),
  };
})()`;

await send('Page.enable');
await send('Runtime.enable');
// 在每次新文档加载的最早时机挂钩 window.__rampart 赋值：main.js 在 UI 构造（含自动恢复）完成后立即赋值，
// 此刻首帧 rAF 尚未推进 → 捕获到的即「恢复瞬间、尚未推进」的状态，可与刷新前 pagehide 时刻逐项对比。
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    let v;
    Object.defineProperty(window, '__rampart', {
      configurable: true,
      set(x) {
        v = x;
        try { sessionStorage.setItem('e2e_boot', JSON.stringify((${STATE_FN.replace(/\n/g, ' ')}))); } catch (e) { /* 忽略 */ }
        try { sessionStorage.setItem('e2e_boot_at', String(performance.now())); } catch (e) { /* 忽略 */ }
      },
      get() { return v; },
    });
  })();`,
});
const BOOT = `JSON.parse(sessionStorage.getItem('e2e_boot'))`;

// ============ A. 主菜单初始（无快照）：不误触恢复 ============
console.log('[A] 主菜单初始状态（无快照）');
await nav();
// 若浏览器上一轮遗留了进行中对局：先回主菜单（清快照、置 menu 阶段，pagehide 兜底不会再写档）再清空存储
await ev(`(() => { try { window.__rampart.ui.toMenu(); } catch (e) {} localStorage.clear(); return true; })()`);
await reload();
{
  const s = await ev(STATE_FN);
  ok(s.phase === 'menu' && s.ui.startHidden === false && s.ui.abilityHidden === true, '无快照：停留在主菜单，不误触恢复');
  ok(s.stored === null, '无快照：localStorage 无对局存档');
  ok(s.ui.toastHidden === true, '无快照：无恢复 toast');
}

// ============ B. 正常开局 → 进行中 → 刷新 → 自动恢复 ============
console.log('[B] 开局后进行中刷新恢复（normal · pass）');
await ev(`document.getElementById('btn-start').click()`);
await sleep(250);
{
  const s0 = await ev(STATE_FN);
  ok(s0.phase === 'prepare' && s0.ui.startHidden === true && s0.ui.abilityHidden === false, `点击开始：进入 prepare 对局（gold=${s0.gold} lives=${s0.lives}）`);
  ok(s0.stored !== null, '开局即落盘初始快照');
  // 建塔（不升级，保证敌人存活可被观察）+ 开波
  await ev(`(() => {
    const { game: g } = window.__rampart;
    g.gold = 1500;
    g.build('A', 'arrow'); g.build('C', 'barracks'); g.build('F', 'artillery');
    g.startNextWave(false);
    return true;
  })()`);
  await sleep(1400); // rAF 推进：生成敌人、士兵接敌
  // 施放技能（耗次数 + 进入冷却）、召唤增援（民兵 guard）、骑士升级/移动
  await ev(`(() => {
    const { game: g } = window.__rampart;
    const e = g.enemies.find((x) => !x.dead && !x.leaked);
    const tx = e ? e.x : 10, ty = e ? e.y : 5;
    g.skillCd.meteor = 0; g.castSkill('meteor', tx, ty);
    g.skillCd.frostnova = 0; g.castSkill('frostnova', tx, ty);
    g.skillCd.reinforce = 0; g.castSkill('reinforce', tx, ty);
    g.heroGainXp(25); // → Lv.2（解锁盾墙）
    g.heroMoveTo(tx, ty);
    return true;
  })()`);
  await sleep(500);
  // 记录刷新前（pagehide 时刻）状态，并用 rAF 推进到下一次自动存档节流周期之后
  await ev(`window.addEventListener('pagehide', () => { sessionStorage.setItem('e2e_last', JSON.stringify((${STATE_FN.replace(/\n/g, ' ')}))); })`);
  await sleep(1100);
  const pre = await ev(STATE_FN);
  ok(pre.phase === 'wave' && pre.wave === 1 && pre.towers.length === 3 && pre.enemies.length > 0, `刷新前：wave=${pre.wave} phase=${pre.phase} towers=${pre.towers.length} enemies=${pre.enemies.length} gold=${pre.gold} time=${pre.time.toFixed(2)}`);
  ok(pre.soldiers.length >= 6 && pre.soldiers.some((x) => x[1] === 1), `刷新前：兵营士兵 + 增援民兵在场（soldiers=${pre.soldiers.length}）`);
  ok(pre.hero.level === 2 && pre.skillUses.meteor === 2 && pre.skillUses.frostnova === 3 && pre.skillUses.reinforce === 1, `刷新前：骑士 Lv.${pre.hero.level}、技能次数 ${JSON.stringify(pre.skillUses)}、冷却 ${JSON.stringify(pre.skillCd)}`);
  ok(pre.stored !== null && JSON.parse(pre.stored).meta.wave === pre.wave && JSON.parse(pre.stored).v === 1, '存档包装含 v / meta（wave/lives/gold）与 snap');

  await reload(2100);
  const boot = await ev(BOOT);
  const preAtUnload = JSON.parse(await ev(`sessionStorage.getItem('e2e_last')`));
  const post = await ev(STATE_FN);
  ok(boot && boot.phase === 'wave' && boot.wave === 1 && boot.ui.restored === true, `刷新后：自动恢复进行中对局（boot.phase=${boot && boot.phase} wave=${boot && boot.wave} _runRestored=${boot && boot.ui.restored}）`);
  ok(boot.ui.startHidden === true && boot.ui.overlayHidden === true && boot.ui.abilityHidden === false, '刷新后：主菜单遮罩隐藏、技能栏显示、直接进入对局画面');
  ok(boot.ui.toastText === '已恢复上次对局' && boot.ui.toastHidden === false, `刷新后：toast 文案「${boot.ui.toastText}」`);
  // 恢复瞬间状态与 pagehide 时刻逐项全等（说明兜底落盘 + 恢复无损）
  const cmpKeys = ['phase', 'wave', 'wavesCleared', 'gold', 'lives', 'time', 'totalTime', 'waveTime', 'prepareTimer', 'speed', 'modeId', 'dailySeedVal',
    'enemies', 'towers', 'soldiers', 'projectiles', 'zones', 'heroWaves', 'hero', 'skillCd', 'skillUses', 'skillsUsed', 'buildCounts', 'heroKills',
    'earlyCalls', 'deferredWaveReward', 'pendingWaveRewards', 'earlyKillActive', 'stats', 'waveCount', 'heroCd', 'spawnPtr', 'spawnQueueLen', 'enemySeq', 'soldierSeq', 'towerSeq'];
  const diffs = cmpKeys.filter((k) => JSON.stringify(boot[k]) !== JSON.stringify(preAtUnload[k]));
  ok(diffs.length === 0, `刷新前后状态逐项全等（pagehide 时刻 ↔ 恢复瞬间；差异项: [${diffs.join(',')}]）`);
  ok(boot.enemies.length > 0 && boot.soldiers.length >= 6 && boot.towers.length === 3 && boot.hero.level === 2, `实体恢复（enemies=${boot.enemies.length} soldiers=${boot.soldiers.length} towers=${boot.towers.length} heroLv=${boot.hero.level}）`);
  // HUD / 技能栏 / 模式 chip 同步（构造末尾 update() 已同步）
  ok(boot.ui.hudGold === String(boot.gold) && boot.ui.hudLives === String(boot.lives) && boot.ui.hudWave === `${boot.wave}/15`, `HUD 同步（gold=${boot.ui.hudGold} lives=${boot.ui.hudLives} wave=${boot.ui.hudWave}）`);
  ok(boot.ui.modeChipHidden === false && boot.ui.modeChip.includes('普通') && boot.ui.modeChip.includes('赤岩'), `模式/关卡 chip 同步（${boot.ui.modeChip}）`);
  ok(boot.ui.uses.includes('meteor:×2') && boot.ui.uses.includes('frostnova:×3') && boot.ui.uses.includes('reinforce:×1') && boot.ui.heroLv === 'Lv.2', `技能次数/英雄等级角标同步（${boot.ui.uses.join(' ')} ${boot.ui.heroLv}）`);
  ok(boot.ui.heroSkillLocked === false, '盾墙按钮随 Lv.2 解锁（不再 locked）');
  ok(boot.ui.btnNextHidden === preAtUnload.ui.btnNextHidden, `下一波/提前召唤按钮状态同步（hidden=${boot.ui.btnNextHidden}）`);
  ok(boot.stored !== null, '恢复后存档仍在（继续游玩持续落盘）');
  // 恢复后继续游玩 1.2s：time 增长、无异常、且自动存档按节流周期更新
  await sleep(1300);
  const later = await ev(STATE_FN);
  ok(later.time > boot.time + 0.5 && later.phase === 'wave', `恢复后可继续游玩（time ${boot.time.toFixed(2)} → ${later.time.toFixed(2)}）`);
  ok(later.stored !== null && JSON.parse(later.stored).savedAt >= JSON.parse(boot.stored).savedAt, '恢复后自动存档持续更新');
}

// ============ C. 暂停菜单「返回主菜单」清除快照，刷新不再恢复 ============
console.log('[C] 返回主菜单 / 暂停状态刷新');
{
  // 先验证：暂停中刷新 → 恢复后不处于暂停态（paused=false，无暂停遮罩）
  await ev(`window.__rampart.game.paused = true; window.__rampart.ui.saveRunNow();`);
  await sleep(150);
  await reload(2000);
  const s = await ev(STATE_FN);
  ok(s.ui.restored === true && s.paused === false && s.ui.pauseHidden === true, `暂停中刷新：恢复后 paused=${s.paused} 暂停遮罩隐藏=${s.ui.pauseHidden}（不还原暂停界面）`);
  // 返回主菜单
  await ev(`window.__rampart.ui.toMenu()`);
  await sleep(300);
  const m = await ev(STATE_FN);
  ok(m.phase === 'menu' && m.stored === null && m.ui.startHidden === false, '返回主菜单：快照已清除，主菜单显示');
  await sleep(1100); // 即便再等一个存档周期也不应重新落盘
  await reload(1900);
  const after = await ev(STATE_FN);
  ok(after.phase === 'menu' && after.ui.restored !== true && after.ui.toastHidden === true && after.ui.startHidden === false, '回菜单后刷新：停留主菜单、不恢复、无恢复 toast');
}

// ============ D. 战败结算清除快照 ============
console.log('[D] 结算（战败）清除快照');
{
  await ev(`document.getElementById('btn-start').click()`);
  await sleep(250);
  await ev(`(() => { const g = window.__rampart.game; g.build('A', 'arrow'); g.startNextWave(false); return true; })()`);
  await sleep(1300);
  const pre = await ev(STATE_FN);
  ok(pre.stored !== null && pre.phase === 'wave', '战败前：对局中已有快照');
  await ev(`(() => { const g = window.__rampart.game; g.lives = 0; return true; })()`);
  await sleep(500);
  const s = await ev(STATE_FN);
  ok(s.phase === 'defeat' && s.ui.resultHidden === false && s.stored === null, `战败结算：phase=${s.phase} 结算界面显示=${!s.ui.resultHidden} 快照已清除=${s.stored === null}`);
  await reload(1900);
  const after = await ev(STATE_FN);
  ok(after.phase === 'menu' && after.ui.restored !== true && after.ui.startHidden === false, '战败后刷新：回到主菜单正常开局，不恢复已结束对局');
}

// ============ E. 损坏 / 版本不符快照静默丢弃 ============
console.log('[E] 损坏 / 版本不符快照静默丢弃');
const badSaves = [
  ['损坏 JSON', '{not json'],
  ['包裹层版本不符 v=99', JSON.stringify({ v: 99, savedAt: 1, mapId: 'pass', modeId: 'normal', meta: {}, snap: { schema: 1, mapId: 'pass', modeId: 'normal', phase: 'wave' } })],
  ['引擎 schema 不符（旧/未来快照）', JSON.stringify({ v: 1, savedAt: 1, mapId: 'pass', modeId: 'normal', meta: {}, snap: { schema: 2, mapId: 'pass', modeId: 'normal', phase: 'wave' } })],
  ['schema 不符（0）', JSON.stringify({ v: 1, savedAt: 1, mapId: 'pass', modeId: 'normal', meta: {}, snap: { schema: 0, mapId: 'pass', modeId: 'normal', phase: 'wave' } })],
  ['未知关卡', JSON.stringify({ v: 1, savedAt: 1, mapId: 'atlantis', modeId: 'normal', meta: {}, snap: { schema: 1, mapId: 'atlantis', modeId: 'normal', phase: 'wave' } })],
  ['未知模式', JSON.stringify({ v: 1, savedAt: 1, mapId: 'pass', modeId: 'nightmare', meta: {}, snap: { schema: 1, mapId: 'pass', modeId: 'nightmare', phase: 'wave' } })],
  ['包裹层 mapId 与 snap 不一致', JSON.stringify({ v: 1, savedAt: 1, mapId: 'meadow', modeId: 'normal', meta: {}, snap: { schema: 1, mapId: 'pass', modeId: 'normal', phase: 'wave' } })],
  ['已结算阶段被写入存档', JSON.stringify({ v: 1, savedAt: 1, mapId: 'pass', modeId: 'normal', meta: {}, snap: { schema: 1, mapId: 'pass', modeId: 'normal', phase: 'victory' } })],
  ['snap 为 null', JSON.stringify({ v: 1, savedAt: 1, mapId: 'pass', modeId: 'normal', meta: {}, snap: null })],
];
for (const [name, raw] of badSaves) {
  await ev(`localStorage.setItem(${JSON.stringify(RUN_KEY)}, ${JSON.stringify(raw)})`);
  await reload(1700);
  const s = await ev(STATE_FN);
  ok(s.phase === 'menu' && s.ui.restored === false && s.ui.toastHidden === true && s.ui.startHidden === false && s.stored === null,
    `丢弃「${name}」→ 正常主菜单（phase=${s.phase} 存档=${s.stored === null ? '已清除' : '残留'}）`);
}

// ============ F. 其它模式刷新恢复（endless / daily / hard / iron） ============
console.log('[F] 其它模式刷新恢复');
async function modeRoundTrip(modeId, mapId, prep) {
  await ev(`(() => { const { ui, game } = window.__rampart; ui.selectedModeId = ${JSON.stringify(modeId)}; ${mapId ? `ui.selectedMapId = ${JSON.stringify(mapId)};` : ''} ui.previewContext(); ui.refreshMenu(); document.getElementById('btn-start').click(); return true; })()`);
  await sleep(280);
  await ev(prep);
  await sleep(1300);
  const pre = await ev(STATE_FN);
  await ev(`window.addEventListener('pagehide', () => { sessionStorage.setItem('e2e_last', JSON.stringify((${STATE_FN.replace(/\n/g, ' ')}))); })`);
  await reload(2000);
  const boot = await ev(BOOT);
  const post = await ev(STATE_FN);
  const unload = JSON.parse(await ev(`sessionStorage.getItem('e2e_last')`));
  const keys = ['phase', 'wave', 'gold', 'lives', 'time', 'waveTime', 'prepareTimer', 'modeId', 'dailySeedVal', 'enemies', 'towers', 'soldiers', 'hero', 'skillCd', 'skillUses', 'stats', 'waveCount', 'buildCounts', 'spawnPtr', 'spawnQueueLen'];
  const diffs = keys.filter((k) => JSON.stringify(boot[k]) !== JSON.stringify(unload[k]));
  ok(boot.ui.restored === true && pre.phase === 'wave' && pre.stored !== null, `${modeId}: 刷新后自动恢复（phase=${boot.phase} wave=${boot.wave} waveCount=${boot.waveCount} modeId=${boot.modeId} seed=${boot.dailySeedVal}）`);
  ok(diffs.length === 0, `${modeId}: 恢复瞬间状态与 pagehide 时刻逐项全等（差异: [${diffs.join(',')}]）`);
  ok(post.phase === 'wave' && post.time > boot.time, `${modeId}: 恢复后继续推进（time ${boot.time.toFixed(2)} → ${post.time.toFixed(2)}）`);
  ok(post.ui.toastText === '已恢复上次对局' && post.ui.startHidden === true, `${modeId}: toast「${post.ui.toastText}」+ 直接进入对局画面`);
  ok(post.ui.hudWave === (modeId === 'endless' ? String(post.wave) : `${post.wave}/${post.waveCount}`), `${modeId}: HUD 波次显示同步（${post.ui.hudWave}）`);
  ok(post.ui.modeChipHidden === false, `${modeId}: 模式 chip 显示（${post.ui.modeChip}）`);
  return post;
}
await modeRoundTrip('endless', null, `(() => { const { game: g } = window.__rampart; g.gold = 900; g.build('A', 'arrow'); g.build('C', 'barracks'); g.startNextWave(false); return true; })()`);
await modeRoundTrip('daily', null, `(() => { const { game: g } = window.__rampart; g.gold = 900; g.build('A', 'arrow'); g.startNextWave(false); g.startNextWave(false); return true; })()`);
await modeRoundTrip('hard', 'meadow', `(() => { const { game: g } = window.__rampart; g.gold = 900; g.build('A', 'arrow'); g.build('B', 'barracks'); g.startNextWave(false); return true; })()`);
{
  const post = await modeRoundTrip('iron', 'pass', `(() => { const { game: g } = window.__rampart; g.gold = 900; g.build('A', 'arrow'); g.build('B', 'arrow'); g.startNextWave(false); return true; })()`);
  ok(post.lives === 1 && post.modeId === 'iron', `iron: 1 命语义保持（lives=${post.lives}）`);
}

// ============ G. 全程无未捕获异常 ============
console.log('[G] 运行时异常检查');
ok(exceptions.length === 0, `页面全程无未捕获异常（${exceptions.length} 条）${exceptions.length ? ': ' + exceptions.slice(0, 3).join(' | ') : ''}`);

// 收尾：清理测试快照
await ev(`localStorage.removeItem(${JSON.stringify(RUN_KEY)})`);
console.log(fails ? `\n=== e2e-refresh-restore: ${fails} 项失败 ===` : '\n=== e2e-refresh-restore: ALL PASS ===');
ws.close();
if (fails) process.exitCode = 1;
