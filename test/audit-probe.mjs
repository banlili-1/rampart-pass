// T26 审计回归探针（零依赖：Node 单测 + 自起静态服务 + 无头 Edge/Chromium + CDP）
// 覆盖本轮审计修复：
//  1) 音频：towerHit 事件按塔种透传 type 分键节流；音量 API 对 NaN/非法字符串/越界值净化；
//  2) 引擎：终局清场一并结算末波奖励 + 提前出波补记奖励（deferredWaveReward 不残留，maxGold/result.gold 同步）；
//  3) UI P0：切图后塔位查询走当前地图 SLOTS（非初始 pass 快照）——meadow 的 P 槽升级不抛错、A 槽弹层不偏移、空位射程预览不丢失；
//  4) UI P1：波次进行中暂停→重新开始不再误弹「第 0 波完成 · +0 金」toast；
//  5) 性能：世界地图 rAF 仅主菜单可见时运行（对局中暂停离屏重绘，回菜单恢复）；
//  6) 输入：设置弹层开启时 F 不穿透切换速度；长按 repeat 不重复触发；关闭后 F 正常；
//  7) 存档鲁棒：settings 音量被写成非法字符串时刷新→开局音频仍能正常 init/running（旧：NaN 写入 AudioParam 致 init 失败、整局无声）。
// 运行：node test/audit-probe.mjs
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

// ============================================================
// 0. Node 层单测（无浏览器）
// ============================================================
console.log('[0] Node 单测：音频净化 / 引擎终局结算 / 配置完整性');
{
  const { Sound } = await import('../js/audio.js');
  const s = new Sound();
  s.ctx = {}; s.enabled = true;
  s.master = { gain: { value: 0 } };
  s.musicBus = { gain: { value: 0.5 } }; s.sfxBus = { gain: { value: 1 } };
  const keys = []; s._ok = (k) => { keys.push(k); return true; }; s._tone = () => {}; s._noise = () => {};
  s.handleEvent('towerHit', { type: 'arrow' });
  s.handleEvent('towerHit', { type: 'tesla' });
  s.handleEvent('towerHit', { type: 'frost' });
  ok(keys.length === 3 && keys[0] === 'towerHit_arrow' && keys[1] === 'towerHit_tesla' && keys[2] === 'towerHit_frost',
    `towerHit 按塔种分键（${keys.join(',')}）—— 旧实现塌缩为单一 towerHit_x`);
  s.setVolume('abc'); ok(s.volume === 0.7, `setVolume('abc') 保留原值 0.7（${s.volume}）`);
  s.setVolume(NaN); s.setVolume(undefined); s.setVolume(null); ok(s.volume === 0.7, 'setVolume(NaN/undefined/null) 保持有限原值');
  s.setVolume('0.35'); ok(s.volume === 0.35, "setVolume('0.35') 生效 → 0.35");
  s.setVolume(2); ok(s.volume === 1, 'setVolume(2) 钳到 1');
  s.setVolume(-5); ok(s.volume === 0, 'setVolume(-5) 钳到 0');
  s.setMusicVolume('oops'); ok(s.musicVol === 0.5 && s.musicBus.gain.value === 0.5, 'setMusicVolume(非法) 保留 0.5 且总线值有限');
  s.setMusicVolume(3); ok(s.musicVol === 1 && s.musicBus.gain.value === 1, 'setMusicVolume(3) 钳到 1');
  s.setSfxVolume(NaN); ok(s.sfxVol === 1, 'setSfxVolume(NaN) 保留 1');
  s.setSfxVolume(0.25); ok(s.sfxVol === 0.25 && s.sfxBus.gain.value === 0.25, 'setSfxVolume(0.25) 生效');
  for (const k of ['volume', 'musicVol', 'sfxVol']) ok(Number.isFinite(s[k]), `音量字段 ${k}=${s[k]} 保持有限`);
  s._lastStinger = 123; s.handleEvent('begin', {}); ok(s._lastStinger === 0, '新开局（begin）解除收束乐句 6s 去重窗口');
}
{
  const { Game, syncMap } = await import('../js/engine.js');
  const { useMap, waveReward, EARLY_BONUS } = await import('../js/config.js');
  useMap('pass'); syncMap();
  const g = new Game(); g.begin();
  g.phase = 'wave'; g.wave = g.waveCount(); g.wavesCleared = g.wave - 1;
  g.enemies = []; g.spawnQueue = []; g.spawnPtr = 0;
  g.gold = 100; g.maxGold = 100; g.deferredWaveReward = 77; g.earlyKillActive = true;
  g.onWaveCleared();
  const exp = waveReward(g.wave) + 77;
  ok(g.phase === 'victory', `终局清场 → victory（wave=${g.wave}）`);
  ok(g.gold === 100 + exp && g.lastReward === exp, `终局一并结算末波+补记奖励 ${exp}（gold=${g.gold}, lastReward=${g.lastReward}）`);
  ok(g.deferredWaveReward === 0 && g.earlyKillActive === false, '终局后 deferredWaveReward=0、earlyKillActive=false（无残留）');
  ok(g.result && g.result.gold === g.gold && g.result.maxGold === g.gold && g.maxGold === g.gold, `result.gold/maxGold 已含终局奖励（${g.result && g.result.gold}/${g.result && g.result.maxGold}）`);
}
{
  const cfg = await import('../js/config.js');
  ok(cfg.MAP_ORDER.length === 16 && cfg.STAGE_COUNT === 16, `关卡数 16（MAP_ORDER=${cfg.MAP_ORDER.length}, STAGE_COUNT=${cfg.STAGE_COUNT}）`);
  const badW = [];
  for (const id of cfg.MAP_ORDER) for (let i = 0; i < cfg.MAPS[id].waves.length; i++) for (const [tp, n] of cfg.MAPS[id].waves[i].groups) {
    if (!cfg.ENEMIES[tp] || !(n > 0)) badW.push(`${id}#${i + 1}:${tp}×${n}`);
  }
  ok(badW.length === 0, `全部关卡波次敌型/数量有效（异常 ${badW.length}）`);
  const ids = cfg.ACHIEVEMENTS.map((a) => a.id);
  ok(new Set(ids).size === ids.length && ['minimalist', 'aggressive_caller', 'knight_ace', 'hard_will', 'flawless_campaign'].every((k) => ids.includes(k)), `成就 id 唯一且含 T22 行为成就（${ids.length} 项）`);
}

