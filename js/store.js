// 本地存档与成就：localStorage 持久化（无 localStorage 环境自动降级为内存）
import { ACHIEVEMENTS, MAPS, MAP_ORDER } from './config.js';

const KEY = 'rampart-pass-save-v1';
// T24：进行中对局快照（独立键，不随设置/成就存档结构变化；仅刷新恢复用，结算/回菜单即清除）
const RUN_KEY = 'rampart-pass-run-v1';

function defaults() {
  return {
    stars: {},        // "mapId|modeId" -> 最高星级
    cleared: {},      // mapId -> true（任意模式通关）
    unlocked: { pass: true },
    achievements: {}, // id -> true
    bestEndless: {},  // mapId -> { wave, kills }
    settings: { lang: 'zh', sound: true, volume: 0.7, musicVol: 0.5, sfxVol: 1, muted: false },
    stats: { runs: 0, wins: 0 },
    lastStage: 'pass', // 上次选择的关卡（连续战役：回到菜单时停在此处）
  };
}

function load() {
  const base = defaults();
  try {
    if (typeof localStorage === 'undefined') return base;
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const d = JSON.parse(raw);
    return {
      stars: { ...base.stars, ...(d.stars || {}) },
      cleared: { ...base.cleared, ...(d.cleared || {}) },
      unlocked: { ...base.unlocked, ...(d.unlocked || {}) },
      achievements: { ...base.achievements, ...(d.achievements || {}) },
      bestEndless: { ...base.bestEndless, ...(d.bestEndless || {}) },
      settings: { ...base.settings, ...(d.settings || {}) },
      stats: { ...base.stats, ...(d.stats || {}) },
      lastStage: d.lastStage && MAPS[d.lastStage] ? d.lastStage : base.lastStage,
    };
  } catch (e) {
    return base;
  }
}

// 旧存档兼容：按通关记录补齐关卡解锁（战役新增关卡后，已通关玩家的后续关卡应自动可进）。
// 只以 cleared（真实通关）为依据递推，避免把"已解锁"当成"已通关"导致一次通关级联解锁全部后续关卡。
function reconcile(data) {
  for (const id of MAP_ORDER) {
    const m = MAPS[id];
    if (m && m.unlock && data.cleared[m.unlock]) data.unlocked[id] = true;
  }
  if (!data.lastStage || !MAPS[data.lastStage]) data.lastStage = 'pass';
  return data;
}

export const store = {
  data: reconcile(load()),

  save() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch (e) { /* 隐私模式 / 配额不足时静默降级 */ }
  },

  starKey(mapId, modeId) { return `${mapId}|${modeId}`; },

  bestStars(mapId, modeId) { return this.data.stars[this.starKey(mapId, modeId)] || 0; },

  isUnlocked(mapId) {
    const m = MAPS[mapId];
    if (!m) return false;
    if (!m.unlock) return true;
    return !!this.data.unlocked[mapId];
  },

  // 记录一局结果：星级、解锁、无尽最佳、成就；返回 { newAchievements, unlockedStage, newRecord, starsBefore }
  recordResult(res) {
    const d = this.data;
    d.stats.runs += 1;
    const out = { newAchievements: [], unlockedStage: null, newRecord: false, starsBefore: 0 };
    const mapId = res.mapId, modeId = res.modeId;
    if (res.victory) d.stats.wins += 1;
    const key = this.starKey(mapId, modeId);
    if (res.stars > 0) {
      out.starsBefore = d.stars[key] || 0;
      if (res.stars > out.starsBefore) d.stars[key] = res.stars;
    }
    if (res.victory) {
      d.cleared[mapId] = true;
      const cur = MAPS[mapId];
      for (const nid of MAP_ORDER) {
        const nm = MAPS[nid];
        if (nm.unlock === mapId || (cur && nm.unlock && d.cleared[nm.unlock] && !d.unlocked[nid])) {
          d.unlocked[nid] = true;
          if (nm.unlock === mapId && !out.unlockedStage) out.unlockedStage = nid;
        }
      }
    }
    if (res.endless) {
      const prev = d.bestEndless[mapId] || { wave: 0, kills: 0 };
      if (res.wavesCleared > prev.wave) {
        d.bestEndless[mapId] = { wave: res.wavesCleared, kills: res.kills };
        out.newRecord = true;
      }
    }
    // 成就判定
    const got = [];
    const add = (id, cond) => { if (cond && !d.achievements[id]) { d.achievements[id] = true; got.push(id); } };
    add('first_win', res.victory);
    add('pass_clear', res.victory && mapId === 'pass');
    add('meadow_clear', res.victory && mapId === 'meadow');
    add('canyon_clear', res.victory && mapId === 'canyon');
    add('frost_clear', res.victory && mapId === 'frost');
    add('marsh_clear', res.victory && mapId === 'marsh');
    add('dunes_clear', res.victory && mapId === 'dunes');
    add('iron_will', res.victory && modeId === 'iron');
    add('endless_20', !!res.endless && (res.wavesCleared >= 20 || res.wave >= 20));
    add('perfect', res.stars >= 3);
    add('all_towers', (res.towerTypes || 0) >= 7);
    add('boss_slayer', !!(res.bossKilled && res.bossKilled.boss));
    add('warlord_slayer', !!(res.bossKilled && res.bossKilled.warlord));
    add('titan_slayer', !!(res.bossKilled && res.bossKilled.titan));
    add('idol_slayer', !!(res.bossKilled && res.bossKilled.idol));
    add('campaign_clear', MAP_ORDER.every((id) => !!d.cleared[id]));
    add('skill_master', (res.skillsUsed || 0) >= 8);
    add('rich', (res.maxGold || 0) >= 1500);
    // T22 行为类成就
    add('minimalist', res.victory && (res.towerTypes || 0) > 0 && (res.towerTypes || 0) <= 3);
    add('aggressive_caller', res.victory && (res.earlyCalls || 0) >= 5);
    add('knight_ace', (res.heroKills || 0) >= 10);
    add('hard_will', res.victory && modeId === 'hard');
    // 完美战役：战役 16 关任意正式模式均取得过 3★
    add('flawless_campaign', MAP_ORDER.every((id) =>
      ['normal', 'hard', 'iron'].some((m) => (d.stars[`${id}|${m}`] || 0) >= 3)));
    out.newAchievements = got.filter((id) => ACHIEVEMENTS.some((a) => a.id === id));
    this.save();
    return out;
  },

  // ---------- T24：进行中对局快照存取（localStorage；不可用/异常时静默降级为不存档） ----------

  saveRun(payload) {
    try {
      if (typeof localStorage === 'undefined') return false;
      localStorage.setItem(RUN_KEY, JSON.stringify(payload));
      return true;
    } catch (e) { return false; /* 隐私模式 / 配额不足 */ }
  },

  loadRun() {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(RUN_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) { return null; /* 损坏 JSON 视作无快照 */ }
  },

  clearRun() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(RUN_KEY);
    } catch (e) { /* 忽略 */ }
  },

  resetAll() {
    const keep = { ...this.data.settings };
    this.data = { ...defaults(), settings: keep };
    this.clearRun();
    this.save();
  },

  setSetting(k, v) {
    this.data.settings[k] = v;
    this.save();
  },
};
