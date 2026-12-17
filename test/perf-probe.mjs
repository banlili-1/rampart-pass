// T27 性能探针（无头 Edge + CDP，零依赖）：量化「主菜单空闲」「对局波次中」的主线程/各渲染阶段成本。
// 运行：node test/perf-probe.mjs [--tag=baseline|after] [--sec=10]
//   输出：控制台对比表 + test/perf-<tag>.json（未传 --tag 仅打印不落盘）
// 口径：
//   - 阶段耗时：在页面内包裹 renderer.render / game.update / ui.update / worldmap._render，用 performance.now() 累加（含嵌套时重叠，读数看「总毫秒」而非求和）
//   - 主线程忙碌：CDP Performance.getMetrics 的 TaskDuration / ScriptDuration 增量 ÷ 实际墙钟（含光栅/样式/布局/脚本）
//   - 回调节奏：CDP 取 rAF 实际执行次数（errStats.frames 增量）、浏览器 side BeginFrame 不计
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const argOf = (name, def) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
};
const TAG = argOf('tag', '');
const SEC = Number(argOf('sec', '10'));

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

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

const candidates = [
  process.env.STAB_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
].filter(Boolean);
const exe = candidates.find((p) => { try { return fs.existsSync(p); } catch (e) { return false; } });
if (!exe) { console.log('未找到 Chromium 内核浏览器（可用 STAB_BROWSER 指定）'); process.exit(1); }
const CDP_PORT = 9700 + Math.floor(Math.random() * 200);
// T32：测试临时目录落在 D 盘项目 test/_tmp（不再占 C 盘 TEMP）
const tmpRoot = path.join(import.meta.dirname, '_tmp');
try { fs.mkdirSync(tmpRoot, { recursive: true }); } catch (e) {}
const profileDir = fs.mkdtempSync(path.join(tmpRoot, 'rampart-perf-'));
const browser = spawn(exe, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, '--window-size=1280,720', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
let up = false;
for (let i = 0; i < 60 && !up; i++) {
  await sleep(250);
  try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); if (r.ok) up = true; } catch (e) { /* 等待启动 */ }
}
if (!up) { console.log('浏览器调试端口未就绪'); try { browser.kill(); } catch (e) {} process.exit(1); }

