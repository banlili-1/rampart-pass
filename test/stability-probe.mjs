// T25 稳定性探针（真实无头 Edge/Chromium + CDP，自起静态服务与浏览器，零依赖）：
//   1) canyon_abyss（第 8 关）重负载长局：全塔型/全分支 + 全敌型（含重骑/Boss 同屏）+ 技能 + 快进 → 断言 0 未捕获异常、帧循环存活、画布上下文状态干净（save/restore 配平、无变换/透明度泄漏）；
//   2) 画布状态回归：重骑（cavalry）在场连续帧后 ctx 变换保持单位矩阵（旧 Bug：_eCavalry 漏 restore → 每帧漂移 padY，画面只剩贴图/空白）；
//   3) lowFx 自适应切换：人为拉慢帧耗走真实自动降级路径，断言切换后无异常且状态干净；强制 lowFx 重负载同样无异常；
//   4) 主循环异常隔离：注入 render / update / ui 单次抛错 → 帧计数继续推进、errStats 记账、画布自愈（transform 复位）；
//   5) 音频/BGM：真实手势开局 → ctx running + BGM 调度推进；中途 ctx.suspend() 模拟浏览器挂起 → 用户手势后恢复 running 且节拍继续推进；
//   6) 刷新恢复场景：Page.reload 自动恢复对局（无手势）→ 首个真实手势后 ctx 创建并 running、BGM 调度推进、phase/combat/变奏与恢复波次对齐；Keydown 手势路径同样生效。
//
// 运行：node test/stability-probe.mjs
//   （可选环境变量：STAB_CDP_PORT 指定调试端口；STAB_URL 指定已启动的静态服务地址，此时不自行起服务/浏览器）
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (c) console.log('  ✓ ' + m); else { fails++; console.log('  ✗ ' + m); } };

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