// ============================================================
// 1. 静态服务
// ============================================================
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  try {
    const u = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = u === '/' ? '/index.html' : u;
    const fp = path.join(ROOT, rel);
    if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(fp).pipe(res);
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/index.html`;

// ============================================================
// 2. 浏览器 + CDP
// ============================================================
let browser = null, profileDir = null;
const CDP_PORT = 9500 + Math.floor(Math.random() * 300);
if (!process.env.AUDIT_URL) {
  const exe = [
    process.env.AUDIT_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean).find((p) => { try { return fs.existsSync(p); } catch (e) { return false; } });
  if (!exe) { console.log('未找到 Chromium 内核浏览器'); server.close(); process.exit(1); }
  // T32：测试临时目录落在 D 盘项目 test/_tmp（不再占 C 盘 TEMP）
  const tmpRoot = path.join(import.meta.dirname, '_tmp');
  try { fs.mkdirSync(tmpRoot, { recursive: true }); } catch (e) {}
  profileDir = fs.mkdtempSync(path.join(tmpRoot, 'rampart-audit-'));
  browser = spawn(exe, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, '--autoplay-policy=user-gesture-required', '--window-size=1280,720', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    await sleep(250);
    try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); if (r.ok) up = true; } catch (e) { /* wait */ }
  }
  if (!up) { console.log('浏览器调试端口未就绪'); try { browser.kill(); } catch (e) {} server.close(); process.exit(1); }
}
const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let msgId = 0; const pending = new Map(); const exceptions = []; const consoleErrors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    exceptions.push((d.exception && d.exception.description) || d.text || 'exception');
  }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push(m.params.args.map((a) => a.value || a.description || '').join(' '));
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
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}
async function clickEl(sel) {
  const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); if (!b.width || !b.height) return null; return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  if (!r) throw new Error('元素不可点击: ' + sel);
  await click(r.x, r.y);
}
async function reload(wait = 1800) { await send('Page.reload', { ignoreCache: true }); await sleep(wait); }
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: BASE }); await sleep(1700);
await ev(`(() => { try { localStorage.clear(); } catch (e) {} return true; })()`);
await reload(1900);

// ============================================================
// [1] 世界地图 rAF：主菜单运行
// ============================================================
console.log('[1] 主菜单：世界地图 rAF 运行');
{
  const w0 = await ev(`(() => { const w = window.__rampart.ui.worldmap; return { raf: w._raf, paused: w._paused, t: w._t }; })()`);
  await sleep(650);
  const w1 = await ev(`(() => { const w = window.__rampart.ui.worldmap; return { raf: w._raf, paused: w._paused, t: w._t }; })()`);
  ok(w0.raf !== 0 && w0.paused === false, `主菜单世界地图 rAF 运行（raf=${w0.raf} paused=${w0.paused}）`);
  ok(w1.t > w0.t, `主菜单世界地图持续重绘（_t ${w0.t.toFixed(1)} → ${w1.t.toFixed(1)}）`);
}

// ============================================================
// [2] P0：非 pass 地图塔位查询（meadow：P 槽升级 / A 槽弹层定位 / 射程预览）
// ============================================================
console.log('[2] P0 回归：meadow 地图槽位 UI（P 槽升级不抛错 / A 槽弹层不偏移 / 射程预览有效）');
let meadowSlotP = null, meadowSlotA = null;
{
  await ev(`(() => { const { ui } = window.__rampart; ui.selectedMapId = 'meadow'; ui.selectedModeId = 'normal'; ui.previewContext(); ui.refreshMenu(); return true; })()`);
  await sleep(180);
  await clickEl('#btn-start'); await sleep(450);
  const h = await ev(`(() => { const { game, ui } = window.__rampart; return { phase: game.phase, paused: !!ui.worldmap._paused }; })()`);
  ok(h.phase === 'prepare', `meadow 开局进入 prepare（phase=${h.phase}）`);
  await ev(`(() => { window.__rampart.game.gold = 99999; return true; })()`); // 保证后续建造/升级不因金币不足被拒
  // 射程预览（旧：SLOT_BY_ID 无 P → preview=null）
  const pv = await ev(`(async () => { const cfg = await import('./js/config.js'); const { ui } = window.__rampart; const s = cfg.SLOTS.find((x) => x.id === 'P'); ui.view.selectedType = 'arrow'; ui.view.hoverSlot = 'P'; ui.refreshPreview(); return { sx: s.x, sy: s.y, pv: ui.view.preview }; })()`);
  ok(pv.pv && pv.pv.x === pv.sx && pv.pv.y === pv.sy, `P 槽空位射程预览命中当前地图坐标 (${pv.pv ? pv.pv.x + ',' + pv.pv.y : 'null'})`);
  await ev(`(() => { const { ui } = window.__rampart; ui.view.selectedType = null; ui.view.hoverSlot = null; ui.refreshPreview(); return true; })()`); // 清除预览态（否则点空位=直接建造而非弹建造菜单）
  // 真实点击 P 槽 → 建造菜单 → 建箭塔
  const coords = await ev(`(async () => { const cfg = await import('./js/config.js'); const s = cfg.SLOTS.find((x) => x.id === 'P'); const p = window.__rampart.renderer.gridToViewport(s.x, s.y); return p; })()`);
  await click(coords.x, coords.y); await sleep(180);
  const menuOpen = await ev(`(() => ({ hidden: document.getElementById('popover').hidden, act: !!document.querySelector('#popover [data-act="build"]') }))()`);
  ok(!menuOpen.hidden && menuOpen.act, '点击 P 槽弹出建造菜单');
  await clickEl('#popover [data-act="build"][data-type="arrow"]'); await sleep(200);
  ok(await ev(`!!window.__rampart.game.towerAt('P')`), 'P 槽建成箭塔（engine 认可）');
  // 再次点击 P 槽 → 塔面板 → 点击升级（旧：openTowerPanel(undefined) → TypeError，面板不刷新）
  const exc0 = exceptions.length;
  await click(coords.x, coords.y); await sleep(200);
  await clickEl('#popover [data-act="upgrade"]'); await sleep(220);
  const up = await ev(`(() => { const g = window.__rampart.game; const tw = g.towerAt('P'); const pop = document.getElementById('popover'); return { level: tw && tw.level, hidden: pop.hidden, text: pop.textContent || '', panelSlot: window.__rampart.ui.panelSlot }; })()`);
  ok(up.level === 2, `P 槽箭塔升至 Lv.2（level=${up.level}）`);
  ok(exceptions.length === exc0, `升级点击 0 未捕获异常（旧实现抛 TypeError；新增 ${exceptions.length - exc0}）`);
  ok(!up.hidden && /Lv\.2/.test(up.text) && up.panelSlot === 'P', `升级后塔面板原地刷新为 Lv.2（panelSlot=${up.panelSlot}）`);
  // A 槽（旧：查到 pass 的同名 A，坐标错位弹层偏移）
  const ptA = await ev(`(async () => { const cfg = await import('./js/config.js'); const s = cfg.SLOTS.find((x) => x.id === 'A'); return window.__rampart.renderer.gridToViewport(s.x, s.y); })()`);
  await click(ptA.x, ptA.y); await sleep(180);
  ok(await ev(`!!document.querySelector('#popover [data-act="build"]')`), '点击 meadow A 槽弹出建造菜单');
  await clickEl('#popover [data-act="build"][data-type="arrow"]'); await sleep(220);
  await click(ptA.x, ptA.y); await sleep(180);
  await clickEl('#popover [data-act="upgrade"]'); await sleep(220);
  const rect = await ev(`(() => { const p = document.getElementById('popover'); const b = p.getBoundingClientRect(); const g = window.__rampart.game; const tw = g.towerAt('A'); return { l: b.left, w: b.width, hidden: p.hidden, level: tw && tw.level, panelSlot: window.__rampart.ui.panelSlot }; })()`);
  const cx = rect.l + rect.w / 2;
  ok(rect.level === 2 && !rect.hidden, `meadow A 槽建成并升至 Lv.2（level=${rect.level}）`);
  ok(Math.abs(cx - ptA.x) <= 3, `A 槽升级后塔面板仍锚定 meadow A 槽（中心偏差 ${Math.abs(cx - ptA.x).toFixed(1)}px；旧实现偏移约 22px）`);
}

// ============================================================
// [3] 性能：对局中世界地图 rAF 暂停；回菜单恢复
// ============================================================
console.log('[3] 对局中世界地图 rAF 暂停（离屏重绘停摆）/ 回菜单恢复');
{
  const a = await ev(`(() => { const w = window.__rampart.ui.worldmap; return { raf: w._raf, paused: w._paused, t: w._t }; })()`);
  await sleep(320);
  const b = await ev(`(() => { const w = window.__rampart.ui.worldmap; return { raf: w._raf, paused: w._paused, t: w._t }; })()`);
  ok(a.paused === true && a.raf === 0, `对局中世界地图已暂停（paused=${a.paused} raf=${a.raf}）`);
  ok(b.t === a.t, `对局中世界地图不再重绘（_t 保持 ${a.t.toFixed(1)}）`);
}

// ============================================================
// [4] P1：波次中暂停→重新开始不再误弹「第 0 波完成 · +0 金」
// ============================================================
console.log('[4] P1 回归：波次中暂停 → 重新开始（无误导 toast）');
{
  await ev(`(() => { const g = window.__rampart.game; g.startNextWave(false); return g.phase; })()`);
  await sleep(320);
  const before = await ev(`(() => { const { game: g, ui } = window.__rampart; return { phase: g.phase, prev: ui._prevPhase, wave: g.wave }; })()`);
  ok(before.phase === 'wave' && before.wave === 1, `真实进入第 1 波（phase=${before.phase} wave=${before.wave} prev=${before.prev}）`);
  await clickEl('#btn-pause'); await sleep(200);
  ok(await ev(`window.__rampart.game.paused === true`), '暂停按钮生效');
  await clickEl('#btn-restart'); await sleep(200);
  const after = await ev(`(() => { const { game: g, ui } = window.__rampart; const t = document.getElementById('toast'); return { phase: g.phase, wave: g.wave, paused: g.paused, toastHidden: t.hidden, toastText: t.textContent, prev: ui._prevPhase }; })()`);
  ok(after.phase === 'prepare' && after.wave === 0 && after.paused === false, `重开回到 prepare/wave=0（phase=${after.phase} wave=${after.wave}）`);
  ok(after.toastHidden === true || !/波\s*0|完成.*奖励/.test(after.toastText), `无误导性清场 toast（hidden=${after.toastHidden} text="${after.toastText}"）`);
}

// ============================================================
// [5] 输入：设置弹层开启时 F 不穿透 / repeat 不重复触发
// ============================================================
console.log('[5] 输入防护：设置弹层打开时 F 不切速；keydown repeat 连发不连翻；关闭后正常');
{
  await ev(`(() => { const { ui } = window.__rampart; ui.openModal('settings'); return ui._modalKind; })()`);
  await sleep(80);
  const s0 = await ev(`(() => { const { game: g, ui } = window.__rampart; window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', repeat: false, bubbles: true })); return { speed: g.speed, modal: ui._modalKind }; })()`);
  ok(s0.modal === 'settings' && s0.speed === 1, `设置弹层打开时按 F 不切换速度（speed=${s0.speed}）`);
  await ev(`window.__rampart.ui.closeModal(); true`);
  const s1 = await ev(`(() => { const g = window.__rampart.game; window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', repeat: true, bubbles: true })); return g.speed; })()`);
  ok(s1 === 1, `repeat=true 的 F 连发被忽略（speed=${s1}）`);
  const s2 = await ev(`(() => { const g = window.__rampart.game; window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', repeat: false, bubbles: true })); return g.speed; })()`);
  ok(s2 === 2, `正常按 F 仍可切换速度（speed=${s2}）`);
  await ev(`(() => { window.__rampart.game.speed = 1; return true; })()`);
}

// ============================================================
// [6] 音频：真实手势后 BGM running + towerHit 按塔种分键（旧：towerHit_x）
// ============================================================
console.log('[6] 音频运行时：BGM 调度存活 + towerHit 分键节流');
{
  const a = await ev(`(() => { const s = window.__rampart.sound; if (!s.ctx) return { hasCtx: false }; s._last = {}; s.handleEvent('towerHit', { type: 'arrow' }); const k1 = Object.keys(s._last)[0]; s._last = {}; s.handleEvent('towerHit', { type: 'tesla' }); const k2 = Object.keys(s._last)[0]; return { hasCtx: true, state: s.ctx.state, timer: s._bgmTimer != null, evErrors: s._stats.evErrors, k1, k2, tickErrors: s._stats.tickErrors }; })()`);
  ok(a.hasCtx && a.state === 'running' && a.timer, `真实手势开局后音频 running + BGM 定时器存活（state=${a.state} timer=${a.timer}）`);
  ok(a.evErrors === 0 && a.k1 === 'towerHit_arrow' && a.k2 === 'towerHit_tesla', `towerHit 事件按塔种分键（${a.k1} / ${a.k2}，evErrors=${a.evErrors}）`);
}

// ============================================================
// [7] 回主菜单：世界地图 rAF 恢复
// ============================================================
console.log('[7] 回主菜单后世界地图 rAF 恢复');
{
  await ev(`window.__rampart.ui.toMenu(); true`); await sleep(220);
  const w0 = await ev(`(() => { const w = window.__rampart.ui.worldmap; return { raf: w._raf, paused: w._paused, t: w._t }; })()`);
  await sleep(650);
  const w1 = await ev(`(() => { const w = window.__rampart.ui.worldmap; return { raf: w._raf, paused: w._paused, t: w._t }; })()`);
  ok(w0.paused === false && w0.raf !== 0, `回菜单世界地图恢复 rAF（paused=${w0.paused} raf=${w0.raf}）`);
  ok(w1.t > w0.t, `回菜单世界地图重新重绘（_t ${w0.t.toFixed(1)} → ${w1.t.toFixed(1)}）`);
}

// ============================================================
// [8] 存档鲁棒：settings 音量被写成非法字符串 → 刷新后开局音频仍能 init/running
// ============================================================
console.log('[8] 损坏 settings（音量="oops"）刷新 → 开局音频自愈');
{
  await ev(`(async () => { const m = await import('./js/store.js'); m.store.data.settings.volume = 'oops'; m.store.data.settings.musicVol = 'oops'; m.store.data.settings.sfxVol = 'oops'; m.store.save(); return true; })()`);
  await reload(1900);
  const v = await ev(`(() => { const s = window.__rampart.sound; return { volume: s.volume, musicVol: s.musicVol, sfxVol: s.sfxVol, modal: window.__rampart.ui._modalKind }; })()`);
  ok(v.volume === 0.7 && v.musicVol === 0.5 && v.sfxVol === 1, `非法音量字符串保留默认值（volume=${v.volume} music=${v.musicVol} sfx=${v.sfxVol}）`);
  await clickEl('#btn-start'); await sleep(900);
  const a = await ev(`(() => { const s = window.__rampart.sound; const g = window.__rampart.game; return { phase: g.phase, hasCtx: !!s.ctx, state: s.ctx ? s.ctx.state : null, timer: s._bgmTimer != null, lastError: s._stats.lastError, ticks: s._stats.ticks, beat: s._beat }; })()`);
  ok(a.phase === 'prepare', `刷新后真实点击可正常开局（phase=${a.phase}）`);
  ok(a.hasCtx && a.state === 'running' && a.timer && !a.lastError, `损坏音量存档下音频 init 成功且 running（state=${a.state} timer=${a.timer} lastError=${a.lastError}）`);
  await sleep(700);
  const a2 = await ev(`(() => { const s = window.__rampart.sound; return { ticks: s._stats.ticks, beat: s._beat }; })()`);
  ok(a2.ticks > a.ticks && a2.beat > a.beat, `BGM 调度推进（ticks ${a.ticks} → ${a2.ticks}，beat ${a.beat} → ${a2.beat}）`);
}

// ============================================================
// [9] 多轮重开 + 画布状态健康 + 全程异常统计
// ============================================================
console.log('[9] 多轮重开 / 切图稳定性与画布状态');
{
  for (let round = 0; round < 3; round++) {
    await ev(`(() => { const { game: g, renderer: r } = window.__rampart; g.gold = 999999; g.lives = 9999; const slots = ['A','B','C','D']; const ts = ['arrow','mage','barracks','artillery']; slots.forEach((s, i) => { if (!g.towerAt(s)) { g.build(s, ts[i]); g.upgrade(s); } }); if (g.phase === 'prepare') g.startNextWave(false); for (let i = 0; i < 8; i++) { const e = g.spawnEnemy(['militia','cavalry','bat','golem'][i % 4], { dist: 3 + i * 2 }); if (e) e.hp = e.maxHp * 0.6; } g.skillCd.meteor = 0; g.skillUses.meteor = 99; g.castSkill('meteor', 8, 5); return true; })()`);
    await sleep(280);
    await ev(`window.__rampart.ui.restart(); true`); await sleep(180);
    const st = await ev(`(() => { const { game: g, renderer: r } = window.__rampart; const c = r.ctx; const t = c.getTransform(); return { phase: g.phase, lowFx: r.lowFx, a: +t.a.toFixed(3), d: +t.d.toFixed(3), e: +t.e.toFixed(3), f: +t.f.toFixed(3), alpha: c.globalAlpha, dash: c.getLineDash().length, corpses: r._corpses.length }; })()`);
    ok(st.phase === 'prepare' && !st.lowFx && st.a === 1 && st.d === 1 && st.e === 0 && st.f === 0 && st.alpha === 1 && st.dash === 0, `第 ${round + 1} 轮重开：画布状态干净（phase=${st.phase} lowFx=${st.lowFx} transform=[${st.a},${st.d},${st.e},${st.f}] alpha=${st.alpha} dash=${st.dash}）`);
  }
  const errs = await ev(`(() => { const e = window.__errStats; return { total: e.total, update: e.byStage.update, render: e.byStage.render, ui: e.byStage.ui }; })()`);
  ok(errs.total === 0, `多轮重开全程 errStats.total=${errs.total}（update=${errs.update} render=${errs.render} ui=${errs.ui}）`);
}

// ============================================================
// [10] 全程未捕获异常 / console.error
// ============================================================
console.log('[10] 全程异常统计');
{
  // 刷新窗口后旧页面 console 不计；仅统计刷新后新页面的 console.error
  ok(exceptions.length === 0, `全程 0 未捕获异常（${exceptions.length}）${exceptions.length ? '：' + exceptions[0].slice(0, 160) : ''}`);
  const unexpected = consoleErrors.filter((s) => !/favicon/.test(s));
  ok(unexpected.length === 0, `全程 0 console.error（${unexpected.length}）${unexpected.length ? '：' + unexpected[0].slice(0, 160) : ''}`);
}

// ---------- 收尾 ----------
try { ws.close(); } catch (e) {}
if (browser) { try { browser.kill(); } catch (e) {} }
try { if (profileDir) fs.rmSync(profileDir, { recursive: true, force: true }); } catch (e) {}
server.close();
console.log(fails ? `\n=== audit-probe: ${fails} FAIL ===` : '\n=== audit-probe: ALL PASS ===');
process.exitCode = fails ? 1 : 0;
