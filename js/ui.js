// DOM 交互层：HUD、关卡/模式菜单、弹层、图鉴/成就/设置、技能与英雄操作、快捷键与界面状态机
import {
  COLS, ROWS, SLOTS, TOWERS, TOWER_ORDER, WAVES, ENEMIES, MODES, MODE_ORDER, SKILLS, SKILL_ORDER,
  HERO, HERO_SKILL, MAPS, MAP_ORDER, ACHIEVEMENTS, START_LIVES, SELL_RATE, EARLY_KILL_BONUS_PCT, useMap, dailySeed, dailyMapId, DAILY_WAVES,
  nextStageId, STAGE_COUNT,
} from './config.js';
import { getTowerStats, getTowerTitle, towerRange, syncMap, SAVE_SCHEMA } from './engine.js';
import { t, nm, roleOf, descOf, traitOf } from './i18n.js';
import { store } from './store.js';
import { WorldMap } from './worldmap.js?v=38';

// T24：对局存档包装层版本（与引擎快照 schema 独立；包装层字段变化时 +1）
const RUN_SAVE_V = 1;
// T24：自动存档节流周期（ms）——周期落盘 + 玩家操作即时落盘 + 页面隐藏/卸载兜底落盘
const RUN_SAVE_INTERVAL = 1000;
const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

// 按当前活动地图的 SLOTS 实时查塔位（SLOTS 为 useMap 切换的活绑定；不可在模块加载时缓存，否则切图后查到旧图坐标/undefined）
const slotById = (id) => SLOTS.find((s) => s.id === id) || null;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = (n) => (Math.round(n * 10) / 10).toString();

export class UI {
  constructor(game, renderer, sound) {
    this.game = game;
    this.renderer = renderer;
    this.sound = sound || null;
    this.canvas = renderer.canvas;
    const st = store.data.settings;
    this.lang = st.lang === 'en' ? 'en' : 'zh';
    this.selectedMapId = 'pass';
    this.selectedModeId = 'normal';
    // 回到菜单时停在上次游玩的关卡；并支持 ?map=pass_dusk&mode=hard 直达（便于分享与调试）
    try {
      const last = store.data.lastStage;
      if (last && MAPS[last] && store.isUnlocked(last)) this.selectedMapId = last;
      const q = new URLSearchParams(location.search);
      const qm = q.get('map');
      if (qm && MAPS[qm]) this.selectedMapId = qm;
      const qd = q.get('mode');
      if (qd && MODES[qd]) this.selectedModeId = qd;
    } catch (e) { /* 忽略 */ }
    this.targetingSkill = null;
    this.heroSelected = false;
    this.view = { hoverSlot: null, selectedSlot: null, selectedType: null, preview: null, skillPreview: null, heroSelected: false };
    this.menuSlot = null;
    this.panelSlot = null;
    this._prevPhase = null;
    this._resultShown = false;
    this._previewHtml = '';
    this._nextText = '';
    this._modalKind = null;
    this._nextStageId = null;
    this._portalStart = 0;
    // T27：每帧同步的 DOM 写入去重缓存（值未变不触 DOM，避免 60fps 无谓样式/文本重算）
    this._dom = { lives: -1, gold: -1, wave: '', speed: '', pause: '', chipTxt: null, chipHidden: null, startHidden: null, pauseHidden: null, resultHidden: null, overlayHidden: null, abHidden: null, heroSel: null, modalPause: null };
    this._ab = null;      // 技能/英雄栏缓存引用（惰性建立）
    this._wake = null;    // main.js 注入：休眠态下由 UI 操作即时唤醒主循环
    // T24：进行中对局自动存档状态（_runMapId=当前对局关卡 id；_runSaveT=上次落盘时刻）
    this._runMapId = null;
    this._runSaveT = -1e9;
    this._runRestored = false;
    this.el = {
      lives: document.getElementById('hud-lives'),
      gold: document.getElementById('hud-gold'),
      wave: document.getElementById('hud-wave'),
      modeChip: document.getElementById('hud-mode'),
      preview: document.getElementById('next-preview'),
      btnNext: document.getElementById('btn-next'),
      btnSpeed: document.getElementById('btn-speed'),
      btnPause: document.getElementById('btn-pause'),
      popover: document.getElementById('popover'),
      toast: document.getElementById('toast'),
      overlay: document.getElementById('overlay'),
      screenStart: document.getElementById('screen-start'),
      screenPause: document.getElementById('screen-pause'),
      screenResult: document.getElementById('screen-result'),
      abilitybar: document.getElementById('abilitybar'),
      worldmap: document.getElementById('worldmap'),
      modeList: document.getElementById('mode-list'),
      modeDesc: document.getElementById('mode-desc'),
      dailyNote: document.getElementById('daily-note'),
      btnStart: document.getElementById('btn-start'),
      modal: document.getElementById('modal'),
      modalTitle: document.getElementById('modal-title'),
      modalBody: document.getElementById('modal-body'),
      modalClose: document.getElementById('modal-close'),
      resultKicker: document.getElementById('result-kicker'),
      resultTitle: document.getElementById('result-title'),
      resultStars: document.getElementById('result-stars'),
      resultStats: document.getElementById('result-stats'),
      resultExtra: document.getElementById('result-extra'),
      btnNextLevel: document.getElementById('btn-next-level'),
      btnAgain: document.getElementById('btn-again'),
      pauseInfo: document.getElementById('pause-info'),
    };
    if (this.sound) {
      this.sound.setEnabled(st.sound !== false);
      this.sound.setVolume(st.volume ?? 0.7);
      // T22：分轨音量与静音（audio.setMusicVolume/setSfxVolume/setMuted 由 audio-director 实现，缺方法时静默降级）
      if (typeof this.sound.setMusicVolume === 'function') this.sound.setMusicVolume(st.musicVol ?? 0.5);
      if (typeof this.sound.setSfxVolume === 'function') this.sound.setSfxVolume(st.sfxVol ?? 1);
      if (typeof this.sound.setMuted === 'function') this.sound.setMuted(!!st.muted);
    }
    this.game.onEvent = (type, data) => {
      if (this.sound) this.sound.handleEvent(type, data);
      // T18a 修复：提前召唤提示改由引擎 earlyWave 事件驱动——
      // 旧的「波号差分」判断在每次自然开波（波间倒计时结束 / 波间手动开波）时都会误报
      if (type === 'earlyWave') {
        this.toast(t(this.lang, 'earlyWaveToast', (data && data.n) || this.game.wave, Math.round(EARLY_KILL_BONUS_PCT * 100)), 2400);
      }
      // T15 修复：被提前波次的敌人清空 → 该波奖励到账提示（瞬时反馈，避免玩家误以为奖励丢失）
      if (type === 'waveRewardPaid' && data) {
        this.toast(t(this.lang, 'earlyClearToast', data.wave, data.reward), 2400);
      }
      // T22：骑士升级 toast（光效由引擎 effect 池负责；升级音由 audio-director 订阅 heroLevelUp）
      if (type === 'heroLevelUp' && data && data.level) {
        this.toast(t(this.lang, 'heroLevelUp', data.level));
      }
    };
    this.bind();
    this.applyI18n();
    this.previewContext();
    // 世界地图选关界面（横向滑动）
    this.worldmap = new WorldMap(this.el.worldmap, {
      stages: this.stageStates(),
      selectedId: this.selectedMapId,
      lang: this.lang,
      onSelect: (id) => this.onPickMap(id),
    });
    this._wmPaused = false;
    this.refreshMenu();
    // T24：页面载入后若存在有效的进行中对局快照 → 自动恢复并进入对局（无效/版本不符已静默丢弃）
    this._tryRestoreRun();
  }

  // ---------- 初始化 ----------