const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let msgId = 0; const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
await new Promise((r) => ws.addEventListener('open', r));
const send = (method, params = {}) => new Promise((res) => { const i = ++msgId; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  const res = r.result || {};
  if (res.exceptionDetails) throw new Error('页面脚本异常: ' + JSON.stringify(res.exceptionDetails).slice(0, 500));
  return res.result ? res.result.value : undefined;
}

await send('Page.enable'); await send('Runtime.enable'); await send('Performance.enable');
await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

// 页面内埋点：包裹各阶段函数（实例属性覆盖，主循环/UI 走属性查找 → 生效）
const INSTALL = `(() => {
  const { renderer: r, game: g, ui } = window.__rampart;
  const wm = ui.worldmap;
  const P = (window.__perf = { render: { n: 0, ms: 0 }, update: { n: 0, ms: 0 }, ui: { n: 0, ms: 0 }, wm: { n: 0, ms: 0 }, wmTick: { n: 0 }, fx: 0 });
  const wrap = (obj, key, slot, countOn) => {
    const orig = obj[key];
    obj[key] = function () {
      const t0 = performance.now();
      try { return orig.apply(this, arguments); } finally { P[slot].n++; P[slot].ms += performance.now() - t0; }
    };
  };
  wrap(r, 'render', 'render');
  wrap(g, 'update', 'update');
  wrap(ui, 'update', 'ui');
  if (wm && wm._render) wrap(wm, '_render', 'wm');
  window.__perfReset = () => { for (const k of ['render', 'update', 'ui', 'wm']) { P[k].n = 0; P[k].ms = 0; } };
  window.__perfSnap = () => ({
    render: { n: P.render.n, ms: +P.render.ms.toFixed(2) }, update: { n: P.update.n, ms: +P.update.ms.toFixed(2) },
    ui: { n: P.ui.n, ms: +P.ui.ms.toFixed(2) }, wm: { n: P.wm.n, ms: +P.wm.ms.toFixed(2) },
    frames: window.__errStats.frames, enemies: g.enemies.length, towers: g.towers.length, phase: g.phase, wave: g.wave,
    lowFx: r.lowFx, ema: +r._ema.toFixed(2), wmRafPaused: !!(wm && wm._paused),
    canvas: { w: r.canvas.width, h: r.canvas.height, cssW: r.canvas.clientWidth, cssH: r.canvas.clientHeight }, wmCanvas: wm ? { w: wm.canvas.width, h: wm.canvas.height } : null,
  });
  return true;
})()`;

async function metrics() {
  const r = await send('Performance.getMetrics');
  const o = {};
  for (const m of (r.result && r.result.metrics) || []) o[m.name] = m.value;
  return o;
}

// 采样窗口：CDP 指标 + 页面埋点 + 独立 rAF 间隔探针（测浏览器实际交付帧间隔）
async function measure(label, ms) {
  await ev(`window.__perfReset(); (() => {
    window.__iv = [];
    let last = 0, on = true;
    window.__ivStop = () => { on = false; };
    const loop = (t) => { if (!on) return; if (last) window.__iv.push(t - last); last = t; requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  })()`);
  const m0 = await metrics();
  const w0 = await ev(`performance.now()`);
  await sleep(ms);
  const w1 = await ev(`performance.now()`);
  const m1 = await metrics();
  const snap = await ev(`(() => { window.__ivStop(); const a = window.__iv.slice().sort((x, y) => x - y); const s = window.__perfSnap(); const avg = a.length ? a.reduce((p, c) => p + c, 0) / a.length : 0; s.rafIv = { n: a.length, avg: +avg.toFixed(1), p50: +(a[Math.floor(a.length * 0.5)] || 0).toFixed(1), p95: +(a[Math.floor(a.length * 0.95)] || 0).toFixed(1) }; return s; })()`);
  const loop = await ev(`window.__rampartLoop ? window.__rampartLoop() : null`);
  const wall = (w1 - w0) / 1000;
  const d = (k) => (m1[k] || 0) - (m0[k] || 0);
  const sec = wall;
  return {
    label, wallSec: +wall.toFixed(2), loop,
    render: { n: snap.render.n, fps: +(snap.render.n / sec).toFixed(1), msPerCall: snap.render.n ? +(snap.render.ms / snap.render.n).toFixed(3) : 0, msPerSec: +(snap.render.ms / sec).toFixed(1), cpuPct: +(snap.render.ms / (wall * 1000) * 100).toFixed(1) },
    update: { n: snap.update.n, fps: +(snap.update.n / sec).toFixed(1), msPerCall: snap.update.n ? +(snap.update.ms / snap.update.n).toFixed(3) : 0, msPerSec: +(snap.update.ms / sec).toFixed(1), cpuPct: +(snap.update.ms / (wall * 1000) * 100).toFixed(1) },
    ui: { n: snap.ui.n, fps: +(snap.ui.n / sec).toFixed(1), msPerCall: snap.ui.n ? +(snap.ui.ms / snap.ui.n).toFixed(3) : 0, msPerSec: +(snap.ui.ms / sec).toFixed(1), cpuPct: +(snap.ui.ms / (wall * 1000) * 100).toFixed(1) },
    worldmap: { n: snap.wm.n, fps: +(snap.wm.n / sec).toFixed(1), msPerCall: snap.wm.n ? +(snap.wm.ms / snap.wm.n).toFixed(3) : 0, msPerSec: +(snap.wm.ms / sec).toFixed(1), cpuPct: +(snap.wm.ms / (wall * 1000) * 100).toFixed(1) },
    mainFrames: snap.frames - (snap.frames0 || 0), phase: snap.phase, wave: snap.wave, enemies: snap.enemies, towers: snap.towers, lowFx: snap.lowFx, ema: snap.ema, wmRafPaused: snap.wmRafPaused, canvas: snap.canvas, wmCanvas: snap.wmCanvas,
    rafIv: snap.rafIv,
    cdp: {
      taskMsPerSec: +(d('TaskDuration') / sec * 1000).toFixed(1), busyPct: +(d('TaskDuration') / wall * 100).toFixed(1),
      scriptMsPerSec: +(d('ScriptDuration') / sec * 1000).toFixed(1), scriptPct: +(d('ScriptDuration') / wall * 100).toFixed(1),
      layoutMsPerSec: +(d('LayoutDuration') / sec * 1000).toFixed(1), styleMsPerSec: +(d('RecalcStyleDuration') / sec * 1000).toFixed(1),
      jsHeapMB: +((m1.JSHeapUsedSize || 0) / 1048576).toFixed(2),
    },
  };
}

// 渲染子阶段细分（--sub=1）：包裹 Renderer.prototype 各 draw* 方法，统计对局中每帧各层 JS 耗时（不含浏览器光栅）
const SUB_INSTALL = `(() => {
  const R = Object.getPrototypeOf(window.__rampart.renderer);
  const names = ['drawClouds','drawZone','drawAmbient','drawCorpses','updateAim','drawRange','drawSkillPreview','_drawHeroTarget','drawProjectileGround','drawEmptySlot','drawTower','drawSoldier','drawEnemy','drawHero','drawProjectiles','drawHeroWaves','_drawHeroRespawn','_updateFx','_drawFx','drawEffect','drawText'];
  const S = (window.__perf.sub = {});
  for (const k of names) S[k] = 0;
  for (const k of names) { const o = R[k]; if (typeof o !== 'function') continue; R[k] = function () { const t0 = performance.now(); try { return o.apply(this, arguments); } finally { window.__perf.sub[k] += performance.now() - t0; } }; }
  return true;
})()`;

const report = { at: new Date().toISOString(), userAgent: '', sec: SEC, cases: {} };
await send('Page.navigate', { url: BASE }); await sleep(1600);
await ev(`(() => { try { localStorage.clear(); } catch (e) {} return true; })()`);
await send('Page.reload', { ignoreCache: true }); await sleep(2600);
report.userAgent = await ev(`navigator.userAgent`);

// ---------- A. 主菜单（世界地图选关）空闲 ----------
await ev(INSTALL);
{
  const frames0 = await ev(`window.__errStats.frames`);
  const a = await measure('menu-idle', SEC * 1000);
  a.mainFrames = (await ev(`window.__errStats.frames`)) - frames0;
  report.cases.menuIdle = a;
}
// 拖拽/滚动期间世界地图帧率（检验降帧是否只在空闲生效）
{
  const drag = await ev(`(async () => {
    const wm = window.__rampart.ui.worldmap; const c = wm.canvas; const r = c.getBoundingClientRect();
    window.__perfReset(); const f0 = window.__errStats.frames;
    const x0 = r.left + r.width * 0.6, y = r.top + r.height * 0.5;
    c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x0, clientY: y, pointerId: 1, bubbles: true }));
    const t0 = performance.now();
    await new Promise((res) => { const step = () => { const k = (performance.now() - t0) / 1200; c.dispatchEvent(new PointerEvent('pointermove', { clientX: x0 - k * 300, clientY: y, pointerId: 1, bubbles: true })); if (k < 1) requestAnimationFrame(step); else res(); }; step(); });
    c.dispatchEvent(new PointerEvent('pointerup', { clientX: x0 - 300, clientY: y, pointerId: 1, bubbles: true }));
    const dt = (performance.now() - t0) / 1000;
    const s = window.__perfSnap();
    return { sec: +dt.toFixed(2), wmFps: +(s.wm.n / dt).toFixed(1), wmMsPerCall: s.wm.n ? +(s.wm.ms / s.wm.n).toFixed(3) : 0, mainFrames: s.frames - f0, scroll: Math.round(wm.scroll) };
  })()`);
  report.cases.menuDrag = drag;
  await sleep(900);
}

// ---------- B. 对局波次中 ----------
await ev(`document.getElementById('btn-start').click()`); await sleep(400);
await ev(`(() => { const g = window.__rampart.game; g.gold = 999999; g.lives = 999; ['A','B','C','D','E','F'].forEach((s, i) => { const t = ['arrow','mage','barracks','artillery','frost','tesla'][i]; if (!g.towerAt(s)) { g.build(s, t); } }); g.towers.slice(0, 6).forEach((t) => { if (t.level < 2) g.upgrade(t.slotId); }); g.startNextWave(false); return true; })()`);
await sleep(1200);
await ev(`(() => { const g = window.__rampart.game; ['militia','militia','militia','scout','wolf','swarm','shield','golem','cavalry','bat','bat','priest'].forEach((tp, i) => { try { g.spawnEnemy(tp, { dist: 3 + i * 2.2 }); } catch (e) {} }); return g.enemies.length; })()`);
report.cases.phase0 = await ev(`(() => { const g = window.__rampart.game; return { phase: g.phase, wave: g.wave, enemies: g.enemies.length, towers: g.towers.length }; })()`);
{
  const frames0 = await ev(`window.__errStats.frames`);
  if (argOf('sub', '') === '1') await ev(SUB_INSTALL);
  if (argOf('cpu', '') === '1') { await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 200 }); await send('Profiler.start'); }
  const b = await measure('combat', SEC * 1000);
  if (argOf('cpu', '') === '1') {
    const pr = await send('Profiler.stop');
    const prof = pr.result && pr.result.profile;
    if (prof) {
      const byId = new Map(); for (const n of prof.nodes) byId.set(n.id, n);
      const self = new Map(); const dt = prof.timeDeltas || []; const samples = prof.samples || [];
      let tot = 0;
      for (let i = 0; i < samples.length; i++) { const d = dt[i] || 0; tot += d; const n = byId.get(samples[i]); if (!n) continue; const f = n.callFrame; const k = (f.functionName || '(anon)') + ' @' + (f.url || '').split('/').pop() + ':' + f.lineNumber; self.set(k, (self.get(k) || 0) + d); }
      report.cases.cpuTop = [...self.entries()].sort((x, y) => y[1] - x[1]).slice(0, 22).map(([k, v]) => ({ fn: k, ms: +(v / 1000).toFixed(1), pct: +(v / tot * 100).toFixed(1) }));
    }
  }
  b.mainFrames = (await ev(`window.__errStats.frames`)) - frames0;
  if (argOf('sub', '') === '1') report.cases.combatSub = await ev(`(() => { const s = window.__perf.sub; const n = window.__perf.render.n || 1; const o = {}; for (const k in s) o[k] = +(s[k] / n).toFixed(3); return { msPerRender: o }; })()`);
  report.cases.combat = b;
  report.cases.combatEnd = await ev(`(() => { const g = window.__rampart.game; return { phase: g.phase, wave: g.wave, enemies: g.enemies.length, effects: g.effects.length, projectiles: g.projectiles.length }; })()`);
}

