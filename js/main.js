// 入口：装配游戏、渲染器、音效与 UI，驱动主循环
// P0 加固：主循环异常隔离——update / render / ui.update 各自 try/catch，rAF 在帧首即预约下一帧，
// 任何单点异常都不会杀死帧循环（旧行为：render 抛错 → rAF 断链 → 画面永久冻结在「只剩静态贴图」的半帧）。
// T27 性能：
//   1) 休眠态（主菜单 / 暂停 / 结算）：主循环停表，不再每帧 render + update + ui.update；
//      只保留一个低频巡检定时器（250ms）同步 UI 并在进入对局时立即唤醒（UI 操作也会经 ui._wake 即时唤醒）。
//      主菜单只剩世界地图自身 rAF；对局中世界地图已由 ui.update → worldmap.setPaused(true) 停表。
//   2) 渲染节奏自适应（仅影响出图频率，模拟仍逐 rAF 以 dt 推进，手感/逻辑不变）：
//      - 高刷屏（>100Hz）：按刷新率整数倍抽帧，封顶约 50~72fps（旧行为在 120/144Hz 屏上每秒全量重绘 120/144 次）；
//      - 慢机（rAF 实际交付间隔 EMA 持续 >24ms）：隔帧渲染（约 30fps），给主线程/光栅让出时间；恢复后回到逐帧。
import { Game } from './engine.js';
import { Renderer } from './renderer.js?v=38';
import { UI } from './ui.js?v=38';
import { Sound } from './audio.js?v=38';

const canvas = document.getElementById('game');
const game = new Game();
const renderer = new Renderer(canvas);
const sound = new Sound();
const ui = new UI(game, renderer, sound);
// 调试 / 自动化验收钩子（不影响玩法逻辑）
window.__rampart = { game, renderer, sound, ui };

// 可观测错误计数：window.__errStats.{ total, byStage, last, lastAt }（同错误 1s 内只打一条 console.error，防刷屏）
const errStats = { total: 0, byStage: { update: 0, render: 0, ui: 0 }, last: { update: null, render: null, ui: null }, lastAt: {}, frames: 0, renders: 0, skipped: 0, idle: true, lastFrameAt: performance.now(), startedAt: performance.now() };
window.__errStats = errStats;
const _errLogAt = Object.create(null);
function reportStageError(stage, e) {
  errStats.total++;
  errStats.byStage[stage] = (errStats.byStage[stage] || 0) + 1;
  const now = performance.now();
  const msg = String((e && (e.stack || e.message)) || e);
  errStats.last[stage] = msg.slice(0, 800);
  const key = stage + '|' + String((e && e.message) || e).slice(0, 160);
  if (now - (_errLogAt[key] || -1e9) > 1000) {
    _errLogAt[key] = now;
    errStats.lastAt[stage] = now;
    try { console.error('[rampart] ' + stage + ' 异常（已隔离，主循环继续）:', e); } catch (e2) { /* 忽略 */ }
  }
}

// ---------- T27 主循环：活跃态逐 rAF / 休眠态低频巡检 ----------
const IDLE_TICK_MS = 250;       // 休眠态巡检间隔
const TARGET_FRAME_MS = 16.67;  // 目标出图节奏 60fps
const SLOW_RAF_MS = 24;         // rAF 交付间隔 EMA 持续高于此值（<~42fps）→ 降为隔帧出图
const FAST_RAF_MS = 19;         // 恢复阈值
const SLOW_HOLD_S = 0.8;        // 连续慢多久才降帧
const FAST_HOLD_S = 2.0;        // 连续快多久才恢复

let rafId = 0;
let idleTimer = 0;
let last = 0;          // 上一活跃帧时间戳（唤醒时重置为当前时刻）
let prevNow = 0;       // 上一 rAF 回调时间（用于交付间隔 EMA）
let ivEma = 16.7;      // rAF 交付间隔 EMA（ms）
let frameNo = 0;       // 活跃帧序号（抽帧用）
let halfRate = false;  // 慢机隔帧降速态
let slowAcc = 0, fastAcc = 0;
const pace = { k: 1, halfRate: false };

// 只有「对局进行中且未暂停」才需要逐帧模拟 + 渲染；主菜单 / 暂停 / 结算一律休眠
function isActive() {
  const p = game.phase;
  return (p === 'prepare' || p === 'wave') && !game.paused;
}

