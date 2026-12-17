// 程序化音效与分层背景音乐（Web Audio，无外部素材）；首次用户手势后 init()
// 音量入参统一净化：非有限数值（损坏存档 "abc"/NaN/undefined）保留原值，其余钳到 [0,1]，避免写入 AudioParam 抛错
function clampVol(v, cur) {
  const n = (typeof v === 'number') ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : cur;
}
// T21：music/sfx 双总线（setMusicVolume/setSfxVolume/setMuted）+ 分层状态驱动 BGM
export class Sound {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 0.7;
    this._last = {};
    this._bgmTimer = null;
    this._gust = 0;
    // T21 双总线：music/sfx 分离增益，音量 API 独立控制（音量 0 = gain 0，节点保留不销毁）
    this.muted = false;
    this.musicVol = 0.5;  // BGM 相对音量默认 0.5，显著低于音效，不压战斗音
    this.sfxVol = 1.0;
    this._phase = 'menu';
    this._waveN = 0;
    this._combatOn = false;
    this._intensity = 0.5;
    this._varL = 0;
    this._progKey = 'warm';
    this._lastStinger = 0;
    // T20b 敌型音色分档表（与 config.js ENEMIES 的 armor/melee/flying 对齐；未知类型回落轻档）
    this._stepIron = { shield: 1, cavalry: 1, golem: 1, boss: 1, warlord: 1, titan: 1, idol: 1 };        // armor≥0.3 铁靴
    this._meleeHeavy = { shield: 1, cavalry: 1, golem: 1, boss: 1, warlord: 1, titan: 1, breaker: 1, idol: 1, idolEcho: 1 }; // 重锤
    this._dieBoss = { boss: 1, warlord: 1, titan: 1, idol: 1, toadKing: 1, bonelord: 1, clockwork: 1 };
    this._dieHeavy = { shield: 1, cavalry: 1, golem: 1, breaker: 1, idolEcho: 1, rockcrab: 1, toad: 1, necromancer: 1 };
    this._flying = { flyer: 1, bat: 1 };
    // P0 加固：音频自愈状态。
    // _armed=true 表示「本页需要音频」（由 init() 或 arm() 置位）；之后任意用户手势都会尝试创建/恢复 AudioContext，
    // 解决 a) 刷新后自动恢复对局无手势→ctx 从未创建；b) 游戏中途 ctx 被浏览器挂起（suspend）后无人拉起。
    this._armed = false;
    this._armedInfo = null;   // 恢复对局时的 { phase, wave }：首个手势建 ctx 后据此对齐 BGM 变奏/战斗层
    this._stats = { inits: 0, gestures: 0, resumes: 0, tickErrors: 0, evErrors: 0, ticks: 0, lastError: null };
    this._errAt = { tick: -1e9, ev: -1e9, resume: -1e9 };
    this._bindGesture();
  }

  // 任意用户手势（pointerdown 覆盖鼠标/触屏；keydown/touchstart 兜底旧环境）：passive + capture，
  // 不拦截、不改事件流；只在已武装（对局中/恢复对局）时生效，主菜单首次点击不会误启动 BGM。
  _bindGesture() {
    if (typeof window === 'undefined' || !window.addEventListener || this._gestureBound) return;
    this._gestureBound = true;
    this._onGesture = () => { try { this._gestureUnlock(); } catch (e) { /* 忽略 */ } };
    try {
      window.addEventListener('pointerdown', this._onGesture, { passive: true, capture: true });
      window.addEventListener('keydown', this._onGesture, { passive: true, capture: true });
      window.addEventListener('touchstart', this._onGesture, { passive: true, capture: true });
    } catch (e) { /* 忽略 */ }
  }

  // 标记「需要音频」但不在此创建 AudioContext（无手势创建会被 autoplay 策略挂起并告警）；
  // 真正的创建/恢复留给 _gestureUnlock / init 在用户手势内完成。info 为恢复对局上下文（可选）。
  arm(info) {
    this._armed = true;
    if (info) this._armedInfo = { phase: info.phase || 'wave', wave: Math.max(0, Math.floor(info.wave || 0)) };
  }

  // 用户手势回调：仅在已武装或 ctx 已存在时动作——首次在无手势页面（刷新自动恢复）建 ctx、恢复挂起的 ctx、保活 BGM 调度
  _gestureUnlock() {
    if (!this._armed && !this.ctx) return;
    this._armed = true;
    this._stats.gestures++;
    if (!this.ctx) { this.init(); return; }
    this._ensureRunning();
    this._ensureBgm(false);
  }

  // 尝试把 ctx 拉回 running（resume 返回 Promise：必须吞掉 rejection，避免 unhandledrejection 噪声）
  _ensureRunning() {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'running') return;
    if (typeof ctx.resume !== 'function') return;
    try {
      const p = ctx.resume();
      this._stats.resumes++;
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* 忽略 */ }
  }

  // BGM 调度保活：定时器丢失则重建；forceResync 或节拍明显过期则重新对齐时间轴
  _ensureBgm(forceResync) {
    if (!this.ctx || !this.musicBus) return;
    if (this._bgmTimer == null) { this._startBgm(); return; }
    if (forceResync) { this._resyncBgm(); return; }
    if (typeof this._nextBeat === 'number' && this._nextBeat < this.ctx.currentTime - 0.5) this._resyncBgm();
  }

  init() {
    this._armed = true;
    if (this.ctx) {
      this._ensureRunning();
      this._ensureBgm(false);
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this._stats.inits++;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled && !this.muted ? this.volume * 0.8 : 0;
      this.master.connect(this.ctx.destination);
      // T21 双总线：sfx/music 分离总线；现有全部音效走 sfxBus，BGM 分层走 musicBus
      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = this.sfxVol;
      this.sfxBus.connect(this.master);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = this.musicVol;
      this.musicBus.connect(this.master);
      // BGM 分层节点：氛围层（pad+arp）常驻，战斗层（pulse+perc）按 wave/phase 渐入渐出
      this.padGain = this.ctx.createGain(); this.padGain.gain.value = 1; this.padGain.connect(this.musicBus);
      this.arpGain = this.ctx.createGain(); this.arpGain.gain.value = 1; this.arpGain.connect(this.musicBus);
      this.pulseGain = this.ctx.createGain(); this.pulseGain.gain.value = 0; this.pulseGain.connect(this.musicBus);
      this.percGain = this.ctx.createGain(); this.percGain.gain.value = 0; this.percGain.connect(this.musicBus);
      this._padFilter = this.ctx.createBiquadFilter();
      this._padFilter.type = 'lowpass';
      this._padFilter.frequency.value = 700;
      this._padFilter.connect(this.padGain);
      this._percFilter = this.ctx.createBiquadFilter();
      this._percFilter.type = 'bandpass';
      this._percFilter.frequency.value = 1900;
      this._percFilter.Q.value = 1;
      this._percFilter.connect(this.percGain);
      // 打击噪声缓冲预分配一次（调度零每帧分配）
      const plen = Math.max(1, Math.floor(this.ctx.sampleRate * 0.2));
      this._percBuf = this.ctx.createBuffer(1, plen, this.ctx.sampleRate);
      const pd = this._percBuf.getChannelData(0);
      for (let i = 0; i < plen; i++) pd[i] = Math.random() * 2 - 1;
      // 页面隐藏自动暂停 BGM 调度；回前台重对齐节拍并唤醒 ctx（+ 定时器保活）
      if (this._onVis) { try { document.removeEventListener('visibilitychange', this._onVis); } catch (e) { /* 忽略 */ } }
      this._onVis = () => {
        if (!this.ctx) return;
        if (!document.hidden) {
          this._ensureRunning();
          this._ensureBgm(true);
        }
      };
      document.addEventListener('visibilitychange', this._onVis);
      this._startBgm();
      this._applyArmedInfo(); // 恢复对局场景：把手势解锁时创建的 BGM 对齐到当前波次/阶段
      this._ensureRunning();
    } catch (e) { this.ctx = null; this._stats.lastError = String(e && e.message || e); }
  }

  // 恢复对局首个手势建 ctx 后：按恢复时的波次/阶段对齐 BGM 调式、强度与战斗层（一次性）
  _applyArmedInfo() {
    const info = this._armedInfo;
    this._armedInfo = null;
    if (!info) return;
    if (info.wave >= 1) this._applyWaveProgress(info.wave);
    if (info.phase) this._phase = info.phase;
    this._combat(this._phase === 'wave', this._intensity);
  }

  setEnabled(on) {
    this.enabled = !!on;
    this._applyMaster();
  }

  setVolume(v) {
    this.volume = clampVol(v, this.volume);
    this._applyMaster();
  }

  _applyMaster() {
    if (!this.master) return;
    this.master.gain.value = (this.enabled && !this.muted) ? this.volume * 0.8 : 0;
  }

  // ===== T21 双总线音量 API（接口契约：工程 UI 设置面板按此接线，方法名不可改）=====
  setMusicVolume(v) {
    this.musicVol = clampVol(v, this.musicVol);
    if (this.musicBus) this.musicBus.gain.value = this.musicVol;
  }

  setSfxVolume(v) {
    this.sfxVol = clampVol(v, this.sfxVol);
    if (this.sfxBus) this.sfxBus.gain.value = this.sfxVol;
  }

  setMuted(b) {
    this.muted = !!b;
    this._applyMaster();
  }

  _ok(name, gap) {
    if (!this.ctx || !this.enabled) return false;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (now - (this._last[name] || 0) < gap) return false;
    this._last[name] = now;
    return true;
  }

  _tone(freq, dur, type, gain, slideTo, delay) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + Math.min(0.015, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.sfxBus || this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  _noise(dur, freq, gain, type, delay) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + (delay || 0);
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = type || 'lowpass';
    flt.frequency.value = freq || 800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt); flt.connect(g); g.connect(this.sfxBus || this.master);
    src.start(t0);
  }

  play(name, data) {
    if (!this.ctx || !this.enabled) return;
    data = data || {};
    switch (name) {
      case 'ui':
        if (!this._ok(name, 40)) return;
        this._tone(760, 0.06, 'triangle', 0.08, 900);
        break;
      case 'deny':
        if (!this._ok(name, 120)) return;
        this._tone(220, 0.12, 'square', 0.07, 160);
        break;
      case 'build':
        if (!this._ok(name, 60)) return;
        this._tone(392, 0.08, 'square', 0.07);
        this._tone(523, 0.09, 'square', 0.07, null, 0.07);
        break;
      case 'upgrade':
        if (!this._ok(name, 80)) return;
        this._tone(523, 0.1, 'triangle', 0.09);
        this._tone(659, 0.1, 'triangle', 0.09, null, 0.08);
        this._tone(784, 0.14, 'triangle', 0.1, null, 0.16);
        break;
      case 'sell':
        if (!this._ok(name, 80)) return;
        this._tone(660, 0.08, 'triangle', 0.08, 880);
        this._tone(990, 0.1, 'triangle', 0.06, null, 0.06);
        break;
      case 'arrow':
        if (!this._ok(name, 45)) return;
        this._tone(980, 0.05, 'triangle', 0.05, 520);
        break;
      case 'mage':
        if (!this._ok(name, 70)) return;
        this._tone(480, 0.14, 'sine', 0.07, 880);
        break;
      case 'frost':
        if (!this._ok(name, 90)) return;
        this._tone(1250, 0.16, 'sine', 0.055, 700);
        this._noise(0.1, 3600, 0.03, 'highpass');
        break;
      case 'tesla':
        if (!this._ok(name, 80)) return;
        this._tone(190, 0.09, 'sawtooth', 0.06, 90);
        this._noise(0.08, 2200, 0.05, 'bandpass');
        break;
      case 'cannon':
        if (!this._ok(name, 90)) return;
        this._tone(130, 0.22, 'sine', 0.16, 50);
        this._noise(0.16, 420, 0.12, 'lowpass');
        break;
      case 'kill':
        if (!this._ok(name, 55)) return;
        this._tone(320, 0.07, 'square', 0.035, 160);
        break;
      case 'leak':
        if (!this._ok(name, 150)) return;
        this._tone(240, 0.28, 'sawtooth', 0.1, 110);
        break;
      case 'wave':
        if (!this._ok(name, 300)) return;
        this._tone(330, 0.3, 'triangle', 0.1);
        this._tone(440, 0.35, 'triangle', 0.09, null, 0.18);
        break;
      case 'earlyWave':
        // T20 收口：提前召唤——wave 短变体（无低音垫，双音短促收束，保持既有 gain 档位）
        if (!this._ok(name, 200)) return;
        this._tone(330, 0.14, 'triangle', 0.08);
        this._tone(440, 0.16, 'triangle', 0.07, null, 0.08);
        break;
      case 'summon':
        if (!this._ok(name, 250)) return;
        this._tone(95, 0.4, 'sawtooth', 0.11, 60);
        this._noise(0.3, 320, 0.08, 'lowpass');
        break;
      case 'heal':
        if (!this._ok(name, 300)) return;
        this._tone(660, 0.2, 'sine', 0.05, 880);
        break;
      case 'heroMove':
        if (!this._ok(name, 120)) return;
        this._tone(520, 0.07, 'triangle', 0.06, 700);
        break;
      case 'heroDown':
        if (!this._ok(name, 300)) return;
        this._tone(260, 0.35, 'sawtooth', 0.1, 120);
        break;
      case 'heroAttack':
        // T20 收口：骑士剑气命中（T18 攻击链路收口音）——高频铿锵斜切 + 金属噪声
        if (!this._ok(name, 120)) return;
        this._tone(920, 0.09, 'triangle', 0.05, 320);
        this._noise(0.06, 3200, 0.03, 'highpass');
        break;
      case 'heroRespawn':
        // T20 收口：骑士归位——复用 reinforce 号角（授权方案），不新增音色
        this.play('reinforce');
        break;
      case 'meteor':
        if (!this._ok(name, 200)) return;
        this._tone(110, 0.45, 'sine', 0.2, 40);
        this._noise(0.4, 500, 0.14, 'lowpass');
        this._tone(660, 0.2, 'triangle', 0.06, 300, 0.05);
        break;
      case 'frostnova':
        if (!this._ok(name, 200)) return;
        this._tone(1400, 0.4, 'sine', 0.09, 320);
        this._noise(0.25, 4200, 0.05, 'highpass');
        break;
      case 'reinforce':
        if (!this._ok(name, 200)) return;
        this._tone(392, 0.1, 'square', 0.07);
        this._tone(523, 0.1, 'square', 0.07, null, 0.09);
        this._tone(659, 0.12, 'square', 0.07, null, 0.18);
        break;
      case 'victory':
        [523, 659, 784, 1046].forEach((f, i) => this._tone(f, 0.22, 'triangle', 0.1, null, i * 0.13));
        break;
      case 'defeat':
        [392, 330, 262, 196].forEach((f, i) => this._tone(f, 0.26, 'triangle', 0.1, null, i * 0.15));
        break;
      case 'heroLevelUp':
        // T21 英雄成长线：升级小号角——短促上行三连音（sfx 总线）
        if (!this._ok(name, 300)) return;
        this._tone(523.25, 0.09, 'sawtooth', 0.05);
        this._tone(659.25, 0.09, 'sawtooth', 0.055, null, 0.09);
        this._tone(783.99, 0.16, 'sawtooth', 0.06, null, 0.18);
        break;
      case 'shieldwall':
        // T22 盾墙技能：壁垒落定——低频闷击 + 金属盾面上扬锃音（防御感，音量档 ≤ 技能音）
        if (!this._ok(name, 250)) return;
        this._tone(120, 0.25, 'sine', 0.09, 70);
        this._noise(0.12, 400, 0.05, 'lowpass');
        this._tone(660, 0.22, 'triangle', 0.045, 990, 0.06);
        this._noise(0.18, 2800, 0.03, 'highpass', 0.06);
        break;
      // ===== T20b 战斗音效：整体音量档 ≤ UI 音，避免嘈杂 =====
      case 'enemyStep': {
        // 事件源已按步行/飞行分开 0.35s 节流；audio 侧按模式拆键兜底并放宽，避免与源节流双重压制
        const mode = this._flying[data.type] ? 'fly' : 'walk';
        if (!this._ok('enemyStep_' + mode, 120)) return;
        if (mode === 'fly') {
          this._noise(0.09, 1400, 0.022, 'bandpass');
          this._tone(240, 0.07, 'sine', 0.015, 160);
        } else if (this._stepIron[data.type]) {
          this._noise(0.05, 2200, 0.018, 'highpass');
          this._tone(170, 0.08, 'triangle', 0.032, 75);
        } else {
          this._noise(0.07, 500, 0.028, 'lowpass');
          this._tone(95, 0.06, 'sine', 0.022, 60);
        }
        break;
      }
      case 'enemyMelee': {
        // 敌人挥击：闷击 thud；重锤单位（breaker/golem/boss 等）低频更沉、音量更重
        if (!this._ok(name, 100)) return;
        if (this._meleeHeavy[data.type]) {
          this._tone(105, 0.16, 'sine', 0.085, 45);
          this._noise(0.12, 300, 0.055, 'lowpass');
        } else {
          this._tone(150, 0.1, 'sine', 0.055, 70);
          this._noise(0.06, 520, 0.032, 'lowpass');
        }
        break;
      }
      case 'soldierStrike':
        // 士兵挥砍：中频破空 swish + 延迟 0.05s 的接触 impact 双层
        if (!this._ok(name, 85)) return;
        this._noise(0.08, 2500, 0.028, 'bandpass');
        this._tone(430, 0.07, 'triangle', 0.042, 185, 0.05);
        break;
      case 'soldierHurt':
        // 士兵受伤：短痛呼（下坠 sawtooth）+ 闷响
        if (!this._ok(name, 110)) return;
        this._tone(300, 0.12, 'sawtooth', 0.045, 175);
        this._noise(0.06, 700, 0.028, 'lowpass');
        break;
      case 'soldierDown':
        // T20 收口：士兵倒下——soldierHurt 低八度短变体（授权方案）
        if (!this._ok(name, 180)) return;
        this._tone(150, 0.1, 'sawtooth', 0.045, 85);
        this._noise(0.05, 520, 0.03, 'lowpass');
        break;
      case 'knightHurt':
        // 骑士受伤：铠甲铿锵 + 低频闷哼，比 soldier 厚重（事件源已 0.3s 合并计时）
        if (!this._ok(name, 110)) return;
        this._tone(620, 0.08, 'triangle', 0.05, 300);
        this._noise(0.07, 2600, 0.032, 'highpass');
        this._tone(120, 0.1, 'sine', 0.05, 60, 0.03);
        break;
      case 'enemyDie': {
        // 敌人死亡：轻单位噗 / 重甲哐 / Boss 低吼长音（事件源同帧多杀合并）
        if (!this._ok(name, 80)) return;
        if (this._dieBoss[data.type]) {
          this._tone(90, 0.7, 'sawtooth', 0.13, 38);
          this._noise(0.55, 260, 0.085, 'lowpass');
          this._tone(180, 0.5, 'triangle', 0.045, 70, 0.1);
        } else if (this._dieHeavy[data.type]) {
          this._noise(0.12, 1600, 0.05, 'bandpass');
          this._tone(180, 0.16, 'square', 0.055, 60);
          this._tone(500, 0.09, 'triangle', 0.03, 240, 0.07);
        } else {
          this._tone(220, 0.12, 'sine', 0.05, 90);
          this._noise(0.1, 400, 0.03, 'lowpass');
        }
        break;
      }
      case 'towerFire': {
        // 塔发射按塔系分音：复用既有 arrow/mage/frost/tesla/cannon（同 _ok 节流键天然去重），support/barracks 新增
        const ft = data.type;
        if (ft === 'support') {
          if (!this._ok('supportFire', 200)) return;
          this._tone(1046, 0.18, 'sine', 0.045);
          this._tone(1568, 0.12, 'sine', 0.028, null, 0.06);
        } else if (ft === 'barracks') {
          if (!this._ok('barracksFire', 250)) return;
          this._tone(294, 0.16, 'triangle', 0.06);
          this._tone(440, 0.14, 'triangle', 0.05, null, 0.09);
        } else if (ft === 'artillery') {
          this.play('cannon');
        } else if (ft === 'arrow' || ft === 'mage' || ft === 'frost' || ft === 'tesla') {
          this.play(ft);
        } else if (ft === 'venom') {
          if (!this._ok('venomFire', 140)) return;
          this._noise(0.1, 1800, 0.03, 'bandpass');
          this._tone(240, 0.16, 'sine', 0.035, 120);
        } else if (ft === 'ballista') {
          if (!this._ok('ballistaFire', 160)) return;
          this._tone(150, 0.12, 'square', 0.05, 70);
          this._noise(0.08, 900, 0.035, 'lowpass');
        } else {
          if (!this._ok('towerFire', 150)) return;
          this._tone(600, 0.06, 'triangle', 0.03, 380);
        }
        break;
      }
      case 'towerHit':
        // 塔命中：中性打击音（不与既有 kill/heroAttack 命中音冲突——独立低音量 knock）
        // 事件源按塔种分开 0.1s 节流；audio 侧按塔种拆键，多塔种同帧命中互不压制
        if (!this._ok('towerHit_' + (data.type || 'x'), 80)) return;
        this._tone(340, 0.07, 'triangle', 0.038, 190);
        this._noise(0.06, 1200, 0.026, 'bandpass');
        break;
      default:
        break;
    }
  }

  // 引擎事件 → 音效（单事件异常隔离：音频回调抛错不得影响调用方/主循环；同源错误 1s 内不刷屏）
  handleEvent(type, data) {
    try { this._handleEvent(type, data); } catch (e) {
      this._stats.evErrors++;
      this._stats.lastError = 'event:' + type + ' ' + String(e && e.message || e);
      const now = this._now();
      if (now - this._errAt.ev > 1000) { this._errAt.ev = now; console.warn('[rampart] audio event error (' + type + '):', e); }
    }
  }

  _now() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  _handleEvent(type, data) {
    if (type === 'arrow') this.play('arrow');
    else if (type === 'mage') this.play('mage');
    else if (type === 'frost') this.play('frost');
    else if (type === 'tesla') this.play('tesla');
    else if (type === 'cannon') this.play('cannon');
    else if (type === 'build') this.play('build');
    else if (type === 'upgrade') this.play('upgrade');
    else if (type === 'sell') this.play('sell');
    else if (type === 'kill') this.play('kill');
    else if (type === 'leak') this.play('leak');
    else if (type === 'wave') { this.play('wave'); this._onWaveEvent(data && data.n); }
    else if (type === 'summon') this.play('summon');
    else if (type === 'heal') this.play('heal');
    else if (type === 'heroMove') this.play('heroMove');
    else if (type === 'heroDown') this.play('heroDown');
    else if (type === 'heroAttack') this.play('heroAttack');
    else if (type === 'heroRespawn') this.play('heroRespawn');
    else if (type === 'soldierDown') this.play('soldierDown');
    else if (type === 'earlyWave') this.play('earlyWave');
    else if (type === 'skill') {
      if (data.id === 'meteor') this.play('meteor');
      else if (data.id === 'frostnova') this.play('frostnova');
      else if (data.id === 'reinforce') this.play('reinforce');
      else if (data.id === 'shieldwall') this.play('shieldwall');
    } else if (type === 'shieldwall') {
      this.play('shieldwall'); // T22 盾墙独立事件（engine emit('shieldwall', {})）
    } else if (type === 'victory') {
      // T21 胜利收束：BGM 就位时播音乐总线的收束乐句；musicBus 静音时回落原 sfx 短句
      this._stinger('victory');
      if (!(this.musicBus && this.musicBus.gain.value > 0.01)) this.play('victory');
    } else if (type === 'defeat') {
      this._stinger('defeat');
      if (!(this.musicBus && this.musicBus.gain.value > 0.01)) this.play('defeat');
    } else if (type === 'begin') {
      // T21 新开局：战斗层回落氛围层，调式复位
      this._waveN = 0; this._progKey = 'warm'; this._varL = 0;
      this._lastStinger = 0; // 新开局解除胜负收束乐句的 6s 去重窗口（连败速重开也能正常播报）
      this._armedInfo = null; // 新开局以引擎后续 phase/wave 事件为准，丢弃恢复对局遗留的对齐信息
      this._combat(false, 0.5);
      if (this._padFilter && this.ctx) this._padFilter.frequency.setTargetAtTime(700, this.ctx.currentTime, 1.5);
    } else if (type === 'phase') {
      // T21 状态驱动 BGM：'menu'/'prepare'/'wave'/'over'；未知 phase 防御性回落常规氛围层
      this.setPhase((data && data.phase) || '');
    } else if (type === 'heroLevelUp') this.play('heroLevelUp');
    // T20b 战斗事件接线：工程 emit 钩子落地前事件不会到达，此处静默等待（emit 驱动天然防御）
    else if (type === 'enemyStep') this.play('enemyStep', data);
    else if (type === 'enemyMelee') this.play('enemyMelee', data);
    else if (type === 'soldierStrike') this.play('soldierStrike');
    else if (type === 'soldierHurt') this.play('soldierHurt');
    else if (type === 'knightHurt') this.play('knightHurt');
    else if (type === 'enemyDie') this.play('enemyDie', data);
    else if (type === 'towerFire') this.play('towerFire', data);
    else if (type === 'towerHit') this.play('towerHit', data); // P0：必须透传 type，否则所有塔种塌缩到同一节流键 towerHit_x 互相压制
  }

  // ===== T21 分层 BGM（WebAudio 程序化合成，全部走 musicBus）=====
  // 架构：氛围层（pad 长音 + 琶音，常驻）+ 战斗层（低频脉冲 + 打击点，wave 时叠加渐强）；
  // 变奏按 wave 事件载荷 n 分段：n≥5 变奏一（调式移位）/ n≥10 变奏二（加打击密度）/ n≥13 边荒冷调式；
  // 胜负收束乐句各约 3s（复用 victory/defeat 事件，phase 事件未落地前也可触发，双源去重）；
  // 调度：lookahead 定时器（250ms tick / 0.6s 提前量），零每帧分配；页面隐藏自动暂停。
  _bgmActive() {
    return !!(this.ctx && this.musicBus);
  }

  setPhase(p) {
    this._phase = p || 'menu';
    if (p === 'wave') this._combat(true, this._intensity);
    else this._combat(false, this._intensity); // menu/prepare/over/未知 phase 一律回落常规氛围层
  }

  // 波次推进 → 调式/变奏/强度（_onWaveEvent 与恢复对局首次解锁共用；不依赖 ctx 是否存在）
  _applyWaveProgress(n) {
    n = Math.max(1, Math.floor(n || 1));
    this._waveN = n;
    const cold = n >= 13;                      // 边荒段冷调式（地形色彩降级方案：按难度分档微调）
    const varL = n >= 10 ? 2 : n >= 5 ? 1 : 0; // 每跨过第 5/10 波切换战斗层变奏
    this._varL = varL;
    this._progKey = cold ? 'cold' : (varL >= 1 ? 'dark' : 'warm');
    this._intensity = Math.min(1, 0.45 + n * 0.04); // 波次推进渐强
    if (this._padFilter && this.ctx) this._padFilter.frequency.setTargetAtTime(cold ? 460 : (varL >= 1 ? 600 : 700), this.ctx.currentTime, 1.5);
  }

  _onWaveEvent(n) {
    if (!this.ctx) return;
    this._applyWaveProgress(n);
    this._combat(true, this._intensity);
  }

  _combat(on, intensity) {
    this._combatOn = !!on;
    if (intensity != null) this._intensity = intensity;
    if (!this.ctx || !this.pulseGain) return;
    const t = this.ctx.currentTime;
    const I = this._combatOn ? this._intensity : 0;
    // 层增益平滑交叉淡化（战斗渐入 / 回落氛围层渐出），节点保留
    this.pulseGain.gain.setTargetAtTime(0.85 * I, t, on ? 1.2 : 2.0);
    this.percGain.gain.setTargetAtTime(0.9 * I, t, on ? 1.2 : 2.0);
  }

  _stinger(kind) {
    if (!this._bgmActive()) return;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (now - this._lastStinger < 6000) return; // phase 与 victory/defeat 事件双源去重
    this._lastStinger = now;
    this._combat(false, this._intensity);
    const t = this.ctx.currentTime + 0.05;
    if (kind === 'victory') {
      const seq = [[392, 0, 0.28], [523.25, 0.22, 0.28], [659.25, 0.44, 0.28], [783.99, 0.66, 0.42], [1046.5, 1.0, 1.7]];
      for (const [f, d, dur] of seq) this._noteAt(this.musicBus, f, t + d, dur, 'triangle', 0.09);
      for (const f of [261.63, 329.63, 392]) this._noteAt(this.musicBus, f, t, 2.6, 'sine', 0.04);
    } else {
      const seq = [[220, 0, 0.4], [196, 0.5, 0.4], [174.61, 1.0, 0.45], [164.81, 1.5, 0.5], [110, 2.0, 1.4]];
      for (const [f, d, dur] of seq) this._noteAt(this.musicBus, f, t + d, dur, 'triangle', 0.08);
      for (const f of [110, 220, 261.63]) this._noteAt(this.musicBus, f, t, 2.8, 'sine', 0.035);
    }
  }

  // 绝对时间音符（BGM 调度用；与 _tone 不同：dest 显式、t0 为 AudioContext 绝对时间）
  _noteAt(dest, freq, t0, dur, type, gain, slideTo) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + Math.min(0.02, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  // pad 长音：慢起音 → 整小节保持 → 越过小节线缓慢释放（与下一和弦自然叠合，循环无缝无硬切）
  _padNote(freq, t, gain) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = freq;
    o.detune.value = Math.random() * 8 - 4;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 1.1);
    g.gain.setValueAtTime(gain, t + this.BGM_BAR - 0.4);
    g.gain.linearRampToValueAtTime(0.0001, t + this.BGM_BAR + 0.9);
    o.connect(g);
    g.connect(this._padFilter);
    o.start(t);
    o.stop(t + this.BGM_BAR + 1.0);
  }

  _perc(t, gain) {
    const src = this.ctx.createBufferSource();
    const g = this.ctx.createGain();
    src.buffer = this._percBuf;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    src.connect(g);
    g.connect(this._percFilter);
    src.start(t);
  }

  _startBgm() {
    if (this._bgmTimer || !this.ctx || !this.musicBus) return;
    this.BGM_BEAT = 0.5;  // 120 BPM 感觉；一小节 8 拍 = 4s，四和弦循环 16s
    this.BGM_BAR = 4.0;
    // 和弦进行（每小节一换）：{bass 低音, notes 和弦音}；warm 常规 / dark 变奏移位 / cold 边荒冷调式
    this._progs = {
      warm: [
        { bass: 110.0,  notes: [220.0, 261.63, 329.63] },   // Am
        { bass: 87.31,  notes: [174.61, 220.0, 261.63] },   // F
        { bass: 130.81, notes: [196.0, 261.63, 329.63] },   // C
        { bass: 98.0,   notes: [196.0, 246.94, 293.66] },   // G
      ],
      dark: [
        { bass: 110.0,  notes: [220.0, 261.63, 329.63] },   // Am
        { bass: 110.0,  notes: [220.0, 293.66, 329.63] },   // Am 加九色彩
        { bass: 87.31,  notes: [174.61, 220.0, 261.63] },   // F
        { bass: 82.41,  notes: [164.81, 207.65, 246.94] },  // E（导和弦张力回 Am）
      ],
      cold: [
        { bass: 73.42,  notes: [146.83, 220.0, 261.63] },   // Dm
        { bass: 58.27,  notes: [116.54, 174.61, 233.08] },  // Bb
        { bass: 87.31,  notes: [174.61, 220.0, 261.63] },   // F
        { bass: 82.41,  notes: [220.0, 277.18, 329.63] },   // A（冷段张力）
      ],
    };
    this._arpPat = [0, 1, 2, 1, 2, 0, 1, 2];
    this._beat = 0;
    this._bar = 0;
    this._curChord = this._progs.warm[0];
    this._resyncBgm();
    // 调度 tick：整段异常隔离（单次异常不丢节拍、不影响 setInterval 继续触发）；ctx 被挂起时顺手尝试 resume
    this._bgmTick = () => {
      try {
        if (!this.ctx || !this.enabled || this.muted || document.hidden) return; // 后台/静音暂停调度
        if (this.ctx.state !== 'running') {
          // ctx 被浏览器挂起：限频（≈1 次/0.8s）尝试 resume；未被 autoplay 拦截时可自愈，仍被拦截则等下一次用户手势
          const t = this._now();
          if (t - this._errAt.resume > 800) { this._errAt.resume = t; this._ensureRunning(); }
          return;
        }
        this._stats.ticks++;
        const now = this.ctx.currentTime;
        if (this._nextBeat < now - 0.5) this._resyncBgm(); // 长时间节流后兜底重对齐
        const ahead = now + 0.6;
        while (this._nextBar <= ahead) { this._scheduleBar(this._nextBar); this._nextBar += this.BGM_BAR; }
        while (this._nextBeat <= ahead) { this._scheduleBeat(this._nextBeat); this._nextBeat += this.BGM_BEAT; }
      } catch (e) {
        this._stats.tickErrors++;
        this._stats.lastError = 'tick ' + String(e && e.message || e);
        const t = this._now();
        if (t - this._errAt.tick > 1000) {
          this._errAt.tick = t;
          console.warn('[rampart] audio bgm tick error:', e);
          try { this._resyncBgm(); } catch (e2) { /* 忽略 */ } // 出错后重对齐时间轴，避免 nextBeat 卡死导致长静音
        }
      }
    };
    this._bgmTimer = setInterval(this._bgmTick, 250);
  }

  _resyncBgm() {
    if (!this.ctx) return;
    this._nextBeat = this.ctx.currentTime + 0.15;
    this._nextBar = this._nextBeat;
  }

  _scheduleBar(t) {
    const prog = this._progs[this._progKey] || this._progs.warm;
    const chord = prog[this._bar % prog.length];
    this._curChord = chord;
    this._bar += 1;
    for (const f of chord.notes) this._padNote(f, t, 0.03);
    this._padNote(chord.bass, t, 0.05);
  }

  _scheduleBeat(t) {
    const b = this._beat % 8;
    this._beat += 1;
    const chord = this._curChord || this._progs.warm[0];
    // 氛围层琶音（常驻，音量极低不扰战斗）
    this._noteAt(this.arpGain, chord.notes[this._arpPat[b]] * 2, t, 0.45, 'sine', b % 2 === 0 ? 0.02 : 0.012);
    // 战斗层：低频脉冲 + 打击点（密度随变奏档递增）
    if (!this._combatOn) return;
    const v = this._varL;
    if (b % 2 === 0 || v >= 2) {
      const f = Math.max(40, chord.bass / 2);
      this._noteAt(this.pulseGain, f, t, 0.3, 'sine', 0.12, f * 0.6); // 下滑衰减的 kick 型脉冲
    }
    const percBeats = v === 0 ? [4] : v === 1 ? [2, 6] : [1, 3, 5, 7];
    if (percBeats.indexOf(b) >= 0) this._perc(t, v >= 1 ? 0.05 : 0.035);
  }
}