// ---------- C. 暂停界面空闲（3s，验证暂停期是否空转） ----------
{
  await ev(`(() => { const { game: g } = window.__rampart; if (g.phase === 'prepare' || g.phase === 'wave') { g.paused = true; } return g.paused; })()`);
  await sleep(300);
  const frames0 = await ev(`window.__errStats.frames`);
  const c = await measure('paused-idle', 3000);
  c.mainFrames = (await ev(`window.__errStats.frames`)) - frames0;
  report.cases.pausedIdle = c;
}

// ---------- 输出 ----------
function row(name, c) {
  return `${name.padEnd(12)} render ${String(c.render.fps).padStart(4)}fps ${String(c.render.msPerSec).padStart(6)}ms/s(${String(c.render.cpuPct).padStart(4)}%) | update ${String(c.update.msPerSec).padStart(5)}ms/s | ui ${String(c.ui.msPerSec).padStart(5)}ms/s | wm ${String(c.worldmap.fps).padStart(4)}fps ${String(c.worldmap.msPerSec).padStart(6)}ms/s(${String(c.worldmap.cpuPct).padStart(4)}%) | mainFrames ${String(c.mainFrames).padStart(4)} | busy ${String(c.cdp.busyPct).padStart(4)}% script ${String(c.cdp.scriptPct).padStart(4)}% | rafIv avg ${c.rafIv.avg} p95 ${c.rafIv.p95}` + (c.loop ? ` | loop idle=${c.loop.idle} k=${c.loop.k} renders=${c.loop.renders} skipped=${c.loop.skipped}` : '');
}
console.log('\n===== T27 perf probe ' + (TAG || '(no tag)') + ' =====');
console.log(row('menuIdle', report.cases.menuIdle));
console.log(row('combat', report.cases.combat));
console.log(row('pausedIdle', report.cases.pausedIdle));
console.log('menuDrag     ', JSON.stringify(report.cases.menuDrag));
console.log('combat       ', 'phase=', JSON.stringify(report.cases.combatEnd), 'lowFx=', report.cases.combat.lowFx, 'ema=', report.cases.combat.ema, 'canvas=', JSON.stringify(report.cases.combat.canvas));
if (report.cases.combatSub) { console.log('render sub-stage ms/frame:'); console.log('   ' + Object.entries(report.cases.combatSub.msPerRender).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + '=' + v).join('  ')); }
if (report.cases.cpuTop) { console.log('CPU self-time top:'); for (const r of report.cases.cpuTop) console.log('   ' + String(r.pct).padStart(5) + '% ' + String(r.ms).padStart(7) + 'ms  ' + r.fn); }
if (TAG) {
  const out = path.join(__dirname, `perf-${TAG}.json`);
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log('written ' + out);
}
try { ws.close(); } catch (e) {}
try { browser.kill(); } catch (e) {}
try { server.close(); } catch (e) {}
try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (e) {}
process.exit(0);
