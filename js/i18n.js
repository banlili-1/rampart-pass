// 多语言：界面文案词典 + 内容数据（防御塔 / 敌人 / 关卡 / 技能 / 成就）本地化取值
import { ENEMY_TRAITS } from './config.js';

export const LANGS = ['zh', 'en'];

export const UI_TEXT = {
  zh: {
    kicker: '固定塔位 · 波次防守 · 策略塔防', title: '隘口守卫', subtitle: 'RAMPART PASS',
    lead: '选择关卡与难度，布置箭塔、兵营、法师塔、炮塔、冰霜塔、电塔与军旗塔，指挥守关骑士与主动技能，挡住一波又一波来犯之敌。',
    stageLabel: '选择关卡', modeLabel: '难度与模式', start: '开始游戏', dailyMapNote: '今日地图',
    worldmapHint: '拖拽或滚轮左右滑动地图 · 点击关卡节点选择',
    codex: '图鉴', achievements: '成就', settings: '设置',
    hints: '点击空地建造 · 点击塔升级 / 出售 · Q/W/E 技能 · H 选择骑士 · 空格暂停 · F 加速',
    locked: '未解锁', unlockAfter: '通关上一关后解锁', best: '最佳', cleared: '已通关', notCleared: '未通关', diff: '难度',
    resume: '继续', restart: '重新开始', menu: '返回主菜单', again: '再来一局', resultMenu: '返回主菜单',
    nextStage: '进入下一关', stageMapWaves: (m, n) => `地图：${m} · ${n} 波`, stageNo: (n) => `第 ${n} 关`,
    finalStageDone: '战役全通 · 全部关卡已通关',
    victoryKicker: '守关成功', victoryTitle: '隘口守住了', defeatKicker: '防线失守', defeatTitle: '敌人突破了隘口',
    endlessKicker: '挑战结束', endlessTitle: (n) => `无尽征程止步第 ${n} 波`,
    statLives: '剩余生命', statKills: '击杀', statLeaks: '漏怪', statGold: '剩余金币', statTime: '用时', statWave: '波次', statMaxGold: '峰值金币',
    newAchv: '达成成就', unlockStage: '解锁新关卡', newRecord: '新纪录',
    build: '建造', emptySlot: '空塔位', close: '关闭', upgradeTo: '升级 → Lv.', maxed: '已满级', chooseBranch: '选择进阶分支（二选一，不可逆）',
    nextLevel: '下一级', sellRefund: '出售 · 返还',
    waveLabel: '波次', nextWave: '下一波', waveNow: (n) => `第 ${n} 波`, remaining: (n) => `剩余 ${n}`,
    startNext: (s, b) => `开始下一波 (${s}s)${b}`, earlyBonus: ' · +10金',
    summonNext: (p) => `立即下一波 · 击杀赏金+${p}%`,
    earlyWaveToast: (n, p) => `提前召唤第 ${n} 波 · 击杀赏金+${p}%`,
    earlyClearToast: (n, r) => `第 ${n} 波完成 · 奖励 +${r} 金`,
    pause: '暂停', hero: '骑士', heroDown: (s) => `骑士 ${s}s 后归来`, heroSelectedHint: '点击地面移动骑士',
    codexTowers: '防御塔', codexEnemies: '敌人', codexSkills: '主动技能与英雄', costs: '造价', branches: '进阶分支',
    achvTitle: '成就', achvGot: '已达成', settingsTitle: '设置', language: '语言', sound: '音效与音乐', volume: '音量',
    on: '开', off: '关', skillAim: (n) => `选择「${n}」的落点（Esc 取消）`, cd: '冷却中',
    trait: '特性', hp: '生命', speedLabel: '速度', armor: '物抗', bounty: '赏金', leak: '漏怪扣血', wavesCount: (n) => `${n} 波`,
    mapLockedToast: '通关上一关后解锁', skillReady: '就绪', levelWord: 'Lv.',
    statsLine: '属性', maxedShort: '满级',
    lblLives: '生命', lblGold: '金币', lblWave: '波次', pauseTitle: '已暂停', status: '技能',
    usesEmpty: '本次机会已用完', goldShort: (n) => `金币不足，需要 ${n}`,
    skillBadge: (cost, uses) => `${cost}金 ×${uses}`,
    resetSave: '清除本地存档', resetConfirm: '确定要清除全部关卡进度、星级与成就吗？', saveResetDone: '存档已清除',
    // T22：音量分轨 + 静音 + 英雄成长
    musicVolume: '音乐', sfxVolume: '音效', mute: '静音',
    heroLevelUp: (n) => `骑士升级 Lv.${n}`, heroSkillLocked: (n) => `骑士 Lv.${n} 解锁盾墙`,
    // T24：刷新恢复
    runRestored: '已恢复上次对局',
  },
  en: {
    kicker: 'FIXED SLOTS · WAVE DEFENSE · STRATEGY TD', title: 'RAMPART PASS', subtitle: 'RAMPART PASS',
    lead: 'Pick a stage and mode, then mix Arrow, Barracks, Mage, Cannon, Frost, Tesla and Banner towers with your Knight and active skills to hold back every wave.',
    stageLabel: 'SELECT STAGE', modeLabel: 'DIFFICULTY / MODE', start: 'START GAME', dailyMapNote: "Today's map",
    worldmapHint: 'Drag or scroll to slide the map · click a stage node to select',
    codex: 'Codex', achievements: 'Achievements', settings: 'Settings',
    hints: 'Click a plot to build · Click a tower to upgrade / sell · Q/W/E skills · H select knight · Space pause · F speed',
    locked: 'Locked', unlockAfter: 'Clear the previous stage to unlock', best: 'Best', cleared: 'Cleared', notCleared: 'Not cleared', diff: 'Difficulty',
    resume: 'Resume', restart: 'Restart', menu: 'Main Menu', again: 'Play Again', resultMenu: 'Main Menu',
    nextStage: 'Next Stage', stageMapWaves: (m, n) => `${m} · ${n} waves`, stageNo: (n) => `Stage ${n}`,
    finalStageDone: 'Campaign complete — every stage cleared',
    victoryKicker: 'STAGE CLEAR', victoryTitle: 'The pass holds!', defeatKicker: 'DEFEAT', defeatTitle: 'The line is broken',
    endlessKicker: 'RUN OVER', endlessTitle: (n) => `Endless run ended at wave ${n}`,
    statLives: 'Lives left', statKills: 'Kills', statLeaks: 'Leaks', statGold: 'Gold left', statTime: 'Time', statWave: 'Wave', statMaxGold: 'Peak gold',
    newAchv: 'Achievement unlocked', unlockStage: 'New stage unlocked', newRecord: 'New record',
    build: 'Build', emptySlot: 'Open plot', close: 'Close', upgradeTo: 'Upgrade → Lv.', maxed: 'Max level', chooseBranch: 'Choose an advanced branch (irreversible)',
    nextLevel: 'Next level', sellRefund: 'Sell · refund',
    waveLabel: 'Wave', nextWave: 'Next', waveNow: (n) => `Wave ${n}`, remaining: (n) => `${n} left`,
    startNext: (s, b) => `Start next wave (${s}s)${b}`, earlyBonus: ' · +10 gold',
    summonNext: (p) => `Summon next wave now · bounty +${p}%`,
    earlyWaveToast: (n, p) => `Wave ${n} summoned early · bounty +${p}%`,
    earlyClearToast: (n, r) => `Wave ${n} cleared · +${r} gold`,
    pause: 'Pause', hero: 'Knight', heroDown: (s) => `Knight returns in ${s}s`, heroSelectedHint: 'Click the ground to move the knight',
    codexTowers: 'Towers', codexEnemies: 'Enemies', codexSkills: 'Active Skills & Hero', costs: 'Costs', branches: 'Advanced branches',
    achvTitle: 'Achievements', achvGot: 'Unlocked', settingsTitle: 'Settings', language: 'Language', sound: 'Sound & Music', volume: 'Volume',
    on: 'On', off: 'Off', skillAim: (n) => `Pick a target for "${n}" (Esc to cancel)`, cd: 'Cooling down',
    trait: 'Traits', hp: 'HP', speedLabel: 'Speed', armor: 'Armor', bounty: 'Bounty', leak: 'Leak', wavesCount: (n) => `${n} waves`,
    mapLockedToast: 'Clear the previous stage first', skillReady: 'Ready', levelWord: 'Lv.',
    statsLine: 'Stats', maxedShort: 'Max',
    lblLives: 'Lives', lblGold: 'Gold', lblWave: 'Wave', pauseTitle: 'Paused', status: 'skill',
    usesEmpty: 'No uses left this stage', goldShort: (n) => `Not enough gold (need ${n})`,
    skillBadge: (cost, uses) => `${cost}g ×${uses}`,
    resetSave: 'Reset local save', resetConfirm: 'Clear all stage progress, stars and achievements?', saveResetDone: 'Save cleared',
    // T22：per-track volume + mute + hero growth
    musicVolume: 'Music', sfxVolume: 'SFX', mute: 'Mute',
    heroLevelUp: (n) => `Knight leveled up to Lv.${n}`, heroSkillLocked: (n) => `Shield Wall unlocks at Knight Lv.${n}`,
    // T24: resume after refresh
    runRestored: 'Previous run restored',
  },
};

export function t(lang, key, ...args) {
  const d = UI_TEXT[lang] || UI_TEXT.zh;
  const v = d[key] != null ? d[key] : UI_TEXT.zh[key];
  return typeof v === 'function' ? v(...args) : (v != null ? v : key);
}

export function nm(obj, lang) {
  if (!obj) return '';
  return lang === 'en' && obj.en ? obj.en : (obj.name || obj.en || '');
}

export function roleOf(def, lang) {
  return lang === 'en' && def.roleEn ? def.roleEn : (def.role || '');
}

export function descOf(def, lang) {
  if (lang === 'en' && def.descEn) return def.descEn;
  return def.desc || '';
}

export function traitOf(id, lang) {
  const tr = ENEMY_TRAITS[id];
  if (!tr) return '';
  return lang === 'en' ? tr.en : tr.zh;
}