  bind() {
    this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.canvas.addEventListener('pointerleave', () => {
      this.view.hoverSlot = null;
      this.view.skillPreview = null;
      this.refreshPreview();
    });
    this.canvas.addEventListener('click', (e) => this.onCanvasClick(e));

    this.el.popover.addEventListener('click', (e) => this.onPopoverClick(e));
    this.el.popover.addEventListener('mouseover', (e) => this.onPopoverOver(e));
    this.el.popover.addEventListener('mouseleave', () => { if (this.menuSlot) this.view.preview = null; });

    this.el.btnNext.addEventListener('click', () => {
      if (this.game.startNextWave(true).ok) {
        this.view.selectedType = null;
        this.syncTowerBar();
        this.saveRunNow(); // T24：开波即刻落盘
      }
    });
    this.el.btnSpeed.addEventListener('click', () => this.toggleSpeed());
    this.el.btnPause.addEventListener('click', () => this.togglePause());

    this.el.btnStart.addEventListener('click', () => this.startGame());
    document.getElementById('btn-resume').addEventListener('click', () => { this.game.paused = false; this.update(); this._wake?.(); });
    document.getElementById('btn-restart').addEventListener('click', () => this.restart());
    document.getElementById('btn-menu').addEventListener('click', () => this.toMenu());
    document.getElementById('btn-again').addEventListener('click', () => this.restart());
    document.getElementById('btn-next-level').addEventListener('click', () => this.goNextStage());
    document.getElementById('btn-result-menu').addEventListener('click', () => this.toMenu());

    this.el.modeList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mode]');
      if (btn) this.onPickMode(btn.dataset.mode);
    });
    document.getElementById('btn-codex').addEventListener('click', () => this.openModal('codex'));
    document.getElementById('btn-achv').addEventListener('click', () => this.openModal('achv'));
    document.getElementById('btn-settings').addEventListener('click', () => this.openModal('settings'));
    // T22：主菜单齿轮 + 局内暂停菜单「设置」入口（复用现有 modal 机制，面板开合不影响对局）
    document.getElementById('btn-gear').addEventListener('click', () => this.openModal('settings'));
    document.getElementById('btn-pause-settings').addEventListener('click', () => this.openModal('settings'));

    this.el.modalClose.addEventListener('click', () => this.closeModal());
    this.el.modal.addEventListener('click', (e) => this.onModalClick(e));
    this.el.modal.addEventListener('input', (e) => this.onModalInput(e));

    this.el.abilitybar.addEventListener('click', (e) => {
      const sb = e.target.closest('[data-skill]');
      if (sb) { this.toggleSkill(sb.dataset.skill); return; }
      const hb = e.target.closest('[data-act="hero"]');
      if (hb) this.toggleHeroSelect();
      // T22：英雄专属技能「盾墙」（自施法，无瞄准）
      const hsb = e.target.closest('[data-act="heroskill"]');
      if (hsb) this.castHeroSkill();
    });

    window.addEventListener('keydown', (e) => this.onKey(e));
    window.addEventListener('resize', () => this.closePopover());

    // T24：页面隐藏 / 刷新 / 关闭前兜底强制落盘（进行中对局即时存档；结算/菜单状态下不留档）
    window.addEventListener('pagehide', () => this.flushRunSave());
    window.addEventListener('beforeunload', () => this.flushRunSave());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.flushRunSave(); });
  }

  // ---------- 语言 ----------

  setLang(lang) {
    this.lang = lang === 'en' ? 'en' : 'zh';
    store.setSetting('lang', this.lang);
    this._previewHtml = '';
    this._nextText = '';
    this.applyI18n();
    this.refreshMenu();
  }

  applyI18n() {
    const L = this.lang;
    document.documentElement.lang = L === 'zh' ? 'zh-CN' : 'en';
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(L, el.dataset.i18n); });
    this.el.abilitybar.querySelectorAll('[data-skill]').forEach((b) => {
      const s = SKILLS[b.dataset.skill];
      if (s) b.title = `${nm(s, L)} (${b.querySelector('.sk-key').textContent}) · ${t(L, 'status')}` +
        (s.goldCost ? ` · ${t(L, 'skillBadge', s.goldCost, s.usesPerRound)}` : '');
    });
    const hb = this.el.abilitybar.querySelector('[data-act="hero"]');
    if (hb) hb.title = `${nm(HERO, L)} (H) · ${descOf(HERO, L)}`;
    const hsb = this.el.abilitybar.querySelector('[data-act="heroskill"]');
    if (hsb) hsb.title = `${nm(HERO_SKILL, L)} · ${descOf(HERO_SKILL, L)}`;
    document.title = L === 'zh' ? '隘口守卫 · Rampart Pass' : 'Rampart Pass · 隘口守卫';
    if (this._modalKind) this.openModal(this._modalKind, true);
  }

  // ---------- 关卡 / 模式菜单 ----------

  effectiveMapId() {
    if (this.selectedModeId === 'daily') return dailyMapId(dailySeed());
    return this.selectedMapId;
  }

  bestStarsAny(mapId) {
    let best = 0;
    const stars = store.data.stars;
    for (const k in stars) if (k.startsWith(mapId + '|')) best = Math.max(best, stars[k] || 0);
    return best;
  }

  previewContext() {
    const map = useMap(this.effectiveMapId());
    syncMap();
    this.renderer.setMap(map);
    this.game.setMode(this.selectedModeId, { dailySeed: dailySeed() });
    this.resetUi();
  }

  onPickMap(id) {
    if (!store.isUnlocked(id)) { this.toast(t(this.lang, 'mapLockedToast')); return; }
    this.onModalCloseIfAny();
    this.selectedMapId = id;
    this.sound?.play('ui');
    this.previewContext();
    this.refreshMenu();
  }

  onPickMode(id) {
    if (!MODES[id]) return;
    this.selectedModeId = id;
    this.sound?.play('ui');
    this.previewContext();
    this.refreshMenu();
  }

  // 世界地图节点状态（含 i18n 名称、解锁/通关/星级）
  stageStates() {
    const L = this.lang;
    return MAP_ORDER.map((id, i) => {
      const m = MAPS[id];
      return {
        id,
        ord: i + 1,
        name: nm(m, L),
        en: m.en || m.name,
        difficulty: m.difficulty,
        unlocked: store.isUnlocked(id),
        cleared: !!store.data.cleared[id],
        stars: this.bestStarsAny(id),
      };
    });
  }

  refreshMenu() {
    const L = this.lang;
    const seed = dailySeed();
    const daily = this.selectedModeId === 'daily';
    const dailyMap = dailyMapId(seed);
    // 世界地图：横向长条 canvas，拖拽/wheel 滑动，点击节点选关
    if (this.worldmap) {
      this.worldmap.refresh({
        stages: this.stageStates(),
        selectedId: daily ? dailyMap : this.selectedMapId,
        lang: L,
      });
    }
    // 模式
    this.el.modeList.innerHTML = MODE_ORDER.map((id) => {
      const d = MODES[id];
      return `<button class="mode-pill ${this.selectedModeId === id ? 'selected' : ''}" data-mode="${id}">${nm(d, L)}</button>`;
    }).join('');
    const md = MODES[this.selectedModeId];
    const mapNow = MAPS[this.effectiveMapId()];
    this.el.modeDesc.textContent = L === 'en' ? (md.descEn || md.desc) : md.desc;
    if (daily) {
      this.el.dailyNote.hidden = false;
      this.el.dailyNote.textContent = `${t(L, 'dailyMapNote')}: ${nm(mapNow, L)}`;
    } else {
      this.el.dailyNote.hidden = true;
    }
    this.el.btnStart.textContent = daily ? `${t(L, 'start')} · ${nm(mapNow, L)}` : t(L, 'start');
  }

  // ---------- 界面状态切换 ----------

  startGame() {
    this.sound?.init();
    this.sound?.play('ui');
    const stageId = this.effectiveMapId();
    this.clearRunSave(); // T24：新开局丢弃旧对局快照
    const map = useMap(stageId);
    syncMap();
    this.renderer.setMap(map);
    this.game.setMode(this.selectedModeId, { dailySeed: dailySeed() });
    this.resetUi();
    this.game.begin();
    // 记录上次关卡（回到菜单时停在此处）并通知门户新开一局
    if (this.selectedModeId !== 'daily') this.selectedMapId = stageId;
    store.data.lastStage = stageId;
    store.save();
    this._runMapId = stageId;
    this._runSaveT = -1e9;
    this._beginPortalRound();
    this.saveRunNow(); // T24：新对局立即落一份初始快照
    this.update(); // 立刻刷新 HUD / 隐藏结算与菜单遮罩，避免等待下一帧
    this._wake?.(); // T27：主循环可能处于主菜单休眠态，立即唤醒进入对局循环
  }

  restart() {
    this.sound?.init(); // 用户手势内重开：顺带把可能被浏览器挂起的 AudioContext 拉回 running 并保活 BGM 调度
    this.clearRunSave(); // T24：重开丢弃旧快照（reset 后立即重新落盘）
    this._runSaveT = -1e9;
    this.game.reset();
    this.resetUi();
    this.game.paused = false;
    this.game.begin();
    this._beginPortalRound();
    this.saveRunNow();
    this.update();
    this._wake?.();
  }

  // 连续战役：通关后沿用当前模式直接进入下一关（每日挑战不参与）
  goNextStage() {
    const next = this._nextStageId;
    if (!next || !MAPS[next]) return;
    this.sound?.init();
    this.sound?.play('ui');
    if (this.selectedModeId === 'daily') this.selectedModeId = 'normal';
    this.selectedMapId = next;
    this.startGame();
    this.refreshMenu();
  }

  // ---------- 门户统计上报（office-arcade 注入 window.Portal；本地直开自动跳过） ----------

  // 当前对局关卡 id：对局/结算期间以实际开局关卡为准（每日挑战跨天恢复时与「今日地图」解耦）
  activeRunMapId() {
    const g = this.game;
    if (g.result && g.result.mapId) return g.result.mapId;
    if (this._runMapId && (g.phase === 'prepare' || g.phase === 'wave')) return this._runMapId;
    return this.effectiveMapId();
  }

  _beginPortalRound() {
    try {
      this._portalStart = Date.now();
      const P = (typeof window !== 'undefined') ? window.Portal : null;
      if (P && typeof P.newRound === 'function') P.newRound('rampart:' + (this._runMapId || this.effectiveMapId()) + ':' + (this.game.modeId || this.selectedModeId));
    } catch (e) { /* 上报异常不影响游戏 */ }
  }

  // T22：完美战役上报判定——战役 16 关任意正式模式均取得过 3★（与 store 判定同口径）
  _allStagesThreeStars() {
    const d = store.data;
    return MAP_ORDER.every((id) =>
      ['normal', 'hard', 'iron'].some((m) => (d.stars[`${id}|${m}`] || 0) >= 3));
  }

  _reportPortalRound(res) {
    try {
      const P = (typeof window !== 'undefined') ? window.Portal : null;
      if (!P || typeof P.report !== 'function' || !res) return;
      const secs = (typeof P.secs === 'function') ? P.secs(this._portalStart || Date.now()) : Math.round(res.time || 0);
      const stageNo = MAP_ORDER.indexOf(res.mapId) + 1;
      P.report('rampart', res.victory ? 'win' : 'loss', {
        moves: res.kills || 0,
        durationSec: secs,
        dedupeKey: `${res.mapId}:${res.modeId}:${res.wave}:${res.victory ? 1 : 0}:${Math.round(res.time || 0)}`,
        extra: {
          rampartStageNo: res.victory ? stageNo : 0,   // 失败局不污染 MAX 键（历史最高关卡）
          rampartWave: res.wave || 0,
          rampartStars: res.stars || 0,
          rampartLives: res.victory ? (res.lives || 0) : 0,  // 失败局不记录剩余生命
          rampartKills: res.kills || 0,
          rampartPerfect: (res.victory && (res.leaks || 0) === 0) ? 1 : 0,
          rampartFullLives: (res.victory && res.lives === res.maxLives) ? 1 : 0,
          rampartTowerKinds: res.towerTypes || 0,
          // T22：行为成就上报键（门户侧 SUM/MAX 判定；rampartFullStars 为游戏内全满判定命中时上报 1）
          rampartHeroKills: res.heroKills || 0,
          rampartEarlyCallMax: res.victory ? (res.earlyCalls || 0) : 0,
          rampartMinBuild: (res.victory && (res.towerTypes || 0) > 0 && (res.towerTypes || 0) <= 3) ? 1 : 0,
          rampartHardWin: (res.victory && res.modeId === 'hard') ? 1 : 0,
          rampartFullStars: this._allStagesThreeStars() ? 1 : 0,
        },
      });
    } catch (e) { /* 上报异常不影响结算 */ }
  }

  toMenu() {
    this.clearRunSave(); // T24：返回主菜单清除进行中快照（刷新不再恢复）
    this._runMapId = null;
    this.game.reset();
    this.resetUi();
    this.game.paused = false;
    this._resultShown = false;
    this.refreshMenu();
    this.update(); // T27：立即复位遮罩/恢复世界地图 rAF（主循环在菜单态休眠，不依赖下一帧）
  }

  resetUi() {
    this._prevPhase = this.game.phase; // 重置阶段基准：重开对局不再把上一局残留的 wave 误判为「清场进入波间」弹 +0 金 toast
    this.view.hoverSlot = null;
    this.view.selectedSlot = null;
    this.view.selectedType = null;
    this.view.preview = null;
    this.view.skillPreview = null;
    this.view.heroSelected = false;
    this.targetingSkill = null;
    this.heroSelected = false;
    this.menuSlot = null;
    this.panelSlot = null;
    this._resultShown = false;
    this._nextStageId = null;
    this._previewHtml = '';
    this._nextText = '';
    this.el.popover.hidden = true;
    this.el.popover.innerHTML = '';
    if (this.canvas) this.canvas.style.cursor = 'default';
    this.syncAbilityBar();
  }

  syncTowerBar() {
    // 底部塔种栏已移除；塔种选择由建造菜单与数字键 1–7 承担
  }

  toggleSelectType(type) {
    const g = this.game;
    if (g.phase !== 'prepare' && g.phase !== 'wave') return;
    if (!type) return;
    if (this.targetingSkill) { this.targetingSkill = null; this.view.skillPreview = null; this.canvas.style.cursor = 'default'; }
    this.view.selectedType = this.view.selectedType === type ? null : type;
    this.closePopover(false);
    this.refreshPreview();
    this.syncAbilityBar();
  }

  toggleSpeed() {
    const g = this.game;
    if (g.phase !== 'prepare' && g.phase !== 'wave') return;
    g.speed = g.speed === 1 ? 2 : 1;
    this.sound?.play('ui');
    this.saveRunNow();
  }

  togglePause() {
    const g = this.game;
    if (g.phase !== 'prepare' && g.phase !== 'wave') return;
    g.paused = !g.paused;
    this.sound?.play('ui');
    this.saveRunNow();
    this.update();      // T27：暂停遮罩/按钮文案立即生效（主循环将在本帧后进入休眠或由 _wake 唤醒）
    this._wake?.();
  }

  onKey(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (e.repeat) return; // 长按不重复触发（防 F 加速/空格暂停连翻）
    const g = this.game;
    const playing = g.phase === 'prepare' || g.phase === 'wave';
    if (e.code === 'Space') {
      if (playing && !this._modalKind) { e.preventDefault(); this.togglePause(); }
    } else if (e.code === 'KeyF') {
      if (playing && !g.paused && !this._modalKind) this.toggleSpeed();
    } else if (e.code === 'Escape') {
      if (this._modalKind) { this.closeModal(); return; }
      if (this.targetingSkill) { this.cancelTargeting(); return; }
      if (this.menuSlot || this.panelSlot) { this.closePopover(); this.refreshPreview(); return; }
      if (this.heroSelected) { this.heroSelected = false; this.view.heroSelected = false; this.syncAbilityBar(); this.refreshPreview(); return; }
      this.view.selectedType = null;
      this.syncTowerBar();
      this.refreshPreview();
    } else if (/^Digit[1-9]$/.test(e.code)) {
      if (playing && !this._modalKind) this.toggleSelectType(TOWER_ORDER[Number(e.code.slice(5)) - 1]);
    } else if (e.code === 'KeyQ' || e.code === 'KeyW' || e.code === 'KeyE') {
      if (playing && !this._modalKind) {
        const idx = e.code === 'KeyQ' ? 0 : e.code === 'KeyW' ? 1 : 2;
        this.toggleSkill(SKILL_ORDER[idx]);
      }
    } else if (e.code === 'KeyH') {
      if (playing && !this._modalKind) this.toggleHeroSelect();
    }
  }

  // ---------- 技能 / 英雄 操作 ----------

  cancelTargeting() {
    this.targetingSkill = null;
    this.view.skillPreview = null;
    this.canvas.style.cursor = 'default';
    this.syncAbilityBar();
    this.refreshPreview();
  }

  toggleSkill(id) {
    const g = this.game;
    if (g.phase !== 'prepare' && g.phase !== 'wave') return;
    const def = SKILLS[id];
    if (!def) return;
    if ((g.skillCd[id] || 0) > 0.001) { this.toast(t(this.lang, 'cd')); return; }
    // T14：金币化 + 限次——不足时禁止进入瞄准并提示
    const uses = g.skillUses ? g.skillUses[id] : Infinity;
    if (uses !== Infinity && uses <= 0) { this.toast(t(this.lang, 'usesEmpty')); this.sound?.play('deny'); return; }
    if (def.goldCost && g.gold < def.goldCost) { this.toast(t(this.lang, 'goldShort', def.goldCost)); this.sound?.play('deny'); return; }
    this.targetingSkill = this.targetingSkill === id ? null : id;
    if (this.targetingSkill) {
      this.heroSelected = false;
      this.view.heroSelected = false;
      this.view.selectedType = null;
      this.closePopover(false);
      this.canvas.style.cursor = 'crosshair';
    } else {
      this.view.skillPreview = null;
      this.canvas.style.cursor = 'default';
    }
    this.refreshPreview();
    this.syncAbilityBar();
    this.sound?.play('ui');
  }

  castHeroSkill() {
    const g = this.game;
    if (g.phase !== 'prepare' && g.phase !== 'wave') return;
    const r = g.castHeroSkill();
    if (!r.ok) { this.toast(r.error); this.sound?.play('deny'); return; }
    this.sound?.play('ui');
    this.syncAbilityBar();
    this.saveRunNow();
  }

  toggleHeroSelect() {
    const g = this.game;
    if (g.phase !== 'prepare' && g.phase !== 'wave') return;
    if (!g.hero || !g.hero.alive) {
      this.toast(t(this.lang, 'heroDown', Math.ceil(g.hero ? g.hero.respawn : 0)));
      return;
    }
    this.heroSelected = !this.heroSelected;
    this.view.heroSelected = this.heroSelected;
    if (this.heroSelected) {
      this.targetingSkill = null;
      this.view.skillPreview = null;
      this.view.selectedType = null;
      this.canvas.style.cursor = 'pointer';
      this.closePopover(false);
    } else {
      this.canvas.style.cursor = 'default';
    }
    this.refreshPreview();
    this.syncAbilityBar();
    this.sound?.play('ui');
  }

  // T27：技能/英雄栏 DOM 引用惰性缓存（只建一次；每帧零 querySelector、值未变不写样式/文本/类）
  _abEnsure() {
    if (this._ab) return this._ab;
    const bar = this.el.abilitybar;
    const mkBadge = (b, cls, css) => { let e = b.querySelector('.' + cls); if (!e) { e = document.createElement('span'); e.className = cls; e.style.cssText = css; b.appendChild(e); } return e; };
    const skills = [...bar.querySelectorAll('[data-skill]')].map((b) => {
      const usesEl = mkBadge(b, 'sk-uses', 'position:absolute;top:-6px;left:-4px;background:#7a3a20;color:#ffe9b0;font-size:10px;font-weight:800;border-radius:6px;padding:1px 5px;line-height:1.3;pointer-events:none;');
      const costEl = mkBadge(b, 'sk-cost', 'position:absolute;bottom:-15px;left:0;right:0;text-align:center;font-size:10px;font-weight:900;color:#a06a1a;line-height:1.1;pointer-events:none;text-shadow:0 1px 2px rgba(0,0,0,.4);');
      return { b, id: b.dataset.skill, def: SKILLS[b.dataset.skill], cdEl: b.querySelector('.sk-cd'), usesEl, costEl, cooling: null, active: null, cd: null, uses: null, cost: null, dim: null };
    });
    const hb = bar.querySelector('[data-act="hero"]');
    let hero = null;
    if (hb) {
      const lvEl = mkBadge(hb, 'sk-lv', '');
      hero = { b: hb, cdEl: hb.querySelector('.sk-cd'), lvEl, dead: null, active: null, cd: null, lv: null };
    }
    const hsb = bar.querySelector('[data-act="heroskill"]');
    let heroSkill = null;
    if (hsb) heroSkill = { b: hsb, cdEl: hsb.querySelector('.sk-cd'), cooling: null, locked: null, cd: null, dim: null };
    this._ab = { bar, skills, hero, heroSkill };
    return this._ab;
  }

  syncAbilityBar() {
    const g = this.game;
    const bar = this.el.abilitybar;
    const playing = g.phase === 'prepare' || g.phase === 'wave';
    const D = this._dom;
    if (D.abHidden !== !playing) { D.abHidden = !playing; bar.hidden = !playing; }
    if (!playing) return;
    const A = this._abEnsure();
    for (const it of A.skills) {
      const b = it.b, def = it.def;
      const cd = g.skillCd ? (g.skillCd[it.id] || 0) : 0;
      const cooling = cd > 0.05;
      if (it.cooling !== cooling) { it.cooling = cooling; b.classList.toggle('cooling', cooling); }
      const active = this.targetingSkill === it.id;
      if (it.active !== active) { it.active = active; b.classList.toggle('active', active); }
      const txt = cooling ? String(Math.ceil(cd)) : '';
      if (it.cd !== txt) { it.cd = txt; it.cdEl.textContent = txt; }
      // T14：剩余次数角标（左上）+ 金币费用角标（底部）；次数耗尽或金币不足置灰
      const uses = g.skillUses ? g.skillUses[it.id] : Infinity;
      const left = (uses === Infinity) ? null : uses;
      const usesTxt = left != null ? `×${left}` : '';
      if (it.uses !== usesTxt) { it.uses = usesTxt; it.usesEl.textContent = usesTxt; }
      const costTxt = def && def.goldCost ? `${def.goldCost}${this.lang === 'en' ? 'g' : '金'}` : '';
      if (it.cost !== costTxt) { it.cost = costTxt; it.costEl.textContent = costTxt; }
      const exhausted = left != null && left <= 0;
      const poor = !!(def && def.goldCost && g.gold < def.goldCost);
      const dim = (exhausted || poor) && !cooling ? 'saturate(.25) brightness(.8)' : '';
      if (it.dim !== dim) { it.dim = dim; b.style.filter = dim; }
    }
    if (A.hero) {
      const H = A.hero, h = g.hero;
      const dead = !h || !h.alive;
      if (H.dead !== dead) { H.dead = dead; H.b.classList.toggle('dead', dead); }
      if (H.active !== this.heroSelected) { H.active = this.heroSelected; H.b.classList.toggle('active', this.heroSelected); }
      const htxt = dead ? String(Math.ceil(h ? h.respawn : 0)) : '';
      if (H.cd !== htxt) { H.cd = htxt; H.cdEl.textContent = htxt; }
      const lvTxt = h ? `Lv.${h.level}` : '';
      if (H.lv !== lvTxt) { H.lv = lvTxt; H.lvEl.textContent = lvTxt; }
    }
    // T22：盾墙按钮状态（锁定 / 冷却 / 就绪）
    if (A.heroSkill) {
      const S = A.heroSkill, h = g.hero;
      const unlocked = !!h && h.level >= HERO_SKILL.unlockLevel;
      const cd = g.heroCd ? (g.heroCd.shieldwall || 0) : 0;
      const cooling = unlocked && cd > 0.05;
      if (S.cooling !== cooling) { S.cooling = cooling; S.b.classList.toggle('cooling', cooling); }
      const locked = !unlocked;
      if (S.locked !== locked) { S.locked = locked; S.b.classList.toggle('locked', locked); }
      const txt = unlocked && cd > 0.05 ? String(Math.ceil(cd)) : '';
      if (S.cd !== txt) { S.cd = txt; S.cdEl.textContent = txt; }
      const dim = !unlocked ? 'saturate(.2) brightness(.7)' : '';
      if (S.dim !== dim) { S.dim = dim; S.b.style.filter = dim; }
    }
  }

  // ---------- Canvas 命中与预览 ----------

  hitSlot(e) {
    const p = this.renderer.clientToGrid(e.clientX, e.clientY);
    if (!p) return null;
    const gx = p.x, gy = p.y;
    let best = null; let bd = 1e9;
    for (const s of SLOTS) {
      const dx = gx - s.x; const dy = gy - s.y;
      const hit = this.game.towerAt(s.id)
        ? (Math.abs(dx) <= 0.66 && dy >= -1.95 && dy <= 0.66)
        : (dx * dx + dy * dy <= 0.62 * 0.62);
      if (hit) {
        const d = Math.abs(dx) + Math.abs(dy) * 0.5;
        if (d < bd) { bd = d; best = s; }
      }
    }
    return best;
  }

  previewRange(type) {
    return type === 'barracks' ? 1.15 : TOWERS[type].levels[0].range;
  }

  refreshPreview() {
    const g = this.game; const v = this.view;
    if (this.targetingSkill) { v.preview = null; return; }
    v.skillPreview = null;
    if (this.menuSlot) return;
    if (!(g.phase === 'prepare' || g.phase === 'wave')) { v.preview = null; return; }
    if (v.selectedType) {
      if (v.hoverSlot) {
        const s = slotById(v.hoverSlot);
        if (s && !g.towerAt(s.id)) { v.preview = { x: s.x, y: s.y, range: this.previewRange(v.selectedType) }; return; }
      }
      v.preview = null; return;
    }
    if (v.selectedSlot) {
      const tw = g.towerAt(v.selectedSlot);
      if (tw) { v.preview = { x: tw.x, y: tw.y, range: towerRange(tw) }; return; }
    }
    if (v.hoverSlot) {
      const tw = g.towerAt(v.hoverSlot);
      if (tw) { v.preview = { x: tw.x, y: tw.y, range: towerRange(tw) }; return; }
    }
    v.preview = null;
  }

  onPointerMove(e) {
    const g = this.game;
    const playing = g.phase === 'prepare' || g.phase === 'wave';
    const p = this.renderer.clientToGrid(e.clientX, e.clientY);
    if (this.targetingSkill && playing) {
      if (p) {
        const def = SKILLS[this.targetingSkill];
        this.view.skillPreview = {
          x: clamp(p.x, 0.6, COLS - 0.6), y: clamp(p.y, 0.6, ROWS - 0.6),
          range: def.radius || 0.8, color: def.color,
        };
      }
      this.view.hoverSlot = null;
      this.canvas.style.cursor = 'crosshair';
      return;
    }
    this.view.skillPreview = null;
    const s = this.hitSlot(e);
    this.view.hoverSlot = s ? s.id : null;
    this.canvas.style.cursor = this.heroSelected ? 'pointer' : (s ? 'pointer' : 'default');
    this.refreshPreview();
  }

  onCanvasClick(e) {
    const g = this.game;
    if (g.phase !== 'prepare' && g.phase !== 'wave') return;
    if (this._modalKind) return;
    const p = this.renderer.clientToGrid(e.clientX, e.clientY);
    // 1) 技能瞄准落点
    if (this.targetingSkill) {
      if (!p) return;
      const id = this.targetingSkill;
      const res = g.castSkill(id, p.x, p.y);
      if (res.ok) {
        this.targetingSkill = null;
        this.view.skillPreview = null;
        this.canvas.style.cursor = 'default';
        this.syncAbilityBar();
        this.refreshPreview();
        this.saveRunNow();
      } else {
        this.toast(res.error);
      }
      return;
    }
    const slot = this.hitSlot(e);
    if (!slot) {
      // 2) 点击骑士本体：选中；已选中时点击地面：移动
      if (p && this.heroSelected) {
        if (g.hero && g.hero.alive) g.heroMoveTo(p.x, p.y);
        return;
      }
      if (p && g.hero && g.hero.alive && Math.hypot(p.x - g.hero.x, p.y - g.hero.y) <= 0.8) {
        this.heroSelected = true;
        this.view.heroSelected = true;
        this.view.selectedType = null;
        this.closePopover(false);
        this.refreshPreview();
        this.syncAbilityBar();
        return;
      }
      this.closePopover();
      this.refreshPreview();
      return;
    }
    if (this.heroSelected) {
      this.heroSelected = false;
      this.view.heroSelected = false;
      this.syncAbilityBar();
    }
    const tw = g.towerAt(slot.id);
    if (tw) {
      this.view.selectedType = null;
      this.syncTowerBar();
      this.openTowerPanel(slot);
    } else if (this.view.selectedType) {
      const res = g.build(slot.id, this.view.selectedType);
      if (!res.ok) this.toast(res.error);
      this.refreshPreview();
    } else {
      this.openBuildMenu(slot);
    }
  }

  // ---------- 浮层 ----------

  placePopover(slot) {
    const pop = this.el.popover;
    const pt = this.renderer.gridToViewport(slot.x, slot.y);
    const sx = pt.x;
    const sy = pt.y;
    const w = pop.offsetWidth; const h = pop.offsetHeight;
    let left = sx - w / 2;
    let top = sy - h - 34;
    if (top < 8) top = sy + 34;
    left = clamp(left, 8, window.innerWidth - w - 8);
    top = clamp(top, 8, window.innerHeight - h - 8);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  closePopover(clearPreview = true) {
    this.menuSlot = null;
    this.panelSlot = null;
    this.view.selectedSlot = null;
    this.view.hoverSlot = null;
    this.el.popover.hidden = true;
    this.el.popover.innerHTML = '';
    if (clearPreview) { this.view.preview = null; }
  }

  openBuildMenu(slot) {
    const g = this.game;
    const L = this.lang;
    this.menuSlot = slot.id;
    this.panelSlot = null;
    this.view.selectedSlot = null;
    const opts = TOWER_ORDER.map((type) => {
      const def = TOWERS[type];
      const cost = def.costs[0];
      const poor = g.gold < cost;
      return `<button class="build-opt ${poor ? 'poor' : ''}" data-act="build" data-type="${type}">
        <span class="opt-glyph" style="--tc:${def.color}">${def.glyph}</span>
        <span class="opt-text"><b>${nm(def, L)}</b><small>${roleOf(def, L)}</small></span>
        <span class="opt-cost">${cost}</span>
      </button>`;
    }).join('');
    this.el.popover.innerHTML = `<div class="pop-head"><span>${t(L, 'build')}</span><span class="pop-slot">${t(L, 'emptySlot')}</span></div><div class="build-list">${opts}</div>`;
    this.el.popover.hidden = false;
    this.placePopover(slot);
    this.view.preview = null;
  }

  openTowerPanel(slot) {
    if (!slot) return;
    const g = this.game;
    const L = this.lang;
    const tw = g.towerAt(slot.id);
    if (!tw) return;
    this.panelSlot = slot.id;
    this.menuSlot = null;
    this.view.selectedSlot = slot.id;
    const def = TOWERS[tw.type];
    const title = tw.level >= 4 ? nm(def.branches[tw.branch], L) : nm(def, L);
    const desc = tw.level >= 4 ? descOf(def.branches[tw.branch], L) : roleOf(def, L);

    let html = `<div class="pop-head"><span>${title} <em>Lv.${tw.level}</em></span><button class="pop-close" data-act="close" aria-label="${t(L, 'close')}">×</button></div>
      <div class="pop-desc">${desc}</div>
      <div class="pop-stats">${this.statLine(tw)}</div>`;

    if (tw.level < 3) {
      const cost = def.costs[tw.level];
      const poor = g.gold < cost;
      const nextSt = def.levels[tw.level];
      html += `<div class="pop-next">${t(L, 'nextLevel')}：${this.briefStats(tw.type, nextSt)}</div>
        <button class="up-btn ${poor ? 'poor' : ''}" data-act="upgrade"><span>${t(L, 'upgradeTo')}${tw.level + 1}</span><b>${cost} ${L === 'en' ? 'g' : '金'}</b></button>`;
    } else if (tw.level === 3) {
      const cost = def.costs[3];
      const poor = g.gold < cost;
      html += `<div class="pop-next">${t(L, 'chooseBranch')}</div>`;
      for (const [bid, b] of Object.entries(def.branches)) {
        html += `<button class="up-btn branch ${poor ? 'poor' : ''}" data-act="branch" data-branch="${bid}">
          <span class="br-name" style="--tc:${b.color}">${nm(b, L)}</span>
          <small>${descOf(b, L)}</small>
          <b>${cost} ${L === 'en' ? 'g' : '金'}</b>
        </button>`;
      }
    } else {
      html += `<div class="pop-max">${t(L, 'maxed')}</div>`;
    }
    const refund = Math.round(tw.invested * SELL_RATE);
    if (!(g.mode && g.mode.noSell)) {
      html += `<button class="sell-btn" data-act="sell">${t(L, 'sellRefund')} ${refund} ${L === 'en' ? 'g' : '金'}</button>`;
    } else {
      html += `<div class="pop-next">${L === 'en' ? 'No selling in Iron mode' : '铁人模式不可售塔'}</div>`;
    }
    this.el.popover.innerHTML = html;
    this.el.popover.hidden = false;
    this.placePopover(slot);
    this.refreshPreview();
  }

  onPopoverOver(e) {
    if (!this.menuSlot) return;
    const btn = e.target.closest('[data-act="build"]');
    if (!btn) return;
    const s = slotById(this.menuSlot);
    if (s) this.view.preview = { x: s.x, y: s.y, range: this.previewRange(btn.dataset.type) };
  }

  onPopoverClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const g = this.game;
    if (act === 'close') { this.closePopover(); this.refreshPreview(); return; }
    if (act === 'build') {
      const slotId = this.menuSlot;
      if (!slotId) return;
      const res = g.build(slotId, btn.dataset.type);
      if (res.ok) { this.closePopover(); this.refreshPreview(); this.saveRunNow(); }
      else { this.toast(res.error); this.sound?.play('deny'); }
      return;
    }
    if (act === 'upgrade') {
      const id = this.panelSlot;
      if (!id) return;
      const res = g.upgrade(id);
      if (res.ok) { this.openTowerPanel(slotById(id)); this.saveRunNow(); }
      else { this.toast(res.error); this.sound?.play('deny'); }
      return;
    }
    if (act === 'branch') {
      const id = this.panelSlot;
      if (!id) return;
      const res = g.upgrade(id, btn.dataset.branch);
      if (res.ok) { this.openTowerPanel(slotById(id)); this.saveRunNow(); }
      else { this.toast(res.error); this.sound?.play('deny'); }
      return;
    }
    if (act === 'sell') {
      const id = this.panelSlot;
      if (!id) return;
      const res = g.sell(id);
      if (!res.ok) { this.toast(res.error); this.sound?.play('deny'); return; }
      this.closePopover();
      this.refreshPreview();
      this.saveRunNow();
    }
  }

  // ---------- 文案：塔属性 ----------

  statLine(tw) {
    const st = getTowerStats(tw);
    const L = this.lang;
    if (tw.type === 'barracks') {
      return L === 'en'
        ? `Soldiers ×${st.soldierCount} · ${st.soldierHp} HP · ${st.soldierDmg} dmg / ${fmt(st.soldierCd)}s · block ${st.blockCap} · engage ${fmt(st.range)}`
        : `士兵 ×${st.soldierCount} · ${st.soldierHp} 生命 · ${st.soldierDmg} 伤害 / ${fmt(st.soldierCd)}s · 拦截 ${st.blockCap} 名 · 迎击 ${fmt(st.range)} 格`;
    }
    if (tw.type === 'artillery') {
      return L === 'en'
        ? `Damage ${st.damage} · splash ${fmt(st.splash)} · interval ${fmt(st.cooldown)}s · range ${fmt(st.range)}`
        : `伤害 ${st.damage} · 溅射 ${fmt(st.splash)} 格 · 间隔 ${fmt(st.cooldown)}s · 射程 ${fmt(st.range)} 格`;
    }
    if (tw.type === 'support') {
      let s = L === 'en'
        ? `Aura: damage +${Math.round(st.auraDmg * 100)}% · speed +${Math.round(st.auraRate * 100)}% · radius ${fmt(st.range)}`
        : `光环：伤害 +${Math.round(st.auraDmg * 100)}% · 攻速 +${Math.round(st.auraRate * 100)}% · 半径 ${fmt(st.range)} 格`;
      if (st.auraRange) s += L === 'en' ? ` · range +${Math.round(st.auraRange * 100)}%` : ` · 射程 +${Math.round(st.auraRange * 100)}%`;
      return s;
    }
    if (tw.type === 'frost') {
      let s = L === 'en'
        ? `Damage ${st.damage} (magic) · splash ${fmt(st.splash)} · slow ${Math.round(st.slow * 100)}% / ${fmt(st.slowDuration)}s · interval ${fmt(st.cooldown)}s · range ${fmt(st.range)}`
        : `伤害 ${st.damage}（魔法） · 溅射 ${fmt(st.splash)} 格 · 减速 ${Math.round(st.slow * 100)}% / ${fmt(st.slowDuration)}s · 间隔 ${fmt(st.cooldown)}s · 射程 ${fmt(st.range)} 格`;
      if (st.freezeChance) s += L === 'en' ? ` · freeze ${Math.round(st.freezeChance * 100)}%` : ` · 冻结 ${Math.round(st.freezeChance * 100)}%`;
      return s;
    }
    if (tw.type === 'tesla') {
      let s = L === 'en'
        ? `Damage ${st.damage} (magic) · chains ${st.chains} · interval ${fmt(st.cooldown)}s · range ${fmt(st.range)}`
        : `伤害 ${st.damage}（魔法） · 连锁 ${st.chains} 目标 · 间隔 ${fmt(st.cooldown)}s · 射程 ${fmt(st.range)} 格`;
      if (st.stunChance) s += L === 'en' ? ` · paralyze ${Math.round(st.stunChance * 100)}%` : ` · 麻痹 ${Math.round(st.stunChance * 100)}%`;
      if (st.armorBonus) s += L === 'en' ? ` · vs armored +${Math.round(st.armorBonus * 100)}%` : ` · 破甲 +${Math.round(st.armorBonus * 100)}%`;
      return s;
    }
    if (tw.type === 'arrow') {
      let s = L === 'en'
        ? `Damage ${st.damage} · interval ${fmt(st.cooldown)}s · range ${fmt(st.range)}`
        : `伤害 ${st.damage} · 间隔 ${fmt(st.cooldown)}s · 射程 ${fmt(st.range)} 格`;
      if (st.crit) s += L === 'en' ? ` · crit ${Math.round(st.crit * 100)}%` : ` · 暴击 ${Math.round(st.crit * 100)}%`;
      if (st.targets > 1) s += L === 'en' ? ` · targets ${st.targets}` : ` · 目标 ${st.targets}`;
      return s;
    }
    if (tw.type === 'venom') {
      let s = L === 'en'
        ? `Damage ${st.damage} (magic) · splash ${fmt(st.splash)} · cloud ${st.cloudDps}/s for ${fmt(st.cloudDuration)}s · interval ${fmt(st.cooldown)}s · range ${fmt(st.range)}`
        : `伤害 ${st.damage}（魔法） · 溅射 ${fmt(st.splash)} 格 · 毒云 ${st.cloudDps}/s 持续 ${fmt(st.cloudDuration)}s（半径 ${fmt(st.cloudRadius)}） · 间隔 ${fmt(st.cooldown)}s · 射程 ${fmt(st.range)} 格`;
      if (st.armorBonus) s += L === 'en' ? ` · armored +${Math.round(st.armorBonus * 100)}%` : ` · 对护甲 +${Math.round(st.armorBonus * 100)}%`;
      return s;
    }
    if (tw.type === 'ballista') {
      let s = L === 'en'
        ? `Damage ${st.damage} (physical) · armor pierce ${Math.round((st.armorPierce || 0) * 100)}% · interval ${fmt(st.cooldown)}s · range ${fmt(st.range)}`
        : `伤害 ${st.damage}（物理） · 穿甲 ${Math.round((st.armorPierce || 0) * 100)}% · 间隔 ${fmt(st.cooldown)}s · 射程 ${fmt(st.range)} 格`;
      if (st.splash) s += L === 'en' ? ` · splash ${fmt(st.splash)}` : ` · 溅射 ${fmt(st.splash)} 格`;
      if (st.bossBonus) s += L === 'en' ? ` · vs bosses +${Math.round(st.bossBonus * 100)}%` : ` · 对 Boss +${Math.round(st.bossBonus * 100)}%`;
      return s;
    }
    let s = L === 'en'
      ? `Damage ${st.damage} (magic) · interval ${fmt(st.cooldown)}s · range ${fmt(st.range)}`
      : `伤害 ${st.damage}（魔法） · 间隔 ${fmt(st.cooldown)}s · 射程 ${fmt(st.range)} 格`;
    if (st.burnMult) s += L === 'en' ? ` · burn ${Math.round(st.burnMult * 100)}%/s` : ` · 灼烧 ${Math.round(st.burnMult * 100)}%/s`;
    if (st.armorBonus) s += L === 'en' ? ` · pierce +${Math.round(st.armorBonus * 100)}%` : ` · 破甲 +${Math.round(st.armorBonus * 100)}%`;
    if (st.stunChance) s += L === 'en' ? ` · stun ${Math.round(st.stunChance * 100)}%` : ` · 眩晕 ${Math.round(st.stunChance * 100)}%`;
    return s;
  }

  briefStats(type, st) {
    const L = this.lang;
    if (type === 'barracks') {
      return L === 'en'
        ? `Soldiers ×${st.soldierCount} · ${st.soldierHp} HP · ${st.soldierDmg} dmg · block ${st.blockCap} · engage ${fmt(st.range)}`
        : `士兵 ×${st.soldierCount} · ${st.soldierHp} 生命 · ${st.soldierDmg} 伤害 · 拦截 ${st.blockCap} 名 · 迎击 ${fmt(st.range)} 格`;
    }
    if (type === 'artillery') {
      return L === 'en'
        ? `Damage ${st.damage} · splash ${fmt(st.splash)} · range ${fmt(st.range)}`
        : `伤害 ${st.damage} · 溅射 ${fmt(st.splash)} 格 · 射程 ${fmt(st.range)} 格`;
    }
    if (type === 'support') {
      return L === 'en'
        ? `Aura damage +${Math.round(st.auraDmg * 100)}% · speed +${Math.round(st.auraRate * 100)}% · radius ${fmt(st.range)}`
        : `光环伤害 +${Math.round(st.auraDmg * 100)}% · 攻速 +${Math.round(st.auraRate * 100)}% · 半径 ${fmt(st.range)} 格`;
    }
    if (type === 'frost') {
      return L === 'en'
        ? `Damage ${st.damage} · splash ${fmt(st.splash)} · slow ${Math.round(st.slow * 100)}% · range ${fmt(st.range)}`
        : `伤害 ${st.damage} · 溅射 ${fmt(st.splash)} 格 · 减速 ${Math.round(st.slow * 100)}% · 射程 ${fmt(st.range)} 格`;
    }
    if (type === 'tesla') {
      return L === 'en'
        ? `Damage ${st.damage} · chains ${st.chains} · range ${fmt(st.range)}`
        : `伤害 ${st.damage} · 连锁 ${st.chains} 目标 · 射程 ${fmt(st.range)} 格`;
    }
    if (type === 'venom') {
      return L === 'en'
        ? `Damage ${st.damage} · cloud ${st.cloudDps}/s ${fmt(st.cloudDuration)}s · range ${fmt(st.range)}`
        : `伤害 ${st.damage} · 毒云 ${st.cloudDps}/s×${fmt(st.cloudDuration)}s · 射程 ${fmt(st.range)} 格`;
    }
    if (type === 'ballista') {
      return L === 'en'
        ? `Damage ${st.damage} · pierce ${Math.round((st.armorPierce || 0) * 100)}% · range ${fmt(st.range)}`
        : `伤害 ${st.damage} · 穿甲 ${Math.round((st.armorPierce || 0) * 100)}% · 射程 ${fmt(st.range)} 格`;
    }
    return L === 'en'
      ? `Damage ${st.damage} · interval ${fmt(st.cooldown)}s · range ${fmt(st.range)}`
      : `伤害 ${st.damage} · 间隔 ${fmt(st.cooldown)}s · 射程 ${fmt(st.range)} 格`;
  }

  toast(msg, ms) {
    const el = this.el.toast;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => { el.hidden = true; }, ms || 1700);
  }

  // ---------- 图鉴 / 成就 / 设置 ----------

  openModal(kind, silent) {
    this._modalKind = kind;
    const L = this.lang;
    this.el.modal.hidden = false;
    if (!silent && this.sound) this.sound.play('ui');
    if (kind === 'codex') {
      this.el.modalTitle.textContent = t(L, 'codex');
      this.el.modalBody.innerHTML = this.buildCodexHtml();
    } else if (kind === 'achv') {
      this.el.modalTitle.textContent = t(L, 'achvTitle');
      this.el.modalBody.innerHTML = this.buildAchvHtml();
    } else if (kind === 'settings') {
      this.el.modalTitle.textContent = t(L, 'settingsTitle');
      this.el.modalBody.innerHTML = this.buildSettingsHtml();
    }
  }

  closeModal() {
    this._modalKind = null;
    this.el.modal.hidden = true;
    this.el.modalBody.innerHTML = '';
  }

  onModalCloseIfAny() {
    if (this._modalKind) this.closeModal();
  }

  onModalClick(e) {
    const langBtn = e.target.closest('[data-lang]');
    if (langBtn) { this.setLang(langBtn.dataset.lang); this.sound?.play('ui'); return; }
    const tg = e.target.closest('[data-toggle="sound"]');
    if (tg) {
      const on = !(store.data.settings.sound !== false);
      store.setSetting('sound', on);
      if (this.sound) { this.sound.setEnabled(on); this.sound.init(); if (on) this.sound.play('ui'); }
      this.openModal('settings', true);
      return;
    }
    // T22：静音开关（写 store + audio.setMuted；解除静音时恢复音频上下文）
    const mu = e.target.closest('[data-toggle="mute"]');
    if (mu) {
      const m = !store.data.settings.muted;
      store.setSetting('muted', m);
      if (this.sound && typeof this.sound.setMuted === 'function') this.sound.setMuted(m);
      if (this.sound && !m) { this.sound.init(); if (typeof this.sound.play === 'function') this.sound.play('ui'); }
      this.openModal('settings', true);
      return;
    }
    const rs = e.target.closest('[data-act="reset-save"]');
    if (rs) {
      if (typeof window !== 'undefined' && window.confirm(t(this.lang, 'resetConfirm'))) {
        store.resetAll();
        this.refreshMenu();
        this.openModal('settings', true);
        this.toast(t(this.lang, 'saveResetDone'));
      }
    }
  }

  onModalInput(e) {
    if (e.target && e.target.id === 'set-volume') {
      const v = Number(e.target.value) / 100;
      store.setSetting('volume', v);
      this.sound?.setVolume(v);
      if (this.sound) this.sound.init();
    }
    // T22：音乐 / 音效分轨滑条（0-100 → 0-1；变更即写 store 并实时生效）
    if (e.target && e.target.id === 'set-music') {
      const v = Number(e.target.value) / 100;
      store.setSetting('musicVol', v);
      if (this.sound && typeof this.sound.setMusicVolume === 'function') this.sound.setMusicVolume(v);
      if (this.sound) this.sound.init();
    }
    if (e.target && e.target.id === 'set-sfx') {
      const v = Number(e.target.value) / 100;
      store.setSetting('sfxVol', v);
      if (this.sound && typeof this.sound.setSfxVolume === 'function') this.sound.setSfxVolume(v);
      if (this.sound) this.sound.init();
    }
  }

  buildCodexHtml() {
    const L = this.lang;
    const towers = TOWER_ORDER.map((type) => {
      const def = TOWERS[type];
      const lv = def.levels.map((s, i) => `<span>Lv.${i + 1} · ${this.briefStats(type, s)}</span>`).join('');
      const brs = Object.entries(def.branches).map(([bid, b]) => `<div class="cx-branch"><b style="color:${b.color}">${nm(b, L)}</b><small>${descOf(b, L)}</small></div>`).join('');
      return `<div class="cx-card">
        <div class="cx-head"><span class="opt-glyph" style="--tc:${def.color}">${def.glyph}</span><b>${nm(def, L)}</b><small>${t(L, 'costs')} ${def.costs.join(' / ')}</small></div>
        <p class="cx-desc">${roleOf(def, L)}</p>
        <div class="cx-lv">${lv}</div>
        <div class="cx-brs">${brs}</div>
      </div>`;
    }).join('');
    const enemies = Object.entries(ENEMIES).map(([id, e]) => {
      const ename = nm(e, L);
      const stats = `${t(L, 'hp')} ${e.hp} · ${t(L, 'speedLabel')} ${e.speed} · ${t(L, 'armor')} ${Math.round((e.armor || 0) * 100)}% · ${t(L, 'bounty')} ${e.bounty} · ${t(L, 'leak')} ${e.leak}${e.flying ? ' · ✈' : ''}`;
      return `<div class="cx-card cx-enemy">
        <div class="cx-head"><i class="en-dot" style="background:${e.color}"></i><b>${ename}</b>${e.boss ? '<span class="cx-tag">BOSS</span>' : ''}</div>
        <div class="cx-lv"><span>${stats}</span></div>
        <p class="cx-desc">${traitOf(id, L)}</p>
      </div>`;
    }).join('');
    const skills = SKILL_ORDER.map((id) => {
      const s = SKILLS[id];
      const tag = `CD ${s.cooldown}s · ${s.goldCost || 0}${L === 'en' ? 'g' : '金'} · ×${s.usesPerRound || '∞'}`;
      return `<div class="cx-card"><div class="cx-head"><span class="opt-glyph" style="--tc:${s.color}">${s.glyph}</span><b>${nm(s, L)}</b><small>${tag}</small></div><p class="cx-desc">${descOf(s, L)}</p></div>`;
    }).join('');
    const hero = `<div class="cx-card"><div class="cx-head"><span class="opt-glyph" style="--tc:#2c5f9e">${HERO.glyph}</span><b>${nm(HERO, L)}</b><small>${t(L, 'hp')} ${HERO.hp} · ${t(L, 'speedLabel')} ${HERO.speed}</small></div><p class="cx-desc">${descOf(HERO, L)}</p></div>`;
    return `<div class="cx-sec"><h3>${t(L, 'codexTowers')}</h3><div class="cx-grid">${towers}</div></div>
      <div class="cx-sec"><h3>${t(L, 'codexEnemies')}</h3><div class="cx-grid">${enemies}</div></div>
      <div class="cx-sec"><h3>${t(L, 'codexSkills')}</h3><div class="cx-grid">${skills}${hero}</div></div>`;
  }

  buildAchvHtml() {
    const L = this.lang;
    const got = ACHIEVEMENTS.filter((a) => store.data.achievements[a.id]).length;
    const list = ACHIEVEMENTS.map((a) => {
      const on = !!store.data.achievements[a.id];
      return `<div class="achv-card ${on ? 'on' : ''}"><span class="achv-mark">${on ? '★' : '☆'}</span><div><b>${nm(a, L)}</b><small>${L === 'en' ? (a.descEn || a.desc) : a.desc}</small></div></div>`;
    }).join('');
    return `<div class="achv-sum">${t(L, 'achvGot')} ${got} / ${ACHIEVEMENTS.length}</div><div class="achv-list">${list}</div>`;
  }

  buildSettingsHtml() {
    const L = this.lang;
    const st = store.data.settings;
    const on = st.sound !== false;
    const muted = !!st.muted;
    const mv = Math.round((st.musicVol ?? 0.5) * 100);
    const sv = Math.round((st.sfxVol ?? 1) * 100);
    return `<div class="set-row"><span>${t(L, 'language')}</span><div class="set-opts">
        <button class="pill-btn ${this.lang === 'zh' ? 'on' : ''}" data-lang="zh">中文</button>
        <button class="pill-btn ${this.lang === 'en' ? 'on' : ''}" data-lang="en">English</button>
      </div></div>
      <div class="set-row"><span>${t(L, 'sound')}</span><div class="set-opts">
        <button class="pill-btn ${on ? 'on' : ''}" data-toggle="sound">${on ? t(L, 'on') : t(L, 'off')}</button>
      </div></div>
      <div class="set-row"><span>${t(L, 'musicVolume')}</span><input id="set-music" type="range" min="0" max="100" value="${mv}"></div>
      <div class="set-row"><span>${t(L, 'sfxVolume')}</span><input id="set-sfx" type="range" min="0" max="100" value="${sv}"></div>
      <div class="set-row"><span>${t(L, 'mute')}</span><div class="set-opts">
        <button class="pill-btn ${muted ? 'on' : ''}" data-toggle="mute">${muted ? t(L, 'on') : t(L, 'off')}</button>
      </div></div>
      <div class="set-row"><span></span><button class="btn-ghost small" data-act="reset-save">${t(L, 'resetSave')}</button></div>`;
  }

  // ---------- 结算 ----------

  fillResult(res, rec) {
    const L = this.lang;
    const win = res.victory;
    const mode = MODES[res.modeId] || MODES.normal;
    const map = MAPS[res.mapId] || MAPS.pass;
    let kicker, title;
    if (res.endless) { kicker = t(L, 'endlessKicker'); title = t(L, 'endlessTitle', res.wavesCleared || res.wave); }
    else if (win) { kicker = t(L, 'victoryKicker'); title = t(L, 'victoryTitle'); }
    else { kicker = t(L, 'defeatKicker'); title = t(L, 'defeatTitle'); }
    const stageIdx = MAP_ORDER.indexOf(res.mapId) + 1;
    const stageTag = stageIdx > 0 ? `${t(L, 'stageNo', stageIdx)} · ` : '';
    this.el.resultKicker.textContent = `${kicker} · ${stageTag}${nm(map, L)} · ${nm(mode, L)}`;
    this.el.resultTitle.textContent = title;
    this.el.resultStars.hidden = !!res.endless;
    document.querySelectorAll('#result-stars span').forEach((el, i) => {
      el.classList.toggle('on', i < res.stars);
    });
    const secs = Math.round(res.time);
    const mm = Math.floor(secs / 60);
    const ss = String(secs % 60).padStart(2, '0');
    const wc = mode.endless ? '∞' : (mode.daily ? DAILY_WAVES : (map.waves ? map.waves.length : 15));
    const waveTxt = mode.endless ? `${res.wavesCleared}` : `${res.wave}/${wc}`;
    this.el.resultStats.innerHTML = `
      <div><span>${t(L, 'statLives')}</span><b>${res.lives}/${res.maxLives || START_LIVES}</b></div>
      <div><span>${t(L, 'statWave')}</span><b>${waveTxt}</b></div>
      <div><span>${t(L, 'statKills')}</span><b>${res.kills}</b></div>
      <div><span>${t(L, 'statLeaks')}</span><b>${res.leaks}</b></div>
      <div><span>${t(L, 'statGold')}</span><b>${res.gold}</b></div>
      <div><span>${t(L, 'statTime')}</span><b>${mm}:${ss}</b></div>`;
    // 连续战役：胜利后提供「进入下一关」（沿用当前模式）；最后一关 / 每日挑战 / 无尽不显示
    const chainNext = (win && mode.starMode && !mode.daily && !res.endless) ? nextStageId(res.mapId) : null;
    this._nextStageId = (chainNext && store.isUnlocked(chainNext)) ? chainNext : null;
    const showNext = !!this._nextStageId;
    this.el.btnNextLevel.hidden = !showNext;
    if (showNext) this.el.btnNextLevel.textContent = `${t(L, 'nextStage')} · ${nm(MAPS[this._nextStageId], L)}`;
    this.el.btnAgain.classList.toggle('btn-primary', !showNext);
    this.el.btnAgain.classList.toggle('btn-ghost', showNext);

    let extra = '';
    const sep = L === 'en' ? ' · ' : '、';
    if (rec) {
      if (rec.newRecord) extra += `<div class="rx-line">${t(L, 'newRecord')}：${nm(map, L)} · ${t(L, 'waveLabel')} ${res.wavesCleared}</div>`;
      if (rec.unlockedStage) extra += `<div class="rx-line ok">★ ${t(L, 'unlockStage')}：${nm(MAPS[rec.unlockedStage], L)}</div>`;
      if (rec.newAchievements.length) {
        const names = rec.newAchievements.map((id) => { const a = ACHIEVEMENTS.find((x) => x.id === id); return a ? nm(a, L) : id; }).join(sep);
        extra += `<div class="rx-line achv">${t(L, 'newAchv')}：${names}</div>`;
      }
    }
    if (win && MAP_ORDER[MAP_ORDER.length - 1] === res.mapId) {
      extra += `<div class="rx-line ok">★ ${t(L, 'finalStageDone')}</div>`;
    }
    this.el.resultExtra.innerHTML = extra;
  }

  // ---------- T24：进行中对局自动存档 / 刷新恢复 ----------

  // 构造存档包装：{ v, savedAt, mapId, modeId, meta, snap }；非对局阶段返回 null
  buildRunSave() {
    const g = this.game;
    if (g.phase !== 'prepare' && g.phase !== 'wave') return null;
    const snap = g.exportState();
    return {
      v: RUN_SAVE_V,
      savedAt: Date.now(),
      mapId: snap.mapId,
      modeId: snap.modeId,
      meta: {
        wave: g.wave, wavesCleared: g.wavesCleared, lives: g.lives, gold: g.gold, phase: g.phase,
        heroLevel: g.hero ? g.hero.level : 1, totalTime: Math.round(g.totalTime),
      },
      snap,
    };
  }

  // 立即落盘（仅 prepare / wave 阶段）；返回是否写入
  saveRunNow() {
    const payload = this.buildRunSave();
    if (!payload) return false;
    const ok = store.saveRun(payload);
    this._runSaveT = nowMs();
    return ok;
  }

  // 兜底强制落盘（pagehide / beforeunload / visibilitychange(hidden)）：
  // 对局中写入最新快照；不在对局中（含结算/菜单）清理残留快照
  flushRunSave() {
    const g = this.game;
    if (g.phase === 'prepare' || g.phase === 'wave') { this.saveRunNow(); return; }
    if (g.phase === 'menu' || g.phase === 'victory' || g.phase === 'defeat') this.clearRunSave();
  }

  clearRunSave() {
    store.clearRun();
  }

  // 载入时尝试恢复进行中对局：成功进入对局画面并 toast；无效/版本不符则静默丢弃并停留主菜单
  _tryRestoreRun() {
    const save = store.loadRun();
    if (!save) return false;
    const drop = () => { store.clearRun(); return false; };
    if (typeof save !== 'object' || save.v !== RUN_SAVE_V) return drop();
    const snap = save.snap;
    if (!snap || typeof snap !== 'object' || snap.schema !== SAVE_SCHEMA) return drop();
    const stageId = snap.mapId;
    const modeId = snap.modeId;
    if (typeof stageId !== 'string' || !MAPS[stageId] || typeof modeId !== 'string' || !MODES[modeId]) return drop();
    if (save.mapId !== stageId || save.modeId !== modeId) return drop();
    if (snap.phase !== 'prepare' && snap.phase !== 'wave') return drop();
    // 按原开局顺序建立地图 / 模式上下文（useMap → syncMap → renderer.setMap），再就地导入引擎状态
    let map;
    try { map = useMap(stageId); } catch (e) { return drop(); }
    syncMap();
    this.renderer.setMap(map);
    this.selectedMapId = stageId;
    this.selectedModeId = modeId;
    if (!this.game.importState(snap)) {
      // 引擎校验失败：丢弃快照并恢复到正常主菜单预览态（importState 失败不改动引擎状态，但 setMode 需重跑）
      store.clearRun();
      this.previewContext();
      this.refreshMenu();
      return false;
    }
    this._runMapId = stageId;
    this._runSaveT = nowMs();
    this.resetUi();
    this._prevPhase = this.game.phase; // 视作正常状态同步，不触发阶段切换清场逻辑
    // P0 修复（刷新后 BGM 丢失）：自动恢复发生在页面载入时、没有用户手势，不能在此直接 init（autoplay 策略会挂起 ctx）。
    // 改为武装音频：首个用户手势（pointerdown/keydown/touchstart）在 Sound 内部创建 ctx 并按恢复时的 phase/wave 对齐 BGM。
    if (this.sound && typeof this.sound.arm === 'function') this.sound.arm({ phase: this.game.phase, wave: this.game.wave });
    if (modeId !== 'daily') { store.data.lastStage = stageId; store.save(); }
    this._beginPortalRound();
    this.saveRunNow(); // 规范化落盘一次（补充新字段/裁剪 meta）
    this._runRestored = true;
    this.toast(t(this.lang, 'runRestored'), 2600);
    this.update();
    return true;
  }

  // ---------- 每帧同步 ----------

  update() {
    const g = this.game;
    const L = this.lang;
    const D = this._dom;
    const lives = Math.max(0, g.lives);
    if (D.lives !== lives) { D.lives = lives; this.el.lives.textContent = String(lives); }
    if (D.gold !== g.gold) { D.gold = g.gold; this.el.gold.textContent = String(g.gold); }
    const mode = g.mode || MODES.normal;
    const wc = g.waveCount();
    const waveTxt = wc === Infinity ? `${g.wave}` : `${Math.min(g.wave, wc)}/${wc}`;
    if (D.wave !== waveTxt) { D.wave = waveTxt; this.el.wave.textContent = waveTxt; }

    const playing = g.phase === 'prepare' || g.phase === 'wave';
    // 模式信息 chip
    if (playing || g.phase === 'victory' || g.phase === 'defeat') {
      const map = MAPS[this.activeRunMapId()] || MAPS.pass;
      const idx = MAP_ORDER.indexOf(map.id) + 1;
      const txt = idx > 0
        ? `${idx}/${STAGE_COUNT} · ${nm(map, L)} · ${nm(mode, L)}`
        : `${nm(map, L)} · ${nm(mode, L)}`;
      const b = this.el.modeChip.firstElementChild;
      if (D.chipHidden !== false) { D.chipHidden = false; this.el.modeChip.hidden = false; }
      if (b && D.chipTxt !== txt) { D.chipTxt = txt; b.textContent = txt; }
    } else if (D.chipHidden !== true) {
      D.chipHidden = true; this.el.modeChip.hidden = true;
    }

    // 英雄阵亡时取消选中
    if (this.heroSelected && (!g.hero || !g.hero.alive)) {
      this.heroSelected = false;
      this.view.heroSelected = false;
    }

    // 阶段变化
    if (g.phase !== this._prevPhase) {
      if (g.phase === 'prepare' && this._prevPhase === 'wave') {
        this.toast(L === 'en' ? `Wave ${g.wave} cleared · +${g.lastReward} gold` : `第 ${g.wave} 波完成 · 奖励 +${g.lastReward} 金`);
      }
      if (g.phase === 'victory' || g.phase === 'defeat' || g.phase === 'menu') {
        this.closePopover(false);
        this.view.selectedType = null;
        this.view.hoverSlot = null;
        this.view.preview = null;
        this.view.skillPreview = null;
        this.targetingSkill = null;
        this.heroSelected = false;
        this.view.heroSelected = false;
        this.syncTowerBar();
        if (this.canvas) this.canvas.style.cursor = 'default';
      }
      this._prevPhase = g.phase;
    }
    // T18a 修复：波内提前召唤的 toast 已改由 earlyWave 事件驱动（见 onEvent），
    // 原「_prevWave 波号差分」会在每次自然开波时误报「提前召唤」，已移除

    const over = g.phase === 'victory' || g.phase === 'defeat';

    // 下一波预告 / 波次状态
    let html = '';
    if (g.phase === 'prepare') {
      const nextGroups = g.getWaveGroups(g.wave + 1);
      if (nextGroups && nextGroups.length) {
        html = `<span class="pv-label">${t(L, 'nextWave')}</span>` + nextGroups.map(([type, count]) => {
          const def = ENEMIES[type];
          if (!def) return '';
          return `<span class="pv-chip"><i style="background:${def.color}"></i>${nm(def, L)}×${count}</span>`;
        }).join('');
      }
    } else if (g.phase === 'wave') {
      const remaining = g.enemies.length + Math.max(0, g.spawnQueue.length - g.spawnPtr);
      html = `<span class="pv-label live">${t(L, 'waveNow', g.wave)}</span><span class="pv-chip">${t(L, 'remaining', remaining)}</span>`;
    }
    if (html !== this._previewHtml) {
      this.el.preview.innerHTML = html;
      this._previewHtml = html;
    }

    if (g.phase === 'prepare') {
      this.el.btnNext.hidden = false;
      const bonus = g.wave >= 1 ? t(L, 'earlyBonus') : '';
      const txt = t(L, 'startNext', Math.max(0, Math.ceil(g.prepareTimer)), bonus);
      if (txt !== this._nextText) { this.el.btnNext.textContent = txt; this._nextText = txt; }
    } else if (
      // T15：本波敌人全部入场后，波内可提前召唤下一波（击杀赏金加成）
      g.phase === 'wave' && g.wave < g.waveCount() &&
      g.spawnPtr >= g.spawnQueue.length && g.enemies.length > 0
    ) {
      this.el.btnNext.hidden = false;
      const txt = t(L, 'summonNext', Math.round(EARLY_KILL_BONUS_PCT * 100));
      if (txt !== this._nextText) { this.el.btnNext.textContent = txt; this._nextText = txt; }
    } else if (!this.el.btnNext.hidden) {
      this.el.btnNext.hidden = true;
    }

    const spTxt = `${g.speed}×`;
    if (D.speed !== spTxt) { D.speed = spTxt; this.el.btnSpeed.textContent = spTxt; }
    const spActive = g.speed === 2;
    if (D.speedActive !== spActive) { D.speedActive = spActive; this.el.btnSpeed.classList.toggle('active', spActive); }
    const paTxt = g.paused ? (L === 'en' ? 'Resume' : '继续') : t(L, 'pause');
    if (D.pause !== paTxt) { D.pause = paTxt; this.el.btnPause.textContent = paTxt; }

    // 技能 / 英雄栏
    this.syncAbilityBar();

    // 遮罩与界面
    const showStart = g.phase === 'menu';
    // 世界地图只在主菜单可见时跑自己的 rAF（对局/暂停/结算期间暂停离屏重绘，省电省帧）
    if (this.worldmap && typeof this.worldmap.setPaused === 'function') {
      const wmPaused = !showStart;
      if (this._wmPaused !== wmPaused) { this._wmPaused = wmPaused; this.worldmap.setPaused(wmPaused); }
    }
    const showPause = g.paused && playing;
    const setHidden = (el, key, hidden) => { if (D[key] !== hidden) { D[key] = hidden; el.hidden = hidden; } };
    setHidden(this.el.screenStart, 'startHidden', !showStart);
    setHidden(this.el.screenPause, 'pauseHidden', !showPause);
    if (showPause) {
      const map = MAPS[this.activeRunMapId()] || MAPS.pass;
      const txt = `${nm(map, L)} · ${nm(mode, L)} · ${t(L, 'waveNow', g.wave)}`;
      if (this.el.pauseInfo.textContent !== txt) this.el.pauseInfo.textContent = txt;
    }
    // T24：进行中对局自动存档（节流周期 ≥1s；玩家操作 / 页面隐藏时另即时落盘）
    if (playing) {
      const now = nowMs();
      if (now - this._runSaveT >= RUN_SAVE_INTERVAL) this.saveRunNow();
    }
    if (over && !this._resultShown) {
      this._resultShown = true;
      this.clearRunSave(); // T24：结算（胜利/失败）清除进行中快照，刷新不再恢复
      const rec = store.recordResult(g.result);
      this.fillResult(g.result, rec);
      this._reportPortalRound(g.result);
      this.refreshMenu();
    }
    if (!over) this._resultShown = false;
    setHidden(this.el.screenResult, 'resultHidden', !over);
    setHidden(this.el.overlay, 'overlayHidden', !(showStart || showPause || over));
  }
}