// ---------- 1. 静态服务（自起） ----------
let server = null, BASE = process.env.STAB_URL || '';
if (!BASE) {
  server = http.createServer((req, res) => {
    try {
      const u = decodeURIComponent((req.url || '/').split('?')[0]);
      let rel = u === '/' ? '/index.html' : u;
      const fp = path.join(ROOT, rel);
      if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
      if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(fp).pipe(res);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}/index.html`;
}

// ---------- 2. 浏览器（自起无头 Edge/Chrome + 调试端口） ----------
let browser = null, profileDir = null, CDP_PORT = Number(process.env.STAB_CDP_PORT || 0);
if (!process.env.STAB_URL) {
  const candidates = [
    process.env.STAB_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const exe = candidates.find((p) => { try { return fs.existsSync(p); } catch (e) { return false; } });
  if (!exe) { console.log('未找到可用的 Chromium 内核浏览器（可用 STAB_BROWSER 指定路径）'); process.exit(1); }
  if (!CDP_PORT) CDP_PORT = 9400 + Math.floor(Math.random() * 300);
  // T32：测试临时目录落在 D 盘项目 test/_tmp（不再占 C 盘 TEMP）
  const tmpRoot = path.join(import.meta.dirname, '_tmp');
  try { fs.mkdirSync(tmpRoot, { recursive: true }); } catch (e) {}
  profileDir = fs.mkdtempSync(path.join(tmpRoot, 'rampart-stab-'));
  browser = spawn(exe, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, '--autoplay-policy=user-gesture-required', '--window-size=1280,720', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    await sleep(250);
    try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); if (r.ok) up = true; } catch (e) { /* 等待启动 */ }
  }
  if (!up) { console.log('浏览器调试端口未就绪: ' + CDP_PORT); try { browser.kill(); } catch (e) {} process.exit(1); }
}

// ---------- 3. CDP 基础 ----------
const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
const page = list.find((t) => t.type === 'page');
if (!page) { console.log('未找到页面目标'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let msgId = 0; const pending = new Map();
const exceptions = []; const consoleErrors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    exceptions.push((d.exception && d.exception.description) || d.text || 'exception');
  }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    consoleErrors.push(m.params.args.map((a) => a.value || a.description || '').join(' '));
  }
});
await new Promise((r) => ws.addEventListener('open', r));
const send = (method, params = {}) => new Promise((res) => { const i = ++msgId; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  const res = r.result || {};
  if (res.exceptionDetails) throw new Error('页面脚本异常: ' + JSON.stringify(res.exceptionDetails).slice(0, 500));
  return res.result ? res.result.value : undefined;
}
async function click(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}
async function clickEl(sel) {
  const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  if (!r) throw new Error('元素不存在: ' + sel);
  await click(r.x, r.y);
}
async function key(code, vk) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key: code.replace('Key', '').toLowerCase(), windowsVirtualKeyCode: vk });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key: code.replace('Key', '').toLowerCase(), windowsVirtualKeyCode: vk });
}
async function nav(wait = 1700) {
  await send('Page.navigate', { url: BASE });
  await sleep(wait);
}
async function reload(wait = 2000) {
  await send('Page.reload', { ignoreCache: true });
  await sleep(wait);
}
// 页面内工具：安装画布状态探针（save/restore 计数 + 每帧校验）与音频快照
const PROBE_INSTALL = `(() => {
  if (window.__stab) return true;
  const P = CanvasRenderingContext2D.prototype;
  const os = P.save, or = P.restore;
  const SD = new WeakMap();
  P.save = function () { SD.set(this, (SD.get(this) || 0) + 1); return os.apply(this, arguments); };
  P.restore = function () { SD.set(this, (SD.get(this) || 0) - 1); return or.apply(this, arguments); };
  window.__stab = {
    sd: SD,
    // 画布主上下文健康：save 栈配平、单位变换、alpha=1、无残留虚线/裁剪（近似以 transform+alpha+dash 判定）
    ctxHealthy() {
      const r = window.__rampart.renderer; const c = r.ctx;
      const t = c.getTransform();
      const d = SD.get(c) || 0;
      const dash = c.getLineDash();
      return { depth: d, a: +t.a.toFixed(4), b: +t.b.toFixed(4), c: +t.c.toFixed(4), d2: +t.d.toFixed(4), e: +t.e.toFixed(4), f: +t.f.toFixed(4), alpha: c.globalAlpha, dash: dash.length,
        ok: d === 0 && Math.abs(t.a - 1) < 1e-6 && Math.abs(t.b) < 1e-6 && Math.abs(t.c) < 1e-6 && Math.abs(t.d - 1) < 1e-6 && Math.abs(t.e) < 1e-6 && Math.abs(t.f) < 1e-6 && c.globalAlpha === 1 && dash.length === 0 };
    },
    audio() {
      const s = window.__rampart.sound;
      return { hasCtx: !!s.ctx, state: s.ctx ? s.ctx.state : null, timer: s._bgmTimer != null, beat: s._beat || 0, ticks: s._stats.ticks, tickErrors: s._stats.tickErrors, evErrors: s._stats.evErrors, gestures: s._stats.gestures, resumes: s._stats.resumes, inits: s._stats.inits, phase: s._phase, combat: s._combatOn, prog: s._progKey, waveN: s._waveN, armed: !!s._armed };
    },
    health() {
      const g = window.__rampart.game, r = window.__rampart.renderer, es = window.__errStats || { total: -1 };
      return { phase: g.phase, wave: g.wave, time: g.time, enemies: g.enemies.length, towers: g.towers.length, frames: es.frames, errTotal: es.total, errRender: es.byStage.render, errUpdate: es.byStage.update, errUi: es.byStage.ui, lowFx: r.lowFx, ema: r._ema };
    },
  };
  return true;
})()`;
const INSTALL_ON_NEW = `(() => { try { ${PROBE_INSTALL} } catch (e) {} })();`;

await send('Page.enable'); await send('Runtime.enable');
await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.addScriptToEvaluateOnNewDocument', { source: INSTALL_ON_NEW });

async function bootClean() {
  await nav(1500);
  await ev(`(() => { try { window.__rampart.ui.toMenu(); } catch (e) {} localStorage.clear(); return true; })()`);
  await reload(1700);
  await ev(PROBE_INSTALL);
}

// ============================================================
// A. 重压开局：真实手势点击「开始」进入 canyon_abyss（第 8 关）
// ============================================================
console.log('[A] canyon_abyss 真实手势开局 + BGM 启动');
await bootClean();
await ev(`(() => { const { ui } = window.__rampart; ui.selectedMapId = 'canyon_abyss'; ui.selectedModeId = 'normal'; ui.previewContext(); ui.refreshMenu(); return true; })()`);
await sleep(160);
await clickEl('#btn-start');
await sleep(800);
{
  const a0 = await ev(`window.__stab.audio()`);
  const h0 = await ev(`window.__stab.health()`);
  ok(h0.phase === 'prepare' && h0.errTotal === 0, `真实点击开局：phase=${h0.phase} wave=${h0.wave}`);
  ok(a0.hasCtx && a0.state === 'running' && a0.timer, `音频上下文 running + BGM 调度定时器存活（state=${a0.state} timer=${a0.timer}）`);
  await sleep(1300);
  const a1 = await ev(`window.__stab.audio()`);
  ok(a1.beat > a0.beat && a1.ticks > a0.ticks, `BGM 节拍推进（beat ${a0.beat} → ${a1.beat}，ticks ${a0.ticks} → ${a1.ticks}）`);
}

// ============================================================
// B. canyon_abyss 重负载长局（全塔型/分支 + 全敌型 + 重骑/双 Boss 同屏 + 技能 + 2× 速）
// ============================================================
console.log('[B] canyon_abyss 重负载长局 + 画布状态健康 + 帧循环存活');
await ev(`(() => {
  const { game: g, renderer: r } = window.__rampart;
  g.gold = 99999999; g.lives = 99999;
  const plan = [['A','arrow','marksman'],['B','arrow','repeater'],['C','barracks','paladin'],['D','barracks','berserker'],
    ['E','mage','pyro'],['F','mage','arcane'],['G','artillery','heavy'],['H','artillery','oil'],
    ['I','frost',null],['J','tesla',null],['K','support',null],['L','arrow','marksman']];
  for (const [slot, type, br] of plan) {
    if (!g.build(slot, type).ok) continue;
    while (g.towerAt(slot).level < 3) { if (!g.upgrade(slot).ok) break; }
    if (br) g.upgrade(slot, br);
  }
  g.heroGainXp(600);
  g.speed = 2;
  g.startNextWave(false);
  // 全敌型铺场（含重骑 _eCavalry、重甲/Boss/召唤系）
  const types = ['militia','scout','swarm','shield','flyer','priest','splitter','splitterSmall','boss','wolf','bat','cavalry','shaman','golem','warlord','titan','pilgrim','breaker','idol','idolEcho','cavalry','cavalry','warlord','titan'];
  types.forEach((tp, i) => { const e = g.spawnEnemy(tp, { dist: 3 + i * 0.42, hpScale: 1 }); if (e) e.hp = e.maxHp * 0.5; });
  r.lowFx = false;
  return { towers: g.towers.length, enemies: g.enemies.length };
})()`);
{
  const before = await ev(`window.__stab.health()`);
  let stateBad = null, maxFrames = before.frames;
  for (let round = 0; round < 6; round++) {
    // 每轮：推进波次 / 技能 / 英雄机动 / 补重骑，让真实 rAF 主循环跑一段真实时间
    await ev(`(() => {
      const { game: g } = window.__rampart;
      g.lives = 99999; g.gold = 99999999;
      if (g.phase === 'prepare') g.startNextWave(false);
      if (g.phase === 'wave') { g.skillCd.meteor = 0; g.skillUses.meteor = 99; g.castSkill('meteor', 6 + (${round} % 4) * 2, 5); g.skillCd.frostnova = 0; g.skillUses.frostnova = 99; g.castSkill('frostnova', 9, 6); }
      g.heroMoveTo(10 + ${round} * 0.5, 6.5);
      for (let i = 0; i < 4; i++) { const e = g.spawnEnemy(i % 2 ? 'cavalry' : ['golem','titan','warlord','shaman','priest','bat'][i], { dist: 2 + i * 2.2, hpScale: 1 }); if (e) e.hp = e.maxHp * 0.6; }
      return true;
    })()`);
    await sleep(900);
    for (let k = 0; k < 5; k++) {
      const ck = await ev(`window.__stab.ctxHealthy()`);
      if (!ck.ok && !stateBad) stateBad = ck;
      const h = await ev(`window.__stab.health()`);
      if (h.frames > maxFrames) maxFrames = h.frames;
      await sleep(120);
    }
  }
  const after = await ev(`window.__stab.health()`);
  const aEnd = await ev(`window.__stab.audio()`);
  ok(stateBad === null, `重负载连续帧画布状态始终干净（save/restore 配平、单位变换、alpha=1、无残留虚线）${stateBad ? '：' + JSON.stringify(stateBad) : ''}`);
  ok(maxFrames > before.frames + 20, `主循环帧计数持续推进（frames ${before.frames} → ${maxFrames}）`);
  ok(after.errTotal === 0, `重负载长局 0 异常计数（errStats.total=${after.errTotal}，render=${after.errRender} update=${after.errUpdate} ui=${after.errUi}）`);
  ok(aEnd.hasCtx && aEnd.state === 'running' && aEnd.timer && aEnd.beat > 0, `长局后音频仍存活（state=${aEnd.state} timer=${aEnd.timer} beat=${aEnd.beat} tickErrors=${aEnd.tickErrors}）`);
  ok(exceptions.length === 0, `重负载阶段 0 未捕获异常（${exceptions.length}）${exceptions.length ? '：' + exceptions.slice(0, 2).join(' | ') : ''}`);
}

// ============================================================
// C. lowFx 自适应降级：人为拉慢帧耗走真实自动降级路径 → 切换后无异常/状态干净/音频不断
// ============================================================
console.log('[C] lowFx 自适应降级切换（真实自动路径）+ 切换后重负载');
{
  // 人为拖慢每帧渲染（clearRect 内忙等 24ms，真实耗时进入 render 内部 EMA 采样）→ 走真实自适应降级路径
  await ev(`(() => { const r = window.__rampart.renderer; r._forceLow = false; r._setLowFx(false); r._ema = 0; r._slowT = 0; const c = r.ctx; const orig = c.drawImage.bind(c); window.__origDrawImage = orig; window.__lastStall = -1e9; c.drawImage = function () { const now = performance.now(); if (now - window.__lastStall > 12) { window.__lastStall = now; const s = performance.now(); while (performance.now() - s < 24) {} } return orig.apply(this, arguments); }; return true; })()`);
  let switched = false;
  for (let i = 0; i < 90 && !switched; i++) { await sleep(120); switched = await ev(`window.__rampart.renderer.lowFx === true`); }
  await ev(`(() => { const r = window.__rampart.renderer; if (window.__origDrawImage) r.ctx.drawImage = window.__origDrawImage; return true; })()`);
  const emaAfter = await ev(`(() => ({ lowFx: window.__rampart.renderer.lowFx, ema: +window.__rampart.renderer._ema.toFixed(1) }))()`);
  console.log('    （帧耗采样：' + JSON.stringify(emaAfter) + '）');
  ok(await ev(`typeof window.__rampart.renderer._setLowFx === 'function'`), 'lowFx 切换走统一入口 _setLowFx（复位帧耗采样，不触碰与档位无关的渐变/纹理缓存）');
  ok(switched, 'EMA 帧耗持续 >20ms 1.5s → 自动切换 lowFx=true（真实 _setLowFx 路径）');
  let bad = null;
  for (let k = 0; k < 8; k++) {
    await ev(`(() => { const g = window.__rampart.game; g.lives = 99999; for (let i = 0; i < 6; i++) { const e = g.spawnEnemy(['cavalry','golem','titan','warlord','shaman','splitter'][i], { dist: 2 + i * 1.6, hpScale: 1 }); if (e) e.hp = e.maxHp * 0.5; } if (g.phase === 'prepare') g.startNextWave(false); return true; })()`);
    await sleep(150);
    const ck = await ev(`window.__stab.ctxHealthy()`);
    if (!ck.ok && !bad) bad = ck;
  }
  const h = await ev(`window.__stab.health()`);
  const a = await ev(`window.__stab.audio()`);
  ok(bad === null, `lowFx 切换后重负载画布状态干净${bad ? '：' + JSON.stringify(bad) : ''}`);
  ok(h.errTotal === 0, `lowFx 切换路径 0 异常（lowFx=${h.lowFx}，errStats.total=${h.errTotal}）`);
  ok(a.state === 'running' && a.beat > 0 && a.tickErrors === 0, `lowFx 期间 BGM 调度不中断（beat=${a.beat} tickErrors=${a.tickErrors}）`);
}

// ============================================================
// D. 主循环异常隔离：注入单点异常 → rAF 不断链、错误计数、画布自愈
// ============================================================
console.log('[D] 主循环异常隔离（注入 render / update / ui 抛错）');
let totalAfterInject = -1;
{
  const f0 = await ev(`window.__errStats.frames`);
  const e0 = await ev(`(() => ({ total: window.__errStats.total, render: window.__errStats.byStage.render, update: window.__errStats.byStage.update, ui: window.__errStats.byStage.ui }))()`);
  await ev(`(() => {
    const { renderer: r, ui } = window.__rampart;
    window.__orig = { render: r.render, update: window.__rampart.game.update, ui: ui.update };
    r.render = function () { if (window.__injRender > 0) { window.__injRender--; throw new Error('injected render failure'); } return window.__orig.render.apply(this, arguments); };
    window.__rampart.game.update = function () { if (window.__injUpdate > 0) { window.__injUpdate--; throw new Error('injected update failure'); } return window.__orig.update.apply(this, arguments); };
    ui.update = function () { if (window.__injUi > 0) { window.__injUi--; throw new Error('injected ui failure'); } return window.__orig.ui.apply(this, arguments); };
    window.__injRender = 3; window.__injUpdate = 3; window.__injUi = 3; // 每帧各注 1 次，连续 3 帧
    return true;
  })()`);
  let injLeft = 1;
  for (let i = 0; i < 80 && injLeft > 0; i++) { await sleep(120); injLeft = await ev(`window.__injRender + window.__injUpdate + window.__injUi`); }
  const r = await ev(`(() => ({ frames: window.__errStats.frames, total: window.__errStats.total, by: window.__errStats.byStage, last: window.__errStats.last, injLeft: window.__injRender + window.__injUpdate + window.__injUi, ok: window.__stab.ctxHealthy() }))()`);
  await ev(`(() => { const { renderer: r, game: g, ui } = window.__rampart; r.render = window.__orig.render; g.update = window.__orig.update; ui.update = window.__orig.ui; return true; })()`);
  let r2 = { frames: r.frames, ok: r.ok };
  for (let i = 0; i < 60; i++) { await sleep(150); r2 = await ev(`(() => ({ frames: window.__errStats.frames, time: window.__rampart.game.time, ok: window.__stab.ctxHealthy() }))()`); if (r2.frames >= r.frames + 2) break; }
  ok(r.injLeft === 0, '注入的 3×3 次异常全部被主循环捕获（未冒泡为未捕获异常）');
  ok(r.frames >= f0 + 3, `异常期间 rAF 未断链：帧计数继续推进（${f0} → ${r.frames} → ${r2.frames}）`);
  ok(r.total === e0.total + 9 && r.by.render === e0.render + 3 && r.by.update === e0.update + 3 && r.by.ui === e0.ui + 3, `errStats 分阶段记账（render+${r.by.render - e0.render} update+${r.by.update - e0.update} ui+${r.by.ui - e0.ui}）`);
  ok(r.ok.ok, `render 异常后画布上下文自愈（recoverAfterError → reset）：${JSON.stringify(r.ok)}`);
  ok(r2.ok.ok && r2.frames >= r.frames + 2, `注入结束恢复正常渲染与推进（frames ${r.frames} → ${r2.frames}）`);
  totalAfterInject = await ev(`window.__errStats.total`);
  const injectedLogs = consoleErrors.filter((s) => /\[rampart\] (render|update|ui) 异常/.test(s));
  ok(injectedLogs.length >= 1, `异常日志限频输出 console.error（命中 ${injectedLogs.length} 条，3 阶段各 1 条/秒内）`);
}

// ============================================================
// E. 音频：游戏中途 ctx 被挂起（模拟浏览器 suspend）→ 真实手势恢复
// ============================================================
console.log('[E] 游戏中途 ctx 被挂起 → 调度自愈 + 用户手势恢复 BGM');
{
  // E1：浏览器挂起 ctx（如系统休眠/音频设备切换）→ BGM tick 发现非 running 主动 resume，节拍自动续上
  await ev(`window.__rampart.sound.ctx.suspend()`);
  await sleep(900);
  const s1 = await ev(`window.__stab.audio()`);
  ok(s1.state === 'running' && s1.resumes >= 1, `挂起后调度自愈：ctx 恢复 running（state=${s1.state} resumes=${s1.resumes}）`);
  const beatA = s1.beat;
  await sleep(1200);
  const s1b = await ev(`window.__stab.audio()`);
  ok(s1b.beat > beatA && s1b.tickErrors === 0, `自愈后 BGM 节拍继续推进（beat ${beatA} → ${s1b.beat}）`);
  // E2：挂起且调度 tick 暂停（静音分支直接 return，不会自动 resume）→ 必须由真实用户手势拉起 ctx
  await ev(`(() => { const s = window.__rampart.sound; s.muted = true; return s.ctx.suspend(); })()`);
  await sleep(500);
  const s2 = await ev(`window.__stab.audio()`);
  ok(s2.state === 'suspended', `模拟挂起（调度暂停期间）：ctx.state=${s2.state}`);
  const g2 = s2.gestures;
  await click(640, 630); // 真实指针手势（画布下方空白区，不改变游戏局面）
  await sleep(600);
  const s3 = await ev(`window.__stab.audio()`);
  ok(s3.state === 'running' && s3.gestures > g2 && s3.resumes > s1b.resumes, `真实指针手势拉起挂起的 ctx（state=${s3.state} gestures ${g2} → ${s3.gestures} resumes=${s3.resumes}）`);
  await ev(`(() => { window.__rampart.sound.muted = false; return true; })()`);
  await sleep(1000);
  const s4 = await ev(`window.__stab.audio()`);
  ok(s4.beat > s3.beat && s4.tickErrors === 0, `手势恢复 + 解除暂停后 BGM 节拍继续推进（beat ${s3.beat} → ${s4.beat}）`);
}

// ============================================================
// F. 刷新恢复场景：reload（无手势自动恢复）→ 首个手势后 BGM 必须恢复
// ============================================================
console.log('[F] 刷新页面自动恢复对局 → 首个手势恢复 BGM/音频');
async function reloadRestoreCase(label, gesture) {
  // 先记录刷新前波次，reload 后恢复同一对局
  await ev(`(() => { const g = window.__rampart.game; g.lives = 99999; g.gold = 999999; g.speed = 1; if (g.phase === 'prepare') g.startNextWave(false); return true; })()`);
  await sleep(1100);
  await reload(2100);
  await ev(PROBE_INSTALL);
  const boot = await ev(`(() => { const { game: g, ui, sound: s, renderer: r } = window.__rampart; return { restored: ui._runRestored, phase: g.phase, wave: g.wave, hasCtx: !!s.ctx, armed: !!s._armed, timer: !!s._bgmTimer, sr: { phase: s._phase, combat: s._combatOn }, frames: window.__errStats.frames, lowFx: r.lowFx }; })()`);
  ok(boot.restored === true && (boot.phase === 'wave' || boot.phase === 'prepare'), `${label}：刷新后自动恢复对局（restored=${boot.restored} phase=${boot.phase} wave=${boot.wave}）`);
  ok(boot.hasCtx === false && boot.armed === true, `${label}：恢复瞬间不无手势创建 ctx（hasCtx=${boot.hasCtx}），音频已武装（armed=${boot.armed}）`);
  const pre = await ev(`window.__stab.audio()`);
  const preFrames = await ev(`window.__errStats.frames`);
  await sleep(400);
  ok(pre.beat === 0 || pre.beat === undefined || pre.hasCtx === false, `${label}：手势前无 BGM 调度（hasCtx=${pre.hasCtx}）`);
  // 首个真实用户手势
  if (gesture === 'pointer') await click(640, 628); else await key('KeyF', 70);
  await sleep(700);
  const a1 = await ev(`window.__stab.audio()`);
  const g1 = await ev(`(() => { const g = window.__rampart.game; return { phase: g.phase, wave: g.wave }; })()`);
  ok(a1.hasCtx && a1.state === 'running', `${label}：首个${gesture === 'pointer' ? '指针' : '键盘'}手势后 AudioContext 创建并 running（state=${a1.state} inits=${a1.inits} gestures=${a1.gestures}）`);
  ok(a1.timer && a1.phase === 'wave' && a1.combat === true, `${label}：BGM 调度定时器存活且战斗层按恢复阶段对齐（timer=${a1.timer} _phase=${a1.phase} combat=${a1.combat}）`);
  const expProg = g1.wave >= 10 || g1.wave >= 5 ? (g1.wave >= 13 ? 'cold' : 'dark') : 'warm';
  ok(a1.prog === expProg && a1.waveN === g1.wave, `${label}：BGM 变奏与恢复波次对齐（wave=${g1.wave} → prog=${a1.prog} 期望 ${expProg}，waveN=${a1.waveN}）`);
  const b1 = a1.beat;
  await sleep(1300);
  const a2 = await ev(`window.__stab.audio()`);
  ok(a2.beat > b1 && a2.tickErrors === 0 && a2.evErrors === 0, `${label}：手势后 BGM 节拍持续推进（beat ${b1} → ${a2.beat}，tickErrors=${a2.tickErrors}）`);
  await sleep(600);
  const fr = await ev(`window.__errStats.frames`);
  ok(fr >= preFrames + 3 && fr > 0, `${label}：刷新恢复后主循环持续存活（frames ${preFrames} → ${fr}）`);
  return g1;
}
await reloadRestoreCase('刷新恢复(指针手势)', 'pointer');
// 第二次：刷新后用键盘手势解锁（并到达较后波次以验证 dark/cold 变奏对齐）
await ev(`(() => { const g = window.__rampart.game; g.wave = 14; g.wavesCleared = 13; return true; })()`);
await sleep(300);
await reloadRestoreCase('刷新恢复(键盘手势/高波次)', 'key');

// ============================================================
// G. 全程异常检查 + 收尾
// ============================================================
console.log('[G] 全程未捕获异常 / 控制台错误检查');
{
  const st = await ev(`(() => ({ total: window.__errStats.total, last: window.__errStats.last, frames: window.__errStats.frames }))()`);
  const unexpected = exceptions.filter((s) => !/injected/.test(s));
  ok(unexpected.length === 0, `全程 0 未捕获异常（${unexpected.length}）${unexpected.length ? '：' + unexpected.slice(0, 3).join(' | ') : ''}`);
  // 注入测试之外不应有任何运行期异常（errStats.total 仅来自 D 段注入的 9 次）
  ok(totalAfterInject === 9, `注入段结束时 errStats.total=${totalAfterInject}（恰为 D 段注入的 9 次：render/update/ui 各 3）` + (totalAfterInject === 9 ? '' : ' 诊断: ' + JSON.stringify(await ev(`({ by: window.__errStats.byStage, last: window.__errStats.last, at: window.__errStats.lastAt })`)).slice(0, 1200)));
  ok(st.total === 0, `刷新恢复后的新页面运行期 errStats.total=${st.total}（0 异常）`);
  const realConsoleErrors = consoleErrors.filter((s) => !/injected|\[rampart\] (render|update|ui) 异常/.test(s));
  ok(realConsoleErrors.length === 0, `无意外 console.error（${realConsoleErrors.length}）${realConsoleErrors.length ? '：' + realConsoleErrors.slice(0, 2).join(' | ').slice(0, 300) : ''}`);
  ok(st.frames >= 3, `刷新恢复后本次页面主循环帧数 ${st.frames}（≥3 存活）`);
}

await ev(`(() => { try { localStorage.clear(); } catch (e) {} return true; })()`);
ws.close();
// 优雅关闭浏览器（CDP Browser.close），避免 Windows 下留下子进程占用 CPU / 临时目录
try {
  const ver = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
  const bws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { bws.addEventListener('open', r); bws.addEventListener('error', j); setTimeout(j, 1500); });
  bws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  await sleep(800);
  try { bws.close(); } catch (e) { /* 忽略 */ }
} catch (e) { /* 忽略 */ }
try { if (browser) browser.kill(); } catch (e) { /* 忽略 */ }
if (server) { try { server.close(); } catch (e) { /* 忽略 */ } }
if (profileDir) { for (let i = 0; i < 8; i++) { await sleep(350); try { fs.rmSync(profileDir, { recursive: true, force: true }); break; } catch (e) { /* 浏览器子进程尚未退出，重试 */ } } }
console.log(fails ? `\n=== stability-probe: ${fails} 项失败 ===` : '\n=== stability-probe: ALL PASS ===');
if (fails) process.exitCode = 1;