// 渲染节奏系数 k：每 k 个 rAF 出图 1 次（模拟/UI 不受影响）
function cadence(dt) {
  if (!halfRate) {
    if (ivEma > SLOW_RAF_MS) { slowAcc += dt; if (slowAcc > SLOW_HOLD_S) { halfRate = true; fastAcc = 0; slowAcc = 0; } } else slowAcc = 0;
  } else if (ivEma < FAST_RAF_MS) {
    fastAcc += dt; if (fastAcc > FAST_HOLD_S) { halfRate = false; slowAcc = 0; fastAcc = 0; } else { /* 继续观察 */ }
  } else fastAcc = 0;
  let k = halfRate ? 2 : 1;
  if (!halfRate && ivEma < 13.2) {
    // 高刷屏（>75Hz）：取整数倍抽帧封顶 ~60fps；若抽帧后跌破 50fps（如 90Hz 屏）则不抽，避免反而变卡
    const kc = Math.max(1, Math.round(TARGET_FRAME_MS / ivEma));
    if (kc > 1 && 1000 / (kc * ivEma) >= 50) k = kc;
  }
  pace.k = k; pace.halfRate = halfRate;
  return k;
}

function frame(now) {
  rafId = 0;
  if (!isActive()) { enterIdle(); return; }
  rafId = requestAnimationFrame(frame); // 帧首预约：本帧后续任何异常都不会中断下一帧
  errStats.frames++;
  errStats.lastFrameAt = now;
  const raw = last ? now - last : 0;
  last = now;
  if (prevNow) { const iv = now - prevNow; if (iv > 0 && iv < 250) ivEma = ivEma * 0.9 + iv * 0.1; }
  prevNow = now;
  const dt = Math.min(0.05, Math.max(0, raw / 1000));
  try {
    game.update(dt);
  } catch (e) {
    reportStageError('update', e);
  }
  const k = cadence(dt);
  if (frameNo % k === 0) {
    errStats.renders++;
    try {
      renderer.render(game, ui.view, game.time);
    } catch (e) {
      reportStageError('render', e);
      // 异常可能发生在 ctx.save() 与 ctx.restore() 之间：重置画布上下文，避免状态/裁剪/变换残留污染后续帧
      try { if (renderer.recoverAfterError) renderer.recoverAfterError(); } catch (e2) { /* 忽略 */ }
    }
  } else {
    errStats.skipped++;
  }
  frameNo++;
  try {
    ui.update();
  } catch (e) {
    reportStageError('ui', e);
  }
  // 本帧中途进入暂停/结算：结算遮罩/暂停界面已由上面的 ui.update 同步完毕，立即停表休眠
  if (!isActive()) {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    enterIdle();
  }
}

// 进入休眠：同步一次 UI（暂停遮罩 / 世界地图恢复 / 结算界面）后停掉 rAF，只留低频巡检
function enterIdle() {
  if (idleTimer) return;
  try { ui.update(); } catch (e) { reportStageError('ui', e); }
  idleTimer = setInterval(idleTick, IDLE_TICK_MS);
  errStats.idle = true;
}
function idleTick() {
  if (document.hidden) return;
  try { ui.update(); } catch (e) { reportStageError('ui', e); }
  if (isActive()) wake();
}
function wake() {
  if (!isActive()) return;
  if (idleTimer) { clearInterval(idleTimer); idleTimer = 0; }
  errStats.idle = false;
  if (rafId) return;
  prevNow = 0; last = performance.now(); ivEma = TARGET_FRAME_MS; frameNo = 0; slowAcc = 0; fastAcc = 0; halfRate = false; pace.k = 1;
  rafId = requestAnimationFrame(frame);
}
// 休眠态下用户操作（点击继续 / 空格取消暂停等走事件而非 ui.startGame 路径）的兜底唤醒：事件处理完冒泡到 window 时再检查
function poke() {
  if (!idleTimer) return;
  try { ui.update(); } catch (e) { reportStageError('ui', e); }
  if (isActive()) wake();
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('click', poke);
  window.addEventListener('keydown', poke);
}
if (typeof document !== 'undefined' && document.addEventListener) {
  // 标签页回到前台：巡检定时器在后台被节流，回前台立即补一次同步
  document.addEventListener('visibilitychange', () => { if (!document.hidden && idleTimer) poke(); });
}
ui._wake = wake; // UI 直接改状态（startGame / restart / togglePause / 继续按钮 …）即时唤醒，不等巡检间隔

// 供自动化探针观测
window.__rampartLoop = () => ({ idle: !!idleTimer, rafId, k: pace.k, halfRate, ivEma: +ivEma.toFixed(2), renders: errStats.renders, skipped: errStats.skipped, frames: errStats.frames });

if (isActive()) wake(); else enterIdle();
