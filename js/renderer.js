// Canvas 渲染层：纯视觉，不修改游戏状态（美术与动效规格 v0.3 · T29 卡通奇幻统一）
// =====================================================================================
// 《隘口守卫》美术规范 Style Bible（T29 · 参考 Kingdom Rush 类经典塔防的卡通奇幻表现）
// 全项目一个标准：人物 / 建筑 / 背景 / 特效 均按下列量化规范执行。
//  1) 线条：所有角色、建筑、主要物件统一「深色暖棕外轮廓」SB.INK #1e1a14（禁纯黑），
//     外轮廓粗 LW_OUT 2.0–2.6（Boss/主建筑 2.6–2.7，小兵 1.7–2.3），内结构线细 LW_IN 1.0–1.4；
//     暗部/下沿描边加粗；线帽/拐角一律圆角（ink()），轮廓闭合不断线。
//  2) 色彩：高饱和 + 明确色相分区。每单位 = 1 主色 + 2–3 邻色 + 1 点缀强调色（金/橙/红）；
//     亮面向暖白 SB.LIGHT 推、暗面向冷紫灰 SB.SHADOW 推（lit() 统一推导，禁止灰脏中间色当主色）；
//     阴影四层：亮面 → 固有色 → 冷色暗面 → 接触影(AO, 冷紫黑 aoBlob)。
//  3) 光影：全局唯一光源「左上 45°」，亮面在左上、投影落右下；地面光斑/前景剪影/渐晕同向。
//  4) 比例：人物 Q 版（头身比≈1:1.8–2.2，头大眼大有表情）；每单位剪影有 1 个醒目识别特征；
//     同阵营共享识别元素（色彩 + 饰件 + 阵营徽记 + 足下阵营环，见 FACTIONS / ENEMY_FACTION）。
//  5) 可读性铁律：地面/背景低对比受控（更暗、更饱和受控），前景单位高亮；血条/选中圈/射程/特效
//     亮度高于背景；关键轮廓线在任何地表上可辨；暗部靠冷色影 + 边缘光而非加黑。
//  6) 多分辨率：线宽/纹样按逻辑像素设计（线宽 ≥1.1、细纹 ≥2px tile）；1280×720 / 1600×900 /
//     DPR 1–1.5 下不糊不碎；动态层不新增每帧分配与渐变（走 LG/RG/F 缓存与 _glow 精灵）。
// =====================================================================================
import { COLS, ROWS, CELL, SLOTS, TOWERS } from './config.js';
import { PATH, getTowerStats } from './engine.js';
import { posAtDist, nearestOnPath } from './path.js';

const W = COLS * CELL; // 2048
const H = ROWS * CELL; // 768
const TAU = Math.PI * 2;
const SLOT_BY_ID = Object.fromEntries(SLOTS.map((s) => [s.id, s]));
const INK = '#241c15';   // T29：通用暖棕黑墨线（Style Bible 外轮廓基色）

// ---- T29 Style Bible 量化常量（全项目共用）----
const SB = {
  INK: '#1e1a14',        // 外轮廓墨（暖棕近黑，禁纯黑）
  INK_SOFT: '#2a2118',   // 次级结构线墨
  LIGHT: '#fff4d2',      // 亮面混色（暖白）
  SHADOW: '#2b2140',     // 暗面混色（冷紫灰）
  AO: 'rgba(18,14,34,',  // 接触影冷紫黑
  LW_OUT: 2.3,           // 外轮廓基准（小兵/中型物件）
  LW_BOSS: 2.7,          // Boss / 主建筑外轮廓
  LW_TWR: 2.5,           // 塔体基座外轮廓
  LW_IN: 1.25,           // 内结构线
  GOLD: '#ffd54f',       // 点缀金
  GOLD_HI: '#fff3b0',    // 金高光
  GOLD_LO: '#a8741c',    // 金暗
  HOT: '#ff8c42',        // 点缀橙
};

// ---- T29 阵营表：敌人按 4 大阵营 + 守军统一识别（色相 / 饰件 / 徽记 glyph / 足下环色）----
// 识别方式（无需改任何玩法数据）：足下阵营环（dash 缓转 + 环色）+ 环尾小徽章（glyph）+ 既有配色/饰件
const FACTIONS = {
  guard: { name: '守军', color: '#3f78c4', hi: '#ffe08a', ring: '#ffd54f', rim: 'rgba(255,224,138,.55)', glyph: 'shield' },
  tribe: { name: '蛮族部落', color: '#b8402a', hi: '#f2d3a0', ring: '#e2603c', rim: 'rgba(255,150,96,.42)', glyph: 'horn' },
  beast: { name: '荒野兽群', color: '#4b7a3a', hi: '#d8c08a', ring: '#86c65a', rim: 'rgba(170,230,120,.38)', glyph: 'paw' },
  cult:  { name: '亡灵邪教', color: '#6a3d9a', hi: '#c9f27a', ring: '#b07cf0', rim: 'rgba(170,120,255,.45)', glyph: 'skull' },
  forge: { name: '熔岩构造', color: '#8a4a2a', hi: '#ff9a3d', ring: '#ff8c42', rim: 'rgba(255,140,66,.48)', glyph: 'flame' },
};
const ENEMY_FACTION = {
  militia: 'tribe', scout: 'tribe', shield: 'tribe', cavalry: 'tribe', shaman: 'tribe', breaker: 'tribe',
  swarm: 'beast', splitter: 'beast', splitterSmall: 'beast', wolf: 'beast', bat: 'beast', flyer: 'beast',
  toad: 'beast', sporepod: 'beast', sporeling: 'beast', rockcrab: 'forge', emberwing: 'beast', toadKing: 'beast',
  priest: 'cult', pilgrim: 'cult', idol: 'cult', idolEcho: 'cult', necromancer: 'cult', bonelord: 'cult',
  golem: 'forge', titan: 'forge', boss: 'forge', warlord: 'forge', clockwork: 'forge',
};

// ---- T29 背景生活化小景（Story set）主题色板：木/布/陶/光 四类颜色按主题切换 ----
const STORY_PAL = {
  green:  { wood: '#b07a3e', woodD: '#6e4620', woodL: '#e2b070', cloth: '#f0e2b8', stripe: '#3f78c4', pot: '#e87a2e', potHi: '#ffc06a', glow: '#ffd54f', stone: '#b9b2a0' },
  meadow: { wood: '#b07a3e', woodD: '#6e4620', woodL: '#e2b070', cloth: '#f4e8c2', stripe: '#c8563a', pot: '#f08a2c', potHi: '#ffc978', glow: '#ffd54f', stone: '#bdb6a2' },
  canyon: { wood: '#a6713a', woodD: '#65401e', woodL: '#dba866', cloth: '#ecd9ac', stripe: '#b8502e', pot: '#d9722c', potHi: '#f8b262', glow: '#ffcf6b', stone: '#c2b48e' },
  frost:  { wood: '#8f7c6e', woodD: '#4f4238', woodL: '#c8b8a8', cloth: '#d6e6f4', stripe: '#4f7fb8', pot: '#7fa8c8', potHi: '#cfeaff', glow: '#bfe6ff', stone: '#aebfd2' },
  marsh:  { wood: '#7a5a44', woodD: '#42291f', woodL: '#a88668', cloth: '#9a7a66', stripe: '#7a3a30', pot: '#6a8a5a', potHi: '#a8d48a', glow: '#9fe08a', stone: '#7a6a5a' },
  dunes:  { wood: '#b0834a', woodD: '#6b4a24', woodL: '#e2ba7a', cloth: '#f2dea8', stripe: '#c8642e', pot: '#d07a3a', potHi: '#f8bc76', glow: '#ffd54f', stone: '#d2b47c' },
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function hash2(x, y, z) {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}
function hexRgb(hex) {
  let h = String(hex || '#ffffff').replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16) >>> 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------- 地图场景数据（随当前地图切换，与画法共享） ----------
const FIELD_WHEAT = { x0: 4.8, x1: 8.6, y0: 3.4, y1: 4.9 };
const FIELD_VEG = { x0: 13.8, x1: 16.6, y0: 3.2, y1: 4.6 };
const FIELD_PASTURE = { x0: 18.4, x1: 23.6, y0: 3.0, y1: 4.6 };
const STREAM = [
  [11.8, 3.55], [12.8, 4.4], [12.2, 5.5], [13.8, 6.6],
  [16.6, 7.35], [19.8, 6.9], [22.4, 7.3], [23.4, 7.42],
];
const POND = { x: 24.2, y: 7.6, rx: 1.3, ry: 0.65 };
const SPRING = { x: 760, y: 246, on: true }; // 溪流源头泉池（世界 px；位于顶段道路下方、麦田与菜畦之间）
const BRIDGE = { x: 12.55, y: 4.55, ang: 0.5, on: true };
const SPAWN_RECT = { x0: 0.45, x1: 2.55, y0: 0.55, y1: 3.35 };
const BASE_RECT = { x0: 25.35, x1: 27.55, y0: 8.75, y1: 11.05 };

const MAP_THEMES = {
  green: ['#a6cc80', '#8fbf70', '#7fb268'],
  meadow: ['#b2d888', '#99cc78', '#88c16c'],
  canyon: ['#c8be7c', '#b0ac6c', '#9c9a60'],
  // T17b-2b 新地形主题：雪岭关隘 / 红沼泽 / 黄沙古道（地面渐变三锚点）
  frost: ['#e6eef6', '#dfe8f0', '#c9d8e6'],
  marsh: ['#a76a58', '#9a5a4a', '#7a463c'],
  dunes: ['#e8cf92', '#e0c482', '#cda862'],
  // T36 新主题：幽影林庭（暮林深青）/ 残垣古道（苔石旧灰）
  twilight: ['#3d6157', '#33544c', '#2a4740'],
  ruins: ['#9a9c86', '#8a8d78', '#7a7e6a'],
};

// T17b-2b：新地形主题是否有专属装饰/出怪口/基地分支（无此键的主题按既有 generic/classic 分支兜底）
const THEME_CUSTOM = { frost: true, marsh: true, dunes: true };

// T17b-2b：主题级视觉细节（地形色斑/日光/渐晕/林下地被/草簇/水色/云影/红雾/前景剪影）
const THEME_META = {
  frost: {
    tintL: 'rgba(255,255,255,.10)', tintD: 'rgba(96,128,160,.10)',
    tintL2: 'rgba(255,255,255,.06)', tintD2: 'rgba(96,128,160,.07)',
    sun: 'rgba(225,240,255,.12)', vignette: 'rgba(30,42,62,.30)',
    floor: '120,150,185', tufts: ['rgba(170,190,210,.5)', 'rgba(240,248,255,.55)'],
    water: { bank: '#b8c9da', water: '#a9e4f2', deep: '#5ea6c2', glint: 'rgba(240,252,255,.75)' },
    cloud: 'rgba(64,86,116,.85)',
    mist: '#8fb4d8', mistFill: '#5e88b4',
    sil: ['#5a7086', '#4e637a'], silEdge: 'rgba(28,40,58,.8)', silHi: 'rgba(230,240,250,.14)',
  },
  marsh: {
    tintL: 'rgba(230,190,160,.07)', tintD: 'rgba(70,34,26,.10)',
    tintL2: 'rgba(230,190,160,.06)', tintD2: 'rgba(70,34,26,.08)',
    sun: 'rgba(255,224,196,.10)', vignette: 'rgba(26,12,10,.30)',
    floor: '52,28,22', tufts: ['rgba(74,106,94,.5)', 'rgba(123,191,90,.45)'],
    water: { bank: '#4a3028', water: '#8a4034', deep: '#5e2420', glint: 'rgba(220,190,170,.4)' },
    cloud: 'rgba(42,26,22,.85)',
    mist: '#7a3a30', mistFill: '#5e2420',
    sil: ['#462c24', '#523428'], silEdge: 'rgba(18,8,6,.8)', silHi: 'rgba(180,120,100,.12)',
  },
  dunes: {
    tintL: 'rgba(255,240,200,.08)', tintD: 'rgba(150,110,55,.09)',
    tintL2: 'rgba(255,240,200,.06)', tintD2: 'rgba(150,110,55,.07)',
    sun: 'rgba(255,238,190,.12)', vignette: 'rgba(64,40,14,.26)',
    floor: '150,112,58', tufts: ['rgba(176,138,74,.5)', 'rgba(216,184,124,.5)'],
    water: { bank: '#c9a86a', water: '#5aa88c', deep: '#3f8a70', glint: 'rgba(240,250,230,.7)' },
    cloud: 'rgba(84,62,32,.85)',
    mist: '#a8783c', mistFill: '#7a5226',
    sil: ['#a8865a', '#98784e'], silEdge: 'rgba(58,40,16,.8)', silHi: 'rgba(244,222,172,.14)',
  },
  twilight: {
    tintL: 'rgba(190,235,220,.07)', tintD: 'rgba(20,48,54,.13)',
    tintL2: 'rgba(190,235,220,.05)', tintD2: 'rgba(20,48,54,.10)',
    sun: 'rgba(200,240,230,.09)', vignette: 'rgba(10,24,28,.36)',
    floor: '42,74,66', tufts: ['rgba(96,156,124,.45)', 'rgba(160,224,170,.38)'],
    water: { bank: '#3a5e56', water: '#4f9aa0', deep: '#2c6870', glint: 'rgba(190,250,240,.65)' },
    cloud: 'rgba(18,40,44,.8)',
    mist: '#3e8a84', mistFill: '#255a5c',
    sil: ['#284a48', '#224040'], silEdge: 'rgba(8,22,24,.85)', silHi: 'rgba(170,230,210,.12)',
  },
  ruins: {
    tintL: 'rgba(255,246,224,.08)', tintD: 'rgba(64,66,54,.11)',
    tintL2: 'rgba(255,246,224,.05)', tintD2: 'rgba(64,66,54,.08)',
    sun: 'rgba(255,240,208,.13)', vignette: 'rgba(34,32,22,.28)',
    floor: '124,120,96', tufts: ['rgba(150,146,104,.5)', 'rgba(222,214,168,.4)'],
    water: { bank: '#8a8468', water: '#62a89a', deep: '#3f7a72', glint: 'rgba(240,250,240,.65)' },
    cloud: 'rgba(70,68,54,.8)',
    mist: '#9a9478', mistFill: '#767258',
    sil: ['#6c6a56', '#5e5c4a'], silEdge: 'rgba(28,26,18,.82)', silHi: 'rgba(248,238,210,.13)',
  },
};
const WATER_DEFAULT = { bank: '#7c6a4a', water: '#6fb6c9', deep: '#3f7f99', glint: 'rgba(234,247,247,.7)' };
function themeMeta() { return THEME_META[SCENE.theme] || null; }
function waterPal() { const m = themeMeta(); return m ? m.water : WATER_DEFAULT; }
function tuftCols() { const m = themeMeta(); return m ? m.tufts : ['rgba(55,110,50,.38)', 'rgba(200,230,150,.38)']; }

// 当前场景上下文
let SCENE = {
  id: 'pass', customDecor: false, theme: 'green', seed: 20261215,
  windmill: null, mounds: [[25.6, 121.6, 118, 96], [371.2, 435.2, 96, 51.2], [57.6, 384, 51.2, 76.8], [1715.2, 505.6, 57.6, 38.4]],
};

// T17b-2b：雪岭哨隘营火位置（主题装饰烘焙时写入，动态层火焰对位用）
const CAMPFIRE = { x: 0, y: 0, on: false };

function setField(target, r) {
  if (!r) { target.x0 = 0; target.x1 = 0; target.y0 = 0; target.y1 = 0; target.empty = true; return; }
  target.x0 = r.x0; target.x1 = r.x1; target.y0 = r.y0; target.y1 = r.y1; target.empty = false;
}
function setPond(target, p) {
  if (!p) { target.x = 0; target.y = -999; target.rx = 0; target.ry = 0; return; }
  target.x = p.x; target.y = p.y; target.rx = p.rx; target.ry = p.ry;
}

// 应用地图场景（由 Renderer.setMap 调用）
function applyScene(map) {
  const sc = (map && map.scene) || {};
  const f = sc.fields || {};
  setField(FIELD_WHEAT, f.wheat);
  setField(FIELD_VEG, f.veg);
  setField(FIELD_PASTURE, f.pasture);
  STREAM.length = 0;
  if (sc.stream) for (const pt of sc.stream) STREAM.push(pt);
  setPond(POND, sc.pond);
  if (sc.bridge) { BRIDGE.on = true; BRIDGE.x = sc.bridge.x; BRIDGE.y = sc.bridge.y; BRIDGE.ang = sc.bridge.ang; }
  else { BRIDGE.on = false; BRIDGE.x = 0; BRIDGE.y = 0; BRIDGE.ang = 0; }
  if (sc.spring) { SPRING.on = true; SPRING.x = sc.spring.x; SPRING.y = sc.spring.y; }
  else { SPRING.on = false; SPRING.x = -999; SPRING.y = -999; }
  const sr = sc.spawnRect || { x0: 0.45, x1: 2.55, y0: 0.55, y1: 3.35 };
  SPAWN_RECT.x0 = sr.x0; SPAWN_RECT.x1 = sr.x1; SPAWN_RECT.y0 = sr.y0; SPAWN_RECT.y1 = sr.y1;
  const br = sc.baseRect || { x0: 25.35, x1: 27.55, y0: 8.75, y1: 11.05 };
  BASE_RECT.x0 = br.x0; BASE_RECT.x1 = br.x1; BASE_RECT.y0 = br.y0; BASE_RECT.y1 = br.y1;
  SCENE = {
    id: map ? (map.mapId || map.id) : 'pass',
    customDecor: !!sc.customDecor,
    theme: (map && map.theme) || 'green',
    seed: (map && map.seed) || 20261215,
    windmill: sc.windmill || null,
    mounds: sc.mounds || [],
  };
}

// 敌人动画常量
const WALK_K = { militia: 1.4, scout: 2.2, swarm: 3.0, shield: 0.9, flyer: 2.2, priest: 0.5, splitter: 1.8, splitterSmall: 3.2, boss: 0.55, wolf: 2.6, bat: 3.4, cavalry: 2.0, shaman: 0.8, golem: 0.7, warlord: 0.6, titan: 0.5, pilgrim: 1.5, breaker: 1.3, idol: 0.55, idolEcho: 3.0 };
const ATTACK_L = { militia: 5, scout: 8, swarm: 6, shield: 8, priest: 0, splitter: 6, splitterSmall: 4, boss: 10, wolf: 8, bat: 0, cavalry: 9, shaman: 5, golem: 9, warlord: 10, titan: 12, pilgrim: 4, breaker: 12, idol: 10, idolEcho: 7 };
// T19 通用面部参数表（_drawFace）：坐标以面部中心为原点、面朝 +x，尺寸均为 fr（面部半径）的分数
// ex1/ex2：前/后眼 x 偏移（ex2 可为负=对面眼）；ey 眼高；er 眼半径；white 画眼白+瞳孔+高光
// brow 眉基准角度（>0 内压=严肃）；mouth: grin|line|open|buck|none；mx/my 嘴位置；mw 嘴宽
// hotWind: 攻击蓄力时眼色切换；crySwitch: 咆哮(cryK)时眼变白；cryK 咆哮驱动张口
const FACE_SPEC = {
  militia:  { ex1: 0.34, ex2: 0.02, ey: 0.0, er: 0.17, white: true, brow: 0.35, mouth: 'grin', mx: 0.28, my: 0.5, mw: 0.42 },
  scout:    { ex1: 0.66, ex2: 0.2, ey: -0.02, er: 0.2, white: false, eyeCol: '#ffe082', brow: 0.15, mouth: 'line', mx: 0.5, my: 0.5, mw: 0.26 },
  swarm:    { ex1: 0.66, ex2: -0.1, ey: 0.0, er: 0.2, white: false, eyeCol: '#2b1d12', brow: 0, mouth: 'buck', mx: 0.9, my: 0.75, mw: 0.3 },
  shield:   { ex1: 0.4, ex2: -0.1, ey: 0.0, er: 0.19, white: true, eyeCol: '#1c232b', brow: 0, mouth: 'none' },
  flyer:    { one: true, ex1: 0.24, ey: -0.14, er: 0.17, white: true, eyeCol: '#2b1d12', brow: 0, mouth: 'none' },
  priest:   { ex1: 0.32, ex2: -0.16, ey: 0.0, er: 0.18, white: false, eyeCol: '#cfe6ff', brow: 0, mouth: 'none' },
  splitter: { ex1: 0.44, ex2: -0.6, ey: -0.04, er: 0.16, white: true, brow: 0.3, mouth: 'grin', mx: 0.07, my: 0.62, mw: 0.33 },
  boss:     { ex1: 0.38, ex2: -0.38, ey: -0.05, er: 0.24, white: false, eyeCol: '#ff4b3a', hotWind: '#ffdd55', crySwitch: true, brow: 0.8, mouth: 'open', mx: 0, my: 0.46, mw: 0.42, fangs: true },
  shaman:   { ex1: 0.36, ex2: -0.36, ey: -0.04, er: 0.16, white: false, eyeCol: '#ffd54f', brow: 0.55, mouth: 'line', mx: 0, my: 0.52, mw: 0.32 },
  warlord:  { ex1: 0.36, ex2: -0.36, ey: -0.04, er: 0.2, white: false, eyeCol: '#ff5a3a', hotWind: '#ffdd55', crySwitch: true, brow: 0.85, mouth: 'open', mx: 0, my: 0.42, mw: 0.36, fangs: true },
  titan:    { ex1: 0.38, ex2: -0.38, ey: 0.0, er: 0.22, white: false, eyeCol: '#ffb347', hotWind: '#fff3b0', crySwitch: true, brow: 0.7, mouth: 'open', mx: 0, my: 0.4, mw: 0.36, fangs: false },
  breaker:  { ex1: 0.3, ex2: -0.3, ey: -0.06, er: 0.17, white: false, eyeCol: '#ff5a3a', hotWind: '#ffdd55', brow: 0, mouth: 'none' },
  knight:   { ex1: 0.42, ex2: 0.02, ey: 0.0, er: 0.18, white: true, eyeCol: '#2b3a52', brow: 0.28, mouth: 'flat', mx: 0.3, my: 0.62, mw: 0.36 },
  // T28：兵营士兵 / 援兵民兵（坚毅表情；berserk 为狂战士怒吼张口）
  soldier:  { ex1: 0.36, ex2: 0.04, ey: -0.02, er: 0.18, white: true, eyeCol: '#2b1d12', brow: 0.4, mouth: 'line', mx: 0.3, my: 0.56, mw: 0.34 },
  berserk:  { ex1: 0.36, ex2: 0.02, ey: -0.04, er: 0.2, white: true, eyeCol: '#2b1d12', brow: 0.62, mouth: 'open', mx: 0.26, my: 0.5, mw: 0.46 },
};

const TOWER_DRAW_GLOW = [
  '#ffb347', '#a8321e', '#be3c28', '#ff8c42', '#ffd54f', '#fff6d8', '#ffe0a3',
  '#8fc7ff', '#c39bff', '#ff9d3c', '#7ee07e', '#ff6b6b', '#ffe08a', '#8fd25e',
  '#ffffff', '#ffe9a6',
];

// 纯视觉放大倍率（不影响任何判定/碰撞/射程）
// T17c：塔 1.32→1.45（塔身/平台/等级标记经 drawTower 统一 translate+scale 包裹）；
// 敌 1.32→1.48（普通敌视觉半径 ≤0.29*64*1.48≈27px，Boss ≤0.54*64*1.48≈51px；
// 走廊 4 格=256px 宽，敌间不互糊；塔位距路径 ≥0.85 格=54px，受击/弹道/特效随视觉系自动放大）
const TOWER_VIS = 1.45;
const ENEMY_VIS = 1.48;
// T18b：骑士纯视觉放大 1.35×（以脚底为锚点 translate+scale 包裹）；
// 放大后身高 ≈ 36px、血条顶 ≈ y-51px，塔位距路径 ≥0.85 格不受影响
const HERO_VIS = 1.35;
// T28：兵营士兵 / 紧急增援民兵纯视觉放大 1.62×（以脚底为锚点 translate+scale 包裹；判定/阵位/碰撞半径不变）。
// 局部绘制高约 33 单位 → 屏高 ≈ 53px（加矛尖 ≈ 65–75px），与民兵（≈67px）/ 盾卫同量级，不再是「小豆子」
const SOLDIER_VIS = 1.62;
const FX_CAP = 180;

// ================= T23 美术引擎：体积光影 / 材质纹理 / 墨线体系 =================
// 统一光源左上 45°：形体按「亮面 → 固有色 → 暗面 → 接触影」四层推导；
// 渐变 / 纹理 tile / 调色混合全部模块级懒缓存（每型每部位仅创建一次，零每帧分配）；
// lowFx 降级 = 退回纯色平涂（保留墨线轮廓，形体不塌）。

const _GC = new Map();     // 渐变缓存（线性/径向）
const _KMIX = new Map();   // lit 调色缓存
const _PATS = new Map();   // 纹理 pattern 缓存
const INKD = SB.INK;       // T29 外轮廓墨线统一为暖棕近黑 #1e1a14（Style Bible 线条规范）

function _hex3(hex) {
  let h = String(hex || '#888888').replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h.slice(0, 6), 16) >>> 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixc(a, b, t) {
  const A = _hex3(a), B = _hex3(b);
  return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * t) + ',' + Math.round(A[1] + (B[1] - A[1]) * t) + ',' + Math.round(A[2] + (B[2] - A[2]) * t) + ')';
}
// 向光 k>0（混暖白）/ 背光 k<0（混冷紫灰 SB.SHADOW）——所有明暗档由固有色推导，保证一套色系统一
// T29：暗面由「单纯变暗」改为「冷色影」（紫灰偏冷），亮面暖白，符合 KR 式卡通体积光
function lit(hex, k) {
  const key = hex + '|' + k;
  let v = _KMIX.get(key);
  if (v) return v;
  v = k >= 0 ? mixc(hex, SB.LIGHT, Math.abs(k)) : mixc(hex, SB.SHADOW, Math.abs(k) * 0.92);
  _KMIX.set(key, v);
  return v;
}
// 线性渐变（缓存）：stops 为扁平数组 [offset, color, ...]；坐标为本地坐标（随 ctx 变换），每型常量
function LG(ctx, key, x0, y0, x1, y1, stops) {
  let g = _GC.get(key);
  if (!g) {
    g = ctx.createLinearGradient(x0, y0, x1, y1);
    for (let i = 0; i < stops.length; i += 2) g.addColorStop(stops[i], stops[i + 1]);
    if (_GC.size > 4096) _GC.clear(); // 上限保护：重建塔/重开产生新 key 时不无限增长
    _GC.set(key, g);
  }
  return g;
}
// 径向渐变（缓存）：圆心为本地坐标常量（先 translate 再画，避免坐标漂移导致缓存失效）
function RG(ctx, key, cx, cy, r0, r1, stops) {
  let g = _GC.get(key);
  if (!g) {
    g = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
    for (let i = 0; i < stops.length; i += 2) g.addColorStop(stops[i], stops[i + 1]);
    if (_GC.size > 4096) _GC.clear();
    _GC.set(key, g);
  }
  return g;
}
// lowFx 降级选择：返回渐变或平涂色
function F(ctx, low, key, x0, y0, x1, y1, stops, flat) {
  return low ? flat : LG(ctx, key, x0, y0, x1, y1, stops);
}

// ---- 路径构造（半径一律钳制非负，兼容 Node mock 参数校验）----
function pRr(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
function pCirc(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
}
function pEll(ctx, x, y, rx, ry, rot) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rot || 0, 0, TAU);
}
function pPoly(ctx, pts) {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 2) {
    if (i === 0) ctx.moveTo(pts[i], pts[i + 1]); else ctx.lineTo(pts[i], pts[i + 1]);
  }
  ctx.closePath();
}
// T31 Boss 暗黑手绘粗墨开关（drawEnemy 派发 5 个 Boss 时置 true；其它敌人保持原细墨线）
let _bossInk = false;
// 墨线描边：统一圆角线帽/拐角。T31：Boss 进入「外重墨 + 内复线」双层手绘墨线
function ink(ctx, col, lw) {
  const w = lw || 1.8;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (_bossInk) {
    ctx.strokeStyle = '#120c08';
    ctx.lineWidth = w * 1.32;
    ctx.stroke();
    ctx.strokeStyle = col || INKD;
    ctx.lineWidth = w * 0.74;
    ctx.stroke();
    return;
  }
  ctx.strokeStyle = col || INKD;
  ctx.lineWidth = w;
  ctx.stroke();
}
// 高光斑（无渐变，纯色低透明椭圆）
function spec(ctx, x, y, rx, ry, rot, a) {
  const pa = ctx.globalAlpha;
  ctx.globalAlpha = pa * (a == null ? 0.75 : a);
  pEll(ctx, x, y, rx, ry, rot || 0);
  ctx.fillStyle = '#fff9ea';
  ctx.fill();
  ctx.globalAlpha = pa;
}
// 柔和接触影（径向渐变黑斑，本地原点坐标，缓存键固定）
function aoBlob(ctx, low, key, x, y, rx, ry, a) {
  if (low) return;
  const pa = ctx.globalAlpha;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, ry / rx);
  ctx.globalAlpha = pa * a;
  ctx.fillStyle = RG(ctx, 'ao:' + key, 0, 0, 0, rx, [0, SB.AO + '0.85)', 0.55, SB.AO + '0.4)', 1, SB.AO + '0)']);
  pCirc(ctx, 0, 0, rx);
  ctx.fill();
  ctx.restore();
  ctx.globalAlpha = pa;
}
// 金属/宝石球：径向渐变 + 墨线（本地坐标，key 常量）
function orb(ctx, low, key, x, y, r, hi, mid, lo, inkCol, lw, sq) {
  const ry = r * (sq || 1);
  pEll(ctx, x, y, r, ry, 0);
  ctx.fillStyle = low ? mid : RG(ctx, key, x - r * 0.34, y - ry * 0.38, r * 0.08, r * 1.28, [0, hi, 0.42, mid, 1, lo]);
  ctx.fill();
  if (inkCol) ink(ctx, inkCol, lw || 1.7);
}

// ---- 材质纹理 tile（32×32 程序化，透明度叠加：暗纹 + 亮纹，适用于任意底色）----
function _mkTile(kind) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 32; c.height = 32;
  const g = c.getContext('2d');
  if (!g) return null;
  const D = 'rgba(16,10,6,', L = 'rgba(255,246,224,';
  g.lineCap = 'round'; g.lineJoin = 'round';
  if (kind === 'brick') {
    g.lineWidth = 1.5; g.strokeStyle = D + '.6)';
    for (let r = 0; r < 32; r += 8) {
      g.beginPath(); g.moveTo(0, r + 0.5); g.lineTo(32, r + 0.5); g.stroke();
      for (let x = ((r / 8) % 2) ? 0 : 8; x < 32; x += 16) {
        g.beginPath(); g.moveTo(x + 0.5, r); g.lineTo(x + 0.5, r + 8); g.stroke();
      }
    }
    for (let r = 0; r < 32; r += 8) for (let k = 0; k < 2; k++) {
      const x = (((r / 8) % 2) ? 0 : 8) + k * 16;
      g.fillStyle = L + '.26)'; g.fillRect(x + 1, r + 1, 14, 1.8);
      g.fillStyle = 'rgba(0,0,0,.24)'; g.fillRect(x + 1, r + 5.8, 14, 1.6);
      if ((r + k) % 3 === 0) { g.fillStyle = D + '.4)'; g.fillRect(x + 4 + k * 3, r + 3.2, 2.6, 1.2); }
    }
  } else if (kind === 'wood') {
    for (let y = 0; y < 32; y += 4) {
      const seam = y % 8 === 0;
      g.strokeStyle = D + (seam ? '.55)' : '.26)');
      g.lineWidth = seam ? 1.5 : 1;
      g.beginPath(); g.moveTo(0, y + 0.5);
      for (let x = 0; x <= 32; x += 8) g.lineTo(x, y + 0.5 + Math.sin((x + y) * 0.42) * 1.1);
      g.stroke();
    }
    g.fillStyle = L + '.18)'; g.fillRect(0, 5, 32, 1.3); g.fillRect(0, 21, 32, 1.3);
    g.strokeStyle = D + '.5)'; g.lineWidth = 1.2;
    g.beginPath(); g.ellipse(9, 14, 2.6, 1.3, 0, 0, TAU); g.stroke();
    g.beginPath(); g.ellipse(24, 27, 2.2, 1.1, 0, 0, TAU); g.stroke();
  } else if (kind === 'metal') {
    for (let i = 0; i < 16; i++) {
      const x = (i * 7.3) % 32, y = (i * 13.7) % 32, l = 4 + (i % 4) * 2.4;
      g.strokeStyle = i % 3 ? L + '.22)' : 'rgba(0,0,0,.24)';
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + l * 0.8, y - l * 0.8); g.stroke();
    }
    g.fillStyle = L + '.55)'; g.fillRect(6, 7, 1.8, 1.8); g.fillRect(21, 19, 1.5, 1.5); g.fillRect(12, 26, 1.4, 1.4);
  } else if (kind === 'cloth') {
    for (let i = 0; i < 32; i += 4) {
      g.strokeStyle = (i % 8 === 0) ? D + '.24)' : L + '.15)';
      g.lineWidth = 1.1;
      g.beginPath(); g.moveTo(i + 0.5, 0); g.lineTo(i + 0.5, 32); g.stroke();
    }
    for (let i = 0; i < 32; i += 4) {
      g.strokeStyle = D + '.16)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, i + 2.5); g.lineTo(32, i + 2.5); g.stroke();
    }
  } else if (kind === 'roof') {
    for (let r = 0; r < 3; r++) {
      const oy = r * 11 + 1, off = (r % 2) * 8;
      for (let x = -8 + off; x < 34; x += 16) {
        g.fillStyle = D + '.45)';
        g.beginPath(); g.moveTo(x, oy); g.quadraticCurveTo(x + 8, oy + 11, x + 16, oy); g.quadraticCurveTo(x + 8, oy + 5, x, oy); g.fill();
        g.strokeStyle = L + '.4)'; g.lineWidth = 1.4;
        g.beginPath(); g.moveTo(x + 1.6, oy + 1.4); g.quadraticCurveTo(x + 8, oy + 7.4, x + 14.4, oy + 1.4); g.stroke();
      }
    }
  } else if (kind === 'fur') {
    for (let i = 0; i < 34; i++) {
      const x = (i * 11.3) % 32, y = (i * 17.9) % 32, l = 4 + (i % 3) * 2;
      g.strokeStyle = i % 2 ? L + '.2)' : D + '.32)';
      g.lineWidth = 1.1;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + l * 0.5, y + l); g.stroke();
    }
  } else if (kind === 'scale') {
    for (let r = 0; r < 4; r++) {
      const oy = r * 8, off = (r % 2) * 8;
      for (let x = -8 + off; x < 36; x += 16) {
        g.strokeStyle = D + '.5)'; g.lineWidth = 1.4;
        g.beginPath(); g.arc(x + 8, oy + 2, 8, 0.15, Math.PI - 0.15); g.stroke();
        g.strokeStyle = L + '.3)'; g.lineWidth = 1.1;
        g.beginPath(); g.arc(x + 8, oy + 3.4, 5.6, 0.3, Math.PI - 0.3); g.stroke();
      }
    }
  } else if (kind === 'rock') {
    g.strokeStyle = D + '.5)'; g.lineWidth = 1.3;
    g.beginPath(); g.moveTo(4, 2); g.lineTo(10, 9); g.lineTo(7, 16); g.lineTo(14, 22); g.lineTo(11, 30); g.stroke();
    g.beginPath(); g.moveTo(22, 3); g.lineTo(19, 10); g.lineTo(26, 15); g.lineTo(24, 24); g.stroke();
    g.fillStyle = L + '.22)';
    g.beginPath(); g.moveTo(12, 12); g.lineTo(18, 8); g.lineTo(20, 14); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(24, 19); g.lineTo(30, 16); g.lineTo(30, 23); g.closePath(); g.fill();
    g.fillStyle = D + '.35)'; g.fillRect(3, 21, 8, 2); g.fillRect(17, 27, 6, 1.6);
  } else if (kind === 'ice') {
    g.strokeStyle = L + '.5)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(2, 20); g.lineTo(12, 6); g.lineTo(16, 12); g.stroke();
    g.beginPath(); g.moveTo(14, 30); g.lineTo(24, 12); g.lineTo(30, 18); g.stroke();
    g.strokeStyle = 'rgba(30,60,90,.45)';
    g.beginPath(); g.moveTo(9, 26); g.lineTo(15, 19); g.lineTo(13, 30); g.stroke();
    g.beginPath(); g.moveTo(20, 4); g.lineTo(26, 8); g.stroke();
    g.fillStyle = L + '.35)'; g.beginPath(); g.moveTo(6, 10); g.lineTo(11, 5); g.lineTo(12, 11); g.closePath(); g.fill();
  } else if (kind === 'straw') {
    for (let i = 0; i < 32; i += 3) {
      g.strokeStyle = (i % 6 === 0) ? D + '.4)' : L + '.3)';
      g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(0, i + 0.5); g.lineTo(32, i + 0.5 + Math.sin(i) * 0.8); g.stroke();
    }
    for (let x = 3; x < 32; x += 8) {
      g.strokeStyle = D + '.5)'; g.lineWidth = 1.3;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 2, 32); g.stroke();
    }
  } else if (kind === 'mail') {
    g.strokeStyle = D + '.5)'; g.lineWidth = 1.2;
    for (let r = 0; r < 5; r++) {
      const oy = r * 7, off = (r % 2) * 4;
      for (let x = -4 + off; x < 36; x += 8) {
        g.beginPath(); g.arc(x, oy + 3, 3.4, 0, TAU); g.stroke();
        g.fillStyle = L + '.3)'; g.fillRect(x - 1, oy + 0.6, 1.6, 1.6);
      }
    }
  } else if (kind === 'bone') {
    g.strokeStyle = D + '.42)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(5, 4); g.lineTo(9, 12); g.lineTo(7, 18); g.stroke();
    g.beginPath(); g.moveTo(21, 10); g.lineTo(25, 18); g.lineTo(22, 27); g.stroke();
    g.fillStyle = D + '.34)';
    g.beginPath(); g.ellipse(16, 6, 2, 1.2, 0.4, 0, TAU); g.fill();
    g.beginPath(); g.ellipse(12, 23, 1.8, 1.1, -0.3, 0, TAU); g.fill();
    g.fillStyle = L + '.3)'; g.fillRect(26, 6, 2, 1.4); g.fillRect(14, 14, 2, 1.4);
  } else if (kind === 'moss') {
    for (let i = 0; i < 22; i++) {
      const x = (i * 13.7) % 32, y = (i * 19.1) % 32, r = 1.2 + (i % 3) * 0.8;
      g.fillStyle = i % 3 ? 'rgba(104,142,64,.55)' : 'rgba(146,176,86,.5)';
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
    g.fillStyle = 'rgba(30,44,20,.4)';
    for (let i = 0; i < 8; i++) g.fillRect((i * 9.7) % 32, (i * 15.3) % 32, 2.2, 1.2);
  } else if (kind === 'magma') {
    g.strokeStyle = 'rgba(255,150,50,.85)'; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(2, 8); g.lineTo(10, 12); g.lineTo(14, 6); g.lineTo(22, 11); g.stroke();
    g.beginPath(); g.moveTo(8, 24); g.lineTo(16, 20); g.lineTo(22, 26); g.lineTo(30, 22); g.stroke();
    g.strokeStyle = 'rgba(255,236,170,.85)'; g.lineWidth = 0.9;
    g.beginPath(); g.moveTo(4, 8.5); g.lineTo(10, 12); g.lineTo(13, 7); g.stroke();
    g.beginPath(); g.moveTo(10, 23.6); g.lineTo(16, 20); g.lineTo(21, 25); g.stroke();
    g.fillStyle = 'rgba(10,8,8,.5)'; g.fillRect(2, 14, 8, 4); g.fillRect(20, 2, 7, 4); g.fillRect(24, 28, 6, 3);
  } else if (kind === 'leather') {
    g.strokeStyle = D + '.34)'; g.lineWidth = 1.2;
    for (let i = 0; i < 5; i++) { g.beginPath(); g.arc((i * 9) % 32, (i * 15) % 32, 5 - i * 0.6, 0.4, 1.6); g.stroke(); }
    g.fillStyle = D + '.4)';
    for (let i = 0; i < 9; i++) g.fillRect((i * 11.3) % 30, (i * 7.9) % 30, 1.5, 1.5);
    g.fillStyle = L + '.22)'; g.fillRect(0, 0, 32, 20);
  } else if (kind === 'slime') {
    g.fillStyle = L + '.34)';
    for (let i = 0; i < 7; i++) { g.beginPath(); g.arc((i * 13.7) % 32, (i * 21.1) % 32, 1.2 + (i % 3) * 0.7, 0, TAU); g.fill(); }
    g.strokeStyle = D + '.3)'; g.lineWidth = 1.2;
    for (let i = 0; i < 4; i++) { const x = (i * 17.3) % 32, y = (i * 9.7) % 32; g.beginPath(); g.arc(x, y, 5, 0.2, 1.5); g.stroke(); }
  } else if (kind === 'hatch') {
    // T31 暗黑手绘排线：斜向粗短线（叠加在阴影侧，厚涂手绘感）
    g.strokeStyle = D + '.5)'; g.lineWidth = 1.7;
    for (let i = 0; i < 8; i++) { const off = i * 6 - 10; g.beginPath(); g.moveTo(off, 32); g.lineTo(off + 18, 0); g.stroke(); }
    g.strokeStyle = L + '.14)'; g.lineWidth = 1.2;
    for (let i = 0; i < 5; i++) { const off = i * 8 + 2; g.beginPath(); g.moveTo(off, 26); g.lineTo(off + 12, 8); g.stroke(); }
  }
  return c;
}
// 纹理填充：调用前需已 clip 到目标形状；pattern 不可用（Node mock / lowFx）时静默退回
function TEX(ctx, kind, alpha, x, y, w, h) {
  if (!(alpha > 0)) return;
  let p = _PATS.get(kind);
  if (p === undefined) {
    p = null;
    try {
      const t = _mkTile(kind);
      if (t && typeof ctx.createPattern === 'function') p = ctx.createPattern(t, 'repeat') || null;
    } catch (e) { p = null; }
    _PATS.set(kind, p);
  }
  if (!p) return;
  const pa = ctx.globalAlpha;
  ctx.globalAlpha = pa * alpha;
  ctx.fillStyle = p;
  ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = pa;
}

// ---- 敌人通用部件：步行双腿（腿甲/靴：渐变 + 墨线 + 高光；远腿暗、近腿亮）----
function eLegs(ctx, low, R, key, a, cols, opt) {
  opt = opt || {};
  const s1 = Math.sin(a), s2 = -s1;
  const hipX = (opt.hipX == null ? 0.3 : opt.hipX) * R;
  const hipY = (opt.hipY == null ? 0.0 : opt.hipY) * R;
  const footY = (opt.footY == null ? 0.92 : opt.footY) * R;
  const stride = (opt.stride == null ? 0.17 : opt.stride) * R;
  const w = (opt.w == null ? 0.16 : opt.w) * R;
  const bootCol = opt.boot || cols[2];
  const draw = (sgn, s, back) => {
    const hx = sgn * hipX, fx = hx + s * stride, fy = footY - Math.max(0, s) * stride * 0.6;
    const kx = (hx + fx) * 0.5 + R * 0.05, ky = (hipY + fy) * 0.5;
    ctx.beginPath(); ctx.moveTo(hx, hipY); ctx.quadraticCurveTo(kx, ky, fx, fy - w * 0.5);
    ctx.lineCap = 'round';
    ctx.strokeStyle = back ? cols[2] : (low ? cols[1] : LG(ctx, key + (back ? 'lB' : 'lF'), -R, hipY, R, footY, [0, cols[0], 0.42, cols[1], 1, cols[2]]));
    ctx.lineWidth = w * 2 * (back ? 0.86 : 1); ctx.stroke();
    // 腿甲暗面线
    ctx.strokeStyle = cols[3]; ctx.lineWidth = Math.max(1, w * 0.3); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(fx + w * 0.5, fy - w * 0.9); ctx.quadraticCurveTo(fx + w * 0.9, fy - w * 0.2, fx + w * 0.6, fy + w * 0.3); ctx.stroke();
    // 靴
    pEll(ctx, fx + w * 0.3, fy - w * 0.1, w * 1.28, w * 0.72, 0.06, 0, 0);
    ctx.fillStyle = low ? bootCol : LG(ctx, key + (back ? 'bB' : 'bF'), -R, footY - w, R, footY + w, [0, lit(bootCol, 0.34), 0.5, bootCol, 1, lit(bootCol, -0.4)]);
    ctx.fill();
    ink(ctx, cols[3], Math.max(1.2, w * 0.42));
    if (opt.hoof) { pEll(ctx, fx + w * 0.62, fy + w * 0.12, w * 0.82, w * 0.66, 0, 0, 0); ctx.fillStyle = '#241a12'; ctx.fill(); ink(ctx, '#0e0906', 1.1); }
    if (!back && !low) spec(ctx, fx - w * 0.1, fy - w * 0.5, w * 0.7, w * 0.26, -0.2, 0.5);
  };
  draw(-1, s2, true);
  draw(1, s1, false);
}


export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = W;
    this.h = H;

    // 降级开关
    let reduced = false;
    let forceLow = false;
    try {
      if (typeof window !== 'undefined' && window.matchMedia) {
        reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      }
      if (typeof location !== 'undefined' && /[?&]lowfx=1/.test(location.search || '')) forceLow = true;
    } catch (e) { /* 忽略 */ }
    this.reduced = reduced;
    this.motion = reduced ? 0.3 : 1;
    this._forceLow = forceLow;
    this.lowFx = forceLow;
    this._ema = 0;
    this._slowT = 0;
    this._lastReal = 0;

    // 动态状态缓存（零渲染状态修改）
    this.aim = new Map();
    this._eState = new Map();
    this._waveSeen = new Map(); // T18b：剑气弹道跟踪（消失结算爆闪/渐隐）
    this._frame = 0;
    this._lastT = 0;
    this._order = [];
    this._S = {};
    this._TS = {};

    // 缓存精灵
    this._glows = new Map();
    this._orbs = {};
    this._initSprites();

    // 渲染侧轻量粒子池（受击火花 / 击杀碎屑），纯视觉
    this._fx = [];
    this._tFx = new Map(); // 塔级一次性特效标记（炮口烟每发只 spawn 一次）
    // FX 增强：暴击微震（纯渲染位移，不改引擎时间/坐标）。_shakeT=剩余时长，_shakeAmp=幅度px
    this._shakeT = 0; this._shakeAmp = 0;
    this._cloud = this._makeCloudSprite();
    // T19 尸体系统：敌人/骑士离场帧快照 → 0.5s 倒地渐隐（纯渲染层，引擎零改动）
    this._corpses = [];
    this._CS = {};            // 尸体绘制复用的参数暂存（零分配）
    this._HS = { flashA: 0, hitK: 0, wind: 0, stun: false, low: false, motion: 1, t: 0, cryK: 0 }; // 骑士面部表情暂存
    this._heroPrevAlive = false;
    this._heroRiseAt = -9;    // 骑士复活站起动画起点
    this._heroLastX = 0; this._heroLastY = 0; this._heroLastFace = 1;

    // 整幅场景一次生成：地图本体与周边延展处于同一画布、同一坐标系与同一套生成规则
    this.padX = 0;
    this.padY = 0;
    this.staticLayer = document.createElement('canvas');
    this.staticLayer.width = W;
    this.staticLayer.height = H;
    this._sceneBaked = false;

    this._mapId = 'pass';
    // 视口自适应：按视口比例生成整幅连续场景（无黑边、无裁切、不变形、无拼缝）
    this._relayout(true);
    if (!this._sceneBaked) this._bakeScene(); // Node / 无布局环境：按地图原始尺寸烘焙
    if (typeof window !== 'undefined' && window.addEventListener) {
      let rt = 0;
      window.addEventListener('resize', () => {
        clearTimeout(rt);
        rt = setTimeout(() => this._relayout(), 110);
      });
    }
  }

  // ---------- 铺满视口：布局与延展风景带 ----------

  // ---------- 铺满视口：整幅连续场景的布局与烘焙 ----------

  _relayout(force) {
    if (typeof window === 'undefined' || !this.canvas || typeof this.canvas.getBoundingClientRect !== 'function') return;
    const vw = this.canvas.clientWidth || 0;
    const vh = this.canvas.clientHeight || 0;
    if (!(vw > 0 && vh > 0)) return;
    let cw, ch;
    if (vw / vh <= W / H) { cw = W; ch = Math.round((W * vh) / vw); } // 常规/竖屏：上下延展
    else { ch = H; cw = Math.round((H * vw) / vh); } // 超宽屏：左右延展
    if (!force && cw === this._layW && ch === this._layH && this._sceneBaked) return;
    this._layW = cw;
    this._layH = ch;
    this.w = cw;
    this.h = ch;
    this.padX = (cw - W) / 2;
    this.padY = (ch - H) / 2;
    // T27：内部分辨率对齐实际显示像素。旧实现固定按世界逻辑尺寸开画布：1280×720 视口也开 2048×1152（2.56× 多余填充像素），
    // 竖屏手机更夸张（2048×4432≈9M 像素）。现在画布后备缓冲 = 显示像素 × DPR（上限 1.5，且从不超采样 rs ≤ 1），
    // 所有绘制仍用逻辑世界坐标（w×h），由 ctx.setTransform(rs) 统一映射；静态层同样按 rs 烘焙（每帧 drawImage 1:1 贴回，不缩采样）。
    let dpr = 1;
    try { dpr = Math.min(1.5, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1)); } catch (e) { dpr = 1; }
    const bw = Math.max(1, Math.min(cw, Math.round(vw * dpr)));
    const bh = Math.max(1, Math.min(ch, Math.round(vh * dpr)));
    let rs = Math.min(bw / cw, bh / ch);
    rs = Math.max(0.2, Math.min(1, rs));
    this.canvas.width = Math.max(1, Math.round(cw * rs));
    this.canvas.height = Math.max(1, Math.round(ch * rs));
    this._rs = this.canvas.width / cw;
    this._bakeScene();
  }

  // 切换地图：替换场景元素并重烘焙静态层
  setMap(map) {
    // map 可以是关卡复合对象：场景/种子按基础地图（mapId）取，同一地图的复用关卡外观一致
    applyScene(map);
    this._mapId = map ? (map.mapId || map.id) : 'pass';
    this._eState.clear();
    this._fx.length = 0;
    this._corpses.length = 0;
    this.aim.clear();
    this._tFx.clear();     // P0 加固：切图/重开清空塔级特效标记与剑气跟踪，避免长局 Map 键泄漏
    this._waveSeen.clear();
    if (this._order) this._order.length = 0;
    this._relayout(true);
  }

  _bakeScene() {
    const layer = this.staticLayer;
    const rs = this._rs || 1;
    // T27：静态层按画布后备缓冲同尺寸烘焙（逻辑坐标经 setTransform(rs) 映射；rs=1 时与原行为完全一致）
    const lw = Math.max(1, Math.round(this.w * rs)), lh = Math.max(1, Math.round(this.h * rs));
    if (layer.width !== lw) layer.width = lw;
    if (layer.height !== lh) layer.height = lh;
    const g = layer.getContext('2d');
    if (rs !== 1 && typeof g.setTransform === 'function') g.setTransform(rs, 0, 0, rs, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    // 重烘焙（窗口缩放）时不重复打印装饰统计
    const prevQuiet = this._quiet;
    this._quiet = this._sceneBaked;
    try { this.drawStatic(g); } finally { this._quiet = prevQuiet; }
    if (rs !== 1 && typeof g.setTransform === 'function') g.setTransform(1, 0, 0, 1, 0, 0);
    this._sceneBaked = true;
    // T27：静态层不透明判定（采样若干 4px 块，全部 alpha=255）→ render() 可省掉每帧全屏 clearRect（drawImage 直接覆盖整幅画布）
    this._staticOpaque = this._checkLayerOpaque(g, layer.width, layer.height);
  }

  _checkLayerOpaque(g, w, h) {
    try {
      if (!g || typeof g.getImageData !== 'function' || !(w > 8 && h > 8)) return false;
      const xs = [1, w >> 1, w - 5], ys = [1, h >> 1, h - 5];
      for (const y of ys) for (const x of xs) {
        const d = g.getImageData(x, y, 4, 4).data;
        for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return false;
      }
      return true;
    } catch (e) { return false; }
  }

  // 网格坐标 ↔ 视口坐标（考虑延展偏移，供交互层命中与弹层定位）
  gridToViewport(gx, gy) {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: r.left + ((gx * CELL + this.padX) / this.w) * r.width,
      y: r.top + ((gy * CELL + this.padY) / this.h) * r.height,
    };
  }

  clientToGrid(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return null;
    const px = ((clientX - r.left) / r.width) * this.w - this.padX;
    const py = ((clientY - r.top) / r.height) * this.h - this.padY;
    return { x: px / CELL, y: py / CELL };
  }

  // ---------- 周边延展景观（与地图同一套画法、比例、光源与配色） ----------

  _vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash2(xi, yi, 5), b = hash2(xi + 1, yi, 5);
    const c = hash2(xi, yi + 1, 5), d = hash2(xi + 1, yi + 1, 5);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  // 林下阴影 / 地被：成片林冠之下压一层柔和暗色，让树林读作整体而非散点（色相随主题）
  _floorBlob(ctx, x, y, r, a) {
    const m = themeMeta();
    const rgb = m ? m.floor : '40,86,46';
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(' + rgb + ',' + a.toFixed(3) + ')');
    g.addColorStop(0.62, 'rgba(' + rgb + ',' + (a * 0.5).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.74, 0, 0, TAU);
    ctx.fill();
  }

  // 外围风景带植被派发：新地形主题换用专属画法，经典关保持原样
  _floraTree(ctx, x, y, s, seed) {
    const th = SCENE.theme;
    if (th === 'frost') this._drawFrostPine(ctx, x, y, s, seed);
    else if (th === 'marsh') this._drawMangrove(ctx, x, y, s, seed);
    else if (th === 'dunes') this._drawPalm(ctx, x, y, s, seed);
    else this._drawTree(ctx, x, y, s, seed);
  }

  _floraBush(ctx, x, y, s, seed) {
    const th = SCENE.theme;
    if (th === 'frost') this._drawFrostShrub(ctx, x, y, s, seed);
    else if (th === 'marsh') this._drawMarshShrub(ctx, x, y, s, seed);
    else if (th === 'dunes') this._drawDryShrub(ctx, x, y, s, seed);
    else this._drawBush(ctx, x, y, s, seed);
  }

  // T29：远景纵深（画在北侧林带之下）—— 三层远山（淡蓝紫大气透视）+ 山脊受光 + 地平线雾带；
  // 南侧（下缘）加一道暖雾过渡带，让近景树丛从雾中「浮出」，形成 远景→中景→前景 三层纵深。
  _bakeDistantBackdrop(ctx, S) {
    const { cw, ch, px, py } = S;
    const topH = py, mapB = py + H, botH = ch - mapB;
    const th = SCENE.theme;
    const tm = themeMeta();
    // 远→近：色相偏冷蓝紫、明度对比递减（大气透视）；[远, 中, 近] 三色
    const PAL = {
      green:  ['#9ab4c8', '#7f9fb0', '#6a9090'],
      meadow: ['#a2bcc8', '#86a6ae', '#6f9690'],
      canyon: ['#cdb394', '#b29374', '#9a785e'],
      frost:  ['#b6cce4', '#94b2d0', '#7a9cbe'],
      marsh:  ['#8e6c6e', '#6e5058', '#583c46'],
      dunes:  ['#dcc094', '#c09e70', '#a68458'],
    }[th] || ['#9ab4c8', '#7f9fb0', '#6a9090'];
    // 三倍频山脊噪声：大峰 + 次峰 + 碎石脊 → 归一化到 0..1
    const ridge = (x, s) => {
      const a = this._vnoise(x / 310 + s * 7.1, s * 3.1);
      const b = this._vnoise(x / 104 + s * 2.3, s + 5.2);
      const c = this._vnoise(x / 36 + s * 1.3, s * 1.7 + 9.4);
      return Math.max(0, a * 0.58 + b * 0.3 + c * 0.12 - 0.2) / 0.8;
    };
    if (topH > 26) {
      const span = Math.min(topH * 0.92, 200);
      const layers = [
        { col: PAL[0], lim: span, base: 10, s: 1.3, a: 0.7, hi: 'rgba(255,250,236,.2)' },
        { col: PAL[1], lim: span * 0.64, base: 4, s: 4.7, a: 0.86, hi: 'rgba(255,248,228,.16)' },
        { col: PAL[2], lim: span * 0.36, base: -2, s: 8.9, a: 0.94, hi: 'rgba(255,246,220,.12)' },
      ];
      const yAt = (x, L) => py + L.base - Math.min(1, Math.pow(ridge(x, L.s), 1.25)) * L.lim;
      for (const L of layers) {
        ctx.save();
        ctx.globalAlpha = L.a;
        ctx.fillStyle = L.col;
        ctx.beginPath();
        ctx.moveTo(0, py + 6);
        for (let x = 0; x <= cw + 10; x += 8) ctx.lineTo(x, yAt(x, L));
        ctx.lineTo(cw, py + 6); ctx.closePath(); ctx.fill();
        // 左上受光山脊亮边（45° 统一光源）+ 山体右下冷影
        ctx.strokeStyle = L.hi; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.beginPath();
        for (let x = 0; x <= cw + 10; x += 8) { const y = yAt(x, L); if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
        ctx.stroke();
        ctx.restore();
      }
      // 地平线雾带（压淡远山与林带交界，空气感）
      const fog = ctx.createLinearGradient(0, py - 58, 0, py + 8);
      const fogC = tm ? tm.mist : '#cfe0e6';
      const fr = hexRgb(fogC);
      fog.addColorStop(0, 'rgba(' + fr[0] + ',' + fr[1] + ',' + fr[2] + ',0)');
      fog.addColorStop(0.7, 'rgba(' + fr[0] + ',' + fr[1] + ',' + fr[2] + ',.24)');
      fog.addColorStop(1, 'rgba(' + fr[0] + ',' + fr[1] + ',' + fr[2] + ',.05)');
      ctx.fillStyle = fog;
      ctx.fillRect(0, py - 58, cw, 66);
    }
    if (botH > 30) {
      // 南侧暖雾过渡（地图下缘 → 近景草甸）
      const warm = tm ? tm.sun : 'rgba(255,240,180,.10)';
      const wg = ctx.createLinearGradient(0, mapB - 4, 0, mapB + 44);
      wg.addColorStop(0, warm.replace(/,[^,]+\)$/, ',.22)'));
      wg.addColorStop(1, warm.replace(/,[^,]+\)$/, ',0)'));
      ctx.fillStyle = wg;
      ctx.fillRect(0, mapB - 4, cw, 48);
    }
  }

  // 北侧林带 + 左右林缘（画在地图元素之下：地图内元素自然压在其上）
  _bakeOuterBackdrop(ctx, S) {
    const { cw, ch, px, py } = S;
    const mapT = py, mapB = py + H;
    const topH = py, botH = ch - mapB;
    if (!(topH > 6 || botH > 6 || px > 6)) return;
    const rng = mulberry32(20261218);

    // 按区域面积加权取点（不同区域共享同一随机流与同一套规则，避免分区拼接感）
    const bands = [];
    if (topH > 6) bands.push({ x0: 0, x1: cw, y0: 0, y1: mapT, w: cw * topH, top: true });
    if (botH > 6) bands.push({ x0: 0, x1: cw, y0: mapB, y1: ch, w: cw * botH, top: false });
    if (px > 6) {
      bands.push({ x0: 0, x1: px, y0: mapT, y1: mapB, w: px * H, top: false });
      bands.push({ x0: px + W, x1: cw, y0: mapT, y1: mapB, w: px * H, top: false });
    }
    if (!bands.length) return;
    // T29：远景纵深第一层 —— 上缘远山剪影 + 地平线雾带（大气透视：远层更淡更蓝紫、低对比）
    this._bakeDistantBackdrop(ctx, S);
    const totalW = bands.reduce((a, b) => a + b.w, 0);
    const pick = () => {
      let r = rng() * totalW;
      let b = bands[0];
      for (const x of bands) { b = x; r -= x.w; if (r <= 0) break; }
      return { x: b.x0 + rng() * (b.x1 - b.x0), y: b.y0 + rng() * (b.y1 - b.y0), top: b.top };
    };
    const dens = (x, y) => this._vnoise(x / 250, y / 200 + 3.7);

    // 1) 林冠地被
    const nFloor = Math.min(92, Math.round(totalW / 7600));
    for (let i = 0; i < nFloor; i++) {
      const p = pick();
      const v = dens(p.x, p.y);
      if (v < 0.47) continue;
      this._floorBlob(ctx, p.x, p.y, 44 + rng() * 38, 0.08 + 0.10 * Math.min(1, (v - 0.47) * 2.2));
    }
    // 2) 乔木：噪声留出林间空地；偏北一侧略小，符合近大远小
    const nTree = Math.min(170, Math.round(totalW / 5200));
    const canMush = SCENE.theme !== 'frost' && SCENE.theme !== 'dunes';
    for (let i = 0; i < nTree; i++) {
      const p = pick();
      if (dens(p.x, p.y) < 0.48) continue;
      const s = p.top ? 0.82 + rng() * 0.4 : 0.9 + rng() * 0.42;
      this._floraTree(ctx, p.x, p.y, s, rng());
    }
    // 3) 灌木：林缘带（噪声中值）为主 + 散点
    const nBush = Math.min(160, Math.round(totalW / 5600));
    for (let i = 0; i < nBush; i++) {
      const p = pick();
      const v = dens(p.x, p.y);
      if (v > 0.66 || (v > 0.42 && rng() < 0.72)) continue;
      this._floraBush(ctx, p.x, p.y, 0.8 + rng() * 0.42, rng());
    }
    // 4) 林下蘑菇 / 草甸石块（雪原/沙漠不放蘑菇）
    const nMush = Math.min(46, Math.round(totalW / 16000));
    for (let i = 0; i < nMush; i++) {
      const p = pick();
      if (dens(p.x, p.y) < 0.56) continue;
      if (canMush) this._drawMushrooms(ctx, p.x, p.y, rng());
    }
    const nRock = Math.min(40, Math.round(totalW / 18000));
    for (let i = 0; i < nRock; i++) {
      const p = pick();
      if (dens(p.x, p.y) > 0.52) continue;
      this._drawStone(ctx, p.x, p.y, rng());
    }
    // 5) 野花（空地多）+ 草簇质感（雪原/沙漠以主题草色替代野花）
    const nFlower = Math.min(46, Math.round(totalW / 15000));
    for (let i = 0; i < nFlower; i++) {
      const p = pick();
      if (dens(p.x, p.y) > 0.54) continue;
      if (SCENE.theme === 'marsh') this._drawSporeGlow(ctx, p.x, p.y, rng());
      else if (!THEME_CUSTOM[SCENE.theme]) this._drawFlowerCluster(ctx, p.x, p.y, rng());
    }
    const cols = themeMeta() ? themeMeta().tufts : ['rgba(55,110,50,.34)', 'rgba(200,230,150,.34)'];
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    const nTuft = Math.min(680, Math.round(totalW / 1100));
    for (let i = 0; i < nTuft; i++) {
      const p = pick();
      const h = 6 + rng() * 4;
      ctx.strokeStyle = cols[rng() < 0.55 ? 0 : 1];
      ctx.beginPath();
      ctx.moveTo(p.x - 3, p.y); ctx.lineTo(p.x - 5, p.y - h * 0.75);
      ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - h);
      ctx.moveTo(p.x + 3, p.y); ctx.lineTo(p.x + 5, p.y - h * 0.72);
      ctx.stroke();
    }
  }

  // 南侧草甸 / 牧场与下缘前景（画在地图元素之上：更靠近观者，形成纵深）
  _bakeOuterForeground(ctx, S) {
    const { cw, ch, px, py } = S;
    const mapBot = py + H;
    const bot = ch - mapBot;
    if (!(bot > 6)) return;
    const rng = mulberry32(20261219);
    const dens = (x, y) => this._vnoise(x / 270 + 1.9, y / 210);

    // 牧场围栏小景（草甸上的篱笆 + 绵羊 + 干草垛，沿用地图内牧场元素）
    const hasPlot = bot >= 64;
    const hx0 = cw * 0.09, hx1 = hx0 + Math.min(620, cw * 0.27);
    const hy0 = mapBot + 24, hy1 = hy0 + Math.min(88, bot * 0.5);
    const inPlot = (x, y) => hasPlot && x > hx0 - 18 && x < hx1 + 18 && y > hy0 - 18 && y < hy1 + 18;

    // 1) 草甸地被与林丛（比北部稀疏，空地更多）
    const nFloor = Math.min(70, Math.round((cw * bot) / 8200));
    for (let i = 0; i < nFloor; i++) {
      const x = rng() * cw, y = mapBot + 26 + rng() * Math.max(4, bot - 34);
      const v = dens(x, y);
      if (v < 0.53 || inPlot(x, y)) continue;
      this._floorBlob(ctx, x, y, 42 + rng() * 34, 0.07 + 0.09 * Math.min(1, (v - 0.53) * 2.4));
    }
    if (bot >= 84) {
      const nTree = Math.min(120, Math.round((cw * (bot - 60)) / 5600));
      for (let i = 0; i < nTree; i++) {
        const x = rng() * cw, y = mapBot + 58 + rng() * Math.max(8, bot - 74);
        if (dens(x, y) < 0.53 || inPlot(x, y)) continue;
        this._floraTree(ctx, x, y, 0.95 + rng() * 0.42, rng());
      }
    }
    // 2) 灌木（林缘与散点）
    const nBush = Math.min(130, Math.round((cw * bot) / 6200));
    for (let i = 0; i < nBush; i++) {
      const x = rng() * cw, y = mapBot + 10 + rng() * Math.max(4, bot - 18);
      const v = dens(x, y);
      if (v > 0.62 || (v > 0.44 && rng() < 0.7) || inPlot(x, y)) continue;
      this._floraBush(ctx, x, y, 0.85 + rng() * 0.45, rng());
    }
    // 3) 野花与草簇（草甸主体）
    const nFlower = Math.min(44, Math.round((cw * bot) / 9000));
    for (let i = 0; i < nFlower; i++) {
      const x = rng() * cw, y = mapBot + 8 + rng() * Math.max(4, bot - 14);
      if (inPlot(x, y) || dens(x, y) > 0.56) continue;
      if (SCENE.theme === 'marsh') this._drawSporeGlow(ctx, x, y, rng());
      else if (!THEME_CUSTOM[SCENE.theme]) this._drawFlowerCluster(ctx, x, y, rng());
    }
    const cols = themeMeta() ? themeMeta().tufts : ['rgba(55,110,50,.34)', 'rgba(200,230,150,.34)'];
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    const nTuft = Math.min(260, Math.round((cw * bot) / 1400));
    for (let i = 0; i < nTuft; i++) {
      const x = rng() * cw, y = mapBot + 4 + rng() * Math.max(4, bot - 8);
      const h = 6 + rng() * 4;
      ctx.strokeStyle = cols[rng() < 0.55 ? 0 : 1];
      ctx.beginPath();
      ctx.moveTo(x - 3, y); ctx.lineTo(x - 5, y - h * 0.75);
      ctx.moveTo(x, y); ctx.lineTo(x, y - h);
      ctx.moveTo(x + 3, y); ctx.lineTo(x + 5, y - h * 0.72);
      ctx.stroke();
    }
    // 4) 牧场小景（经典关专属；新地形主题不放羊群/篱笆/干草垛）
    if (hasPlot && !THEME_CUSTOM[SCENE.theme]) {
      const fx = (hx0 + hx1) / 2, fy = hy1 - 8;
      this._drawFence(ctx, fx, fy, Math.min(124, (hx1 - hx0) * 0.44));
      this._drawSheep(ctx, hx0 + (hx1 - hx0) * 0.3, hy0 + (hy1 - hy0) * 0.55, 1.0, false);
      this._drawSheep(ctx, hx0 + (hx1 - hx0) * 0.56, hy0 + (hy1 - hy0) * 0.42, 1.08, true);
      this._drawHay(ctx, hx1 - 4, fy - 4);
    }
    // 5) 屏幕下缘暗色前景剪影（压边、增强纵深；色相随主题）
    if (bot >= 46) {
      const tm = themeMeta();
      const silA = tm ? tm.sil[0] : '#28522d';
      const silB = tm ? tm.sil[1] : '#2e5e33';
      const silEdge = tm ? tm.silEdge : 'rgba(12,30,16,.8)';
      const silHi = tm ? tm.silHi : 'rgba(150,200,120,.13)';
      const clusters = [];
      const n = Math.max(3, Math.round(cw / 190));
      for (let i = 0; i < n; i++) clusters.push([(i + 0.12 + rng() * 0.76) * (cw / n), ch - 1 + rng() * 9]);
      clusters.push([6 + rng() * 16, ch - 5], [cw - 6 - rng() * 16, ch - 7]);
      for (const c of clusters) {
        const cx = c[0], cy = c[1];
        const k = 5;
        const baseR = 23 + rng() * 20;
        for (let j = 0; j < k; j++) {
          const ox = (j - (k - 1) / 2) * baseR * 0.78 + (rng() - 0.5) * 14;
          const oy = -Math.abs(j - (k - 1) / 2) * baseR * 0.26 + (rng() - 0.5) * 9;
          const rr = baseR * (0.68 + rng() * 0.42);
          ctx.fillStyle = j % 2 ? silA : silB;
          ctx.beginPath();
          ctx.arc(cx + ox, cy + oy, rr, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = silEdge;
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = silHi;
          ctx.beginPath();
          ctx.arc(cx + ox - rr * 0.2, cy + oy - rr * 0.35, rr * 0.42, 0, TAU);
          ctx.fill();
        }
      }
      // 近景剪影：下缘两角深色苇丛（增强纵深）
      for (const rc of [[cw * 0.16, ch - 3], [cw * 0.82, ch - 4]]) {
        ctx.strokeStyle = '#20441f'; ctx.lineWidth = 3; ctx.lineCap = 'round';
        ctx.beginPath();
        for (let k = -2; k <= 2; k++) {
          ctx.moveTo(rc[0] + k * 7, rc[1]);
          ctx.quadraticCurveTo(rc[0] + k * 8 + 2, rc[1] - 22, rc[0] + k * 9 + 5, rc[1] - 34 - Math.abs(k) * 6);
        }
        ctx.stroke();
        ctx.fillStyle = '#2a5426';
        for (let k = -1; k <= 1; k += 2) {
          ctx.beginPath(); ctx.ellipse(rc[0] + k * 10, rc[1] - 38, 2.2, 6, k * 0.3, 0, TAU); ctx.fill();
        }
      }
    }
  }

  // 统一画面氛围：以地图中心为心的柔和渐晕（四边连续过渡，不留矩形边界）
  _bakeAtmosphere(ctx, S) {
    const { cw, ch, px, py } = S;
    const cx = px + W / 2, cy = py + H / 2;
    const r0 = H * 0.45;
    const r1 = Math.max(W * 0.62, Math.hypot(cw / 2, ch / 2) * 1.04);
    const vg = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
    const tm = themeMeta();
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, tm ? tm.vignette : 'rgba(10,24,12,.28)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, cw, ch);
    // T29：统一 45° 受光氛围 —— 左上暖光斜射 + 右下冷紫压角 + 三道斜向暖光柱（极低透明，只加氛围不压可读性）
    const wg = ctx.createLinearGradient(0, 0, cw * 0.56, ch * 0.78);
    wg.addColorStop(0, 'rgba(255,236,170,.11)');
    wg.addColorStop(0.42, 'rgba(255,236,170,.035)');
    wg.addColorStop(1, 'rgba(255,236,170,0)');
    ctx.fillStyle = wg; ctx.fillRect(0, 0, cw, ch);
    const cg = ctx.createLinearGradient(cw * 0.46, ch * 0.5, cw, ch);
    cg.addColorStop(0, 'rgba(40,30,78,0)');
    cg.addColorStop(1, 'rgba(40,30,78,.15)');
    ctx.fillStyle = cg; ctx.fillRect(0, 0, cw, ch);
    // 斜向光柱：暖色主题=左上暖阳；冷色/异色主题（霜/沼/沙）换冷月光/金沙色，保持氛围一致
    const sc = SCENE.theme === 'frost' ? '196,224,255' : SCENE.theme === 'marsh' ? '255,196,150' : SCENE.theme === 'dunes' ? '255,224,150' : '255,238,190';
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const drop = ch * 0.42;
    for (let i = 0; i < 3; i++) {
      const x0 = cw * (0.06 + i * 0.12);
      const bw = cw * (0.05 - i * 0.008);
      const g2 = ctx.createLinearGradient(x0, 0, x0 + drop + bw, ch);
      g2.addColorStop(0, 'rgba(' + sc + ',' + (0.075 - i * 0.02).toFixed(3) + ')');
      g2.addColorStop(0.7, 'rgba(' + sc + ',.012)');
      g2.addColorStop(1, 'rgba(' + sc + ',0)');
      ctx.fillStyle = g2;
      ctx.beginPath();
      ctx.moveTo(x0, 0); ctx.lineTo(x0 + bw, 0);
      ctx.lineTo(x0 + bw + drop, ch); ctx.lineTo(x0 + drop, ch);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  // 云影精灵（构造期烘焙，避免每帧渐变；色调可按主题指定）
  _makeCloudSprite(color) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 256;
    const g = c.getContext('2d');
    if (!g) return c;
    const blobs = [[150, 120, 150, 80], [260, 100, 170, 95], [370, 130, 130, 70], [230, 150, 190, 70]];
    const col = color || 'rgba(24,44,34,0.85)';
    for (const b of blobs) {
      const grd = g.createRadialGradient(b[0], b[1], 0, b[0], b[1], b[2]);
      grd.addColorStop(0.55, col);
      grd.addColorStop(1, col.replace(/,[^,]+\)$/, ',0)'));
      g.save();
      g.translate(b[0], b[1]);
      g.scale(1, b[3] / b[2]);
      g.translate(-b[0], -b[1]);
      g.fillStyle = grd;
      g.beginPath(); g.arc(b[0], b[1], b[2], 0, TAU); g.fill();
      g.restore();
    }
    return c;
  }

  // ================= 基础绘制助手 =================

  rr(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  _line(ctx, x1, y1, x2, y2) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  _circ(ctx, x, y, r, fill, stroke, lw) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 2; ctx.stroke(); }
  }

  _ell(ctx, x, y, rx, ry, rot, fill, stroke, lw) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot || 0, 0, TAU);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 2; ctx.stroke(); }
  }

  _star(ctx, x, y, ro, ri, n) {
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = i * Math.PI / n - Math.PI / 2;
      const r = i % 2 ? ri : ro;
      const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  _darken(color, amt) {
    if (typeof color !== 'string' || color[0] !== '#') return color;
    const c = hexRgb(color);
    return 'rgb(' + Math.round(c[0] * (1 - amt)) + ',' + Math.round(c[1] * (1 - amt)) + ',' + Math.round(c[2] * (1 - amt)) + ')';
  }

  // ---------- 缓存精灵（构造期烘焙） ----------

  _initSprites() {
    for (const c of TOWER_DRAW_GLOW) this._glows.set(c, this._makeGlow(c));
    this._orbs.base = this._makeOrb(['#ffffff', '#e6f4ff', '#8ecbff', '#2c5f9e']);
    this._orbs.pyro = this._makeOrb(['#ffffff', '#fff1b8', '#ff9a3d', '#c0392b']);
    this._orbs.arcane = this._makeOrb(['#ffffff', '#f3e6ff', '#c77dff', '#5b2a86']);
  }

  _makeGlow(color) {
    const size = 64;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    if (!g) return c;
    const rgb = hexRgb(color);
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',0.95)');
    grd.addColorStop(0.45, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',0.45)');
    grd.addColorStop(1, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }

  _makeOrb(stops) {
    const size = 96;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    if (!g) return c;
    const grd = g.createRadialGradient(38, 36, 4, 48, 48, 46);
    grd.addColorStop(0, stops[0]);
    grd.addColorStop(0.3, stops[1]);
    grd.addColorStop(0.68, stops[2]);
    grd.addColorStop(1, stops[3]);
    g.fillStyle = grd;
    g.beginPath();
    g.arc(48, 48, 46, 0, TAU);
    g.fill();
    return c;
  }

  _glow(color) {
    let sp = this._glows.get(color);
    if (!sp) { sp = this._makeGlow(color); this._glows.set(color, sp); }
    return sp;
  }

  _glowAt(ctx, color, x, y, radius, alpha) {
    if (!(alpha > 0.002) || !(radius > 0.5)) return;
    const pa = ctx.globalAlpha;
    ctx.globalAlpha = Math.min(1, pa * alpha);
    ctx.drawImage(this._glow(color), x - radius, y - radius, radius * 2, radius * 2);
    ctx.globalAlpha = pa;
  }

  // 三层火焰舌（无渐变，纯色叠层）
  _flame(ctx, x, y, w, h, phase, alpha) {
    if (h <= 0.5) return;
    const pa = ctx.globalAlpha;
    const f = 0.82 + 0.18 * Math.sin(phase);
    const f2 = 0.8 + 0.2 * Math.sin(phase * 1.7 + 1.3);
    const tipX = x + Math.sin(phase * 0.8) * w * 0.35;
    ctx.globalAlpha = pa * alpha;
    ctx.fillStyle = '#ff8c42';
    ctx.beginPath();
    ctx.moveTo(x - w, y);
    ctx.quadraticCurveTo(x - w * 0.9, y - h * 0.55 * f, tipX, y - h * f);
    ctx.quadraticCurveTo(x + w * 0.9, y - h * 0.55 * f, x + w, y);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffd54f';
    ctx.beginPath();
    ctx.moveTo(x - w * 0.62, y);
    ctx.quadraticCurveTo(x - w * 0.5, y - h * 0.4 * f2, x + (tipX - x) * 0.6, y - h * 0.66 * f2);
    ctx.quadraticCurveTo(x + w * 0.55, y - h * 0.4 * f2, x + w * 0.62, y);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fff3b0';
    ctx.beginPath();
    ctx.moveTo(x - w * 0.3, y);
    ctx.quadraticCurveTo(x - w * 0.2, y - h * 0.28 * f, x + (tipX - x) * 0.3, y - h * 0.44 * f2);
    ctx.quadraticCurveTo(x + w * 0.25, y - h * 0.28 * f, x + w * 0.3, y);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = pa;
  }

  _pennant(ctx, x, y, len, h, color, time, phase, faster, freqMul) {
    const mo = this.motion;
    const f = (faster ? 1.5 : 1) * (freqMul || 1);
    const wave = Math.sin(time * 5 * f + phase) * 2 * mo;
    const wave2 = Math.sin(time * 5 * f + phase + 1.1) * 1.2 * mo;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len * 0.55, y + h * 0.35 + wave2);
    ctx.lineTo(x + len, y + h * 0.5 + wave);
    ctx.lineTo(x + len * 0.55, y + h * 0.75 + wave2);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.28)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len * 0.55, y + h * 0.35 + wave2);
    ctx.lineTo(x + len, y + h * 0.5 + wave);
    ctx.lineTo(x, y + h * 0.46);
    ctx.closePath();
    ctx.fill();
  }

  // ================= 静态层 =================

  _distPath(x, y) {
    let best = Infinity;
    for (const s of PATH.segs) {
      const dx = s.bx - s.ax, dy = s.by - s.ay;
      const l2 = s.len * s.len || 1;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / l2));
      const d = Math.hypot(x - (s.ax + dx * t), y - (s.ay + dy * t));
      if (d < best) best = d;
    }
    return best;
  }

  _inWater(x, y) {
    if (SPRING.on && Math.hypot(x * CELL - SPRING.x, y * CELL - SPRING.y) < 44) return true; // 泉池
    for (let i = 0; i < STREAM.length - 1; i++) {
      const ax = STREAM[i][0], ay = STREAM[i][1], bx = STREAM[i + 1][0], by = STREAM[i + 1][1];
      const dx = bx - ax, dy = by - ay;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
      if (Math.hypot(x - (ax + dx * t), y - (ay + dy * t)) < 0.25) return true;
    }
    if (POND.rx <= 0.01) return false;
    const px = (x - POND.x) / (POND.rx + 0.06), py = (y - POND.y) / (POND.ry + 0.05);
    return px * px + py * py < 1;
  }

  _inField(x, y, pad) {
    const p = pad == null ? 0.06 : pad;
    const hit = (f) => !f.empty && x > f.x0 - p && x < f.x1 + p && y > f.y0 - p && y < f.y1 + p;
    return hit(FIELD_WHEAT) || hit(FIELD_VEG) || hit(FIELD_PASTURE);
  }

  _inRect(x, y, r, pad) {
    return x > r.x0 - pad && x < r.x1 + pad && y > r.y0 - pad && y < r.y1 + pad;
  }

  canPlace(x, y, vis, tall, allowField) {
    if (x < 0.25 || x > COLS - 0.25 || y < 0.25 || y > ROWS - 0.25) return false;
    const pd = this._distPath(x, y);
    if (pd < (tall ? 1.25 : 1.0) + vis) return false;
    for (const s of SLOTS) {
      if (Math.hypot(s.x - x, s.y - y) < (tall ? 1.1 : 0.85) + vis * 0.5) return false;
    }
    for (const rp of this._rallyPts) {
      if (Math.hypot(rp.x - x, rp.y - y) < 0.9 + vis) return false;
    }
    if (this._inRect(x, y, SPAWN_RECT, 0.4 + vis) || this._inRect(x, y, BASE_RECT, 0.4 + vis)) return false;
    if (this._inWater(x, y)) return false;
    if (!allowField && this._inField(x, y, 0.05)) return false;
    return true;
  }

  drawStatic(ctx) {
    const S = { cw: this.w, ch: this.h, px: this.padX, py: this.padY };
    this._rallyPts = SLOTS.map((s) => nearestOnPath(PATH, s.x, s.y));
    const rRoad = mulberry32(20261215);
    // 0) 全幅草地底（沿地图范围定义渐变，整幅连续；色斑与日光覆盖整幅画面）
    this._bakeTerrainFull(ctx, rRoad, S);
    // 1) 地图内的田块 / 土丘 / 溪流与泉池 / 道路（世界坐标；溪流可自然越出地图矩形）
    ctx.save();
    ctx.translate(S.px, S.py);
    this._bakeFields(ctx, rRoad);
    this._bakeMounds(ctx, rRoad);
    this._bakeWater(ctx, rRoad);
    this._bakeRoad(ctx, rRoad);
    ctx.restore();
    // 2) 外围景观的远侧部分（北侧林带、左右林缘）：画在地图元素之下
    this._bakeOuterBackdrop(ctx, S);
    // 3) 地图主体装饰（沿用原有生成逻辑与随机序列，布局保持不变）
    ctx.save();
    ctx.translate(S.px, S.py);
    if (THEME_CUSTOM[SCENE.theme]) {
      // T17b-2b：新地形主题专属装饰分支（不依赖 customDecor 开关，主题键即生效）
      this._bakeDecorTheme(ctx);
      this._bakeDetailsTheme(ctx);
    } else if (SCENE.customDecor) {
      this._bakeDecorGeneric(ctx);
      this._bakeDetailsGeneric(ctx);
    } else {
      this._bakeDecor(ctx);
      this._bakeDetails(ctx);
    }
    // T29：生活化小景（篝火堆 / 木箱南瓜 / 酒桶 / 木栅 / 帐篷 / 灯柱）—— 全主题适用，独立随机流不扰动既有布局
    this._bakeStorySet(ctx);
    if (THEME_CUSTOM[SCENE.theme]) {
      this._bakeSpawnTheme(ctx);
      this._bakeBaseTheme(ctx, rRoad);
    } else {
      this._bakeSpawn(ctx);
      this._bakeBase(ctx, rRoad);
    }
    ctx.restore();
    // 4) 外围景观的近侧部分（南侧草甸 / 牧场、下缘前景）与统一氛围
    this._bakeOuterForeground(ctx, S);
    this._bakeAtmosphere(ctx, S);
  }

  // ---------- 草地底色 / 色斑 / 阳光晕（覆盖整幅场景，连续无接缝） ----------

  _bakeTerrainFull(ctx, rng, S) {
    const { cw, ch, px, py } = S;
    // 与原地图一致的草地渐变（锚定地图范围，延展区域沿同一渐变自然过渡）
    const th = MAP_THEMES[SCENE.theme] || MAP_THEMES.green;
    const g = ctx.createLinearGradient(px, py, px + W, py + H);
    g.addColorStop(0, th[0]);
    g.addColorStop(0.55, th[1]);
    g.addColorStop(1, th[2]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cw, ch);
    // 地图内明暗色斑（保持原有随机序列与相对位置，与旧版观感一致；明暗色相随主题）
    const tm = themeMeta();
    const cL = tm ? tm.tintL : 'rgba(255,255,205,.07)';
    const cD = tm ? tm.tintD : 'rgba(30,70,30,.08)';
    for (let i = 0; i < 18; i++) {
      const x = rng() * W, y = rng() * H;
      const rx = 90 + rng() * 130;
      const ry = rx * (0.45 + rng() * 0.5);
      const light = i % 2 === 0;
      const lg = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      lg.addColorStop(0, light ? cL : cD);
      lg.addColorStop(1, light ? cL.replace(/,[^,]+\)$/, ',0)') : cD.replace(/,[^,]+\)$/, ',0)'));
      ctx.save();
      ctx.translate(px + x, py + y);
      ctx.scale(rx, ry);
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    const sun = ctx.createRadialGradient(px, py, 0, px, py, 900);
    sun.addColorStop(0, tm ? tm.sun : 'rgba(255,240,180,.10)');
    sun.addColorStop(1, (tm ? tm.sun : 'rgba(255,240,180,.10)').replace(/,[^,]+\)$/, ',0)'));
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, cw, ch);
    // 全幅大尺度色斑（独立随机流：只做轻微明暗变化，统一各区域色调）
    const rngT = mulberry32(20261200 + (SCENE.seed % 997));
    const n = 14 + Math.round((cw * ch) / 150000);
    const cL2 = tm ? tm.tintL2 : 'rgba(255,252,214,.06)';
    const cD2 = tm ? tm.tintD2 : 'rgba(30,72,32,.07)';
    for (let i = 0; i < n; i++) {
      const x = rngT() * cw, y = rngT() * ch;
      const rx = 120 + rngT() * 150;
      const ry = rx * (0.5 + rngT() * 0.45);
      const light = i % 2 === 0;
      const lg = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      lg.addColorStop(0, light ? cL2 : cD2);
      lg.addColorStop(1, light ? cL2.replace(/,[^,]+\)$/, ',0)') : cD2.replace(/,[^,]+\)$/, ',0)'));
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(rx, ry);
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  // ---------- 田块 ----------

  _fieldBase(ctx, f, color, rng) {
    const x0 = f.x0 * CELL, y0 = f.y0 * CELL, w = (f.x1 - f.x0) * CELL, h = (f.y1 - f.y0) * CELL;
    ctx.fillStyle = color;
    ctx.fillRect(x0, y0, w, h);
    // 锯齿草边过渡
    ctx.strokeStyle = 'rgba(111,162,90,.85)'; ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = x0; x <= x0 + w; x += 7) {
      const hh = 3 + rng() * 5;
      ctx.moveTo(x, y0);
      ctx.lineTo(x + 3, y0 - hh);
      ctx.moveTo(x, y0 + h);
      ctx.lineTo(x + 3, y0 + h + hh);
    }
    for (let y = y0; y <= y0 + h; y += 7) {
      const ww = 3 + rng() * 5;
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 - ww, y + 3);
      ctx.moveTo(x0 + w, y);
      ctx.lineTo(x0 + w + ww, y + 3);
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.08)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 1, y0 + 1, w - 2, h - 2);
  }

  _bakeFields(ctx, rng) {
    // 麦田
    if (!FIELD_WHEAT.empty) {
    this._fieldBase(ctx, FIELD_WHEAT, '#e8c15e', rng);
    {
      const x0 = FIELD_WHEAT.x0 * CELL, x1 = FIELD_WHEAT.x1 * CELL;
      const y0 = FIELD_WHEAT.y0 * CELL, y1 = FIELD_WHEAT.y1 * CELL;
      for (let x = x0 + 5; x < x1 - 2; x += 11) {
        ctx.strokeStyle = '#a87c4c'; ctx.lineWidth = 3;
        this._line(ctx, x, y0 + 3, x, y1 - 3);
        ctx.strokeStyle = '#ffe9a6'; ctx.lineWidth = 2;
        this._line(ctx, x + 4, y0 + 4, x + 4, y1 - 4);
      }
      // 圆捆 2 处
      for (const bp of [[5.6, 4.2], [7.9, 3.95]]) {
        const px = bp[0] * CELL, py = bp[1] * CELL;
        this._ell(ctx, px + 3, py + 5, 11, 5, 0, 'rgba(60,40,20,.18)');
        this._circ(ctx, px, py, 9, '#f6dc8c', '#a07838', 2);
        ctx.strokeStyle = '#a07838'; ctx.lineWidth = 1.5;
        this._line(ctx, px - 8, py - 1, px + 8, py - 1);
        this._line(ctx, px - 5, py - 6, px - 5, py + 6);
      }
    }
    }
    // 菜畦
    if (!FIELD_VEG.empty) {
    this._fieldBase(ctx, FIELD_VEG, '#b7d470', rng);
    {
      const x0 = FIELD_VEG.x0 * CELL, x1 = FIELD_VEG.x1 * CELL;
      const y0 = FIELD_VEG.y0 * CELL, y1 = FIELD_VEG.y1 * CELL;
      for (let y = y0 + 6; y < y1 - 2; y += 9) {
        ctx.strokeStyle = '#8fb454'; ctx.lineWidth = 2.5;
        this._line(ctx, x0 + 4, y, x1 - 4, y);
      }
      ctx.fillStyle = 'rgba(63,125,58,.55)';
      for (let i = 0; i < 46; i++) {
        const px = x0 + 6 + rng() * (x1 - x0 - 12);
        const py = y0 + 6 + rng() * (y1 - y0 - 12);
        ctx.beginPath(); ctx.arc(px, py, 1.4 + rng() * 1.2, 0, TAU); ctx.fill();
      }
      // 垄上菜苗（两片叶 + 短茎）
      for (let i = 0; i < 26; i++) {
        const px = x0 + 8 + rng() * (x1 - x0 - 16);
        const py = y0 + 8 + rng() * (y1 - y0 - 14);
        ctx.fillStyle = '#4f8f3e';
        ctx.beginPath();
        ctx.ellipse(px - 2, py - 2, 2.6, 1.3, -0.7, 0, TAU);
        ctx.ellipse(px + 2, py - 2, 2.6, 1.3, 0.7, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = '#3f7d3a'; ctx.lineWidth = 1;
        this._line(ctx, px, py, px, py - 4);
      }
    }
    }
    // 牧草田
    if (!FIELD_PASTURE.empty) {
    this._fieldBase(ctx, FIELD_PASTURE, '#a8cc7c', rng);
    {
      const x0 = FIELD_PASTURE.x0 * CELL, x1 = FIELD_PASTURE.x1 * CELL;
      const y0 = FIELD_PASTURE.y0 * CELL, y1 = FIELD_PASTURE.y1 * CELL;
      ctx.save();
      ctx.beginPath(); ctx.rect(x0 + 2, y0 + 2, x1 - x0 - 4, y1 - y0 - 4); ctx.clip();
      for (let x = x0; x < x1; x += 28) {
        ctx.fillStyle = '#c9de8a';
        ctx.fillRect(x, y0, 14, y1 - y0);
      }
      ctx.restore();
    }
    }
  }

  // ---------- 缓坡 / 土丘 ----------

  _bakeMounds(ctx, rng) {
    if (!SCENE.mounds || !SCENE.mounds.length) return;
    const th = SCENE.theme;
    // T17b-2b：雪丘（柔和雪包高光）/ 沙丘链（沙脊明暗两面+风纹）/ 泥丘（暗色湿泥包）
    if (th === 'frost' || th === 'dunes' || th === 'marsh') {
      const mound = (cx, cy, rx, ry) => {
        if (th === 'frost') {
          ctx.strokeStyle = 'rgba(90,120,150,.22)'; ctx.lineWidth = 12;
          ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0.12 * Math.PI, 0.88 * Math.PI); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 9;
          ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.94, ry * 0.9, 0, 1.08 * Math.PI, 1.86 * Math.PI); ctx.stroke();
          ctx.strokeStyle = 'rgba(150,178,205,.25)'; ctx.lineWidth = 5;
          ctx.beginPath(); ctx.ellipse(cx, cy + ry * 0.18, rx * 0.72, ry * 0.62, 0, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,.85)';
          for (let i = 0; i < 4; i++) {
            const a = -0.5 + i * 0.32 + (rng() - 0.5) * 0.16;
            ctx.beginPath();
            ctx.ellipse(cx + Math.cos(a) * rx * 0.6, cy + Math.sin(a) * ry * 0.6, 3 + rng() * 3, 1.6 + rng() * 1.6, 0.2, 0, TAU);
            ctx.fill();
          }
        } else if (th === 'dunes') {
          ctx.strokeStyle = 'rgba(140,100,50,.30)'; ctx.lineWidth = 11;
          ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0.12 * Math.PI, 0.88 * Math.PI); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,240,200,.55)'; ctx.lineWidth = 8;
          ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.94, ry * 0.9, 0, 1.08 * Math.PI, 1.86 * Math.PI); ctx.stroke();
          // 风纹：三条顺丘面弧线
          ctx.strokeStyle = 'rgba(160,120,60,.42)'; ctx.lineWidth = 1.5;
          for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.ellipse(cx, cy + ry * (0.1 + i * 0.22), rx * (0.82 - i * 0.2), ry * (0.7 - i * 0.16), 0, 0.18 * Math.PI, 0.7 * Math.PI);
            ctx.stroke();
          }
        } else {
          ctx.strokeStyle = 'rgba(40,20,16,.28)'; ctx.lineWidth = 12;
          ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0.12 * Math.PI, 0.88 * Math.PI); ctx.stroke();
          ctx.strokeStyle = 'rgba(150,100,80,.28)'; ctx.lineWidth = 9;
          ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.94, ry * 0.9, 0, 1.08 * Math.PI, 1.86 * Math.PI); ctx.stroke();
          ctx.strokeStyle = 'rgba(58,44,26,.5)'; ctx.lineWidth = 2;
          for (let i = 0; i < 4; i++) {
            const a = -0.6 + i * 0.4 + (rng() - 0.5) * 0.2;
            const px = cx + Math.cos(a) * rx * 0.62, py = cy + Math.sin(a) * ry * 0.62;
            ctx.beginPath();
            ctx.moveTo(px - 3, py); ctx.lineTo(px - 1, py - 6 - rng() * 3);
            ctx.moveTo(px + 3, py); ctx.lineTo(px + 4, py - 5 - rng() * 3);
            ctx.stroke();
          }
        }
      };
      for (const m of SCENE.mounds) mound(m[0], m[1], m[2], m[3]);
      return;
    }
    const mound = (cx, cy, rx, ry) => {
      ctx.strokeStyle = 'rgba(40,70,35,.18)'; ctx.lineWidth = 12;
      ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0.12 * Math.PI, 0.88 * Math.PI); ctx.stroke();
      ctx.strokeStyle = 'rgba(220,240,180,.22)'; ctx.lineWidth = 9;
      ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.94, ry * 0.9, 0, 1.08 * Math.PI, 1.86 * Math.PI); ctx.stroke();
      ctx.strokeStyle = 'rgba(196,170,88,.7)'; ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const a = -0.6 + i * 0.4 + (rng() - 0.5) * 0.2;
        const px = cx + Math.cos(a) * rx * 0.62, py = cy + Math.sin(a) * ry * 0.62;
        ctx.beginPath();
        ctx.moveTo(px - 3, py); ctx.lineTo(px - 1, py - 6 - rng() * 3);
        ctx.moveTo(px + 3, py); ctx.lineTo(px + 4, py - 5 - rng() * 3);
        ctx.stroke();
      }
    };
    for (const m of SCENE.mounds) mound(m[0], m[1], m[2], m[3]);
  }

  // ---------- 小溪 + 池塘 + 木桥（按当前地图场景可选元素绘制） ----------

  _bakeWater(ctx, rng) {
    const hasStream = STREAM.length > 1;
    const hasSpring = !!SPRING.on;
    const pal = waterPal();
    const th = SCENE.theme;
    // 溪流自泉池中心起笔（仅当该地图有泉池时跳过原 STREAM[0]）
    const sPx = hasSpring
      ? [[SPRING.x, SPRING.y]].concat(STREAM.slice(1).map((p) => [p[0] * CELL, p[1] * CELL]))
      : STREAM.map((p) => [p[0] * CELL, p[1] * CELL]);
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(sPx[0][0], sPx[0][1]);
      for (let i = 1; i < sPx.length - 1; i++) {
        const mx = (sPx[i][0] + sPx[i + 1][0]) / 2, my = (sPx[i][1] + sPx[i + 1][1]) / 2;
        ctx.quadraticCurveTo(sPx[i][0], sPx[i][1], mx, my);
      }
      ctx.lineTo(sPx[sPx.length - 1][0], sPx[sPx.length - 1][1]);
    };
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    // 池塘（可选；水色随主题：冰湖 / 浊水潭 / 绿洲水潭）
    if (POND.rx > 0.01) {
      const px = POND.x * CELL, py = POND.y * CELL;
      const prx = POND.rx * CELL, pry = POND.ry * CELL;
      this._ell(ctx, px, py, prx + 10, pry + 10, 0, pal.bank);
      this._ell(ctx, px, py, prx, pry, 0, pal.water);
      this._ell(ctx, px + 4, py + 3, prx * 0.55, pry * 0.48, 0, pal.deep);
      ctx.strokeStyle = pal.glint; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.ellipse(px - prx * 0.28, py - pry * 0.28, prx * 0.36, pry * 0.28, -0.25, Math.PI * 1.05, Math.PI * 1.72); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(px + prx * 0.32, py + pry * 0.12, prx * 0.22, pry * 0.16, 0.1, Math.PI * 1.05, Math.PI * 1.65); ctx.stroke();
      if (th === 'frost') {
        // 冰湖：湖面冰纹 + 岸边积雪圈
        ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 1.4;
        const crackSeeds = mulberry32(20261231);
        for (let i = 0; i < 4; i++) {
          const cx0 = px + (crackSeeds() - 0.5) * prx * 1.1, cy0 = py + (crackSeeds() - 0.5) * pry * 1.1;
          ctx.beginPath();
          ctx.moveTo(cx0, cy0);
          for (let k = 0; k < 3; k++) {
            ctx.lineTo(cx0 + (crackSeeds() - 0.5) * prx * 0.7, cy0 + (crackSeeds() - 0.5) * pry * 0.8);
          }
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(px, py, prx + 6, pry + 6, 0, 0, TAU); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,.8)';
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU + 0.3;
          ctx.beginPath();
          ctx.ellipse(px + Math.cos(a) * (prx + 12), py + Math.sin(a) * (pry + 12), 4 + (i % 3) * 2, 2.4 + (i % 2) * 1.4, a, 0, TAU);
          ctx.fill();
        }
      } else if (th === 'marsh') {
        // 浊水潭：浑浊死水 + 气泡圈 + 油膜高光
        ctx.fillStyle = 'rgba(200,215,190,.14)';
        ctx.beginPath(); ctx.ellipse(px - prx * 0.2, py - pry * 0.15, prx * 0.55, pry * 0.4, 0.3, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(220,232,208,.4)'; ctx.lineWidth = 1.4;
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * TAU + 0.6;
          const bx = px + Math.cos(a) * prx * 0.5, by = py + Math.sin(a) * pry * 0.5;
          const br = 2.4 + (i % 3) * 1.4;
          ctx.beginPath(); ctx.arc(bx, by, br, 0, TAU); ctx.stroke();
          ctx.fillStyle = 'rgba(220,232,208,.35)';
          ctx.beginPath(); ctx.arc(bx - br * 0.3, by - br * 0.3, br * 0.4, 0, TAU); ctx.fill();
        }
      } else if (th === 'dunes') {
        // 绿洲：水潭 + 棕榈 ×2 + 草圈
        ctx.strokeStyle = '#4f8a6a'; ctx.lineWidth = 2;
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * TAU;
          const gx = px + Math.cos(a) * (prx + 14), gy = py + Math.sin(a) * (pry + 14);
          ctx.beginPath();
          ctx.moveTo(gx, gy); ctx.lineTo(gx + 2, gy - 8 - (i % 3) * 3);
          ctx.moveTo(gx, gy); ctx.lineTo(gx - 3, gy - 6 - (i % 2) * 4);
          ctx.stroke();
        }
        this._drawPalm(ctx, px - prx - 24, py - pry * 0.4, 1.0, 0.4);
        this._drawPalm(ctx, px + prx * 0.35, py + pry + 14, 0.9, 0.8);
      }
    }
    // 泉池岸边（与溪流岸同色，先铺岸再叠水面，使池与溪连成同一水体）
    if (hasSpring) this._ell(ctx, SPRING.x, SPRING.y, 39, 27, 0.72, pal.bank);
    if (hasStream) {
      if (th === 'frost') {
        // 融雪溪：岸冰缘（先铺冰裙再压岸线）
        trace(); ctx.strokeStyle = 'rgba(235,246,253,.6)'; ctx.lineWidth = 32; ctx.stroke();
      }
      trace(); ctx.strokeStyle = pal.bank; ctx.lineWidth = 26; ctx.stroke();
      trace(); ctx.strokeStyle = pal.water; ctx.lineWidth = 18; ctx.stroke();
      trace(); ctx.strokeStyle = pal.deep; ctx.lineWidth = 6; ctx.stroke();
      if (th === 'marsh') {
        // 赤水溪：暗色水面油光
        trace(); ctx.strokeStyle = 'rgba(46,16,14,.28)'; ctx.lineWidth = 9; ctx.stroke();
      }
    }
    if (hasSpring) {
      this._ell(ctx, SPRING.x, SPRING.y, 32, 20, 0.72, '#6fb6c9');
      this._ell(ctx, SPRING.x + 3, SPRING.y + 2, 16, 8, 0.72, '#3f7f99');
      ctx.strokeStyle = 'rgba(234,247,247,.7)'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.ellipse(SPRING.x - 7, SPRING.y - 6, 15, 6, 0.72, Math.PI * 1.02, Math.PI * 1.78); ctx.stroke();
      for (const st of [[-33, -7, 5.5], [-23, 13, 4.6], [9, 21, 5], [33, 8, 4.2], [-7, -19, 4.4]]) {
        this._ell(ctx, SPRING.x + st[0], SPRING.y + st[1], st[2], st[2] * 0.64, 0.3, '#a9a59b', 'rgba(58,44,26,.6)', 1.5);
        this._ell(ctx, SPRING.x + st[0] - 1.2, SPRING.y + st[1] - 1, st[2] * 0.5, st[2] * 0.26, 0.3, 'rgba(255,255,255,.28)');
      }
      ctx.strokeStyle = '#5d8f4b'; ctx.lineWidth = 2;
      for (const rd of [[-31, 3], [27, -11], [15, 24]]) {
        const cx = SPRING.x + rd[0], cy = SPRING.y + rd[1];
        ctx.beginPath();
        for (let k = -2; k <= 2; k++) {
          ctx.moveTo(cx + k * 2.4, cy);
          ctx.lineTo(cx + k * 3.0, cy - 13 - Math.abs(k % 2) * 5);
        }
        ctx.stroke();
        ctx.fillStyle = '#6b4726';
        for (let k = -1; k <= 1; k += 2) {
          ctx.beginPath();
          ctx.ellipse(cx + k * 3.0, cy - 15 - (k === 1 ? 4 : 0), 1.9, 4.6, 0, 0, TAU);
          ctx.fill();
        }
      }
    }
    if (hasStream) {
      // 水纹亮弧（按 STREAM 定义）
      const glints = [[0.08, 3.9], [0.24, 4.0], [0.42, 5.7], [0.58, 6.5], [0.74, 4.6], [0.9, 4.4]];
      for (const gl of glints) {
        const fi = gl[0] * (STREAM.length - 1);
        const i0 = Math.floor(fi), f = fi - i0;
        const a2 = STREAM[i0], b2 = STREAM[Math.min(STREAM.length - 1, i0 + 1)];
        const gx = lerp(a2[0], b2[0], f) * CELL, gy = lerp(a2[1], b2[1], f) * CELL;
        const ang = Math.atan2(b2[1] - a2[1], b2[0] - a2[0]);
        ctx.strokeStyle = pal.glint; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.ellipse(gx, gy, gl[1], gl[1] * 0.36, ang, Math.PI * 1.02, Math.PI * 1.8); ctx.stroke();
      }
      if (!THEME_CUSTOM[th]) {
        // 岸边石板 4（经典溪流固定点缀；新主题溪流走相对取点，见下方分支）
        for (const st of [[12.35, 4.02, 6.5], [13.3, 5.85, 5.5], [17.1, 7.75, 7], [20.6, 7.25, 5.8]]) {
          this._ell(ctx, st[0] * CELL, st[1] * CELL, st[2], st[2] * 0.62, 0.2, '#a9a59b', 'rgba(58,44,26,.6)', 1.6);
          this._ell(ctx, st[0] * CELL - 1.5, st[1] * CELL - 1, st[2] * 0.5, st[2] * 0.25, 0.2, 'rgba(255,255,255,.28)');
        }
        // 芦苇 4 簇
        ctx.strokeStyle = '#5d8f4b'; ctx.lineWidth = 2;
        for (const rd of [[11.45, 4.55], [13.05, 5.05], [15.4, 7.0], [22.0, 7.35]]) {
          const cx = rd[0] * CELL, cy = rd[1] * CELL;
          ctx.beginPath();
          for (let k = -2; k <= 2; k++) {
            ctx.moveTo(cx + k * 2.5, cy);
            ctx.lineTo(cx + k * 3.2, cy - 15 - Math.abs(k % 2) * 6);
          }
          ctx.stroke();
          ctx.fillStyle = '#6b4726';
          for (let k = -1; k <= 1; k += 2) {
            ctx.beginPath();
            ctx.ellipse(cx + k * 3.2, cy - 17 - (k === 1 ? 5 : 0), 2, 5, 0, 0, TAU);
            ctx.fill();
          }
        }
      } else if (th === 'frost') {
        // 融雪溪：岸雪堆点（沿 STREAM 相对取点）
        ctx.fillStyle = 'rgba(255,255,255,.85)';
        for (let i = 0; i < 10; i++) {
          const fi = (0.06 + i * 0.095) * (STREAM.length - 1);
          const i0 = Math.floor(fi), f = fi - i0;
          const a2 = STREAM[i0], b2 = STREAM[Math.min(STREAM.length - 1, i0 + 1)];
          const dxs = b2[0] - a2[0], dys = b2[1] - a2[1];
          const dl = Math.hypot(dxs, dys) || 1;
          const side = i % 2 ? 1 : -1;
          const sx = lerp(a2[0], b2[0], f) - (dys / dl) * side * 0.3;
          const sy = lerp(a2[1], b2[1], f) + (dxs / dl) * side * 0.3;
          ctx.beginPath();
          ctx.ellipse(sx * CELL, sy * CELL, 5 + (i % 3) * 2.5, 2.6 + (i % 2) * 1.6, 0.2, 0, TAU);
          ctx.fill();
        }
      } else if (th === 'marsh') {
        // 赤水溪：暗红湿生芦苇（相对取点）
        ctx.strokeStyle = '#4a6a5e'; ctx.lineWidth = 2;
        for (let i = 0; i < 4; i++) {
          const fi = (0.14 + i * 0.24) * (STREAM.length - 1);
          const i0 = Math.floor(fi), f = fi - i0;
          const a2 = STREAM[i0], b2 = STREAM[Math.min(STREAM.length - 1, i0 + 1)];
          const dxs = b2[0] - a2[0], dys = b2[1] - a2[1];
          const dl = Math.hypot(dxs, dys) || 1;
          const side = i % 2 ? 1 : -1;
          const cx = (lerp(a2[0], b2[0], f) - (dys / dl) * side * 0.32) * CELL;
          const cy = (lerp(a2[1], b2[1], f) + (dxs / dl) * side * 0.32) * CELL;
          ctx.beginPath();
          for (let k = -2; k <= 2; k++) {
            ctx.moveTo(cx + k * 2.5, cy);
            ctx.lineTo(cx + k * 3.2, cy - 15 - Math.abs(k % 2) * 6);
          }
          ctx.stroke();
          ctx.fillStyle = '#6b4726';
          for (let k = -1; k <= 1; k += 2) {
            ctx.beginPath();
            ctx.ellipse(cx + k * 3.2, cy - 17 - (k === 1 ? 5 : 0), 2, 5, 0, 0, TAU);
            ctx.fill();
          }
        }
      }
    }
    // 小木桥（可选；红沼泽走专属木栈桥画法，在主题装饰层绘制）
    if (BRIDGE.on && th !== 'marsh') {
      const bx = BRIDGE.x * CELL, by = BRIDGE.y * CELL;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(BRIDGE.ang);
      ctx.fillStyle = 'rgba(40,28,14,.25)';
      this.rr(ctx, -18, -6, 34, 16, 2); ctx.fill();
      ctx.fillStyle = '#c08a52'; ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 2;
      this.rr(ctx, -17, -8, 34, 16, 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 1.5;
      for (let k = -12; k <= 12; k += 8) this._line(ctx, k, -7, k, 7);
      ctx.fillStyle = '#9a6b3a'; ctx.strokeStyle = '#40271a'; ctx.lineWidth = 1.5;
      this.rr(ctx, -17, -12, 34, 4, 2); ctx.fill(); ctx.stroke();
      this.rr(ctx, -17, 8, 34, 4, 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  // ---------- 路面（烘焙） ----------

  _tracePath(ctx, dx, dy) {
    const pts = PATH.points;
    ctx.beginPath();
    ctx.moveTo(pts[0].x * CELL + dx, pts[0].y * CELL + dy);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x * CELL + dx, pts[i].y * CELL + dy);
  }

  _strokePath(ctx, dx, dy, style, lw) {
    ctx.strokeStyle = style; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    this._tracePath(ctx, dx, dy);
    ctx.stroke();
  }

  _strokeOffsetPath(ctx, offPx, jitterPx, style, lw, periodCells, rng) {
    const pts = PATH.points;
    ctx.strokeStyle = style; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let tx = b.x - a.x, ty = b.y - a.y;
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      const nx = -ty, ny = tx;
      let off = offPx;
      if (jitterPx) off += jitterPx * Math.sin((i * 0.2 / (periodCells || 1.2)) * TAU);
      if (rng && jitterPx) off += (rng() - 0.5) * 0.4;
      const x = pts[i].x * CELL + nx * off, y = pts[i].y * CELL + ny * off;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  _strokeSection(ctx, d0, d1, style, lw) {
    const pts = PATH.points;
    const i0 = Math.max(0, Math.floor(d0 / 0.2));
    const i1 = Math.min(pts.length - 1, Math.ceil(d1 / 0.2));
    ctx.strokeStyle = style; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) {
      const x = pts[i].x * CELL, y = pts[i].y * CELL;
      if (i === i0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  _bakeRoad(ctx, rng) {
    const pts = PATH.points;
    const N = pts.length;
    const th = SCENE.theme;
    // T17b-2b：路面风格随主题（雪中土路 / 湿泥路 / 沙路 / 经典土路）
    const P = th === 'frost' ? {
      shadow: 'rgba(60,70,90,.20)', shoulder: '#5c4c3e', road0: '#8f7a66', road1: '#98826c',
      band: 'rgba(200,215,230,.20)', rut: 'rgba(90,74,60,.55)', rutSnow: 'rgba(225,238,248,.38)',
      center: 'rgba(210,222,235,.22)', dark: 'rgba(40,50,64,.14)',
      pudFill: '#bfe0ea', pudEdge: '#8fb6c4', pudHi: 'rgba(240,252,255,.6)',
      fleckA: 'rgba(240,248,255,.55)', fleckB: 'rgba(196,214,232,.45)',
      fringe: ['#a8b8c8', '#c8d8e6', '#8fa2b4'], fringeSkip: 0.5,
    } : th === 'marsh' ? {
      shadow: 'rgba(30,16,12,.25)', shoulder: '#3f2c20', road0: '#5c4230', road1: '#664a34',
      band: 'rgba(200,210,190,.12)', rut: 'rgba(58,42,30,.55)', rutSnow: null,
      center: 'rgba(180,190,170,.14)', dark: 'rgba(30,16,10,.16)',
      pudFill: '#6a7a62', pudEdge: '#46543f', pudHi: 'rgba(220,232,208,.5)',
      fleckA: 'rgba(60,40,30,.32)', fleckB: 'rgba(120,90,70,.32)',
      fringe: ['#5a6e46', '#6e4638', '#46603e'], fringeSkip: 0.25,
    } : th === 'dunes' ? {
      shadow: 'rgba(120,90,40,.20)', shoulder: '#b8955c', road0: '#ecd29a', road1: '#e4c68c',
      band: 'rgba(255,240,200,.30)', rut: 'rgba(176,140,80,.5)', rutSnow: null,
      center: 'rgba(255,238,196,.30)', dark: 'rgba(150,110,55,.12)',
      pudFill: null, pudEdge: null, pudHi: null,
      fleckA: 'rgba(200,170,110,.35)', fleckB: 'rgba(240,220,170,.35)',
      fringe: ['#c9a86a', '#b08050', '#d4b478'], fringeSkip: 0.3,
    } : {
      shadow: 'rgba(40,50,25,.22)', shoulder: '#8a6540', road0: '#c9a273', road1: '#d2ac78',
      band: 'rgba(243,221,176,.28)', rut: 'rgba(169,127,82,.55)', rutSnow: null,
      center: 'rgba(226,194,144,.35)', dark: 'rgba(124,91,54,.16)',
      pudFill: '#9cc7cf', pudEdge: '#5f8a94', pudHi: 'rgba(234,247,247,.6)',
      fleckA: 'rgba(168,154,130,.3)', fleckB: 'rgba(243,221,176,.3)',
      fringe: ['#6fa25a', '#8fbf70', '#5d8f4b'], fringeSkip: 0,
    };
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // 路影
    this._strokePath(ctx, 4, 6, P.shadow, 60);
    // 路肩土
    this._strokePath(ctx, 0, 0, P.shoulder, 58);
    // 路面
    const sg = ctx.createLinearGradient(0, 0, W, H);
    sg.addColorStop(0, P.road0);
    sg.addColorStop(1, P.road1);
    ctx.strokeStyle = sg; ctx.lineWidth = 46;
    this._tracePath(ctx, 0, 0); ctx.stroke();
    // 亮带（沿左法线偏 −6px）
    this._strokeOffsetPath(ctx, -6, 0, P.band, 18);
    // 双车辙 ±10px（1.2 格周期 ±1.5px 横向抖动）
    this._strokeOffsetPath(ctx, 10, 1.5, P.rut, 6, 1.2, rng);
    this._strokeOffsetPath(ctx, -10, 1.5, P.rut, 6, 1.2, rng);
    if (P.rutSnow) {
      // 雪岭：车辙积雪（压在深色车辙上的冰白色细线）
      this._strokeOffsetPath(ctx, 10, 1.5, P.rutSnow, 3, 1.2, rng);
      this._strokeOffsetPath(ctx, -10, 1.5, P.rutSnow, 3, 1.2, rng);
    }
    if (th === 'dunes') {
      // 黄沙古道：两侧风积沙棱
      this._strokeOffsetPath(ctx, 30, 2.5, 'rgba(186,146,86,.4)', 3, 1.6, rng);
      this._strokeOffsetPath(ctx, -30, 2.5, 'rgba(186,146,86,.4)', 3, 1.6, rng);
    }
    // 两辙之间亮带
    this._strokeOffsetPath(ctx, 0, 0, P.center, 9);
    // 局部加深：每 3–4 格一段
    let d = 2 + rng() * 1.5;
    while (d < PATH.length - 2.5) {
      const len = 1.4 + rng() * 0.6;
      this._strokeSection(ctx, d, d + len, P.dark, 40);
      this._strokeSection(ctx, d + 0.2, d + len - 0.2, P.dark, 28);
      d += len + 1.6 + rng() * 1.2;
    }
    if (th === 'marsh') {
      // 红沼泽：湿泥路面水光反光段
      let wd = 1 + rng() * 1.5;
      while (wd < PATH.length - 1.5) {
        this._strokeSection(ctx, wd, wd + 0.7, 'rgba(190,218,206,.13)', 26);
        wd += 2.4 + rng() * 1.6;
      }
    }
    // 水洼 6 处（黄沙古道无水洼）
    if (P.pudFill) {
      for (const pd of [8.6, 21.5, 34.5, 47.5, 61.0, 77.0]) {
        const dd = pd + (rng() - 0.5) * 2;
        const p = posAtDist(PATH, dd);
        const p2 = posAtDist(PATH, dd + 0.2);
        const ang = Math.atan2(p2.y - p.y, p2.x - p.x);
        const cx = p.x * CELL, cy = p.y * CELL;
        const rx = 9 + rng() * 5, ry = 4 + rng() * 2;
        ctx.fillStyle = P.road0;
        ctx.beginPath(); ctx.ellipse(cx, cy, rx + 4.5, ry + 3.8, ang, 0, TAU); ctx.fill();
        ctx.fillStyle = P.pudFill; ctx.strokeStyle = P.pudEdge; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, ang, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = P.pudHi; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.62, ry * 0.55, ang, Math.PI * 0.95, Math.PI * 1.75); ctx.stroke();
      }
    }
    // 碎石 / 泥点 / 雪斑
    for (let d2 = 0.4; d2 < PATH.length; d2 += 0.35) {
      const fi = d2 / 0.2;
      const i0 = Math.floor(fi);
      if (i0 + 1 >= N) break;
      const f = fi - i0;
      const px = lerp(pts[i0].x, pts[i0 + 1].x, f) * CELL;
      const py = lerp(pts[i0].y, pts[i0 + 1].y, f) * CELL;
      let tx = pts[i0 + 1].x - pts[i0].x, ty = pts[i0 + 1].y - pts[i0].y;
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      const nx = -ty, ny = tx;
      const cnt = 1 + (rng() > 0.5 ? 1 : 0);
      for (let k = 0; k < cnt; k++) {
        const offPx = rng() < 0.55
          ? (rng() < 0.5 ? 10 : -10) + (rng() - 0.5) * 5
          : (rng() - 0.5) * 16;
        const x = px + nx * offPx, y = py + ny * offPx;
        ctx.fillStyle = rng() > 0.5 ? P.fleckA : P.fleckB;
        ctx.beginPath();
        ctx.ellipse(x, y, 1.5 + rng() * 2.5, 1 + rng() * 1.4, rng() * 3, 0, TAU);
        ctx.fill();
      }
    }
    // 路边参差（每 0.12 格一簇，两侧；每 2–3 格留 0.3 格缺口；雪原稀疏留白）
    const gaps = [];
    let gd = 1.2;
    while (gd < PATH.length) {
      const gl = 2.2 + rng() * 0.8;
      gaps.push([gd, gd + 0.3]);
      gd += gl;
    }
    let gi = 0;
    const fringeCols = P.fringe;
    for (let fi = 0.2; fi < N - 1; fi += 0.6) {
      if (P.fringeSkip && rng() < P.fringeSkip) continue;
      const i0 = Math.floor(fi), f = fi - i0;
      if (i0 + 1 >= N) break;
      const px = lerp(pts[i0].x, pts[i0 + 1].x, f) * CELL;
      const py = lerp(pts[i0].y, pts[i0 + 1].y, f) * CELL;
      let tx = pts[i0 + 1].x - pts[i0].x, ty = pts[i0 + 1].y - pts[i0].y;
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      const nx = -ty, ny = tx;
      const dG = fi * 0.2;
      while (gi < gaps.length && dG > gaps[gi][1]) gi++;
      if (gi < gaps.length && dG >= gaps[gi][0] && dG <= gaps[gi][1]) continue;
      const halfW = 23 + 4 * Math.sin(dG * 1.3) + (rng() - 0.5) * 4;
      for (let s = 0; s < 2; s++) {
        const side = s === 0 ? 1 : -1;
        ctx.strokeStyle = fringeCols[Math.floor(rng() * 3)];
        ctx.lineWidth = 1.8;
        const bx = px + nx * side * (halfW + 2), by = py + ny * side * (halfW + 2);
        const inlen = rng() * 6;
        const h = (th === 'dunes' ? 4 + rng() * 4 : 6 + rng() * 6);
        const ix = -nx * side, iy = -ny * side;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + ix * (inlen + 2), by + iy * (inlen + 2) - h);
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + ix * (inlen * 0.5 + 1) - iy * 3, by + iy * (inlen * 0.5 + 1) + ix * 3 - h * 0.8);
        ctx.stroke();
      }
    }
  }

  // ---------- 装饰放置 ----------

  _place(list, kind, nx, ny, vis, tall, extra, allowField) {
    const dr = this._dr;
    for (let k = 0; k < 220; k++) {
      let x, y;
      if (k === 0) { x = nx; y = ny; }
      else {
        const R = Math.min(5.5, 0.3 + 0.11 * k);
        const a = dr() * TAU;
        const rr = Math.sqrt(dr()) * R;
        x = nx + Math.cos(a) * rr;
        y = ny + Math.sin(a) * rr;
      }
      if (this.canPlace(x, y, vis, tall, !!allowField)) {
        list.push({ kind, x, y, s: extra, seed: dr() });
        return true;
      }
    }
    if (this._missed) this._missed.push(kind);
    return false;
  }

  _bakeDecor(ctx) {
    this._dr = mulberry32(20261216);
    this._missed = [];
    const T = { trees: [], bushes: [], hays: [], fences: [], flowers: [], mushrooms: [], stumps: [], rocks: [] };

    // 阔叶树 15
    const treeHint = [
      [0.9, 0.8], [2.4, 0.7], [7.2, 0.9], [12.6, 0.8], [19.0, 0.9],
      [25.0, 0.7], [30.0, 0.8], [30.5, 2.0], [30.4, 5.6], [30.8, 7.6],
      [0.8, 5.2], [2.2, 6.9], [7.6, 7.2], [10.6, 7.7], [18.2, 8.15],
    ];
    for (let i = 0; i < treeHint.length; i++) {
      const s = 0.85 + this._dr() * 0.45;
      this._place(T.trees, 'tree', treeHint[i][0], treeHint[i][1], 0.4 * s, true, s);
    }
    // 灌木 14
    const bushHint = [
      [11.0, 4.1], [13.4, 4.35], [11.4, 5.6], [14.4, 6.5], [17.4, 7.0],
      [20.8, 7.55], [23.1, 6.75], [25.5, 7.1], [27.0, 6.0], [0.7, 4.3],
      [2.6, 7.8], [9.1, 4.55], [17.2, 4.85], [23.9, 4.3],
    ];
    for (let i = 0; i < bushHint.length; i++) {
      const s = 0.8 + this._dr() * 0.35;
      this._place(T.bushes, 'bush', bushHint[i][0], bushHint[i][1], 0.3 * s, false, s);
    }
    // 干草垛 4
    for (const hp of [[4.2, 6.1], [8.3, 9.55], [16.6, 9.55], [26.9, 6.6]]) {
      this._place(T.hays, 'hay', hp[0], hp[1], 0.26, false, 1);
    }
    // 篱笆 4 段
    const fenceHints = [
      { x: 6.7, y: 5.05, half: 1.7 },
      { x: 21.0, y: 4.75, half: 2.4 },
      { x: 7.0, y: 11.64, half: 2.0 },
      { x: 17.0, y: 11.64, half: 2.0 },
    ];
    for (const fh of fenceHints) {
      let placed = false;
      for (let k = 0; k < 80 && !placed; k++) {
        const x = fh.x + (k ? (this._dr() - 0.5) * 0.3 : 0);
        const y = fh.y + (k ? (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.06 : 0);
        let ok = true;
        for (let s = -2; s <= 2 && ok; s++) {
          if (!this.canPlace(x + (fh.half * s) / 2, y, 0.05, false, false)) ok = false;
        }
        if (ok) { T.fences.push({ x, y, half: fh.half }); placed = true; }
      }
      if (!placed && this._missed) this._missed.push('fence');
    }
    // 水井 1
    const wells = [];
    this._place(wells, 'well', 6.2, 6.9, 0.32, false, 1);
    // 稻草人 1（田内）
    const scare = [];
    this._placeScarecrow(scare, 7.6, 4.0);
    // 树桩 3
    for (const sp of [[10.2, 6.6], [22.8, 4.9], [0.9, 7.4]]) {
      this._place(T.stumps, 'stump', sp[0], sp[1], 0.18, false, 1);
    }
    // 蘑菇 6 簇（树下 / 树桩旁）
    const mushAnchors = [];
    for (const idx of [1, 3, 5, 8]) {
      if (T.trees[idx]) mushAnchors.push([T.trees[idx].x + 0.42, T.trees[idx].y + 0.38]);
    }
    for (const idx of [0, 2]) {
      if (T.stumps[idx]) mushAnchors.push([T.stumps[idx].x + 0.34, T.stumps[idx].y + 0.26]);
    }
    for (let i = 0; i < 6; i++) {
      const a = mushAnchors[i] || [2 + i * 4, 1 + (i % 3) * 3];
      this._place(T.mushrooms, 'mushroom', a[0], a[1], 0.08, false, 1);
    }
    // 石块 12：溪岸 5 + 路外缘 4 + 出生口 3
    const rockHints = [];
    for (const i of [0, 2, 3, 4, 5]) {
      if (!STREAM[i] || !STREAM[i + 1]) continue;
      const a = STREAM[i], b = STREAM[i + 1];
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const dl = Math.hypot(dx, dy) || 1;
      const side = i % 2 ? 1 : -1;
      rockHints.push([mx - (dy / dl) * side * 0.42, my + (dx / dl) * side * 0.42]);
    }
    for (const dd of [0.18, 0.42, 0.66, 0.87]) {
      const d = dd * PATH.length;
      const p = posAtDist(PATH, d), p2 = posAtDist(PATH, d + 0.2);
      let tx = p2.x - p.x, ty = p2.y - p.y;
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      const side = dd < 0.3 ? 1 : dd < 0.6 ? -1 : dd < 0.8 ? 1 : -1;
      rockHints.push([p.x - ty * side * 1.2, p.y + tx * side * 1.2]);
    }
    rockHints.push([0.8, 3.95], [1.9, 4.05], [2.75, 3.88]);
    for (let i = 0; i < 12; i++) {
      const h = rockHints[i] || [3 + i * 2.3, 10.2];
      this._place(T.rocks, 'rock', h[0], h[1], 0.09, false, 1);
    }
    // 花丛 20（多在路边 1.0–1.6 格带）
    for (let i = 0; i < 20; i++) {
      let ok = false;
      for (let k = 0; k < 40 && !ok; k++) {
        const d = 0.8 + this._dr() * (PATH.length - 1.6);
        const p = posAtDist(PATH, d), p2 = posAtDist(PATH, d + 0.2);
        let tx = p2.x - p.x, ty = p2.y - p.y;
        const tl = Math.hypot(tx, ty) || 1;
        tx /= tl; ty /= tl;
        const side = this._dr() < 0.5 ? 1 : -1;
        const off = 1.14 + this._dr() * 0.42;
        const hx = p.x - ty * side * off, hy = p.y + tx * side * off;
        if (!this._inField(hx, hy, 0.08) && this.canPlace(hx, hy, 0.08, false, false)) {
          T.flowers.push({ x: hx, y: hy, seed: this._dr() });
          ok = true;
        }
      }
      if (!ok && this._missed) this._missed.push('flower');
    }

    // ----- 绘制（顺序即层次） -----
    for (const t of T.trees) this._drawTree(ctx, t.x * CELL, t.y * CELL, t.s, t.seed);
    for (const b of T.bushes) this._drawBush(ctx, b.x * CELL, b.y * CELL, b.s, b.seed);
    for (const h of T.hays) this._drawHay(ctx, h.x * CELL, h.y * CELL);
    for (const f of T.fences) this._drawFence(ctx, f.x * CELL, f.y * CELL, f.half * CELL);
    for (const w of wells) this._drawWell(ctx, w.x * CELL, w.y * CELL);
    for (const s of scare) this._drawScarecrow(ctx, s.x * CELL, s.y * CELL);
    for (const s of T.stumps) this._drawStump(ctx, s.x * CELL, s.y * CELL);
    for (const m of T.mushrooms) this._drawMushrooms(ctx, m.x * CELL, m.y * CELL, m.seed);
    for (const r of T.rocks) this._drawStone(ctx, r.x * CELL, r.y * CELL, r.seed);
    for (const f of T.flowers) this._drawFlowerCluster(ctx, f.x * CELL, f.y * CELL, f.seed);
    // 草簇 700 + 落叶 60
    this._bakeGrassTufts(ctx, 700);
    this._bakeLeaves(ctx, 60, T.trees);

    // 避让核验（违规应为 0）
    let violations = 0;
    const verify = (arr, vis, tall) => {
      for (const o of arr) {
        if (o.x == null) continue;
        const pd = this._distPath(o.x, o.y);
        if (pd < (tall ? 1.25 : 1.0) + vis) violations++;
        let bad = false;
        for (const s of SLOTS) {
          if (Math.hypot(s.x - o.x, s.y - o.y) < (tall ? 1.1 : 0.85)) bad = true;
        }
        for (const rp of this._rallyPts) if (Math.hypot(rp.x - o.x, rp.y - o.y) < 0.9) bad = true;
        if (this._inRect(o.x, o.y, SPAWN_RECT, 0.4) || this._inRect(o.x, o.y, BASE_RECT, 0.4)) bad = true;
        if (bad) violations++;
      }
    };
    verify(T.trees, 0.4, true);
    verify(T.bushes, 0.3, false);
    verify(T.hays, 0.26, false);
    verify(wells, 0.32, false);
    verify(scare, 0.2, false);
    verify(T.stumps, 0.18, false);
    verify(T.mushrooms, 0.08, false);
    verify(T.rocks, 0.09, false);
    verify(T.flowers, 0.08, false);
    for (const f of T.fences) {
      for (let s = -2; s <= 2; s++) {
        const fx = f.x + (f.half * s) / 2;
        if (this._distPath(fx, f.y) < 1.0) violations++;
        for (const sl of SLOTS) if (Math.hypot(sl.x - fx, sl.y - f.y) < 0.85) violations++;
      }
    }
    if (!this._quiet) try {
      console.info(
        '[renderer] 装饰烘焙: 树' + T.trees.length + ' 灌木' + T.bushes.length + ' 干草垛' + T.hays.length
        + ' 篱笆' + T.fences.length + ' 水井' + wells.length + ' 稻草人' + scare.length
        + ' 花丛' + T.flowers.length + ' 蘑菇' + T.mushrooms.length + ' 树桩' + T.stumps.length
        + ' 石块' + T.rocks.length + ' 草簇700 落叶60 | 避让违规=' + violations
        + (this._missed.length ? ' | 未落位=' + this._missed.join(',') : ''),
      );
    } catch (e) { /* 忽略 */ }
  }

  _placeScarecrow(list, nx, ny) {
    const dr = this._dr;
    for (let k = 0; k < 40; k++) {
      let x = nx, y = ny;
      if (k) {
        x = nx + (dr() - 0.5) * 0.8;
        y = ny + (dr() - 0.5) * 0.6;
      }
      if (this.canPlace(x, y, 0.2, false, true)) {
        list.push({ kind: 'scarecrow', x, y, s: 1, seed: dr() });
        return true;
      }
    }
    if (this._missed) this._missed.push('scarecrow');
    return false;
  }

  _bakeGrassTufts(ctx, count) {
    const dr = this._dr;
    const cols = tuftCols();
    ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const mode = dr();
      let x, y;
      if (mode < 0.45) {
        const d = 0.4 + dr() * (PATH.length - 0.8);
        const p = posAtDist(PATH, d), p2 = posAtDist(PATH, d + 0.2);
        let tx = p2.x - p.x, ty = p2.y - p.y;
        const tl = Math.hypot(tx, ty) || 1;
        tx /= tl; ty /= tl;
        const side = dr() < 0.5 ? 1 : -1;
        const off = 0.56 + dr() * 1.1;
        x = p.x - ty * side * off;
        y = p.y + tx * side * off;
      } else if (mode < 0.7 && STREAM.length > 1) {
        const i0 = Math.floor(dr() * (STREAM.length - 1));
        if (!STREAM[i0] || !STREAM[i0 + 1]) continue;
        const a = STREAM[i0], b = STREAM[i0 + 1];
        const f = dr();
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const dl = Math.hypot(dx, dy) || 1;
        const side = dr() < 0.5 ? 1 : -1;
        const off = 0.24 + dr() * 0.32;
        x = lerp(a[0], b[0], f) - (dy / dl) * side * off;
        y = lerp(a[1], b[1], f) + (dx / dl) * side * off;
      } else {
        x = 0.3 + dr() * (COLS - 0.6);
        y = 0.3 + dr() * (ROWS - 0.6);
      }
      if (x < 0.2 || x > COLS - 0.2 || y < 0.2 || y > ROWS - 0.2) continue;
      if (this._inWater(x, y) || this._inField(x, y, 0.02)) continue;
      if (this._inRect(x, y, SPAWN_RECT, 0.05) || this._inRect(x, y, BASE_RECT, 0.05)) continue;
      if (this._distPath(x, y) < 0.5) continue;
      const px = x * CELL, py = y * CELL;
      const h = 6 + dr() * 4;
      ctx.strokeStyle = cols[dr() < 0.55 ? 0 : 1];
      ctx.beginPath();
      ctx.moveTo(px - 3, py); ctx.lineTo(px - 5, py - h * 0.75);
      ctx.moveTo(px, py); ctx.lineTo(px, py - h);
      ctx.moveTo(px + 3, py); ctx.lineTo(px + 5, py - h * 0.72);
      ctx.stroke();
    }
  }

  _bakeLeaves(ctx, count, trees) {
    const dr = this._dr;
    const cols = ['rgba(255,214,120,.5)', 'rgba(255,170,90,.5)', 'rgba(255,248,220,.5)', 'rgba(226,181,82,.5)'];
    for (let i = 0; i < count; i++) {
      let x, y;
      if (trees.length) {
        const t = trees[Math.floor(dr() * trees.length)];
        const a = dr() * TAU, rr = 0.25 + dr() * 0.5;
        x = t.x + Math.cos(a) * rr;
        y = t.y + Math.sin(a) * rr + 0.15;
      } else {
        x = dr() * COLS; y = dr() * ROWS;
      }
      if (x < 0.2 || x > COLS - 0.2 || y < 0.2 || y > ROWS - 0.2) continue;
      if (this._inWater(x, y) || this._distPath(x, y) < 0.55) continue;
      const px = x * CELL, py = y * CELL;
      ctx.fillStyle = cols[Math.floor(dr() * 4)];
      ctx.beginPath();
      ctx.ellipse(px, py, 2 + dr() * 2.2, 1.3 + dr() * 1.2, dr() * 3, 0, TAU);
      ctx.fill();
    }
  }

  // ---------- v0.3 补充细节：池塘生态 / 牧场羊群 / 路标 / 手推车 / 边界树篱 ----------

  _bakeDetails(ctx) {
    const rng = mulberry32(20261217);
    this._dr = rng;
    this._missed = [];
    const hedges = [], signs = [], carts = [], barrels = [];
    const milestones = [], cairns = [];

    // 边界树篱（暗色矮灌木带，框住画面、增强纵深）
    const hedgeHints = [
      [5.6, 0.42], [10.6, 0.42], [15.6, 0.42], [20.8, 0.42], [26.4, 0.42],
      [3.2, 11.56], [10.6, 11.56], [21.6, 11.56],
      [31.55, 0.9], [31.55, 3.2], [31.55, 5.3], [31.55, 7.4], [31.55, 9.4],
      [0.42, 4.4], [0.42, 6.6], [0.42, 11.2],
    ];
    for (const h of hedgeHints) {
      this._place(hedges, 'hedge', h[0], h[1], 0.22, false, 0.9 + rng() * 0.3);
    }
    // 路标 3 处
    this._place(signs, 'sign', 12.4, 1.12, 0.14, false, 1);
    this._place(signs, 'sign', 13.4, 11.55, 0.14, false, 1);
    this._place(signs, 'sign', 30.2, 4.2, 0.14, false, 1);
    // 麦田旁干草车、水井旁木桶
    this._place(carts, 'cart', 4.4, 5.45, 0.36, false, 1);
    this._place(barrels, 'barrel', 7.05, 7.18, 0.16, false, 1);

    // v0.8 新增：路旁里程碑 ×3（沿路外侧 1.35 格）+ 石冢 ×2
    for (const md of [10.6, 28.5, 48.2]) {
      const p = posAtDist(PATH, md);
      const p2 = posAtDist(PATH, md + 0.2);
      let tx = p2.x - p.x, ty = p2.y - p.y;
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      const side = md > 40 ? -1 : 1;
      this._place(milestones, 'milestone', p.x - ty * side * 1.35, p.y + tx * side * 1.35, 0.12, false, 1);
    }
    this._place(cairns, 'cairn', 19.4, 5.7, 0.14, false, 1);
    this._place(cairns, 'cairn', 3.4, 8.6, 0.14, false, 1);

    // 绘制顺序：树篱 → 路标 → 车/桶 → 羊群 → 池塘生态
    for (const h of hedges) this._drawHedge(ctx, h.x * CELL, h.y * CELL, h.s, h.seed);
    for (const s of signs) this._drawSignpost(ctx, s.x * CELL, s.y * CELL);
    for (const c of carts) this._drawCart(ctx, c.x * CELL, c.y * CELL);
    for (const b of barrels) this._drawBarrel(ctx, b.x * CELL, b.y * CELL);
    for (const m of milestones) this._drawMilestone(ctx, m.x * CELL, m.y * CELL, m.seed);
    for (const cn of cairns) this._drawCairn(ctx, cn.x * CELL, cn.y * CELL, cn.seed);
    // v0.8：归巢鸟群 2 组（静态剪影，池塘与林冠上空）
    this._drawBirds(ctx, 22.6 * CELL, 2.3 * CELL, 3, 1);
    this._drawBirds(ctx, 9.8 * CELL, 1.7 * CELL, 2, 0.8);

    // 牧场羊群（围栏内静态装饰）
    for (const sh of [[19.6, 3.78, 0.95], [21.25, 4.12, 1.05], [22.6, 3.55, 0.85]]) {
      this._drawSheep(ctx, sh[0] * CELL, sh[1] * CELL, sh[2], sh[0] > 21);
    }

    // 池塘生态：荷叶 3 + 荷花 2 + 池边芦苇 2
    this._drawLily(ctx, 23.55 * CELL, 7.48 * CELL, 13, 0.3, false);
    this._drawLily(ctx, 24.52 * CELL, 7.82 * CELL, 11, -0.5, true);
    this._drawLily(ctx, 24.0 * CELL, 7.32 * CELL, 8.5, 1.8, false);
    this._drawLotus(ctx, 24.52 * CELL, 7.8 * CELL, 1);
    // v0.8：池塘水鸭 2
    this._drawDuck(ctx, 23.9 * CELL, 7.52 * CELL, false);
    this._drawDuck(ctx, 24.5 * CELL, 7.86 * CELL, true);
    ctx.strokeStyle = '#5d8f4b'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    for (const rd of [[25.35, 7.28], [23.05, 7.18]]) {
      const cx = rd[0] * CELL, cy = rd[1] * CELL;
      ctx.beginPath();
      for (let k = -2; k <= 2; k++) {
        ctx.moveTo(cx + k * 2.4, cy);
        ctx.lineTo(cx + k * 3.1, cy - 13 - Math.abs(k % 2) * 5);
      }
      ctx.stroke();
      ctx.fillStyle = '#6b4726';
      for (const k of [-1, 1]) {
        ctx.beginPath(); ctx.ellipse(cx + k * 3.1, cy - 15 - (k === 1 ? 4 : 0), 1.9, 4.6, 0, 0, TAU); ctx.fill();
      }
    }
    if (!this._quiet) try {
      console.info('[renderer] 补充细节: 树篱' + hedges.length + ' 路标' + signs.length + ' 干草车' + carts.length
        + ' 木桶' + barrels.length + ' 里程碑' + milestones.length + ' 石冢' + cairns.length
        + ' 羊3 荷叶3 荷花2 水鸭2 鸟群2' + (this._missed.length ? ' | 未落位=' + this._missed.join(',') : ''));
    } catch (e) { /* 忽略 */ }
  }

  _drawHedge(ctx, x, y, s, seed) {
    const r = 16 * s;
    ctx.fillStyle = 'rgba(20,40,20,.16)';
    ctx.beginPath(); ctx.ellipse(x + 2, y + r * 0.55, r * 1.25, r * 0.42, 0, 0, TAU); ctx.fill();
    const edge = 'rgba(30,50,24,.65)';
    this._circ(ctx, x - r * 0.62, y + r * 0.1, r * 0.62, seed > 0.5 ? '#3f7a3c' : '#356b35', edge, 1.6);
    this._circ(ctx, x + r * 0.62, y + r * 0.12, r * 0.58, '#3f7a3c', edge, 1.6);
    this._circ(ctx, x, y - r * 0.22, r * 0.7, '#4a8544', edge, 1.6);
    ctx.fillStyle = 'rgba(200,230,150,.22)';
    ctx.beginPath(); ctx.arc(x - r * 0.2, y - r * 0.42, r * 0.24, 0, TAU); ctx.fill();
    ctx.fillStyle = '#c0392b';
    for (let k = 0; k < 2; k++) {
      ctx.beginPath(); ctx.arc(x + (k ? 1 : -1) * r * 0.45, y - r * 0.05, 1.6, 0, TAU); ctx.fill();
    }
  }

  _drawSignpost(ctx, x, y) {
    ctx.fillStyle = 'rgba(20,40,20,.16)';
    ctx.beginPath(); ctx.ellipse(x + 3, y + 9, 10, 4, 0, 0, TAU); ctx.fill();
    // 立柱
    ctx.fillStyle = '#9a6b3a'; ctx.strokeStyle = '#40271a'; ctx.lineWidth = 2;
    this.rr(ctx, x - 2.4, y - 20, 4.8, 28, 1.5); ctx.fill(); ctx.stroke();
    // 箭形牌
    ctx.save();
    ctx.translate(x + 1, y - 17);
    ctx.rotate(-0.06);
    ctx.fillStyle = '#dcb87e'; ctx.strokeStyle = '#40271a'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-12, -6); ctx.lineTo(8, -6); ctx.lineTo(15, 0); ctx.lineTo(8, 6); ctx.lineTo(-12, 6); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(64,39,26,.65)'; ctx.lineWidth = 1.3;
    this._line(ctx, -8, -2, 5, -2);
    this._line(ctx, -8, 2, 1, 2);
    ctx.fillStyle = '#6b4726';
    ctx.beginPath(); ctx.arc(-9, 0, 1.2, 0, TAU); ctx.fill();
    ctx.restore();
    // 底部草簇
    ctx.strokeStyle = '#5d8f4b'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x - 5, y + 8); ctx.lineTo(x - 7, y + 2);
    ctx.moveTo(x + 4, y + 8); ctx.lineTo(x + 6, y + 3);
    ctx.stroke();
  }

  _drawCart(ctx, x, y) {
    ctx.fillStyle = 'rgba(20,40,20,.18)';
    ctx.beginPath(); ctx.ellipse(x + 2, y + 12, 30, 8, 0, 0, TAU); ctx.fill();
    // 车辕
    ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
    this._line(ctx, x - 14, y + 2, x - 34, y + 9);
    this._line(ctx, x - 10, y + 6, x - 30, y + 12);
    // 干草堆
    this._ell(ctx, x + 2, y - 8, 22, 12, 0, '#e8c15e', '#8a6530', 2);
    ctx.strokeStyle = '#c2963f'; ctx.lineWidth = 1.5;
    for (const k of [-12, -2, 8, 16]) this._line(ctx, x + k, y - 16, x + k - 3, y - 2);
    ctx.fillStyle = '#f6dc8c';
    ctx.beginPath(); ctx.ellipse(x - 4, y - 13, 9, 4.5, -0.2, 0, TAU); ctx.fill();
    // 车厢木板
    ctx.fillStyle = '#b07a45'; ctx.strokeStyle = '#40271a'; ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x - 24, y - 2); ctx.lineTo(x + 24, y - 4); ctx.lineTo(x + 20, y + 8); ctx.lineTo(x - 20, y + 10); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#7a4f28'; ctx.lineWidth = 1.4;
    this._line(ctx, x - 21, y + 4, x + 21, y + 1);
    // 轮
    this._circ(ctx, x - 4, y + 12, 10, '#8a5a2b', '#40241a', 2.4);
    this._circ(ctx, x - 4, y + 12, 4, '#c9a06a', '#40241a', 1.6);
    ctx.strokeStyle = '#40241a'; ctx.lineWidth = 1.4;
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 4;
      this._line(ctx, x - 4 - Math.cos(a) * 8, y + 12 - Math.sin(a) * 8, x - 4 + Math.cos(a) * 8, y + 12 + Math.sin(a) * 8);
    }
    this._circ(ctx, x - 4, y + 12, 1.8, '#e2b552');
  }

  _drawBarrel(ctx, x, y) {
    ctx.fillStyle = 'rgba(20,40,20,.16)';
    ctx.beginPath(); ctx.ellipse(x + 2, y + 10, 11, 4, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#a06a3c'; ctx.strokeStyle = '#3a2414'; ctx.lineWidth = 2;
    this.rr(ctx, x - 8, y - 9, 16, 19, 4); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 2.2;
    this._line(ctx, x - 8, y - 4, x + 8, y - 4);
    this._line(ctx, x - 8, y + 4, x + 8, y + 4);
    ctx.strokeStyle = '#c08a52'; ctx.lineWidth = 1.6;
    this._line(ctx, x - 4, y - 7, x - 4, y + 8);
    this._ell(ctx, x, y - 9, 8, 2.6, 0, '#7a4f28', '#3a2414', 1.6);
    // 旁边小水桶
    ctx.fillStyle = '#9a6b3a'; ctx.strokeStyle = '#40271a'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x + 12, y - 1); ctx.lineTo(x + 19, y - 1); ctx.lineTo(x + 18, y + 8); ctx.lineTo(x + 13, y + 8); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(x + 15.5, y - 1, 4.4, Math.PI, 0); ctx.stroke();
  }

  // ---------- v0.8 新增装饰画法：里程碑 / 石冢 / 鸟群 / 花门 / 水鸭 / 风蚀岩柱 / 骨骸 / 旱棘 ----------

  _drawMilestone(ctx, x, y, seed) {
    ctx.fillStyle = 'rgba(20,40,20,.15)';
    ctx.beginPath(); ctx.ellipse(x + 2, y + 6, 9, 3.4, 0, 0, TAU); ctx.fill();
    // 石柱（圆顶章 + 刻痕）
    ctx.fillStyle = '#c9c2b0'; ctx.strokeStyle = 'rgba(58,44,26,.6)'; ctx.lineWidth = 1.6;
    this.rr(ctx, x - 4.5, y - 16, 9, 21, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#b5ad99';
    ctx.beginPath(); ctx.arc(x, y - 13, 3.2, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(58,44,26,.65)'; ctx.lineWidth = 1.2;
    this._line(ctx, x - 2.6, y - 6, x + 2.6, y - 6);
    this._line(ctx, x - 2.2, y - 3, x + 2.2, y - 3);
    // 底部青苔 + 草
    ctx.fillStyle = 'rgba(90,143,78,.7)';
    ctx.beginPath(); ctx.ellipse(x - 3, y + 3, 2.6, 1.4, 0.2, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#5d8f4b'; ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x + 5, y + 5); ctx.lineTo(x + 7, y);
    ctx.moveTo(x - 6, y + 5); ctx.lineTo(x - 8, y + 1);
    ctx.stroke();
  }

  _drawCairn(ctx, x, y, seed) {
    ctx.fillStyle = 'rgba(20,40,20,.15)';
    ctx.beginPath(); ctx.ellipse(x + 1, y + 5, 10, 3.6, 0, 0, TAU); ctx.fill();
    const edge = 'rgba(58,44,26,.55)';
    this._ell(ctx, x, y + 2, 8, 4.4, 0, '#948f85', edge, 1.4);
    this._ell(ctx, x - 1, y - 2, 6.4, 3.8, 0.1, '#a9a59b', edge, 1.4);
    this._ell(ctx, x + 0.5, y - 6, 4.2, 2.8, -0.1, '#a9a59b', edge, 1.4);
    ctx.fillStyle = 'rgba(255,255,255,.3)';
    ctx.beginPath(); ctx.ellipse(x - 1.5, y - 3, 2.6, 1.2, 0.1, 0, TAU); ctx.fill();
  }

  _drawBirds(ctx, x, y, n, s) {
    ctx.strokeStyle = 'rgba(44,38,30,.75)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const bx = x + (i - (n - 1) / 2) * 26 * s + (i % 2 ? 8 : -6) * s;
      const by = y + (i % 2 ? -7 : 5) * s;
      const w = 4.4 * s;
      ctx.beginPath();
      ctx.moveTo(bx - w, by);
      ctx.quadraticCurveTo(bx - w * 0.4, by - w * 0.7, bx, by - w * 0.1);
      ctx.quadraticCurveTo(bx + w * 0.4, by - w * 0.7, bx + w, by);
      ctx.stroke();
    }
  }

  _drawFlowerGate(ctx, x, y, seed) {
    ctx.fillStyle = 'rgba(20,40,20,.16)';
    ctx.beginPath(); ctx.ellipse(x, y + 6, 18, 5, 0, 0, TAU); ctx.fill();
    // 两柱 + 拱梁
    ctx.fillStyle = '#9a6b3a'; ctx.strokeStyle = '#40271a'; ctx.lineWidth = 2;
    this.rr(ctx, x - 16, y - 22, 5, 27, 1.5); ctx.fill(); ctx.stroke();
    this.rr(ctx, x + 11, y - 22, 5, 27, 1.5); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#c08a52'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x - 13, y - 20); ctx.quadraticCurveTo(x, y - 34, x + 13, y - 20); ctx.stroke();
    // 缠藤 + 玫瑰
    const dr = mulberry32(Math.floor(seed * 1e9) + 31);
    ctx.strokeStyle = '#4d8e48'; ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x - 14, y - 18);
    ctx.quadraticCurveTo(x - 8, y - 30, x, y - 32);
    ctx.quadraticCurveTo(x + 9, y - 30, x + 14, y - 18);
    ctx.stroke();
    const cols = ['#e05a7a', '#f0a0b8', '#fff3b0'];
    for (let i = 0; i < 7; i++) {
      const u = dr();
      const fx = x - 14 + u * 28 + (dr() - 0.5) * 6;
      const fy = y - 18 - Math.sin(u * Math.PI) * 13 - dr() * 3;
      ctx.fillStyle = cols[Math.floor(dr() * 3)];
      ctx.beginPath(); ctx.arc(fx, fy, 2.2, 0, TAU); ctx.fill();
      ctx.fillStyle = '#e8b23a';
      ctx.beginPath(); ctx.arc(fx, fy, 0.9, 0, TAU); ctx.fill();
    }
  }

  _drawDuck(ctx, x, y, flip) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(flip ? -1 : 1, 1);
    // 水波 V
    ctx.strokeStyle = 'rgba(234,247,247,.55)'; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-13, 3); ctx.lineTo(-6, 1.4);
    ctx.moveTo(13, 3); ctx.lineTo(6, 1.4);
    ctx.stroke();
    // 身体 + 上翘尾 + 头
    ctx.fillStyle = '#f7f3e8'; ctx.strokeStyle = 'rgba(80,70,55,.7)'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.ellipse(0, 0, 6.4, 4.2, 0, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(80,70,55,.7)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(-6, -1); ctx.quadraticCurveTo(-9, -3, -8.5, -5); ctx.stroke();
    ctx.fillStyle = '#e8dcc0';
    ctx.beginPath(); ctx.arc(5.4, -4.6, 3, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#e8a33a';
    ctx.beginPath(); ctx.moveTo(8, -5); ctx.lineTo(11, -4.2); ctx.lineTo(8, -3.6); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#2b1d12';
    ctx.beginPath(); ctx.arc(6.2, -5.4, 0.8, 0, TAU); ctx.fill();
    ctx.restore();
  }

  _drawHoodoo(ctx, x, y, s, seed) {
    ctx.fillStyle = 'rgba(60,50,20,.18)';
    ctx.beginPath(); ctx.ellipse(x + 3, y + 7 * s, 14 * s, 5 * s, 0, 0, TAU); ctx.fill();
    const edge = 'rgba(58,44,26,.6)';
    // 柱身（上窄下宽）
    ctx.fillStyle = '#b3a271'; ctx.strokeStyle = edge; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 6 * s, y + 6 * s); ctx.lineTo(x - 4 * s, y - 22 * s);
    ctx.lineTo(x + 4 * s, y - 24 * s); ctx.lineTo(x + 7 * s, y + 6 * s);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    // 帽岩
    ctx.fillStyle = '#c8b97f';
    ctx.beginPath();
    ctx.moveTo(x - 8 * s, y - 22 * s); ctx.lineTo(x - 5 * s, y - 30 * s);
    ctx.lineTo(x + 6 * s, y - 31 * s); ctx.lineTo(x + 9 * s, y - 22 * s);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    // 风蚀层理 + 纵向裂纹
    ctx.strokeStyle = 'rgba(58,44,26,.4)'; ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x - 5 * s, y - 8 * s); ctx.lineTo(x + 5.5 * s, y - 9 * s);
    ctx.moveTo(x - 4.4 * s, y - 15 * s); ctx.lineTo(x + 4.4 * s, y - 16 * s);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(58,44,26,.55)'; ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(x + 1 * s, y - 20 * s); ctx.lineTo(x + 2 * s, y - 12 * s); ctx.lineTo(x + 0.5 * s, y - 4 * s);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,250,220,.3)';
    ctx.beginPath();
    ctx.moveTo(x - 4 * s, y - 22 * s); ctx.lineTo(x + 4 * s, y - 24 * s); ctx.lineTo(x - 1 * s, y - 16 * s);
    ctx.closePath(); ctx.fill();
  }

  _drawBones(ctx, x, y, seed) {
    ctx.fillStyle = 'rgba(60,50,20,.15)';
    ctx.beginPath(); ctx.ellipse(x, y + 3, 12, 3.4, 0, 0, TAU); ctx.fill();
    const bone = '#e8e0cc', edge = 'rgba(58,44,26,.5)';
    // 半埋头骨
    ctx.fillStyle = bone; ctx.strokeStyle = edge; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(x - 5, y - 1, 5, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(58,44,26,.7)';
    ctx.beginPath(); ctx.arc(x - 7, y - 3, 1.2, 0, TAU); ctx.arc(x - 3.4, y - 3, 1.2, 0, TAU); ctx.fill();
    // 肋弓 3
    ctx.strokeStyle = bone; ctx.lineWidth = 1.6;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(x + 3 + k * 3.4, y + 0.5, 4.4 - k * 0.9, Math.PI * 1.15, Math.PI * 1.95);
      ctx.stroke();
    }
    // 散骨 2
    ctx.lineWidth = 1.4;
    this._line(ctx, x + 10, y + 3, x + 15, y + 1);
    this._circ(ctx, x + 16, y + 1, 1.4, bone, edge, 1);
  }

  _drawDryThorn(ctx, x, y, s, seed) {
    ctx.fillStyle = 'rgba(60,50,20,.15)';
    ctx.beginPath(); ctx.ellipse(x, y + 4 * s, 9 * s, 3.2 * s, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#7a6238'; ctx.lineWidth = 2 * s; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x - 1, y - 8 * s);
    ctx.moveTo(x, y); ctx.lineTo(x - 5 * s, y - 5 * s);
    ctx.moveTo(x - 1, y - 4 * s); ctx.lineTo(x + 4 * s, y - 7 * s);
    ctx.moveTo(x, y); ctx.lineTo(x + 6 * s, y - 2 * s);
    ctx.stroke();
    // 棘刺
    ctx.strokeStyle = '#a98a4a'; ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x - 1, y - 6 * s); ctx.lineTo(x - 2.5, y - 8.5 * s);
    ctx.moveTo(x + 3 * s, y - 6 * s); ctx.lineTo(x + 4.5 * s, y - 8.5 * s);
    ctx.moveTo(x - 4 * s, y - 3.5 * s); ctx.lineTo(x - 6 * s, y - 5.5 * s);
    ctx.stroke();
    if (seed > 0.55) {
      ctx.fillStyle = '#c4a24e';
      ctx.beginPath(); ctx.arc(x - 1, y - 9 * s, 1.5, 0, TAU); ctx.fill();
    }
  }

  _drawSheep(ctx, x, y, s, flip) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(flip ? -s : s, s);
    ctx.fillStyle = 'rgba(20,40,20,.2)';
    ctx.beginPath(); ctx.ellipse(1, 7, 11, 3.6, 0, 0, TAU); ctx.fill();
    // 腿
    ctx.strokeStyle = '#4a3a2a'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    this._line(ctx, -4, 3, -4, 8);
    this._line(ctx, 3, 3, 3, 8);
    // 蓬松身体（三团）
    ctx.strokeStyle = 'rgba(80,70,55,.55)'; ctx.lineWidth = 1.4;
    this._circ(ctx, -3, -1, 6.5, '#f7f3e8', 'rgba(80,70,55,.55)', 1.4);
    this._circ(ctx, 4, -1.5, 6, '#f2eddf', 'rgba(80,70,55,.55)', 1.4);
    this._circ(ctx, 0, -5, 5.5, '#fbf8ef', 'rgba(80,70,55,.55)', 1.4);
    // 头（深色）
    this._circ(ctx, 9, -3.5, 3.6, '#4a4038', '#241d17', 1.4);
    ctx.fillStyle = '#f7f3e8';
    ctx.beginPath(); ctx.arc(10.5, -5, 1.3, 0, TAU); ctx.fill();
    ctx.fillStyle = '#e8c15e'; // 小铃铛
    ctx.beginPath(); ctx.arc(7.4, -0.4, 1.4, 0, TAU); ctx.fill();
    ctx.restore();
  }

  _drawLily(ctx, x, y, r, rot, flower) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = 'rgba(20,60,50,.25)';
    ctx.beginPath(); ctx.ellipse(1.5, 2, r, r * 0.55, 0, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.55, 0, 0, TAU);
    ctx.fillStyle = '#63a84f'; ctx.fill();
    ctx.strokeStyle = '#2f6b34'; ctx.lineWidth = 1.6; ctx.stroke();
    // 缺口 + 叶脉
    ctx.strokeStyle = 'rgba(240,255,220,.35)'; ctx.lineWidth = 1.2;
    this._line(ctx, r * 0.15, 0, r * 0.85, 0);
    this._line(ctx, 0, 0, -r * 0.4, r * 0.28);
    this._line(ctx, 0, 0, -r * 0.3, -r * 0.3);
    ctx.restore();
    if (!flower) {
      ctx.fillStyle = '#ffd1dc';
      ctx.beginPath(); ctx.arc(x + r * 0.25, y - r * 0.28, 1.6, 0, TAU); ctx.fill();
    }
  }

  _drawLotus(ctx, x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3 - 0.3;
      ctx.save();
      ctx.rotate(a);
      ctx.fillStyle = k % 2 ? '#ffe1ea' : '#fff4f7';
      ctx.strokeStyle = 'rgba(180,90,120,.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(0, -7, 3, 6.4, 0, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#ffd54f';
    ctx.beginPath(); ctx.arc(0, 0, 3.2, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#c9962a'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.restore();
  }

  // ---------- 装饰物画法（烘焙） ----------

  _drawTree(ctx, x, y, s, seed) {
    const r = 24 * s;
    // 树冠形态随 seed 轻微变化（避免成片树木出现重复的“盖章感”）
    const v1 = hash1(seed * 57.3 + 1.7), v2 = hash1(seed * 91.7 + 4.1);
    const jx = (v1 - 0.5) * r * 0.18, jy = (v2 - 0.5) * r * 0.12;
    ctx.fillStyle = 'rgba(20,40,20,.18)';
    ctx.beginPath();
    ctx.ellipse(x + r * 0.25, y + r * 0.62, r * (0.8 + 0.12 * v1), r * (0.32 + 0.06 * v2), 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#8a5a30'; ctx.strokeStyle = INK; ctx.lineWidth = 2;
    this.rr(ctx, x - 4 * s, y - r * 0.12, 8 * s, r * 0.8, 3); ctx.fill(); ctx.stroke();
    const edge = 'rgba(58,44,26,.75)';
    const cA = seed > 0.5 ? '#4c8f45' : '#3f7d3a';
    const cB = seed > 0.5 ? '#3f7d3a' : '#4c8f45';
    this._circ(ctx, x - r * 0.42 + jx, y - r * 0.32 + jy, r * (0.56 + 0.08 * v2), cA, edge, 2);
    this._circ(ctx, x + r * 0.4 - jx * 0.7, y - r * 0.28 - jy * 0.5, r * (0.54 + 0.08 * v1), cB, edge, 2);
    this._circ(ctx, x - r * 0.02 + jy * 0.5, y - r * 0.1, r * (0.52 + 0.08 * v1), '#3f7d3a', edge, 2);
    this._circ(ctx, x + r * 0.02 + jx * 0.5, y - r * 0.78, r * (0.56 + 0.08 * v2), v1 > 0.72 ? '#68ab56' : '#5fa14f', edge, 2);
    ctx.fillStyle = 'rgba(255,250,200,' + (0.13 + 0.1 * v1).toFixed(3) + ')';
    ctx.beginPath();
    ctx.arc(x - r * 0.26 + jx, y - r * 0.98, r * 0.24, 0, TAU);
    ctx.arc(x - r * 0.62 - jx * 0.5, y - r * 0.5 + jy, r * 0.16, 0, TAU);
    ctx.arc(x + r * 0.14 + jx * 0.5, y - r * 0.56, r * 0.13, 0, TAU);
    ctx.fill();
  }

  _drawBush(ctx, x, y, s, seed) {
    const r = 12 * s;
    const v1 = hash1(seed * 71.3 + 2.9), v2 = hash1(seed * 33.9 + 0.7);
    const jx = (v1 - 0.5) * r * 0.2;
    ctx.fillStyle = 'rgba(20,40,20,.15)';
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.58, r * 1.2, r * 0.42, 0, 0, TAU); ctx.fill();
    const edge = 'rgba(58,44,26,.7)';
    this._circ(ctx, x - r * 0.62 + jx, y, r * (0.68 + 0.08 * v2), seed > 0.5 ? '#4d8e48' : '#468544', edge, 1.8);
    this._circ(ctx, x + r * 0.6 - jx * 0.6, y + r * 0.05, r * (0.62 + 0.08 * v1), seed > 0.5 ? '#468544' : '#4d8e48', edge, 1.8);
    this._circ(ctx, x + jx * 0.4, y - r * (0.32 + 0.08 * v1), r * (0.76 + 0.08 * v2), '#4d8e48', edge, 1.8);
    ctx.fillStyle = '#c0392b';
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(x + (k - 1) * r * 0.55 + (seed - 0.5) * 4, y - r * 0.2 + ((k * 7) % 3) * 3, 1.8, 0, TAU);
      ctx.fill();
    }
  }

  _drawHay(ctx, x, y) {
    ctx.fillStyle = 'rgba(20,40,20,.16)';
    ctx.beginPath(); ctx.ellipse(x + 3, y + 8, 17, 6, 0, 0, TAU); ctx.fill();
    this._ell(ctx, x, y, 14, 10, 0, '#e8c15e', 'rgba(58,44,26,.7)', 2);
    this._ell(ctx, x - 3, y - 4, 8, 4, -0.2, '#f6dc8c');
    ctx.strokeStyle = '#a07838'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(x, y, 9, 10, 0.3, -1.2, 1.4); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(x, y, 9, 10, -0.3, -1.2, 1.4); ctx.stroke();
    ctx.strokeStyle = '#c2963f'; ctx.lineWidth = 1.6;
    this._line(ctx, x - 4, y - 9, x - 8, y - 14);
    this._line(ctx, x + 3, y - 9, x + 6, y - 14);
  }

  _drawFence(ctx, x, y, half) {
    ctx.strokeStyle = '#40271a'; ctx.lineWidth = 4.5;
    this._line(ctx, x - half, y - 9, x + half, y - 9);
    this._line(ctx, x - half, y - 3, x + half, y - 3);
    ctx.strokeStyle = '#c08a52'; ctx.lineWidth = 2.4;
    this._line(ctx, x - half, y - 9, x + half, y - 9);
    this._line(ctx, x - half, y - 3, x + half, y - 3);
    const n = Math.max(2, Math.round((half * 2) / 20) + 1);
    for (let i = 0; i < n; i++) {
      const px = x - half + (i * (half * 2)) / (n - 1);
      ctx.fillStyle = 'rgba(20,40,20,.16)';
      ctx.beginPath(); ctx.ellipse(px + 2, y + 8, 6, 2.5, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#9a6b3a'; ctx.strokeStyle = '#40271a'; ctx.lineWidth = 2;
      this.rr(ctx, px - 2, y - 14, 4, 18, 1.5); ctx.fill(); ctx.stroke();
    }
  }

  _drawWell(ctx, x, y) {
    ctx.fillStyle = 'rgba(20,40,20,.18)';
    ctx.beginPath(); ctx.ellipse(x + 3, y + 10, 17, 6, 0, 0, TAU); ctx.fill();
    this._circ(ctx, x, y + 2, 11, '#b3ab99', '#4d4638', 2.2);
    this._circ(ctx, x, y + 2, 8, '#ded7c8');
    this._circ(ctx, x, y + 2, 6, '#2f5b6b');
    ctx.strokeStyle = '#40271a'; ctx.lineWidth = 4;
    this._line(ctx, x - 10, y - 4, x - 10, y - 24);
    this._line(ctx, x + 10, y - 4, x + 10, y - 24);
    ctx.strokeStyle = '#9a6b3a'; ctx.lineWidth = 2.5;
    this._line(ctx, x - 10, y - 4, x - 10, y - 24);
    this._line(ctx, x + 10, y - 4, x + 10, y - 24);
    this._line(ctx, x - 13, y - 24, x + 13, y - 24);
    ctx.fillStyle = '#b0463a'; ctx.strokeStyle = '#40241a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x - 15, y - 25); ctx.lineTo(x, y - 36); ctx.lineTo(x + 15, y - 25); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#c9b382'; ctx.lineWidth = 1.4;
    this._line(ctx, x, y - 24, x, y - 10);
    ctx.fillStyle = '#9a6b3a'; ctx.strokeStyle = '#40271a'; ctx.lineWidth = 1.4;
    this.rr(ctx, x - 4, y - 11, 8, 7, 1.5); ctx.fill(); ctx.stroke();
  }

  _drawScarecrow(ctx, x, y) {
    ctx.fillStyle = 'rgba(20,40,20,.15)';
    ctx.beginPath(); ctx.ellipse(x + 2, y + 15, 10, 4, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 3.5;
    this._line(ctx, x, y - 22, x, y + 14);
    this._line(ctx, x - 20, y - 10, x + 20, y - 10);
    ctx.fillStyle = '#c08a52'; ctx.strokeStyle = '#40271a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x - 15, y - 11); ctx.lineTo(x + 15, y - 11); ctx.lineTo(x + 11, y + 8); ctx.lineTo(x - 11, y + 8); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#a33a2a';
    ctx.fillRect(x - 4, y - 4, 6, 6);
    ctx.strokeStyle = '#e8c15e'; ctx.lineWidth = 1.6;
    for (const sx of [-20, 20]) {
      this._line(ctx, x + sx, y - 12, x + sx * 1.12, y - 6);
      this._line(ctx, x + sx, y - 10, x + sx * 1.1, y - 15);
    }
    this._circ(ctx, x, y - 20, 7, '#d9c7a3', '#40271a', 2);
    ctx.fillStyle = '#2b1d12';
    ctx.beginPath(); ctx.arc(x - 2.5, y - 21, 1.2, 0, TAU); ctx.arc(x + 2.5, y - 21, 1.2, 0, TAU); ctx.fill();
    this._ell(ctx, x, y - 26, 10, 3, 0, '#e8c15e', '#8a6a2a', 1.5);
    ctx.fillStyle = '#e8c15e'; ctx.strokeStyle = '#8a6a2a'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y - 27, 5, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
  }

  _drawStump(ctx, x, y) {
    ctx.fillStyle = 'rgba(20,40,20,.16)';
    ctx.beginPath(); ctx.ellipse(x + 2, y + 7, 12, 4, 0, 0, TAU); ctx.fill();
    this._ell(ctx, x, y, 10, 9, 0, '#9a6b3a', INK, 2);
    this._ell(ctx, x, y - 4, 9, 5, 0, '#c08a52', '#6b4726', 1.6);
    ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.ellipse(x, y - 4, 5.5, 3, 0, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(x, y - 4, 2.5, 1.3, 0, 0, TAU); ctx.stroke();
    ctx.strokeStyle = '#4d8e48'; ctx.lineWidth = 1.6;
    this._line(ctx, x + 9, y + 2, x + 12, y - 3);
    ctx.fillStyle = '#6fbf60';
    ctx.beginPath(); ctx.ellipse(x + 13, y - 4, 2.4, 1.4, -0.6, 0, TAU); ctx.fill();
  }

  _drawMushrooms(ctx, x, y, seed) {
    for (let k = 0; k < 2; k++) {
      const px = x + (k ? 6 : -2) + (seed - 0.5) * 4;
      const py = y + (k ? 1 : -2);
      ctx.fillStyle = '#efe6d2'; ctx.strokeStyle = '#4d4638'; ctx.lineWidth = 1.4;
      this.rr(ctx, px - 1.6, py - 3, 3.2, 6, 1.2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#c0392b'; ctx.strokeStyle = '#6b1f14'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(px, py - 3, 4.6, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.beginPath(); ctx.arc(px - 1.5, py - 5, 1, 0, TAU); ctx.arc(px + 1.8, py - 4.4, 0.8, 0, TAU); ctx.fill();
    }
  }

  _drawStone(ctx, x, y, seed) {
    const s = 0.75 + seed * 0.45;
    ctx.fillStyle = 'rgba(20,40,20,.16)';
    ctx.beginPath(); ctx.ellipse(x + 2, y + 5 * s, 9 * s, 3.6 * s, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#a9a59b'; ctx.strokeStyle = 'rgba(58,44,26,.5)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 8 * s, y + 4 * s);
    ctx.lineTo(x - 6 * s, y - 4 * s);
    ctx.lineTo(x + 1 * s, y - 6 * s);
    ctx.lineTo(x + 7 * s, y - 1 * s);
    ctx.lineTo(x + 6 * s, y + 4 * s);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.28)';
    ctx.beginPath();
    ctx.moveTo(x - 6 * s, y - 4 * s);
    ctx.lineTo(x + 1 * s, y - 6 * s);
    ctx.lineTo(x - 1 * s, y - 1 * s);
    ctx.closePath(); ctx.fill();
  }

  _drawFlowerCluster(ctx, x, y, seed) {
    const cols = ['#fff3b0', '#ffd1dc', '#ff7a6b', '#a9c7ff'];
    const dr = mulberry32(Math.floor(seed * 1e9) + 7);
    const n = 4 + Math.floor(dr() * 3);
    for (let i = 0; i < n; i++) {
      const fx = x + (dr() - 0.5) * 26, fy = y + (dr() - 0.5) * 20;
      ctx.fillStyle = cols[Math.floor(dr() * 4)];
      ctx.beginPath(); ctx.arc(fx, fy, 2.3, 0, TAU); ctx.fill();
      ctx.fillStyle = '#e8b23a';
      ctx.beginPath(); ctx.arc(fx, fy, 0.9, 0, TAU); ctx.fill();
    }
  }

  // ---------- 通用装饰与细节（非经典关：随机散布，沿用同一套画法与避让规则） ----------

  _bakeDecorGeneric(ctx) {
    const rng = mulberry32(SCENE.seed + 101);
    this._dr = rng;
    const T = { trees: [], bushes: [], hays: [], fences: [], flowers: [], mushrooms: [], stumps: [], rocks: [] };
    const place = (list, n, vis, tall, allowField, sMin, sMax, gap) => {
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 80; k++) {
          const x = 0.55 + rng() * (COLS - 1.1);
          const y = 0.62 + rng() * (ROWS - 1.24);
          if (!this.canPlace(x, y, vis, tall, allowField)) continue;
          let ok = true;
          for (const o of list) {
            if (o.x != null && Math.hypot(o.x - x, o.y - y) < (o.rvis || vis) + vis + gap) { ok = false; break; }
          }
          if (!ok) continue;
          list.push({ x, y, s: sMin + rng() * (sMax - sMin), seed: rng(), rvis: vis });
          break;
        }
      }
    };
    place(T.trees, 20, 0.4, true, false, 0.85, 1.3, 0.4);
    place(T.bushes, 16, 0.3, false, false, 0.8, 1.15, 0.45);
    place(T.hays, 4, 0.26, false, true, 1, 1, 0.9);
    place(T.stumps, 4, 0.18, false, false, 1, 1, 0.8);
    place(T.mushrooms, 8, 0.08, false, true, 1, 1, 0.6);
    place(T.rocks, 12, 0.09, false, true, 1, 1, 0.5);
    place(T.flowers, 22, 0.08, false, true, 1, 1, 0.3);
    // v0.8 场景特有装饰：原野花门 / 峡谷岩柱·骨骸·旱棘 / 残垣古道遗迹石柱
    const extras = { gates: [], hoodoos: [], bones: [], thorns: [], columns: [] };
    if (SCENE.id === 'meadow') {
      place(extras.gates, 2, 0.34, true, false, 1, 1, 2.4);
    }
    if (SCENE.id === 'canyon') {
      place(extras.hoodoos, 4, 0.42, true, false, 0.9, 1.25, 1.6);
      place(extras.bones, 3, 0.16, false, true, 1, 1, 1.4);
      place(extras.thorns, 6, 0.2, false, true, 0.85, 1.2, 0.9);
    }
    if (SCENE.id === 'ruins') {
      place(extras.columns, 4, 0.36, true, false, 0.9, 1.2, 1.8);
      place(extras.bones, 3, 0.15, false, true, 1, 1, 1.5);
      place(extras.hoodoos, 2, 0.34, true, false, 0.9, 1.1, 1.8);
    }
    // 篱笆 3 段（水平，整段需可落位）
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 70; k++) {
        const x = 3.6 + rng() * (COLS - 7.2), y = 1.0 + rng() * (ROWS - 2.0), half = 0.85 + rng() * 0.55;
        let ok = true;
        for (let s = -2; s <= 2 && ok; s++) if (!this.canPlace(x + (half * s) / 2, y, 0.08, false, false)) ok = false;
        if (!ok) continue;
        let bad = false;
        for (const f of T.fences) if (Math.hypot(f.x - x, f.y - y) < 3.2) bad = true;
        for (const o of T.trees) if (Math.abs(o.y - y) < 0.5 && Math.abs(o.x - x) < half + 0.3) bad = true;
        for (const h of T.hays) if (Math.hypot(h.x - x, h.y - y) < half + 0.4) bad = true;
        if (bad) continue;
        T.fences.push({ x, y, half });
        break;
      }
    }
    // 绘制（层次顺序同经典关）
    for (const t of T.trees) this._drawTree(ctx, t.x * CELL, t.y * CELL, t.s, t.seed);
    for (const b of T.bushes) this._drawBush(ctx, b.x * CELL, b.y * CELL, b.s, b.seed);
    for (const h of T.hays) this._drawHay(ctx, h.x * CELL, h.y * CELL);
    for (const f of T.fences) this._drawFence(ctx, f.x * CELL, f.y * CELL, f.half * CELL);
    for (const s of T.stumps) this._drawStump(ctx, s.x * CELL, s.y * CELL);
    for (const m of T.mushrooms) this._drawMushrooms(ctx, m.x * CELL, m.y * CELL, m.seed);
    for (const r of T.rocks) this._drawStone(ctx, r.x * CELL, r.y * CELL, r.seed);
    for (const f of T.flowers) this._drawFlowerCluster(ctx, f.x * CELL, f.y * CELL, f.seed);
    for (const g of extras.gates) this._drawFlowerGate(ctx, g.x * CELL, g.y * CELL, g.seed);
    for (const hd of extras.hoodoos) this._drawHoodoo(ctx, hd.x * CELL, hd.y * CELL, hd.s, hd.seed);
    for (const bn of extras.bones) this._drawBones(ctx, bn.x * CELL, bn.y * CELL, bn.seed);
    for (const th of extras.thorns) this._drawDryThorn(ctx, th.x * CELL, th.y * CELL, th.s, th.seed);
    for (const c of extras.columns) this._drawRuinedColumn(ctx, c.x * CELL, c.y * CELL, c.seed);
    this._bakeGrassTufts(ctx, 640);
    this._bakeLeaves(ctx, 50, T.trees);
    try {
      console.info('[renderer] 通用装饰: 树' + T.trees.length + ' 灌木' + T.bushes.length + ' 干草垛' + T.hays.length
        + ' 篱笆' + T.fences.length + ' 花丛' + T.flowers.length + ' 蘑菇' + T.mushrooms.length
        + ' 树桩' + T.stumps.length + ' 石块' + T.rocks.length + ' 草簇640 落叶50'
        + (extras.gates.length ? ' 花门' + extras.gates.length : '')
        + (extras.hoodoos.length ? ' 岩柱' + extras.hoodoos.length : '')
        + (extras.bones.length ? ' 骨骸' + extras.bones.length : '')
        + (extras.thorns.length ? ' 旱棘' + extras.thorns.length : ''));
    } catch (e) { /* 忽略 */ }
  }

  _bakeDetailsGeneric(ctx) {
    const rng = mulberry32(SCENE.seed + 202);
    const list = [];
    const put = (vis, tall, gap) => {
      for (let k = 0; k < 90; k++) {
        const x = 0.6 + rng() * (COLS - 1.2), y = 0.7 + rng() * (ROWS - 1.4);
        if (!this.canPlace(x, y, vis, tall, false)) continue;
        let ok = true;
        for (const o of list) if (Math.hypot(o.x - x, o.y - y) < gap) { ok = false; break; }
        if (!ok) continue;
        const o = { x, y, s: 0.9 + rng() * 0.3, seed: rng() };
        list.push(o);
        return o;
      }
      return null;
    };
    const hedges = [], signs = [], carts = [], barrels = [];
    for (let i = 0; i < 8; i++) { const o = put(0.22, false, 1.2); if (o) hedges.push(o); }
    for (let i = 0; i < 2; i++) { const o = put(0.14, false, 1.5); if (o) signs.push(o); }
    { const o = put(0.36, false, 1.8); if (o) carts.push(o); }
    { const o = put(0.16, false, 1.5); if (o) barrels.push(o); }
    for (const h of hedges) this._drawHedge(ctx, h.x * CELL, h.y * CELL, h.s, h.seed);
    for (const s of signs) this._drawSignpost(ctx, s.x * CELL, s.y * CELL);
    for (const c of carts) this._drawCart(ctx, c.x * CELL, c.y * CELL);
    for (const b of barrels) this._drawBarrel(ctx, b.x * CELL, b.y * CELL);
    // 牧草田里的绵羊（有牧草田时）
    if (!FIELD_PASTURE.empty) {
      const f = FIELD_PASTURE;
      const fx = (t) => (f.x0 + (f.x1 - f.x0) * t) * CELL;
      const fy = (t) => (f.y0 + (f.y1 - f.y0) * t) * CELL;
      this._drawSheep(ctx, fx(0.28), fy(0.58), 0.92, false);
      this._drawSheep(ctx, fx(0.58), fy(0.4), 1.02, true);
      this._drawSheep(ctx, fx(0.8), fy(0.66), 0.84, false);
    }
    // 池塘生态（有池塘时）
    if (POND.rx > 0.01) {
      // v0.8：水鸭 2（峡谷灰烬水域不放）
      if (SCENE.id !== 'canyon') {
        this._drawDuck(ctx, POND.x * CELL - POND.rx * CELL * 0.35, POND.y * CELL - POND.ry * CELL * 0.15, false);
        this._drawDuck(ctx, POND.x * CELL + POND.rx * CELL * 0.3, POND.y * CELL + POND.ry * CELL * 0.3, true);
      }
      const px = POND.x * CELL, py = POND.y * CELL, prx = POND.rx * CELL, pry = POND.ry * CELL;
      this._drawLily(ctx, px - prx * 0.48, py - pry * 0.1, 12, 0.3, false);
      this._drawLily(ctx, px + prx * 0.26, py + pry * 0.28, 10, -0.5, true);
      this._drawLily(ctx, px - prx * 0.14, py - pry * 0.34, 8, 1.8, false);
      this._drawLotus(ctx, px + prx * 0.24, py + pry * 0.26, 1);
      ctx.strokeStyle = '#5d8f4b'; ctx.lineWidth = 2; ctx.lineCap = 'round';
      for (const rd of [[-1.02, -0.82], [1.02, -0.62]]) {
        const cx = px + prx * rd[0], cy = py + pry * rd[1];
        ctx.beginPath();
        for (let k = -2; k <= 2; k++) {
          ctx.moveTo(cx + k * 2.4, cy);
          ctx.lineTo(cx + k * 3.1, cy - 13 - Math.abs(k % 2) * 5);
        }
        ctx.stroke();
        ctx.fillStyle = '#6b4726';
        for (const k of [-1, 1]) {
          ctx.beginPath();
          ctx.ellipse(cx + k * 3.1, cy - 15 - (k === 1 ? 4 : 0), 1.9, 4.6, 0, 0, TAU);
          ctx.fill();
        }
      }
    }
    // 风车（地图主题装饰）
    if (SCENE.windmill) this._bakeWindmill(ctx, SCENE.windmill.x * CELL, SCENE.windmill.y * CELL);
    try {
      console.info('[renderer] 通用细节: 树篱' + hedges.length + ' 路标' + signs.length + ' 干草车' + carts.length + ' 木桶' + barrels.length);
    } catch (e) { /* 忽略 */ }
  }

  _bakeWindmill(ctx, x, y) {
    ctx.fillStyle = 'rgba(20,40,20,.2)';
    ctx.beginPath(); ctx.ellipse(x + 6, y + 12, 27, 9, 0, 0, TAU); ctx.fill();
    // 塔身（灰泥 + 木梁）
    ctx.fillStyle = '#e6dcc6'; ctx.strokeStyle = INK; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(x - 17, y + 10); ctx.lineTo(x - 11, y - 34); ctx.lineTo(x + 11, y - 34); ctx.lineTo(x + 17, y + 10); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#8a5a30'; ctx.lineWidth = 2;
    this._line(ctx, x - 15, y - 8, x + 15, y - 8);
    this._line(ctx, x - 13, y - 22, x + 13, y - 22);
    ctx.fillStyle = '#8a5a30'; ctx.strokeStyle = '#40241a'; ctx.lineWidth = 1.6;
    this._arch(ctx, x, y + 2, 6, y - 8, y + 10); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffd98a'; this.rr(ctx, x - 3, y - 31, 6, 7, 1.5); ctx.fill();
    // 锥顶
    ctx.fillStyle = '#b0463a'; ctx.strokeStyle = INK; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(x - 16, y - 34); ctx.lineTo(x, y - 56); ctx.lineTo(x + 16, y - 34); ctx.closePath(); ctx.fill(); ctx.stroke();
    // 四叶风车（木骨架 + 帆布）
    const hx = x, hy = y - 38;
    for (let k = 0; k < 4; k++) {
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(k * Math.PI / 2 + 0.52);
      ctx.fillStyle = '#6b4726'; ctx.strokeStyle = '#40271a'; ctx.lineWidth = 1.6;
      this.rr(ctx, 0, -2.2, 34, 4.4, 1.5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#f5ead0'; ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 1.4;
      this.rr(ctx, 8, 2.2, 24, 11, 1.5); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(138,106,58,.55)'; ctx.lineWidth = 1;
      this._line(ctx, 12, 2.2, 12, 13.2); this._line(ctx, 19, 2.2, 19, 13.2); this._line(ctx, 26, 2.2, 26, 13.2);
      ctx.restore();
    }
    this._circ(ctx, hx, hy, 4.6, '#6b4726', INK, 1.8);
    // 门口草簇
    ctx.strokeStyle = '#5d8f4b'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x - 19, y + 10); ctx.lineTo(x - 22, y + 3);
    ctx.moveTo(x + 19, y + 10); ctx.lineTo(x + 22, y + 4);
    ctx.stroke();
  }

  // ================= T29 生活化小景（Story set）：KR 式场景叙事装饰 =================
  // 独立随机流 + 复用 _place 避让（路径 / 塔位 / 集结点 / 出怪口 / 基地 / 水域 / 田块）；
  // 全部一次性烘焙进静态层，不进动态帧预算。
  _bakeStorySet(ctx) {
    const th = SCENE.theme;
    const pal = STORY_PAL[th] || STORY_PAL.green;
    const rng = mulberry32((SCENE.seed % 7919) + 4297);
    const prevDr = this._dr, prevMissed = this._missed;
    this._dr = rng;
    this._missed = [];
    const L = [];
    const place = (kind, n, vis, tall, allowField) => {
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 26; k++) {
          const nx = 1.2 + rng() * (COLS - 2.4), ny = 1.2 + rng() * (ROWS - 2.4);
          if (this._place(L, kind, nx, ny, vis, tall, 1, allowField)) break;
        }
      }
    };
    if (th === 'frost') { place('campfire', 1, 0.34, false, false); place('crate', 2, 0.22, false, true); place('barrel', 1, 0.2, false, false); place('palisade', 2, 0.3, false, false); place('tent', 1, 0.4, true, false); place('lantern', 2, 0.16, false, false); }
    else if (th === 'marsh') { place('campfire', 2, 0.34, false, false); place('crate', 1, 0.22, false, true); place('barrel', 2, 0.2, false, false); place('palisade', 2, 0.3, false, false); place('tent', 1, 0.4, true, false); place('lantern', 2, 0.16, false, false); }
    else if (th === 'dunes') { place('campfire', 1, 0.34, false, false); place('crate', 2, 0.22, false, true); place('barrel', 1, 0.2, false, false); place('palisade', 1, 0.3, false, false); place('tent', 2, 0.4, true, false); place('lantern', 2, 0.16, false, false); }
    else { place('campfire', 2, 0.34, false, false); place('crate', 2, 0.22, false, true); place('barrel', 2, 0.2, false, false); place('palisade', 2, 0.3, false, false); place('tent', 1, 0.4, true, false); place('lantern', 2, 0.16, false, false); }
    for (const o of L) {
      const px = o.x * CELL, py = o.y * CELL;
      if (o.kind === 'campfire') this._storyCampfire(ctx, px, py, o.seed, pal, th);
      else if (o.kind === 'crate') this._storyCrates(ctx, px, py, o.seed, pal, th);
      else if (o.kind === 'barrel') this._storyBarrels(ctx, px, py, o.seed, pal, th);
      else if (o.kind === 'palisade') this._storyPalisade(ctx, px, py, o.seed, pal, th);
      else if (o.kind === 'tent') this._storyTent(ctx, px, py, o.seed, pal, th);
      else if (o.kind === 'lantern') this._storyLantern(ctx, px, py, o.seed, pal, th);
    }
    this._dr = prevDr; this._missed = prevMissed;
  }

  // 小景通用落影（冷紫黑，统一光源左上 45°）
  _storyShadow(ctx, x, y, rx, ry) {
    ctx.fillStyle = 'rgba(16,12,30,.28)';
    ctx.beginPath(); ctx.ellipse(x + 2, y + 2, rx, ry, 0, 0, TAU); ctx.fill();
  }

  // 篝火堆：石圈 + 交叉柴 + 余烬辉光 + 火舌 + 火星
  _storyCampfire(ctx, x, y, seed, pal, th) {
    const warm = th === 'marsh' ? '150,230,120' : th === 'frost' ? '170,215,255' : '255,170,70';
    const g = ctx.createRadialGradient(x, y - 4, 2, x, y - 4, 34);
    g.addColorStop(0, 'rgba(' + warm + ',.42)');
    g.addColorStop(0.55, 'rgba(' + warm + ',.14)');
    g.addColorStop(1, 'rgba(' + warm + ',0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y - 4, 34, 0, TAU); ctx.fill();
    this._storyShadow(ctx, x, y + 2, 17, 6.5);
    // 交叉柴
    for (const l of [[-10, 3, 10, -3], [-9, -4, 9, 4]]) {
      ctx.beginPath(); ctx.moveTo(x + l[0], y + l[1]); ctx.lineTo(x + l[2], y + l[3]);
      ctx.strokeStyle = SB.INK; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = pal.wood; ctx.lineWidth = 3.4; ctx.stroke();
      ctx.strokeStyle = pal.woodL; ctx.lineWidth = 1.1; ctx.stroke();
    }
    // 火舌（静态相位）
    ctx.save();
    this._flame(ctx, x, y + 1, 6.5, th === 'frost' ? 13 : 16, 0.4 + seed * 4, 0.95);
    ctx.restore();
    // 石圈（前侧石块，左上受光）
    for (let k = 0; k < 7; k++) {
      const a = k * TAU / 7 + seed * 2.4;
      const sx = x + Math.cos(a) * 15.5, sy = y + 2 + Math.sin(a) * 6.4;
      if (Math.sin(a) < 0.15) continue;
      pEll(ctx, sx, sy, 4.2, 3.0, 0, 0, 0);
      ctx.fillStyle = Math.cos(a) * 0.6 + Math.sin(a) * 0.4 < 0 ? pal.stone : lit(pal.stone, -0.32);
      ctx.fill(); ink(ctx, SB.INK, 1.7);
    }
    // 火星
    ctx.fillStyle = '#fff3b0';
    for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.arc(x - 6 + k * 6 + hash1(seed * 9 + k) * 4, y - 19 - k * 3 - hash1(seed + k) * 4, 1.3, 0, TAU); ctx.fill(); }
  }

  // 木箱 + 南瓜/陶罐堆（补给堆）
  _storyCrates(ctx, x, y, seed, pal, th) {
    this._storyShadow(ctx, x + 1, y + 6, 22, 7);
    const crate = (cx, cy, w, h, rot) => {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
      pRr(ctx, -w / 2, -h, w, h, 2.2);
      ctx.fillStyle = pal.wood; ctx.fill();
      ctx.save(); ctx.clip();
      ctx.fillStyle = lit(pal.wood, 0.32); ctx.fillRect(-w / 2, -h, w * 0.55, h);
      ctx.fillStyle = lit(pal.wood, -0.32); ctx.fillRect(w * 0.12, -h, w * 0.42, h);
      ctx.strokeStyle = pal.woodD; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(-w / 2, -h * 0.5); ctx.lineTo(w / 2, -h * 0.5); ctx.stroke();
      ctx.strokeStyle = lit(pal.woodL, 0.2); ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(-w / 2 + 1, -h + 2.4); ctx.lineTo(w / 2 - 1, -h + 2.4); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = pal.woodD; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(-w / 2 + 1, -h + 1); ctx.lineTo(-w / 2 + 1, -1); ctx.moveTo(w / 2 - 1, -h + 1); ctx.lineTo(w / 2 - 1, -1); ctx.stroke();
      ink(ctx, SB.INK, 2.0);
      ctx.restore();
    };
    crate(x - 9, y + 5, 20, 17, -0.04);
    crate(x + 7, y + 5, 16, 13, 0.05);
    crate(x - 3, y - 11, 15, 12, -0.1 + seed * 0.2);
    // 南瓜 / 陶罐 2 只（左上高光 + 棱线）
    const gourd = (gx, gy, r, col, hi) => {
      pEll(ctx, gx, gy, r, r * 0.86, 0, 0, 0);
      ctx.fillStyle = col; ctx.fill();
      ctx.save(); ctx.clip();
      ctx.strokeStyle = 'rgba(70,30,8,.5)'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(gx - r * 0.36, gy - r); ctx.quadraticCurveTo(gx - r * 0.6, gy, gx - r * 0.3, gy + r); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(gx + r * 0.36, gy - r); ctx.quadraticCurveTo(gx + r * 0.6, gy, gx + r * 0.3, gy + r); ctx.stroke();
      ctx.fillStyle = hi; ctx.globalAlpha = 0.55;
      ctx.beginPath(); ctx.ellipse(gx - r * 0.34, gy - r * 0.36, r * 0.34, r * 0.24, -0.5, 0, TAU); ctx.fill();
      ctx.restore();
      ink(ctx, SB.INK, 1.7);
      ctx.beginPath(); ctx.moveTo(gx, gy - r * 0.86); ctx.quadraticCurveTo(gx + 1.6, gy - r * 1.3, gx + 3.4, gy - r * 1.24);
      ctx.strokeStyle = SB.INK; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#5f8a3a'; ctx.lineWidth = 1.6; ctx.stroke();
    };
    gourd(x + 18, y + 3, 6.4, pal.pot, pal.potHi);
    gourd(x - 21, y + 4, 5.2, pal.pot, pal.potHi);
  }

  // 酒桶堆（鼓腹桶 + 铁箍 + 铆钉 + 斜靠酒牌）
  _storyBarrels(ctx, x, y, seed, pal, th) {
    this._storyShadow(ctx, x + 1, y + 5, 21, 7);
    const barrel = (bx, by, w, h) => {
      ctx.beginPath();
      ctx.moveTo(bx - w * 0.42, by - h);
      ctx.quadraticCurveTo(bx - w * 0.68, by - h * 0.5, bx - w * 0.42, by);
      ctx.lineTo(bx + w * 0.42, by);
      ctx.quadraticCurveTo(bx + w * 0.68, by - h * 0.5, bx + w * 0.42, by - h);
      ctx.closePath();
      ctx.fillStyle = pal.wood; ctx.fill();
      ctx.save(); ctx.clip();
      ctx.fillStyle = lit(pal.wood, 0.34); ctx.fillRect(bx - w, by - h, w * 0.56, h);
      ctx.fillStyle = lit(pal.wood, -0.34); ctx.fillRect(bx + w * 0.16, by - h, w * 0.6, h);
      ctx.strokeStyle = pal.woodD; ctx.lineWidth = 1.2;
      for (const q of [-0.24, 0, 0.24]) { ctx.beginPath(); ctx.moveTo(bx + q * w, by - h); ctx.lineTo(bx + q * w * 1.06, by); ctx.stroke(); }
      ctx.restore();
      for (const q of [0.24, 0.74]) {
        const yy = by - h * q;
        ctx.fillStyle = '#6f7f96'; ctx.fillRect(bx - w * 0.62, yy - 1.8, w * 1.24, 3.6);
        ctx.fillStyle = 'rgba(255,255,255,.4)'; ctx.fillRect(bx - w * 0.5, yy - 1.5, w * 0.5, 1.1);
        ctx.strokeStyle = SB.INK; ctx.lineWidth = 1.3; ctx.strokeRect(bx - w * 0.62, yy - 1.8, w * 1.24, 3.6);
      }
      ink(ctx, SB.INK, 2.1);
      pEll(ctx, bx, by - h, w * 0.42, w * 0.17, 0, 0, 0);
      ctx.fillStyle = lit(pal.wood, 0.42); ctx.fill(); ink(ctx, SB.INK, 1.7);
    };
    barrel(x - 7, y + 4, 17, 22);
    barrel(x + 10, y + 5, 14, 18);
    barrel(x + 2, y - 14, 13, 15);
    ctx.save(); ctx.translate(x - 22, y + 2); ctx.rotate(-0.22);
    pRr(ctx, -7, -12, 14, 12, 2); ctx.fillStyle = pal.woodL; ctx.fill(); ink(ctx, SB.INK, 1.8);
    ctx.strokeStyle = pal.woodD; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(0, -6, 3.4, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -9.4); ctx.lineTo(0, -2.6); ctx.stroke();
    ctx.restore();
  }

  // 木栅（削尖木桩 + 两道横绳 + 草根）
  _storyPalisade(ctx, x, y, seed, pal, th) {
    this._storyShadow(ctx, x, y + 4, 24, 5.5);
    const hs = [15, 21, 18, 23, 16];
    for (let k = 0; k < 5; k++) {
      const sx = x - 18 + k * 9 + (hash1(seed * 7 + k) - 0.5) * 1.6;
      const h = hs[k] + (hash1(seed + k * 3) - 0.5) * 3;
      const lean = (hash1(seed * 3 + k) - 0.5) * 0.1;
      ctx.save(); ctx.translate(sx, y + 3); ctx.rotate(lean);
      ctx.beginPath();
      ctx.moveTo(-4, 0); ctx.lineTo(-4.4, -h + 4); ctx.lineTo(0, -h - 3.5); ctx.lineTo(4.4, -h + 4); ctx.lineTo(4, 0); ctx.closePath();
      ctx.fillStyle = k % 2 ? pal.wood : lit(pal.wood, -0.14); ctx.fill();
      ctx.save(); ctx.clip();
      ctx.fillStyle = lit(pal.wood, 0.34); ctx.fillRect(-5, -h - 4, 4.4, h + 6);
      ctx.fillStyle = lit(pal.wood, -0.36); ctx.fillRect(1.6, -h - 4, 4, h + 6);
      ctx.strokeStyle = pal.woodD; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(-0.6, -h); ctx.lineTo(-0.2, 0); ctx.stroke();
      ctx.restore();
      ink(ctx, SB.INK, 2.0);
      ctx.restore();
    }
    for (const yy of [y - 7, y - 1]) {
      ctx.strokeStyle = SB.INK; ctx.lineWidth = 3.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x - 21, yy); ctx.quadraticCurveTo(x, yy + 2.4, x + 21, yy - 0.6); ctx.stroke();
      ctx.strokeStyle = '#d9b46a'; ctx.lineWidth = 1.9; ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(70,120,52,.85)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    for (const gx of [-19, -7, 6, 19]) {
      ctx.beginPath(); ctx.moveTo(x + gx, y + 4); ctx.lineTo(x + gx - 2, y - 1); ctx.moveTo(x + gx, y + 4); ctx.lineTo(x + gx + 2.4, y); ctx.stroke();
    }
  }

  // 小帐篷（帆布双坡 + 彩条 + 门帘 + 顶旗 + 地钉）
  _storyTent(ctx, x, y, seed, pal, th) {
    this._storyShadow(ctx, x + 2, y + 6, 26, 7.5);
    const W2 = 22, H2 = 27;
    ctx.beginPath();
    ctx.moveTo(x - W2, y + 5); ctx.lineTo(x, y - H2); ctx.lineTo(x + W2, y + 5); ctx.closePath();
    ctx.fillStyle = pal.cloth; ctx.fill();
    ctx.save(); ctx.clip();
    // 右坡背光（冷色影）
    ctx.fillStyle = lit(pal.cloth, -0.34);
    ctx.beginPath(); ctx.moveTo(x + 1, y - H2); ctx.lineTo(x + W2 + 2, y + 6); ctx.lineTo(x + 6, y + 6); ctx.closePath(); ctx.fill();
    // 彩条
    ctx.fillStyle = pal.stripe;
    ctx.beginPath(); ctx.moveTo(x - 10, y + 6); ctx.lineTo(x - 0.4, y - H2); ctx.lineTo(x + 3.4, y - H2); ctx.lineTo(x - 4, y + 6); ctx.closePath(); ctx.fill();
    // 左坡亮面
    ctx.fillStyle = 'rgba(255,255,255,.2)';
    ctx.beginPath(); ctx.moveTo(x - W2, y + 5); ctx.lineTo(x, y - H2); ctx.lineTo(x - 6, y - H2 * 0.72); ctx.lineTo(x - W2 * 0.84, y + 5); ctx.closePath(); ctx.fill();
    ctx.restore();
    // 门洞（暗紫内影 + 卷帘）
    ctx.beginPath(); ctx.moveTo(x - 6.5, y + 5); ctx.lineTo(x - 1.4, y - 8); ctx.lineTo(x + 4, y + 5); ctx.closePath();
    ctx.fillStyle = '#241a2e'; ctx.fill(); ink(ctx, SB.INK, 1.8);
    ctx.fillStyle = pal.stripe;
    ctx.beginPath(); ctx.moveTo(x - 1.4, y - 8); ctx.lineTo(x + 4.2, y - 6.4); ctx.lineTo(x + 6.4, y + 2.4); ctx.lineTo(x + 4, y + 1.2); ctx.closePath(); ctx.fill(); ink(ctx, SB.INK, 1.5);
    // 主轮廓 + 左坡受光亮棱
    ctx.beginPath(); ctx.moveTo(x - W2, y + 5); ctx.lineTo(x, y - H2); ctx.lineTo(x + W2, y + 5); ctx.closePath();
    ink(ctx, SB.INK, 2.4);
    ctx.strokeStyle = 'rgba(255,250,232,.65)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x - W2 + 3, y + 2.4); ctx.lineTo(x - 1.4, y - H2 + 4); ctx.stroke();
    // 地钉拉绳
    for (const sgn of [-1, 1]) {
      ctx.strokeStyle = SB.INK; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(x + sgn * (W2 - 2), y - H2 * 0.42); ctx.lineTo(x + sgn * (W2 + 9), y + 6.4); ctx.stroke();
      ctx.strokeStyle = '#e4d4a8'; ctx.lineWidth = 1.1; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + sgn * (W2 + 9), y + 6.4); ctx.lineTo(x + sgn * (W2 + 11), y + 1.4);
      ctx.strokeStyle = SB.INK; ctx.lineWidth = 3.2; ctx.stroke(); ctx.strokeStyle = pal.wood; ctx.lineWidth = 1.8; ctx.stroke();
    }
    // 顶杆 + 三角小旗（描边与 _pennant 波形严格同参）
    ctx.strokeStyle = SB.INK; ctx.lineWidth = 3.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y - H2 + 2); ctx.lineTo(x, y - H2 - 10); ctx.stroke();
    ctx.strokeStyle = pal.woodL; ctx.lineWidth = 1.7; ctx.stroke();
    const fy = y - H2 - 10, fl = 12, fh = 7, wv = Math.sin(seed * 3) * 2 * this.motion, wv2 = Math.sin(seed * 3 + 1.1) * 1.2 * this.motion;
    ctx.fillStyle = pal.stripe;
    ctx.beginPath(); ctx.moveTo(x, fy); ctx.lineTo(x + fl * 0.55, fy + fh * 0.35 + wv2); ctx.lineTo(x + fl, fy + fh * 0.5 + wv); ctx.lineTo(x + fl * 0.55, fy + fh * 0.75 + wv2); ctx.lineTo(x, fy + fh); ctx.closePath(); ctx.fill();
    ink(ctx, SB.INK, 1.9);
    pCirc(ctx, x, fy - 0.5, 2.4); ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, SB.INK, 1.4);
  }

  // 灯柱（木柱 + 挑臂 + 吊灯 + 主题色光晕；marsh=毒绿菌灯 / frost=冰晶灯）
  _storyLantern(ctx, x, y, seed, pal, th) {
    this._storyShadow(ctx, x, y + 3, 11, 4.2);
    const H2 = 32;
    const sc = th === 'marsh' ? '150,235,120' : th === 'frost' ? '170,220,255' : '255,214,120';
    const lx = x + 10, ly = y - H2 + 8;
    const g = ctx.createRadialGradient(lx, ly, 1, lx, ly, 26);
    g.addColorStop(0, 'rgba(' + sc + ',.42)');
    g.addColorStop(0.5, 'rgba(' + sc + ',.14)');
    g.addColorStop(1, 'rgba(' + sc + ',0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(lx, ly, 26, 0, TAU); ctx.fill();
    // 石墩 + 柱
    pEll(ctx, x, y + 2, 6.4, 3.6, 0, 0, 0); ctx.fillStyle = pal.stone; ctx.fill(); ink(ctx, SB.INK, 1.8);
    pRr(ctx, x - 2.6, y - H2, 5.2, H2 + 2, 1.4);
    ctx.fillStyle = pal.wood; ctx.fill();
    ctx.fillStyle = lit(pal.wood, 0.38); ctx.fillRect(x - 2.4, y - H2, 2.0, H2);
    ink(ctx, SB.INK, 2.0);
    // 挑臂
    ctx.strokeStyle = SB.INK; ctx.lineWidth = 4.4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y - H2 + 2); ctx.quadraticCurveTo(x + 5, y - H2 - 4, x + 11, y - H2 + 1); ctx.stroke();
    ctx.strokeStyle = pal.wood; ctx.lineWidth = 2.2; ctx.stroke();
    // 吊灯（墨线灯架 + 发光灯芯）
    const lampCol = th === 'marsh' ? '#a8f07a' : th === 'frost' ? '#bfe8ff' : '#ffe38a';
    ctx.strokeStyle = SB.INK; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(lx, y - H2 + 2); ctx.lineTo(lx, ly - 6); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(lx - 5.4, ly - 6); ctx.lineTo(lx + 5.4, ly - 6); ctx.lineTo(lx + 4, ly + 5); ctx.lineTo(lx - 4, ly + 5); ctx.closePath();
    ctx.fillStyle = '#2a2028'; ctx.fill(); ink(ctx, SB.INK, 1.9);
    pRr(ctx, lx - 3, ly - 4.8, 6, 8.2, 2); ctx.fillStyle = lampCol; ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.fillRect(lx - 1.6, ly - 3.6, 1.6, 4);
    pRr(ctx, lx - 4.4, ly + 4.4, 8.8, 2.4, 1); ctx.fillStyle = '#3a2c22'; ctx.fill(); ink(ctx, SB.INK, 1.5);
    ctx.strokeStyle = '#d9b46a'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x - 2.6, y - 10); ctx.lineTo(x + 2.6, y - 8.4); ctx.moveTo(x - 2.6, y - 7.4); ctx.lineTo(x + 2.6, y - 5.8); ctx.stroke();
  }

  // ---------- 出生口（红岩矿洞 + 火把支架） ----------

  _arch(ctx, cx, cy, hw, topY, botY) {
    ctx.beginPath();
    ctx.moveTo(cx - hw, botY);
    ctx.lineTo(cx - hw, cy);
    ctx.quadraticCurveTo(cx - hw, topY, cx, topY);
    ctx.quadraticCurveTo(cx + hw, topY, cx + hw, cy);
    ctx.lineTo(cx + hw, botY);
    ctx.closePath();
  }

  _bakeSpawn(ctx) {
    const x = PATH.points[0].x * CELL;
    const y = PATH.points[0].y * CELL;
    ctx.fillStyle = 'rgba(24,38,22,.25)';
    ctx.beginPath(); ctx.ellipse(x - 6, y + 48, 82, 20, 0, 0, TAU); ctx.fill();
    // 红岩崖体
    this._ell(ctx, x - 30, y - 4, 60, 74, -0.1, '#8d6e5a', '#5a4034', 3);
    this._ell(ctx, x - 52, y + 34, 40, 34, 0, '#6f5244', '#4a352c', 2.5);
    this._ell(ctx, x + 2, y - 54, 46, 32, 0, '#a8846a', '#6b4a3a', 2.5);
    ctx.fillStyle = 'rgba(168,132,106,.6)';
    ctx.beginPath(); ctx.moveTo(x - 70, y - 22); ctx.lineTo(x - 30, y - 52); ctx.lineTo(x - 18, y - 8); ctx.lineTo(x - 48, y + 14); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(111,82,68,.65)';
    ctx.beginPath(); ctx.moveTo(x - 62, y + 10); ctx.lineTo(x - 26, y + 2); ctx.lineTo(x - 34, y + 40); ctx.lineTo(x - 60, y + 34); ctx.closePath(); ctx.fill();
    // 矿洞拱门（石圈 + 黑洞口）
    const cx = x + 8, topY = y - 26, botY = y + 44;
    this._arch(ctx, cx, y + 8, 32, topY - 3, botY); ctx.fillStyle = '#3d3428'; ctx.fill();
    this._arch(ctx, cx, y + 8, 29, topY + 1, botY); ctx.fillStyle = '#6f6353'; ctx.fill();
    const g = ctx.createRadialGradient(cx, y + 22, 4, cx, y + 22, 50);
    g.addColorStop(0, '#3a1510'); g.addColorStop(0.5, '#2a0d0b'); g.addColorStop(1, '#120605');
    this._arch(ctx, cx, y + 8, 24, topY + 7, botY);
    ctx.fillStyle = g; ctx.fill();
    // 洞口木框梁
    ctx.fillStyle = '#6b4726'; ctx.strokeStyle = '#3a2414'; ctx.lineWidth = 2;
    this.rr(ctx, cx - 34, y + 8, 6, 36, 2); ctx.fill(); ctx.stroke();
    this.rr(ctx, cx + 28, y + 8, 6, 36, 2); ctx.fill(); ctx.stroke();
    this.rr(ctx, cx - 37, topY - 3, 74, 9, 2); ctx.fill(); ctx.stroke();
    // 两侧火把支架
    for (const tp of [[x - 24, y + 6], [x + 38, y + 8]]) {
      ctx.fillStyle = '#4a3420'; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
      this.rr(ctx, tp[0] - 2.5, tp[1], 5, 22, 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#6b4726';
      this.rr(ctx, tp[0] - 5, tp[1] - 3, 10, 6, 2); ctx.fill(); ctx.stroke();
    }
    // 门外散落碎石、枯草
    for (const rs of [[x + 46, y + 40, 7], [x + 24, y + 48, 5.5], [x + 54, y + 24, 5]]) {
      this._ell(ctx, rs[0], rs[1], rs[2], rs[2] * 0.7, 0.2, '#8d6e5a', '#4a352c', 1.8);
    }
    ctx.strokeStyle = 'rgba(196,170,88,.8)'; ctx.lineWidth = 1.8;
    for (const gp of [[x + 44, y + 50], [x + 32, y + 52], [x - 12, y + 50]]) {
      ctx.beginPath();
      ctx.moveTo(gp[0] - 4, gp[1]); ctx.lineTo(gp[0] - 6, gp[1] - 8);
      ctx.moveTo(gp[0], gp[1]); ctx.lineTo(gp[0], gp[1] - 10);
      ctx.moveTo(gp[0] + 4, gp[1]); ctx.lineTo(gp[0] + 6, gp[1] - 7);
      ctx.stroke();
    }
  }

  // ---------- 基地（灰泥红瓦城堡 · 城门朝左） ----------

  _bakeBase(ctx, rng) {
    const x = PATH.points[PATH.points.length - 1].x * CELL;
    const y = PATH.points[PATH.points.length - 1].y * CELL;
    ctx.fillStyle = 'rgba(24,38,22,.25)';
    ctx.beginPath(); ctx.ellipse(x + 4, y + 26, 88, 17, 0, 0, TAU); ctx.fill();
    // 两座圆角楼（圆柱 + 锥顶）
    for (const tx of [x - 50, x + 50]) {
      ctx.fillStyle = '#e0d5bf'; ctx.strokeStyle = INK; ctx.lineWidth = 2.6;
      this.rr(ctx, tx - 15, y - 66, 30, 94, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#9c9080';
      this.rr(ctx, tx - 15, y + 12, 30, 16, 3); ctx.fill();
      ctx.strokeStyle = '#4d4638'; ctx.lineWidth = 1.6; ctx.stroke();
      for (let k = -1; k <= 1; k++) {
        ctx.fillStyle = '#e0d5bf'; ctx.strokeStyle = INK; ctx.lineWidth = 2;
        this.rr(ctx, tx + k * 10 - 4.5, y - 76, 9, 11, 2); ctx.fill(); ctx.stroke();
      }
      ctx.fillStyle = '#b0463a'; ctx.strokeStyle = '#40241a'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(tx - 20, y - 66); ctx.lineTo(tx, y - 98); ctx.lineTo(tx + 20, y - 66); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#d0604e';
      ctx.beginPath(); ctx.moveTo(tx - 20, y - 66); ctx.lineTo(tx, y - 98); ctx.lineTo(tx - 3, y - 66); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#8a3028';
      ctx.beginPath(); ctx.moveTo(tx + 2, y - 68); ctx.lineTo(tx, y - 98); ctx.lineTo(tx + 20, y - 66); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffd98a'; ctx.strokeStyle = '#6b4f2a'; ctx.lineWidth = 1.4;
      this.rr(ctx, tx - 3.5, y - 42, 7, 12, 2); ctx.fill(); ctx.stroke();
    }
    // 主墙
    ctx.fillStyle = '#e6dcc6'; ctx.strokeStyle = INK; ctx.lineWidth = 3;
    this.rr(ctx, x - 45, y - 58, 90, 88, 5); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 2.6;
    this._line(ctx, x - 26, y - 58, x - 26, y + 30);
    this._line(ctx, x + 20, y - 58, x + 20, y + 30);
    this._line(ctx, x - 45, y - 28, x + 45, y - 28);
    ctx.fillStyle = '#9c9080'; ctx.strokeStyle = '#4d4638'; ctx.lineWidth = 1.8;
    this.rr(ctx, x - 46, y + 20, 92, 12, 3); ctx.fill(); ctx.stroke();
    // 主屋顶
    ctx.fillStyle = '#b0463a'; ctx.strokeStyle = INK; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x - 54, y - 58); ctx.lineTo(x - 28, y - 86); ctx.lineTo(x + 28, y - 86); ctx.lineTo(x + 54, y - 58); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#d0604e';
    ctx.beginPath(); ctx.moveTo(x - 54, y - 58); ctx.lineTo(x - 28, y - 86); ctx.lineTo(x, y - 86); ctx.lineTo(x, y - 58); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(138,48,40,.7)';
    ctx.beginPath(); ctx.moveTo(x + 4, y - 58); ctx.lineTo(x + 4, y - 86); ctx.lineTo(x + 28, y - 86); ctx.lineTo(x + 54, y - 58); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#8a3028'; ctx.lineWidth = 2;
    this._line(ctx, x - 40, y - 68, x + 40, y - 68);
    this._line(ctx, x - 32, y - 78, x + 32, y - 78);
    // 上层箭窗暖光 3
    for (const wx of [-22, -2, 18]) {
      ctx.fillStyle = '#ffd98a'; ctx.strokeStyle = '#6b4f2a'; ctx.lineWidth = 1.5;
      this.rr(ctx, x + wx, y - 50, 7, 12, 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fillRect(x + wx + 2.4, y - 48, 2, 4);
    }
    // 旗杆（静态段；金旗在动态层）
    ctx.strokeStyle = '#4e3d26'; ctx.lineWidth = 3.2;
    this._line(ctx, x + 2, y - 86, x + 2, y - 110);
    // 左门楼（凸出）
    ctx.fillStyle = '#d9cfb9'; ctx.strokeStyle = INK; ctx.lineWidth = 2.6;
    this.rr(ctx, x - 60, y - 4, 36, 36, 3); ctx.fill(); ctx.stroke();
    for (let k = 0; k < 3; k++) {
      this.rr(ctx, x - 60 + k * 13, y - 13, 8, 11, 2); ctx.fill(); ctx.stroke();
    }
    // 城门拱（朝左，x−40 处）
    const gx = x - 40;
    ctx.fillStyle = '#4a3a2a'; ctx.strokeStyle = '#2a1c10'; ctx.lineWidth = 2.5;
    this._arch(ctx, gx, y + 4, 14, y - 4, y + 30); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#2f333a'; ctx.lineWidth = 2.6;
    this._line(ctx, gx - 13, y + 10, gx + 13, y + 10);
    this._line(ctx, gx - 13, y + 21, gx + 13, y + 21);
    ctx.strokeStyle = 'rgba(20,14,10,.7)'; ctx.lineWidth = 1.5;
    this._line(ctx, gx, y - 3, gx, y + 30);
    ctx.fillStyle = '#8a94a0';
    for (const dx of [-8, 8]) { ctx.beginPath(); ctx.arc(gx + dx, y + 15, 1.4, 0, TAU); ctx.fill(); }
    // 常春藤（右墙）
    const ivy = [[x + 34, y + 26], [x + 39, y + 16], [x + 33, y + 6], [x + 40, y - 4], [x + 35, y - 14], [x + 41, y - 24], [x + 36, y - 34], [x + 42, y - 42], [x + 30, y + 20], [x + 38, y - 12], [x + 31, y - 26], [x + 43, y + 8]];
    for (let i = 0; i < ivy.length; i++) {
      ctx.fillStyle = i % 2 ? '#4f8b4a' : '#3f763c';
      ctx.beginPath();
      ctx.ellipse(ivy[i][0], ivy[i][1], 4.2, 2.8, (rng() - 0.5) * 1.4, 0, TAU);
      ctx.fill();
    }
    // 门口火把支架
    for (const tp of [[x - 62, y + 14], [x - 18, y + 18]]) {
      ctx.fillStyle = '#4a3420'; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
      this.rr(ctx, tp[0] - 2.5, tp[1], 5, 20, 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#6b4726';
      this.rr(ctx, tp[0] - 5, tp[1] - 3, 10, 6, 2); ctx.fill(); ctx.stroke();
    }
  }

  // ================= T17b-2b 新地形主题：frost 雪岭关隘 / marsh 红沼泽 / dunes 黄沙古道 =================

  _bakeDecorTheme(ctx) {
    const th = SCENE.theme;
    const rng = mulberry32(SCENE.seed + 301);
    this._dr = rng;
    this._missed = [];
    CAMPFIRE.on = false;
    const T = {
      pines: [], iceRocks: [], campfires: [], markers: [],
      mangroves: [], reeds: [], mists: [], bones: [], logs: [], spores: [],
      cacti: [], columns: [], wrecks: [], gates: [],
    };

    if (th === 'frost') {
      // 霜松 ×8-10
      const pineHint = [
        [3.0, 0.9], [6.6, 1.1], [11.4, 0.8], [16.6, 1.0], [22.6, 0.9],
        [28.4, 1.0], [30.9, 3.2], [30.8, 7.6], [0.8, 6.0], [2.4, 9.8],
      ];
      for (const hp of pineHint) {
        const s = 0.85 + rng() * 0.45;
        this._place(T.pines, 'pine', hp[0], hp[1], 0.4 * s, true, s);
      }
      // 冰岩 ×4
      for (const ip of [[8.4, 3.1], [15.2, 8.8], [20.6, 2.1], [26.4, 4.6]]) {
        this._place(T.iceRocks, 'icerock', ip[0], ip[1], 0.3, true, 1);
      }
      // 哨隘营火 ×1（基地旁）
      const endPt = PATH.points[PATH.points.length - 1];
      this._place(T.campfires, 'campfire', endPt.x - 1.7, endPt.y + 1.35, 0.26, false, 1, true);
      // 风雪界碑 ×1（东段路旁）
      const md = PATH.length * 0.84;
      const mp = posAtDist(PATH, md), mp2 = posAtDist(PATH, md + 0.2);
      let mtx = mp2.x - mp.x, mty = mp2.y - mp.y;
      const mtl = Math.hypot(mtx, mty) || 1;
      mtx /= mtl; mty /= mtl;
      this._place(T.markers, 'marker', mp.x + mty * 1.35, mp.y - mtx * 1.35, 0.14, false, 1);
    } else if (th === 'marsh') {
      // 暗红红树林 ×6-8
      const mangHint = [
        [2.2, 1.0], [5.8, 1.2], [9.4, 0.9], [18.4, 1.0], [24.2, 0.8],
        [30.6, 2.6], [0.8, 8.2], [2.0, 10.2],
      ];
      for (const hp of mangHint) {
        const s = 0.85 + rng() * 0.45;
        this._place(T.mangroves, 'mangrove', hp[0], hp[1], 0.4 * s, true, s);
      }
      // 溪畔芦苇丛 ×5
      for (const rp of [[12.2, 4.0], [13.6, 5.6], [16.8, 7.3], [21.4, 7.5], [10.6, 3.4]]) {
        this._place(T.reeds, 'reed', rp[0], rp[1], 0.16, false, 1);
      }
      // 半透明雾气团 ×3（静态层椭圆雾）
      for (const mp of [[9.0, 6.2], [17.6, 5.4], [25.2, 6.2]]) {
        this._place(T.mists, 'mist', mp[0], mp[1], 0.5, false, 1);
      }
      // 兽骨 ×2 + 沉木 ×2
      for (const bp of [[7.4, 8.6], [19.8, 9.4]]) this._place(T.bones, 'bone', bp[0], bp[1], 0.16, false, 1);
      for (const lp of [[11.2, 8.4], [23.6, 4.2]]) this._place(T.logs, 'log', lp[0], lp[1], 0.24, false, 1);
      // 萤光孢子 ×14
      for (let i = 0; i < 14; i++) {
        for (let k = 0; k < 30; k++) {
          const x = 0.6 + rng() * (COLS - 1.2), y = 0.6 + rng() * (ROWS - 1.2);
          if (!this.canPlace(x, y, 0.07, false, false)) continue;
          T.spores.push({ x, y, seed: rng() });
          break;
        }
      }
    } else if (th === 'dunes') {
      // 仙人掌 ×6
      const cacHint = [[4.2, 1.4], [9.8, 9.6], [14.6, 1.0], [20.4, 9.8], [26.8, 1.2], [30.6, 8.4]];
      for (const hp of cacHint) {
        const s = 0.9 + rng() * 0.4;
        this._place(T.cacti, 'cactus', hp[0], hp[1], 0.3 * s, true, s);
      }
      // 遗迹石柱 ×4
      for (const cp of [[7.0, 2.6], [17.8, 8.8], [24.4, 2.4], [28.8, 7.0]]) {
        this._place(T.columns, 'column', cp[0], cp[1], 0.34, true, 1);
      }
      // 商队遗骸 ×2
      for (const wp of [[12.4, 9.2], [21.6, 1.6]]) {
        this._place(T.wrecks, 'wreck', wp[0], wp[1], 0.4, false, 1);
      }
      // 半掩石门 ×1（基地旁）
      const endPt = PATH.points[PATH.points.length - 1];
      this._place(T.gates, 'gate', endPt.x - 2.1, endPt.y - 1.4, 0.42, true, 1);
    }

    // ----- 绘制（顺序即层次） -----
    if (th === 'frost') {
      for (const t of T.pines) this._drawFrostPine(ctx, t.x * CELL, t.y * CELL, t.s, t.seed);
      for (const r of T.iceRocks) this._drawIceRock(ctx, r.x * CELL, r.y * CELL, r.seed);
      for (const m of T.markers) this._drawSnowMarker(ctx, m.x * CELL, m.y * CELL, m.seed);
      for (const c of T.campfires) {
        this._drawCampfire(ctx, c.x * CELL, c.y * CELL);
        CAMPFIRE.x = c.x * CELL; CAMPFIRE.y = c.y * CELL; CAMPFIRE.on = true;
      }
      // 雪堆点（静态层）
      for (let i = 0; i < 44; i++) {
        const x = 0.4 + rng() * (COLS - 0.8), y = 0.4 + rng() * (ROWS - 0.8);
        if (this._inWater(x, y) || this._distPath(x, y) < 0.55) continue;
        if (this._inRect(x, y, SPAWN_RECT, 0.1) || this._inRect(x, y, BASE_RECT, 0.1)) continue;
        ctx.fillStyle = 'rgba(255,255,255,.55)';
        ctx.beginPath();
        ctx.ellipse(x * CELL, y * CELL, 4 + rng() * 7, 2 + rng() * 3.4, rng() * 3, 0, TAU);
        ctx.fill();
      }
      this._bakeGrassTufts(ctx, 260);
    } else if (th === 'marsh') {
      for (const t of T.mangroves) this._drawMangrove(ctx, t.x * CELL, t.y * CELL, t.s, t.seed);
      for (const r of T.reeds) this._drawReedClump(ctx, r.x * CELL, r.y * CELL, r.seed);
      for (const b of T.bones) this._drawBones(ctx, b.x * CELL, b.y * CELL, b.seed);
      for (const l of T.logs) this._drawDeadLog(ctx, l.x * CELL, l.y * CELL, l.seed);
      for (const s of T.spores) this._drawSporeGlow(ctx, s.x * CELL, s.y * CELL, s.seed);
      for (const m of T.mists) this._drawMarshMist(ctx, m.x * CELL, m.y * CELL, m.seed);
      this._bakeGrassTufts(ctx, 420);
    } else if (th === 'dunes') {
      for (const c of T.cacti) this._drawCactus(ctx, c.x * CELL, c.y * CELL, c.s, c.seed);
      for (const c of T.columns) this._drawRuinedColumn(ctx, c.x * CELL, c.y * CELL, c.seed);
      for (const w of T.wrecks) this._drawCaravanWreck(ctx, w.x * CELL, w.y * CELL, w.seed);
      for (const g of T.gates) this._drawBuriedGate(ctx, g.x * CELL, g.y * CELL, g.seed);
      this._bakeGrassTufts(ctx, 320);
    }

    if (!this._quiet) try {
      const cnt = (a) => a.length;
      console.info('[renderer] 主题装饰(' + th + '): 霜松' + cnt(T.pines) + ' 冰岩' + cnt(T.iceRocks)
        + ' 红树林' + cnt(T.mangroves) + ' 芦苇' + cnt(T.reeds) + ' 雾团' + cnt(T.mists)
        + ' 仙人掌' + cnt(T.cacti) + ' 石柱' + cnt(T.columns) + ' 遗骸' + cnt(T.wrecks)
        + ' 孢子' + cnt(T.spores) + ' 营火' + cnt(T.campfires) + ' 界碑' + cnt(T.markers)
        + (this._missed.length ? ' | 未落位=' + this._missed.join(',') : ''));
    } catch (e) { /* 忽略 */ }
  }

  _bakeDetailsTheme(ctx) {
    const th = SCENE.theme;
    const rng = mulberry32(SCENE.seed + 302);
    this._dr = rng;
    const rocks = [], shrubs = [], signs = [], barrels = [], bones2 = [];
    const put = (list, n, vis, tall, gap) => {
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 60; k++) {
          const x = 0.6 + rng() * (COLS - 1.2), y = 0.7 + rng() * (ROWS - 1.4);
          if (!this.canPlace(x, y, vis, tall, false)) continue;
          let ok = true;
          for (const o of list) if (Math.hypot(o.x - x, o.y - y) < gap) { ok = false; break; }
          if (!ok) continue;
          const o = { x, y, s: 0.9 + rng() * 0.3, seed: rng() };
          list.push(o);
          return;
        }
      }
    };
    if (th === 'frost') {
      put(rocks, 6, 0.1, false, 1.0);
      for (const r of rocks) this._drawStone(ctx, r.x * CELL, r.y * CELL, r.seed);
    } else if (th === 'marsh') {
      put(shrubs, 5, 0.3, false, 1.2);
      put(barrels, 2, 0.16, false, 1.6);
      for (const s of shrubs) this._drawMarshShrub(ctx, s.x * CELL, s.y * CELL, s.s, s.seed);
      for (const b of barrels) this._drawBarrel(ctx, b.x * CELL, b.y * CELL);
      // 木栈桥（装饰层绘制，路径照常通行）
      if (BRIDGE.on) this._drawTrestleBridge(ctx, BRIDGE.x * CELL, BRIDGE.y * CELL, BRIDGE.ang);
    } else if (th === 'dunes') {
      put(rocks, 6, 0.1, false, 1.0);
      put(signs, 1, 0.14, false, 2.0);
      put(bones2, 1, 0.16, false, 2.0);
      for (const r of rocks) this._drawStone(ctx, r.x * CELL, r.y * CELL, r.seed);
      for (const s of signs) this._drawSignpost(ctx, s.x * CELL, s.y * CELL);
      for (const b of bones2) this._drawBones(ctx, b.x * CELL, b.y * CELL, b.seed);
    }
    if (!this._quiet) try {
      console.info('[renderer] 主题细节(' + th + '): 石' + rocks.length + ' 灌' + shrubs.length
        + ' 桶' + barrels.length + ' 骨' + bones2.length + (signs.length ? ' 路标1' : '') + (BRIDGE.on && th === 'marsh' ? ' 木栈桥1' : ''));
    } catch (e) { /* 忽略 */ }
  }

  // ---------- 主题出怪口 / 基地 ----------

  _bakeSpawnTheme(ctx) {
    const th = SCENE.theme;
    const x = PATH.points[0].x * CELL;
    const y = PATH.points[0].y * CELL;
    ctx.fillStyle = 'rgba(24,30,34,.25)';
    ctx.beginPath(); ctx.ellipse(x - 6, y + 48, 82, 20, 0, 0, TAU); ctx.fill();
    if (th === 'frost') {
      // 雪岭洞穴口：积雪崖体 + 冷黑洞口 + 冰凌
      this._ell(ctx, x - 30, y - 4, 60, 74, -0.1, '#d3dde8', '#8fa2b4', 3);
      this._ell(ctx, x - 52, y + 34, 40, 34, 0, '#b6c5d4', '#8396a8', 2.5);
      this._ell(ctx, x + 2, y - 54, 46, 32, 0, '#c9d7e3', '#8fa2b4', 2.5);
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      ctx.beginPath(); ctx.moveTo(x - 70, y - 22); ctx.lineTo(x - 30, y - 52); ctx.lineTo(x - 18, y - 8); ctx.lineTo(x - 48, y + 14); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(150,172,196,.55)';
      ctx.beginPath(); ctx.moveTo(x - 62, y + 10); ctx.lineTo(x - 26, y + 2); ctx.lineTo(x - 34, y + 40); ctx.lineTo(x - 60, y + 34); ctx.closePath(); ctx.fill();
      const cx = x + 8, topY = y - 26, botY = y + 44;
      this._arch(ctx, cx, y + 8, 32, topY - 3, botY); ctx.fillStyle = '#3d4654'; ctx.fill();
      this._arch(ctx, cx, y + 8, 29, topY + 1, botY); ctx.fillStyle = '#5a6b7e'; ctx.fill();
      const g = ctx.createRadialGradient(cx, y + 22, 4, cx, y + 22, 50);
      g.addColorStop(0, '#101a24'); g.addColorStop(0.5, '#0c141c'); g.addColorStop(1, '#060a10');
      this._arch(ctx, cx, y + 8, 24, topY + 7, botY);
      ctx.fillStyle = g; ctx.fill();
      // 洞口木框梁（积雪顶）
      ctx.fillStyle = '#6b4726'; ctx.strokeStyle = '#3a2414'; ctx.lineWidth = 2;
      this.rr(ctx, cx - 34, y + 8, 6, 36, 2); ctx.fill(); ctx.stroke();
      this.rr(ctx, cx + 28, y + 8, 6, 36, 2); ctx.fill(); ctx.stroke();
      this.rr(ctx, cx - 37, topY - 3, 74, 9, 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      this.rr(ctx, cx - 37, topY - 5, 74, 4, 2); ctx.fill();
      // 冰凌 5
      ctx.fillStyle = 'rgba(190,230,245,.85)';
      for (const ic of [[cx - 26, 7], [cx - 12, 9], [cx + 2, 10], [cx + 16, 8], [cx + 28, 6]]) {
        ctx.beginPath();
        ctx.moveTo(ic[0] - 2.4, topY + 4); ctx.lineTo(ic[0], topY + 4 + ic[1]); ctx.lineTo(ic[0] + 2.4, topY + 4);
        ctx.closePath(); ctx.fill();
      }
      // 门口雪堆
      for (const rs of [[x + 46, y + 40, 8], [x + 24, y + 48, 6.5], [x + 54, y + 24, 6]]) {
        this._ell(ctx, rs[0], rs[1], rs[2], rs[2] * 0.62, 0.2, 'rgba(255,255,255,.8)');
      }
    } else if (th === 'marsh') {
      // 沼泽洞口：红泥丘 + 赤黑洞口 + 气泡
      this._ell(ctx, x - 30, y - 4, 60, 74, -0.1, '#8a5040', '#4a241c', 3);
      this._ell(ctx, x - 52, y + 34, 40, 34, 0, '#6e3c30', '#3a1c16', 2.5);
      this._ell(ctx, x + 2, y - 54, 46, 32, 0, '#9a5a48', '#4a241c', 2.5);
      ctx.fillStyle = 'rgba(160,90,72,.6)';
      ctx.beginPath(); ctx.moveTo(x - 70, y - 22); ctx.lineTo(x - 30, y - 52); ctx.lineTo(x - 18, y - 8); ctx.lineTo(x - 48, y + 14); ctx.closePath(); ctx.fill();
      const cx = x + 8, topY = y - 26, botY = y + 44;
      this._arch(ctx, cx, y + 8, 32, topY - 3, botY); ctx.fillStyle = '#2e1812'; ctx.fill();
      this._arch(ctx, cx, y + 8, 29, topY + 1, botY); ctx.fillStyle = '#4a2820'; ctx.fill();
      const g = ctx.createRadialGradient(cx, y + 22, 4, cx, y + 22, 50);
      g.addColorStop(0, '#170a08'); g.addColorStop(0.5, '#100705'); g.addColorStop(1, '#080302');
      this._arch(ctx, cx, y + 8, 24, topY + 7, botY);
      ctx.fillStyle = g; ctx.fill();
      // 泥浆框沿 + 气泡圈 3
      ctx.strokeStyle = '#3a1c16'; ctx.lineWidth = 3;
      this._arch(ctx, cx, y + 8, 33, topY - 4, botY); ctx.stroke();
      ctx.strokeStyle = 'rgba(190,214,190,.4)'; ctx.lineWidth = 1.6;
      for (const bp of [[cx - 30, y + 50, 5], [cx + 20, y + 54, 4], [cx + 42, y + 46, 3.4]]) {
        ctx.beginPath(); ctx.arc(bp[0], bp[1], bp[2], 0, TAU); ctx.stroke();
      }
      // 洞口芦苇
      ctx.strokeStyle = '#4a6a5e'; ctx.lineWidth = 2;
      for (const rp of [[x - 26, y + 44], [x + 46, y + 36]]) {
        ctx.beginPath();
        for (let k = -1; k <= 1; k++) {
          ctx.moveTo(rp[0] + k * 3, rp[1]);
          ctx.lineTo(rp[0] + k * 4, rp[1] - 12 - Math.abs(k) * 4);
        }
        ctx.stroke();
      }
    } else {
      // 沙岩洞口：风蚀砂岩 + 黑洞口 + 半掩石板
      this._ell(ctx, x - 30, y - 4, 60, 74, -0.1, '#c8a468', '#7a5a32', 3);
      this._ell(ctx, x - 52, y + 34, 40, 34, 0, '#a8844e', '#6b4e2c', 2.5);
      this._ell(ctx, x + 2, y - 54, 46, 32, 0, '#b8945a', '#7a5a32', 2.5);
      ctx.fillStyle = 'rgba(224,196,130,.6)';
      ctx.beginPath(); ctx.moveTo(x - 70, y - 22); ctx.lineTo(x - 30, y - 52); ctx.lineTo(x - 18, y - 8); ctx.lineTo(x - 48, y + 14); ctx.closePath(); ctx.fill();
      const cx = x + 8, topY = y - 26, botY = y + 44;
      this._arch(ctx, cx, y + 8, 32, topY - 3, botY); ctx.fillStyle = '#3a2a14'; ctx.fill();
      this._arch(ctx, cx, y + 8, 29, topY + 1, botY); ctx.fillStyle = '#5e4426'; ctx.fill();
      const g = ctx.createRadialGradient(cx, y + 22, 4, cx, y + 22, 50);
      g.addColorStop(0, '#241708'); g.addColorStop(0.5, '#1a1006'); g.addColorStop(1, '#0e0803');
      this._arch(ctx, cx, y + 8, 24, topY + 7, botY);
      ctx.fillStyle = g; ctx.fill();
      // 门口散落碎石 + 半掩石板 + 风积沙
      for (const rs of [[x + 46, y + 40, 7], [x + 24, y + 48, 5.5], [x + 54, y + 24, 5]]) {
        this._ell(ctx, rs[0], rs[1], rs[2], rs[2] * 0.7, 0.2, '#a8844e', '#6b4e2c', 1.8);
      }
      this._ell(ctx, x + 36, y + 52, 10, 5, 0.3, '#b08050', '#7a5a32', 1.6);
      ctx.fillStyle = 'rgba(224,196,130,.8)';
      ctx.beginPath(); ctx.ellipse(x + 10, y + 54, 18, 6, 0.1, 0, TAU); ctx.fill();
    }
  }

  _bakeBaseTheme(ctx, rng) {
    const th = SCENE.theme;
    const x = PATH.points[PATH.points.length - 1].x * CELL;
    const y = PATH.points[PATH.points.length - 1].y * CELL;
    ctx.fillStyle = 'rgba(24,28,34,.25)';
    ctx.beginPath(); ctx.ellipse(x + 4, y + 26, 88, 17, 0, 0, TAU); ctx.fill();
    if (th === 'frost') {
      // 哨隘木栅 + 瞭望塔（旗杆对齐动态层金旗 x+2,y-86..-110）
      ctx.strokeStyle = '#4a3626'; ctx.lineWidth = 3.4;
      this._line(ctx, x - 56, y - 30, x - 56, y + 26);
      for (let px0 = x - 56; px0 <= x + 56; px0 += 14) {
        const hh = px0 < x - 26 || px0 > x + 26 ? 58 + ((px0 / 14) % 2) * 6 : 0;
        if (!hh) continue;
        ctx.fillStyle = '#8a6b4a'; ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 2;
        this.rr(ctx, px0 - 5, y + 26 - hh, 10, hh, 4); ctx.fill(); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(px0 - 5, y + 26 - hh); ctx.lineTo(px0, y + 26 - hh - 7); ctx.lineTo(px0 + 5, y + 26 - hh);
        ctx.closePath();
        ctx.fillStyle = '#9a7b56'; ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,.8)';
        ctx.beginPath(); ctx.ellipse(px0, y + 26 - hh - 5, 5, 2.4, 0, 0, TAU); ctx.fill();
      }
      // 城门段（留出通道口）
      ctx.fillStyle = '#6b4726'; ctx.strokeStyle = '#3a2414'; ctx.lineWidth = 2.4;
      this.rr(ctx, x - 26, y - 20, 52, 46, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#241a10';
      this._arch(ctx, x, y + 6, 15, y - 10, y + 26); ctx.fill();
      // 瞭望塔（左后）
      ctx.fillStyle = '#8a6b4a'; ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 2.4;
      this.rr(ctx, x - 62, y - 58, 22, 62, 3); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 1.6;
      this._line(ctx, x - 62, y - 40, x - 40, y - 40);
      this._line(ctx, x - 62, y - 22, x - 40, y - 22);
      ctx.fillStyle = '#5e88b4'; ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(x - 66, y - 58); ctx.lineTo(x - 51, y - 80); ctx.lineTo(x - 36, y - 58); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.beginPath(); ctx.moveTo(x - 66, y - 58); ctx.lineTo(x - 51, y - 80); ctx.lineTo(x - 51, y - 58); ctx.closePath(); ctx.fill();
      // 窗口暖光
      ctx.fillStyle = '#ffd98a'; ctx.strokeStyle = '#6b4f2a'; ctx.lineWidth = 1.4;
      this.rr(ctx, x - 56, y - 34, 6, 9, 1.5); ctx.fill(); ctx.stroke();
      // 旗杆
      ctx.strokeStyle = '#4e3d26'; ctx.lineWidth = 3.2;
      this._line(ctx, x + 2, y - 86, x + 2, y - 110);
    } else if (th === 'marsh') {
      // 高地木寨：泥丘平台 + 桩柱围栏 + 茅顶岗楼
      this._ell(ctx, x, y + 6, 70, 40, 0, '#7a4638', '#4a241c', 2.6);
      this._ell(ctx, x, y + 2, 58, 30, 0, '#8a5040');
      for (let px0 = x - 54; px0 <= x + 54; px0 += 16) {
        ctx.fillStyle = '#5e3a2c'; ctx.strokeStyle = '#2e1a12'; ctx.lineWidth = 2;
        this.rr(ctx, px0 - 3.4, y - 26, 6.8, 52, 2); ctx.fill(); ctx.stroke();
      }
      // 寨门
      ctx.fillStyle = '#6b4726'; ctx.strokeStyle = '#3a2414'; ctx.lineWidth = 2.4;
      this.rr(ctx, x - 24, y - 14, 48, 40, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1c100a';
      this._arch(ctx, x, y + 6, 13, y - 6, y + 24); ctx.fill();
      // 岗楼（茅草顶）
      ctx.fillStyle = '#5e3a2c'; ctx.strokeStyle = '#2e1a12'; ctx.lineWidth = 2.4;
      this.rr(ctx, x + 34, y - 52, 22, 56, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#a8823c'; ctx.strokeStyle = '#5e4318'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(x + 28, y - 52); ctx.lineTo(x + 45, y - 76); ctx.lineTo(x + 62, y - 52); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#8a6a2a'; ctx.lineWidth = 1.4;
      this._line(ctx, x + 36, y - 56, x + 55, y - 56);
      this._line(ctx, x + 39, y - 62, x + 52, y - 62);
      ctx.fillStyle = '#ffd98a'; ctx.strokeStyle = '#6b4f2a'; ctx.lineWidth = 1.4;
      this.rr(ctx, x + 40, y - 34, 7, 10, 1.5); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#4e3d26'; ctx.lineWidth = 3.2;
      this._line(ctx, x + 2, y - 86, x + 2, y - 110);
    } else {
      // 石砌哨垒：砂岩块墙 + 垛口 + 穹顶塔
      ctx.fillStyle = '#c8a468'; ctx.strokeStyle = '#7a5a32'; ctx.lineWidth = 3;
      this.rr(ctx, x - 55, y - 52, 110, 80, 4); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(122,90,50,.7)'; ctx.lineWidth = 1.6;
      for (let r0 = y - 40; r0 < y + 26; r0 += 13) this._line(ctx, x - 55, r0, x + 55, r0);
      for (let cx0 = x - 48; cx0 < x + 55; cx0 += 19) this._line(ctx, cx0, y - 52, cx0, y + 26);
      // 垛口
      ctx.fillStyle = '#b8945a'; ctx.strokeStyle = '#7a5a32'; ctx.lineWidth = 2;
      for (let cx0 = x - 55; cx0 <= x + 45; cx0 += 18) {
        this.rr(ctx, cx0, y - 62, 10, 11, 1.5); ctx.fill(); ctx.stroke();
      }
      // 穹顶塔
      ctx.fillStyle = '#b8945a'; ctx.strokeStyle = '#7a5a32'; ctx.lineWidth = 2.4;
      this.rr(ctx, x - 66, y - 44, 24, 70, 3); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(x - 54, y - 46, 16, 13, 0, Math.PI, 0); ctx.closePath();
      ctx.fillStyle = '#a8844e'; ctx.fill(); ctx.stroke();
      // 城门拱
      ctx.fillStyle = '#2a1c0c'; ctx.strokeStyle = '#1c1206'; ctx.lineWidth = 2.4;
      this._arch(ctx, x, y + 8, 15, y - 6, y + 28); ctx.fill(); ctx.stroke();
      // 刻纹（象形点缀）
      ctx.strokeStyle = 'rgba(122,90,50,.8)'; ctx.lineWidth = 1.3;
      for (const gp of [[x - 20, y - 26], [x + 6, y - 26], [x + 30, y - 30]]) {
        this._line(ctx, gp[0], gp[1], gp[0] + 8, gp[1]);
        this._line(ctx, gp[0] + 3, gp[1] - 4, gp[0] + 3, gp[1] + 4);
      }
      ctx.strokeStyle = '#4e3d26'; ctx.lineWidth = 3.2;
      this._line(ctx, x + 2, y - 86, x + 2, y - 110);
    }
    // 门口火把支架（动态层火把对位）
    for (const tp of [[x - 62, y + 14], [x - 18, y + 18]]) {
      ctx.fillStyle = '#4a3420'; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
      this.rr(ctx, tp[0] - 2.5, tp[1], 5, 20, 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#6b4726';
      this.rr(ctx, tp[0] - 5, tp[1] - 3, 10, 6, 2); ctx.fill(); ctx.stroke();
    }
  }

  // ---------- 主题装饰画法 ----------

  // 霜松：锥形冷杉 + 积雪层 + 雪挂
  _drawFrostPine(ctx, x, y, s, seed) {
    const h = 62 * s;
    const v = hash1(seed * 41.7 + 3.1);
    ctx.fillStyle = 'rgba(90,120,150,.20)';
    ctx.beginPath(); ctx.ellipse(x + h * 0.12, y + 4, h * 0.42, h * 0.13, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#5a4636'; ctx.strokeStyle = '#33241a'; ctx.lineWidth = 2;
    this.rr(ctx, x - 3.4 * s, y - h * 0.16, 6.8 * s, h * 0.34, 2); ctx.fill(); ctx.stroke();
    const tiers = [[0.34, 26], [0.58, 20], [0.82, 13]];
    for (let i = 0; i < tiers.length; i++) {
      const ty = y - h * tiers[i][0];
      const tw = tiers[i][1] * s * (0.92 + 0.16 * v);
      const th2 = 17 * s;
      const col = i % 2 ? '#2e4a44' : '#37544c';
      ctx.fillStyle = col; ctx.strokeStyle = 'rgba(16,32,30,.75)'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - tw, ty);
      ctx.lineTo(x, ty - th2);
      ctx.lineTo(x + tw, ty);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // 积雪层（沿 tier 上缘的白色厚边）
      ctx.fillStyle = 'rgba(238,244,250,.9)';
      ctx.beginPath();
      ctx.moveTo(x - tw * 0.82, ty - th2 * 0.14);
      ctx.lineTo(x - tw * 0.3, ty - th2 * 0.78);
      ctx.lineTo(x + tw * 0.16, ty - th2 * 0.6);
      ctx.lineTo(x + tw * 0.6, ty - th2 * 0.24);
      ctx.lineTo(x + tw * 0.4, ty - th2 * 0.06);
      ctx.lineTo(x - tw * 0.5, ty + th2 * 0.08);
      ctx.closePath(); ctx.fill();
    }
    // 雪挂
    ctx.fillStyle = 'rgba(240,248,255,.85)';
    ctx.beginPath();
    ctx.arc(x - 8 * s, y - h * 0.5, 2.6 * s, 0, TAU);
    ctx.arc(x + 7 * s, y - h * 0.72, 2.2 * s, 0, TAU);
    ctx.arc(x - 3 * s, y - h * 0.9, 1.8 * s, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#eef4fa';
    ctx.beginPath(); ctx.arc(x, y - h * 0.98, 3.4 * s, 0, TAU); ctx.fill();
  }

  // 冰岩：半透明冰蓝晶体棱柱
  _drawIceRock(ctx, x, y, seed) {
    const s = 0.8 + hash1(seed * 31.3) * 0.5;
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    ctx.beginPath(); ctx.ellipse(x + 2, y + 5 * s, 15 * s, 4.6 * s, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(170,225,240,.85)'; ctx.strokeStyle = '#7fc4da'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 11 * s, y + 4 * s);
    ctx.lineTo(x - 7 * s, y - 12 * s);
    ctx.lineTo(x + 1 * s, y - 20 * s);
    ctx.lineTo(x + 9 * s, y - 8 * s);
    ctx.lineTo(x + 12 * s, y + 4 * s);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    // 内部晶面
    ctx.strokeStyle = 'rgba(240,252,255,.85)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x - 7 * s, y - 12 * s); ctx.lineTo(x + 1 * s, y + 4 * s);
    ctx.moveTo(x + 1 * s, y - 20 * s); ctx.lineTo(x + 3 * s, y + 4 * s);
    ctx.stroke();
    ctx.fillStyle = 'rgba(240,252,255,.6)';
    ctx.beginPath();
    ctx.moveTo(x - 7 * s, y - 12 * s); ctx.lineTo(x + 1 * s, y - 20 * s); ctx.lineTo(x - 2 * s, y - 8 * s);
    ctx.closePath(); ctx.fill();
    // 副晶体
    ctx.fillStyle = 'rgba(150,210,230,.8)'; ctx.strokeStyle = '#7fc4da'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 10 * s, y + 4 * s);
    ctx.lineTo(x + 14 * s, y - 7 * s);
    ctx.lineTo(x + 19 * s, y + 4 * s);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }

  // 哨隘营火：石圈 + 交叉木柴 + 余烬（火焰在动态层）
  _drawCampfire(ctx, x, y) {
    ctx.fillStyle = 'rgba(255,156,74,.16)';
    ctx.beginPath(); ctx.ellipse(x, y - 2, 22, 12, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#8a8f95'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * 11, y + Math.sin(a) * 5.5, 2.6, 0, TAU);
      ctx.stroke();
    }
    ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 3.6;
    this._line(ctx, x - 9, y + 4, x + 9, y - 3);
    this._line(ctx, x - 8, y - 4, x + 9, y + 4);
    ctx.fillStyle = '#ff8c42';
    ctx.beginPath(); ctx.ellipse(x, y, 4.6, 2.6, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#ffd54f';
    ctx.beginPath(); ctx.ellipse(x - 1, y - 1, 2.2, 1.4, 0, 0, TAU); ctx.fill();
  }

  // 风雪界碑：界石 + 积雪顶
  _drawSnowMarker(ctx, x, y, seed) {
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    ctx.beginPath(); ctx.ellipse(x + 2, y + 6, 10, 3.6, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#9fb0c2'; ctx.strokeStyle = 'rgba(58,70,86,.7)'; ctx.lineWidth = 1.6;
    this.rr(ctx, x - 4.5, y - 16, 9, 21, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(238,244,250,.95)';
    ctx.beginPath(); ctx.ellipse(x, y - 14.5, 5.6, 2.6, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(58,70,86,.65)'; ctx.lineWidth = 1.2;
    this._line(ctx, x - 2.6, y - 6, x + 2.6, y - 6);
    this._line(ctx, x - 2.2, y - 3, x + 2.2, y - 3);
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    ctx.beginPath(); ctx.ellipse(x + 7, y + 4, 5, 2.2, 0.2, 0, TAU); ctx.fill();
  }

  // 暗红红树林：伞状树冠 + 气根
  _drawMangrove(ctx, x, y, s, seed) {
    const r = 24 * s;
    const v1 = hash1(seed * 57.3 + 1.7), v2 = hash1(seed * 91.7 + 4.1);
    ctx.fillStyle = 'rgba(30,14,10,.22)';
    ctx.beginPath();
    ctx.ellipse(x + r * 0.25, y + r * 0.6, r * 0.85, r * 0.3, 0, 0, TAU);
    ctx.fill();
    // 气根
    ctx.strokeStyle = '#4a3026'; ctx.lineWidth = 2.4 * s; ctx.lineCap = 'round';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(x + i * 5 * s, y - r * 0.1);
      ctx.quadraticCurveTo(x + i * 6.4 * s, y + r * 0.24, x + i * 7.4 * s, y + r * 0.44);
      ctx.stroke();
    }
    // 树干
    ctx.fillStyle = '#4a3026'; ctx.strokeStyle = '#241410'; ctx.lineWidth = 2;
    this.rr(ctx, x - 3.4 * s, y - r * 0.14, 6.8 * s, r * 0.76, 3); ctx.fill(); ctx.stroke();
    // 伞状树冠（暗红三团）
    const edge = 'rgba(24,12,10,.75)';
    this._circ(ctx, x - r * 0.42 + v1 * 2, y - r * 0.34, r * 0.5, '#5a3028', edge, 2);
    this._circ(ctx, x + r * 0.42 - v2 * 2, y - r * 0.3, r * 0.48, '#6e3a30', edge, 2);
    this._circ(ctx, x + v2 * 2, y - r * 0.66, r * 0.55, '#6e3a30', edge, 2);
    ctx.fillStyle = 'rgba(160,90,72,.35)';
    ctx.beginPath();
    ctx.arc(x - r * 0.2, y - r * 0.74, r * 0.2, 0, TAU);
    ctx.arc(x + r * 0.3, y - r * 0.5, r * 0.14, 0, TAU);
    ctx.fill();
  }

  // 溪畔芦苇丛（暗红沼泽色）
  _drawReedClump(ctx, x, y, seed) {
    const v = hash1(seed * 23.1);
    ctx.strokeStyle = v > 0.5 ? '#4a6a5e' : '#5e5a46'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let k = -3; k <= 3; k++) {
      ctx.moveTo(x + k * 2.6, y);
      ctx.quadraticCurveTo(x + k * 3.4, y - 12, x + k * 4.2, y - 20 - Math.abs(k % 2) * 8);
    }
    ctx.stroke();
    ctx.fillStyle = '#6b4726';
    for (let k = -2; k <= 2; k += 2) {
      ctx.beginPath();
      ctx.ellipse(x + k * 4.2, y - 24 - Math.abs(k) * 4, 1.9, 4.6, k * 0.08, 0, TAU);
      ctx.fill();
    }
  }

  // 沼泽雾气团（静态椭圆雾）
  _drawMarshMist(ctx, x, y, seed) {
    const s = 0.85 + hash1(seed * 17.7) * 0.5;
    ctx.fillStyle = 'rgba(214,196,188,.11)';
    ctx.beginPath(); ctx.ellipse(x, y, 52 * s, 20 * s, 0.1, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(214,196,188,.09)';
    ctx.beginPath(); ctx.ellipse(x + 26 * s, y + 6, 34 * s, 13 * s, -0.08, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(230,216,208,.07)';
    ctx.beginPath(); ctx.ellipse(x - 20 * s, y + 4, 26 * s, 10 * s, 0.06, 0, TAU); ctx.fill();
  }

  // 兽骨沉木
  _drawDeadLog(ctx, x, y, seed) {
    ctx.fillStyle = 'rgba(30,14,10,.2)';
    ctx.beginPath(); ctx.ellipse(x, y + 5, 20, 5, 0.1, 0, TAU); ctx.fill();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((seed - 0.5) * 0.5);
    ctx.fillStyle = '#5e4636'; ctx.strokeStyle = '#2e2018'; ctx.lineWidth = 2;
    this.rr(ctx, -17, -6, 34, 11, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#4a3628';
    ctx.beginPath(); ctx.ellipse(17, -0.5, 2.6, 5, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(74,106,94,.6)'; ctx.lineWidth = 1.4;
    this._line(ctx, -8, 5, -4, 2);
    ctx.fillStyle = '#4a6a5e';
    ctx.beginPath(); ctx.ellipse(-5, 3, 2.6, 1.4, -0.4, 0, TAU); ctx.fill();
    ctx.restore();
  }

  // 萤光孢子：毒绿小光点
  _drawSporeGlow(ctx, x, y, seed) {
    const n = 3 + Math.floor(hash1(seed * 13.3) * 2);
    ctx.strokeStyle = 'rgba(127,191,90,.3)'; ctx.lineWidth = 1;
    for (let i = 0; i < n; i++) {
      const a = hash1(seed * 91.7 + i * 7.7) * TAU;
      const rr = 3 + hash1(seed * 31.1 + i * 3.3) * 6;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr * 0.6;
      ctx.fillStyle = '#7bbf5a';
      ctx.beginPath(); ctx.arc(px, py, 1.7, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(px, py, 3.4, 0, TAU); ctx.stroke();
    }
  }

  // 木栈桥：木板条 + 桩柱（装饰层，敌人照常沿路径通过）
  _drawTrestleBridge(ctx, x, y, ang) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    // 水面阴影
    ctx.fillStyle = 'rgba(20,10,8,.3)';
    this.rr(ctx, -50, -10, 100, 22, 3); ctx.fill();
    // 桩柱（两排各 3 根）
    ctx.fillStyle = '#4a3626'; ctx.strokeStyle = '#241812'; ctx.lineWidth = 2;
    for (const px0 of [-36, 0, 36]) {
      for (const py0 of [-11, 11]) {
        this.rr(ctx, px0 - 3.2, py0 - 2, 6.4, 16, 2); ctx.fill(); ctx.stroke();
      }
    }
    // 桥面板
    ctx.fillStyle = '#8a6a44'; ctx.strokeStyle = '#3a2414'; ctx.lineWidth = 2.2;
    this.rr(ctx, -50, -9, 100, 18, 2); ctx.fill(); ctx.stroke();
    // 木板条
    ctx.strokeStyle = 'rgba(58,36,20,.7)'; ctx.lineWidth = 1.4;
    for (let px0 = -44; px0 <= 44; px0 += 8) this._line(ctx, px0, -8, px0, 8);
    // 侧缘板
    ctx.strokeStyle = '#6b4726'; ctx.lineWidth = 2.6;
    this._line(ctx, -50, -8.6, 50, -8.6);
    this._line(ctx, -50, 8.6, 50, 8.6);
    // 栏杆桩
    ctx.fillStyle = '#5e442c'; ctx.strokeStyle = '#2e1e12'; ctx.lineWidth = 1.8;
    for (const px0 of [-44, 0, 44]) {
      this.rr(ctx, px0 - 2, -14, 4, 6, 1.5); ctx.fill(); ctx.stroke();
      this.rr(ctx, px0 - 2, 8, 4, 6, 1.5); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  // 仙人掌：柱状 + 分枝 + 刺点
  _drawCactus(ctx, x, y, s, seed) {
    const h = 44 * s;
    const v = hash1(seed * 37.7);
    ctx.fillStyle = 'rgba(120,90,40,.2)';
    ctx.beginPath(); ctx.ellipse(x + 3, y + 4, 12 * s, 4 * s, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = v > 0.5 ? '#4f8a5e' : '#457d54'; ctx.strokeStyle = 'rgba(24,52,32,.8)'; ctx.lineWidth = 2;
    this.rr(ctx, x - 5.4 * s, y - h, 10.8 * s, h + 4, 5 * s); ctx.fill(); ctx.stroke();
    // 分枝（左右各一，上翘）
    ctx.lineWidth = 2;
    for (const arm of [[-1, 0.42, 12], [1, 0.62, 9]]) {
      const ay = y - h * arm[1];
      ctx.strokeStyle = 'rgba(24,52,32,.8)';
      ctx.fillStyle = v > 0.5 ? '#4f8a5e' : '#457d54';
      this.rr(ctx, x + arm[0] * 5 * s - (arm[0] < 0 ? 9 * s : 0), ay - 4, 9 * s, 8, 3); ctx.fill(); ctx.stroke();
      this.rr(ctx, x + arm[0] * (5 + 4.4) * s - (arm[0] < 0 ? 5 * s : 0), ay - 14 * s * 0.6 - 4, 5.4 * s, 14 * s * 0.6 + 8, 2.6 * s);
      ctx.fill(); ctx.stroke();
    }
    // 棱线 + 刺点
    ctx.strokeStyle = 'rgba(24,52,32,.5)'; ctx.lineWidth = 1.2;
    this._line(ctx, x - 2 * s, y - h + 4, x - 2 * s, y + 2);
    this._line(ctx, x + 2 * s, y - h + 4, x + 2 * s, y + 2);
    ctx.fillStyle = 'rgba(240,250,230,.8)';
    for (let i = 0; i < 7; i++) {
      const py0 = y - h + 6 + (i * h) / 8;
      ctx.beginPath();
      ctx.arc(x - 5.6 * s, py0, 0.9, 0, TAU);
      ctx.arc(x + 5.6 * s, py0 + 3, 0.9, 0, TAU);
      ctx.fill();
    }
    if (v > 0.75) {
      ctx.fillStyle = '#e05a7a';
      ctx.beginPath(); ctx.arc(x, y - h - 1, 2.4, 0, TAU); ctx.fill();
    }
  }

  // 遗迹石柱：断裂砂岩柱 + 象形刻纹
  _drawRuinedColumn(ctx, x, y, seed) {
    const s = 0.9 + hash1(seed * 29.3) * 0.4;
    ctx.fillStyle = 'rgba(120,90,40,.2)';
    ctx.beginPath(); ctx.ellipse(x + 3, y + 5, 15 * s, 5 * s, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#a8844e'; ctx.strokeStyle = 'rgba(90,60,30,.8)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(x, y + 2, 14 * s, 5 * s, 0, 0, TAU); ctx.fill(); ctx.stroke();
    // 柱身（顶端断裂斜口）
    ctx.fillStyle = '#b08050';
    ctx.beginPath();
    ctx.moveTo(x - 8 * s, y + 2);
    ctx.lineTo(x - 6.4 * s, y - 34 * s);
    ctx.lineTo(x - 1 * s, y - 38 * s);
    ctx.lineTo(x + 6 * s, y - 30 * s);
    ctx.lineTo(x + 8 * s, y + 2);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    // 象形刻纹
    ctx.strokeStyle = 'rgba(90,60,30,.75)'; ctx.lineWidth = 1.4;
    for (const gp of [[-3, -26, 1], [-3.4, -18, 0], [-2.6, -10, 1]]) {
      this._line(ctx, x + gp[0] * s, y + gp[1] * s, x + (gp[0] + 6) * s, y + gp[1] * s);
      if (gp[2]) this._line(ctx, x + (gp[0] + 3) * s, y + (gp[1] - 3) * s, x + (gp[0] + 3) * s, y + (gp[1] + 3) * s);
    }
    // 断落柱段（半掩）
    ctx.fillStyle = '#a8844e'; ctx.strokeStyle = 'rgba(90,60,30,.8)'; ctx.lineWidth = 1.8;
    this.rr(ctx, x + 10 * s, y - 6, 16 * s, 8, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(224,196,130,.85)';
    ctx.beginPath(); ctx.ellipse(x + 18 * s, y + 3, 10 * s, 3 * s, 0.1, 0, TAU); ctx.fill();
  }

  // 商队遗骸：翻倒货车 + 散落货箱
  _drawCaravanWreck(ctx, x, y, seed) {
    const flip = hash1(seed * 11.3) > 0.5 ? -1 : 1;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(flip, 1);
    ctx.fillStyle = 'rgba(120,90,40,.2)';
    ctx.beginPath(); ctx.ellipse(0, 10, 30, 8, 0, 0, TAU); ctx.fill();
    // 翻倒车厢
    ctx.save();
    ctx.rotate(0.12);
    ctx.fillStyle = '#8a6a42'; ctx.strokeStyle = '#3a2a14'; ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-24, -6); ctx.lineTo(22, -10); ctx.lineTo(24, 4); ctx.lineTo(-22, 8);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(58,42,20,.7)'; ctx.lineWidth = 1.4;
    this._line(ctx, -18, -3, 18, -6);
    this._line(ctx, -16, 2, 20, -1);
    ctx.restore();
    // 脱落车轮
    this._circ(ctx, -28, 4, 9, '#7a5a34', '#2e2012', 2.2);
    ctx.strokeStyle = '#2e2012'; ctx.lineWidth = 1.4;
    for (let k = 0; k < 3; k++) {
      const a = k * Math.PI / 3;
      this._line(ctx, -28 - Math.cos(a) * 7, 4 - Math.sin(a) * 7, -28 + Math.cos(a) * 7, 4 + Math.sin(a) * 7);
    }
    // 货箱 ×2
    ctx.fillStyle = '#a8823c'; ctx.strokeStyle = '#5e4318'; ctx.lineWidth = 1.8;
    this.rr(ctx, 12, -14, 13, 11, 1.5); ctx.fill(); ctx.stroke();
    this._line(ctx, 12, -10, 25, -10);
    ctx.save();
    ctx.translate(20, 4);
    ctx.rotate(0.24);
    this.rr(ctx, -6, -6, 12, 10, 1.5); ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  // 半掩石门：断裂砂岩门框 + 风积沙
  _drawBuriedGate(ctx, x, y, seed) {
    ctx.fillStyle = 'rgba(120,90,40,.2)';
    ctx.beginPath(); ctx.ellipse(x, y + 6, 26, 8, 0, 0, TAU); ctx.fill();
    // 左柱（残高）
    ctx.fillStyle = '#b08050'; ctx.strokeStyle = 'rgba(90,60,30,.8)'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 20, y + 6); ctx.lineTo(x - 18, y - 30);
    ctx.lineTo(x - 10, y - 34); ctx.lineTo(x - 8, y + 6);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    // 右柱（半掩矮柱）
    ctx.beginPath();
    ctx.moveTo(x + 8, y + 6); ctx.lineTo(x + 9, y - 14);
    ctx.lineTo(x + 16, y - 16); ctx.lineTo(x + 18, y + 6);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    // 断梁（斜搭）
    ctx.save();
    ctx.translate(x - 2, y - 30);
    ctx.rotate(0.34);
    ctx.fillStyle = '#a8844e';
    this.rr(ctx, -4, -6, 30, 8, 2); ctx.fill(); ctx.stroke();
    ctx.restore();
    // 刻纹
    ctx.strokeStyle = 'rgba(90,60,30,.75)'; ctx.lineWidth = 1.3;
    this._line(ctx, x - 15, y - 22, x - 15, y - 8);
    this._line(ctx, x - 18, y - 16, x - 12, y - 16);
    // 风积沙掩埋
    ctx.fillStyle = 'rgba(224,196,130,.9)';
    ctx.beginPath();
    ctx.moveTo(x - 26, y + 6);
    ctx.quadraticCurveTo(x - 8, y - 4, x + 6, y + 2);
    ctx.quadraticCurveTo(x + 18, y - 2, x + 26, y + 6);
    ctx.closePath(); ctx.fill();
  }

  // 主题灌木（外围风景带用）：雪岭 / 沼泽 / 沙漠
  _drawFrostShrub(ctx, x, y, s, seed) {
    const r = 12 * s;
    const v1 = hash1(seed * 71.3 + 2.9);
    ctx.fillStyle = 'rgba(90,120,150,.18)';
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.58, r * 1.2, r * 0.42, 0, 0, TAU); ctx.fill();
    const edge = 'rgba(40,56,60,.7)';
    this._circ(ctx, x - r * 0.62, y, r * 0.62, '#5e7a6e', edge, 1.8);
    this._circ(ctx, x + r * 0.6, y + r * 0.05, r * 0.58, '#54706a', edge, 1.8);
    this._circ(ctx, x, y - r * 0.3, r * 0.68, '#5e7a6e', edge, 1.8);
    ctx.fillStyle = 'rgba(238,244,250,.85)';
    ctx.beginPath();
    ctx.arc(x - r * 0.3, y - r * 0.5, r * 0.26, 0, TAU);
    ctx.arc(x + r * 0.28, y - r * 0.44, r * 0.22, 0, TAU);
    ctx.fill();
  }

  _drawMarshShrub(ctx, x, y, s, seed) {
    const r = 12 * s;
    ctx.fillStyle = 'rgba(30,14,10,.2)';
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.58, r * 1.2, r * 0.42, 0, 0, TAU); ctx.fill();
    const edge = 'rgba(24,12,10,.7)';
    this._circ(ctx, x - r * 0.6, y, r * 0.62, '#5a3028', edge, 1.8);
    this._circ(ctx, x + r * 0.6, y + r * 0.05, r * 0.58, '#6e3a30', edge, 1.8);
    this._circ(ctx, x, y - r * 0.3, r * 0.66, '#6e3a30', edge, 1.8);
    ctx.fillStyle = '#7bbf5a';
    ctx.beginPath();
    ctx.arc(x - r * 0.2, y - r * 0.1, 1.6, 0, TAU);
    ctx.arc(x + r * 0.34, y - r * 0.34, 1.4, 0, TAU);
    ctx.fill();
  }

  _drawDryShrub(ctx, x, y, s, seed) {
    const r = 11 * s;
    ctx.fillStyle = 'rgba(120,90,40,.16)';
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.5, r * 1.1, r * 0.4, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#a8905e'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x - 1, y - r);
    ctx.moveTo(x, y); ctx.lineTo(x - r * 0.7, y - r * 0.6);
    ctx.moveTo(x, y); ctx.lineTo(x + r * 0.7, y - r * 0.66);
    ctx.moveTo(x, y); ctx.lineTo(x + r * 0.5, y - r * 0.2);
    ctx.stroke();
    ctx.strokeStyle = '#c4a878'; ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x - 1, y - r * 0.8); ctx.lineTo(x - r * 0.5, y - r * 1.0);
    ctx.moveTo(x + r * 0.4, y - r * 0.6); ctx.lineTo(x + r * 0.8, y - r * 0.9);
    ctx.stroke();
  }

  // 棕榈：弯干 + 扇叶（绿洲 / 沙漠外围）
  _drawPalm(ctx, x, y, s, seed) {
    const h = 40 * s;
    const bend = (hash1(seed * 47.3) - 0.5) * 0.8;
    ctx.fillStyle = 'rgba(120,90,40,.18)';
    ctx.beginPath(); ctx.ellipse(x + bend * 10, y + 4, 12 * s, 4 * s, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#8a6a42'; ctx.lineWidth = 4.4 * s; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + bend * 8 * s, y - h * 0.55, x + bend * 14 * s, y - h);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(90,66,38,.6)'; ctx.lineWidth = 1.4;
    for (let i = 1; i <= 3; i++) {
      const t = i / 4;
      const px = x + bend * 14 * s * t * t, py = y - h * t;
      this._line(ctx, px - 2.4 * s, py, px + 2.4 * s, py);
    }
    const hx = x + bend * 14 * s, hy = y - h;
    ctx.strokeStyle = '#4f8a5e'; ctx.lineWidth = 2.4 * s;
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI * (0.15 + (i / 5) * 0.7);
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.quadraticCurveTo(hx + Math.cos(a) * 14 * s, hy + Math.sin(a) * 10 * s - 4, hx + Math.cos(a) * 20 * s, hy + Math.sin(a) * 14 * s + 6);
      ctx.stroke();
    }
    ctx.fillStyle = '#5a9a6a';
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI * (0.15 + (i / 5) * 0.7);
      ctx.arc(hx + Math.cos(a) * 20 * s, hy + Math.sin(a) * 14 * s + 6, 2.2 * s, 0, TAU);
    }
    ctx.fill();
    ctx.fillStyle = '#6b4726';
    ctx.beginPath();
    ctx.arc(hx - 2.4 * s, hy + 3, 2 * s, 0, TAU);
    ctx.arc(hx + 2.6 * s, hy + 4, 2 * s, 0, TAU);
    ctx.fill();
  }

  // ================= 动态层 =================

  _perfNow() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  render(game, view, time) {
    const t0 = this._perfNow();
    const ctx = this.ctx;
    let dt = time - this._lastT;
    if (!(dt >= 0)) { dt = 0; if (this._fx.length) this._fx.length = 0; this._waveSeen.clear(); if (this._corpses.length) this._corpses.length = 0; } // 重开/回主菜单：清空残留粒子/剑气跟踪/上一局尸体
    if (dt > 0.1) dt = 0;
    this._lastT = time;
    this._frame++;

    // T27：逻辑世界坐标 → 画布后备像素（rs=1 时保持单位变换；帧尾复位为 identity，外部检测/异常自愈均看到干净上下文）
    const rs = this._rs || 1;
    if (rs !== 1) ctx.setTransform(rs, 0, 0, rs, 0, 0);
    // T27：静态层已验证整幅不透明时跳过全屏 clearRect（drawImage 源覆盖整个画布，无残留像素）；否则保留清除保证正确性
    if (!this._staticOpaque) ctx.clearRect(0, 0, this.w, this.h);
    ctx.drawImage(this.staticLayer, 0, 0, this.w, this.h);
    // 合成层可能大于地图世界（含延展风景带），动态内容统一按地图世界坐标偏移
    ctx.save();
    // FX 增强：暴击微震——仅作用于动态层的渲染位移（确定性抖动，lowFx 关闭），不改引擎时间/坐标/判定
    let shx = 0, shy = 0;
    if (this._shakeT > 0 && !this.lowFx) {
      const k = Math.min(1, this._shakeT / 0.1);
      shx = Math.sin(time * 179) * this._shakeAmp * k;
      shy = Math.cos(time * 223) * this._shakeAmp * 0.7 * k;
      this._shakeT = Math.max(0, this._shakeT - dt);
    }
    ctx.translate(this.padX + shx, this.padY + shy);
    // ① 云影漂移（光照层次）
    this.drawClouds(ctx, time);

    // ① 燃烧区（地面贴花 + 火舌 + 火星 + 柔光）
    for (const z of game.zones) this.drawZone(ctx, z, time);

    // ② 出生口红雾、火把、基地金旗、水面微光
    this.drawAmbient(ctx, time);

    // ②.5 T19 尸体层（倒地渐隐，画在地面实体之下）
    this.drawCorpses(ctx, time, dt);

    // 瞄准缓存
    this.updateAim(game, time, dt);

    // ③ 射程预览 / 路径液点 / 技能瞄准圈 / 英雄移动标记
    if (view && view.preview) this.drawRange(ctx, view.preview, time);
    if (view && view.skillPreview) this.drawSkillPreview(ctx, view.skillPreview, time);
    if (game.hero && game.hero.alive && game.hero.moveTarget) this._drawHeroTarget(ctx, game.hero, time);

    // ④ 弹体地面投影/落点预警 → 按基线 y 排序的地面实体
    this.drawProjectileGround(ctx, game);

    const order = this._order;
    let n = 0;
    const put = (y, kind, ref) => {
      let o = order[n];
      if (!o) { o = { y: 0, kind: 0, ref: null }; order[n] = o; }
      o.y = y; o.kind = kind; o.ref = ref; n++;
    };
    for (const s of SLOTS) {
      const t = game.towerAt(s.id);
      if (t) put(s.y * CELL + 4, 1, t);
      else put(s.y * CELL + 4, 0, s);
    }
    for (const s of game.soldiers) if (s.alive) put(s.y * CELL, 2, s);
    // T19 骑士状态沿（render 层检测：drawHero 只在存活时被调用）：死亡瞬间快照尸体 → 复活起点
    const hr = game.hero;
    if (hr) {
      if (hr.alive) {
        if (!this._heroPrevAlive) this._heroRiseAt = time;
        this._heroLastX = hr.x; this._heroLastY = hr.y; this._heroLastFace = hr.face >= 0 ? 1 : -1;
      } else if (this._heroPrevAlive) {
        this._pushCorpse({
          type: 'hero', x: this._heroLastX, y: this._heroLastY, R: 15, facing: this._heroLastFace, t: 0,
          pose: { moving: false, runPh: 0, inWindup: false, wprog: 0, wind: 0, since: 9, hurtK: 0 },
        });
      }
      this._heroPrevAlive = hr.alive;
    }
    for (const e of game.enemies) {
      if (e.dead || e.leaked || e.def.flying) continue;
      put(e.y * CELL, 3, e);
    }
    if (game.hero && game.hero.alive) put(game.hero.y * CELL + 1, 4, game.hero);
    // 插入排序（复用数组 + 池化对象，无新分配）
    for (let i = 1; i < n; i++) {
      const o = order[i];
      let j = i - 1;
      while (j >= 0 && order[j].y > o.y) { order[j + 1] = order[j]; j--; }
      order[j + 1] = o;
    }
    for (let i = 0; i < n; i++) {
      const o = order[i];
      if (o.kind === 1) this.drawTower(ctx, o.ref, time, view);
      else if (o.kind === 0) this.drawEmptySlot(ctx, o.ref, view);
      else if (o.kind === 2) this.drawSoldier(ctx, o.ref, time);
      else if (o.kind === 3) this.drawEnemy(ctx, o.ref, time);
      else this.drawHero(ctx, o.ref, time, view);
    }

    // ⑤ 飞行敌人与飞行弹体
    for (const e of game.enemies) {
      if (e.dead || e.leaked || !e.def.flying) continue;
      this.drawEnemy(ctx, e, time);
    }
    this.drawProjectiles(ctx, game);
    this.drawHeroWaves(ctx, game, time); // T18b：骑士剑气弹道（game.heroWaves，纯视觉）
    if (game.hero && !game.hero.alive && (game.phase === 'wave' || game.phase === 'prepare')) {
      this._drawHeroRespawn(ctx, game.hero, time);
    }

    // ⑤.5 渲染侧粒子（受击火花 / 击杀碎屑，纯视觉，不改判定）
    this._updateFx(dt);
    this._drawFx(ctx);

    // ⑥ 特效（不含飘字）
    for (const fx of game.effects) {
      if (fx.type === 'text') continue;
      this.drawEffect(ctx, fx, time);
    }
    // ⑦ 飘字
    for (const fx of game.effects) {
      if (fx.type !== 'text') continue;
      this.drawText(ctx, fx);
    }
    ctx.restore();
    if (rs !== 1) ctx.setTransform(1, 0, 0, 1, 0, 0); // 复位为 identity（与 recoverAfterError / 测试探针的「单位变换」口径一致）

    // 清理失活缓存（Map 迭代删除安全）；消失的存活敌人按击杀触发类型化碎屑
    const fxOk = dt > 0 && dt <= 0.2 && game.phase !== 'menu' && game.phase !== 'defeat';
    for (const entry of this._eState) {
      const st = entry[1];
      if (st.seen !== this._frame) {
        if (fxOk && st.R && st.hp > 0 && st.dist < PATH.length - 0.8) {
          this._spawnDeathFx(st);
          // T19 尸体快照：差异化解体粒子同时触发，尸体从最后可见位置倒地（纯渲染层）
          this._pushCorpse({ type: st.type, x: st.x, y: st.y, R: st.R, facing: st.facing || 1, t: 0 });
        }
        this._eState.delete(entry[0]);
      }
    }
    for (const id of this.aim.keys()) {
      let alive = false;
      for (const t of game.towers) if (t.id === id) { alive = true; break; }
      if (!alive) this.aim.delete(id);
    }
    // P0 加固：已售出/重建的塔同步清理 _tFx（炮口烟一次性标记），长局不随塔序号无限增长
    if (this._tFx.size) {
      for (const id of this._tFx.keys()) {
        let alive = false;
        for (const t of game.towers) if (t.id === id) { alive = true; break; }
        if (!alive) this._tFx.delete(id);
      }
    }

    // 自适应降级：EMA 帧耗 > 20ms 持续 1.5s
    if (!this._forceLow && !this.lowFx) {
      const cost = this._perfNow() - t0;
      this._ema = this._ema ? this._ema * 0.9 + cost * 0.1 : cost;
      const nowS = this._perfNow() / 1000;
      const rdt = this._lastReal ? Math.min(0.5, nowS - this._lastReal) : 0;
      this._lastReal = nowS;
      if (this._ema > 20) this._slowT += rdt; else this._slowT = 0;
      if (this._slowT > 1.5) this._setLowFx(true);
    } else {
      this._lastReal = this._perfNow() / 1000;
    }
  }

  // lowFx 档位统一切换入口（自动降级仅在完整渲染帧尾调用，不留半帧状态）。
  // 渐变缓存 _GC / 纹理 pattern _PATS 的 key 与档位无关：lowFx 分支走平涂色不读不写 _GC，切档无需也不应重建缓存；
  // 只需切换档位并复位帧耗采样，后续帧按新档位一致绘制（粒子/尸体在 lowFx 档下走各自的快速渐隐分支，天然兼容存量对象）。
  _setLowFx(on) {
    on = !!on;
    if (this.lowFx === on) return;
    this.lowFx = on;
    this._ema = 0;
    this._slowT = 0;
  }

  // 主循环异常自愈（仅由 main.js 在 render 抛错后调用）：把画布上下文恢复到默认态（含 save 栈/变换/裁剪/透明度），
  // 下一帧从头重绘静态层 + 动态层，避免单次异常残留的上下文状态污染后续所有帧（旧现象：画面只剩贴图/漂移）。
  recoverAfterError() {
    const ctx = this.ctx;
    if (!ctx) return false;
    try {
      if (typeof ctx.reset === 'function') ctx.reset();
      return true;
    } catch (e) { return false; }
  }

  // ---------- 瞄准缓存 ----------

  _setAim(t, dx, dy) {
    if (dx * dx + dy * dy < 1e-7) return;
    let a = this.aim.get(t.id);
    if (!a) {
      const np = nearestOnPath(PATH, t.x, t.y);
      a = { cur: Math.atan2(np.y - t.y, np.x - t.x), tgt: 0, dirty: false };
      this.aim.set(t.id, a);
    }
    a.tgt = Math.atan2(dy, dx);
    a.dirty = true;
  }

  updateAim(game, time, dt) {
    // 从新 tracer / beam 更新箭塔与法师塔
    for (const fx of game.effects) {
      if (fx.type === 'tracer') {
        if (fx.kind === 'slash' || fx.fromId != null) continue;
        let best = null, bd = 0.45;
        for (const t of game.towers) {
          if (t.type !== 'arrow') continue;
          const d = Math.hypot(fx.x1 - t.x, fx.y1 - (t.y - 0.55));
          if (d < bd) { bd = d; best = t; }
        }
        if (best) this._setAim(best, fx.x2 - fx.x1, fx.y2 - fx.y1);
      } else if (fx.type === 'beam') {
        let best = null, bd = 0.45;
        for (const t of game.towers) {
          if (t.type !== 'mage' && t.type !== 'frost' && t.type !== 'tesla') continue;
          const oy = t.type === 'tesla' ? 0.9 : 0.75;
          const d = Math.hypot(fx.x1 - t.x, fx.y1 - (t.y - oy));
          if (d < bd) { bd = d; best = t; }
        }
        if (best) this._setAim(best, fx.x2 - fx.x1, fx.y2 - fx.y1);
      }
    }
    for (const p of game.projectiles) {
      let best = null, bd = 0.5;
      for (const t of game.towers) {
        if (t.type !== 'artillery') continue;
        const d = Math.hypot(p.x0 - t.x, p.y0 - (t.y - 0.35));
        if (d < bd) { bd = d; best = t; }
      }
      if (best) this._setAim(best, p.x1 - p.x0, p.y1 - p.y0);
    }
    // 初始化（指向 nearestOnPath 投影点）& 平滑旋转
    for (const t of game.towers) {
      let a = this.aim.get(t.id);
      if (!a) {
        const np = nearestOnPath(PATH, t.x, t.y);
        const ang = Math.atan2(np.y - t.y, np.x - t.x);
        a = { cur: ang, tgt: ang, dirty: false };
        this.aim.set(t.id, a);
      }
      let da = a.tgt - a.cur;
      while (da > Math.PI) da -= TAU;
      while (da < -Math.PI) da += TAU;
      a.cur += da * Math.min(1, dt * 18);
    }
  }

  // ---------- 射程预览 ----------

  drawRange(ctx, pv, time) {
    const cx = pv.x * CELL, cy = pv.y * CELL, r = pv.range * CELL;
    const r2 = pv.range * pv.range;
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU);
    ctx.fillStyle = 'rgba(255,236,150,.08)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,236,150,.35)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,236,150,.85)'; ctx.lineWidth = 2;
    ctx.setLineDash([9, 7]);
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(4, r - 5), 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    // 路径液点（沿用密集路径点，r4.5 脉冲 ±0.6）
    const pts = PATH.points;
    for (let i = 0; i < pts.length; i += 6) {
      const p = pts[i];
      const dx = p.x - pv.x, dy = p.y - pv.y;
      if (dx * dx + dy * dy <= r2) {
        const rr = 4.5 + 0.6 * Math.sin(time * 6 + i * 0.35);
        ctx.fillStyle = 'rgba(255,226,120,.45)';
        ctx.beginPath(); ctx.arc(p.x * CELL, p.y * CELL, rr + 2.5, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,244,190,.95)';
        ctx.beginPath(); ctx.arc(p.x * CELL, p.y * CELL, rr, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
  }

  // ---------- 塔位 / 空位 ----------

  drawPlatform(ctx, x, y) {
    const low = this.lowFx;
    // 落影
    pEll(ctx, x, y + 13.6, 25.6, 8.4, 0, 0, 0);
    ctx.fillStyle = 'rgba(18,26,16,.26)'; ctx.fill();
    // 侧壁（石台厚度）
    pCirc(ctx, x, y + 9, 25);
    ctx.fillStyle = F(ctx, low, 'plat' + Math.round(x) + '_' + Math.round(y) + ':side', x - 25, y - 16, x + 25, y + 34, [0, '#bcb4a0', 0.35, '#8a8270', 0.75, '#5c5646', 1, '#35302a'], '#8a8270');
    ctx.fill();
    ink(ctx, '#26221a', 1.8 * (2.3));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.9, x - 26, y - 16, 52, 52);
      ctx.fillStyle = 'rgba(14,12,8,.42)'; ctx.fillRect(x - 26, y + 16, 52, 20);
      ctx.restore();
    }
    // T29：石臼外环（12 块楔形护石，受光左上亮 / 右下暗；下沿加粗描边 → 塔基「石臼」层次）
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU + 0.26;
      const bx = x + Math.cos(a) * 27.2, by = y + 9 + Math.sin(a) * 11.4;
      if (Math.sin(a) < -0.55) continue; // 上沿（背面）被台面遮挡，不画
      const top = Math.sin(a) < 0.15;
      pRr(ctx, bx - 4.6, by - 3.2, 9.2, 6.4, 2.2);
      ctx.fillStyle = top ? '#d9d1ba' : (k % 2 ? '#8f8874' : '#7d7664');
      ctx.fill();
      ink(ctx, SB.INK, top ? 1.5 : 2.0);
      if (!low) {
        ctx.strokeStyle = top ? 'rgba(255,250,232,.65)' : 'rgba(255,246,224,.28)';
        ctx.lineWidth = 1.1; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(bx - 3, by - 1.8); ctx.lineTo(bx + 2.6, by - 1.8); ctx.stroke();
      }
    }
    // 台面（圆形石台：径向受光 + 错缝砖 + 同心石环 + 放射缝 + 裂纹/苔）
    ctx.save();
    ctx.translate(x, y + 4);
    pCirc(ctx, 0, 0, 25);
    ctx.fillStyle = low ? '#bfb7a3' : RG(ctx, 'plat:face', 0, 0, 2, 32, [0, '#fff9e8', 0.4, '#ddd5bd', 0.76, '#aaa18a', 1, '#6e6756']);
    ctx.fill();
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'brick', 0.78, -27, -27, 54, 54);
      ctx.fillStyle = 'rgba(20,16,10,.28)'; ctx.beginPath(); ctx.ellipse(9, 10, 22, 19, 0.6, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(44,38,24,.5)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(0, 0, 16.4, 0, TAU); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,248,228,.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(0, 0, 17.6, 0, TAU); ctx.stroke();
      ctx.strokeStyle = 'rgba(40,34,22,.44)'; ctx.lineWidth = 1.2;
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4 + 0.39;
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * 7.6, Math.sin(a) * 7.6); ctx.lineTo(Math.cos(a) * 24, Math.sin(a) * 24); ctx.stroke();
      }
      // T29：环饰铜钉（8 枚，嵌在放射缝之间；左上受光点高光，右下压暗）
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4 + 0.39 + Math.PI / 8;
        const sx = Math.cos(a) * 20.6, sy = Math.sin(a) * 20.6;
        pCirc(ctx, sx, sy, 2.1);
        ctx.fillStyle = Math.sin(a) + Math.cos(a) < 0 ? '#ffd873' : '#c8932e'; ctx.fill();
        ctx.strokeStyle = '#3a2a10'; ctx.lineWidth = 1.1; ctx.stroke();
        if (Math.sin(a) + Math.cos(a) < 0) { pCirc(ctx, sx - 0.6, sy - 0.6, 0.6); ctx.fillStyle = '#fff6cc'; ctx.fill(); }
      }
      ctx.strokeStyle = 'rgba(30,26,16,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-18, 6); ctx.lineTo(-11, 9); ctx.lineTo(-8, 14); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(14, -12); ctx.lineTo(9, -8); ctx.stroke();
      ctx.fillStyle = 'rgba(96,132,60,.55)'; ctx.beginPath(); ctx.ellipse(-15, 12, 6.4, 3, 0.5, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(140,176,90,.4)'; ctx.beginPath(); ctx.ellipse(-17, 10.4, 3.4, 1.6, 0.5, 0, TAU); ctx.fill();
      ctx.restore();
    }
    pCirc(ctx, 0, 0, 25);
    ink(ctx, '#2a2418', 2.4);
    if (!low) {
      ctx.strokeStyle = 'rgba(255,250,232,.7)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(0, 0, 21.8, 3.45, 4.55); ctx.stroke();
      ctx.strokeStyle = 'rgba(18,14,8,.42)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, 22.8, 0.35, 1.5); ctx.stroke();
    }
    // 轴心石凸
    orb(ctx, low, 'plat:hub', 0, 0, 4.2, '#f6eed8', '#b8ae94', '#5e5644', '#262014', 1.4, 0.9);
    ctx.restore();
  }


  drawEmptySlot(ctx, s, view) {
    const x = s.x * CELL, y = s.y * CELL;
    const hovered = view && view.hoverSlot === s.id;
    const selecting = !!(view && view.selectedType);
    // 自然夯土空地（不显示字母 / UI 桩点；悬停时才有高亮环）
    ctx.fillStyle = 'rgba(24,38,22,.18)';
    ctx.beginPath(); ctx.ellipse(x, y + 12, 29, 12, 0, 0, TAU); ctx.fill();
    // 外圈浅草缘
    ctx.fillStyle = 'rgba(126,164,88,.55)';
    ctx.beginPath(); ctx.ellipse(x, y + 6, 28, 21, 0, 0, TAU); ctx.fill();
    // 踩实的夯土
    ctx.fillStyle = '#c9b78a';
    ctx.beginPath(); ctx.ellipse(x, y + 6, 24.5, 18, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(74,56,34,.55)'; ctx.lineWidth = 2.2; ctx.stroke();
    // 内圈压痕
    ctx.fillStyle = 'rgba(171,144,98,.6)';
    ctx.beginPath(); ctx.ellipse(x, y + 7, 15.5, 11, 0, 0, TAU); ctx.fill();
    // 边缘碎石（按塔位固定散布，避免闪烁）
    const sp = s.x * 3.7 + s.y * 5.3;
    for (let k = 0; k < 5; k++) {
      const a = k * 1.26 + sp;
      const px = x + Math.cos(a) * 21.5, py = y + 6 + Math.sin(a) * 15.5;
      ctx.fillStyle = k % 2 ? '#b8b0a0' : '#a79f8e';
      ctx.strokeStyle = 'rgba(58,44,26,.55)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.ellipse(px, py, 3.2, 2.2, a, 0, TAU); ctx.fill(); ctx.stroke();
    }
    // 零星草芽
    ctx.strokeStyle = 'rgba(74,124,58,.75)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      const a = k * 2.1 + sp * 1.7;
      const gx = x + Math.cos(a) * 25.5, gy = y + 8 + Math.sin(a) * 16.5;
      ctx.beginPath();
      ctx.moveTo(gx, gy); ctx.lineTo(gx - 2, gy - 5);
      ctx.moveTo(gx, gy); ctx.lineTo(gx + 2, gy - 4.4);
      ctx.stroke();
    }
    if (hovered) {
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = selecting ? '#7ee07e' : '#ffd54f';
      ctx.beginPath(); ctx.ellipse(x, y + 6, 25, 18.5, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(x, y + 4, 28.5, 0, TAU);
      ctx.strokeStyle = selecting ? '#3f9142' : '#ffd54f';
      ctx.lineWidth = 3.5; ctx.stroke();
    }
  }

  // ---------- 防御塔 ----------

  drawTower(ctx, t, time, view) {
    const x = t.x * CELL, y = t.y * CELL;
    const def = TOWERS[t.type];
    const st = getTowerStats(t);
    const branch = t.branch;
    const bc = branch ? def.branches[branch].color : null;
    const aimEnt = this.aim.get(t.id);
    const aimAng = aimEnt ? aimEnt.cur : 0;

    // 支援塔光环（地面，画在塔体之下，半径与增益范围一致）
    if (t.type === 'support') {
      const rad = (st.range || 2.4) * CELL;
      const ac = branch === 'drum' ? '#ff9d6b' : branch === 'radiance' ? '#ffe08a' : '#ffd54f';
      ctx.save();
      ctx.globalAlpha = 0.06 + 0.025 * Math.sin(time * 2.0 + t.id);
      ctx.fillStyle = ac;
      ctx.beginPath(); ctx.ellipse(x, y + 14, rad, rad * 0.52, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.30;
      ctx.strokeStyle = ac; ctx.lineWidth = 1.5; ctx.setLineDash([7, 7]);
      ctx.beginPath(); ctx.ellipse(x, y + 14, rad, rad * 0.52, 0, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    // 圣骑士团常显淡金光环（地面，画在塔体之下）
    if (t.type === 'barracks' && branch === 'paladin') {
      const rad = (st.auraRadius || 2.5) * CELL;
      ctx.save();
      ctx.globalAlpha = 0.08 + 0.02 * Math.sin(time * 2.2 + t.id);
      ctx.fillStyle = '#ffd54f';
      ctx.beginPath(); ctx.ellipse(x, y + 14, rad, rad * 0.52, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.ellipse(x, y + 14, rad, rad * 0.52, 0, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // —— 纯视觉放大：以塔基为锚点放大 TOWER_VIS×，判定 / 射程不变 ——
    ctx.save();
    ctx.translate(x, y + 16);
    ctx.scale(TOWER_VIS, TOWER_VIS);
    ctx.translate(-x, -(y + 16));

    // T29：等级底光环（L3 银蓝环 / L4 分支色辉光 + 金环金钉），画在塔基平台之下
    this._towerTierBase(ctx, x, y, t, time);
    // 接触影 + 石台
    ctx.fillStyle = 'rgba(24,38,22,.28)';
    ctx.beginPath(); ctx.ellipse(x, y + 20, 29, 10, 0, 0, TAU); ctx.fill();
    this.drawPlatform(ctx, x, y);

    // 攻击同步量（只由 t.cd 与 st.cooldown 推导）
    const cd = st.cooldown || 0;
    let ant = 0, s = 99;
    if (t.cd > 0) {
      s = cd - t.cd;
      ant = clamp(1 - t.cd / Math.min(0.16, 0.25 * cd), 0, 1);
    }
    const S = this._TS;
    S.cd = cd; S.s = s; S.ant = ant; S.time = time; S.fire = t.cd > 0 && s >= 0 && s < 0.5;
    S.low = this.lowFx; S.id = t.id; S.level = t.level; S.branch = branch; S.bc = bc;
    S.motion = this.motion; S.aim = aimAng;

    if (t.type === 'arrow') this.drawArrowTower(ctx, x, y, t, S);
    else if (t.type === 'barracks') this.drawBarracks(ctx, x, y, t, S);
    else if (t.type === 'mage') this.drawMageTower(ctx, x, y, t, S);
    else if (t.type === 'frost') this.drawFrostTower(ctx, x, y, t, S);
    else if (t.type === 'tesla') this.drawTeslaTower(ctx, x, y, t, S);
    else if (t.type === 'support') this.drawSupportTower(ctx, x, y, t, S);
    else if (t.type === 'venom') this.drawVenomTower(ctx, x, y, t, S);
    else if (t.type === 'ballista') this.drawBallistaTower(ctx, x, y, t, S);
    else this.drawArtillery(ctx, x, y, t, S);

    // T29：升级状态外显 —— L3 单旗 / L4 双旗 + 杆灯 + 塔身金辉光点（一眼读出等级）
    this._towerTierCrown(ctx, x, y, t, S);
    // 等级标记
    this.drawLevelMarks(ctx, x, y, t, S);
    ctx.restore();

    // 选中 / 悬停圈（世界坐标，匹配放大后的塔基）
    if (view && (view.selectedSlot === t.slotId || view.hoverSlot === t.slotId)) {
      ctx.beginPath(); ctx.arc(x, y + 8, 35, 0, TAU);
      ctx.strokeStyle = view.selectedSlot === t.slotId ? '#ffd54f' : 'rgba(255,235,160,.9)';
      ctx.lineWidth = view.selectedSlot === t.slotId ? 3.5 : 3;
      ctx.stroke();
    }
  }

  // ---- T29 塔升级状态外显：底光环（塔基之下）----
  _towerTierBase(ctx, x, y, t, time) {
    const tier = t.branch ? 4 : t.level;
    if (!(tier >= 3)) return;
    const mo = this.motion;
    if (tier >= 4) {
      const def = TOWERS[t.type];
      const bc = (t.branch && def && def.branches && def.branches[t.branch] && def.branches[t.branch].color) || '#ffd54f';
      ctx.save();
      // 分支色辉光（呼吸）
      ctx.globalAlpha = 0.24 + 0.08 * Math.sin(time * 2.4 + t.x * 3);
      ctx.fillStyle = bc;
      ctx.beginPath(); ctx.ellipse(x, y + 15, 37, 15.5, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = SB.GOLD; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.ellipse(x, y + 15, 35, 14.6, 0, 0, TAU); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,243,176,.85)'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.ellipse(x, y + 15, 30.4, 12.4, 0, 0, TAU); ctx.stroke();
      // 8 枚金钉（缓慢绕行，L4 专属仪式感）
      for (let k = 0; k < 8; k++) {
        const a = k * TAU / 8 + time * 0.45 * mo + t.id * 0.4;
        pCirc(ctx, x + Math.cos(a) * 32.6, y + 15 + Math.sin(a) * 13.4, 2.0);
        ctx.fillStyle = '#ffe38a'; ctx.fill();
        ctx.strokeStyle = '#5a3a10'; ctx.lineWidth = 1; ctx.stroke();
      }
      ctx.restore();
    } else {
      // L3：银蓝加固环 + 4 铆钉（单层，不喧宾夺主）
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = '#9fc6ee'; ctx.lineWidth = 1.9;
      ctx.beginPath(); ctx.ellipse(x, y + 17, 31, 11.6, 0, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 0.9;
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2 + 0.78;
        pCirc(ctx, x + Math.cos(a) * 31, y + 17 + Math.sin(a) * 11.6, 1.9);
        ctx.fillStyle = '#d7e8fa'; ctx.fill();
        ctx.strokeStyle = '#2a3a50'; ctx.lineWidth = 1; ctx.stroke();
      }
      ctx.restore();
    }
  }

  // ---- T29 塔升级状态外显：侧旗 / 杆灯 / 金辉（塔体之上、等级标记之下）----
  _towerTierCrown(ctx, x, y, t, S) {
    const tier = S.branch ? 4 : S.level;
    if (!(tier >= 3)) return;
    const low = S.low, mo = S.motion, time = S.time;
    const bc = S.bc || '#3f78c4';
    const n = tier >= 4 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const sgn = tier >= 4 ? (i === 0 ? -1 : 1) : 1;
      const col = tier >= 4 ? (i === 0 ? bc : '#c9432e') : bc;
      const px = x + sgn * 27.5, base = y + 6, top = y - (tier >= 4 ? 28 : 23);
      // 旗杆（墨线 + 木芯 + 高光）
      ctx.lineCap = 'round';
      ctx.strokeStyle = SB.INK; ctx.lineWidth = 4.8;
      ctx.beginPath(); ctx.moveTo(px, base); ctx.lineTo(px, top); ctx.stroke();
      ctx.strokeStyle = '#c8964e'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(px, base); ctx.lineTo(px, top); ctx.stroke();
      if (!low) {
        ctx.strokeStyle = 'rgba(255,240,200,.8)'; ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(px - 0.8, base - 3); ctx.lineTo(px - 0.8, top + 3); ctx.stroke();
      }
      // 杆座（小石墩，免旗杆悬空）
      pRr(ctx, px - 3.6, base - 2.4, 7.2, 5, 1.8);
      ctx.fillStyle = low ? '#a8a08c' : '#c8c0aa'; ctx.fill(); ink(ctx, SB.INK, 1.6);
      // 杆顶金球 / 枪尖
      orb(ctx, low, 'tflag:fin' + tier, px, top - 3.6, 3.5, '#fff6cc', '#ffd54f', '#8a5a14', SB.INK, 1.6);
      if (tier >= 4) {
        ctx.fillStyle = '#fff3b0';
        ctx.beginPath(); ctx.moveTo(px, top - 11.5); ctx.lineTo(px + 2.4, top - 7.4); ctx.lineTo(px, top - 3.4); ctx.lineTo(px - 2.4, top - 7.4); ctx.closePath(); ctx.fill();
        ink(ctx, SB.INK, 1.2);
      }
      // 燕尾旗（朝外飘：左杆向左，右杆向右）
      const dir = sgn;
      const len = tier >= 4 ? 17 : 14, h = tier >= 4 ? 12.5 : 10.5, fy = top + 2.4;
      const w1 = Math.sin(time * 4.2 + sgn * 1.3 + S.id * 0.7) * 1.9 * mo;
      const w2 = Math.sin(time * 4.2 + sgn * 1.3 + 1.2 + S.id * 0.7) * 1.5 * mo;
      ctx.beginPath();
      ctx.moveTo(px, fy);
      ctx.quadraticCurveTo(px + dir * len * 0.55, fy + 1.2 + w2, px + dir * len, fy + h * 0.42 + w1);
      ctx.lineTo(px + dir * len * 0.66, fy + h * 0.52 + w2 * 0.7);
      ctx.lineTo(px + dir * len, fy + h + w1);
      ctx.quadraticCurveTo(px + dir * len * 0.55, fy + h - 0.8 + w2, px, fy + h);
      ctx.closePath();
      ctx.fillStyle = col; ctx.fill();
      if (!low) {
        ctx.save(); ctx.clip();
        ctx.fillStyle = 'rgba(255,255,255,.26)'; ctx.fillRect(px - len - 2, fy - 2, len * 2 + 4, h * 0.38);
        ctx.fillStyle = 'rgba(18,10,24,.24)'; ctx.fillRect(px - len - 2, fy + h * 0.72, len * 2 + 4, h * 0.4);
        ctx.restore();
      }
      ink(ctx, SB.INK, 2.0);
      if (!low) {
        ctx.strokeStyle = 'rgba(255,243,176,.85)'; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.moveTo(px + dir * 2, fy + 1.8); ctx.lineTo(px + dir * (len - 4), fy + h * 0.5 + w1 * 0.6); ctx.stroke();
      }
      // L4：杆身挂小灯笼（暖光）
      if (tier >= 4) {
        const ly = top + 13;
        pRr(ctx, px - 2.8, ly, 5.6, 6.8, 1.6); ctx.fillStyle = '#3a2410'; ctx.fill(); ink(ctx, SB.INK, 1.3);
        pRr(ctx, px - 1.7, ly + 1.2, 3.4, 4.4, 1); ctx.fillStyle = '#ffe38a'; ctx.fill();
        if (!low) this._glowAt(ctx, '#ffd54f', px, ly + 3.4, 7, 0.5 + 0.15 * Math.sin(time * 6 + i));
      }
    }
    // L4：分身金辉光点（Glints，4 枚绕塔缓行）
    if (tier >= 4 && !low) {
      const pa = ctx.globalAlpha;
      for (let k = 0; k < 4; k++) {
        const a = time * 1.5 * mo + k * TAU / 4 + S.id;
        const gx = x + Math.cos(a) * 31, gy = y - 24 + Math.sin(a) * 17;
        ctx.globalAlpha = pa * (0.5 + 0.5 * Math.sin(time * 5 + k * 2.1));
        ctx.fillStyle = '#fff3b0';
        this._star(ctx, gx, gy, 3.6, 1.3, 4); ctx.fill();
      }
      ctx.globalAlpha = pa;
    }
    // L4：塔尖圣光（柔和金辉，立在塔身后方光晕感）
    if (tier >= 4 && !low) this._glowAt(ctx, '#ffe08a', x, y - 30, 34, 0.14 + 0.05 * Math.sin(time * 2.6 + S.id));
  }

  drawLevelMarks(ctx, x, y, t, S) {
    if (t.level < 4) {
      // T29：等级宝钻（菱形金钉，亮/暗对比更清楚；底部小墨影托底）
      for (let i = 0; i < 3; i++) {
        const px = x + (i - 1) * 11, py = y + 34;
        pEll(ctx, px, py + 2.4, 4.2, 1.8, 0, 0, 0);
        ctx.fillStyle = 'rgba(16,12,24,.32)'; ctx.fill();
        const r = i < t.level ? 4.4 : 3.4;
        ctx.beginPath(); ctx.moveTo(px, py - r); ctx.lineTo(px + r, py); ctx.lineTo(px, py + r); ctx.lineTo(px - r, py); ctx.closePath();
        if (i < t.level) {
          ctx.fillStyle = '#ffd54f'; ctx.fill();
          ink(ctx, '#3a2810', 1.5);
          ctx.beginPath(); ctx.moveTo(px - 1.4, py - 1.6); ctx.lineTo(px, py - 2.8); ctx.lineTo(px + 1.4, py - 1.6); ctx.lineTo(px, py - 0.4); ctx.closePath();
          ctx.fillStyle = '#fff6cc'; ctx.fill();
        } else {
          ctx.fillStyle = 'rgba(46,38,30,.62)'; ctx.fill();
          ink(ctx, 'rgba(18,14,10,.85)', 1.3);
        }
      }
      return;
    }
    // L4 金边徽牌 20×14 @ (0,+33)
    const bx = x - 10, by = y + 26;
    ctx.fillStyle = S.bc || '#ffd54f'; ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 2;
    this.rr(ctx, bx, by, 20, 14, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,.22)';
    this.rr(ctx, bx + 1.5, by + 1.5, 17, 11, 2); ctx.fill();
    ctx.strokeStyle = '#fff3b0'; ctx.lineWidth = 1.6;
    const mx = x, my = by + 7;
    const br = t.branch;
    if (br === 'marksman') {
      ctx.beginPath(); ctx.arc(mx - 2, my, 4.5, -1.1, 1.1); ctx.stroke();
      this._line(ctx, mx - 4, my, mx + 5, my);
    } else if (br === 'repeater') {
      this._line(ctx, mx - 5, my - 3, mx + 5, my - 3);
      this._line(ctx, mx - 5, my, mx + 5, my);
      this._line(ctx, mx - 5, my + 3, mx + 5, my + 3);
    } else if (br === 'paladin') {
      this._line(ctx, mx, my - 4.5, mx, my + 4.5);
      this._line(ctx, mx - 4, my - 0.5, mx + 4, my - 0.5);
    } else if (br === 'berserker') {
      this._line(ctx, mx - 4, my + 3.5, mx + 4, my - 3.5);
      ctx.beginPath(); ctx.moveTo(mx + 4, my - 3.5); ctx.lineTo(mx + 1, my - 3.5); ctx.lineTo(mx + 4, my - 0.5); ctx.stroke();
    } else if (br === 'pyro') {
      ctx.beginPath(); ctx.moveTo(mx, my - 5); ctx.quadraticCurveTo(mx + 4.5, my, mx, my + 4.5); ctx.quadraticCurveTo(mx - 4.5, my, mx, my - 5); ctx.stroke();
    } else if (br === 'arcane') {
      ctx.beginPath(); ctx.moveTo(mx, my - 4.8); ctx.lineTo(mx + 4, my); ctx.lineTo(mx, my + 4.8); ctx.lineTo(mx - 4, my); ctx.closePath(); ctx.stroke();
      this._circ(ctx, mx, my, 1.2, '#fff3b0');
    } else if (br === 'heavy') {
      this._circ(ctx, mx, my, 3.4, null, '#fff3b0', 1.6);
      this._circ(ctx, mx - 1, my - 1, 1, '#fff3b0');
    } else if (br === 'oil') {
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath(); ctx.moveTo(mx, my - 4.6); ctx.quadraticCurveTo(mx + 4.4, my + 1, mx, my + 4.2); ctx.quadraticCurveTo(mx - 4.4, my + 1, mx, my - 4.6); ctx.fill();
    } else if (br === 'glacier') {
      ctx.beginPath(); ctx.moveTo(mx, my - 4.8); ctx.lineTo(mx + 3.6, my); ctx.lineTo(mx, my + 4.8); ctx.lineTo(mx - 3.6, my); ctx.closePath(); ctx.stroke();
      this._line(ctx, mx, my - 4.8, mx, my + 4.8);
    } else if (br === 'blizzard') {
      for (const dy of [-3.2, 0, 3.2]) {
        ctx.beginPath(); ctx.moveTo(mx - 5, my + dy); ctx.quadraticCurveTo(mx - 1.8, my + dy - 2.2, mx, my + dy); ctx.quadraticCurveTo(mx + 1.8, my + dy + 2.2, mx + 5, my + dy); ctx.stroke();
      }
    } else if (br === 'storm') {
      ctx.beginPath(); ctx.moveTo(mx + 1.6, my - 5); ctx.lineTo(mx - 2.6, my + 0.4); ctx.lineTo(mx + 0.2, my + 0.4); ctx.lineTo(mx - 1.6, my + 5); ctx.lineTo(mx + 3.2, my - 1); ctx.lineTo(mx + 0.4, my - 1); ctx.closePath(); ctx.stroke();
    } else if (br === 'overload') {
      this._circ(ctx, mx, my, 3.8, null, '#fff3b0', 1.6);
      this._line(ctx, mx, my - 2.4, mx, my + 2.4);
      this._line(ctx, mx - 2, my, mx + 2, my);
    } else if (br === 'drum') {
      this._circ(ctx, mx, my, 4.2, null, '#fff3b0', 1.6);
      this._line(ctx, mx - 4.4, my - 1.6, mx + 4.4, my - 1.6);
      this._line(ctx, mx - 4.4, my + 1.6, mx + 4.4, my + 1.6);
    } else if (br === 'radiance') {
      this._circ(ctx, mx, my, 2.2, '#fff3b0');
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4;
        this._line(ctx, mx + Math.cos(a) * 3.4, my + Math.sin(a) * 3.4, mx + Math.cos(a) * 5.4, my + Math.sin(a) * 5.4);
      }
    }
  }

  // ---- T23 箭塔 / 神射手塔 / 连弩塔（石木箭楼 + 木纹/铁件 + 守兵 + 弓） ----

  drawArrowTower(ctx, x, y, t, S) {
    const tier = S.branch ? 4 : S.level;
    const br = S.branch;
    const low = S.low, mo = S.motion, time = S.time, aim = S.aim;
    const K = 'ar' + S.id + ':';
    const pull = 4 * S.ant;
    const snap = (S.fire && S.s < 0.06) ? 2 * (1 - S.s / 0.06) : 0;
    const dA = Math.cos(aim) >= 0 ? 1 : -1;
    const deckY = y - 35;

    // —— 1. A 字木腿（锥形木板 + 木纹 + 铁箍 + 铆钉）——
    for (const sgn of [-1, 1]) {
      const topX = x + sgn * 9, topY = y - 25, botX = x + sgn * 15, botY = y + 6;
      ctx.beginPath();
      ctx.moveTo(topX - 2.6, topY); ctx.lineTo(topX + 2.6, topY);
      ctx.lineTo(botX + 3.2, botY); ctx.lineTo(botX - 3.2, botY); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'leg' + sgn, topX - 3, topY, botX + 4, botY, sgn < 0
        ? [0, '#e0ad70', 0.32, '#b57e44', 0.72, '#7c4e26', 1, '#3f2410']
        : [0, '#8a5c30', 0.4, '#6b4420', 1, '#2c180a'], sgn < 0 ? '#b57e44' : '#6b4420');
      ctx.fill();
      ink(ctx, '#241408', 1.8 * (2.1));
      if (!low) {
        ctx.save(); ctx.clip(); TEX(ctx, 'wood', 0.7, topX - 5, topY - 2, 26, 38);
        ctx.fillStyle = 'rgba(20,10,4,.28)';
        ctx.beginPath(); ctx.moveTo(topX + 0.6, topY); ctx.lineTo(topX + 3, topY); ctx.lineTo(botX + 3.6, botY); ctx.lineTo(botX + 1, botY); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      // 铁箍 3 道（冷钢高光 + 铆钉）
      for (const k of [0.2, 0.54, 0.86]) {
        const bx = topX + (botX - topX) * k, by = topY + (botY - topY) * k;
        const bw = 4.4 + k * 0.7;
        pRr(ctx, bx - bw, by - 1.6, bw * 2, 3.2, 1.2);
        ctx.fillStyle = F(ctx, low, K + 'band', -5, -2, 5, 2, [0, '#c2d0e4', 0.42, '#5d708c', 1, '#1c2536'], '#5d708c');
        ctx.fill(); ink(ctx, '#0f151e', 1.15);
        if (!low) { pCirc(ctx, bx - 1.8, by, 0.6); ctx.fillStyle = '#eef3fa'; ctx.fill(); pCirc(ctx, bx + 1.8, by, 0.6); ctx.fill(); }
      }
    }
    // 交叉撑（两道斜撑木 + 中心铁销）
    ctx.lineCap = 'round';
    for (const b of [[x - 11.5, y - 6.5, x + 12.5, y - 19.5], [x + 11.5, y - 6.5, x - 12.5, y - 19.5]]) {
      ctx.beginPath(); ctx.moveTo(b[0], b[1]); ctx.lineTo(b[2], b[3]);
      ctx.strokeStyle = '#241408'; ctx.lineWidth = 4.4; ctx.stroke();
      ctx.strokeStyle = '#a06e3a'; ctx.lineWidth = 2.5; ctx.stroke();
      if (!low) { ctx.strokeStyle = 'rgba(255,226,170,.55)'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(b[0], b[1] - 0.6); ctx.lineTo(b[2], b[3] - 0.6); ctx.stroke(); }
    }
    orb(ctx, low, K + 'pin', x, y - 13, 2.3, '#e6eefa', '#6d7f9c', '#222d40', '#0f151e', 1.1);
    if (!low) { ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(x - 1.2, y - 13.8); ctx.lineTo(x + 0.5, y - 14.2); ctx.stroke(); }

    // L3+ 石基脚（错缝石砌）
    if (tier >= 3) {
      for (const sgn of [-1, 1]) {
        const bx = x + sgn * 15;
        pRr(ctx, bx - 6.4, y + 1.2, 12.8, 8.8, 2.2);
        ctx.fillStyle = F(ctx, low, K + 'foot', bx - 6.4, y + 1, bx + 6.4, y + 10, [0, '#f0ead8', 0.4, '#b3ab96', 1, '#5a5446'], '#b3ab96');
        ctx.fill();
        if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.65, bx - 7, y, 14, 11); ctx.restore(); }
        ink(ctx, '#26221a', 1.7);
        if (!low) { ctx.strokeStyle = 'rgba(255,248,224,.55)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(bx - 5, y + 2.4); ctx.lineTo(bx + 4, y + 2.4); ctx.stroke(); }
      }
    }

    // —— 2. 平台（木梁台面 + 前立面竖板 + 铁钉 + 托架）——
    pRr(ctx, x - 17, deckY + 3.5, 34, 8.2, 1.8);
    ctx.fillStyle = F(ctx, low, K + 'deckF', x - 17, deckY + 3, x + 17, deckY + 12, [0, '#c99660', 0.4, '#96663a', 0.8, '#6b4422', 1, '#3c2210'], '#8a5c30');
    ctx.fill();
    ink(ctx, '#241408', 1.8 * (2.1));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'wood', 0.75, x - 18, deckY + 3, 36, 9);
      ctx.strokeStyle = 'rgba(34,18,8,.7)'; ctx.lineWidth = 1.2;
      for (const dx of [-9, -3, 3, 9]) { ctx.beginPath(); ctx.moveTo(x + dx, deckY + 3.5); ctx.lineTo(x + dx, deckY + 11.5); ctx.stroke(); }
      ctx.fillStyle = 'rgba(16,8,4,.35)'; ctx.fillRect(x - 17, deckY + 9.6, 34, 2.1);
      ctx.fillStyle = '#e8eef7';
      for (const dx of [-12, -6, 0, 6, 12]) { ctx.beginPath(); ctx.arc(x + dx, deckY + 5.4, 0.75, 0, TAU); ctx.fill(); ctx.beginPath(); ctx.arc(x + dx, deckY + 8.4, 0.75, 0, TAU); ctx.fill(); }
      ctx.restore();
    }
    // 台面（上表面亮透视）
    pRr(ctx, x - 18.2, deckY - 1.2, 36.4, 5.4, 1.8);
    ctx.fillStyle = F(ctx, low, K + 'deckT', x - 18, deckY - 1, x + 18, deckY + 4.4, [0, '#f6d29a', 0.5, '#d09c62', 1, '#8a5a30'], '#d09c62');
    ctx.fill();
    ink(ctx, '#241408', 1.8);
    // 托架（左右雀替）
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + sgn * 12.4, deckY + 11.4);
      ctx.quadraticCurveTo(x + sgn * 15.6, deckY + 10.4, x + sgn * 11.4, deckY + 3.2);
      ctx.lineTo(x + sgn * 7.6, deckY + 11.4); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'corb' + sgn, x + sgn * 15, deckY + 3, x + sgn * 8, deckY + 12, sgn < 0 ? [0, '#c08a52', 1, '#4c2c14'] : [0, '#7a4e26', 1, '#2a170a'], '#7a4e26');
      ctx.fill(); ink(ctx, '#241408', 1.5);
    }
    // 左右垛板（城垛形木挡板）
    for (const sgn of [-1, 1]) {
      const px = x + sgn * 14.2;
      ctx.beginPath();
      ctx.moveTo(px - 4.2, deckY - 1); ctx.lineTo(px - 4.2, deckY - 10.2); ctx.lineTo(px - 1.6, deckY - 10.2);
      ctx.lineTo(px - 1.6, deckY - 7.2); ctx.lineTo(px + 1.6, deckY - 7.2); ctx.lineTo(px + 1.6, deckY - 10.2);
      ctx.lineTo(px + 4.2, deckY - 10.2); ctx.lineTo(px + 4.2, deckY - 1); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'par' + sgn, px - 4, deckY - 10, px + 4, deckY, sgn < 0 ? [0, '#d8a468', 0.45, '#a8743e', 1, '#4c2c14'] : [0, '#96663a', 0.5, '#734a24', 1, '#331c0c'], '#96663a');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'wood', 0.65, px - 5, deckY - 11, 10, 12); ctx.restore(); }
      ink(ctx, '#241408', 1.7);
    }
    // 故事细节：靶牌（红白环）+ L2 金箍 + 左侧挂盾徽
    pCirc(ctx, x - 10.2, deckY + 7.8, 2.7); ctx.fillStyle = '#f2e8ce'; ctx.fill();
    pCirc(ctx, x - 10.2, deckY + 7.8, 1.85); ctx.fillStyle = '#c0392b'; ctx.fill();
    pCirc(ctx, x - 10.2, deckY + 7.8, 0.9); ctx.fillStyle = '#f7efe0'; ctx.fill();
    ink(ctx, '#3a2410', 0.9);
    if (tier >= 2) {
      ctx.beginPath(); ctx.moveTo(x - 16, deckY + 4.4); ctx.lineTo(x + 16, deckY + 4.4);
      ctx.strokeStyle = '#4a2c0a'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.7; ctx.stroke();
      if (!low) { ctx.strokeStyle = 'rgba(255,252,220,.9)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(x - 8, deckY + 4.0); ctx.lineTo(x + 2, deckY + 4.0); ctx.stroke(); }
    }
    // 左腿侧挂小盾徽（木盾 + 金十字）
    ctx.beginPath();
    ctx.moveTo(x - 20.2, y - 8.5); ctx.lineTo(x - 12.6, y - 8.5);
    ctx.quadraticCurveTo(x - 12.8, y - 2.4, x - 16.4, y - 0.4);
    ctx.quadraticCurveTo(x - 20, y - 2.4, x - 20.2, y - 8.5);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'tsh', x - 20, y - 9, x - 12.5, y - 0.5, [0, '#e6c078', 0.45, '#b08040', 1, '#5a3818'], '#b08040');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'wood', 0.6, x - 21, y - 9, 10, 10); ctx.restore(); }
    ink(ctx, '#331c0a', 1.5);
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(x - 16.4, y - 7.2); ctx.lineTo(x - 16.4, y - 2.4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 18.2, y - 5.2); ctx.lineTo(x - 14.6, y - 5.2); ctx.stroke();

    // —— 3. 守兵（短褐 + 皮护腕 + 红帽 + 羽饰）——
    const bob = Math.sin(time * Math.PI + S.id) * 0.6 * mo;
    const gfx = x + dA * (1.2 + snap - S.ant * 0.8);
    const gfy = y - 34.2 + bob * 0.5;
    // 双腿 + 靴
    for (const s2 of [-1, 1]) {
      pRr(ctx, gfx + s2 * 2.8 - 1.7, gfy - 6.6, 3.4, 7, 1.4);
      ctx.fillStyle = F(ctx, low, K + 'gleg' + s2, gfx - 5, gfy - 7, gfx + 5, gfy + 1, s2 < 0 ? [0, '#8a6a44', 0.5, '#5e4426', 1, '#2e1e10'] : [0, '#6e5232', 0.5, '#4a341c', 1, '#24160a'], '#5e4426');
      ctx.fill(); ink(ctx, '#1c1008', 1.4);
      pEll(ctx, gfx + s2 * 2.8 - 0.4 * s2, gfy + 0.2, 2.4, 1.4, 0, 0);
      ctx.fillStyle = '#2c1c10'; ctx.fill(); ink(ctx, '#140c06', 1.2);
    }
    // 短褐躯干（弧面 + 布纹 + 腰带 + 斜挎箭带）
    ctx.beginPath();
    ctx.moveTo(gfx - 6.2, gfy - 5.4);
    ctx.quadraticCurveTo(gfx - 7.0, gfy - 12, gfx - 5.0, gfy - 17.6);
    ctx.quadraticCurveTo(gfx, gfy - 19.2, gfx + 5.0, gfy - 17.6);
    ctx.quadraticCurveTo(gfx + 7.0, gfy - 12, gfx + 6.2, gfy - 5.4);
    ctx.quadraticCurveTo(gfx, gfy - 4.0, gfx - 6.2, gfy - 5.4);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'tunic', gfx - 7, gfy - 19, gfx + 7, gfy - 4, [0, '#b7cf8e', 0.3, '#7fa35e', 0.62, '#4f7a3a', 0.88, '#2f5226', 1, '#1c3318'], '#5e8a44');
    ctx.fill();
    ink(ctx, '#15260f', 1.8 * (1.9));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'cloth', 0.7, gfx - 8, gfy - 20, 16, 17);
      ctx.fillStyle = 'rgba(20,36,14,.3)';
      ctx.beginPath(); ctx.moveTo(gfx + 2, gfy - 20); ctx.lineTo(gfx + 8, gfy - 18); ctx.lineTo(gfx + 7, gfy - 3); ctx.lineTo(gfx + 1, gfy - 3); ctx.closePath(); ctx.fill();
      // 衣褶
      ctx.strokeStyle = 'rgba(20,40,16,.6)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(gfx - 3.4, gfy - 15); ctx.quadraticCurveTo(gfx - 4.4, gfy - 10, gfx - 3.2, gfy - 6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(gfx + 0.6, gfy - 14); ctx.quadraticCurveTo(gfx + 0.2, gfy - 9, gfx + 0.8, gfy - 5.6); ctx.stroke();
      ctx.restore();
    }
    // 腰带 + 金扣
    pRr(ctx, gfx - 6.4, gfy - 8.2, 12.8, 2.5, 1.1);
    ctx.fillStyle = F(ctx, low, K + 'gbelt', gfx - 6, gfy - 8, gfx + 6, gfy - 5.6, [0, '#a87340', 0.5, '#70481f', 1, '#341c0c'], '#70481f');
    ctx.fill(); ink(ctx, '#1e120a', 1.2);
    pCirc(ctx, gfx + dA * 1.6, gfy - 6.9, 1.25); ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#5a3a10', 0.8);
    if (!low) spec(ctx, gfx + dA * 1.3, gfy - 7.3, 0.45, 0.35, 0, 0.9);
    // 斜挎箭带 + 背后箭囊羽
    ctx.beginPath(); ctx.moveTo(gfx - dA * 4.6, gfy - 17.4); ctx.lineTo(gfx + dA * 4.2, gfy - 7.6);
    ctx.strokeStyle = '#2e1c0c'; ctx.lineWidth = 2.4; ctx.stroke();
    ctx.strokeStyle = '#9a6a36'; ctx.lineWidth = 1.2; ctx.stroke();
    // 头 + 红帽 + 羽
    const hx = gfx + dA * 1.4, hy = gfy - 21.4;
    orb(ctx, low, K + 'ghead', hx, hy, 4.6, '#ffebc6', '#f2c896', '#ae744a', '#1c1008', 1.8, 1.02);
    if (!low) {
      // 眉、眼、鼻、嘴（简洁但成表情：专注眯眼）
      ctx.strokeStyle = 'rgba(40,24,12,.9)'; ctx.lineWidth = 1.1; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hx - 0.4, hy - 1.3); ctx.lineTo(hx + 2.8, hy - 0.9); ctx.stroke();
      pCirc(ctx, hx + 2.2, hy + 0.4, 0.62); ctx.fillStyle = '#241408'; ctx.fill();
      pCirc(ctx, hx + 0.1, hy + 0.5, 0.55); ctx.fill();
      ctx.beginPath(); ctx.moveTo(hx + 3.2, hy + 1.2); ctx.lineTo(hx + 4.2, hy + 1.9); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(hx + 0.6, hy + 2.9); ctx.quadraticCurveTo(hx + 2, hy + 3.3, hx + 3.1, hy + 2.7); ctx.stroke();
    }
    // 红色尖帽（帽檐 + 帽尖后垂 + 羽）
    ctx.beginPath();
    ctx.moveTo(hx - 5.2, hy - 1.8);
    ctx.quadraticCurveTo(hx - 1.0, hy - 5.4, hx + 4.6, hy - 2.6);
    ctx.quadraticCurveTo(hx + 1.0, hy - 3.0, hx - 5.2, hy - 1.8);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'capbrim', hx - 5, hy - 5, hx + 5, hy - 1.6, [0, '#e8654e', 0.5, '#b0463a', 1, '#6e241e'], '#b0463a');
    ctx.fill(); ink(ctx, '#3a1210', 1.5);
    ctx.beginPath();
    ctx.moveTo(hx - 4.4, hy - 2.2);
    ctx.quadraticCurveTo(hx - 2.8, hy - 9.4, hx + 1.2, hy - 10.4);
    ctx.quadraticCurveTo(hx + 3.6, hy - 9.0, hx + 4.4, hy - 3.0);
    ctx.quadraticCurveTo(hx, hy - 4.6, hx - 4.4, hy - 2.2);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'cap', hx - 5, hy - 11, hx + 5, hy - 2, [0, '#f07a5c', 0.35, '#c24a3c', 0.75, '#7e2a24', 1, '#4a1614'], '#b0463a');
    ctx.fill();
    ink(ctx, '#3a1210', 1.8 * (1.6));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.7, hx - 6, hy - 11, 12, 10); ctx.restore();
      ctx.strokeStyle = 'rgba(255,190,160,.5)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(hx - 3.0, hy - 3.4); ctx.quadraticCurveTo(hx - 1.6, hy - 7.6, hx + 0.8, hy - 9.2); ctx.stroke();
    }
    // 帽羽（黄色鹰羽）
    ctx.beginPath();
    ctx.moveTo(hx + 1.2, hy - 9.6);
    ctx.quadraticCurveTo(hx + 6.8, hy - 13.6, hx + 9.4 + Math.sin(time * 3 + S.id) * 0.7 * mo, hy - 9.4);
    ctx.quadraticCurveTo(hx + 5.2, hy - 9.6, hx + 2.4, hy - 8.0);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'feather', hx + 1, hy - 14, hx + 9, hy - 8, [0, '#fff3c0', 0.5, '#f2c14e', 1, '#a8781c'], '#f2c14e');
    ctx.fill(); ink(ctx, '#5a3c10', 1.2);

    // —— 4. 弓与箭（随瞄准角旋转；蓄势后拉 → 开火回弹；满弦白点）——
    ctx.save();
    ctx.translate(gfx, gfy - 12.2);
    ctx.rotate(aim);
    ctx.lineCap = 'round';
    // 弓臂三层描法：墨线 → 木芯 → 金饰/高光
    for (const l of [[6.4, '#20120a'], [4.4, '#8a5c30'], [1.7, '#e2b552']]) {
      ctx.beginPath(); ctx.moveTo(2.2, -12); ctx.quadraticCurveTo(11.4, -8, 8.4, 0); ctx.quadraticCurveTo(11.4, 8, 2.2, 12);
      ctx.strokeStyle = l[1]; ctx.lineWidth = l[0]; ctx.stroke();
    }
    if (!low) {
      ctx.beginPath(); ctx.moveTo(1.2, -10.6); ctx.quadraticCurveTo(9.4, -7.4, 7.0, 0);
      ctx.strokeStyle = 'rgba(255,236,190,.7)'; ctx.lineWidth = 1; ctx.stroke();
    }
    // 弦（离弦振动）
    const svib = (S.fire && S.s >= 0 && S.s < 0.07) ? Math.sin(S.s * 150) * 2.2 * (1 - S.s / 0.07) : 0;
    const nockX = 1.2 - pull + svib;
    ctx.strokeStyle = '#efe2c2'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(2.4, -12); ctx.lineTo(nockX, 0); ctx.lineTo(2.4, 12); ctx.stroke();
    // 搭箭（拉弦时箭尾随后拉，箭杆 + 铁镞 + 羽）
    if (S.ant > 0.08 || (S.fire && S.s < 0.05)) {
      ctx.strokeStyle = '#d9b77a'; ctx.lineWidth = 1.7;
      ctx.beginPath(); ctx.moveTo(nockX, 0); ctx.lineTo(nockX + 17, 0); ctx.stroke();
      ctx.fillStyle = '#dfe8f5';
      pPoly(ctx, [nockX + 17, -2, nockX + 21.5, 0, nockX + 17, 2]); ctx.fill();
      ctx.strokeStyle = '#1a2740'; ctx.lineWidth = 0.8; ctx.stroke();
      ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(nockX + 1.6, 0); ctx.lineTo(nockX + 4.4, -2.2); ctx.moveTo(nockX + 1.6, 0); ctx.lineTo(nockX + 4.4, 2.2); ctx.stroke();
    }
    if (S.ant > 0.85 && !low) {
      ctx.fillStyle = 'rgba(255,255,255,.95)';
      pCirc(ctx, nockX, 0, 1.7); ctx.fill();
    }
    ctx.restore();

    // —— 5. 塔顶造型（等级 / 分支）——
    // 尖顶（L1-L3 与神射手共用瓦面尖顶：红 / 绿）
    const spireCol = br === 'marksman' ? ['#9ad882', '#3f8f4a', '#1c4a24', '#102a12'] : ['#f08468', '#c0392b', '#7a1f18', '#3a0e0a'];
    const drawSpire = (eaveY, apexY, hw, cols, key) => {
      ctx.beginPath();
      ctx.moveTo(x - hw, eaveY); ctx.quadraticCurveTo(x - hw * 0.36, eaveY - (eaveY - apexY) * 0.52, x, apexY);
      ctx.quadraticCurveTo(x + hw * 0.36, eaveY - (eaveY - apexY) * 0.52, x + hw, eaveY);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + key, x - hw, apexY, x + hw, eaveY, [0, cols[0], 0.36, cols[1], 0.74, cols[2], 1, cols[3]], cols[1]);
      ctx.fill();
      ink(ctx, cols[3], 1.8 * (2.3));
      if (!low) {
        ctx.save(); ctx.clip();
        TEX(ctx, 'roof', 0.85, x - hw, apexY - 2, hw * 2, eaveY - apexY + 3);
        // 左坡受光 / 右坡背光
        ctx.fillStyle = 'rgba(255,246,214,.22)';
        ctx.beginPath(); ctx.moveTo(x - hw, eaveY); ctx.lineTo(x, apexY); ctx.lineTo(x, eaveY); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(20,8,6,.3)';
        ctx.beginPath(); ctx.moveTo(x + hw, eaveY); ctx.lineTo(x, apexY); ctx.lineTo(x, eaveY); ctx.closePath(); ctx.fill();
        // 顶层瓦缘阴影
        ctx.fillStyle = 'rgba(20,10,6,.35)'; ctx.fillRect(x - hw, eaveY - 2.4, hw * 2, 2.4);
        ctx.restore();
      }
      // 檐口金饰 + 受光亮边
      ctx.beginPath(); ctx.moveTo(x - hw, eaveY); ctx.lineTo(x + hw, eaveY);
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 2.2; ctx.stroke();
      if (!low) {
        ctx.strokeStyle = 'rgba(255,246,214,.7)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x - hw + 1.2, eaveY - 2.4); ctx.lineTo(x - hw * 0.3, apexY + 6); ctx.stroke();
      }
    };

    if (br === 'marksman') {
      // 神射手：高绿瓦尖顶 + 金顶球 + 月牙长弓 + 三箭束 + 绿长旗
      drawSpire(y - 44, y - 72, 19.5, spireCol, 'spM');
      orb(ctx, low, K + 'finM', x, y - 73.4, 3.4, '#fffbe0', '#ffd54f', '#a06a1c', '#3a2608', 1.2, 0.95);
      if (!low) { spec(ctx, x - 1.1, y - 74.4, 1.3, 0.7, -0.5, 0.9); ctx.fillStyle = 'rgba(255,255,255,.5)'; pPoly(ctx, [x - 2, y - 73, x, y - 86, x + 2, y - 73]); ctx.fill(); }
      // 月牙长弓（金）
      ctx.lineCap = 'round';
      for (const l of [[7, '#3a2408'], [4.8, '#ffd54f'], [1.6, '#fff3b0']]) {
        ctx.beginPath(); ctx.arc(x, y - 95, 13, 0.2 * Math.PI, 0.8 * Math.PI);
        ctx.strokeStyle = l[1]; ctx.lineWidth = l[0]; ctx.stroke();
      }
      const ax = Math.cos(0.2 * Math.PI) * 13, ay = Math.sin(0.2 * Math.PI) * 13;
      ctx.strokeStyle = '#efe2c2'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(x - ax, y - 95 + ay); ctx.lineTo(x, y - 95 + 11 - pull * 0.8); ctx.lineTo(x + ax, y - 95 + ay); ctx.stroke();
      // 三箭（金镞白羽）
      for (let k = -1; k <= 1; k++) {
        const ax2 = x + k * 4.4, ay2 = y - 87 + Math.abs(k) * 1.6;
        ctx.strokeStyle = '#5a3c10'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(ax2, ay2); ctx.lineTo(ax2 + k * 2.4, ay2 - 11); ctx.stroke();
        ctx.strokeStyle = '#e2b552'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = '#fff3c0';
        pPoly(ctx, [ax2 + k * 2.4, ay2 - 14.4, ax2 + k * 2.4 - 2.2, ay2 - 10, ax2 + k * 2.4 + 2.2, ay2 - 10]); ctx.fill();
        ink(ctx, '#3a2408', 0.8);
        ctx.strokeStyle = '#f5efdc'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(ax2, ay2 - 2); ctx.lineTo(ax2 - 2.2, ay2 - 4.4); ctx.moveTo(ax2, ay2 - 2); ctx.lineTo(ax2 + 2.2, ay2 - 4.4); ctx.stroke();
      }
      // 绿长旗
      this._pennant(ctx, x, y - 71, 20, 8.5, '#2f7d3a', time, S.id, false, 1);
      this._pennant(ctx, x - 13, y - 53, 11, 5.5, '#ffd54f', time, S.id + 1.4, false, 1);
      this._pennant(ctx, x + 13, y - 53, 11, 5.5, '#ffd54f', time, S.id + 2.6, false, 1);
    } else if (br === 'repeater') {
      // 连弩：红瓦歇山顶 + 三排铁臂弩机（随瞄准角旋转，错峰 0/25/50ms 后坐）
      ctx.beginPath();
      ctx.moveTo(x - 18.5, y - 44); ctx.lineTo(x - 10.5, y - 53); ctx.lineTo(x + 10.5, y - 53); ctx.lineTo(x + 18.5, y - 44); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'spR', x - 18, y - 53, x + 18, y - 44, [0, '#f08c70', 0.4, '#c0392b', 0.8, '#7a1f18', 1, '#3a0e0a'], '#c0392b');
      ctx.fill();
      ink(ctx, '#3a0e0a', 1.8 * (2.2));
      if (!low) {
        ctx.save(); ctx.clip();
        TEX(ctx, 'roof', 0.85, x - 19, y - 54, 38, 11);
        ctx.fillStyle = 'rgba(20,8,6,.3)'; ctx.fillRect(x - 19, y - 46, 38, 2.4);
        ctx.restore();
      }
      ctx.beginPath(); ctx.moveTo(x - 18.5, y - 44); ctx.lineTo(x + 18.5, y - 44);
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 2; ctx.stroke();
      orb(ctx, low, K + 'finR', x, y - 55, 3, '#fffbe0', '#ffd54f', '#a06a1c', '#3a2608', 1.1, 0.95);
      this._pennant(ctx, x - 8, y - 53, 12, 6, '#c0392b', time, S.id + 1, false, 1);
      this._pennant(ctx, x + 8, y - 53, 12, 6, '#c0392b', time, S.id + 3, false, 1);
      ctx.save();
      ctx.translate(x, y - 38);
      ctx.rotate(aim);
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const si = S.s - i * 0.027;
        let rec = 0;
        if (S.fire && si >= 0 && si < 0.5) rec = 3 * Math.exp(-si / 0.07);
        const antP = 2.2 * S.ant;
        ctx.save();
        ctx.translate(-rec - antP, -i * 8.4);
        // 弩臂（铁臂 + 铜饰）
        for (const l of [[4.8, '#1a1410'], [2.8, '#a45a3c'], [1.1, '#f0c27a']]) {
          ctx.beginPath(); ctx.moveTo(8, -10); ctx.quadraticCurveTo(15, -2, 13.4, 0); ctx.quadraticCurveTo(15, 2, 8, 10);
          ctx.strokeStyle = l[1]; ctx.lineWidth = l[0]; ctx.stroke();
        }
        ctx.strokeStyle = '#efe2c2'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(8, -10); ctx.lineTo(3 + antP + rec, 0); ctx.lineTo(8, 10); ctx.stroke();
        // 弩身（木托 + 铁机括 + 高光）
        pRr(ctx, -12, -3.6, 23, 7.2, 2.2);
        ctx.fillStyle = F(ctx, low, K + 'stock', -12, -3.6, 11, 3.6, [0, '#d9a468', 0.35, '#9a6636', 0.75, '#5e3a1c', 1, '#2c180a'], '#8a5c30');
        ctx.fill(); ink(ctx, '#1e120a', 1.8);
        if (!low) { ctx.strokeStyle = 'rgba(255,232,186,.55)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(-10, -2.2); ctx.lineTo(8, -2.2); ctx.stroke(); }
        pRr(ctx, 1.4, -4.2, 4.2, 8.4, 1.2);
        ctx.fillStyle = F(ctx, low, K + 'lock', 1, -4, 6, 4, [0, '#c9d6e8', 0.45, '#687c98', 1, '#1c2536'], '#687c98');
        ctx.fill(); ink(ctx, '#0f151e', 1.1);
        if (!low) { pCirc(ctx, 3.5, 0, 0.9); ctx.fillStyle = '#e8eef7'; ctx.fill(); ink(ctx, '#0f151e', 0.7); }
        // 弩箭（开火瞬间前射残影）
        if (S.fire && si >= 0 && si < 0.14) {
          const fx0 = 4 + si * 170;
          ctx.strokeStyle = 'rgba(255,236,180,' + (1 - si / 0.14).toFixed(2) + ')'; ctx.lineWidth = 2.4;
          ctx.beginPath(); ctx.moveTo(fx0, 0); ctx.lineTo(fx0 + 12, 0); ctx.stroke();
        } else {
          ctx.strokeStyle = '#c9a06a'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(-10 + antP + rec, 0); ctx.lineTo(12, 0); ctx.stroke();
          ctx.fillStyle = '#e2e9f4';
          pPoly(ctx, [12, -2.1, 16, 0, 12, 2.1]); ctx.fill(); ink(ctx, '#1a2740', 0.8);
        }
        ctx.restore();
      }
      ctx.restore();
      // 石基
      for (const sgn of [-1, 1]) {
        const bx = x + sgn * 16;
        pRr(ctx, bx - 6, y + 1.2, 12, 8.8, 2.2);
        ctx.fillStyle = F(ctx, low, K + 'footR', bx - 6, y + 1, bx + 6, y + 10, [0, '#f0ead8', 0.4, '#b3ab96', 1, '#5a5446'], '#b3ab96');
        ctx.fill();
        if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.65, bx - 7, y, 14, 11); ctx.restore(); }
        ink(ctx, '#26221a', 1.7);
      }
    } else {
      // L1-L3 红瓦尖顶
      const apex = tier >= 3 ? y - 64 : y - 61;
      drawSpire(y - 44, apex, 19.5, spireCol, 'spD');
      if (tier >= 2) orb(ctx, low, K + 'finD', x, apex - 2.2, 3.2, '#fffbe0', '#ffd54f', '#a06a1c', '#3a2608', 1.2, 0.95);
      if (tier >= 3) {
        // L3：金脊 + 双侧小旗 + 金属脊饰
        ctx.beginPath(); ctx.moveTo(x, apex); ctx.lineTo(x, apex - 12);
        ctx.strokeStyle = '#3a2408'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke();
        ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.7; ctx.stroke();
        orb(ctx, low, K + 'finD2', x, apex - 13, 2.6, '#fffbe0', '#ffd54f', '#a06a1c', '#3a2608', 1.1, 0.95);
        this._pennant(ctx, x - 12, y - 52, 11, 5.5, '#ffd54f', time, S.id + 2, false, 1);
        this._pennant(ctx, x + 12, y - 52, 11, 5.5, '#ffd54f', time, S.id + 4, false, 1);
        // 脊线金边
        ctx.beginPath(); ctx.moveTo(x - 19, y - 44.6); ctx.quadraticCurveTo(x - 7, y - 52, x, apex + 1.5); ctx.quadraticCurveTo(x + 7, y - 52, x + 19, y - 44.6);
        ctx.strokeStyle = 'rgba(255,244,190,.75)'; ctx.lineWidth = 1.4; ctx.stroke();
      }
      // 旗杆 + 旗（旗波：sin(time*5+id) ±2px）
      ctx.beginPath(); ctx.moveTo(x, apex - 2); ctx.lineTo(x, apex - 13);
      ctx.strokeStyle = '#2e1c0a'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#8a5c30'; ctx.lineWidth = 1.6; ctx.stroke();
      this._pennant(ctx, x, apex - 13, 14, 7.5, '#ffd54f', time, S.id, false, 1);
      if (tier >= 2) this._pennant(ctx, x - 12, y - 51, 10, 5, '#ffd54f', time, S.id + 2, false, 1);
    }

    // L2+ 侧挂箭囊（3 箭，羽毛白/金镞）
    if (tier >= 2 && !br) {
      // 挂绳
      ctx.beginPath(); ctx.moveTo(x - 15.4, deckY + 1); ctx.lineTo(x - 14.4, deckY - 6.4);
      ctx.strokeStyle = '#2e1c0a'; ctx.lineWidth = 1.4; ctx.stroke();
      // 皮囊
      pRr(ctx, x - 18.4, deckY - 15.6, 8.4, 10, 2.4);
      ctx.fillStyle = F(ctx, low, K + 'quiv', x - 18.4, deckY - 16, x - 10, deckY - 5.6, [0, '#b98552', 0.4, '#845527', 1, '#3a2210'], '#845527');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'leather', 0.65, x - 19, deckY - 16, 10, 11); ctx.restore(); }
      ink(ctx, '#241408', 1.7);
      ctx.beginPath(); ctx.moveTo(x - 18, deckY - 12.4); ctx.lineTo(x - 10.4, deckY - 12.4);
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.4; ctx.stroke();
      // 三支箭杆 + 金镞 + 白羽
      for (let k = -1; k <= 1; k++) {
        const ax = x - 14.4 + k * 2.5;
        ctx.beginPath(); ctx.moveTo(ax, deckY - 15.6); ctx.lineTo(ax + k * 0.9, deckY - 23);
        ctx.strokeStyle = '#3a2410'; ctx.lineWidth = 2.4; ctx.stroke();
        ctx.strokeStyle = '#d9b77a'; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.fillStyle = '#f5efdc';
        pPoly(ctx, [ax + k * 0.9 - 1.8, deckY - 22.4, ax + k * 0.9, deckY - 26, ax + k * 0.9 + 1.8, deckY - 22.4]); ctx.fill();
        ink(ctx, '#3a2408', 0.8);
      }
    }
  }

  // ---- T23 兵营 / 圣骑士团 / 狂战士营（石基木骨泥墙 + 瓦顶 + 拱门 + 武器架） ----

  drawBarracks(ctx, x, y, t, S) {
    const tier = S.branch ? 4 : S.level;
    const br = S.branch;
    const low = S.low, mo = S.motion, time = S.time;
    const K = 'ba' + S.id + ':';
    let fighting = false;
    if (t.soldiers) {
      for (const sd of t.soldiers) if (sd.alive && sd.engagedEnemy) { fighting = true; break; }
    }
    // 色调：泥墙 / 木构 / 屋顶（按分支）
    const roofCol = br === 'paladin' ? '#3f78c4' : br === 'berserker' ? '#a8281e' : '#c24a38';
    const roofLight = br === 'paladin' ? '#7fb0f0' : br === 'berserker' ? '#e05a44' : '#f08468';
    const roofDark = br === 'paladin' ? '#1c3f74' : br === 'berserker' ? '#5a1410' : '#6e1f18';
    const roofInk = br === 'paladin' ? '#0e1e3a' : br === 'berserker' ? '#2a0806' : '#3a0e0a';
    const KX = x - 21, KY = y - 19, KW = 42, KH = 30;

    // —— 1. 石砌墙基（错缝砖 + 受光顶沿）——
    pRr(ctx, KX, y + 4, KW, 9.4, 2.2);
    ctx.fillStyle = F(ctx, low, K + 'plinth', KX, y + 4, KX + KW, y + 13.4, [0, '#efe9d6', 0.34, '#c2baa4', 0.72, '#8a8270', 1, '#4c4638'], '#b3ab96');
    ctx.fill();
    ink(ctx, '#26221a', 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'brick', 0.8, KX, y + 4, KW, 10);
      ctx.fillStyle = 'rgba(18,16,10,.3)'; ctx.fillRect(KX, y + 11.4, KW, 2.2);
      ctx.restore();
    }
    if (!low) { ctx.strokeStyle = 'rgba(255,248,224,.6)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(KX + 2, y + 5.4); ctx.lineTo(KX + KW - 4, y + 5.4); ctx.stroke(); }

    // —— 2. 墙体（泥墙灰泥 + 木骨架半木构）——
    pRr(ctx, x - 20, KY, 40, KH, 2.6);
    ctx.fillStyle = F(ctx, low, K + 'wall', x - 20, KY, x + 20, KY + KH, [0, '#fff8e6', 0.3, '#f2e4c4', 0.66, '#d2bc92', 0.88, '#a08862', 1, '#7a6646'], '#ead9b6');
    ctx.fill();
    ink(ctx, '#3a2410', 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'cloth', 0.3, x - 21, KY - 1, 42, KH + 2);
      // 灰泥斑驳与裂纹
      ctx.fillStyle = 'rgba(150,124,84,.25)';
      ctx.beginPath(); ctx.ellipse(x + 13, y - 3, 7, 4, 0.3, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(x - 14, y - 14, 5, 3.2, -0.2, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(110,88,56,.55)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(x + 14.6, y - 15); ctx.lineTo(x + 12.6, y - 11.4); ctx.lineTo(x + 13.8, y - 8); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 17.6, y + 0.4); ctx.lineTo(x - 15.4, y - 2.6); ctx.lineTo(x - 16.4, y - 5.4); ctx.stroke();
      // 屋檐投影（上部压暗）
      ctx.fillStyle = 'rgba(40,24,10,.42)';
      ctx.fillRect(x - 21, KY, 42, 3.6);
      ctx.restore();
    }
    // 木骨架：竖柱 3 + 横梁 + 斜撑（双描：深墨 + 木色 + 亮边）
    const beam = (x0, y0, x1, y1, w) => {
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineCap = 'round';
      ctx.strokeStyle = '#241408'; ctx.lineWidth = w + 1.8; ctx.stroke();
      ctx.strokeStyle = '#8a5c30'; ctx.lineWidth = w; ctx.stroke();
      if (!low) { ctx.strokeStyle = 'rgba(255,224,168,.5)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(x0 - 0.5, y0 - 0.8); ctx.lineTo(x1 - 0.5, y1 - 0.8); ctx.stroke(); }
    };
    beam(x - 20, KY + 4.2, x + 20, KY + 4.2, 2.6);
    beam(x - 20, y - 4.4, x - 9.4, y - 4.4, 2.4);
    beam(x + 9.4, y - 4.4, x + 20, y - 4.4, 2.4);
    beam(x - 20, KY + 0.6, x - 20, y + 4.6, 2.8);
    beam(x + 20, KY + 0.6, x + 20, y + 4.6, 2.8);
    beam(x - 10.4, KY + 4.2, x - 10.4, y - 4.4, 2.2);
    beam(x + 10.4, KY + 4.2, x + 10.4, y - 4.4, 2.2);
    beam(x - 19.4, y - 4.4, x - 10.8, KY + 5, 2);
    beam(x + 19.4, y - 4.4, x + 10.8, KY + 5, 2);
    // 木节钉（梁柱节点金钉）
    for (const p of [[-20, KY + 4.2], [20, KY + 4.2], [-10.4, KY + 4.4], [10.4, KY + 4.4], [-10.4, y - 4.6], [10.4, y - 4.6]]) {
      pCirc(ctx, x + p[0], p[1], 1.05); ctx.fillStyle = '#f0c25c'; ctx.fill(); ink(ctx, '#3a2408', 0.7);
    }

    // —— 3. 拱门（石券 + 木门板 + 铁铰链 + 门钉 + 门内暗影）——
    // 石质门券（外圈石拱）
    ctx.beginPath();
    ctx.moveTo(x - 8.4, y + 10.4); ctx.lineTo(x - 8.4, y - 1.6);
    ctx.quadraticCurveTo(x - 8.4, y - 9.6, x, y - 9.6);
    ctx.quadraticCurveTo(x + 8.4, y - 9.6, x + 8.4, y - 1.6);
    ctx.lineTo(x + 8.4, y + 10.4); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'archS', x - 8.4, y - 9.6, x + 8.4, y + 10.4, [0, '#ded7c4', 0.45, '#aaa28c', 1, '#5c5646'], '#aaa28c');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.7, x - 9, y - 10, 18, 21); ctx.restore(); }
    ink(ctx, '#26221a', 1.9);
    // 门洞（内暗影 + 门板）
    ctx.beginPath();
    ctx.moveTo(x - 6, y + 10); ctx.lineTo(x - 6, y - 1.2);
    ctx.quadraticCurveTo(x - 6, y - 7.2, x, y - 7.2);
    ctx.quadraticCurveTo(x + 6, y - 7.2, x + 6, y - 1.2);
    ctx.lineTo(x + 6, y + 10); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'door', x - 6, y - 7.2, x + 6, y + 10, [0, '#5a3c22', 0.4, '#6e4a28', 0.8, '#4a3018', 1, '#241408'], '#5a3c22');
    ctx.fill();
    ink(ctx, '#1c1008', 1.8 * (1.7));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'wood', 0.85, x - 7, y - 8, 14, 18);
      // 门板竖缝 + 中缝暗影
      ctx.strokeStyle = 'rgba(16,8,4,.75)'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(x, y - 7); ctx.lineTo(x, y + 10); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 3, y - 6.4); ctx.lineTo(x - 3, y + 10); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + 3, y - 6.4); ctx.lineTo(x + 3, y + 10); ctx.stroke();
      // 门洞顶部投影
      ctx.fillStyle = 'rgba(10,6,4,.45)';
      ctx.beginPath(); ctx.ellipse(x, y - 4.6, 6, 3, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 铁铰链（两条）+ 门钉 + 金门环
    for (const hy of [y - 2.6, y + 4.6]) {
      pRr(ctx, x - 6, hy, 12, 2.1, 0.8);
      ctx.fillStyle = F(ctx, low, K + 'hinge', -6, -1, 6, 1.4, [0, '#c9d6e8', 0.45, '#66798f', 1, '#1c2536'], '#66798f');
      ctx.fill(); ink(ctx, '#0f151e', 0.9);
      if (!low) { ctx.fillStyle = '#e8eef7'; for (const dx of [-4.6, -1.6, 1.6, 4.6]) { pCirc(ctx, x + dx, hy + 1.05, 0.55); ctx.fill(); } }
    }
    pCirc(ctx, x + 1.6, y + 1.4, 1.5); ctx.fillStyle = '#3a2408'; ctx.fill();
    pCirc(ctx, x + 1.6, y + 1.4, 1.1); ctx.fillStyle = '#ffd54f'; ctx.fill();
    if (!low) { pCirc(ctx, x + 1.2, y + 1.0, 0.4); ctx.fillStyle = '#fff8d4'; ctx.fill(); }

    // —— 4. 暖光小窗 × 2（石框 + 暖光径向渐变 + 十字窗棂）——
    for (const sgn of [-1, 1]) {
      const wx = x + sgn * 14.6, wy = y - 11.4;
      pRr(ctx, wx - 3.6, wy - 4.2, 7.2, 8.8, 2.4);
      ctx.fillStyle = '#5c4a30'; ctx.fill(); ink(ctx, '#2a1c0e', 1.5);
      pRr(ctx, wx - 2.5, wy - 3.1, 5, 6.6, 1.7);
      ctx.fillStyle = low ? '#ffd98a' : RG(ctx, K + 'win' + sgn, wx - 0.8, wy - 1, 0.3, 4.6, [0, '#fffbe0', 0.45, '#ffd98a', 0.85, '#e08a30', 1, '#8a4a16']);
      ctx.fill();
      ink(ctx, '#3a2408', 1.3);
      ctx.strokeStyle = 'rgba(70,42,16,.85)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(wx, wy - 3.1); ctx.lineTo(wx, wy + 3.5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(wx - 2.5, wy - 0.2); ctx.lineTo(wx + 2.5, wy - 0.2); ctx.stroke();
      if (!low) { pEll(ctx, wx - 1, wy - 1.6, 1.1, 1.6, 0.4, 0, 0); ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fill(); }
    }

    // —— 5. 瓦顶（歇山：渐变 + 鱼鳞瓦 + 受光坡/背光坡 + 椽口）——
    const ridgeY = y - (tier >= 4 ? 48 : 44);
    const eaveY = y - 18;
    ctx.beginPath();
    ctx.moveTo(x - 26.5, eaveY + 1.5); ctx.quadraticCurveTo(x - 22, eaveY - 3.6, x - 16.6, ridgeY + 1);
    ctx.lineTo(x + 16.6, ridgeY + 1); ctx.quadraticCurveTo(x + 22, eaveY - 3.6, x + 26.5, eaveY + 1.5);
    ctx.quadraticCurveTo(x, eaveY - 2.2, x - 26.5, eaveY + 1.5);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'roof', x - 26, ridgeY, x + 26, eaveY, [0, roofLight, 0.35, roofCol, 0.72, roofDark, 1, roofInk], roofCol);
    ctx.fill();
    ink(ctx, roofInk, 1.8 * (2.4));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'roof', 0.95, x - 28, ridgeY - 2, 56, eaveY - ridgeY + 6);
      // 左坡受光 / 右坡背光（大面受光）
      ctx.fillStyle = 'rgba(255,246,214,.20)';
      ctx.beginPath(); ctx.moveTo(x - 27, eaveY + 2); ctx.lineTo(x - 16, ridgeY); ctx.lineTo(x, ridgeY); ctx.lineTo(x, eaveY + 2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(14,6,4,.3)';
      ctx.beginPath(); ctx.moveTo(x + 27, eaveY + 2); ctx.lineTo(x + 16, ridgeY); ctx.lineTo(x, ridgeY); ctx.lineTo(x, eaveY + 2); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 檐口受光木缘 + 屋面修补补丁（故事细节）
    ctx.beginPath(); ctx.moveTo(x - 25.4, eaveY + 0.4); ctx.lineTo(x - 22, eaveY - 1.8);
    ctx.strokeStyle = 'rgba(255,248,220,.6)'; ctx.lineWidth = 1.2; ctx.stroke();
    if (!low) {
      pPoly(ctx, [x + 8.6, y - 31.4, x + 15.4, y - 34.6, x + 17.4, y - 30.2, x + 10.6, y - 27.4]);
      ctx.fillStyle = 'rgba(210,160,100,.55)'; ctx.fill();
      ctx.strokeStyle = 'rgba(40,20,8,.6)'; ctx.lineWidth = 0.9; ctx.stroke();
      ctx.strokeStyle = 'rgba(40,20,8,.45)'; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(x + 10, y - 30.6); ctx.lineTo(x + 15.6, y - 32.6); ctx.stroke();
    }
    // 屋脊木梁（高光 + 金脊饰）
    ctx.beginPath(); ctx.moveTo(x - 16, ridgeY + 1); ctx.lineTo(x + 16, ridgeY + 1);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#241408'; ctx.lineWidth = 4.8; ctx.stroke();
    ctx.strokeStyle = '#a06a36'; ctx.lineWidth = 2.8; ctx.stroke();
    if (!low) { ctx.strokeStyle = 'rgba(255,228,176,.6)'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(x - 14, ridgeY - 0.2); ctx.lineTo(x + 12, ridgeY - 0.2); ctx.stroke(); }
    if (tier >= 2) {
      for (const sgn of [-1, 1]) orb(ctx, low, K + 'ridgeFn' + sgn, x + sgn * 16.6, ridgeY - 0.4, 2.2, '#fffbe0', '#ffd54f', '#a06a1c', '#3a2608', 1, 0.9);
    }

    // —— 6. 烟囱（石砌 + 烟帽 + 砖缝 + 烟丝）——
    pRr(ctx, x + 7.4, ridgeY - 11.4, 7.8, 15.4, 1.4);
    ctx.fillStyle = F(ctx, low, K + 'chim', x + 7.4, ridgeY - 11.4, x + 15.2, ridgeY + 4, [0, '#ded7c4', 0.45, '#a39b86', 1, '#57503f'], '#a39b86');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.85, x + 6, ridgeY - 12, 11, 17); ctx.restore(); }
    ink(ctx, '#26221a', 1.8);
    pRr(ctx, x + 6.2, ridgeY - 13.4, 10.2, 3, 1.1);
    ctx.fillStyle = F(ctx, low, K + 'chimcap', x + 6, ridgeY - 13.4, x + 16.4, ridgeY - 10.4, [0, '#f0ead8', 0.5, '#b3ab96', 1, '#5a5446'], '#b3ab96');
    ctx.fill(); ink(ctx, '#26221a', 1.3);
    if (!low) {
      const tt = (time + S.id * 0.41) % 1.8;
      if (tt < 0.95) {
        const k = tt / 0.95;
        const pa = ctx.globalAlpha;
        ctx.fillStyle = '#ece7dc';
        ctx.globalAlpha = pa * 0.34 * (1 - k);
        pCirc(ctx, x + 11.4 + k * 5.4, ridgeY - 16 - k * 12, 2.6 + k * 3.4); ctx.fill();
        ctx.globalAlpha = pa * 0.22 * (1 - k);
        pCirc(ctx, x + 13 + k * 8.4, ridgeY - 22 - k * 15, 2.2 + k * 4); ctx.fill();
        ctx.globalAlpha = pa;
      }
    }

    // —— 7. 等级结构件：L2 阁楼圆窗 / L3 屋脊钟楼 ——
    if (tier === 2 && !br) {
      pCirc(ctx, x, y - 30.4, 4.2); ctx.fillStyle = '#5c4a30'; ctx.fill(); ink(ctx, '#2a1c0e', 1.5);
      orb(ctx, low, K + 'ocu', x, y - 30.4, 3.1, '#fffbe0', '#ffd98a', '#c0701e', '#3a2408', 1.2);
      ctx.strokeStyle = 'rgba(70,42,16,.85)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x - 3.1, y - 30.4); ctx.lineTo(x + 3.1, y - 30.4); ctx.moveTo(x, y - 33.5); ctx.lineTo(x, y - 27.3); ctx.stroke();
    }
    if (tier >= 3 && !br) {
      // 钟楼（石砌 + 拱形钟窗 + 铜钟 + 红顶）
      pRr(ctx, x - 7.4, ridgeY - 17, 14.8, 18.4, 2);
      ctx.fillStyle = F(ctx, low, K + 'bt1', x - 7.4, ridgeY - 17, x + 7.4, ridgeY + 1.4, [0, '#fff8e6', 0.35, '#e2d4b4', 0.75, '#a68e66', 1, '#5e4c32'], '#d2bc92');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.45, x - 8, ridgeY - 18, 16, 20); ctx.restore(); }
      ink(ctx, '#3a2410', 1.9);
      // 钟窗拱洞
      ctx.beginPath();
      ctx.moveTo(x - 3.6, ridgeY - 4.4); ctx.lineTo(x - 3.6, ridgeY - 9.6);
      ctx.quadraticCurveTo(x - 3.6, ridgeY - 13.6, x, ridgeY - 13.6);
      ctx.quadraticCurveTo(x + 3.6, ridgeY - 13.6, x + 3.6, ridgeY - 9.6);
      ctx.lineTo(x + 3.6, ridgeY - 4.4); ctx.closePath();
      ctx.fillStyle = '#33200e'; ctx.fill(); ink(ctx, '#1c1008', 1.3);
      // 铜钟
      ctx.beginPath();
      ctx.moveTo(x - 2.6, ridgeY - 6.6); ctx.quadraticCurveTo(x - 2.8, ridgeY - 11.6, x, ridgeY - 11.8);
      ctx.quadraticCurveTo(x + 2.8, ridgeY - 11.6, x + 2.6, ridgeY - 6.6); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'bell', x - 3, ridgeY - 12, x + 3, ridgeY - 6, [0, '#fff3b8', 0.4, '#e2b552', 1, '#7a5012'], '#e2b552');
      ctx.fill(); ink(ctx, '#3a2408', 1.1);
      if (!low) spec(ctx, x - 1, ridgeY - 10, 0.7, 0.5, -0.4, 0.9);
      pCirc(ctx, x, ridgeY - 6.2, 0.9); ctx.fillStyle = '#8a5a14'; ctx.fill();
      // 钟楼小尖顶（瓦）
      ctx.beginPath(); ctx.moveTo(x - 9.6, ridgeY - 16.6); ctx.lineTo(x, ridgeY - 27); ctx.lineTo(x + 9.6, ridgeY - 16.6); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'btroof', x - 9.6, ridgeY - 27, x + 9.6, ridgeY - 16.6, [0, roofLight, 0.45, roofCol, 1, roofDark], roofCol);
      ctx.fill(); ink(ctx, roofInk, 1.9);
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'roof', 0.8, x - 10, ridgeY - 28, 20, 12); ctx.restore(); }
      orb(ctx, low, K + 'btfn', x, ridgeY - 28.4, 2.2, '#fffbe0', '#ffd54f', '#a06a1c', '#3a2608', 1, 0.95);
    }

    // —— 8. 旗杆与旗（战斗时 1.5× 摆动）——
    const pole = (px, topY) => {
      ctx.beginPath(); ctx.moveTo(px, y + 4); ctx.lineTo(px, topY);
      ctx.strokeStyle = '#241408'; ctx.lineWidth = 3.4; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#8a5c30'; ctx.lineWidth = 1.8; ctx.stroke();
      if (!low) { ctx.strokeStyle = 'rgba(255,228,176,.55)'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(px - 0.5, y + 2); ctx.lineTo(px - 0.5, topY + 2); ctx.stroke(); }
      orb(ctx, low, K + 'polecap' + (px > x ? 1 : 0), px, topY - 1.2, 2.2, '#fffbe0', '#ffd54f', '#a06a1c', '#3a2608', 1, 0.95);
    };
    const flagCol = br === 'berserker' ? '#c0392b' : br === 'paladin' ? '#ffd54f' : '#e2b552';
    const flagCol2 = br === 'paladin' ? '#fff3b0' : '#ffd54f';
    pole(x + 24.4, y - 58);
    this._pennant(ctx, x + 24.4, y - 58, 16, 8, flagCol, time, x * 3.1, fighting, 1.5);
    this._pennant(ctx, x + 24.4, y - 47, 11, 5.5, flagCol2, time, x * 3.1 + 1.7, fighting, 1.5);
    if (tier >= 3) {
      pole(x - 24.4, y - 52);
      this._pennant(ctx, x - 24.4, y - 52, 12, 6, flagCol2, time, x * 3.1 + 3.2, fighting, 1.5);
    }

    // —— 9. 故事细节：门口兵器架 + 木桶 + 挂灯 + 常春藤 ——
    // 兵器架（长矛 + 圆盾，倚在门右侧）
    for (const k of [0, 1, 2]) {
      const sx = x + 9.6 + k * 1.7;
      ctx.beginPath(); ctx.moveTo(sx, y + 10); ctx.lineTo(sx - 2.2 + k * 0.7, y - (9 + k * 1.3));
      ctx.strokeStyle = '#2e1c0a'; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#b98552'; ctx.lineWidth = 1.3; ctx.stroke();
      // 矛头
      ctx.fillStyle = '#dfe8f5';
      pPoly(ctx, [sx - 2.2 + k * 0.7, y - (13 + k * 1.3), sx - 4.4 + k * 0.7, y - (8.6 + k * 1.3), sx + 0.2 + k * 0.7, y - (8.6 + k * 1.3)]); ctx.fill();
      ink(ctx, '#1a2740', 0.9);
    }
    // 圆盾（倚墙）
    orb(ctx, low, K + 'leanSh', x - 12.6, y + 2.6, 5.6, '#f0d59a', '#b98848', '#5a3a18', '#2a1808', 1.7, 1.02);
    pCirc(ctx, x - 12.6, y + 2.6, 2.1); ctx.fillStyle = '#d9c8a8'; ctx.fill(); ink(ctx, '#3a2408', 1);
    pCirc(ctx, x - 12.6, y + 2.6, 0.9); ctx.fillStyle = '#e2b552'; ctx.fill();
    if (!low) {
      ctx.strokeStyle = 'rgba(60,38,16,.6)'; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.arc(x - 12.6, y + 2.6, 4, 0.4, 1.7); ctx.stroke();
      ctx.beginPath(); ctx.arc(x - 12.6, y + 2.6, 4, 3.5, 4.8); ctx.stroke();
    }
    // 木桶（左墙角）
    pRr(ctx, x - 24.6, y + 0.6, 8, 11, 2.6);
    ctx.fillStyle = F(ctx, low, K + 'brl', x - 24.6, y, x - 16.6, y + 12, [0, '#ddab6c', 0.4, '#a9743e', 0.8, '#6e4622', 1, '#3a2210'], '#a9743e');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'wood', 0.8, x - 25, y + 0.6, 9, 11); ctx.restore(); }
    ink(ctx, '#241408', 1.7);
    for (const hy2 of [3, 7.4]) {
      ctx.beginPath(); ctx.moveTo(x - 24.4, y + hy2); ctx.lineTo(x - 16.8, y + hy2);
      ctx.strokeStyle = '#1a1410'; ctx.lineWidth = 2; ctx.stroke();
      ctx.strokeStyle = '#8a97ab'; ctx.lineWidth = 1; ctx.stroke();
    }
    // 门口挂灯（暖光 + 光晕）
    const lanternX = x - 8.6, lanternY = y - 12.4 + Math.sin(time * 1.7 + S.id) * 0.5 * mo;
    ctx.beginPath(); ctx.moveTo(x - 8.8, y - 17); ctx.lineTo(lanternX, lanternY - 3);
    ctx.strokeStyle = '#241408'; ctx.lineWidth = 1.4; ctx.stroke();
    if (!low) this._glowAt(ctx, '#ffcf6b', lanternX, lanternY, 12, 0.35 + 0.08 * Math.sin(time * 5 + S.id));
    pRr(ctx, lanternX - 2.4, lanternY - 2.6, 4.8, 6.2, 1.6);
    ctx.fillStyle = F(ctx, low, K + 'lant', lanternX - 2.4, lanternY - 3, lanternX + 2.4, lanternY + 4, [0, '#fffbe0', 0.4, '#ffd98a', 1, '#d07a22'], '#ffd98a');
    ctx.fill(); ink(ctx, '#2a1808', 1.3);
    pRr(ctx, lanternX - 3, lanternY - 3.8, 6, 1.8, 0.8); ctx.fillStyle = '#3a2408'; ctx.fill();

    // —— 10. 分支专属徽记与造型 ——
    if (br === 'paladin') {
      // 圣骑士团：白底金边盾徽（金日轮十字）+ 垂挂蓝金长幡
      ctx.beginPath();
      ctx.moveTo(x, y - 41); ctx.lineTo(x + 8.6, y - 36.6); ctx.lineTo(x + 8.6, y - 28);
      ctx.quadraticCurveTo(x + 8.6, y - 20.4, x, y - 16.6);
      ctx.quadraticCurveTo(x - 8.6, y - 20.4, x - 8.6, y - 28);
      ctx.lineTo(x - 8.6, y - 36.6); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'palSh', x - 8.6, y - 41, x + 8.6, y - 16.6, [0, '#ffffff', 0.45, '#e8eefc', 0.8, '#b8c8e6', 1, '#7a90b8'], '#f4f8ff');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.35, x - 9, y - 42, 18, 26); ctx.restore(); }
      ink(ctx, '#1c3a66', 2);
      ctx.beginPath(); ctx.moveTo(x, y - 38.4); ctx.lineTo(x + 6.4, y - 35); ctx.lineTo(x + 6.4, y - 28.4);
      ctx.quadraticCurveTo(x + 6.4, y - 22.4, x, y - 19.4); ctx.quadraticCurveTo(x - 6.4, y - 22.4, x - 6.4, y - 28.4);
      ctx.lineTo(x - 6.4, y - 35); ctx.closePath();
      ink(ctx, '#ffd54f', 1.6);
      // 金日轮十字
      ctx.strokeStyle = '#c8922c'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, y - 36); ctx.lineTo(x, y - 21.4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 4.8, y - 29.4); ctx.lineTo(x + 4.8, y - 29.4); ctx.stroke();
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.9;
      ctx.beginPath(); ctx.moveTo(x, y - 36); ctx.lineTo(x, y - 21.4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 4.8, y - 29.4); ctx.lineTo(x + 4.8, y - 29.4); ctx.stroke();
      if (!low) {
        pCirc(ctx, x, y - 29.4, 2.3); ctx.fillStyle = '#fff3b0'; ctx.fill(); ink(ctx, '#8a5a14', 0.9);
        ctx.strokeStyle = '#ffe08a'; ctx.lineWidth = 1.1;
        for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * 4.6, y - 29.4 + Math.sin(a) * 4.6); ctx.lineTo(x + Math.cos(a) * 6.4, y - 29.4 + Math.sin(a) * 6.4); ctx.stroke(); }
      }
      // 两侧垂幡（蓝底金边）
      for (const sgn of [-1, 1]) {
        const fx2 = x + sgn * 21, sw = Math.sin(time * 2.4 + sgn + S.id) * 1.2 * mo;
        ctx.beginPath();
        ctx.moveTo(fx2 - 3.4, ridgeY + 2); ctx.lineTo(fx2 + 3.4, ridgeY + 2);
        ctx.lineTo(fx2 + 3.4 + sw, ridgeY + 17); ctx.lineTo(fx2 + sw, ridgeY + 21); ctx.lineTo(fx2 - 3.4 + sw, ridgeY + 17); ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'ban' + sgn, fx2 - 4, ridgeY + 2, fx2 + 4, ridgeY + 21, [0, '#5a92d8', 0.45, '#2c5f9e', 0.85, '#173c68', 1, '#0c2444'], '#2c5f9e');
        ctx.fill(); ink(ctx, '#0e2442', 1.6);
        ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.moveTo(fx2 + sw, ridgeY + 21); ctx.lineTo(fx2 + sw * 0.8, ridgeY + 8); ctx.stroke();
      }
    } else if (br === 'berserker') {
      // 狂战士营：屋脊一对上翘象牙角 + 门前战鼓 + 交叉双斧
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + sx * 8, ridgeY + 1);
        ctx.quadraticCurveTo(x + sx * 18, ridgeY - 6, x + sx * 22.4, ridgeY - 24);
        ctx.quadraticCurveTo(x + sx * 14.6, ridgeY - 13.4, x + sx * 4.4, ridgeY - 5);
        ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'horn' + sx, x + sx * 22, ridgeY - 24, x + sx * 5, ridgeY, [0, '#fff8e0', 0.45, '#e8dcc0', 0.8, '#b09a74', 1, '#6a5838'], '#e8dcc0');
        ctx.fill();
        ink(ctx, '#2e1e0c', 1.8 * (2));
        if (!low) {
          ctx.save(); ctx.clip();
          ctx.strokeStyle = 'rgba(90,70,40,.5)'; ctx.lineWidth = 0.9;
          for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(x + sx * 9, ridgeY - 2 - k * 3.4, 6 + k * 1.2, sx > 0 ? 3.4 : 5.2, sx > 0 ? 4.4 : 6.2); ctx.stroke(); }
          ctx.restore();
        }
        // 角箍金环
        pRr(ctx, x + sx * 9.4 - 2.4, ridgeY - 6.4, 4.8, 2.4, 1); ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#4a2c0a', 0.9);
      }
      // 门前战鼓
      orb(ctx, low, K + 'bdrum', x, y + 6.2, 7.4, '#d98a5a', '#8a4b2a', '#3a1c0e', '#1e0e06', 1.9, 1.02);
      pEll(ctx, x, y + 1.4, 7, 3.1, 0, 0); ctx.fillStyle = F(ctx, low, K + 'drumskin', x - 7, y - 2, x + 7, y + 5, [0, '#fff6de', 0.5, '#e9d3a8', 1, '#a88a5a'], '#e9d3a8'); ctx.fill(); ink(ctx, '#3a2210', 1.5);
      ctx.strokeStyle = '#f0c25c'; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.ellipse(x, y + 1.6, 6.2, 2.4, 0, 0, TAU); ctx.stroke();
      // 交叉鼓槌
      ctx.lineCap = 'round';
      for (const sx of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(x + sx * 5.4, y - 0.6); ctx.lineTo(x + sx * 1.2, y - 8.4 + sx * 0.6);
        ctx.strokeStyle = '#2a180a'; ctx.lineWidth = 2.6; ctx.stroke();
        ctx.strokeStyle = '#c08a52'; ctx.lineWidth = 1.4; ctx.stroke();
        pCirc(ctx, x + sx * 1.0, y - 8.6 + sx * 0.6, 1.5); ctx.fillStyle = '#f0d59a'; ctx.fill(); ink(ctx, '#3a2210', 0.8);
      }
    } else if (tier === 2) {
      // 普通 L2：门楣金钉圆饰
      orb(ctx, low, K + 'l2', x, y - 34, 2.4, '#fffbe0', '#ffd54f', '#a06a1c', '#3a2608', 1, 0.95);
    }
  }

  // ---- T23 法师塔 / 炎法师塔 / 奥术塔（砖石圆塔 + 垛口 + 金檐 + 悬浮法球） ----


  // ---------- T36 新塔：炼金塔 / 巨弩塔 ----------
  drawVenomTower(ctx, x, y, t, S) {
    const tier = S.branch ? 4 : S.level;
    const low = S.low, time = S.time, K = 'vn' + S.id + ':';
    const INKC = '#201a10';
    const bc = S.bc || '#5c7a2e';
    const bub = clamp(S.fire ? 1 : 0, 0, 1);
    // 石基座
    pRr(ctx, x - 22, y - 6, 44, 16, 4);
    ctx.fillStyle = F(ctx, low, K + 'base', x - 22, y - 6, x + 22, y + 10, [0, '#d8cfb4', 0.45, '#9c927a', 1, '#5c5444'], '#9c927a');
    ctx.fill(); ink(ctx, INKC, 2.2);
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.7, x - 24, y - 8, 48, 20); ctx.restore(); }
    // 侧支铜管
    for (const sgn of [-1, 1]) {
      ctx.strokeStyle = '#3a2a14'; ctx.lineWidth = 6.4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x + sgn * 13, y - 16); ctx.quadraticCurveTo(x + sgn * 26, y - 24, x + sgn * 24, y - 44); ctx.stroke();
      ctx.strokeStyle = '#c08a3e'; ctx.lineWidth = 3.6; ctx.stroke();
      if (!low) { ctx.strokeStyle = 'rgba(255,232,170,.6)'; ctx.lineWidth = 1; ctx.stroke(); }
    }
    // 大釜
    orb(ctx, low, K + 'pot', x, y - 20, 16.5, '#e2c070', '#a8762e', '#4a2e12', INKC, 2.3, 0.9);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(x, y - 20, 16, 14, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'metal', 0.6, x - 18, y - 34, 36, 28);
      ctx.restore();
    }
    // 沸腾药液面
    pEll(ctx, x, y - 29, 13.6, 4.6, 0, 0, 0);
    ctx.fillStyle = low ? '#8fcf4a' : RG(ctx, K + 'liq', x, y - 29, 1, 14, [0, '#d8f27a', 0.55, '#8fcf4a', 1, '#3f6e1e']);
    ctx.fill(); ink(ctx, '#1e2c0c', 1.8);
    for (let i = 0; i < 3; i++) {
      const ph = (time * 1.5 + i * 0.37) % 1;
      const bx = x + Math.sin(time * 2 + i * 2.1) * 8, by = y - 30 - ph * (10 + 10 * bub);
      pCirc(ctx, bx, by, 1.8 + 1.8 * (1 - ph)); ctx.fillStyle = 'rgba(226,255,150,.75)'; ctx.fill(); ink(ctx, '#3a5a1e', 0.9);
    }
    // 玻璃蒸馏罩
    ctx.beginPath(); ctx.moveTo(x - 10, y - 36); ctx.quadraticCurveTo(x - 11, y - 58, x, y - 60); ctx.quadraticCurveTo(x + 11, y - 58, x + 10, y - 36); ctx.closePath();
    ctx.fillStyle = low ? '#cfe4c0' : RG(ctx, K + 'gl', x - 3, y - 52, 1, 22, [0, 'rgba(240,255,225,.92)', 0.55, 'rgba(150,205,140,.7)', 1, 'rgba(60,100,50,.85)']);
    ctx.fill(); ink(ctx, INKC, 2.0);
    pEll(ctx, x, y - 42, 6, 7.5, 0, 0, 0); ctx.fillStyle = '#9bd84a'; ctx.fill();
    if (!low) spec(ctx, x - 5, y - 54, 2.2, 6, 0.35, 0.7);
    pRr(ctx, x - 9, y - 63, 18, 5.4, 2);
    ctx.fillStyle = F(ctx, low, K + 'cap', x - 9, y - 63, x + 9, y - 57, [0, '#f0d080', 0.5, '#b8863a', 1, '#5a3a12'], '#b8863a');
    ctx.fill(); ink(ctx, INKC, 1.8);
    if (S.branch === 'plague') {
      for (const sgn of [-1, 1]) {
        ctx.beginPath(); ctx.ellipse(x + sgn * 15, y - 52, 5.5, 2.4, sgn * 0.5, 0, TAU);
        ctx.fillStyle = '#7fcf4a'; ctx.fill(); ink(ctx, '#1e3410', 1.3);
      }
    } else if (S.branch === 'corrode') {
      pCirc(ctx, x, y - 67, 3.6); ctx.fillStyle = '#ffd04a'; ctx.fill(); ink(ctx, '#4a2e08', 1.4);
    } else if (bc) {
      pRr(ctx, x - 5, y - 68, 10, 4, 1.5); ctx.fillStyle = bc; ctx.fill(); ink(ctx, INKC, 1.2);
    }
    if (tier >= 2) {
      pRr(ctx, x + 19, y - 26, 8, 13, 2.5);
      ctx.fillStyle = F(ctx, low, K + 'jar', x + 19, y - 26, x + 27, y - 13, [0, 'rgba(220,244,190,.9)', 0.5, 'rgba(140,200,110,.85)', 1, 'rgba(60,100,40,.9)'], '#9dc87a');
      ctx.fill(); ink(ctx, INKC, 1.5);
      pRr(ctx, x + 21, y - 29, 4, 3.8, 1.2); ctx.fillStyle = '#a8762e'; ctx.fill(); ink(ctx, INKC, 1.2);
    }
  }

  drawBallistaTower(ctx, x, y, t, S) {
    const tier = S.branch ? 4 : S.level;
    const low = S.low, time = S.time, K = 'bl' + S.id + ':';
    const INKC = '#1c160e';
    const bc = S.bc || '#e6c96a';
    const rec = S.fire ? Math.sin(clamp(S.s / 0.22, 0, 1) * Math.PI) * 5 : 0;
    // 石砌基座
    pRr(ctx, x - 23, y - 6, 46, 16, 4);
    ctx.fillStyle = F(ctx, low, K + 'base', x - 23, y - 6, x + 23, y + 10, [0, '#dcd3b8', 0.45, '#a0967c', 1, '#5c5442'], '#a0967c');
    ctx.fill(); ink(ctx, INKC, 2.2);
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.65, x - 25, y - 8, 50, 20); ctx.restore(); }
    // 木柱
    pRr(ctx, x - 9, y - 42, 18, 42, 3);
    ctx.fillStyle = F(ctx, low, K + 'post', x - 9, y - 42, x + 9, y, [0, '#d8a86a', 0.45, '#a0703a', 1, '#4a2c12'], '#a0703a');
    ctx.fill(); ink(ctx, INKC, 2.2);
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'wood', 0.75, x - 10, y - 44, 20, 46); ctx.restore(); }
    for (const by of [y - 34, y - 12]) {
      pRr(ctx, x - 10.5, by, 21, 4.4, 1.4);
      ctx.fillStyle = low ? '#7a8698' : LG(ctx, K + 'band' + by, x - 10, by, x + 10, by + 4, [0, '#dfe8f4', 0.45, '#7a8698', 1, '#2a3240']);
      ctx.fill(); ink(ctx, '#141a22', 1.5);
    }
    // 绞盘轮
    const wr = 8.2, wa = time * (0.6 + S.ant * 4);
    ctx.save(); ctx.translate(x + 17, y - 30);
    pCirc(ctx, 0, 0, wr);
    ctx.fillStyle = low ? '#8a6a3a' : RG(ctx, K + 'winch', -2, -2, 1, wr * 1.3, [0, '#e6c07a', 0.6, '#a87a3a', 1, '#4e3012']);
    ctx.fill(); ink(ctx, INKC, 2.0);
    ctx.rotate(wa);
    ctx.strokeStyle = '#3a2410'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) { ctx.rotate(Math.PI / 2); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(wr * 0.86, 0); ctx.stroke(); }
    pCirc(ctx, 0, 0, 2.4); ctx.fillStyle = '#d8b060'; ctx.fill(); ink(ctx, INKC, 1.2);
    ctx.restore();
    // 顶部弩座
    pRr(ctx, x - 14, y - 50, 28, 8, 3);
    ctx.fillStyle = F(ctx, low, K + 'mount', x - 14, y - 50, x + 14, y - 42, [0, '#c9965a', 0.5, '#8a5e2e', 1, '#3c2410'], '#8a5e2e');
    ctx.fill(); ink(ctx, INKC, 2.0);
    ctx.save();
    ctx.translate(x - Math.cos(S.aim) * rec, y - 46 - Math.sin(S.aim) * rec);
    ctx.rotate(S.aim);
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(4, 0); ctx.quadraticCurveTo(0, sgn * 22, -15, sgn * 30); ctx.quadraticCurveTo(-2, sgn * 14, 8, sgn * 3); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'arm' + sgn, -16, sgn * 20 - 6, 8, sgn * 6 + 6, sgn < 0 ? [0, '#e8c888', 0.5, '#b08042', 1, '#4c2e12'] : [0, '#9a7038', 0.5, '#6e4a22', 1, '#2e1a08'], '#8a5e2e');
      ctx.fill(); ink(ctx, INKC, 2.0);
      ctx.strokeStyle = 'rgba(245,238,214,.92)'; ctx.lineWidth = 1.7;
      ctx.beginPath(); ctx.moveTo(-15, sgn * 30); ctx.lineTo(6 - S.ant * 8, 0); ctx.stroke();
      pCirc(ctx, -15, sgn * 30, 2.6); ctx.fillStyle = bc; ctx.fill(); ink(ctx, INKC, 1.2);
    }
    pRr(ctx, -18, -3.6, 36, 7.2, 2.2);
    ctx.fillStyle = F(ctx, low, K + 'stock', -18, -4, 18, 4, [0, '#e2b878', 0.5, '#a8783c', 1, '#4a2c10'], '#a8783c');
    ctx.fill(); ink(ctx, INKC, 1.8);
    const boltX = 10 - S.ant * 9;
    ctx.strokeStyle = '#2a1c0c'; ctx.lineWidth = 4.2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-12, 0); ctx.lineTo(boltX + 10, 0); ctx.stroke();
    ctx.strokeStyle = '#d8c08a'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(-12, 0); ctx.lineTo(boltX + 10, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(boltX + 18, 0); ctx.lineTo(boltX + 10, -4.6); ctx.lineTo(boltX + 11, 0); ctx.lineTo(boltX + 10, 4.6); ctx.closePath();
    ctx.fillStyle = bc; ctx.fill(); ink(ctx, INKC, 1.2);
    ctx.restore();
    if (tier >= 3) {
      pCirc(ctx, x - 14, y - 16, 5.2);
      ctx.fillStyle = low ? '#b08a3a' : RG(ctx, K + 'gear', x - 16, y - 18, 1, 8, [0, '#ffe29a', 0.55, '#c89a3a', 1, '#5a3c10']);
      ctx.fill(); ink(ctx, INKC, 1.7);
      pCirc(ctx, x - 14, y - 16, 1.8); ctx.fillStyle = '#3a2410'; ctx.fill();
    }
  }

  drawMageTower(ctx, x, y, t, S) {
    const tier = S.branch ? 4 : S.level;
    const br = S.branch;
    const low = S.low, mo = S.motion, time = S.time;
    const K = 'mg' + S.id + ':';
    const pal = br === 'pyro'
      ? { hi: '#ffe2b8', mid: '#d9621c', lo: '#8a3208', deep: '#3f1604', ink: '#2e1004', glow: '#ff9d3c', orb: ['#fff8d8', '#ffc35c', '#e0582a', '#4a1206'], flag: '#ff8c42' }
      : br === 'arcane'
        ? { hi: '#ecd2ff', mid: '#8a52c4', lo: '#4f2686', deep: '#241042', ink: '#1a0a30', glow: '#c39bff', orb: ['#ffffff', '#ecd6ff', '#a45fe0', '#2e1050'], flag: '#a45fe0' }
        : { hi: '#e2e6fb', mid: '#6c5aa0', lo: '#463a76', deep: '#221a42', ink: '#171030', glow: '#8fc7ff', orb: ['#ffffff', '#dff0ff', '#6fb2f0', '#102c58'], flag: '#6c5aa0' };
    const H = tier === 1 ? 38 : tier === 2 ? 44 : 50;
    const topY = y + 12 - H;       // 塔身顶
    const crelY = topY - 9.4;      // 垛口顶
    const orbYBase = topY - 27;    // 法球基准
    const bw = tier === 1 ? 15 : tier === 2 ? 17 : 19;
    const tw = bw - 4.6;
    const baseY = y + 11.4;
    const charging = t.cd > 0 && t.cd <= 0.25;
    const orbY = orbYBase + Math.sin(time * TAU * 0.6 + S.id) * 1.5 * mo + Math.sin(time * 3 + S.id) * 0.8 * mo;

    // —— 1. 侧向结构：L2 扶壁 / L3+ 侧尖塔（先画在塔身后方）——
    if (tier === 2) {
      for (const sgn of [-1, 1]) {
        const bx = x + sgn * 17.2, by = y + 8.4;
        ctx.beginPath();
        ctx.moveTo(bx + sgn * 5.6, by); ctx.lineTo(bx + sgn * 1.2, by);
        ctx.lineTo(bx - sgn * 1.6, y - 10); ctx.lineTo(bx + sgn * 3.4, y - 10);
        ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'butt' + sgn, bx - 6, y - 10, bx + 6, by, sgn < 0 ? [0, pal.hi, 0.45, pal.mid, 1, pal.lo] : [0, pal.mid, 0.55, pal.lo, 1, pal.deep], pal.mid);
        ctx.fill();
        if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.75, bx - 7, y - 11, 14, 22); ctx.restore(); }
        ink(ctx, pal.ink, 1.9);
      }
    } else if (tier >= 3) {
      for (const sgn of [-1, 1]) {
        const sxp = x + sgn * 19.4, topS = topY + 9, botS = y + 7.6;
        // 侧塔身
        ctx.beginPath();
        ctx.moveTo(sxp - 4.6, botS); ctx.lineTo(sxp - 3.8, topS); ctx.lineTo(sxp + 3.8, topS); ctx.lineTo(sxp + 4.6, botS); ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'ss' + sgn, sxp - 4.6, topS, sxp + 4.6, botS, sgn < 0 ? [0, pal.hi, 0.4, pal.mid, 0.8, pal.lo, 1, pal.deep] : [0, pal.mid, 0.5, pal.lo, 1, pal.deep], pal.mid);
        ctx.fill();
        ink(ctx, pal.ink, 1.8 * (1.9));
        if (!low) {
          ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.8, sxp - 5, topS, 10, botS - topS);
          ctx.strokeStyle = 'rgba(16,10,26,.4)'; ctx.lineWidth = 0.9;
          for (let yy = topS + 4; yy < botS; yy += 5.4) { ctx.beginPath(); ctx.moveTo(sxp - 5, yy); ctx.lineTo(sxp + 5, yy); ctx.stroke(); }
          ctx.restore();
        }
        // 发光小窗
        pRr(ctx, sxp - 1.5, topS + 10, 3, 7, 1.5);
        ctx.fillStyle = low ? pal.orb[1] : RG(ctx, K + 'ssw' + sgn, sxp, topS + 14, 0.2, 4.4, [0, '#fffbe8', 0.5, pal.orb[1], 1, pal.orb[2]]);
        ctx.fill(); ink(ctx, pal.ink, 1.1);
        // 尖瓦顶
        ctx.beginPath(); ctx.moveTo(sxp - 6, topS + 1); ctx.lineTo(sxp, topS - 10); ctx.lineTo(sxp + 6, topS + 1); ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'ssr' + sgn, sxp - 6, topS - 10, sxp + 6, topS + 1, [0, lit(pal.mid, 0.35), 0.45, pal.mid, 0.8, pal.lo, 1, pal.deep], pal.mid);
        ctx.fill();
        if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'roof', 0.9, sxp - 7, topS - 11, 14, 13); ctx.restore(); }
        ink(ctx, pal.ink, 2);
        orb(ctx, low, K + 'ssf' + sgn, sxp, topS - 11.6, 2.3, '#fffbe0', '#ffd54f', '#a06a1c', '#3a2608', 1, 0.95);
        // 侧塔小旗
        this._pennant(ctx, sxp, topS - 19, 10, 5.4, pal.flag, time, S.id + (sgn > 0 ? 2.2 : 1.1), false, 1);
        ctx.beginPath(); ctx.moveTo(sxp, topS - 12); ctx.lineTo(sxp, topS - 20);
        ctx.strokeStyle = '#241408'; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.stroke();
      }
    }

    // —— 2. L2+ 石阶基座（两层台阶 + 砖缝）——
    if (tier >= 2) {
      pRr(ctx, x - 22, y + 7.4, 44, 9, 2.6);
      ctx.fillStyle = F(ctx, low, K + 'step1', x - 22, y + 7, x + 22, y + 16.4, [0, pal.hi, 0.35, '#a9a294', 0.8, '#6e6858', 1, '#3c382e'], '#a9a294');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.8, x - 23, y + 7, 46, 10); ctx.fillStyle = 'rgba(16,12,8,.28)'; ctx.fillRect(x - 22, y + 14.6, 44, 2.2); ctx.restore(); }
      ink(ctx, '#1e1a12', 2.1);
      if (!low) { ctx.strokeStyle = 'rgba(255,248,226,.6)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(x - 20, y + 8.6); ctx.lineTo(x + 18, y + 8.6); ctx.stroke(); }
      pRr(ctx, x - 18, y + 1.6, 36, 7.4, 2.4);
      ctx.fillStyle = F(ctx, low, K + 'step2', x - 18, y + 1.4, x + 18, y + 9.4, [0, lit(pal.hi, 0.2), 0.4, '#b6af9f', 0.82, '#77705f', 1, '#443f34'], '#b6af9f');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.75, x - 19, y + 1, 38, 9); ctx.restore(); }
      ink(ctx, '#1e1a12', 2);
    }

    // —— 3. 塔身（砖砌收分圆塔：横向弧面渐变 + 砌缝 + 转角石 + 背光面）——
    ctx.beginPath();
    ctx.moveTo(x - bw, baseY);
    ctx.lineTo(x - tw, topY + 2);
    ctx.quadraticCurveTo(x - tw, topY, x - tw + 1.8, topY);
    ctx.lineTo(x + tw - 1.8, topY);
    ctx.quadraticCurveTo(x + tw, topY, x + tw, topY + 2);
    ctx.lineTo(x + bw, baseY);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'shaft', x - bw, 0, x + bw, 0, [0, pal.hi, 0.2, lit(pal.mid, 0.28), 0.48, pal.mid, 0.76, pal.lo, 1, pal.deep], pal.mid);
    ctx.fill();
    ink(ctx, pal.ink, 1.8 * (2.3));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'brick', 0.85, x - bw - 1, topY - 1, bw * 2 + 2, baseY - topY + 2);
      // 砖层砌缝（水平灰缝 + 错缝竖缝）
      ctx.strokeStyle = 'rgba(18,12,26,.34)'; ctx.lineWidth = 0.9;
      let row = 0;
      for (let yy = topY + 3.4; yy < baseY; yy += 5.6, row++) {
        ctx.beginPath(); ctx.moveTo(x - bw, yy); ctx.lineTo(x + bw, yy); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,250,236,.2)'; ctx.lineWidth = 0.7;
        ctx.beginPath(); ctx.moveTo(x - bw, yy + 0.9); ctx.lineTo(x + bw, yy + 0.9); ctx.stroke();
        ctx.strokeStyle = 'rgba(18,12,26,.34)'; ctx.lineWidth = 0.9;
        const off = row % 2 ? 4 : 0;
        for (let xx = x - bw + 4 + off; xx < x + bw; xx += 8) { ctx.beginPath(); ctx.moveTo(xx, yy); ctx.lineTo(xx, yy + 5.6); ctx.stroke(); }
      }
      // 右侧弧面背光 + 左侧受光带
      ctx.fillStyle = 'rgba(12,8,24,.34)';
      ctx.beginPath(); ctx.moveTo(x + bw * 0.28, topY); ctx.lineTo(x + bw + 1, topY); ctx.lineTo(x + bw + 1, baseY); ctx.lineTo(x + bw * 0.42, baseY); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,248,230,.2)';
      ctx.beginPath(); ctx.moveTo(x - bw * 0.92, baseY); ctx.lineTo(x - tw * 0.94, topY); ctx.lineTo(x - tw * 0.45, topY); ctx.lineTo(x - bw * 0.5, baseY); ctx.closePath(); ctx.fill();
      // 塔基压暗（AO）
      ctx.fillStyle = 'rgba(14,10,10,.36)';
      ctx.beginPath(); ctx.moveTo(x - bw, baseY); ctx.lineTo(x + bw, baseY); ctx.lineTo(x + bw, baseY - 4); ctx.quadraticCurveTo(x, baseY - 1.4, x - bw, baseY - 4); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 转角石（错缝压边石，L2+）
    if (tier >= 2 && !low) {
      for (const sgn of [-1, 1]) {
        for (let k = 0; k < 4; k++) {
          const yy = baseY - 4 - k * 9.4, hw2 = bw + (tw - bw) * ((baseY - yy) / (baseY - topY));
          pRr(ctx, x + sgn * hw2 - (sgn < 0 ? 0.4 : 4.6), yy - 3.4, 5, 4.8, 1);
          ctx.fillStyle = sgn < 0 ? lit(pal.hi, 0.3) : lit(pal.mid, 0.35); ctx.fill(); ink(ctx, pal.ink, 1.2);
          if (!low) { ctx.fillStyle = 'rgba(20,14,28,.22)'; ctx.fillRect(x + sgn * hw2 - (sgn < 0 ? 0.4 : 4.6), yy - 3.4, 5, 1.3); }
        }
      }
    }
    // 塔身符文（刻纹发光：L1 小符 / L2+ 环纹核心）
    const runeY = y - H * 0.44;
    if (!low) {
      ctx.save();
      pCirc(ctx, x, runeY, 5.4);
      ctx.fillStyle = 'rgba(10,8,22,.35)'; ctx.fill();
      ink(ctx, pal.ink, 1.3);
      ctx.strokeStyle = pal.orb[1]; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(x, runeY, 3.6, 0, TAU); ctx.stroke();
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const a = k * TAU / 3 - Math.PI / 2;
        ctx.moveTo(x + Math.cos(a) * 3.4, runeY + Math.sin(a) * 3.4);
        ctx.lineTo(x + Math.cos(a + 2.1) * 3.4, runeY + Math.sin(a + 2.1) * 3.4);
      }
      ctx.stroke();
      ctx.restore();
      this._glowAt(ctx, pal.glow, x, runeY, 10, 0.28 + 0.08 * Math.sin(time * 2 + S.id));
    }
    // 暖光拱窗（随分支色）
    const winN = tier >= 3 ? 2 : 1;
    for (let k = 0; k < winN; k++) {
      const wx = x + (winN === 1 ? 0 : (k ? 5.6 : -5.6)), wy = y - 14.4 + (winN === 2 ? 1.4 : 0);
      ctx.beginPath();
      ctx.moveTo(wx - 2.1, wy + 4.4); ctx.lineTo(wx - 2.1, wy - 1.2);
      ctx.quadraticCurveTo(wx - 2.1, wy - 4.4, wx, wy - 4.4);
      ctx.quadraticCurveTo(wx + 2.1, wy - 4.4, wx + 2.1, wy - 1.2);
      ctx.lineTo(wx + 2.1, wy + 4.4); ctx.closePath();
      ctx.fillStyle = low ? pal.orb[1] : RG(ctx, K + 'win' + k, wx, wy - 0.4, 0.2, 5.4, [0, '#fffbe8', 0.45, pal.orb[1], 0.9, pal.orb[2], 1, pal.deep]);
      ctx.fill(); ink(ctx, pal.ink, 1.4);
      ctx.strokeStyle = 'rgba(20,12,8,.75)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(wx, wy - 4.2); ctx.lineTo(wx, wy + 4.2); ctx.stroke();
      if (!low) this._glowAt(ctx, pal.glow, wx, wy, 9, 0.22);
    }
    // 故事细节：裂纹 + 塔脚苔藓/藤蔓
    if (!low) {
      ctx.strokeStyle = 'rgba(14,10,20,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + bw * 0.5, y - 2); ctx.lineTo(x + bw * 0.36, y + 2.6); ctx.lineTo(x + bw * 0.46, y + 6.4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - bw * 0.62, y - 22); ctx.lineTo(x - bw * 0.4, y - 19); ctx.lineTo(x - bw * 0.46, y - 15.4); ctx.stroke();
      // 常春藤（左缘 3 簇叶 + 藤茎）
      ctx.strokeStyle = 'rgba(52,86,40,.9)'; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(x - bw + 1.6, baseY - 1); ctx.quadraticCurveTo(x - bw - 1.4, y - 6, x - bw + 3.4, y - 17); ctx.stroke();
      for (const p of [[-bw + 2.2, y + 1.4], [-bw - 0.4, y - 4], [-bw + 1.2, y - 10], [-bw + 3.2, y - 16]]) {
        pEll(ctx, x + p[0], p[1], 2.3, 1.4, 0.5, 0, 0); ctx.fillStyle = '#5c8a3e'; ctx.fill();
        ctx.fillStyle = 'rgba(180,220,130,.5)'; pEll(ctx, x + p[0] - 0.4, p[1] - 0.4, 1, 0.6, 0.5, 0, 0); ctx.fill();
      }
    }

    // —— 4. 檐口托座 + 垛口（城垛）——
    pRr(ctx, x - tw - 3.2, topY - 4.6, (tw + 3.2) * 2, 6, 2);
    ctx.fillStyle = F(ctx, low, K + 'corb', x - tw - 3, topY - 4.6, x + tw + 3, topY + 1.4, [0, pal.hi, 0.4, lit(pal.mid, 0.1), 0.8, pal.lo, 1, pal.deep], pal.mid);
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.7, x - tw - 4, topY - 5, (tw + 4) * 2, 7); ctx.restore(); }
    ink(ctx, pal.ink, 2);
    if (!low) { ctx.strokeStyle = 'rgba(255,250,232,.55)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - tw - 1.4, topY - 3.4); ctx.lineTo(x + tw - 2, topY - 3.4); ctx.stroke(); }
    // 垛口块
    const merlons = tier >= 3 ? [-1, -0.5, 0, 0.5, 1] : [-1, 0, 1];
    for (const m of merlons) {
      const mw = tier >= 3 ? 5.2 : 6.6, mx = x + m * (tw - mw * 0.5 - 0.6) * (tier >= 3 ? 1.06 : 0.94) - mw * 0.0;
      const mxx = x + m * (tw - 1.2) - mw * 0.5 * Math.sign(m || 1) * 0;
      const px = mx - mw * 0.5;
      pRr(ctx, px, crelY, mw, topY - 4.4 - crelY + 1.2, 1.6);
      ctx.fillStyle = F(ctx, low, K + 'mer' + m, px, crelY, px + mw, topY - 4, [0, pal.hi, 0.42, pal.mid, 0.85, pal.lo, 1, pal.deep], pal.mid);
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.75, px - 1, crelY - 1, mw + 2, 8); ctx.restore(); }
      ink(ctx, pal.ink, 1.8);
      if (!low) { ctx.strokeStyle = 'rgba(255,250,232,.65)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px + 1, crelY + 1.2); ctx.lineTo(px + mw - 1.4, crelY + 1.2); ctx.stroke(); }
    }
    // L3+ 金檐回廊线（金饰带 + 光点）
    if (tier >= 3) {
      ctx.beginPath(); ctx.moveTo(x - tw - 1.6, topY - 5.2); ctx.lineTo(x + tw + 1.6, topY - 5.2);
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#3a2408'; ctx.lineWidth = 3.6; ctx.stroke();
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 2; ctx.stroke();
      if (!low) {
        ctx.strokeStyle = 'rgba(255,252,220,.9)'; ctx.lineWidth = 0.8;
        ctx.beginPath(); ctx.moveTo(x - tw, topY - 5.8); ctx.lineTo(x - 2, topY - 5.8); ctx.stroke();
        for (let k = -1; k <= 1; k++) { pCirc(ctx, x + k * (tw * 0.6), topY - 5.2, 1); ctx.fillStyle = '#fff8d0'; ctx.fill(); }
      }
    }
    // 塔顶小旗（L2+ / 普通线）
    if (tier >= 2 && !br) {
      ctx.beginPath(); ctx.moveTo(x - tw + 1.6, topY - 4); ctx.lineTo(x - tw + 1.6, topY - 15);
      ctx.strokeStyle = '#241408'; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#8a5c30'; ctx.lineWidth = 1.2; ctx.stroke();
      this._pennant(ctx, x - tw + 1.6, topY - 15, 11, 6, '#ffd54f', time, S.id, false, 1);
      if (tier >= 3) {
        ctx.beginPath(); ctx.moveTo(x + tw - 1.6, topY - 4); ctx.lineTo(x + tw - 1.6, topY - 14);
        ctx.strokeStyle = '#241408'; ctx.lineWidth = 2.4; ctx.stroke();
        ctx.strokeStyle = '#8a5c30'; ctx.lineWidth = 1.2; ctx.stroke();
        this._pennant(ctx, x + tw - 1.6, topY - 14, 10, 5.4, '#ffd54f', time, S.id + 1.8, false, 1);
      }
    }
    // 分支旁饰：炎法师塔檐口火盆 / 奥术塔浮空符环
    if (br === 'pyro') {
      for (const sgn of [-1, 1]) {
        const bx = x + sgn * (tw - 1.4);
        pRr(ctx, bx - 4, crelY - 3.6, 8, 4, 1.6);
        ctx.fillStyle = F(ctx, low, K + 'braz', bx - 4, crelY - 4, bx + 4, crelY, [0, '#9aa4b4', 0.5, '#5a606e', 1, '#22262e'], '#5a606e');
        ctx.fill(); ink(ctx, '#12141a', 1.5);
        if (!S.low) {
          this._glowAt(ctx, '#ff9d3c', bx, crelY - 9, 16, 0.55);
          this._flame(ctx, bx, crelY - 3.6, 3.8, 9 + Math.sin(time * 9 + sgn * 2 + S.id) * 2.4, time * 8 + sgn + S.id, 0.96);
          // 火星
          for (let k = 0; k < 3; k++) {
            const u = (time * 0.75 + k * 0.33 + sgn * 0.17 + S.id * 0.21) % 1;
            ctx.fillStyle = 'rgba(255,210,120,' + (0.85 * (1 - u)).toFixed(2) + ')';
            pCirc(ctx, bx + Math.sin(u * 9 + k * 2 + sgn) * 4, crelY - 8 - u * 20, 1.2 - u * 0.6); ctx.fill();
          }
        }
      }
    } else if (br === 'arcane') {
      const spin = (charging ? 3.6 : 1.2) * time + S.id;
      ctx.save();
      ctx.strokeStyle = low ? 'rgba(220,180,255,.6)' : 'rgba(226,196,255,.75)';
      ctx.lineWidth = 1.4; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.ellipse(x, orbY + 3.6, 22, 8.6, 0.18, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // —— 5. 悬浮法球（蓄势收缩提亮 → 开火爆闪；L3 金轨环）——
    const chK = charging ? 1 - t.cd / 0.25 : 0;
    const firing = t.cd > 0 && S.s >= 0 && S.s < 0.14;
    let r = (tier === 1 ? 9.5 : tier === 2 ? 10.2 : 11) + Math.sin(time * 3 + S.id) * 1.2 * mo;
    let sc = 1, halo = 1.6 * (1 - 0.25 * chK);
    if (firing) {
      const q = S.s / 0.14;
      sc = 1 + 0.32 * Math.sin(q * Math.PI);
      halo = 1.6 + 1.3 * (1 - q);
    }
    if (!low) this._glowAt(ctx, pal.glow, x, orbY, r * 2.2 * halo, 0.5 + 0.26 * chK);
    // 法球（局部坐标：translate 后画 → 径向渐变缓存键稳定）
    ctx.save();
    ctx.translate(x, orbY);
    ctx.scale(sc, sc);
    orb(ctx, low, K + 'orb', 0, 0, r, pal.orb[0], pal.orb[1], pal.orb[3], pal.ink, 1.7);
    if (!low) {
      // 内核亮斑
      pCirc(ctx, -r * 0.2, -r * 0.24, r * 0.46);
      ctx.fillStyle = RG(ctx, K + 'orbcore', 0, 0, 0, r * 0.9, [0, 'rgba(255,255,255,.95)', 0.5, 'rgba(255,255,255,.3)', 1, 'rgba(255,255,255,0)']);
      ctx.fill();
      // 球内旋流（2 弧）
      ctx.strokeStyle = 'rgba(255,255,255,.42)'; ctx.lineWidth = r * 0.13; ctx.lineCap = 'round';
      for (let k = 0; k < 2; k++) {
        const a0 = time * 1.6 + k * Math.PI + S.id;
        ctx.beginPath(); ctx.arc(0, 0, r * 0.58, a0, a0 + 1.1); ctx.stroke();
      }
      spec(ctx, -r * 0.38, -r * 0.42, r * 0.3, r * 0.17, -0.5, 0.95);
      // 底部反光（环境光）
      ctx.fillStyle = 'rgba(180,220,255,.25)';
      pEll(ctx, r * 0.12, r * 0.46, r * 0.46, r * 0.16, 0.1, 0, 0); ctx.fill();
    }
    ctx.restore();
    // L3 金轨环 + 轨道光点
    if (tier >= 3 && !low) {
      const oa = time * 1.6 + S.id;
      ctx.strokeStyle = 'rgba(255,224,138,.85)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.ellipse(x, orbY + 2.6, 17.4, 6.4, -0.22, oa % TAU, (oa % TAU) + 2.3); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,244,200,.45)';
      ctx.beginPath(); ctx.ellipse(x, orbY + 2.6, 17.4, 6.4, -0.22, (oa % TAU) + 2.9, (oa % TAU) + 4.2); ctx.stroke();
      const sx2 = x + Math.cos(oa) * 17.4 * Math.cos(-0.22) - Math.sin(oa) * 6.4 * Math.sin(-0.22) * 1.0;
      const sy2 = orbY + 2.6 + Math.sin(oa) * 6.4 * Math.cos(-0.22) + Math.cos(oa) * 17.4 * Math.sin(-0.22);
      pCirc(ctx, sx2, sy2, 1.7); ctx.fillStyle = '#fff8d8'; ctx.fill();
    }
    // 开火爆闪环 + 蓄势聚能光点
    if (firing && !low) {
      const q = 1 - S.s / 0.14;
      const pa2 = ctx.globalAlpha;
      ctx.globalAlpha = pa2 * (1 - q) * 0.8;
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(x, orbY, r * sc + 4 + q * 12, 0, TAU); ctx.stroke();
      ctx.globalAlpha = pa2 * (1 - q) * 0.5;
      ctx.beginPath(); ctx.arc(x, orbY, r * sc + 1 + q * 5, 0, TAU); ctx.stroke();
      ctx.globalAlpha = pa2;
    }
    if (charging && !low) {
      const pa3 = ctx.globalAlpha;
      for (let k = 0; k < 3; k++) {
        const a = time * 5 + k * TAU / 3;
        const rr2 = 14 + 22 * (1 - chK);
        ctx.globalAlpha = pa3 * (0.9 * chK + 0.25);
        pCirc(ctx, x + Math.cos(a) * rr2, orbY + Math.sin(a) * rr2 * 0.7, 2 + 0.8 * chK); ctx.fillStyle = pal.orb[0]; ctx.fill();
      }
      ctx.globalAlpha = pa3;
    }
    if (br === 'arcane' && !low) {
      // 三枚菱形符片绕球旋转
      const spin2 = (charging ? 3.6 : 1.2) * time + S.id;
      for (let k = 0; k < 3; k++) {
        const a = spin2 + k * TAU / 3;
        const px2 = x + Math.cos(a) * 21, py2 = orbY + Math.sin(a) * 9;
        ctx.save();
        ctx.translate(px2, py2);
        ctx.rotate(a + 0.6);
        pPoly(ctx, [0, -4.4, 2.8, 0, 0, 4.4, -2.8, 0]);
        ctx.fillStyle = LG(ctx, K + 'rune', 0, -4.4, 0, 4.4, [0, '#ffffff', 0.4, '#d9b8ff', 1, '#6a32a8']);
        ctx.fill(); ink(ctx, '#2a1048', 1.3);
        pCirc(ctx, 0, 0, 1); ctx.fillStyle = '#fff'; ctx.fill();
        ctx.restore();
      }
    }
  }

  // ---- T23 炮塔 / 重炮塔 / 火油炮（铁板铆接炮垒 + 铆钉炮管 + 弹药堆） ----

  drawArtillery(ctx, x, y, t, S) {
    const tier = S.branch ? 4 : S.level;
    const br = S.branch;
    const low = S.low, mo = S.motion, time = S.time, aim = S.aim;
    const K = 'at' + S.id + ':';
    const heavy = br === 'heavy', oil = br === 'oil';
    const s = S.s, ant = S.ant;
    const recoilMax = heavy ? 9 : oil ? 5 : 7;
    let rec = 0, kick = 0, flash = 0;
    if (t.cd > 0 && s >= 0 && s < 0.5) {
      rec = recoilMax * Math.exp(-s / 0.11);
      kick = -0.07 * Math.exp(-s / 0.1);
      if (s < 0.08) flash = 1 - s / 0.08;
    }
    const breath = Math.sin(time * TAU * 1.2 + S.id) * 0.6 * mo;
    const rock = (t.cd > 0 && s >= 0 && s < 0.3) ? Math.sin(s * 42) * 2 * Math.exp(-s / 0.12) : 0;
    const IRON = ['#dbe5f2', '#9aa8ba', '#5d6a7e', '#333c4c', '#161c26']; // 冷钢 5 档

    // —— 1. 石砌炮台基座 + 沙袋（故事层）——
    pRr(ctx, x - 23, y + 2.6, 46, 11, 3);
    ctx.fillStyle = F(ctx, low, K + 'plinth', x - 23, y + 2, x + 23, y + 14, [0, '#f0ead8', 0.34, '#c2baa4', 0.72, '#8a8270', 1, '#484234'], '#b3ab96');
    ctx.fill();
    ink(ctx, '#1e1a12', 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'brick', 0.85, x - 24, y + 2, 48, 12);
      ctx.fillStyle = 'rgba(16,12,8,.3)'; ctx.fillRect(x - 23, y + 11.4, 46, 2.4);
      ctx.restore();
    }
    if (!low) { ctx.strokeStyle = 'rgba(255,248,226,.55)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(x - 20, y + 4); ctx.lineTo(x + 17, y + 4); ctx.stroke(); }
    // 沙袋 2 只（左下）
    for (const b of [[x - 22.4, y + 9.4], [x - 18.6, y + 11.2]]) {
      pEll(ctx, b[0], b[1], 5.2, 3.2, -0.12, 0, 0);
      ctx.fillStyle = F(ctx, low, K + 'sandbag', b[0] - 5, b[1] - 3, b[0] + 5, b[1] + 3, [0, '#e9d9ae', 0.45, '#c2a878', 0.85, '#8a7048', 1, '#57432a'], '#c2a878');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.8, b[0] - 6, b[1] - 4, 12, 8); ctx.restore(); }
      ink(ctx, '#3a2c16', 1.5);
      ctx.strokeStyle = 'rgba(80,60,32,.7)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(b[0] - 3.6, b[1] - 0.6); ctx.lineTo(b[0] + 3.6, b[1] + 0.8); ctx.stroke();
    }

    // —— 2. 车轮（辐条轮：铁箍 + 木辐 + 金毂）——
    for (const sgn of [-1, 1]) {
      const wx = x + sgn * 15.4, wy = y + 5.4;
      const wj = (t.cd > 0 && s < 0.25) ? Math.sin(s * 70) * 0.2 * Math.exp(-s / 0.12) : 0;
      ctx.save();
      ctx.translate(wx, wy);
      ctx.rotate(wj + (rock * 0.04));
      orb(ctx, low, K + 'wheel' + sgn, 0, 0, 7.6, '#c9a878', '#7a5a34', '#3a2812', '#160e06', 1.9);
      if (!low) {
        // 铁箍 + 高光弧
        ctx.strokeStyle = '#1c222c'; ctx.lineWidth = 1.9;
        ctx.beginPath(); ctx.arc(0, 0, 6.2, 0, TAU); ctx.stroke();
        ctx.strokeStyle = 'rgba(214,226,240,.6)'; ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.arc(0, 0, 6.2, 3.4, 4.9); ctx.stroke();
        // 木辐 6
        ctx.strokeStyle = 'rgba(30,18,8,.75)'; ctx.lineWidth = 1.1;
        for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; ctx.beginPath(); ctx.moveTo(Math.cos(a) * 1.6, Math.sin(a) * 1.6); ctx.lineTo(Math.cos(a) * 5.6, Math.sin(a) * 5.6); ctx.stroke(); }
      }
      orb(ctx, low, K + 'hub' + sgn, 0, 0, 2.1, '#fff8d0', '#e2b552', '#7a4e12', '#331f06', 1.1);
      ctx.restore();
    }

    // —— 3. 铁板炮垒车体（横向弧面渐变 + 拉丝纹理 + 铆钉 + 拼板缝）——
    pRr(ctx, x - 19.4, y - 11.4, 38.8, 15.6, 3.4);
    ctx.fillStyle = F(ctx, low, K + 'hull', x - 19, y - 12, x + 19, y + 5, [0, IRON[0], 0.24, IRON[1], 0.52, IRON[2], 0.8, IRON[3], 1, IRON[4]], IRON[2]);
    ctx.fill();
    ink(ctx, '#10161f', 1.8 * (2.3));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'metal', 0.75, x - 21, y - 13, 42, 18);
      // 受光顶带 + 底部 AO
      ctx.fillStyle = 'rgba(255,250,236,.3)'; ctx.fillRect(x - 20, y - 11.4, 40, 2.4);
      ctx.fillStyle = 'rgba(10,12,18,.4)'; ctx.fillRect(x - 20, y + 1.6, 40, 3.2);
      // 拼板竖缝
      ctx.strokeStyle = 'rgba(12,16,24,.65)'; ctx.lineWidth = 1.2;
      for (const dx of [-6.4, 6.4]) { ctx.beginPath(); ctx.moveTo(x + dx, y - 11.4); ctx.lineTo(x + dx, y + 4.2); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(230,240,252,.35)'; ctx.lineWidth = 0.8;
      for (const dx of [-5.4, 7.4]) { ctx.beginPath(); ctx.moveTo(x + dx, y - 11); ctx.lineTo(x + dx, y + 2); ctx.stroke(); }
      ctx.restore();
    }
    // 铆钉两排（沿上下沿，高光 + 暗底）
    for (const ry of [y - 8.6, y + 0.6]) {
      for (let k = -4; k <= 4; k++) {
        const rx = x + k * 4.1;
        pCirc(ctx, rx, ry, 0.95); ctx.fillStyle = low ? '#c9d6e8' : lit('#9aa8ba', 0.3); ctx.fill();
        ink(ctx, '#131a24', 0.75);
        if (!low) { pCirc(ctx, rx - 0.3, ry - 0.3, 0.36); ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fill(); }
      }
    }
    // 故事细节：弹痕凹坑 + 裂纹（右板）
    if (!low) {
      pCirc(ctx, x + 12.6, y - 3.2, 1.6); ctx.fillStyle = '#1a212c'; ctx.fill();
      ctx.strokeStyle = 'rgba(220,230,244,.5)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.arc(x + 12.6, y - 3.2, 1.7, 3.4, 5.2); ctx.stroke();
      ctx.strokeStyle = 'rgba(12,16,24,.6)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(x - 15.4, y - 9.6); ctx.lineTo(x - 13.4, y - 6.4); ctx.lineTo(x - 14.6, y - 3.4); ctx.stroke();
      // 铜质告示牌（小铭牌）
      pRr(ctx, x - 3.4, y - 7.4, 6.8, 4, 1); ctx.fillStyle = '#e2b552'; ctx.fill(); ink(ctx, '#3a2408', 0.9);
      ctx.strokeStyle = '#5a3a10'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(x - 2, y - 5.9); ctx.lineTo(x + 2, y - 5.9); ctx.moveTo(x - 1.4, y - 4.6); ctx.lineTo(x + 1.4, y - 4.6); ctx.stroke();
    }

    // —— 4. 回旋转盘（椭圆炮座 + 齿圈）——
    pEll(ctx, x, y - 12.4, 14.4, 4.6, 0, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'turn', x - 14, y - 17, x + 14, y - 8, [0, '#b9c6d8', 0.4, '#6a788c', 0.8, '#333d4c', 1, '#161c26'], '#5d6a7e');
    ctx.fill(); ink(ctx, '#10161f', 1.9);
    if (!low) {
      ctx.strokeStyle = 'rgba(226,238,250,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(x, y - 12.4, 12.6, 3.8, 0, 3.5, 5.4); ctx.stroke();
      ctx.strokeStyle = 'rgba(14,18,26,.7)'; ctx.lineWidth = 0.9;
      for (let k = 0; k < 9; k++) {
        const a = k * TAU / 9 + 0.2;
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * 12.4, y - 12.4 + Math.sin(a) * 3.8); ctx.lineTo(x + Math.cos(a) * 14.2, y - 12.4 + Math.sin(a) * 4.5); ctx.stroke();
      }
    }
    // 炮架木梁（连接轮轴与炮座）
    pRr(ctx, x - 13.6, y - 6.2, 27.2, 4.6, 1.8);
    ctx.fillStyle = F(ctx, low, K + 'beam', x - 14, y - 6, x + 14, y - 1.4, [0, '#d6a468', 0.4, '#a06c3a', 0.8, '#6b4422', 1, '#381f0e'], '#a06c3a');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'wood', 0.8, x - 14, y - 7, 28, 6); ctx.restore(); }
    ink(ctx, '#1e1208', 1.9);

    // —— 5. 弹药堆（L2+ 炮垒：炮弹金字塔 + 火药桶；非分支）——
    if (tier >= 2 && !br) {
      // 火药桶
      pRr(ctx, x + 13.4, y - 1.2, 8.4, 10.4, 2.6);
      ctx.fillStyle = F(ctx, low, K + 'keg', x + 13.4, y - 1.2, x + 21.8, y + 9.2, [0, '#e0b070', 0.4, '#a9743e', 0.8, '#6e4622', 1, '#341c0c'], '#a9743e');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'wood', 0.9, x + 12, y - 2, 11, 12); ctx.restore(); }
      ink(ctx, '#241408', 1.7);
      for (const hy2 of [1.4, 5.4]) { ctx.beginPath(); ctx.moveTo(x + 13.6, y - 1.2 + hy2); ctx.lineTo(x + 21.8, y - 1.2 + hy2); ctx.strokeStyle = '#1a1410'; ctx.lineWidth = 1.9; ctx.stroke(); ctx.strokeStyle = '#96a3b6'; ctx.lineWidth = 0.9; ctx.stroke(); }
      // 火药引线（桶口）
      ctx.beginPath(); ctx.moveTo(x + 17.6, y - 1.4); ctx.quadraticCurveTo(x + 19.6, y - 5, x + 18.2, y - 7.4); ctx.strokeStyle = '#3a2a16'; ctx.lineWidth = 1.4; ctx.stroke();
      if (!low) { pCirc(ctx, x + 18.2, y - 7.6, 1); ctx.fillStyle = 'rgba(255,200,90,.95)'; ctx.fill(); this._glowAt(ctx, '#ffb347', x + 18.2, y - 7.6, 6, 0.5); }
      // 炮弹堆（3+2+1）
      const balls = [[-12.4, -13.6], [-8.4, -13.6], [-4.4, -13.6], [-10.4, -17.2], [-6.4, -17.2], [-8.4, -20.6]];
      for (const b of balls) {
        orb(ctx, low, K + 'ball' + b[0] + '_' + b[1], x + b[0] - 3.4, y + b[1] + 11.4, 2.5, '#cfd9e6', '#5f6c80', '#1c232e', '#0c1016', 1.3);
        if (!low) spec(ctx, x + b[0] - 4.1, y + b[1] + 10.4, 0.9, 0.55, -0.5, 0.85);
      }
    }
    if (tier >= 2 && !br) {
      // L2 木防盾 / L3 铁防盾（金边 + 铆钉）倚在前侧
      ctx.save();
      ctx.translate(x - 21.4, y - 8.4);
      ctx.rotate(-0.16);
      const ironShield = tier >= 3;
      pRr(ctx, -2.6, -9.4, 12.4, 15.4, 2.6);
      ctx.fillStyle = F(ctx, low, K + 'fsh', -3, -10, 11, 7, ironShield
        ? [0, '#dbe5f2', 0.4, '#8794a8', 0.8, '#404b5c', 1, '#1a212c']
        : [0, '#e0b070', 0.4, '#a9743e', 0.8, '#6e4622', 1, '#341c0c'], ironShield ? '#8794a8' : '#a9743e');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, ironShield ? 'metal' : 'wood', 0.85, -4, -11, 15, 19); ctx.restore(); }
      ink(ctx, '#161c26', 2);
      if (ironShield) {
        ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.7;
        pRr(ctx, -1.2, -8, 9.6, 12.6, 1.8); ctx.stroke();
        for (const p of [[0, -7.4], [7.4, -7.4], [0, 3.8], [7.4, 3.8]]) { pCirc(ctx, p[0], p[1], 0.75); ctx.fillStyle = '#fff3c0'; ctx.fill(); }
        if (!low) { ctx.fillStyle = 'rgba(255,255,255,.3)'; ctx.fillRect(-1.4, -8.4, 2, 12); }
      } else {
        ctx.strokeStyle = 'rgba(40,24,10,.7)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(3.6, -9); ctx.lineTo(3.6, 5.4); ctx.stroke();
        pCirc(ctx, 3.6, -1.8, 2.1); ctx.fillStyle = '#c9d6e8'; ctx.fill(); ink(ctx, '#1a212c', 1.1);
      }
      ctx.restore();
    }

    // —— 6. 炮管（随瞄准角旋转；横向金属渐变 + 箍环 + 铆钉 + 炮口膛线）——
    const sc = heavy ? 1.18 : 1;
    const bw = oil ? 28 : heavy ? 34 * sc : (tier === 1 ? 32 : tier === 2 ? 36 : 41);
    const bh = heavy ? 18 : oil ? 13 : (tier >= 3 ? 16 : 15);
    const bx0 = -10;
    ctx.save();
    ctx.translate(x - 2 + rock, y - 12 + breath);
    ctx.rotate(aim + kick);
    ctx.translate(-rec, 0);
    // 炮尾圆座（耳轴）
    orb(ctx, low, K + 'breech', bx0 - 1.6, 0, 5.4, '#e6eef8', '#8593a8', '#333d4e', '#10161f', 1.9);
    // 尾钮（金铜）
    orb(ctx, low, K + 'knob', bx0 - 6.4, 0, 2.5, '#fff3b8', '#d9a040', '#7a4a12', '#331d06', 1.2);
    // 炮身（圆柱：上下金属渐变）
    ctx.beginPath();
    ctx.moveTo(bx0, -bh / 2 - 1.8);
    ctx.quadraticCurveTo(bx0 + 3, -bh / 2 - 0.8, bx0 + 7, -bh / 2);
    ctx.lineTo(bx0 + bw - 5.5, -bh / 2);
    ctx.lineTo(bx0 + bw, -bh / 2 - 1.8);
    ctx.lineTo(bx0 + bw, bh / 2 + 1.8);
    ctx.lineTo(bx0 + bw - 5.5, bh / 2);
    ctx.lineTo(bx0 + 7, bh / 2);
    ctx.quadraticCurveTo(bx0 + 3, bh / 2 + 0.8, bx0, bh / 2 + 1.8);
    ctx.closePath();
    const bPal = oil ? ['#ffe6b8', '#e0a45c', '#a8642c', '#6b3a14', '#2e1606'] : IRON;
    ctx.fillStyle = F(ctx, low, K + 'barrel', 0, -bh / 2 - 2, 0, bh / 2 + 2, [0, bPal[0], 0.18, bPal[1], 0.46, bPal[2], 0.78, bPal[3], 1, bPal[4]], bPal[2]);
    ctx.fill();
    ink(ctx, '#0c1219', 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'metal', 0.85, bx0 - 2, -bh / 2 - 2, bw + 4, bh + 4);
      // 圆柱顶部镜面高光带 + 底部反光
      ctx.fillStyle = 'rgba(255,252,240,.5)'; ctx.fillRect(bx0 + 1, -bh / 2 + 0.6, bw, Math.max(1.4, bh * 0.14));
      ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.fillRect(bx0 + 1, -bh / 2 + 2.6 + bh * 0.14, bw, 0.9);
      ctx.fillStyle = 'rgba(10,12,18,.34)'; ctx.fillRect(bx0 + bw - 3, -bh / 2 - 2, 4, bh + 4);
      // 箍环 2-3 道
      const nb = heavy ? 3 : 2;
      for (let k = 0; k < nb; k++) {
        const fx2 = bx0 + 9 + k * ((bw - 19) / nb);
        pRr(ctx, fx2, -bh / 2 - 2.4, 3.4, bh + 4.8, 1.2);
        ctx.fillStyle = LG(ctx, K + 'ring', 0, -bh / 2 - 2.4, 0, bh / 2 + 2.4, [0, '#fff3c0', 0.35, '#d9a54c', 0.75, '#8a5518', 1, '#3a2208']);
        ctx.fill();
        ctx.strokeStyle = '#2a1708'; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = '#fff6d0';
        pCirc(ctx, fx2 + 1.7, -bh / 2 + 1.4, 0.62); ctx.fill();
        pCirc(ctx, fx2 + 1.7, bh / 2 - 1.4, 0.62); ctx.fill();
      }
      // 铆钉纵列
      ctx.fillStyle = 'rgba(240,246,255,.8)';
      for (let k = 0; k < 5; k++) { pCirc(ctx, bx0 + 6 + k * ((bw - 12) / 4.4), bh / 2 - 2.6, 0.62); ctx.fill(); }
      ctx.restore();
    }
    // 炮口环（厚缘 + 内膛 + 膛线）
    pEll(ctx, bx0 + bw - 3.4, 0, 3.2, bh / 2 + 2.6, 0, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'mring', 0, -bh, 0, bh, [0, bPal[0], 0.3, bPal[1], 0.62, bPal[2], 1, bPal[4]], bPal[2]);
    ctx.fill(); ink(ctx, '#0c1219', 1.8);
    pEll(ctx, bx0 + bw - 2.6, 0, 1.7, bh / 2 - 0.4, 0, 0, 0);
    ctx.fillStyle = '#07090d'; ctx.fill(); ink(ctx, '#0c1219', 0.9);
    if (!low) {
      ctx.strokeStyle = 'rgba(255,250,232,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(bx0 + bw - 3.6, 0, 2.6, bh / 2 + 1.6, 0, 3.5, 5.4); ctx.stroke();
    }
    // 蓄势：炮闩引信火光渐亮（ant → 1）
    if (ant > 0.15 && !low) {
      const gap = 1.2 + 1.8 * ant;
      ctx.fillStyle = 'rgba(255,200,90,' + (0.35 + 0.6 * ant).toFixed(2) + ')';
      pCirc(ctx, bx0 + 8.4, -bh / 2 + 1.4, gap * 0.92); ctx.fill();
    }
    // 分支：重炮——炮口制退器（双侧开槽）+ 顶部瞄准镜
    if (heavy) {
      for (const sgn of [-1, 1]) {
        pRr(ctx, bx0 + bw - 14, sgn * (bh / 2 + 1.6) - 1.4, 9, 2.8, 1.1);
        ctx.fillStyle = '#2a3444'; ctx.fill(); ink(ctx, '#0a0f16', 1.1);
      }
      pRr(ctx, bx0 + 6, -bh / 2 - 5.4, 10, 3, 1.1); ctx.fillStyle = '#3a4556'; ctx.fill(); ink(ctx, '#0a0f16', 1.1);
      pCirc(ctx, bx0 + 14.4, -bh / 2 - 3.8, 1.5); ctx.fillStyle = '#c9d6e8'; ctx.fill(); ink(ctx, '#0a0f16', 0.8);
      if (!low) { ctx.fillStyle = 'rgba(160,220,255,.7)'; pCirc(ctx, bx0 + 14.8, -bh / 2 - 3.8, 0.6); ctx.fill(); }
    }
    if (oil) {
      // 铜管 + 铆接铜箍 + 滴油嘴
      ctx.beginPath(); ctx.moveTo(bx0 + 10, -bh / 2 - 1.8); ctx.lineTo(bx0 + 10, -bh / 2 - 4.6); ctx.lineTo(bx0 + bw - 6, -bh / 2 - 4.6);
      ctx.strokeStyle = '#3a1e0a'; ctx.lineWidth = 2.8; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.strokeStyle = '#d98a3c'; ctx.lineWidth = 1.5; ctx.stroke();
      pCirc(ctx, bx0 + bw - 5, -bh / 2 - 3.4, 1.3); ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#3a2208', 0.8);
    }
    // 炮尾火门（引信孔）+ 拉火绳
    pCirc(ctx, bx0 + 2.6, -bh / 2 + 0.4, 1.2); ctx.fillStyle = '#1a0e06'; ctx.fill(); ink(ctx, '#2a1708', 0.7);
    ctx.restore();

    // 油炮：后置铜锅炉（压力表跳动 + 炉火 + 蒸汽）
    if (oil) {
      const bxx = x + 12, byy = y - 19 + breath * 0.5;
      pRr(ctx, bxx - 7.4, byy - 7.4, 14.8, 17.4, 5);
      ctx.fillStyle = F(ctx, low, K + 'boiler', bxx - 7.4, byy - 7, bxx + 7.4, byy + 10, [0, '#fff0c8', 0.26, '#e0a45c', 0.56, '#a8642c', 0.84, '#63360f', 1, '#2e1606'], '#c0783a');
      ctx.fill();
      ink(ctx, '#2a1606', 1.8 * (2));
      if (!low) {
        ctx.save(); ctx.clip();
        TEX(ctx, 'metal', 0.75, bxx - 8, byy - 8, 17, 19);
        ctx.fillStyle = 'rgba(255,252,236,.4)'; ctx.fillRect(bxx - 6.4, byy - 6, 2.2, 14.4);
        ctx.fillStyle = 'rgba(12,8,4,.35)'; ctx.fillRect(bxx + 3, byy - 8, 5, 19);
        ctx.restore();
      }
      for (const ry of [byy - 3.6, byy + 5.6]) { ctx.beginPath(); ctx.moveTo(bxx - 7.4, ry); ctx.lineTo(bxx + 7.4, ry); ctx.strokeStyle = '#2a1708'; ctx.lineWidth = 2.4; ctx.stroke(); ctx.strokeStyle = '#f0c25c'; ctx.lineWidth = 1.2; ctx.stroke(); }
      // 压力表
      pCirc(ctx, bxx, byy - 1.2, 3.5, 0, 0); ctx.fillStyle = '#f4ecd4'; ctx.fill(); ink(ctx, '#2a1708', 1.3);
      const na = -2.4 + Math.abs(Math.sin(time * 6 + S.id)) * 2.0;
      ctx.beginPath(); ctx.moveTo(bxx, byy - 1.2); ctx.lineTo(bxx + Math.cos(na) * 2.6, byy - 1.2 + Math.sin(na) * 2.6);
      ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 1; ctx.stroke();
      // 炉膛口 + 常驻火焰
      pRr(ctx, bxx - 4.2, byy + 7, 8.4, 4.6, 1.4); ctx.fillStyle = '#1c0e06'; ctx.fill(); ink(ctx, '#2a1606', 1.1);
      if (!low) {
        this._glowAt(ctx, '#ff8c42', bxx, byy + 9, 15, 0.45 + 0.1 * Math.sin(time * 7 + S.id));
        this._flame(ctx, bxx, byy + 10.6, 3.2, 6.4 + Math.sin(time * 10 + S.id) * 1.4, time * 9 + S.id, 0.95);
        const tt = (time + S.id * 0.37) % 1.3;
        if (tt < 0.6) {
          const k = tt / 0.6;
          const pa2 = ctx.globalAlpha;
          ctx.fillStyle = '#f0ebe0';
          ctx.globalAlpha = pa2 * 0.4 * (1 - k);
          pCirc(ctx, bxx + 6 + k * 5, byy - 9 - k * 15, 2.6 + k * 3.4); ctx.fill();
          ctx.globalAlpha = pa2;
        }
      }
    }

    // 开火残烟 + 烟圈（每发只 spawn 一次，走 Fx 池；lowFx 减量）
    {
      let tf = this._tFx.get(t.id);
      if (!tf) { tf = { fired: false }; this._tFx.set(t.id, tf); }
      if (t.cd > 0 && s >= 0 && s < 0.09) {
        if (!tf.fired) {
          tf.fired = true;
          const ang2 = aim + kick;
          const mxx = x - 2 + rock + Math.cos(ang2) * (bx0 + bw - rec);
          const myy = y - 12 + breath + Math.sin(ang2) * (bx0 + bw - rec);
          const nS = this.lowFx ? 1 : 3;
          for (let k = 0; k < nS; k++) {
            this._addFx({
              kind: 'smoke',
              x: mxx + (hash1(t.id + k * 3.1) - 0.5) * 6, y: myy + (hash1(t.id + k * 7.7) - 0.5) * 6,
              vx: Math.cos(ang2) * (26 + k * 10) + (hash1(t.id * 1.3 + k) - 0.5) * 18,
              vy: Math.sin(ang2) * (26 + k * 10) - 14 - k * 6, g: -14,
              r: 5 + k * 2.2, color: oil ? '#8a7a66' : '#b8b0a2',
              life: 0.5 + k * 0.12, max: 0.62,
            });
          }
          this._addFx({ kind: 'smokering', x: mxx + Math.cos(ang2) * 10, y: myy + Math.sin(ang2) * 10 - 4, vx: Math.cos(ang2) * 40, vy: Math.sin(ang2) * 40 - 8, g: 0, r0: 4, r1: 16, color: '216,208,192', life: 0.38, max: 0.38, rot: ang2 });
        }
      } else if (t.cd <= 0 || s > 0.3) tf.fired = false;
    }

    // 炮口焰（世界坐标，s<0.08）
    if (flash > 0) {
      const ang = aim + kick;
      const mx = x - 2 + rock + Math.cos(ang) * (bx0 + bw - rec);
      const my = y - 12 + breath + Math.sin(ang) * (bx0 + bw - rec);
      const fcol = oil ? '#ff8c42' : '#ffd54f';
      this._glowAt(ctx, fcol, mx, my, 20 * (0.6 + 0.4 * flash), 0.85 * flash);
      const pa3 = ctx.globalAlpha;
      ctx.globalAlpha = pa3 * flash;
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a2 = ang + k * Math.PI / 3 + 0.3;
        const len = (k % 2 ? 9 : 15) * (0.5 + 0.5 * flash);
        ctx.moveTo(mx + Math.cos(a2) * len, my + Math.sin(a2) * len);
        ctx.lineTo(mx + Math.cos(a2 + 1.57) * 2.5, my + Math.sin(a2 + 1.57) * 2.5);
        ctx.lineTo(mx + Math.cos(a2 - 1.57) * 2.5, my + Math.sin(a2 - 1.57) * 2.5);
        ctx.closePath();
      }
      ctx.fill();
      ctx.fillStyle = '#ff9d3c';
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a2 = ang + k * Math.PI / 3 + 0.55;
        const len = (k % 2 ? 5 : 9) * (0.5 + 0.5 * flash);
        ctx.moveTo(mx + Math.cos(a2) * len, my + Math.sin(a2) * len);
        ctx.lineTo(mx + Math.cos(a2 + 1.57) * 1.6, my + Math.sin(a2 + 1.57) * 1.6);
        ctx.lineTo(mx + Math.cos(a2 - 1.57) * 1.6, my + Math.sin(a2 - 1.57) * 1.6);
        ctx.closePath();
      }
      ctx.fill();
      ctx.globalAlpha = pa3;
      if (heavy) {
        ctx.globalAlpha = pa3 * 0.35 * flash;
        ctx.fillStyle = '#d8c9a8';
        pEll(ctx, x, y + 8, 24 + 8 * (1 - flash), 7, 0, 0, 0); ctx.fill();
        ctx.globalAlpha = pa3;
      }
    }
    // L3+ 石基墩
    if (tier >= 3) {
      const sgns = heavy ? [-1, 1] : [-1];
      for (const sgn of sgns) {
        const bx = sgn < 0 ? x - 21.4 : x + 19;
        pRr(ctx, bx - 3.4, y + 2, 8.4, 9.4, 2);
        ctx.fillStyle = F(ctx, low, K + 'st' + sgn, bx - 4, y + 2, bx + 4, y + 12, [0, '#f0ead8', 0.4, '#b3ab96', 1, '#5a5446'], '#b3ab96');
        ctx.fill();
        if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.7, bx - 5, y + 1, 10, 11); ctx.restore(); }
        ink(ctx, '#26221a', 1.7);
      }
    }
    // 分支旗：重炮红旗 / 油炮黑烟旗
    if (br) {
      const fx2 = x + (br === 'heavy' ? -17.4 : -16.4);
      ctx.beginPath(); ctx.moveTo(fx2, y - 8); ctx.lineTo(fx2, y - 30);
      ctx.strokeStyle = '#241408'; ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#8a5c30'; ctx.lineWidth = 1.3; ctx.stroke();
      orb(ctx, low, K + 'flagcap', fx2, y - 31.4, 2.1, '#fffbe0', '#ffd54f', '#a06a1c', '#3a2608', 1, 0.95);
      this._pennant(ctx, fx2, y - 30, 13, 7, br === 'heavy' ? '#c0392b' : '#5a4634', time, S.id + 0.8, false, 1);
      this._pennant(ctx, fx2, y - 22, 9, 4.6, br === 'heavy' ? '#ffd54f' : '#ff9d3c', time, S.id + 2.2, false, 1);
    }
  }

  // ---- T23 冰霜塔 / 冰川塔 / 暴雪塔（冰晶祭坛：切面冰棱 + 符文基座 + 霜雾） ----

  drawFrostTower(ctx, x, y, t, S) {
    const lv = S.level, br = S.branch, tm = S.time;
    const low = S.low, mo = S.motion;
    const K = 'fr' + S.id + ':';
    const pulse = 0.5 + 0.5 * Math.sin(tm * 2.4 + S.id);
    const fireK = S.fire ? Math.max(0, 1 - S.s / 0.35) : 0;
    const OUT = '#13293f';
    const c1 = br === 'glacier' ? '#9fe4ff' : br === 'blizzard' ? '#c3ccff' : '#a6e8fa';
    const c2 = br === 'glacier' ? '#45b0e4' : br === 'blizzard' ? '#7088e6' : '#4fb6e8';
    const c3 = br === 'glacier' ? '#1c6a98' : br === 'blizzard' ? '#334fa6' : '#26749f';
    const glowCol = br === 'glacier' ? '#7fe0ff' : br === 'blizzard' ? '#a9b8ff' : '#9fe8ff';

    // 切面冰晶：左亮面 / 右暗面 / 棱线高光 / 裂纹 / 外墨线
    const crystal = (cx, by, tipY, hw, key) => {
      const midY = by - (by - tipY) * 0.56;
      // 左亮面
      ctx.beginPath(); ctx.moveTo(cx, tipY); ctx.lineTo(cx - hw, midY); ctx.lineTo(cx - hw * 0.84, by); ctx.lineTo(cx, by); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + key + 'L', cx - hw, tipY, cx + hw * 0.2, by, [0, '#ffffff', 0.28, c1, 0.66, c2, 1, c3], c1);
      ctx.fill();
      // 右暗面
      ctx.beginPath(); ctx.moveTo(cx, tipY); ctx.lineTo(cx + hw, midY); ctx.lineTo(cx + hw * 0.84, by); ctx.lineTo(cx, by); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + key + 'R', cx - hw * 0.2, tipY, cx + hw, by, [0, c2, 0.46, c3, 0.82, lit(c3, -0.32), 1, lit(c3, -0.55)], c3);
      ctx.fill();
      ink(ctx, OUT, 1.8 * (2.1));
      if (!low) {
        ctx.save();
        ctx.beginPath(); ctx.moveTo(cx, tipY); ctx.lineTo(cx - hw, midY); ctx.lineTo(cx - hw * 0.84, by); ctx.lineTo(cx + hw * 0.84, by); ctx.lineTo(cx + hw, midY); ctx.closePath();
        ctx.clip();
        TEX(ctx, 'ice', 0.85, cx - hw, tipY, hw * 2, by - tipY);
        // 中脊受光棱线（白）与右脊暗线
        ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(cx, tipY + 2.4); ctx.lineTo(cx - hw * 0.06, midY); ctx.lineTo(cx + hw * 0.04, by - 1); ctx.stroke();
        ctx.strokeStyle = 'rgba(10,40,66,.55)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(cx + 0.6, tipY + 3); ctx.lineTo(cx + 0.2, midY); ctx.lineTo(cx + 0.8, by - 1); ctx.stroke();
        // 横向裂面
        ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(cx - hw * 0.6, midY + 2); ctx.lineTo(cx - hw * 0.1, midY - 1.4); ctx.lineTo(cx + hw * 0.3, midY + 1.6); ctx.stroke();
        ctx.strokeStyle = 'rgba(12,44,72,.45)';
        ctx.beginPath(); ctx.moveTo(cx - hw * 0.4, by - 4); ctx.lineTo(cx - hw * 0.05, by - 6.4); ctx.stroke();
        // 左缘冷反光
        ctx.fillStyle = 'rgba(255,255,255,.4)';
        ctx.beginPath(); ctx.moveTo(cx, tipY + 3); ctx.lineTo(cx - hw * 0.78, midY + 2); ctx.lineTo(cx - hw * 0.66, midY + 4.4); ctx.lineTo(cx - 0.6, tipY + 6); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      // 尖端霜光
      if (!low) { pCirc(ctx, cx, tipY + 2.6, 1.1); ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fill(); }
    };

    // —— 1. 冰霜祭坛基座（雪堆 + 冰砖座 + 符文）——
    pEll(ctx, x, y + 12.4, 24.5, 7.4, 0, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'snow', x - 24, y + 5, x + 24, y + 20, [0, '#ffffff', 0.45, '#dceefb', 1, '#9cc0dc'], '#dceefb');
    ctx.fill();
    ink(ctx, 'rgba(40,82,116,.65)', 1.6);
    pRr(ctx, x - 16.4, y + 2.4, 32.8, 9.6, 3);
    ctx.fillStyle = F(ctx, low, K + 'ped', x - 16.4, y + 2, x + 16.4, y + 12, [0, '#ffffff', 0.26, '#d4f0ff', 0.58, '#7cc8ee', 0.84, '#3a8ab8', 1, '#1e5880'], '#8fd4f2');
    ctx.fill();
    ink(ctx, OUT, 1.8 * (2.1));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'ice', 0.9, x - 17, y + 2, 34, 11);
      ctx.fillStyle = 'rgba(14,46,74,.28)'; ctx.fillRect(x - 16, y + 9.4, 33, 3);
      // 冰裂纹
      ctx.strokeStyle = 'rgba(16,52,82,.6)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(x + 9.4, y + 3); ctx.lineTo(x + 7.4, y + 6.4); ctx.lineTo(x + 9.8, y + 8.6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 11.4, y + 4); ctx.lineTo(x - 9.4, y + 7); ctx.stroke();
      ctx.restore();
    }
    if (!low) {
      // 符文环（冰蓝发光刻纹）
      ctx.strokeStyle = 'rgba(200,246,255,.9)'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.ellipse(x, y + 7.4, 9.4, 2.8, 0, 0, TAU); ctx.stroke();
      for (let k = 0; k < 4; k++) {
        const a = k * TAU / 4 + tm * 0.4 + S.id;
        const rx2 = x + Math.cos(a) * 9.4, ry2 = y + 7.4 + Math.sin(a) * 2.8;
        ctx.beginPath(); ctx.moveTo(rx2 - 1.2, ry2 + 1); ctx.lineTo(rx2, ry2 - 1.6); ctx.lineTo(rx2 + 1.2, ry2 + 1); ctx.stroke();
      }
      this._glowAt(ctx, glowCol, x, y + 7.4, 15, 0.3 + 0.12 * pulse);
      // 冰凌垂挂（基座前缘 3 支）
      for (const sgn of [-1, 0, 1]) {
        const ix = x + sgn * 9.4, ih = 4.4 + (sgn === 0 ? 1.6 : 0) + Math.abs(sgn) * 0.4;
        ctx.beginPath(); ctx.moveTo(ix - 1.3, y + 11.4); ctx.lineTo(ix + 1.3, y + 11.4); ctx.lineTo(ix + 0.2, y + 11.4 + ih); ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'ici' + sgn, ix, y + 11, ix + 1, y + 18, [0, '#ffffff', 0.5, '#a8e4fa', 1, '#3f8ab8'], '#a8e4fa');
        ctx.fill(); ink(ctx, OUT, 1.1);
      }
    }

    // —— 2. 冰晶群（等级/分支形态差异化，后层先画）——
    if (br === 'glacier') {
      // 冰川塔：不对称冰刃簇（左高刃 + 中柱 + 右斜刃 + 外小刃）
      crystal(x - 15.4, y + 5, y - 20, 5, 'gl'); 
      crystal(x + 15.4, y + 5, y - 30, 6.4, 'gr');
      crystal(x + 5.4, y + 5, y - 46, 9.2, 'gm');
      crystal(x - 5.6, y + 5, y - 58, 11, 'gc');
      // 环绕冰晶碎片（3 枚，绕塔顶旋转）
      if (!low) {
        for (let k = 0; k < 3; k++) {
          const a = tm * 1.1 + k * 2.094;
          const px = x + Math.cos(a) * 24, py = y - 30 + Math.sin(a) * 8;
          ctx.save(); ctx.translate(px, py); ctx.rotate(a + 0.5);
          pPoly(ctx, [0, -6, 2.8, 0, 0, 6, -2.8, 0]);
          ctx.fillStyle = LG(ctx, K + 'shake', -3, 0, 3, 0, [0, '#ffffff', 0.4, c1, 0.8, c2, 1, c3]);
          ctx.fill(); ink(ctx, OUT, 1.4);
          ctx.restore();
        }
      }
      this._glowAt(ctx, glowCol, x - 4, y - 30, 26, 0.3 + 0.12 * pulse);
    } else if (br === 'blizzard') {
      // 暴雪塔：对称高晶 + 侧晶 + 顶部霜环 + 环绕碎片 6 枚
      crystal(x - 11, y + 5, y - 38, 6.6, 'bl');
      crystal(x + 11, y + 5, y - 38, 6.6, 'br');
      crystal(x, y + 5, y - 56, 9.4, 'bc');
      if (!low) {
        ctx.save();
        ctx.translate(x, y - 48); ctx.rotate(tm * 0.7);
        ctx.strokeStyle = 'rgba(210,226,255,.85)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.ellipse(0, 0, 20, 7.4, 0, 0, TAU); ctx.stroke();
        for (let k = 0; k < 6; k++) {
          ctx.rotate(Math.PI / 3);
          pPoly(ctx, [0, -5.6, 2.4, 0, 0, 5.6, -2.4, 0]);
          ctx.fillStyle = LG(ctx, K + 'bshard', -2.4, 0, 2.4, 0, [0, '#ffffff', 0.42, c1, 0.82, c2, 1, c3]);
          ctx.fill(); ink(ctx, OUT, 1.2);
          ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(18, 0);
          ctx.strokeStyle = 'rgba(210,226,255,.6)'; ctx.lineWidth = 1.2; ctx.stroke();
        }
        ctx.restore();
      }
      this._glowAt(ctx, glowCol, x, y - 46, 28, 0.32 + 0.12 * pulse);
    } else {
      if (lv === 1) {
        crystal(x - 8.4, y + 4.4, y - 11, 4.4, 's1');
        crystal(x + 8.4, y + 4.4, y - 11, 4.4, 's2');
        crystal(x, y + 4.4, y - 24, 8.6, 'c');
      } else if (lv === 2) {
        crystal(x - 9.8, y + 4.4, y - 21, 6, 's1');
        crystal(x + 9.8, y + 4.4, y - 21, 6, 's2');
        crystal(x, y + 4.4, y - 39, 9.6, 'c');
      } else {
        crystal(x - 17, y + 4.4, y - 13, 4, 'o1');
        crystal(x + 17, y + 4.4, y - 13, 4, 'o2');
        crystal(x - 10.4, y + 4.4, y - 30, 7, 's1');
        crystal(x + 10.4, y + 4.4, y - 30, 7, 's2');
        crystal(x, y + 4.4, y - 53, 10.6, 'c');
      }
      this._glowAt(ctx, glowCol, x, y - 30, 18 + 4 * pulse + 8 * fireK, 0.22 + 0.1 * pulse + 0.5 * fireK);
    }
    // 晶簇根雪（覆盖底部接缝）
    if (!low) {
      for (const sgn of [-1, 1]) {
        pEll(ctx, x + sgn * 7.4, y + 4.2, 4.4, 2, 0, 0, 0);
        ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fill();
        ctx.strokeStyle = 'rgba(40,82,116,.35)'; ctx.lineWidth = 0.9; ctx.stroke();
      }
    }

    // —— 3. 故事细节：冻在冰里的箭 + 冰封小幡 + 飘雪 ——
    if (!low) {
      // 斜插冰箭（箭杆 + 铁镞 + 红羽，半埋）
      ctx.save();
      ctx.translate(x + 11.4, y - 4.4); ctx.rotate(0.42);
      ctx.strokeStyle = '#3a2a14'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(6, 0); ctx.stroke();
      ctx.strokeStyle = '#b98552'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = '#dfe8f5'; pPoly(ctx, [6, -2, 10.4, 0, 6, 2]); ctx.fill(); ink(ctx, OUT, 1);
      ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-6.4, 0); ctx.lineTo(-8.8, -2.2); ctx.moveTo(-6.4, 0); ctx.lineTo(-8.8, 2.2); ctx.stroke();
      ctx.restore();
      // 冻住的蓝白小旗（硬挺）
      const fy0 = y - (lv >= 3 || br ? 40 : 28);
      ctx.beginPath(); ctx.moveTo(x - 14.6, y + 4); ctx.lineTo(x - 14.6, fy0);
      ctx.strokeStyle = '#1c3448'; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#7a98b0'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 14.6, fy0); ctx.lineTo(x - 4.6, fy0 + 1.4); ctx.lineTo(x - 7.4, fy0 + 4.6); ctx.lineTo(x - 4.8, fy0 + 7.6); ctx.lineTo(x - 14.6, fy0 + 6.6); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'frzfl', x - 15, fy0, x - 5, fy0 + 8, [0, '#e8f6ff', 0.45, '#9fd0f0', 1, '#3f78a8'], '#9fd0f0');
      ctx.fill(); ink(ctx, OUT, 1.4);
      // 飘雪（3 粒缓慢降）
      for (let k = 0; k < 3; k++) {
        const u = (tm * 0.22 + k * 0.33 + S.id * 0.13) % 1;
        ctx.fillStyle = 'rgba(255,255,255,' + (0.7 * (1 - u)).toFixed(2) + ')';
        pCirc(ctx, x + Math.sin(u * 7 + k * 2.4 + S.id) * 15, y - 44 + u * 46, 1.1); ctx.fill();
      }
    }

    // —— 4. 蓄势（S.ant）：冰晶聚拢旋转光点；开火（fireK）：扩散霜环 ——
    if (S.ant > 0.02 && !low) {
      const kk = S.ant;
      for (let k2 = 0; k2 < 4; k2++) {
        const a2 = tm * (5 + 9 * kk) + k2 * TAU / 4;
        const rr2 = 26 - 15 * kk;
        const px2 = x + Math.cos(a2) * rr2, py2 = y - 30 + Math.sin(a2) * rr2 * 0.45;
        const pa2 = ctx.globalAlpha;
        ctx.globalAlpha = pa2 * 0.8;
        pPoly(ctx, [px2, py2 - 3, px2 + 2, py2, px2, py2 + 3, px2 - 2, py2]);
        ctx.fillStyle = '#e6fbff'; ctx.fill();
        ctx.globalAlpha = pa2;
      }
    }
    if (fireK > 0 && !low) {
      const pa3 = ctx.globalAlpha;
      ctx.globalAlpha = pa3 * fireK * 0.8;
      ctx.strokeStyle = '#d8f6ff'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(x, y - 30, 16 + (1 - fireK) * 22, 0, TAU); ctx.stroke();
      ctx.globalAlpha = pa3 * fireK * 0.45;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(x, y - 30, 9 + (1 - fireK) * 14, 0, TAU); ctx.stroke();
      ctx.globalAlpha = pa3;
    }
  }

  // ---- T23 特斯拉电塔（铜线圈塔：线圈环 + 绝缘子 + 电极球 + 电弧） ----

  drawTeslaTower(ctx, x, y, t, S) {
    const lv = S.level, br = S.branch, tm = S.time;
    const low = S.low, mo = S.motion;
    const K = 'te' + S.id + ':';
    const pulse = 0.5 + 0.5 * Math.sin(tm * 6 + S.id);
    const fireK = S.fire ? Math.max(0, 1 - S.s / 0.4) : 0;
    const orbCol = br === 'storm' ? '#b9a6ff' : br === 'overload' ? '#ffd54f' : '#ffe066';
    const CP = br === 'storm'
      ? ['#efe8ff', '#c3b0ff', '#8a6ade', '#4a32a0', '#1e124e']
      : br === 'overload'
        ? ['#fff0c0', '#ffcc58', '#d0902e', '#7e4c12', '#301c04']
        : ['#ffeac4', '#e6aa66', '#b87333', '#6e3e16', '#2e1806'];
    const BRN = '#241408';
    const topY = lv === 1 ? y - 30 : lv === 2 ? y - 40 : y - 48;

    // 电弧绘制（带光晕的抖动折线）
    const bolt = (x0, y0, x1, y1, seed, w, col) => {
      const n = 5;
      ctx.beginPath(); ctx.moveTo(x0, y0);
      for (let i = 1; i < n; i++) {
        const u = i / n;
        const jx = (hash1(seed + i * 3.7) - 0.5) * 7, jy = (hash1(seed + i * 7.1 + 2) - 0.5) * 7;
        ctx.lineTo(x0 + (x1 - x0) * u + jx, y0 + (y1 - y0) * u + jy);
      }
      ctx.lineTo(x1, y1);
      ctx.strokeStyle = 'rgba(120,90,30,.45)'; ctx.lineWidth = w + 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(0.8, w * 0.42); ctx.stroke();
    };

    // —— 1. 石基座 + 黄铜接地板（铭文 + 铆钉）——
    pRr(ctx, x - 21, y + 2.2, 42, 10.6, 2.8);
    ctx.fillStyle = F(ctx, low, K + 'pod', x - 21, y + 2, x + 21, y + 13, [0, '#f2ecda', 0.34, '#c2baa4', 0.72, '#8a8270', 1, '#484234'], '#b3ab96');
    ctx.fill();
    ink(ctx, '#1e1a12', 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'brick', 0.85, x - 22, y + 2, 44, 12);
      ctx.fillStyle = 'rgba(16,12,8,.3)'; ctx.fillRect(x - 21, y + 10.4, 42, 2.6);
      ctx.restore();
    }
    if (!low) { ctx.strokeStyle = 'rgba(255,248,226,.55)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(x - 19, y + 3.8); ctx.lineTo(x + 16, y + 3.8); ctx.stroke(); }
    // 黄铜接地板（中嵌）
    pRr(ctx, x - 15.4, y + 5, 30.8, 5.4, 1.6);
    ctx.fillStyle = F(ctx, low, K + 'brass', x - 15.4, y + 5, x + 15.4, y + 10.4, [0, CP[0], 0.3, CP[1], 0.62, CP[2], 0.86, CP[3], 1, CP[4]], CP[2]);
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.7, x - 16, y + 4, 32, 7); ctx.restore(); }
    ink(ctx, BRN, 1.6);
    if (!low) {
      ctx.strokeStyle = 'rgba(60,34,8,.7)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(x - 7.4, y + 7.6); ctx.lineTo(x - 3.4, y + 6.4); ctx.lineTo(x, y + 8); ctx.lineTo(x + 3.4, y + 6.4); ctx.lineTo(x + 7.4, y + 7.8); ctx.stroke();
      for (const dx of [-13, -9.4, 9.4, 13]) { pCirc(ctx, x + dx, y + 7.7, 0.8); ctx.fillStyle = '#fff3c0'; ctx.fill(); ink(ctx, BRN, 0.6); }
    }

    // —— 2. 支柱（铁柱 + 木芯 + 箍环）——
    const colTop = topY + 3;
    pRr(ctx, x - 5.4, colTop, 10.8, y + 4 - colTop, 2);
    ctx.fillStyle = F(ctx, low, K + 'col', x - 5.4, 0, x + 5.4, 0, [0, '#7a5a3a', 0.4, '#5a4026', 0.8, '#35240f', 1, '#1a1006'], '#5a4026');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'wood', 0.85, x - 6, colTop, 12, y + 4 - colTop); ctx.restore(); }
    ink(ctx, BRN, 2);
    for (const ry of [y - 2, y - 14, y - 26]) {
      if (ry < colTop + 2) continue;
      pRr(ctx, x - 6.2, ry, 12.4, 3, 1.2);
      ctx.fillStyle = F(ctx, low, K + 'ironband', -6, -1.5, 6, 1.5, [0, '#d2dcea', 0.45, '#6a788c', 1, '#1a222e'], '#6a788c');
      ctx.fill(); ink(ctx, '#10161f', 1.1);
      if (!low) { pCirc(ctx, x - 3.4, ry + 1.5, 0.55); ctx.fillStyle = '#eef3fa'; ctx.fill(); pCirc(ctx, x + 3.4, ry + 1.5, 0.55); ctx.fill(); }
    }

    // —— 3. 铜线圈（等级递进 1/2/3 圈；每圈：金属渐变 + 缠绕线 + 绝缘子端头）——
    const coils = lv >= 3 ? 3 : lv;
    for (let k = 0; k < coils; k++) {
      const cy = y - 9 - k * 9;
      const hw = 17 - k * 1.2;
      // 端头绝缘子（瓷瓶：上下瓷盘）
      for (const sgn of [-1, 1]) {
        for (let d = 0; d < 2; d++) {
          pEll(ctx, x + sgn * (hw - 1.4), cy - 1.4 + d * 2.8, 3, 1.7, 0, 0, 0);
          ctx.fillStyle = F(ctx, low, K + 'ins', -3, -1.6, 3, 1.6, [0, '#ffffff', 0.45, '#dfe6ee', 0.85, '#9aa8bc', 1, '#5a6678'], '#dfe6ee');
          ctx.fill(); ink(ctx, '#2a3444', 1);
        }
      }
      // 线圈主体（粗圆环：竖向渐变铜色）
      pRr(ctx, x - hw, cy - 3.8, hw * 2, 7.6, 3.8);
      ctx.fillStyle = F(ctx, low, K + 'coil' + k, 0, cy - 4, 0, cy + 4, [0, CP[0], 0.22, CP[1], 0.5, CP[2], 0.8, CP[3], 1, CP[4]], CP[2]);
      ctx.fill();
      ink(ctx, BRN, 1.8 * (2));
      if (!low) {
        ctx.save(); ctx.clip();
        TEX(ctx, 'metal', 0.8, x - hw, cy - 5, hw * 2, 10);
        // 绕线（密排弧线）
        ctx.strokeStyle = 'rgba(44,22,6,.62)'; ctx.lineWidth = 1.1;
        for (let xx = x - hw + 4.4; xx < x + hw - 2; xx += 3.4) {
          ctx.beginPath(); ctx.moveTo(xx, cy - 3.8); ctx.quadraticCurveTo(xx + 1.5, cy, xx, cy + 3.8); ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(255,246,214,.4)'; ctx.lineWidth = 0.9;
        for (let xx = x - hw + 4.6; xx < x + hw - 3; xx += 3.4) {
          ctx.beginPath(); ctx.moveTo(xx, cy - 3.8); ctx.quadraticCurveTo(xx + 1.5, cy, xx, cy - 1.4); ctx.stroke();
        }
        // 顶部强反光带 + 底部暗带
        ctx.fillStyle = 'rgba(255,250,232,.55)';
        ctx.beginPath(); ctx.ellipse(x - hw * 0.28, cy - 2.2, hw * 0.42, 1.1, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(16,8,2,.34)'; ctx.fillRect(x - hw, cy + 2.6, hw * 2, 1.6);
        ctx.restore();
      }
    }

    // —— 4. 顶部横担 + 电极 + 中心球 ——
    pRr(ctx, x - 14.6, topY - 0.4, 29.2, 4.6, 2);
    ctx.fillStyle = F(ctx, low, K + 'arm', 0, topY - 0.6, 0, topY + 4.4, [0, '#dbe5f2', 0.35, '#8a98ac', 0.72, '#4a5668', 1, '#1a222e'], br === 'storm' ? '#8a6ade' : br === 'overload' ? '#d0902e' : '#74808f');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.7, x - 15, topY - 1, 30, 6); ctx.restore(); }
    ink(ctx, '#10161f', 1.9);
    // 电极球（左右）
    for (const sgn of [-1, 1]) {
      const ex = x + sgn * 12.6, ey = topY + 1.8;
      orb(ctx, low, K + 'elec' + sgn, ex, ey, 3.4, '#fff8d8', '#ffd98a', '#8a5a20', '#2a1606', 1.5, 0.98);
      if (!low) {
        this._glowAt(ctx, orbCol, ex, ey, 9 + 2 * pulse + 5 * fireK, 0.35 + 0.2 * pulse);
        pCirc(ctx, ex - 1.1, ey - 1.2, 0.9); ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fill();
      }
    }
    // 中心立柱 + 顶部球
    pRr(ctx, x - 1.8, topY - 9, 3.6, 10, 1.4);
    ctx.fillStyle = F(ctx, low, K + 'mast', 0, topY - 9, 0, topY + 1, [0, '#ffe9b8', 0.4, '#c08a48', 1, '#4a2c10'], CP[2]);
    ctx.fill(); ink(ctx, BRN, 1.4);
    const oy = topY - 12;
    const orbR = br === 'overload' ? 8.6 : br === 'storm' ? 7.8 : 6.6 + (lv >= 3 ? 0.8 : 0);
    if (!low) this._glowAt(ctx, orbCol, x, oy, 13 + 3 * pulse + 14 * fireK, 0.3 + 0.12 * pulse + 0.5 * fireK);
    ctx.save();
    ctx.translate(x, oy);
    orb(ctx, low, K + 'orb', 0, 0, orbR, '#fffbe6', orbCol, br === 'storm' ? '#3a2488' : '#8a3a10', BRN, 1.7);
    if (!low) {
      // 球内电弧纹 + 环
      pCirc(ctx, -orbR * 0.26, -orbR * 0.3, orbR * 0.4);
      ctx.fillStyle = RG(ctx, K + 'orbb', 0, 0, 0, orbR * 0.9, [0, 'rgba(255,255,255,.95)', 0.5, 'rgba(255,255,255,.3)', 1, 'rgba(255,255,255,0)']);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-orbR * 0.5, -1); ctx.lineTo(-orbR * 0.16, -orbR * 0.34); ctx.lineTo(orbR * 0.16, orbR * 0.1); ctx.lineTo(orbR * 0.5, -orbR * 0.14); ctx.stroke();
      ctx.strokeStyle = 'rgba(120,80,20,.4)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.ellipse(0, 0, orbR * 0.92, orbR * 0.3, -0.5, 0, TAU); ctx.stroke();
      spec(ctx, -orbR * 0.36, -orbR * 0.42, orbR * 0.3, orbR * 0.16, -0.5, 0.95);
    }
    ctx.restore();

    // —— 5. 分支专属造型 ——
    if (br === 'storm') {
      // 三叉避雷针（紫电）
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const a of [-0.62, 0, 0.62]) {
        const len = a === 0 ? 17 : 13;
        const px = x + Math.sin(a) * len, py = oy - Math.cos(a) * len;
        ctx.beginPath(); ctx.moveTo(x + Math.sin(a) * 5, oy - 5); ctx.lineTo(x + Math.sin(a) * len * 0.6, oy - len * 0.62); ctx.lineTo(px, py);
        ctx.strokeStyle = '#2a1c56'; ctx.lineWidth = 3.2; ctx.stroke();
        ctx.strokeStyle = '#b9a6ff'; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.7; ctx.stroke();
        orb(ctx, low, K + 'prong' + a, px, py, 1.8, '#ffffff', '#e6dcff', '#6a4ec0', '#20104a', 1, 0.95);
      }
      if (!low) {
        const k = Math.floor(tm * 12);
        for (let i = 0; i < 2; i++) {
          const ax = x - 11 + hash1(S.id * 7 + i * 3 + k) * 22;
          const ay = oy - 6 - hash1(S.id * 3 + i + k * 1.7) * 12;
          bolt(x + (i ? 5 : -5) * 0.8, oy - 8, ax, ay, k * 1.7 + i * 9 + S.id, 1.6, '#e6dcff');
        }
      }
    } else if (br === 'overload') {
      // 重型压力表（跳针）+ 警示牌 + 大电极
      const gx = x, gy = y - 1.4;
      orb(ctx, low, K + 'gauge', gx, gy, 5.6, '#f4ecd4', '#cfc4a4', '#6a5e3e', '#241c0a', 2, 1.02);
      if (!low) {
        const na = -2.3 + (0.4 + 0.5 * Math.abs(Math.sin(tm * 5 + S.id))) * 1.9;
        ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 1.5; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + Math.cos(na) * 4.2, gy + Math.sin(na) * 4.2); ctx.stroke();
        pCirc(ctx, gx, gy, 1.2); ctx.fillStyle = '#3a2c14'; ctx.fill();
        ctx.strokeStyle = 'rgba(60,44,20,.7)'; ctx.lineWidth = 0.9;
        for (let k = 0; k < 5; k++) { const a = -2.7 + k * 0.6; ctx.beginPath(); ctx.moveTo(gx + Math.cos(a) * 3.6, gy + Math.sin(a) * 3.6); ctx.lineTo(gx + Math.cos(a) * 4.7, gy + Math.sin(a) * 4.7); ctx.stroke(); }
      }
      // 顶端金色闪电徽（三角警示）
      ctx.save(); ctx.translate(x, oy - 10.4);
      pPoly(ctx, [0, -6, 6.4, 5.4, -6.4, 5.4]);
      ctx.fillStyle = F(ctx, low, K + 'warn', -6, -6, 6, 5.4, [0, '#fff4b8', 0.45, '#ffcc58', 1, '#8a5a10'], '#ffcc58');
      ctx.fill(); ink(ctx, '#2e1a04', 1.5);
      ctx.fillStyle = '#3a2408'; pPoly(ctx, [0.6, -3.4, -2.2, 0.8, -0.4, 0.8, -1, 3.6, 2.4, -0.6, 0.5, -0.6]); ctx.fill();
      ctx.restore();
    } else if (lv >= 3) {
      // L3 金顶 + 双小旗
      pRr(ctx, x - 3.6, oy - orbR - 3.4, 7.2, 3.4, 1.4);
      ctx.fillStyle = F(ctx, low, K + 'cap', -3.6, -2, 3.6, 2, [0, '#fff6c8', 0.42, '#ffd54f', 1, '#8a5a14'], '#ffd54f');
      ctx.fill(); ink(ctx, '#3a2408', 1.2);
      for (const sgn of [-1, 1]) {
        this._pennant(ctx, x + sgn * 12.6 - (sgn < 0 ? 9 : 0), topY - 1, 10, 5.4, '#ffd54f', tm, S.id + sgn * 1.4, false, 1);
      }
    } else if (lv === 2) {
      this._pennant(ctx, x - 12.6 - 9, topY - 1, 9, 5, '#ffd54f', tm, S.id + 1.2, false, 1);
    }

    // —— 6. 电弧（蓄势 pre-arc / 开火 arcs）——
    if (S.ant > 0.1 && !low) {
      const nPre = S.ant > 0.6 ? 2 : 1;
      for (let k = 0; k < nPre; k++) {
        if (hash1(Math.floor(tm * 24) + S.id * 3 + k * 7) > 0.82 && k === 1) continue;
        const y0 = topY + 1 - k * 4;
        const sgn = k ? 1 : -1;
        bolt(x + sgn * 12.6, y0 - 2, x + (hash1(Math.floor(tm * 26) + k + S.id * 5) - 0.5) * 7, oy + 2, Math.floor(tm * 26) + k * 4 + S.id, 1.5 + 0.8 * S.ant, '#fff3a8');
      }
    }
    if (fireK > 0 && !low) {
      const fk = Math.floor(tm * 30);
      bolt(x - 12.6, topY + 1.6, x - 2, oy + 3, fk * 1.3 + S.id, 2.2, '#fff6b0');
      bolt(x + 12.6, topY + 1.6, x + 2, oy + 3, fk * 2.1 + S.id + 4, 2.2, '#fff6b0');
      bolt(x - 12.6, topY + 1.6, x + 12.6, topY + 1.6, fk * 3.3 + S.id + 7, 1.8, '#ffe066');
    }

    // 故事细节：线轴 + 焦痕（左下）
    if (!low) {
      pRr(ctx, x - 20.6, y + 4.4, 6.4, 6.4, 1.6);
      ctx.fillStyle = F(ctx, low, K + 'spool', -3, -3, 3, 3, [0, '#d9a468', 0.5, '#9a6636', 1, '#4a2c14'], '#9a6636');
      ctx.fill(); ink(ctx, BRN, 1.4);
      ctx.strokeStyle = '#c98a3c'; ctx.lineWidth = 1.3;
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(x - 20, y + 5.4 + k * 1.7); ctx.lineTo(x - 14.8, y + 5.8 + k * 1.7); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(30,20,10,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + 12.4, y + 4.4); ctx.lineTo(x + 15, y + 6.4); ctx.lineTo(x + 13.4, y + 8.8); ctx.stroke();
    }
  }

  // ---- T23 军旗塔 / 战鼓塔 / 圣光塔（石阶基座 + 旗杆长幡 + 侧柱石灯） ----

  drawSupportTower(ctx, x, y, t, S) {
    const lv = S.level, br = S.branch, tm = S.time;
    const low = S.low, mo = S.motion;
    const K = 'su' + S.id + ':';
    const flagCol = br === 'drum' ? '#c0392b' : br === 'radiance' ? '#ffd54f' : '#b8963e';
    const flagHi = br === 'drum' ? '#f07a5c' : br === 'radiance' ? '#fff6c8' : '#f0d488';
    const flagLo = br === 'drum' ? '#6e1a14' : br === 'radiance' ? '#c08a24' : '#6e5218';
    const flagInk = br === 'drum' ? '#3a0e0a' : '#3a2608';
    const poleH = lv === 1 ? 40 : lv === 2 ? 50 : 58;
    const STONE = ['#fffaf0', '#e2d9c2', '#b8ae94', '#7a725c', '#3e3a2e'];

    // —— 1. 侧柱（L3：双石柱方尖碑 + 金顶 + 小旗/晶石）——
    if (lv >= 3) {
      for (const sgn of [-1, 1]) {
        const px = x + sgn * 18.6, topS = y - 30;
        ctx.beginPath();
        ctx.moveTo(px - 4.4, y + 5); ctx.lineTo(px - 3.2, topS); ctx.lineTo(px + 3.2, topS); ctx.lineTo(px + 4.4, y + 5); ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'ob' + sgn, px - 4.6, 0, px + 4.6, 0, sgn < 0 ? [0, STONE[0], 0.34, STONE[1], 0.76, STONE[2], 1, STONE[3]] : [0, STONE[1], 0.4, STONE[2], 0.8, STONE[3], 1, STONE[4]], STONE[2]);
        ctx.fill();
        ink(ctx, '#221c12', 1.8 * (1.9));
        if (!low) {
          ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.8, px - 5, topS, 10, y + 6 - topS);
          ctx.fillStyle = 'rgba(30,24,12,.35)'; ctx.fillRect(px + 1.4, topS, 4, y + 6 - topS);
          ctx.restore();
        }
        // 刻纹竖槽 + 金环
        if (!low) { ctx.strokeStyle = 'rgba(60,48,26,.5)'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(px - 0.6, topS + 5); ctx.lineTo(px - 0.9, y + 1); ctx.stroke(); }
        pRr(ctx, px - 4.2, topS + 12, 8.4, 2.6, 1); ctx.fillStyle = '#e2b552'; ctx.fill(); ink(ctx, '#3a2408', 0.9);
        // 金尖顶
        pPoly(ctx, [px, topS - 8.4, px + 3.8, topS + 0.6, px - 3.8, topS + 0.6]);
        ctx.fillStyle = F(ctx, low, K + 'obcap' + sgn, px - 4, topS - 8.4, px + 4, topS + 0.6, [0, '#fff8cc', 0.4, '#ffd54f', 0.8, '#c08a24', 1, '#6e4a10'], '#ffd54f');
        ctx.fill(); ink(ctx, '#3a2408', 1.4);
        // 柱顶发光晶石 / 小旗
        orb(ctx, low, K + 'obcry' + sgn, px, topS - 10.4, 2.4, '#ffffff', br === 'radiance' ? '#fff3b0' : br === 'drum' ? '#ffb08a' : '#cfe8ff', '#5a6a8a', '#1c2636', 1.1, 0.98);
        if (!low) this._glowAt(ctx, br === 'radiance' ? '#ffe9a6' : '#ffd54f', px, topS - 10.4, 9, 0.4);
        this._pennant(ctx, px, topS - 15, 9, 5, flagCol, tm, S.id + sgn * 1.6 + 2, false, 1.25);
        ctx.beginPath(); ctx.moveTo(px, topS - 10); ctx.lineTo(px, topS - 16); ctx.strokeStyle = '#241408'; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.stroke();
      }
    }

    // —— 2. 石阶基座（两层圆台 + 错缝石 + 金饰带 + 刻文）——
    pRr(ctx, x - 23, y + 3.4, 46, 10.4, 3);
    ctx.fillStyle = F(ctx, low, K + 'pl1', 0, y + 3.4, 0, y + 14, [0, STONE[0], 0.3, STONE[1], 0.68, STONE[2], 0.9, STONE[3], 1, STONE[4]], STONE[2]);
    ctx.fill();
    ink(ctx, '#221c12', 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.85, x - 24, y + 3, 48, 12);
      ctx.fillStyle = 'rgba(20,16,8,.32)'; ctx.fillRect(x - 23, y + 11, 46, 2.8);
      ctx.fillStyle = 'rgba(255,250,236,.3)'; ctx.fillRect(x - 23, y + 3.6, 46, 1.8);
      ctx.restore();
    }
    pRr(ctx, x - 17.6, y - 3.4, 35.2, 8.4, 2.6);
    ctx.fillStyle = F(ctx, low, K + 'pl2', 0, y - 3.4, 0, y + 5, [0, STONE[0], 0.34, STONE[1], 0.72, STONE[2], 1, STONE[3]], STONE[2]);
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.7, x - 18, y - 4, 36, 10); ctx.restore(); }
    ink(ctx, '#221c12', 2.1);
    // 金饰带（基座腰线）
    ctx.beginPath(); ctx.moveTo(x - 15, y + 0.4); ctx.lineTo(x + 15, y + 0.4);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#3a2408'; ctx.lineWidth = 3.4; ctx.stroke();
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.9; ctx.stroke();
    if (!low) {
      ctx.strokeStyle = 'rgba(255,252,220,.9)'; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(x - 12, y - 0.2); ctx.lineTo(x + 2, y - 0.2); ctx.stroke();
      // 刻文（3 组短竖纹 + 圆点）
      ctx.strokeStyle = 'rgba(60,46,22,.6)'; ctx.lineWidth = 1;
      for (const dx of [-11.4, -8.4, 8.4, 11.4]) { ctx.beginPath(); ctx.moveTo(x + dx, y + 4); ctx.lineTo(x + dx, y + 8.6); ctx.stroke(); }
    }
    // 石灯（L2+：两侧小石灯：暖光 + 光晕）
    if (lv >= 2) {
      for (const sgn of [-1, 1]) {
        const lx = x + sgn * 12.4, ly = y + 4.6;
        pRr(ctx, lx - 2.6, ly - 4, 5.2, 7.4, 1.4);
        ctx.fillStyle = F(ctx, low, K + 'lan' + sgn, lx - 2.6, ly - 4, lx + 2.6, ly + 3.4, [0, STONE[1], 0.5, STONE[3], 1, STONE[4]], STONE[3]);
        ctx.fill(); ink(ctx, '#221c12', 1.3);
        pRr(ctx, lx - 1.6, ly - 2.4, 3.2, 4.4, 1);
        ctx.fillStyle = low ? '#ffd98a' : RG(ctx, K + 'lanw' + sgn, lx, ly - 0.4, 0.2, 3.4, [0, '#fffbe0', 0.5, '#ffd98a', 1, '#e08a30']);
        ctx.fill(); ink(ctx, '#3a2408', 1);
        if (!low) {
          this._glowAt(ctx, '#ffcf6b', lx, ly - 0.4, 10, 0.42 + 0.08 * Math.sin(tm * 4 + sgn + S.id));
          pPoly(ctx, [lx, ly - 5.6, lx + 3.6, ly - 3.6, lx - 3.6, ly - 3.6]); ctx.fillStyle = STONE[3]; ctx.fill(); ink(ctx, '#221c12', 1);
        }
      }
    }

    // —— 3. 旗杆（木杆：横向渐变 + 金螺旋带 + 铁箍 + 金顶球）——
    const poleTop = y - poleH;
    ctx.beginPath(); ctx.moveTo(x, y + 2); ctx.lineTo(x, poleTop);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#241408'; ctx.lineWidth = 5.6; ctx.stroke();
    ctx.strokeStyle = '#a06c3a'; ctx.lineWidth = 3.6; ctx.stroke();
    if (!low) {
      ctx.strokeStyle = 'rgba(255,226,170,.7)'; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(x - 1.1, y + 1); ctx.lineTo(x - 1.1, poleTop + 1); ctx.stroke();
      // 金螺旋带
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.5;
      for (let k = 0; k < 5; k++) {
        const yy = y - 5 - k * 8.4;
        if (yy < poleTop + 4) break;
        ctx.beginPath(); ctx.moveTo(x - 2.4, yy); ctx.lineTo(x + 2.4, yy - 3.2); ctx.stroke();
      }
    }
    // 金顶球 + 光晕
    if (!low) this._glowAt(ctx, br === 'radiance' ? '#fff3b0' : '#ffe08a', x, poleTop - 4, 12 + 2 * Math.sin(tm * 3 + S.id), 0.45);
    orb(ctx, low, K + 'toporb', x, poleTop - 3.6, 3.8, '#ffffff', '#ffe08a', '#b07a1e', '#3a2608', 1.5, 0.98);
    if (!low) spec(ctx, x - 1.2, poleTop - 4.9, 1.3, 0.7, -0.5, 0.95);

    // —— 4. 主长幡（布面渐变 + 布纹 + 飘动褶皱 + 金边 + 徽记）——
    const bw2 = lv === 1 ? 20 : lv === 2 ? 24 : 27;
    const bh2 = lv === 1 ? 14 : lv === 2 ? 16.5 : 18.5;
    const ty = poleTop + 3.4;
    const sw1 = Math.sin(tm * 3.2 + S.id) * 1.9 * mo, sw2 = Math.sin(tm * 3.2 + 1.3 + S.id) * 1.7 * mo;
    const fx0 = x + 1.6;
    ctx.beginPath();
    ctx.moveTo(fx0, ty);
    ctx.quadraticCurveTo(fx0 + bw2 * 0.5, ty - 1.8 + sw1 * 0.5, fx0 + bw2, ty + 0.8 + sw1);
    ctx.quadraticCurveTo(fx0 + bw2 + 3.4, ty + bh2 * 0.5 + sw2 * 0.6, fx0 + bw2 - 1.2, ty + bh2 + sw2);
    ctx.quadraticCurveTo(fx0 + bw2 * 0.5, ty + bh2 - 1.6 + sw1 * 0.5, fx0, ty + bh2);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'banner', fx0, ty, fx0 + bw2, ty + bh2, [0, flagHi, 0.32, flagCol, 0.72, flagLo, 1, flagInk], flagCol);
    ctx.fill();
    ink(ctx, flagInk, 1.8 * (2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'cloth', 0.8, fx0 - 1, ty - 2, bw2 + 5, bh2 + 4);
      // 飘动褶皱（暗 + 亮成对）
      const f1x = fx0 + bw2 * 0.34, f2x = fx0 + bw2 * 0.68;
      ctx.strokeStyle = 'rgba(40,22,8,.42)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(f1x, ty); ctx.quadraticCurveTo(f1x + 2 + sw1 * 0.4, ty + bh2 * 0.5, f1x - 1 + sw1 * 0.7, ty + bh2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(f2x, ty); ctx.quadraticCurveTo(f2x + 2.4 + sw1 * 0.6, ty + bh2 * 0.5, f2x + sw1 * 0.9, ty + bh2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,246,220,.42)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(f1x + 2.2, ty + 1); ctx.quadraticCurveTo(f1x + 4 + sw1 * 0.4, ty + bh2 * 0.5, f1x + 1.4 + sw1 * 0.7, ty + bh2 - 1); ctx.stroke();
      // 受光上沿 + 背光下沿
      ctx.fillStyle = 'rgba(255,250,232,.28)'; ctx.fillRect(fx0, ty, bw2 + 4, 2.2);
      ctx.fillStyle = 'rgba(30,14,4,.3)'; ctx.fillRect(fx0, ty + bh2 - 2.6, bw2 + 4, 3);
      ctx.restore();
    }
    // 金边下缘线 + 徽记
    if (!low) {
      ctx.strokeStyle = 'rgba(255,232,150,.9)'; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(fx0 + 1.4, ty + bh2 - 2.4); ctx.quadraticCurveTo(fx0 + bw2 * 0.5, ty + bh2 - 3.8 + sw1 * 0.5, fx0 + bw2 - 2.4, ty + bh2 - 2 + sw2); ctx.stroke();
    }
    const ex = fx0 + bw2 * 0.48, ey = ty + bh2 * 0.5;
    if (br === 'drum') {
      // 交叉鼓槌 + 鼓圈徽
      pCirc(ctx, ex, ey, 4.2); ctx.fillStyle = F(ctx, low, K + 'dem', ex - 4, ey - 4, ex + 4, ey + 4, [0, '#fff6e0', 0.55, '#f2d8a8', 1, '#a07a40'], '#f2d8a8'); ctx.fill();
      ink(ctx, '#5a2a10', 1.4);
      ctx.strokeStyle = '#7a1f18'; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(ex - 3, ey + 2.6); ctx.lineTo(ex + 3, ey - 2.6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ex + 3, ey + 2.6); ctx.lineTo(ex - 3, ey - 2.6); ctx.stroke();
      pCirc(ctx, ex - 3, ey + 2.6, 1); ctx.fillStyle = '#ffd54f'; ctx.fill();
      pCirc(ctx, ex + 3, ey + 2.6, 1); ctx.fillStyle = '#ffd54f'; ctx.fill();
    } else if (br === 'radiance') {
      // 金日轮徽（放射 8 芒）
      ctx.fillStyle = '#fff8d8'; pCirc(ctx, ex, ey, 2.6); ctx.fill(); ink(ctx, '#8a5a14', 1.1);
      ctx.strokeStyle = '#fff3b0'; ctx.lineWidth = 1.5; ctx.lineCap = 'round';
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4 + tm * 0.4;
        ctx.beginPath(); ctx.moveTo(ex + Math.cos(a) * 3.6, ey + Math.sin(a) * 3.6); ctx.lineTo(ex + Math.cos(a) * (k % 2 ? 5.4 : 6.6), ey + Math.sin(a) * (k % 2 ? 5.4 : 6.6)); ctx.stroke();
      }
    } else {
      // 五角星 + 圆环徽
      ctx.strokeStyle = 'rgba(70,46,10,.85)'; ctx.lineWidth = 1.2;
      pCirc(ctx, ex, ey, 6); ctx.stroke();
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath();
      for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5; const rr3 = k % 2 ? 2.3 : 5.2; const px = ex + Math.cos(a) * rr3, py = ey + Math.sin(a) * rr3; if (!k) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
      ctx.closePath(); ctx.fill(); ink(ctx, '#5a3a10', 1.2);
    }
    // 系旗环（杆上金箍 2 + 红绳）
    for (const hy of [ty + 0.6, ty + bh2 - 1.2]) {
      pRr(ctx, x - 3.2, hy - 1.5, 6.4, 3, 1.2);
      ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#3a2408', 1);
    }

    // 次级小幡（L2 下方第二幡 / L3 第三幡）
    if (lv === 2) this._pennant(ctx, x - 1, y - poleH + 20, 15, 8, br === 'drum' ? '#8a2a20' : '#ffd54f', tm, S.id + 1.7, false, 1.25);
    if (lv >= 3 && !br) {
      this._pennant(ctx, x - 1, y - poleH + 21, 16, 8.4, '#e2b552', tm, S.id + 1.7, false, 1.25);
      this._pennant(ctx, x - 1, y - poleH + 32, 11, 5.6, '#ffd54f', tm, S.id + 3.1, false, 1.2);
    }

    // —— 5. 分支：战鼓塔（大鼓）/ 圣光塔（日轮光环）——
    if (br === 'drum') {
      const dx = x + 8.4, dy = y + 6.4, dr = 9.4;
      orb(ctx, low, K + 'drum', dx, dy, dr, '#f0a070', '#b0502e', '#5a2012', '#240c06', 2, 1.02);
      if (!low) {
        ctx.save(); ctx.clip();
        TEX(ctx, 'wood', 0.85, dx - dr, dy - dr, dr * 2, dr * 2);
        // 鼓身弧面暗部 + 亮部
        ctx.fillStyle = 'rgba(20,8,4,.34)'; ctx.beginPath(); ctx.ellipse(dx + 4.4, dy + 1, dr * 0.8, dr * 1.1, 0.2, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,220,180,.22)'; ctx.beginPath(); ctx.ellipse(dx - 4.4, dy - 2, 3, dr * 0.8, 0.1, 0, TAU); ctx.fill();
        ctx.restore();
        // 鼓面（奶白皮面 + 中心磨痕 + 金钉）
        ctx.save(); ctx.translate(dx, dy - 0.6); ctx.rotate(-0.16);
        pEll(ctx, 0, 0, dr * 0.86, dr * 0.52, 0, 0, 0);
        ctx.fillStyle = RG(ctx, K + 'dskin', 0, 0, 0, dr, [0, '#fffaf0', 0.55, '#f0e0bc', 0.88, '#c9ae7c', 1, '#8a7046']); ctx.fill();
        ink(ctx, '#3a1c0c', 1.6);
        ctx.strokeStyle = 'rgba(140,104,52,.5)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(0, 0, dr * 0.5, dr * 0.3, 0, 0, TAU); ctx.stroke();
        // 波浪边红绳（鼓钉绳）
        ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.ellipse(0, 0, dr * 0.78, dr * 0.46, 0, 0, TAU); ctx.stroke();
        for (let k = 0; k < 10; k++) { const a = k * TAU / 10; pCirc(ctx, Math.cos(a) * dr * 0.78, Math.sin(a) * dr * 0.46, 0.85); ctx.fillStyle = '#ffd54f'; ctx.fill(); }
        ctx.restore();
      }
      // 鼓槌（交叉搁在鼓前，随节奏微动）
      const stick = Math.sin(tm * 2.2 + S.id) * 0.07 * mo;
      ctx.lineCap = 'round';
      for (const sgn of [-1, 1]) {
        ctx.save(); ctx.translate(dx + sgn * 1.6, dy + dr - 1.4); ctx.rotate(sgn * 0.5 + stick * sgn);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(sgn * 7.4, -5.4);
        ctx.strokeStyle = '#2a180a'; ctx.lineWidth = 2.8; ctx.stroke();
        ctx.strokeStyle = '#c08a52'; ctx.lineWidth = 1.4; ctx.stroke();
        orb(ctx, low, K + 'sticktip' + sgn, sgn * 7.8, -5.8, 2, '#fff6de', '#e8d3a8', '#8a7046', '#3a2208', 1.1);
        ctx.restore();
      }
      // 声波环（缓慢外扩，低特效省略）
      if (!low) {
        for (let k = 0; k < 2; k++) {
          const u = (tm * 0.6 + k * 0.5 + S.id * 0.13) % 1;
          const pa2 = ctx.globalAlpha;
          ctx.globalAlpha = pa2 * 0.4 * (1 - u);
          ctx.strokeStyle = '#ffb08a'; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.arc(dx, dy, dr + 3 + u * 13, -1.2, 1.2); ctx.stroke();
          ctx.globalAlpha = pa2;
        }
      }
    } else if (br === 'radiance') {
      // 圣光塔：顶部日轮光背 + 旋转金芒
      const hx2 = x, hy2 = poleTop - 3.6;
      if (!low) {
        ctx.save();
        ctx.translate(hx2, hy2);
        // 光背圆盘
        pCirc(ctx, 0, 0, 15.4);
        ctx.fillStyle = RG(ctx, K + 'halo', 0, 0, 0, 16, [0, 'rgba(255,250,214,.95)', 0.45, 'rgba(255,224,138,.6)', 0.8, 'rgba(255,200,100,.22)', 1, 'rgba(255,200,100,0)']);
        ctx.fill();
        // 旋转金芒 12 道
        ctx.rotate(tm * 0.5 + S.id);
        ctx.fillStyle = 'rgba(255,246,196,.85)';
        for (let k = 0; k < 12; k++) {
          ctx.rotate(TAU / 12);
          pPoly(ctx, [0, -5.2, 2.1, -8.6, 0, -15.8, -2.1, -8.6]); ctx.fill();
        }
        ctx.restore();
        this._glowAt(ctx, '#fff3b0', hx2, hy2, 26, 0.4);
      }
    }

    // 浮尘 / 光点 / 音符（低特效省略）
    if (!low) {
      const col = br === 'drum' ? '#ff9d6b' : br === 'radiance' ? '#ffe9a6' : '#ffd54f';
      for (let k = 0; k < 3; k++) {
        const ph = (tm * 0.7 + k / 3) % 1;
        const px = x + Math.sin(tm * 1.3 + k * 2.1) * 16 + (k - 1) * 9;
        const py = y - 14 - ph * 26;
        const pa2 = ctx.globalAlpha;
        ctx.globalAlpha = pa2 * (1 - ph) * 0.85;
        ctx.fillStyle = col;
        if (br === 'drum') {
          // 音符
          pEll(ctx, px, py, 1.8, 1.3, -0.4, 0, 0); ctx.fill();
          ctx.strokeStyle = col; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(px + 1.5, py - 0.4); ctx.lineTo(px + 1.5, py - 5.4); ctx.stroke();
        } else if (br === 'radiance') {
          ctx.beginPath();
          for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; const rr3 = i % 2 ? 0.9 : 2.2; const qx = px + Math.cos(a) * rr3, qy = py + Math.sin(a) * rr3; if (!i) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy); }
          ctx.closePath(); ctx.fill();
        } else {
          pCirc(ctx, px, py, 1.6); ctx.fill();
        }
        ctx.globalAlpha = pa2;
      }
    }
  }


  // T28：兵营士兵 / 援兵民兵 —— 视觉放大 SOLDIER_VIS× + 结构重绘（头盔/铠甲/盾徽/武器/表情）
  // kind: 'guard'（紧急增援·轻装民兵）| 'r1' 布甲兵 | 'r2' 皮甲兵 | 'r3' 链甲兵 | 'paladin' 圣骑士 | 'berserker' 狂战士
  // 局部空间：原点 = 脚底站位、面朝 +x；全部武器挥势沿用旧状态驱动（atkTimer 蓄势 wind / cd-atkTimer 命中前刺 sinceHit）
  drawSoldier(ctx, s, time) {
    const x = s.x * CELL, y = s.y * CELL;
    if (!s.alive) {
      // 阵亡待复活：虚线阵地圈 + 倒计时（纯视觉，与放大后体型匹配）
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = '#efe2c2'; ctx.lineWidth = 2.2; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.arc(x, y, 13, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = '#fff'; ctx.font = 'bold 15px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.ceil(Math.max(0, s.respawn))), x, y + 1);
      ctx.restore();
      return;
    }
    const b = s.tower ? s.tower.branch : 'guard';
    const kind = s.guard ? 'guard'
      : b === 'paladin' ? 'paladin'
      : b === 'berserker' ? 'berserker'
      : 'r' + Math.min(3, Math.max(1, s.tower ? s.tower.level : 1));
    let facing = 1, wind = 0, sinceHit = 9;
    const eng = s.engagedEnemy;
    if (eng && !eng.dead && !eng.leaked) {
      facing = Math.cos(Math.atan2(eng.y - s.y, eng.x - s.x)) >= 0 ? 1 : -1;
      if (s.atkTimer > 0) {
        if (s.atkTimer < 0.35) wind = clamp(1 - s.atkTimer / 0.35, 0, 1);
        const sh = s.cd - s.atkTimer;
        if (sh >= 0 && sh < 0.35) sinceHit = sh;
      }
    }
    const low = this.lowFx;
    const lunge = sinceHit < 0.35 ? 5 * Math.exp(-sinceHit / 0.07) : 0;
    const back = -2.4 * wind;
    // 步态：离位迎击/返回时迈步，驻守/对峙时轻微待机呼吸（按士兵 id 错开相位）
    const moving = !s.engagedEnemy && (Math.abs(s.x - s.homeX) + Math.abs(s.y - s.homeY) > 0.04);
    const wph = time * 11 + s.id * 1.9;
    const gait = moving ? Math.sin(wph) : Math.sin(time * 2.2 + s.id * 0.9) * 0.28;
    const bob = moving ? -Math.abs(Math.sin(wph)) * 0.9 : Math.sin(time * 2.4 + s.id) * 0.3;
    // 受击/牺牲瞬间的痛感强度（沿用 sinceHit 时间轴，不新增状态）
    const S = this._solS || (this._solS = {});
    S.low = low; S.wind = wind; S.hitK = sinceHit < 0.14 ? (1 - sinceHit / 0.14) * 0.75 : 0; S.flashA = 0; S.stun = false; S.cryK = 0;

    // 地面接触影（屏幕空间，不随缩放）
    ctx.fillStyle = 'rgba(20,30,20,.28)';
    ctx.beginPath(); ctx.ellipse(x, y + 9, 15.5, 5.4, 0, 0, TAU); ctx.fill();

    ctx.save();
    // —— 纯视觉放大：以脚底站位为锚点 SOLDIER_VIS×（判定/站位/碰撞不变）——
    ctx.translate(x + facing * (lunge * 0.55 + back), y + bob);
    ctx.scale(facing * SOLDIER_VIS, SOLDIER_VIS);
    this._drawSoldierSprite(ctx, kind, S, wind, sinceHit, gait, low);
    ctx.restore();

    // 血条（屏幕像素，置于脚下；略加宽匹配新体型）
    const pct = Math.max(0, Math.min(1, s.hp / s.maxHp));
    this.rr(ctx, x - 14, y + 17.5, 28, 5, 2.4);
    ctx.fillStyle = 'rgba(16,10,6,.68)'; ctx.fill();
    this.rr(ctx, x - 13, y + 18.5, 26 * pct, 3, 1.5);
    ctx.fillStyle = pct > 0.5 ? '#7ee07e' : pct > 0.25 ? '#f2c14e' : '#ef5350'; ctx.fill();
  }

  // 士兵贴图本体（局部单位；与敌人 _eXxx 同一套 T23 材质/墨线/受光体系）
  _drawSoldierSprite(ctx, kind, S, wind, sinceHit, gait, low) {
    const K = 'sol' + kind + ':';
    const INKC = '#2a1808';
    const guard = kind === 'guard', pal = kind === 'paladin', bers = kind === 'berserker';
    const lvl = kind === 'r1' ? 1 : kind === 'r2' ? 2 : kind === 'r3' ? 3 : 0;
    // 挥击相位：命中后 0.3s 内 sin 弧（0→1→0）驱动武器前劈
    const swing = sinceHit < 0.3 ? Math.sin(Math.min(1, sinceHit / 0.3) * Math.PI) : 0;

    // 1) 远侧重武器（画在躯干之后：圣骑士战锤 / 狂战士左手战斧）
    if (pal) this._solHammer(ctx, K + 'hm', -3.8, -8.2, -0.58 - wind * 0.8 + swing * 1.72, low);
    else if (bers) this._solAxe(ctx, K + 'axB', -5.2, -6.0, -0.66 - wind * 1.0 + swing * 1.6, low, '#d94b34');

    // 2) 双腿（随等级换护腿：布裤/皮护腿/铁护腿/白甲金靴/赤膊毛靴）
    const legCols = guard ? ['#c8b890', '#a8946c', '#5e4a2c', INKC]
      : lvl === 1 ? ['#b8a074', '#94805a', '#54442a', INKC]
      : lvl === 2 ? ['#a8946c', '#806c4c', '#48381e', INKC]
      : lvl === 3 ? ['#c6d0da', '#8e9aa6', '#4e5a66', INKC]
      : pal ? ['#ffffff', '#d2dce6', '#7e8c9a', INKC]
      : ['#e2a878', '#b87a4e', '#6a4026', INKC];
    const bootCol = guard ? '#6a4a28' : lvl === 1 ? '#523620' : lvl === 2 ? '#3e2c18' : lvl === 3 ? '#3c4450' : pal ? '#e0b458' : '#4a2e1c';
    eLegs(ctx, low, 9, K + 'leg', gait, legCols, { hipX: 0.36, hipY: -0.2, footY: 1.0, stride: 0.19, w: 0.21, boot: bootCol });

    // 3) 躯干（各兵种护甲基底）
    ctx.beginPath();
    ctx.moveTo(-6.8, -12.2);
    ctx.quadraticCurveTo(-9.2, -9.6, -7.8, -4.2);
    ctx.lineTo(-7.0, 2.6);
    ctx.quadraticCurveTo(-0.2, 5.6, 7.0, 2.6);
    ctx.lineTo(7.8, -4.2);
    ctx.quadraticCurveTo(9.2, -9.8, 6.2, -12.6);
    ctx.quadraticCurveTo(-0.2, -14.6, -6.8, -12.2);
    ctx.closePath();
    let tFill, tFlat, tTex;
    if (guard) { tFill = [0, '#e4a468', 0.36, '#b8703a', 0.72, '#8e5226', 1, '#5c3216']; tFlat = '#a8612e'; tTex = 'cloth'; }
    else if (lvl === 1) { tFill = [0, '#f6d79c', 0.34, '#d3a656', 0.7, '#a2762e', 1, '#624016']; tFlat = '#c89a4a'; tTex = 'cloth'; }
    else if (lvl === 2) { tFill = [0, '#d8ae72', 0.35, '#a8763c', 0.72, '#7c5226', 1, '#482c12']; tFlat = '#a8763c'; tTex = 'leather'; }
    else if (lvl === 3) { tFill = [0, '#f0f4f8', 0.3, '#c6d0da', 0.62, '#8a96a2', 0.86, '#66727e', 1, '#3e4852']; tFlat = '#9aa6b2'; tTex = 'mail'; }
    else if (pal) { tFill = [0, '#ffffff', 0.3, '#e4ebf2', 0.62, '#b4c0cc', 0.86, '#8896a4', 1, '#5a6674']; tFlat = '#dbe3ec'; tTex = 'metal'; }
    else { tFill = [0, '#ffe0b8', 0.35, '#e2a878', 0.7, '#b87a4e', 1, '#6a4026']; tFlat = '#d89a6a'; tTex = null; }
    ctx.fillStyle = F(ctx, low, K + 'torso', -8, -14, 8, 4, tFill, tFlat);
    ctx.fill(); ink(ctx, INKC, 1.9);
    ctx.save(); ctx.clip();
    if (!low) {
      if (tTex) TEX(ctx, tTex, 0.85, -9, -14, 18, 20);
      // 右半背光（统一左上光源）
      ctx.fillStyle = 'rgba(30,16,6,.26)';
      ctx.beginPath(); ctx.moveTo(2.2, -15); ctx.lineTo(10, -15); ctx.lineTo(10, 7); ctx.lineTo(3.2, 7); ctx.quadraticCurveTo(4.8, -4, 2.2, -15); ctx.closePath(); ctx.fill();
    }
    // 躯干细节（按兵种）
    if (guard) {
      // 斜襟麻绳（与蛮兵系的麻布短褐区分：短褐 + 皮帽 + 圆盾）
      ctx.beginPath(); ctx.moveTo(-2.2, -12.6); ctx.quadraticCurveTo(1.4, -7.4, 2.6, 0.4);
      ctx.strokeStyle = '#3e2410'; ctx.lineWidth = 1.4; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#ecd09a'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(-2.2, -12.6); ctx.quadraticCurveTo(1.4, -7.4, 2.6, 0.4); ctx.stroke();
      if (!low) {
        ctx.fillStyle = 'rgba(60,32,12,.26)'; ctx.fillRect(-8, 1.4, 16, 0.9);
      }
    } else if (lvl === 1) {
      // 绗缝棉甲：竖向缝线 + 皮革胸带（布甲布帽新兵）
      if (!low) {
        ctx.strokeStyle = 'rgba(76,48,16,.55)'; ctx.lineWidth = 0.85; ctx.lineCap = 'round';
        for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(i * 3.2 - 1.0, -13.6); ctx.lineTo(i * 3.0, 2.8); ctx.stroke(); }
        ctx.strokeStyle = 'rgba(255,240,200,.32)'; ctx.lineWidth = 0.7;
        for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(i * 3.2 - 0.4, -13.4); ctx.lineTo(i * 3.0 + 0.6, 2.6); ctx.stroke(); }
      }
      ctx.strokeStyle = '#4a2c12'; ctx.lineWidth = 2.0; ctx.beginPath(); ctx.moveTo(-6.6, -10.8); ctx.lineTo(6.8, -1.6); ctx.stroke();
      ctx.strokeStyle = '#c89858'; ctx.lineWidth = 1.0; ctx.beginPath(); ctx.moveTo(-6.6, -10.8); ctx.lineTo(6.8, -1.6); ctx.stroke();
    } else if (lvl === 2) {
      // 皮革鳞甲（四排鳞片 + 明暗鳞缘）
      if (!low) {
        ctx.strokeStyle = 'rgba(46,26,10,.62)'; ctx.lineWidth = 0.9;
        for (let r = 0; r < 5; r++) {
          const yy = -11.0 + r * 2.7;
          for (let c = -2; c <= 2; c++) {
            const xx = c * 3.1 + (r % 2 ? 1.5 : 0);
            ctx.beginPath(); ctx.arc(xx, yy, 1.55, 0.15, Math.PI - 0.15); ctx.stroke();
          }
        }
        ctx.strokeStyle = 'rgba(255,226,170,.35)'; ctx.lineWidth = 0.7;
        for (let r = 0; r < 5; r++) { const yy = -11.7 + r * 2.7; ctx.beginPath(); ctx.moveTo(-7.4, yy); ctx.lineTo(7.4, yy); ctx.stroke(); }
      }
    } else if (lvl === 3) {
      // 链甲外罩赭色罩袍 + 金日徽（精锐常备兵）
      ctx.fillStyle = low ? '#c89a4a' : LG(ctx, K + 'sur', -3, -14, 3, 4, [0, '#ffd98a', 0.4, '#d6a04a', 0.8, '#a06a22', 1, '#5e3c10']);
      ctx.beginPath(); ctx.moveTo(-1.6, -14.6); ctx.lineTo(5.4, -14.6); ctx.lineTo(5.8, 4.8); ctx.lineTo(-0.6, 4.8); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#3a2408'; ctx.lineWidth = 1.1; ctx.stroke();
      pCirc(ctx, 2.0, -6.4, 2.0); ctx.fillStyle = '#fff0b0'; ctx.fill(); ctx.strokeStyle = '#7a4e10'; ctx.lineWidth = 0.8; ctx.stroke();
      ctx.strokeStyle = '#ffe08a'; ctx.lineWidth = 0.9; ctx.lineCap = 'round';
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.beginPath(); ctx.moveTo(2.0 + Math.cos(a) * 2.5, -6.4 + Math.sin(a) * 2.5); ctx.lineTo(2.0 + Math.cos(a) * 3.6, -6.4 + Math.sin(a) * 3.6); ctx.stroke(); }
    } else if (pal) {
      // 白甲蓝罩袍 + 金边 + 金日徽（圣骑士团）
      ctx.fillStyle = low ? '#3c70b5' : LG(ctx, K + 'tab', -1.6, -14, 6.4, 5, [0, '#86b6f2', 0.35, '#3c70b5', 0.8, '#234c86', 1, '#12294e']);
      ctx.beginPath(); ctx.moveTo(-1.2, -14.8); ctx.lineTo(5.8, -14.8); ctx.lineTo(6.2, 5.2); ctx.lineTo(-0.2, 5.2); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#3a2608'; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.2; ctx.stroke();
      orb(ctx, low, K + 'sun', 2.4, -6.6, 2.0, '#fffbe0', '#ffd54f', '#b07c18', '#4a3008', 1.0);
      ctx.strokeStyle = '#ffe58a'; ctx.lineWidth = 1.0; ctx.lineCap = 'round';
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(2.4 + Math.cos(a) * 2.6, -6.6 + Math.sin(a) * 2.6); ctx.lineTo(2.4 + Math.cos(a) * 3.8, -6.6 + Math.sin(a) * 3.8); ctx.stroke(); }
      ctx.fillStyle = '#ffd54f'; ctx.fillRect(-8, -1.4, 16, 1.8);
      ctx.strokeStyle = '#7a5210'; ctx.lineWidth = 0.7; ctx.strokeRect(-8, -1.4, 16, 1.8);
    } else if (bers) {
      // 赤膊红战纹 + 斜挎皮带铁扣（狂战士营）
      ctx.strokeStyle = '#a33a2a'; ctx.lineWidth = 1.5; ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(-5.4 + i * 2.4, -9.8 + i * 0.6); ctx.lineTo(-4.0 + i * 2.4, -5.4 + i * 0.4); ctx.stroke(); }
      ctx.strokeStyle = '#3a2414'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(-7.4, -11.0); ctx.lineTo(7.2, -3.0); ctx.stroke();
      ctx.strokeStyle = '#b07a3c'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-7.4, -11.0); ctx.lineTo(7.2, -3.0); ctx.stroke();
      orb(ctx, low, K + 'buck', 0.2, -7.0, 1.7, '#f2f6fa', '#b6c0ca', '#5a6672', '#1e1408', 1.1);
    }
    ctx.restore();

    // 4) 毛皮披肩（狂战士） / 束腰皮带（其余）
    if (bers) {
      ctx.beginPath();
      ctx.moveTo(-9.4, -9.4); ctx.quadraticCurveTo(-9.2, -14.8, -2.0, -14.4);
      ctx.quadraticCurveTo(4.6, -15.4, 8.8, -10.8);
      ctx.quadraticCurveTo(4.2, -9.2, 0.0, -10.2); ctx.quadraticCurveTo(-4.8, -8.4, -9.4, -9.4);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'fur', -9, -15, 9, -9, [0, '#e0b888', 0.4, '#9a6e44', 0.78, '#6e4a2a', 1, '#3e2814'], '#8a5e3a');
      ctx.fill(); ink(ctx, '#2a1808', 1.7);
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'fur', 0.95, -10, -16, 20, 8); ctx.restore(); }
    } else {
      const beltCol = guard ? '#4a2e14' : lvl === 1 ? '#5a3a1a' : lvl === 2 ? '#3e2814' : lvl === 3 ? '#4a2e14' : '#ffd54f';
      this.rr(ctx, -7.7, -1.3, 15.4, 2.3, 0.9);
      ctx.fillStyle = beltCol; ctx.fill(); ink(ctx, '#221408', 1.3);
      this.rr(ctx, 0.8, -1.7, 2.9, 3.1, 0.8);
      ctx.fillStyle = pal ? '#fff2b0' : '#e8c15e'; ctx.fill(); ink(ctx, '#3a2608', 1.0);
    }

    // 5) 双肩甲 / 肩头（按兵种材质）
    this._solPauldron(ctx, low, K, -6.2, -11.3, 3.0, kind, lvl);
    this._solPauldron(ctx, low, K, 5.7, -11.5, 3.1, kind, lvl);
    if (bers) {
      // 肩头红战纹
      ctx.strokeStyle = '#a33a2a'; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-7.8, -11.2); ctx.lineTo(-4.8, -10.2); ctx.moveTo(4.2, -10.4); ctx.lineTo(7.4, -11.6); ctx.stroke();
    }

    // 6) 持矛（援兵 / 常规兵）：矛杆斜倚身前，蓄势后引、命中前刺
    if (guard || lvl) {
      const len = guard ? 21 : lvl === 1 ? 23 : lvl === 2 ? 26 : 30;
      const lw = guard ? 1.5 : lvl === 1 ? 1.7 : 2.0;
      const shaft = lvl === 3 ? '#5e6a76' : lvl === 2 ? '#7a5a36' : '#8a6238';
      const tassel = guard ? '#d9a23a' : lvl === 1 ? '#c89a4a' : lvl === 2 ? '#e8c15e' : '#ff9d3c';
      // 蓄势（wind）：矛尖后仰回收；命中（swing）：握点前送 + 矛尖前倾突刺
      const tilt = 0.12 - wind * 0.26 + swing * 0.56;
      const gx = 5.0 - wind * 1.4 + swing * 2.8, gy = 2.0;
      this._solSpear(ctx, K + 'sp', gx, gy, len, low, lw, shaft, tilt, tassel);
      // 握矛手（远手）
      orb(ctx, low, K + 'handF', gx - 0.4, gy - 2.0, 2.2, '#fff0d4', '#f0c99a', '#a8703f', INKC, 1.4);
    }

    // 6b) 狂战士近手战斧（身前挥舞：肩→肘→握点 + 月牙大斧）
    if (bers) {
      const ax = 8.0 + swing * 4.6 - wind * 1.2, ay = -3.6 + swing * 2.8 - wind * 1.6;
      ctx.lineCap = 'round';
      ctx.strokeStyle = INKC; ctx.lineWidth = 5.4;
      ctx.beginPath(); ctx.moveTo(5.2, -9.4); ctx.quadraticCurveTo(8.8, -6.6, ax, ay); ctx.stroke();
      ctx.strokeStyle = low ? '#d89a6a' : LG(ctx, K + 'armN', 4, -10, 10, -2, [0, '#ffe0b8', 0.5, '#d89a6a', 1, '#8a5632']);
      ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(5.2, -9.4); ctx.quadraticCurveTo(8.8, -6.6, ax, ay); ctx.stroke();
      // 红臂环
      ctx.strokeStyle = '#a33a2a'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(ax - 2.4, ay + 0.6); ctx.lineTo(ax - 1.0, ay + 3.0); ctx.stroke();
      this._solAxe(ctx, K + 'axF', ax, ay, 0.3 - wind * 1.25 + swing * 1.95, low, '#ff6a4a');
      orb(ctx, low, K + 'handN', ax, ay, 2.2, '#fff0d4', '#f0c99a', '#a8703f', INKC, 1.4);
    }

    // 7) 头部 + 面容 + 头盔（盔缨/羽饰/双角按兵种）
    this._solHead(ctx, kind, K, low, S);

    // 8) 近手持盾（盾兵：前臂 + 盾牌挡在身前，命中瞬间略前推）
    if (!bers) {
      ctx.lineCap = 'round';
      ctx.strokeStyle = INKC; ctx.lineWidth = 5.2;
      ctx.beginPath(); ctx.moveTo(5.2, -9.2); ctx.quadraticCurveTo(8.8, -7.6, 8.6, -4.2); ctx.stroke();
      ctx.strokeStyle = pal ? '#e4ebf2' : lvl === 3 ? '#b6c0ca' : lvl === 2 ? '#a8763c' : lvl === 1 ? '#c89a4a' : '#b8703a';
      ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(5.2, -9.2); ctx.quadraticCurveTo(8.8, -7.6, 8.6, -4.2); ctx.stroke();
      this._solShield(ctx, kind, K, low, swing * 1.8 + wind * 0.6);
    }
  }

  // 肩甲：按兵种材质（金 = 圣骑士 / 钢 = 链甲 / 皮 = 皮甲 / 布 = 布甲与援兵 / 裸肩 = 狂战士）
  _solPauldron(ctx, low, K, px, py, r, kind, lvl) {
    const INKC = '#2a1808';
    const kk = K + 'pd' + Math.round(px);
    if (kind === 'paladin') orb(ctx, low, kk, px, py, r + 0.5, '#fffbe0', '#ffd54f', '#a87818', INKC, 1.7, 0.84);
    else if (lvl === 3) {
      orb(ctx, low, kk, px, py, r + 0.2, '#ffffff', '#c2ccd6', '#66727e', INKC, 1.6, 0.84);
      spec(ctx, px - r * 0.3, py - r * 0.34, r * 0.5, r * 0.2, -0.4, low ? 0.3 : 0.7);
    } else if (lvl === 2) orb(ctx, low, kk, px, py, r, '#e2b878', '#a8763c', '#5a3818', INKC, 1.6, 0.84);
    else if (lvl === 1 || kind === 'guard') {
      orb(ctx, low, kk, px, py, r * 0.94, lvl === 1 ? '#f2d69c' : '#e0a064', lvl === 1 ? '#c89a4a' : '#b8703a', lvl === 1 ? '#7a5620' : '#6a3c1c', INKC, 1.5, 0.84);
    } else orb(ctx, low, kk, px, py, r, '#ffe0b8', '#e2a878', '#9a6238', INKC, 1.5, 0.86);
  }

  // 长矛：握点 (x,y)，向上延伸 len；tilt 正=矛尖前倾；钢叶矛头 + 兵种色枪缨
  _solSpear(ctx, key, x, y, len, low, lw, shaftCol, tilt, tassel) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.lineCap = 'round';
    const sy0 = 8.0, sy1 = -len;
    ctx.strokeStyle = '#221408'; ctx.lineWidth = lw + 2.2;
    ctx.beginPath(); ctx.moveTo(0, sy0); ctx.lineTo(0, sy1); ctx.stroke();
    ctx.strokeStyle = low ? shaftCol : LG(ctx, key + 'sh', -lw, 0, lw, 0, [0, lit(shaftCol, 0.38), 0.5, shaftCol, 1, lit(shaftCol, -0.42)]);
    ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(0, sy0); ctx.lineTo(0, sy1); ctx.stroke();
    if (tassel) {
      ctx.beginPath();
      ctx.moveTo(0, sy1 + 1.2);
      ctx.quadraticCurveTo(-4.8, sy1 + 3.2, -5.4, sy1 + 9.4);
      ctx.quadraticCurveTo(-2.8, sy1 + 6.2, -1.3, sy1 + 5.0);
      ctx.quadraticCurveTo(-1.4, sy1 + 8.0, -1.5, sy1 + 11.6);
      ctx.closePath();
      ctx.fillStyle = tassel; ctx.fill(); ink(ctx, '#3a1c08', 1.1);
    }
    const hy = sy1 - 1.0;
    ctx.beginPath();
    ctx.moveTo(0, hy - 9.8);
    ctx.quadraticCurveTo(4.4, hy - 3.4, 0.9, hy + 0.8);
    ctx.lineTo(0, hy + 2.6); ctx.lineTo(-0.9, hy + 0.8);
    ctx.quadraticCurveTo(-3.6, hy - 3.4, 0, hy - 9.8);
    ctx.closePath();
    ctx.fillStyle = low ? '#d6dbe0' : LG(ctx, key + 'tip', -4, 0, 4, 0, [0, '#ffffff', 0.42, '#cfd8e0', 0.8, '#8a98a6', 1, '#5a6672']);
    ctx.fill(); ink(ctx, '#26180a', 1.5);
    if (!low) {
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 0.9; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, hy - 7.4); ctx.lineTo(0, hy + 0.4); ctx.stroke();
    }
    ctx.restore();
  }

  // 战斧：握点 (x,y)，斧柄沿 ang 向上（ang 正=前倾）；月牙大刃 + 背刺
  _solAxe(ctx, key, x, y, ang, low, accent) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#221408'; ctx.lineWidth = 4.2;
    ctx.beginPath(); ctx.moveTo(0, 6.5); ctx.lineTo(0, -17); ctx.stroke();
    ctx.strokeStyle = low ? '#9a6a3a' : LG(ctx, key + 'h', -1.6, 0, 1.6, 0, [0, '#e2b578', 0.5, '#a8703a', 1, '#5e3818']);
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(0, 6.5); ctx.lineTo(0, -17); ctx.stroke();
    // 月牙斧刃
    ctx.beginPath();
    ctx.moveTo(0.8, -16.8);
    ctx.quadraticCurveTo(11.5, -17.5, 12.8, -10.2);
    ctx.quadraticCurveTo(13.6, -3.0, 8.6, 1.6);
    ctx.quadraticCurveTo(9.8, -4.4, 7.2, -8.6);
    ctx.quadraticCurveTo(4.6, -11.4, 0.8, -11.2);
    ctx.closePath();
    ctx.fillStyle = low ? '#c8d0d6' : LG(ctx, key + 'b', 0, -16, 12, 0, [0, '#ffffff', 0.4, '#d2dae2', 0.78, '#8e9aa6', 1, '#566472']);
    ctx.fill(); ink(ctx, '#22160a', 1.6);
    ctx.strokeStyle = accent || '#d94b34'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(12.4, -14.6); ctx.quadraticCurveTo(13.2, -8.6, 8.8, 0.6); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-0.8, -15.2); ctx.lineTo(-4.6, -12.4); ctx.lineTo(-0.8, -10.2); ctx.closePath();
    ctx.fillStyle = '#c8d0d6'; ctx.fill(); ink(ctx, '#22160a', 1.3);
    if (!low) spec(ctx, 5.2, -13.4, 3.4, 0.9, -0.5, 0.7);
    ctx.restore();
  }

  // 圣骑士战锤：长柄 + 双面方锤头 + 金箍蓝宝石（握点 (x,y)，ang 同战斧）
  _solHammer(ctx, key, x, y, ang, low) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#221408'; ctx.lineWidth = 4.4;
    ctx.beginPath(); ctx.moveTo(0, 8.5); ctx.lineTo(0, -22); ctx.stroke();
    ctx.strokeStyle = low ? '#c89a52' : LG(ctx, key + 'h', -1.6, 0, 1.6, 0, [0, '#ffe8a8', 0.45, '#d8a858', 1, '#7a521e']);
    ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(0, 8.5); ctx.lineTo(0, -22); ctx.stroke();
    orb(ctx, low, key + 'pom', 0, 9.0, 2.6, '#fff6c8', '#ffd54f', '#a87818', '#4a3008', 1.4);
    this.rr(ctx, -8.2, -28.2, 16.4, 9.6, 2.4);
    ctx.fillStyle = F(ctx, low, key + 'hd', -8.2, -28.2, 8.2, -18.6, [0, '#ffffff', 0.3, '#dde5ee', 0.62, '#a3b0be', 0.85, '#76828e', 1, '#4c5864'], '#cfd8e2');
    ctx.fill(); ink(ctx, '#26180a', 1.8);
    if (!low) spec(ctx, -3.8, -26.4, 3.0, 0.9, -0.25, 0.8);
    ctx.fillStyle = low ? '#ffd54f' : LG(ctx, key + 'gd', -8, 0, 8, 0, [0, '#fff4b8', 0.45, '#ffd54f', 1, '#c08a1c']);
    ctx.fillRect(-8.0, -24.4, 16.0, 2.0);
    orb(ctx, low, key + 'gem', 0, -23.4, 2.4, '#bfe3ff', '#3c8be0', '#173a78', '#0e2244', 1.2);
    ctx.beginPath(); ctx.moveTo(0, -28.2); ctx.lineTo(-2.2, -31.8); ctx.lineTo(2.2, -31.8); ctx.closePath();
    ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#6a4810', 1.2);
    ctx.restore();
  }

  // 盾牌（近手持，身前；push 为命中瞬间的前推位移）
  _solShield(ctx, kind, K, low, push) {
    const INKC = '#2a1808';
    const pal = kind === 'paladin';
    ctx.save();
    ctx.translate(push || 0, 0);
    if (kind === 'guard' || kind === 'r1') {
      // 圆木盾：木纹面 + 兵种色环 + 铁脐 + 铆钉（r1 略大）
      const round = kind === 'r1';
      const cx = 8.2, cy = -3.4, R = round ? 6.9 : 5.6;
      orb(ctx, low, K + 'shl', cx, cy, R, round ? '#ffe2a8' : '#e6c088', round ? '#c89a4a' : '#b0703c', round ? '#6a4618' : '#5a3216', INKC, 1.9);
      if (!low) {
        ctx.save(); pCirc(ctx, cx, cy, R - 0.4); ctx.clip();
        TEX(ctx, 'wood', 0.9, cx - R, cy - R, R * 2, R * 2);
        ctx.fillStyle = 'rgba(40,20,6,.32)';
        ctx.beginPath(); ctx.arc(cx, cy, R, -0.9, 1.4); ctx.lineTo(cx, cy); ctx.closePath(); ctx.fill();
        ctx.restore();
        pCirc(ctx, cx, cy, R * 0.7); ctx.strokeStyle = round ? '#b07c2c' : '#a8612e'; ctx.lineWidth = 1.6; ctx.stroke();
        spec(ctx, cx - R * 0.34, cy - R * 0.42, R * 0.34, R * 0.14, -0.5, 0.55);
      }
      orb(ctx, low, K + 'boss', cx + 0.3, cy - 0.2, R * 0.3, '#ffffff', '#b8c2cc', '#5a6672', '#1e1408', 1.3);
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3 + 0.4;
        pCirc(ctx, cx + Math.cos(a) * R * 0.84, cy + Math.sin(a) * R * 0.84, 0.75); ctx.fillStyle = '#2a1c10'; ctx.fill();
      }
      ctx.restore();
      return;
    }
    // 熨斗盾（r2 皮革盾） / 鸢形盾（r3 链甲兵 / paladin 圣骑士大盾）
    const big = kind !== 'r2';
    const x0 = big ? 4.0 : 4.6, x1 = big ? 14.2 : 12.8, y0 = big ? -12.2 : -10.6;
    const tipY = big ? 8.6 : 5.2, midY = big ? -2.5 : -2.0;
    const cxm = (x0 + x1) / 2;
    ctx.beginPath();
    ctx.moveTo(x0 + 1.4, y0);
    ctx.lineTo(x1 - 1.4, y0);
    ctx.quadraticCurveTo(x1, y0, x1, y0 + 1.6);
    ctx.quadraticCurveTo(x1 + 0.1, midY, cxm + 0.6, tipY);
    ctx.quadraticCurveTo(x0 - 0.1, midY, x0, y0 + 1.6);
    ctx.quadraticCurveTo(x0, y0, x0 + 1.4, y0);
    ctx.closePath();
    ctx.fillStyle = pal
      ? F(ctx, low, K + 'shf', x0, y0, x1, tipY, [0, '#7fb2ee', 0.35, '#3c70b5', 0.75, '#274e86', 1, '#122a50'], '#3c70b5')
      : kind === 'r3'
        ? F(ctx, low, K + 'shf', x0, y0, x1, tipY, [0, '#f6d48c', 0.35, '#d09a44', 0.72, '#96601e', 1, '#4e2e0e'], '#c89a4a')
        : F(ctx, low, K + 'shf', x0, y0, x1, tipY, [0, '#f0c884', 0.4, '#c8883c', 0.78, '#8e5620', 1, '#4a2a10'], '#b8783a');
    ctx.fill();
    ctx.save(); ctx.clip();
    if (!low) {
      TEX(ctx, kind === 'r2' ? 'leather' : 'metal', 0.55, x0, y0, x1 - x0, tipY - y0);
      ctx.fillStyle = 'rgba(20,12,6,.28)';
      ctx.beginPath(); ctx.moveTo(cxm + 1.4, y0 - 1); ctx.lineTo(x1 + 1, y0 - 1); ctx.lineTo(x1 + 1, tipY + 1); ctx.lineTo(cxm + 0.6, tipY + 1); ctx.closePath(); ctx.fill();
    }
    if (pal) {
      // 金十字 + 日轮枚
      ctx.fillStyle = low ? '#ffd54f' : LG(ctx, K + 'sgold', x0, y0, x1, tipY, [0, '#fff6c0', 0.5, '#ffd54f', 1, '#c08a1c']);
      ctx.fillRect(cxm - 1.5, y0 + 1.0, 3.0, tipY - y0 - 3.2);
      ctx.fillRect(x0 + 1.4, y0 + (tipY - y0) * 0.32, x1 - x0 - 2.8, 2.8);
      pCirc(ctx, cxm, y0 + (tipY - y0) * 0.32 + 1.4, 3.5); ctx.fillStyle = '#fff3b0'; ctx.fill();
      ctx.strokeStyle = '#c08a1c'; ctx.lineWidth = 1.0; ctx.stroke();
      ctx.fillStyle = '#3c70b5'; pCirc(ctx, cxm, y0 + (tipY - y0) * 0.32 + 1.4, 1.7); ctx.fill();
    } else if (kind === 'r3') {
      // 金 V 山形纹 + 琥珀宝石
      ctx.strokeStyle = '#ffe08a'; ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(x0 + 2.2, y0 + 3.6); ctx.lineTo(cxm, y0 + 9.2); ctx.lineTo(x1 - 2.2, y0 + 3.6); ctx.stroke();
      orb(ctx, low, K + 'gem', cxm, y0 + 4.6, 2.2, '#ffe9a8', '#e0a234', '#7a4e10', '#3a2408', 1.2);
    } else {
      // 米白倒 V 山形纹 + 铁钉
      ctx.strokeStyle = '#fff2d0'; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(x0 + 2.0, y0 + 5.0); ctx.lineTo(cxm, y0 + 2.2); ctx.lineTo(x1 - 2.0, y0 + 5.0); ctx.stroke();
    }
    ctx.restore();
    // 包边（圣骑士金边 / 其余钢边）+ 铆钉
    ctx.lineWidth = 2.2; ctx.strokeStyle = pal ? '#ffd54f' : kind === 'r3' ? '#d8e0e8' : '#8a96a2'; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.lineWidth = 0.9; ctx.strokeStyle = 'rgba(30,18,8,.6)'; ctx.stroke();
    for (const p of [[x0 + 1.8, y0 + 1.8], [x1 - 1.8, y0 + 1.8], [cxm, y0 + 7.4]]) {
      pCirc(ctx, p[0], p[1], 0.72); ctx.fillStyle = pal ? '#fff6c8' : '#eef2f6'; ctx.fill();
    }
    ctx.restore();
  }

  // 头部：盔缨 → 头颅 → 胡须 → 五官（_drawFace）→ 头盔/头饰（按兵种）
  _solHead(ctx, kind, K, low, S) {
    const INKC = '#2a1808';
    const hx = 1.3, hy = -18.4, hr = 6.1;
    // 盔缨 / 披发（头后，先画）
    if (kind === 'paladin') {
      ctx.beginPath();
      ctx.moveTo(hx - 0.6, hy - 7.2);
      ctx.quadraticCurveTo(hx - 4.8, hy - 14.6, hx - 11.8, hy - 12.2);
      ctx.quadraticCurveTo(hx - 8.6, hy - 11.6, hx - 7.8, hy - 9.2);
      ctx.quadraticCurveTo(hx - 9.4, hy - 8.2, hx - 10.4, hy - 6.4);
      ctx.quadraticCurveTo(hx - 5.4, hy - 7.8, hx - 1.4, hy - 5.4);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'plume', hx - 12, hy - 14, hx, hy - 5, [0, '#a8ccff', 0.45, '#4b84d4', 1, '#1e3f7a'], '#3c70b5');
      ctx.fill(); ink(ctx, '#142a50', 1.4);
    } else if (kind === 'r3') {
      ctx.beginPath();
      ctx.moveTo(hx - 0.4, hy - 7.6);
      ctx.quadraticCurveTo(hx - 3.2, hy - 13.2, hx - 8.6, hy - 11.2);
      ctx.quadraticCurveTo(hx - 5.4, hy - 9.6, hx - 5.0, hy - 5.6);
      ctx.closePath();
      ctx.fillStyle = low ? '#e0a034' : LG(ctx, K + 'crest', hx - 8, hy - 12, hx, hy - 5, [0, '#ffd870', 0.5, '#e09a2c', 1, '#8a5412']);
      ctx.fill(); ink(ctx, '#3e2408', 1.4);
    } else if (kind === 'r1') {
      ctx.beginPath();
      ctx.moveTo(hx - 1.0, hy - 7.0); ctx.quadraticCurveTo(hx - 4.4, hy - 12.4, hx - 7.6, hy - 11.0);
      ctx.quadraticCurveTo(hx - 4.6, hy - 9.4, hx - 3.2, hy - 6.0); ctx.closePath();
      ctx.fillStyle = '#f2e2b8'; ctx.fill(); ink(ctx, '#4a3418', 1.2);
    } else if (kind === 'berserker') {
      ctx.beginPath();
      ctx.moveTo(hx - 4.2, hy - 4.6); ctx.quadraticCurveTo(hx - 9.6, hy - 1.0, hx - 8.6, hy + 5.2);
      ctx.quadraticCurveTo(hx - 6.2, hy + 2.4, hx - 4.4, hy + 3.4); ctx.quadraticCurveTo(hx - 5.4, hy - 0.6, hx - 3.4, hy + 0.6);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'hair', hx - 10, hy - 5, hx - 3, hy + 6, [0, '#d86a48', 0.5, '#a33a2a', 1, '#5a1a12'], '#a33a2a');
      ctx.fill(); ink(ctx, '#34100a', 1.4);
    }
    // 头颅
    orb(ctx, low, K + 'head', hx, hy, hr, '#fff3d6', '#f0c99a', '#a8703f', INKC, 1.9);
    // 胡须（五官之前：嘴/眼画在胡须之上）
    if (kind === 'berserker') {
      ctx.beginPath();
      ctx.moveTo(hx + 5.4, hy + 2.2);
      ctx.quadraticCurveTo(hx + 6.8, hy + 8.6, hx + 3.4, hy + 9.8);
      ctx.quadraticCurveTo(hx + 1.8, hy + 7.4, hx - 3.2, hy + 6.4);
      ctx.quadraticCurveTo(hx - 3.6, hy + 2.0, hx - 1.0, hy + 1.6);
      ctx.quadraticCurveTo(hx + 2.2, hy + 3.0, hx + 5.4, hy + 2.2);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'beard', hx - 3, hy + 1, hx + 6, hy + 10, [0, '#f08060', 0.5, '#a33a2a', 1, '#5a1a12'], '#a33a2a');
      ctx.fill(); ink(ctx, '#3a120c', 1.4);
    } else if (kind === 'r2' || kind === 'r3' || kind === 'guard') {
      ctx.beginPath();
      ctx.moveTo(hx + 2.2, hy + 3.4); ctx.quadraticCurveTo(hx + 5.0, hy + 4.2, hx + 5.6, hy + 6.4);
      ctx.quadraticCurveTo(hx + 3.2, hy + 8.6, hx - 0.8, hy + 6.0);
      ctx.quadraticCurveTo(hx + 0.6, hy + 4.6, hx + 2.2, hy + 3.4);
      ctx.closePath();
      ctx.fillStyle = kind === 'guard' ? '#8a5a34' : '#6e5030'; ctx.fill(); ink(ctx, '#2a1a0c', 1.2);
    }
    // 五官（T19 表情系统：受击蹙眉眯眼 / 蓄势怒目张口）
    this._drawFace(ctx, hx + 0.5, hy + 0.2, 5.0, S, kind === 'berserker' ? FACE_SPEC.berserk : FACE_SPEC.soldier);

    // 头盔 / 头饰
    if (kind === 'guard') {
      // 皮质软帽（保留援兵暖黄识别色）+ 皮帽箍
      ctx.beginPath();
      ctx.moveTo(hx - 6.6, hy - 1.6);
      ctx.quadraticCurveTo(hx - 6.8, hy - 6.6, hx - 1.4, hy - 7.6);
      ctx.quadraticCurveTo(hx + 4.4, hy - 8.2, hx + 6.8, hy - 3.2);
      ctx.quadraticCurveTo(hx + 7.4, hy - 1.0, hx + 7.4, hy - 0.6);
      ctx.quadraticCurveTo(hx + 2.0, hy - 2.6, hx - 6.6, hy - 1.6);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'cap', hx - 7, hy - 8, hx + 7, hy - 1, [0, '#fff0a8', 0.4, '#e8c15e', 0.78, '#b08a2c', 1, '#6e5216'], '#e8c15e');
      ctx.fill(); ink(ctx, '#3e2a0c', 1.8);
      ctx.beginPath(); ctx.moveTo(hx - 6.2, hy - 1.8); ctx.quadraticCurveTo(hx + 0.6, hy - 3.6, hx + 7.2, hy - 1.0);
      ctx.strokeStyle = '#6a3e18'; ctx.lineWidth = 2.0; ctx.lineCap = 'round'; ctx.stroke();
    } else if (kind === 'r1') {
      // 绗缝棉兜帽（布甲）+ 皮革额带 + 铜钉
      ctx.beginPath();
      ctx.moveTo(hx - 7.6, hy - 0.8);
      ctx.quadraticCurveTo(hx - 8.4, hy - 7.4, hx - 2.0, hy - 8.4);
      ctx.quadraticCurveTo(hx + 5.0, hy - 8.8, hx + 6.4, hy - 2.8);
      ctx.quadraticCurveTo(hx + 2.0, hy - 4.6, hx - 2.2, hy - 3.8);
      ctx.quadraticCurveTo(hx - 5.0, hy - 3.2, hx - 7.6, hy - 0.8);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'cap', hx - 8, hy - 9, hx + 7, hy - 1, [0, '#f0d49a', 0.42, '#c89a4a', 0.8, '#9a6c28', 1, '#5a3a12'], '#c89a4a');
      ctx.fill(); ink(ctx, '#3a2408', 1.8);
      if (!low) {
        ctx.strokeStyle = 'rgba(70,44,14,.6)'; ctx.lineWidth = 0.9; ctx.lineCap = 'round';
        for (let i = 0; i < 3; i++) { const qx = hx - 4.4 + i * 2.7; ctx.beginPath(); ctx.moveTo(qx, hy - 7.6 + i * 0.5); ctx.quadraticCurveTo(qx - 1.0, hy - 5.0, qx - 0.8, hy - 3.6); ctx.stroke(); }
      }
      ctx.beginPath(); ctx.moveTo(hx - 7.0, hy - 1.4); ctx.quadraticCurveTo(hx - 0.6, hy - 4.2, hx + 6.2, hy - 2.6);
      ctx.strokeStyle = '#5a3818'; ctx.lineWidth = 1.9; ctx.lineCap = 'round'; ctx.stroke();
      pCirc(ctx, hx + 2.2, hy - 3.5, 1.0); ctx.fillStyle = '#ffd54f'; ctx.fill();
    } else if (kind === 'r2') {
      // 铁锅盔（宽檐 + 护鼻 + 顶钮）
      pEll(ctx, hx + 0.4, hy - 3.2, 9.6, 2.7, 0.06);
      ctx.fillStyle = low ? '#9aa6b2' : LG(ctx, K + 'brim', hx - 9, hy - 5, hx + 10, hy, [0, '#f2f6fa', 0.45, '#b6c0ca', 0.8, '#7e8a96', 1, '#4c5864']);
      ctx.fill(); ink(ctx, '#22160a', 1.8);
      ctx.beginPath();
      ctx.moveTo(hx - 5.8, hy - 3.6);
      ctx.quadraticCurveTo(hx - 5.8, hy - 10.2, hx + 0.4, hy - 10.4);
      ctx.quadraticCurveTo(hx + 6.2, hy - 10.2, hx + 6.4, hy - 3.4);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'dome', hx - 6, hy - 10, hx + 7, hy - 3, [0, '#ffffff', 0.3, '#d2dae2', 0.62, '#9aa6b2', 0.86, '#6e7a86', 1, '#47525e'], '#b6c0ca');
      ctx.fill(); ink(ctx, '#22160a', 1.9);
      if (!low) {
        ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.7, hx - 7, hy - 11, 14, 8); ctx.restore();
        spec(ctx, hx - 1.8, hy - 7.4, 2.8, 0.9, -0.35, 0.8);
      }
      this.rr(ctx, hx + 4.6, hy - 4.6, 2.2, 8.6, 1.0);
      ctx.fillStyle = low ? '#b6c0ca' : LG(ctx, K + 'nasal', hx + 4.4, 0, hx + 7.0, 0, [0, '#f6f9fc', 0.5, '#aab6c2', 1, '#5c6874']);
      ctx.fill(); ink(ctx, '#22160a', 1.4);
      orb(ctx, low, K + 'knob', hx + 0.4, hy - 10.4, 1.4, '#ffffff', '#c0cad4', '#5c6874', '#22160a', 1.2);
    } else if (kind === 'r3') {
      // 尖顶铁盔 + 锁甲护颈 + 赭色眉带 + 护鼻 + 金顶钮
      ctx.beginPath();
      ctx.moveTo(hx - 7.4, hy - 2.4); ctx.quadraticCurveTo(hx - 9.6, hy + 2.0, hx - 7.2, hy + 5.8);
      ctx.lineTo(hx - 2.2, hy + 5.2); ctx.quadraticCurveTo(hx - 5.0, hy + 1.6, hx - 4.8, hy - 3.2); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'av', hx - 9, hy - 3, hx - 2, hy + 6, [0, '#c2ccd6', 0.5, '#8e9aa6', 1, '#4e5a66'], '#8e9aa6');
      ctx.fill(); ink(ctx, '#22160a', 1.5);
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'mail', 0.85, hx - 10, hy - 4, 8, 11); ctx.restore(); }
      ctx.beginPath();
      ctx.moveTo(hx - 6.4, hy - 2.6);
      ctx.quadraticCurveTo(hx - 6.4, hy - 9.4, hx + 0.2, hy - 12.0);
      ctx.quadraticCurveTo(hx + 6.6, hy - 9.6, hx + 6.6, hy - 2.4);
      ctx.quadraticCurveTo(hx + 0.4, hy - 4.8, hx - 6.4, hy - 2.6);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'dome', hx - 7, hy - 12, hx + 7, hy - 2, [0, '#ffffff', 0.28, '#d6dee6', 0.6, '#9aa8b4', 0.85, '#6c7a86', 1, '#44505c'], '#b8c2cc');
      ctx.fill(); ink(ctx, '#22160a', 1.9);
      if (!low) spec(ctx, hx - 2.2, hy - 8.0, 2.8, 0.9, -0.45, 0.85);
      ctx.beginPath(); ctx.moveTo(hx - 6.2, hy - 2.6); ctx.quadraticCurveTo(hx + 0.4, hy - 5.2, hx + 6.4, hy - 2.4);
      ctx.strokeStyle = '#e0a034'; ctx.lineWidth = 2.0; ctx.lineCap = 'round'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(hx + 4.8, hy - 4.0); ctx.lineTo(hx + 5.6, hy + 3.4);
      ctx.strokeStyle = '#22160a'; ctx.lineWidth = 3.6; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#c8d2dc'; ctx.lineWidth = 2.0; ctx.beginPath(); ctx.moveTo(hx + 4.8, hy - 4.0); ctx.lineTo(hx + 5.6, hy + 3.4); ctx.stroke();
      orb(ctx, low, K + 'knob', hx + 0.3, hy - 12.0, 1.6, '#fff6c8', '#ffd54f', '#a87818', '#3a2608', 1.3);
    } else if (kind === 'paladin') {
      // 白甲骑士开面盔：颊甲 + 高顶银盔 + 金眉环 + 金护鼻 + 金顶饰
      ctx.beginPath();
      ctx.moveTo(hx - 6.4, hy - 2.6); ctx.quadraticCurveTo(hx - 8.2, hy + 2.6, hx - 4.6, hy + 6.6);
      ctx.lineTo(hx - 0.6, hy + 6.2); ctx.quadraticCurveTo(hx - 3.2, hy + 2.4, hx - 3.4, hy - 2.6); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'cheek', hx - 9, hy - 3, hx, hy + 7, [0, '#ffffff', 0.4, '#d6dee8', 0.8, '#9eacba', 1, '#5e6a78'], '#d6dee8');
      ctx.fill(); ink(ctx, '#22160a', 1.6);
      ctx.beginPath();
      ctx.moveTo(hx - 6.8, hy - 2.2);
      ctx.quadraticCurveTo(hx - 7.4, hy - 8.6, hx - 0.8, hy - 10.4);
      ctx.quadraticCurveTo(hx + 5.2, hy - 10.8, hx + 7.0, hy - 4.4);
      ctx.quadraticCurveTo(hx + 7.2, hy - 2.4, hx + 6.6, hy - 1.8);
      ctx.quadraticCurveTo(hx + 2.0, hy - 5.0, hx - 6.8, hy - 2.2);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'helm', hx - 7, hy - 11, hx + 7, hy - 2, [0, '#ffffff', 0.3, '#e6edf4', 0.6, '#b4c0cc', 0.85, '#8492a0', 1, '#586472'], '#dde5ee');
      ctx.fill(); ink(ctx, '#22160a', 1.9);
      if (!low) spec(ctx, hx - 2.4, hy - 7.4, 3.0, 0.9, -0.4, 0.9);
      ctx.beginPath(); ctx.moveTo(hx - 6.6, hy - 2.2); ctx.quadraticCurveTo(hx + 0.4, hy - 5.6, hx + 6.8, hy - 2.0);
      ctx.strokeStyle = '#3a2608'; ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = low ? '#ffd54f' : LG(ctx, K + 'gold', hx - 7, hy - 6, hx + 7, hy - 1, [0, '#fff6c0', 0.5, '#ffd54f', 1, '#c08a1c']);
      ctx.lineWidth = 2.0; ctx.beginPath(); ctx.moveTo(hx - 6.6, hy - 2.2); ctx.quadraticCurveTo(hx + 0.4, hy - 5.6, hx + 6.8, hy - 2.0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(hx + 5.0, hy - 3.2); ctx.lineTo(hx + 5.8, hy + 1.8);
      ctx.strokeStyle = '#3a2608'; ctx.lineWidth = 3.0; ctx.stroke();
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(hx + 5.0, hy - 3.2); ctx.lineTo(hx + 5.8, hy + 1.8); ctx.stroke();
      orb(ctx, low, K + 'knob', hx - 0.4, hy - 10.6, 1.8, '#fff8d0', '#ffd54f', '#a87818', '#3a2608', 1.3);
    } else if (kind === 'berserker') {
      // 铁盔 + 双角 + 铆钉（披发已先画）
      for (const [dir, len] of [[-1, 7.6], [1, 6.2]]) {
        ctx.beginPath();
        ctx.moveTo(hx + dir * 3.4, hy - 6.4);
        ctx.quadraticCurveTo(hx + dir * (5.2 + len * 0.5), hy - 10.2, hx + dir * (3.8 + len), hy - 13.4);
        ctx.quadraticCurveTo(hx + dir * (4.6 + len * 0.5), hy - 8.8, hx + dir * 5.8, hy - 4.8);
        ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'horn', hx - 11, hy - 14, hx + 11, hy - 5, [0, '#fff6dc', 0.5, '#e6d2a4', 1, '#8a744a'], '#e6d6b0');
        ctx.fill(); ink(ctx, '#2e1e0e', 1.5);
      }
      ctx.beginPath();
      ctx.moveTo(hx - 6.6, hy - 2.8);
      ctx.quadraticCurveTo(hx - 6.6, hy - 9.2, hx + 0.4, hy - 9.6);
      ctx.quadraticCurveTo(hx + 6.8, hy - 9.2, hx + 6.8, hy - 3.2);
      ctx.quadraticCurveTo(hx + 0.4, hy - 5.6, hx - 6.6, hy - 2.8);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'helm', hx - 7, hy - 10, hx + 7, hy - 2, [0, '#aab4be', 0.35, '#6e7882', 0.72, '#444c54', 1, '#22282e'], '#5a646e');
      ctx.fill(); ink(ctx, '#1a1008', 1.9);
      for (const rx of [-4.2, -1.4, 1.4, 4.2]) { pCirc(ctx, hx + rx, hy - 4.2 + Math.abs(rx) * 0.12, 0.62); ctx.fillStyle = '#e8eef4'; ctx.fill(); }
    }
  }

  // ---------- 敌人：编排 ----------

  // T29：阵营徽记 glyph（小尺寸矢量；r≈5–8px，线宽按 r 等比，逻辑坐标 ≥1.4）
  _facGlyph(ctx, glyph, gx, gy, r) {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (glyph === 'horn') {
      // 蛮族：一对上弯蛮角
      ctx.strokeStyle = '#fff1d2'; ctx.lineWidth = Math.max(1.4, r * 0.36);
      for (const sgn of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(gx + sgn * r * 0.16, gy + r * 0.42);
        ctx.quadraticCurveTo(gx + sgn * r * 1.0, gy + r * 0.34, gx + sgn * r * 0.66, gy - r * 0.7);
        ctx.stroke();
      }
      ctx.fillStyle = '#fff1d2';
      ctx.beginPath(); ctx.ellipse(gx, gy + r * 0.42, r * 0.34, r * 0.26, 0, 0, TAU); ctx.fill();
    } else if (glyph === 'paw') {
      // 荒野：兽爪印
      ctx.fillStyle = '#f2ffd8';
      ctx.beginPath(); ctx.ellipse(gx, gy + r * 0.26, r * 0.5, r * 0.4, 0, 0, TAU); ctx.fill();
      for (let k = -1; k <= 1; k++) {
        ctx.beginPath(); ctx.arc(gx + k * r * 0.52, gy - r * 0.3 - (k === 0 ? r * 0.2 : 0), r * 0.24, 0, TAU); ctx.fill();
      }
    } else if (glyph === 'skull') {
      // 邪教：骨白骷髅
      ctx.fillStyle = '#f4f0e2';
      ctx.beginPath(); ctx.arc(gx, gy - r * 0.12, r * 0.58, 0, TAU); ctx.fill();
      ctx.fillRect(gx - r * 0.3, gy + r * 0.2, r * 0.6, r * 0.42);
      ctx.fillStyle = '#2a1440';
      ctx.beginPath(); ctx.arc(gx - r * 0.24, gy - r * 0.14, r * 0.17, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(gx + r * 0.24, gy - r * 0.14, r * 0.17, 0, TAU); ctx.fill();
    } else if (glyph === 'flame') {
      // 熔岩构造：橙焰
      ctx.fillStyle = '#ffe9a6';
      ctx.beginPath();
      ctx.moveTo(gx, gy - r * 0.78);
      ctx.quadraticCurveTo(gx + r * 0.72, gy - r * 0.05, gx + r * 0.36, gy + r * 0.46);
      ctx.quadraticCurveTo(gx, gy + r * 0.78, gx - r * 0.36, gy + r * 0.46);
      ctx.quadraticCurveTo(gx - r * 0.72, gy - r * 0.05, gx, gy - r * 0.78);
      ctx.fill();
      ctx.fillStyle = '#ff8c42';
      ctx.beginPath(); ctx.ellipse(gx, gy + r * 0.24, r * 0.26, r * 0.34, 0, 0, TAU); ctx.fill();
    } else {
      // 守军：小盾
      ctx.fillStyle = '#fff1c8';
      ctx.beginPath();
      ctx.moveTo(gx, gy - r * 0.7); ctx.lineTo(gx + r * 0.62, gy - r * 0.42);
      ctx.quadraticCurveTo(gx + r * 0.56, gy + r * 0.44, gx, gy + r * 0.78);
      ctx.quadraticCurveTo(gx - r * 0.56, gy + r * 0.44, gx - r * 0.62, gy - r * 0.42);
      ctx.closePath(); ctx.fill();
    }
  }

  // T29：足下阵营环 + 环尾阵营徽章（纯视觉；lowFx 关闭；零分配，仅用现有缓存精灵）
  _factionRing(ctx, type, cx, cy, R, time) {
    if (this.lowFx) return;
    const fac = FACTIONS[ENEMY_FACTION[type]];
    if (!fac) return;
    const gy = cy + R * 0.5;
    const rx = R * 1.14, ry = R * 0.45;
    const pa = ctx.globalAlpha;
    ctx.save();
    // 柔色底光（阵营色相，低透明）
    ctx.globalAlpha = pa * 0.24;
    ctx.fillStyle = fac.color;
    ctx.beginPath(); ctx.ellipse(cx, gy, rx * 0.92, ry * 0.86, 0, 0, TAU); ctx.fill();
    // 暗底实环（保证任何地表上可辨）
    ctx.globalAlpha = pa * 0.55;
    ctx.strokeStyle = SB.INK; ctx.lineWidth = Math.max(2.6, R * 0.17);
    ctx.beginPath(); ctx.ellipse(cx, gy, rx, ry, 0, 0, TAU); ctx.stroke();
    // 阵营色虚线环（缓缓绕行）
    ctx.globalAlpha = pa * 0.95;
    ctx.strokeStyle = fac.ring; ctx.lineWidth = Math.max(1.7, R * 0.1);
    ctx.setLineDash([Math.max(4, R * 0.44), Math.max(3, R * 0.3)]);
    ctx.lineDashOffset = -time * 14;
    ctx.beginPath(); ctx.ellipse(cx, gy, rx, ry, 0, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    // 环尾阵营徽章（右下，落在足底外沿避免被躯干遮挡）
    const br = clamp(R * 0.32, 5.6, 9.6);
    const bx = cx + rx * 0.92, by = gy + ry * 1.0;
    pCirc(ctx, bx, by, br + 1.4);
    ctx.fillStyle = SB.INK; ctx.fill();
    pCirc(ctx, bx, by, br);
    ctx.globalAlpha = pa; ctx.fillStyle = fac.color; ctx.fill();
    ctx.strokeStyle = fac.hi; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.globalAlpha = pa;
    this._facGlyph(ctx, fac.glyph, bx, by, br * 0.92);
    ctx.restore();
    ctx.globalAlpha = pa;
  }

  drawEnemy(ctx, e, time) {
    const def = e.def;
    const type = e.type;
    const R = def.radius * CELL * ENEMY_VIS; // 视觉放大 ENEMY_VIS×，碰撞/阻挡半径不变
    const cx = e.x * CELL, cy = e.y * CELL;
    const flying = !!def.flying;
    const stunned = e.stunUntil > time;

    // 每敌渲染状态（首帧出生 / Boss 召唤 / Boss 命中 / 祭司治疗释放）
    let st = this._eState.get(e.id);
    if (!st) {
      st = { seen: 0, bornAt: time, lastSummon: e.summonIdx || 0, lastMelee: e.meleeTimer || 0, lastHeal: e.healTimer || 0, lastHaste: e.hasteTimer || 0, drumAt: -9, cryAt: -9, hitAt: -9, hitFxAt: -9, lastFlash: 0, healAt: -9, lastSparkAt: -9, type, x: e.x, y: e.y, R, dist: e.dist, hp: e.hp, facing: 1 };
      this._eState.set(e.id, st);
    }
    st.seen = this._frame;
    st.type = type; st.x = e.x; st.y = e.y; st.R = R; st.dist = e.dist; st.hp = e.hp;
    // T19 受击上升沿（含塔击/骑士击）：驱动踉跄击退与痛苦表情（独立于 Boss ringK 的 hitAt）
    // FX 增强 B2：同时记录命中瞬间 dist，用于 0.06s 视觉顿帧（冻结动画相位；引擎坐标不变）
    if (e.flash > st.lastFlash + 0.005) { st.hitFxAt = time; st.hitDist = e.dist; }
    st.lastFlash = e.flash;
    if (def.boss) {
      if (e.summonIdx > st.lastSummon) { st.cryAt = time; st.lastSummon = e.summonIdx; }
      if (st.lastMelee < 0.15 && e.meleeTimer > 0.8) st.hitAt = time;
      st.lastMelee = e.meleeTimer;
    }
    if (type === 'priest') {
      if (e.healTimer > st.lastHeal + 1.0) st.healAt = time;
      st.lastHeal = e.healTimer;
    }
    if (type === 'shaman') {
      if (e.hasteTimer > st.lastHaste + 1.0) st.drumAt = time;
      st.lastHaste = e.hasteTimer;
    }

    // 朝向：路径切线；被拦截时朝士兵
    const dA = posAtDist(PATH, Math.max(0, e.dist - 0.08));
    const dB = posAtDist(PATH, Math.min(PATH.length, e.dist + 0.08));
    const tang = Math.atan2(dB.y - dA.y, dB.x - dA.x);
    let facing = Math.cos(tang) >= 0 ? 1 : -1;
    let lean = clamp(Math.sin(tang), -1, 1) * 0.12;
    const s = e.engagedBy;
    const engaged = !!(s && s.alive);
    let wind = 0, sinceHit = 9;
    if (engaged) {
      const dir = Math.atan2(s.y - e.y, s.x - e.x);
      facing = Math.cos(dir) >= 0 ? 1 : -1;
      lean = clamp(Math.sin(dir), -1, 1) * 0.12;
      if (!stunned) {
        // 命中窗口：meleeTimer 归零即命中（重置 1.0）；最后 0.35s 为前摇
        const u = e.meleeTimer;
        wind = clamp(1 - u / 0.35, 0, 1);
        const sh = 1.0 - u;
        if (sh >= 0 && sh < 0.35) sinceHit = sh;
      }
    }
    const K = WALK_K[type] || 1.5;
    // FX 增强 B2 顿帧：命中后 0.06s 内动画相位冻结在命中瞬间（纯渲染相位，敌人 dist/坐标/判定不变；lowFx 关闭）
    const hitAge = time - st.hitFxAt;
    const animDist = (!this.lowFx && hitAge >= 0 && hitAge < 0.06 && st.hitDist != null) ? st.hitDist : e.dist;
    const ph = animDist * K * TAU;
    const L = type === 'flyer' ? 0 : (ATTACK_L[type] || 0) * 1.25;
    const lunge = (sinceHit < 0.35) ? L * Math.exp(-sinceHit / 0.07) : 0;
    const windup = -0.4 * L * wind * wind;
    const flashAmt = clamp(e.flash / 0.1, 0, 1);
    const flashA = e.flash > 0 ? Math.min(0.8, e.flash * 8) : 0;
    st.facing = facing;

    // T19 受击踉跄：击退方向 = 攻击者反方向（纯渲染偏移不改引擎坐标）
    // FX 增强 B2：0.22s 快退慢回（0.04s 冲退 / 0.18s 缓回），比原对称正弦更有「被打断」的顿挫
    const hitAge2 = time - st.hitFxAt;
    const hitK = clamp(1 - hitAge2 / 0.22, 0, 1);
    let kx = 0, ky = 0, wob = 0;
    if (hitK > 0) {
      const u = hitAge2 / 0.22;                     // 0→1
      const kb = u < 0.04 / 0.22 ? (u / (0.04 / 0.22)) : Math.pow(1 - (u - 0.04 / 0.22) / (1 - 0.04 / 0.22), 1.8);
      const pop = kb * 3.6;                          // 峰值略增，配合顿帧
      if (engaged && s) {
        const ddx = s.x - e.x, ddy = s.y - e.y;
        const dl = Math.hypot(ddx, ddy) || 1;
        kx = (-ddx / dl) * pop; ky = (-ddy / dl) * pop * 0.6;
      } else { kx = -facing * pop; }
      wob = Math.sin(time * 62) * 0.045 * hitK; // 头/武器滞后甩动的整体微摆
    }

    let oy = 0;
    if (flying) {
      oy = -22 + Math.sin(time * 5 + e.id) * 3 * this.motion;
      if (flashAmt > 0) oy += 3 * flashAmt;   // 受击下沉 3px
    } else {
      // T19 步伐触地轻微下沉（跨步极值=触地帧）+ 对峙待机呼吸起伏
      if (!engaged && !stunned) oy += Math.pow(Math.abs(Math.sin(ph)), 6) * 1.1 * this.motion;
      else if (engaged && !stunned && wind === 0 && sinceHit >= 0.35) oy += Math.sin(time * 2.6 + e.id * 0.7) * 0.8 - 0.4;
    }
    // 受击火花（由 flash 触发，节流 0.1s/敌，纯视觉；重甲敌用黄白金属铿锵火花）
    const armored = (e.def.armor || 0) >= 0.3;
    if (e.flash > 0.02 && time - st.lastSparkAt > 0.1) {
      st.lastSparkAt = time;
      // FX 增强 B1：传入击退方向，火花沿受力方向扇形溅射（受力反方向 = kx/ky 指向）
      const hdl = Math.hypot(kx, ky);
      const hdx = hdl > 0.1 ? kx / hdl : -facing, hdy = hdl > 0.1 ? ky / hdl : 0;
      this._spawnHitSparks(cx, cy + oy, R, e.id, time, armored, hdx, hdy);
      // 命中波纹环：白闪更强一瞬（低特效关闭；短寿命小环走 Fx 池）
      if (!this.lowFx) this._addFx({ kind: 'ring', x: cx, y: cy + oy - R * 0.2, r0: 3, r1: R * 0.9 + 6, color: armored ? '#fff3b0' : '#ffffff', life: 0.12, max: 0.12, vx: 0, vy: 0, g: 0 });
    }

    // 临时动画参数（复用同一对象，零分配）
    const S = this._S;
    S.R = R; S.ph = ph; S.t = time; S.id = e.id; S.motion = this.motion; S.low = this.lowFx;
    S.wind = wind; S.sinceHit = sinceHit; S.stun = stunned; S.engaged = engaged;
    S.hpPct = e.maxHp > 0 ? e.hp / e.maxHp : 1;
    S.flashA = flashA;
    S.sumIdx = e.summonIdx || 0;
    S.cryK = def.boss ? clamp(1 - (time - st.cryAt) / 0.6, 0, 1) : 0;
    S.ringK = def.boss ? clamp(1 - (time - st.hitAt) / 0.3, 0, 1) : 0;
    if (type === 'shaman') S.drumK = clamp(1 - (time - st.drumAt) / 0.5, 0, 1);
    if (type === 'priest') {
      S.healCh = (e.healTimer > 0 && e.healTimer <= 0.6) ? 1 - e.healTimer / 0.6 : 0;
      S.healRel = clamp(1 - (time - st.healAt) / 0.45, 0, 1);
    }
    S.drumK = type === 'shaman' ? (S.drumK || 0) : 0;
    S.small = type === 'splitterSmall';
    S.flapPh = e.dist * 2.2 + e.id * 1.3;
    S.hitK = hitK;

    // 接触影
    if (flying) {
      ctx.fillStyle = 'rgba(24,38,24,.15)';
      ctx.beginPath(); ctx.ellipse(cx + 5, cy + 4, R * 0.62, R * 0.24, 0, 0, TAU); ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(24,38,24,.25)';
      ctx.beginPath(); ctx.ellipse(cx + 0.3 * R, cy + 0.46 * R, R * 0.92, R * 0.36, 0, 0, TAU); ctx.fill();
    }
    // T29：足下阵营环 + 阵营徽章（画在接触影之上、躯干之下）
    this._factionRing(ctx, type, cx, cy, R, time);

    // 出生缩放（裂体·小 0.25s 内 0.5→1）
    let bornK = 1;
    if (type === 'splitterSmall') {
      const k = clamp((time - st.bornAt) / 0.25, 0, 1);
      bornK = 0.5 + 0.5 * (1 - (1 - k) * (1 - k));
    }
    let bodyScale = 1 + 0.08 * flashAmt;
    if (type === 'splitterSmall') bodyScale *= bornK;
    if (def.boss) bodyScale *= 1 + 0.06 * S.cryK;

    // 局部空间：先按 facing 镜像，再按路径/目标方向倾斜 ≤0.12rad
    ctx.save();
    ctx.translate(cx + facing * (lunge + windup) + kx, cy + oy);
    ctx.scale(facing, 1);
    ctx.rotate(lean + wob);
    ctx.scale(bodyScale, bodyScale);

    // T31：5 个 Boss 走暗黑手绘厚墨线（其余敌人不变）
    _bossInk = (type === 'boss' || type === 'warlord' || type === 'titan' || type === 'idol' || type === 'idolEcho' || type === 'toadKing' || type === 'bonelord' || type === 'clockwork');
    if (type === 'militia') this._eMilitia(ctx, S);
    else if (type === 'scout') this._eScout(ctx, S);
    else if (type === 'swarm') this._eSwarm(ctx, S);
    else if (type === 'shield') this._eShield(ctx, S);
    else if (type === 'flyer') this._eFlyer(ctx, S);
    else if (type === 'priest') this._ePriest(ctx, S);
    else if (type === 'splitter' || type === 'splitterSmall') this._eSplitter(ctx, S);
    else if (type === 'boss') this._eBoss(ctx, S);
    else if (type === 'wolf') this._eWolf(ctx, S);
    else if (type === 'bat') this._eBat(ctx, S);
    else if (type === 'cavalry') this._eCavalry(ctx, S);
    else if (type === 'shaman') this._eShaman(ctx, S);
    else if (type === 'golem') this._eGolem(ctx, S);
    else if (type === 'warlord') this._eWarlord(ctx, S);
    else if (type === 'titan') this._eTitan(ctx, S);
    else if (type === 'pilgrim') this._ePilgrim(ctx, S);
    else if (type === 'breaker') this._eBreaker(ctx, S);
    else if (type === 'idol') this._eIdol(ctx, S);
    else if (type === 'idolEcho') this._eIdolEcho(ctx, S);
    else if (type === 'toad') this._eToad(ctx, S);
    else if (type === 'sporepod') this._eSporePod(ctx, S);
    else if (type === 'sporeling') this._eSporeling(ctx, S);
    else if (type === 'rockcrab') this._eRockCrab(ctx, S);
    else if (type === 'emberwing') this._eEmberwing(ctx, S);
    else if (type === 'necromancer') this._eNecromancer(ctx, S);
    else if (type === 'toadKing') this._eToadKing(ctx, S);
    else if (type === 'bonelord') this._eBonelord(ctx, S);
    else if (type === 'clockwork') this._eClockwork(ctx, S);
    else this._ell(ctx, 0, 0, R, R, 0, def.color, INK, 2.2);
    _bossInk = false;

    // T19 通用近战挥击轨迹弧光（命中后 0.1s， priest/bat 无近战动作不画）
    if (!S.low && sinceHit < 0.1 && L > 0 && !flying) {
      const q = sinceHit / 0.1;
      const pa2 = ctx.globalAlpha;
      ctx.globalAlpha = pa2 * (1 - q) * 0.65;
      ctx.strokeStyle = '#fff6e0'; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(R * 0.3, -R * 0.1, R * 1.08, -1.15 + q * 1.3, 0.35 + q * 1.3); ctx.stroke();
      ctx.globalAlpha = pa2;
    }

    // 受击白闪：白色剪影重绘
    if (flashA > 0) {
      const pa = ctx.globalAlpha;
      ctx.globalAlpha = pa * flashA;
      ctx.fillStyle = '#ffffff';
      this._flashSil(ctx, type, R);
      ctx.globalAlpha = pa;
    }
    ctx.restore();

    // 减速（冰霜）与加速（战鼓）状态
    if (e.slowUntil > time) {
      ctx.save();
      ctx.globalAlpha = 0.20 + 0.07 * Math.sin(time * 5 + e.id);
      ctx.fillStyle = '#9fe8ff';
      ctx.beginPath(); ctx.ellipse(cx, cy + oy, R * 1.06, R * 0.96, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = '#d8f6ff'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
      for (let k = 0; k < 4; k++) {
        const a = k * 1.57 + 0.5 + e.id * 0.7;
        const sx = cx + Math.cos(a) * R * 0.62, sy = cy + oy + Math.sin(a) * R * 0.5;
        this._line(ctx, sx, sy + 5, sx + 2, sy - 5);
        this._line(ctx, sx + 2, sy - 5, sx + 5, sy - 1);
      }
      ctx.restore();
    }
    if (e.hasteUntil > time) {
      ctx.save();
      ctx.globalAlpha = 0.24 + 0.1 * Math.sin(time * 9 + e.id);
      ctx.strokeStyle = '#ff9d4d'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.ellipse(cx, cy + oy + R * 0.5, R * 1.04, R * 0.36, 0, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 0.9; ctx.strokeStyle = '#ffcf6b'; ctx.lineWidth = 2;
      for (let k = 0; k < 2; k++) {
        const ph2 = (time * 2.2 + k * 0.5 + e.id * 0.3) % 1;
        const px = cx + (k ? 1 : -1) * R * 0.86, py = cy + oy + R * 0.25 - ph2 * R * 1.3;
        ctx.beginPath(); ctx.moveTo(px - 3.4, py + 4.4); ctx.lineTo(px, py); ctx.lineTo(px + 3.4, py + 4.4); ctx.stroke();
      }
      ctx.restore();
    }

    // 灼烧：暖色叠层 + 1–2 层火舌 + 余烬
    if (e.burn && e.burn.length) {
      ctx.save();
      ctx.globalAlpha = 0.10;
      ctx.fillStyle = '#ff8c42';
      ctx.beginPath(); ctx.ellipse(cx, cy + oy, R * 1.0, R * 1.05, 0, 0, TAU); ctx.fill();
      ctx.restore();
      this._burnFx(ctx, e, cx, cy, R, oy, time);
    }
    // 眩晕：3 星环绕
    if (stunned) this._stunStars(ctx, cx, cy, R, oy, time);
    // 血条
    this._hpBar(ctx, e, cx, cy, R, oy);
  }

  _flashSil(ctx, type, R) {
    if (type === 'militia') {
      this._ell(ctx, 0, R * 0.15, R * 0.95, R * 0.95, 0, '#ffffff');
      this._ell(ctx, 0, -R * 0.74, R * 1.05, R * 0.36, 0, '#ffffff');
      this._circ(ctx, -R * 0.32, R * 0.9, R * 0.22, '#ffffff');   // 双腿
      this._circ(ctx, R * 0.32, R * 0.9, R * 0.22, '#ffffff');
      this._circ(ctx, -R * 0.68, R * 0.4, R * 0.18, '#ffffff');   // 左臂
      this._circ(ctx, R * 1.05, R * 0.25, R * 0.24, '#ffffff');   // 持棒臂
    } else if (type === 'scout') {
      this._ell(ctx, 0, -R * 0.1, R * 0.7, R * 1.15, 0, '#ffffff');
      this._circ(ctx, -R * 0.2, R * 0.98, R * 0.16, '#ffffff');   // 双腿
      this._circ(ctx, R * 0.2, R * 0.98, R * 0.16, '#ffffff');
    } else if (type === 'swarm') {
      this._ell(ctx, 0, -R * 0.2, R * 1.05, R * 0.92, 0, '#ffffff');
    } else if (type === 'shield') {
      this._ell(ctx, 0, R * 0.05, R * 1.0, R * 1.0, 0, '#ffffff');
      this._ell(ctx, R * 0.4, R * 0.1, R * 0.45, R * 0.8, 0, '#ffffff');
    } else if (type === 'flyer') {
      this._ell(ctx, 0, 0, R * 1.35, R * 0.95, 0, '#ffffff');
    } else if (type === 'priest') {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.moveTo(-R * 0.9, R * 0.86); ctx.lineTo(0, -R * 1.05); ctx.lineTo(R * 0.9, R * 0.86); ctx.closePath(); ctx.fill();
      this._circ(ctx, 0, -R * 0.78, R * 0.42, '#ffffff');
    } else if (type === 'splitter' || type === 'splitterSmall') {
      this._ell(ctx, 0, 0, R * 1.08, R * 0.98, 0, '#ffffff');
    } else if (type === 'boss') {
      this._ell(ctx, 0, R * 0.05, R * 1.05, R * 0.95, 0, '#ffffff');
      this._circ(ctx, -R * 0.82, -R * 0.52, R * 0.44, '#ffffff');
      this._circ(ctx, R * 0.82, -R * 0.52, R * 0.44, '#ffffff');
    } else if (type === 'wolf') {
      this._ell(ctx, 0, R * 0.1, R * 0.82, R * 0.46, 0, '#ffffff');
      this._circ(ctx, R * 0.6, -R * 0.26, R * 0.36, '#ffffff');
    } else if (type === 'bat') {
      this._ell(ctx, 0, -R * 0.1, R * 1.55, R * 0.7, 0, '#ffffff');
      this._circ(ctx, 0, 0, R * 0.42, '#ffffff');
    } else if (type === 'cavalry') {
      this._ell(ctx, 0, R * 0.16, R * 0.86, R * 0.44, 0, '#ffffff');
      this._circ(ctx, -R * 0.06, -R * 0.5, R * 0.7, '#ffffff');
    } else if (type === 'shaman') {
      this._ell(ctx, 0, R * 0.14, R * 0.66, R * 0.72, 0, '#ffffff');
      this._circ(ctx, 0, -R * 0.42, R * 0.42, '#ffffff');
      this._circ(ctx, -R * 0.28, R * 0.9, R * 0.15, '#ffffff');   // 双腿
      this._circ(ctx, R * 0.28, R * 0.9, R * 0.15, '#ffffff');
      this._circ(ctx, R * 0.78, R * 0.4, R * 0.2, '#ffffff');     // 持鼓臂
    } else if (type === 'golem') {
      this._ell(ctx, 0, R * 0.05, R * 1.15, R * 0.9, 0, '#ffffff');
      this._circ(ctx, -R * 0.86, -R * 0.1, R * 0.34, '#ffffff');
      this._circ(ctx, R * 0.86, -R * 0.1, R * 0.34, '#ffffff');
    } else if (type === 'warlord') {
      this._ell(ctx, 0, R * 0.05, R * 1.1, R * 0.98, 0, '#ffffff');
      this._circ(ctx, 0, -R * 0.64, R * 0.4, '#ffffff');
      this._circ(ctx, -R * 0.72, -R * 0.5, R * 0.32, '#ffffff');
      this._circ(ctx, R * 0.72, -R * 0.5, R * 0.32, '#ffffff');
    } else if (type === 'titan') {
      this._ell(ctx, 0, R * 0.05, R * 1.12, R * 1.0, 0, '#ffffff');
      this._circ(ctx, 0, -R * 0.66, R * 0.36, '#ffffff');
      this._circ(ctx, -R * 0.78, -R * 0.5, R * 0.36, '#ffffff');
      this._circ(ctx, R * 0.78, -R * 0.5, R * 0.36, '#ffffff');
    } else if (type === 'pilgrim') {
      // 枯瘦细身 + 头颅
      this._ell(ctx, 0, R * 0.1, R * 0.48, R * 0.58, 0, '#ffffff');
      this._circ(ctx, 0, -R * 0.55, R * 0.36, '#ffffff');
    } else if (type === 'breaker') {
      // 矮壮重甲 + 扛肩破城锤
      this._ell(ctx, 0, R * 0.1, R * 0.8, R * 0.66, 0, '#ffffff');
      this._circ(ctx, 0, -R * 0.52, R * 0.36, '#ffffff');
      ctx.save(); ctx.translate(R * 0.5, -R * 0.1); ctx.rotate(0.45);
      this.rr(ctx, -R * 0.14, -R * 1.35, R * 0.28, R * 1.6, R * 0.1); ctx.fill();
      this.rr(ctx, -R * 0.22, -R * 1.6, R * 0.44, R * 0.4, R * 0.1); ctx.fill();
      ctx.restore();
    } else if (type === 'idol') {
      // 图腾巨柱 + 顶部骨面具
      this.rr(ctx, -R * 0.64, -R * 0.75, R * 1.28, R * 1.75, R * 0.3); ctx.fill();
      this._circ(ctx, 0, -R * 0.92, R * 0.4, '#ffffff');
    } else if (type === 'idolEcho') {
      // 小残柱 + 残缺面具
      this.rr(ctx, -R * 0.34, -R * 0.42, R * 0.68, R * 0.92, R * 0.18); ctx.fill();
      this._circ(ctx, 0, -R * 0.58, R * 0.3, '#ffffff');
    } else {
      this._ell(ctx, 0, 0, R, R, 0, '#ffffff');
    }
  }

  // ---------- T19 通用面部绘制器：参数化五官 + 可辨识表情状态 ----------
  // 坐标以面部中心为原点、面朝 +x；所有尺寸为 fr（面部半径）分数（见模块级 FACE_SPEC）
  // 表情输入（由 S 提供，状态间天然连续、无硬切）：
  //   pain  = max(hitK, flashA/0.8)  → 眉紧蹙 + 眼眯 + 嘴咧
  //   angry = wind                  → 眉压低 + 眼瞪圆 + 张口
  //   dizzy = stun                  → X 眼 + 歪嘴
  //   cryK（Boss 专属）              → 张口獠牙 + 瞪目
  _drawFace(ctx, fx, fy, fr, S, spec) {
    const pain = Math.max(S.hitK || 0, (S.flashA || 0) / 0.8);
    const angry = S.wind || 0;
    const dizzy = S.stun ? 1 : 0;
    const cry = S.cryK || 0;
    const low = S.low;
    const ex = fx + fr * (spec.ex1 || 0.3);
    const ey = fy + fr * (spec.ey || 0);
    const gap = fr * ((spec.ex1 || 0.3) - (spec.ex2 != null ? spec.ex2 : -0.1)) * 0.5;
    const er = fr * (spec.er || 0.14) * (1 - 0.42 * pain + 0.14 * angry);
    let eyeCol = spec.eyeCol || '#2b1d12';
    if (spec.hotWind && angry > 0.45) eyeCol = spec.hotWind;
    if (spec.crySwitch && cry > 0.15) eyeCol = '#ffffff';
    // —— 眼 ——
    if (dizzy > 0.5 && !low) {
      // 眩晕：X 眼 + 歪嘴
      ctx.strokeStyle = eyeCol; ctx.lineWidth = Math.max(1.1, er * 0.5); ctx.lineCap = 'round';
      for (const sgn of [-1, 1]) {
        const cxx = ex + (spec.one ? 0 : sgn * gap);
        this._line(ctx, cxx - er * 0.7, ey - er * 0.7, cxx + er * 0.7, ey + er * 0.7);
        this._line(ctx, cxx - er * 0.7, ey + er * 0.7, cxx + er * 0.7, ey - er * 0.7);
      }
    } else if (spec.white) {
      for (const sgn of [-1, 1]) {
        const cxx = ex + (spec.one && sgn < 0 ? 0 : sgn * gap);
        ctx.fillStyle = '#fdf9ee';
        ctx.beginPath(); ctx.ellipse(cxx, ey, er, er * (1 - 0.35 * pain), 0, 0, TAU); ctx.fill();
        if (!low) {
          ctx.strokeStyle = 'rgba(58,44,26,.7)'; ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.fillStyle = eyeCol;
        ctx.beginPath(); ctx.arc(cxx + er * 0.3, ey, er * 0.52, 0, TAU); ctx.fill();
        if (!low) {
          // T29：卡通大眼高光加强（主高光 + 次高光点，眼神更亮更有神）
          ctx.fillStyle = 'rgba(255,255,255,.92)';
          ctx.beginPath(); ctx.arc(cxx + er * 0.12, ey - er * 0.28, er * 0.28, 0, TAU); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,.7)';
          ctx.beginPath(); ctx.arc(cxx + er * 0.46, ey + er * 0.3, er * 0.13, 0, TAU); ctx.fill();
        }
      }
    } else {
      // 发光眼/暗眼：色点 + 痛苦眯眼（上下眼睑压扁）
      for (const sgn of [-1, 1]) {
        const cxx = ex + (spec.one && sgn < 0 ? 0 : sgn * gap);
        ctx.fillStyle = eyeCol;
        ctx.beginPath(); ctx.ellipse(cxx, ey, er, er * (1 - 0.5 * pain), 0, 0, TAU); ctx.fill();
        if (!low && spec.white !== false) {
          ctx.fillStyle = 'rgba(255,255,255,.6)';
          ctx.beginPath(); ctx.arc(cxx - er * 0.2, ey - er * 0.2, er * 0.22, 0, TAU); ctx.fill();
        }
      }
    }
    if (low) return; // lowFx：眼嘴两点即止（眉/嘴省略）
    // —— 眉：angry 内压下蹙 / pain 上抬外蹙（角度 lerp，无硬切）——
    if (spec.brow && !dizzy) {
      const ba = spec.brow + 0.5 * angry - 0.55 * pain;
      ctx.strokeStyle = 'rgba(43,29,18,.85)'; ctx.lineWidth = Math.max(1.2, fr * 0.09); ctx.lineCap = 'round';
      for (const sgn of [-1, 1]) {
        const cxx = ex + sgn * gap;
        const inward = sgn > 0 ? -1 : 1; // 靠鼻侧
        ctx.beginPath();
        ctx.moveTo(cxx - inward * er * 0.9, ey - er * (1.5 + 0.5 * pain) + inward * er * ba);
        ctx.lineTo(cxx + inward * er * 0.9, ey - er * (1.5 + 0.5 * pain) - inward * er * ba);
        ctx.stroke();
      }
    }
    // T29：情绪符号 —— 蓄力怒吼「怒气青筋」/ 受击「冷汗滴」（Q 版表情一眼可读）
    if (angry > 0.62 && !dizzy) {
      const k = clamp((angry - 0.62) / 0.38, 0, 1);
      const ax = fx - fr * 0.62, ay = fy - fr * 1.02, ar = fr * 0.26 * (0.7 + 0.3 * k);
      ctx.strokeStyle = '#ff5340'; ctx.lineWidth = Math.max(1.3, fr * 0.1); ctx.lineCap = 'round';
      for (let q = 0; q < 4; q++) {
        const aa = q * Math.PI / 2 + Math.PI / 4;
        ctx.beginPath();
        ctx.moveTo(ax + Math.cos(aa) * ar * 0.45, ay + Math.sin(aa) * ar * 0.45);
        ctx.lineTo(ax + Math.cos(aa) * ar * 1.55, ay + Math.sin(aa) * ar * 1.55);
        ctx.stroke();
      }
    }
    if (pain > 0.45 && !dizzy) {
      const k = clamp((pain - 0.45) / 0.55, 0, 1);
      const sx = fx - fr * 0.9, sy = fy - fr * (0.5 + 0.5 * k), sr = fr * 0.26;
      ctx.fillStyle = '#8fdcff';
      ctx.beginPath();
      ctx.moveTo(sx, sy - sr * 1.25);
      ctx.quadraticCurveTo(sx + sr * 0.95, sy + sr * 0.25, sx, sy + sr * 0.9);
      ctx.quadraticCurveTo(sx - sr * 0.95, sy + sr * 0.25, sx, sy - sr * 1.25);
      ctx.fill();
      ctx.strokeStyle = '#1e3c5c'; ctx.lineWidth = Math.max(1.1, fr * 0.075); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.beginPath(); ctx.arc(sx - sr * 0.26, sy + sr * 0.05, sr * 0.2, 0, TAU); ctx.fill();
    }
    // —— 嘴 ——
    const mtype = spec.mouth || 'line';
    if (mtype === 'none') return;
    const mx = fx + fr * (spec.mx || 0.2), my = fy + fr * (spec.my || 0.5);
    const mw = fr * (spec.mw || 0.35);
    ctx.strokeStyle = 'rgba(43,29,18,.9)'; ctx.lineWidth = Math.max(1.2, fr * 0.09); ctx.lineCap = 'round';
    if (mtype === 'open') {
      // 张口吼叫：开度随 angry/cryK；獠牙随张口显现
      const openK = Math.max(angry, cry);
      if (openK > 0.06) {
        ctx.fillStyle = '#2a1010';
        ctx.beginPath(); ctx.ellipse(mx, my, mw * (0.5 + 0.5 * openK), mw * (0.16 + 0.42 * openK), 0, 0, TAU); ctx.fill();
        if (spec.fangs) {
          ctx.fillStyle = '#f5ead0';
          const fh = mw * (0.2 + 0.16 * openK);
          ctx.beginPath(); ctx.moveTo(mx - mw * 0.5, my - mw * 0.1); ctx.lineTo(mx - mw * 0.34, my - mw * 0.1 + fh); ctx.lineTo(mx - mw * 0.18, my - mw * 0.1); ctx.closePath(); ctx.fill();
          ctx.beginPath(); ctx.moveTo(mx + mw * 0.18, my - mw * 0.1); ctx.lineTo(mx + mw * 0.34, my - mw * 0.1 + fh); ctx.lineTo(mx + mw * 0.5, my - mw * 0.1); ctx.closePath(); ctx.fill();
        }
      } else {
        ctx.beginPath(); ctx.moveTo(mx - mw * 0.5, my); ctx.lineTo(mx + mw * 0.5, my); ctx.stroke();
      }
    } else if (mtype === 'grin') {
      // 憨厚咧嘴：pain 时倒转为苦相
      ctx.beginPath();
      if (pain > 0.3) ctx.arc(mx, my - mw * 0.3, mw * 0.6, Math.PI * 1.15, Math.PI * 1.85);
      else ctx.arc(mx, my - mw * 0.25, mw * 0.62, 0.25, Math.PI - 0.25);
      ctx.stroke();
    } else if (mtype === 'buck') {
      // 鼠类龅牙
      ctx.beginPath(); ctx.moveTo(mx - mw * 0.4, my); ctx.lineTo(mx + mw * 0.4, my); ctx.stroke();
      ctx.fillStyle = '#fffdf5';
      ctx.fillRect(mx - mw * 0.32, my, mw * 0.28, mw * 0.42);
      ctx.fillRect(mx + mw * 0.04, my, mw * 0.28, mw * 0.42);
    } else if (mtype === 'flat') {
      ctx.beginPath(); ctx.moveTo(mx - mw * 0.5, my); ctx.lineTo(mx + mw * 0.5, my); ctx.stroke();
    } else {
      // line：pain 撇嘴
      ctx.beginPath();
      ctx.moveTo(mx - mw * 0.5, my - pain * mw * 0.2);
      ctx.quadraticCurveTo(mx, my + mw * (0.12 - pain * 0.3), mx + mw * 0.5, my - pain * mw * 0.2);
      ctx.stroke();
    }
  }

  // ---------- T19 尸体系统：死亡倒地 0.5s（后仰失衡→侧倒→压扁渐隐），纯渲染层 ----------
  _pushCorpse(c) {
    if (this.lowFx) { c.t0 = 0; } // lowFx 走快速渐隐分支
    const list = this._corpses;
    if (list.length >= 20) list.shift(); // FIFO 上限
    list.push(c);
  }

  drawCorpses(ctx, time, dt) {
    const list = this._corpses;
    if (!list.length) return;
    const low = this.lowFx;
    const life = low ? 0.3 : 0.5;
    for (let i = list.length - 1; i >= 0; i--) {
      const c = list[i];
      c.t += dt;
      if (c.t >= life) { list.splice(i, 1); continue; }
      const u = c.t / life;
      const R = c.R || 16;
      ctx.save();
      ctx.translate(c.x * CELL, c.y * CELL);
      // 接触影
      ctx.fillStyle = 'rgba(24,38,24,.2)';
      ctx.beginPath(); ctx.ellipse(0, R * 0.5, R * 0.9, R * 0.32, 0, 0, TAU); ctx.fill();
      if (low) {
        // lowFx 降级：不倒地，原地快速渐隐
        ctx.globalAlpha = 1 - u;
        ctx.scale(c.facing || 1, 1);
      } else {
        let rot = 0, sq = 1, sink = 0;
        if (u < 0.3) {
          const q = u / 0.3;
          rot = -0.42 * (1 - (1 - q) * (1 - q)); // 后仰失衡 easeOut
        } else if (u < 0.7) {
          const q = (u - 0.3) / 0.4;
          rot = -0.42 - 0.98 * (q * q * (3 - 2 * q)); // 倒地 70-90°
        } else {
          const q = (u - 0.7) / 0.3;
          rot = -1.4;
          sq = 1 - 0.18 * q;
          sink = 2.2 * q;
          ctx.globalAlpha = 1 - q;
        }
        ctx.translate(0, sink);
        ctx.scale(c.facing || 1, 1);
        ctx.translate(0, R * 0.55);
        ctx.rotate(rot);
        ctx.translate(0, -R * 0.55);
        ctx.scale(1 + 0.12 * (1 - sq) / 0.18, sq); // 压扁（x 微胀 y 压缩）
      }
      // 冻结姿态复用原敌型绘制器（motion=0 冻结动画，hpPct 低呈现战损）
      const S = this._CS;
      S.R = R; S.ph = 0.6; S.t = time; S.id = 0; S.motion = 0; S.low = low;
      S.wind = 0; S.sinceHit = 9; S.stun = false; S.engaged = false; S.flashA = 0;
      S.hpPct = 0.25; S.sumIdx = 0; S.cryK = 0; S.ringK = 0; S.drumK = 0;
      S.healCh = 0; S.healRel = 0; S.small = c.type === 'splitterSmall'; S.flapPh = 0.6;
      S.hitK = 0;
      const type = c.type;
      if (type === 'militia') this._eMilitia(ctx, S);
      else if (type === 'scout') this._eScout(ctx, S);
      else if (type === 'swarm') this._eSwarm(ctx, S);
      else if (type === 'shield') this._eShield(ctx, S);
      else if (type === 'flyer') this._eFlyer(ctx, S);
      else if (type === 'priest') this._ePriest(ctx, S);
      else if (type === 'splitter' || type === 'splitterSmall') this._eSplitter(ctx, S);
      else if (type === 'boss') this._eBoss(ctx, S);
      else if (type === 'wolf') this._eWolf(ctx, S);
      else if (type === 'bat') this._eBat(ctx, S);
      else if (type === 'cavalry') this._eCavalry(ctx, S);
      else if (type === 'shaman') this._eShaman(ctx, S);
      else if (type === 'golem') this._eGolem(ctx, S);
      else if (type === 'warlord') this._eWarlord(ctx, S);
      else if (type === 'titan') this._eTitan(ctx, S);
      else if (type === 'pilgrim') this._ePilgrim(ctx, S);
      else if (type === 'breaker') this._eBreaker(ctx, S);
      else if (type === 'idol') this._eIdol(ctx, S);
      else if (type === 'idolEcho') this._eIdolEcho(ctx, S);
      else if (type === 'toad') this._eToad(ctx, S);
      else if (type === 'sporepod') this._eSporePod(ctx, S);
      else if (type === 'sporeling') this._eSporeling(ctx, S);
      else if (type === 'rockcrab') this._eRockCrab(ctx, S);
      else if (type === 'emberwing') this._eEmberwing(ctx, S);
      else if (type === 'necromancer') this._eNecromancer(ctx, S);
      else if (type === 'toadKing') this._eToadKing(ctx, S);
      else if (type === 'bonelord') this._eBonelord(ctx, S);
      else if (type === 'clockwork') this._eClockwork(ctx, S);
      else if (type === 'hero') this._heroBody(ctx, time, c.pose || null);
      ctx.restore();
    }
  }

  // ================= T23 敌人重绘：彩绘体积 + 材质纹理 + 结构墨线 =================
  // 统一约定：局部原点=敌人中心、面向 +x；R 为视觉半径；光源固定左上；lowFx 走平涂分支。
  // 各型保持原调色身份与全部状态驱动（wind / sinceHit / windK / ph 步态 / cryK / drumK / healCh / sumIdx）。

  // ---- 民兵（草帽麻衣 + 木棒；憨厚咧嘴，蓄势举棒）----

  // ---------- T36 新敌型绘制 ----------
  _eToad(ctx, S) {
    const R = S.R, low = S.low, ph = S.ph, mo = S.motion;
    const K = 'toad' + (S.id || 0) + ':';
    const INKC = '#221a10';
    const hop = Math.abs(Math.sin(ph * 0.9)) * 0.08 * R * mo;
    ctx.save(); ctx.translate(0, -hop);
    for (const sgn of [-1, 1]) {
      ctx.save(); ctx.translate(sgn * R * 0.52, R * 0.28);
      ctx.beginPath(); ctx.ellipse(0, 0, R * 0.34, R * 0.24, sgn * 0.4, 0, TAU);
      ctx.fillStyle = F(ctx, low, K + 'leg' + sgn, -R * 0.35, -R * 0.2, R * 0.35, R * 0.25, [0, '#a8c46a', 0.5, '#6f8f3f', 1, '#3a4a20'], '#6f8f3f');
      ctx.fill(); ink(ctx, INKC, 1.8);
      ctx.restore();
    }
    orb(ctx, low, K + 'body', 0, R * 0.08, R * 0.78, '#cfe08a', '#7a9a44', '#3c4f20', INKC, 2.4, 0.82);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(0, R * 0.08, R * 0.78, R * 0.64, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'leather', 0.7, -R * 0.8, -R * 0.6, R * 1.6, R * 1.4);
      ctx.fillStyle = 'rgba(255,248,210,.32)'; ctx.beginPath(); ctx.ellipse(R * 0.08, R * 0.34, R * 0.5, R * 0.3, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(54,72,26,.55)';
      for (const w of [[-0.42, -0.3, 0.1], [-0.15, -0.42, 0.08], [0.2, -0.38, 0.09], [-0.52, 0.05, 0.08], [0.46, -0.2, 0.07]]) { ctx.beginPath(); ctx.arc(R * w[0], R * w[1], R * w[2], 0, TAU); ctx.fill(); }
      ctx.restore();
      spec(ctx, -R * 0.28, -R * 0.34, R * 0.22, R * 0.1, -0.5, 0.45);
    }
    for (const sgn of [-1, 1]) {
      orb(ctx, low, K + 'bump' + sgn, sgn * R * 0.32, -R * 0.44, R * 0.24, '#e4f0a8', '#86a44a', '#42551f', INKC, 2.1);
      pCirc(ctx, sgn * R * 0.32, -R * 0.46, R * 0.15); ctx.fillStyle = '#fff6c8'; ctx.fill(); ink(ctx, '#2a1c0c', 1.6);
      pEll(ctx, sgn * R * 0.32 + (sgn > 0 ? R * 0.03 : 0), -R * 0.45, R * 0.045, R * 0.11, 0, 0, 0); ctx.fillStyle = '#1a1208'; ctx.fill();
      if (!low) spec(ctx, sgn * R * 0.32 - R * 0.05, -R * 0.52, R * 0.05, R * 0.03, -0.4, 0.8);
    }
    const open = 0.16 + 0.35 * (S.cryK || 0) + 0.04 * Math.sin(S.t * 3);
    ctx.beginPath(); ctx.moveTo(-R * 0.52, R * 0.3); ctx.quadraticCurveTo(0, R * (0.3 + open), R * 0.56, R * 0.26);
    ctx.strokeStyle = '#241208'; ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.stroke();
    if (!low) {
      ctx.fillStyle = 'rgba(90,30,20,.65)';
      ctx.beginPath(); ctx.moveTo(-R * 0.44, R * 0.33); ctx.quadraticCurveTo(0, R * (0.33 + open * 0.7), R * 0.48, R * 0.3); ctx.quadraticCurveTo(0, R * (0.2 + open * 0.5), -R * 0.44, R * 0.33); ctx.fill();
    }
    ctx.restore();
  }

  _eSporePod(ctx, S) {
    const R = S.R, low = S.low, ph = S.ph, mo = S.motion, K = 'spod' + (S.id || 0) + ':';
    const INKC = '#2a2010';
    const wob = Math.sin(ph * 2.1) * 0.14 * mo;
    ctx.save(); ctx.rotate(wob);
    // 根足
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(sgn * R * 0.24, R * 0.5); ctx.quadraticCurveTo(sgn * R * 0.4, R * 0.8, sgn * R * 0.62, R * 0.88);
      ctx.strokeStyle = INKC; ctx.lineWidth = 4.4; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#a8843a'; ctx.lineWidth = 2.2; ctx.stroke();
    }
    // 孢囊身
    orb(ctx, low, K + 'body', 0, 0, R * 0.82, '#f2d688', '#c49a46', '#6a4c1c', INKC, 2.2, 1.08);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(0, 0, R * 0.8, R * 0.86, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'leather', 0.6, -R, -R, R * 2, R * 2);
      for (const p of [[-0.34, -0.2, 0.16], [0.3, -0.08, 0.2], [-0.12, 0.3, 0.14], [0.42, 0.34, 0.11]]) {
        ctx.fillStyle = 'rgba(84,110,32,.55)'; ctx.beginPath(); ctx.arc(R * p[0], R * p[1], R * p[2], 0, TAU); ctx.fill();
      }
      ctx.restore();
    }
    // 顶部菌盖
    ctx.beginPath(); ctx.moveTo(-R * 0.62, -R * 0.4); ctx.quadraticCurveTo(0, -R * 1.24, R * 0.62, -R * 0.4); ctx.quadraticCurveTo(0, -R * 0.62, -R * 0.62, -R * 0.4); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'cap', -R * 0.6, -R * 1.1, R * 0.6, -R * 0.35, [0, '#e8dc9a', 0.5, '#a88a44', 1, '#5a4420'], '#a88a44');
    ctx.fill(); ink(ctx, INKC, 2.2);
    if (!low) { for (const dx of [-0.32, 0.05, 0.34]) { pCirc(ctx, R * dx, -R * 0.82, R * 0.09); ctx.fillStyle = 'rgba(255,246,200,.85)'; ctx.fill(); } }
    // 眼睛（两只小亮眼）
    for (const sgn of [-1, 1]) {
      pCirc(ctx, sgn * R * 0.24, R * 0.02, R * 0.11); ctx.fillStyle = '#1e160a'; ctx.fill();
      if (!low) { pCirc(ctx, sgn * R * 0.24 - R * 0.04, R * 0.0, R * 0.04); ctx.fillStyle = '#e2ffa0'; ctx.fill(); }
    }
    ctx.restore();
  }

  _eSporeling(ctx, S) {
    const R = S.R, low = S.low, ph = S.ph, mo = S.motion, K = 'sp' + (S.id || 0) + ':';
    const INKC = '#2a2010';
    const bounce = Math.abs(Math.sin(ph * 1.6)) * 0.16 * R * mo;
    ctx.save(); ctx.translate(0, -bounce);
    for (const sgn of [-1, 1]) {
      const fx = sgn * R * 0.3, lift = Math.max(0, Math.sin(ph * 1.6 + (sgn > 0 ? 0 : Math.PI))) * R * 0.18 * mo;
      ctx.beginPath(); ctx.moveTo(sgn * R * 0.18, R * 0.4); ctx.lineTo(fx, R * 0.78 - lift);
      ctx.strokeStyle = INKC; ctx.lineWidth = 3.8; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#b8944a'; ctx.lineWidth = 1.8; ctx.stroke();
    }
    orb(ctx, low, K + 'body', 0, 0, R * 0.72, '#f4e4a0', '#c8a850', '#6e5220', INKC, 2.0, 1.0);
    // 嫩芽
    ctx.beginPath(); ctx.moveTo(0, -R * 0.62); ctx.quadraticCurveTo(R * 0.1, -R * 1.16, R * 0.5, -R * 1.24); ctx.quadraticCurveTo(R * 0.26, -R * 0.86, R * 0.12, -R * 0.56); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'spr', 0, -R * 1.2, R * 0.5, -R * 0.56, [0, '#d4ee82', 0.55, '#7fba4a', 1, '#3e6420'], '#7fba4a');
    ctx.fill(); ink(ctx, INKC, 1.6);
    for (const sgn of [-1, 1]) {
      pCirc(ctx, sgn * R * 0.24, -R * 0.04, R * 0.12); ctx.fillStyle = '#1e160a'; ctx.fill();
      if (!low) { pCirc(ctx, sgn * R * 0.24 - R * 0.04, -R * 0.07, R * 0.045); ctx.fillStyle = '#e2ffa0'; ctx.fill(); }
    }
    ctx.restore();
  }

  _eRockCrab(ctx, S) {
    const R = S.R, low = S.low, ph = S.ph, mo = S.motion, K = 'crab' + (S.id || 0) + ':';
    const INKC = '#20160e';
    // 蟹腿 3 对（步态摆动）
    for (const sgn of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const sw = Math.sin(ph + i * 1.4 + (sgn > 0 ? 0 : Math.PI)) * 0.16 * R * mo;
        const bx = sgn * R * (0.32 + i * 0.14), by = R * 0.26;
        const kx = bx + sgn * R * 0.34, ky = by - R * 0.1 + sw;
        const fx = bx + sgn * R * 0.56, fy = by + R * 0.42 - sw * 0.5;
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(kx, ky, fx, fy);
        ctx.strokeStyle = INKC; ctx.lineWidth = 6.0; ctx.lineCap = 'round'; ctx.stroke();
        ctx.strokeStyle = lit('#9a7a62', sgn < 0 ? 0.22 : -0.1); ctx.lineWidth = 3.2; ctx.stroke();
      }
    }
    // 岩壳（半圆石甲 + 裂纹）
    ctx.beginPath(); ctx.moveTo(-R * 0.78, R * 0.24); ctx.quadraticCurveTo(-R * 0.82, -R * 0.62, 0, -R * 0.72); ctx.quadraticCurveTo(R * 0.82, -R * 0.62, R * 0.78, R * 0.24); ctx.quadraticCurveTo(0, R * 0.42, -R * 0.78, R * 0.24); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'shell', -R * 0.8, -R * 0.7, R * 0.8, R * 0.3, [0, '#c4b29a', 0.4, '#8a7460', 0.78, '#5e4e40', 1, '#2e2620'], '#8a7460');
    ctx.fill(); ink(ctx, INKC, 2.4);
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'rock', 0.85, -R * 0.8, -R * 0.74, R * 1.6, R * 1.1);
      ctx.strokeStyle = 'rgba(30,20,12,.6)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(-R * 0.3, -R * 0.64); ctx.lineTo(-R * 0.12, -R * 0.3); ctx.lineTo(-R * 0.28, -R * 0.02); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(R * 0.36, -R * 0.5); ctx.lineTo(R * 0.24, -R * 0.18); ctx.stroke();
      ctx.restore();
      spec(ctx, -R * 0.32, -R * 0.5, R * 0.26, R * 0.1, -0.4, 0.4);
    }
    // 大螯 2（前举）
    for (const sgn of [-1, 1]) {
      const open = 0.35 + 0.3 * Math.sin(S.t * 2.4 + (sgn > 0 ? 0 : 1.5)) + 0.4 * S.wind;
      ctx.save(); ctx.translate(sgn * R * 0.62, R * 0.02); ctx.rotate(sgn * (0.3 + 0.16 * Math.sin(S.t * 2 + 1)));
      pEll(ctx, 0, 0, R * 0.3, R * 0.22, 0, 0, 0);
      ctx.fillStyle = F(ctx, low, K + 'claw' + sgn, -R * 0.3, -R * 0.24, R * 0.3, R * 0.24, sgn < 0 ? [0, '#b8a48c', 0.5, '#7e6a58', 1, '#3e342a'] : [0, '#9a8874', 0.5, '#6a5a4a', 1, '#2e2620'], '#7e6a58');
      ctx.fill(); ink(ctx, INKC, 2.0);
      for (const s2 of [-1, 1]) {
        ctx.save(); ctx.rotate(s2 * (open * 0.6));
        ctx.beginPath(); ctx.moveTo(R * 0.12, s2 * R * 0.06); ctx.quadraticCurveTo(R * 0.46, s2 * R * 0.16, R * 0.52, s2 * R * 0.02); ctx.quadraticCurveTo(R * 0.36, s2 * R * 0.0, R * 0.14, s2 * R * 0.0); ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'pin' + sgn + s2, 0, -R * 0.1, R * 0.5, R * 0.1, [0, '#d8b294', 0.5, '#96705a', 1, '#40281c'], '#96705a');
        ctx.fill(); ink(ctx, INKC, 1.7);
        ctx.restore();
      }
      ctx.restore();
    }
    // 眼柄 + 眼
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(sgn * R * 0.2, -R * 0.34); ctx.lineTo(sgn * R * 0.28, -R * 0.62);
      ctx.strokeStyle = INKC; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#a08a72'; ctx.lineWidth = 2; ctx.stroke();
      pCirc(ctx, sgn * R * 0.28, -R * 0.66, R * 0.13); ctx.fillStyle = '#f6e9b0'; ctx.fill(); ink(ctx, '#2a1c0c', 1.5);
      pCirc(ctx, sgn * R * 0.28, -R * 0.66, R * 0.06); ctx.fillStyle = '#1c140a'; ctx.fill();
    }
  }

  _eEmberwing(ctx, S) {
    const R = S.R, low = S.low, t = S.t, mo = S.motion, K = 'ew' + (S.id || 0) + ':';
    const INKC = '#2a160c';
    const fl = Math.sin(t * 11 + S.flapPh) * 0.6 * mo;
    // 双翼（焰羽）
    for (const sgn of [-1, 1]) {
      ctx.save(); ctx.translate(sgn * R * 0.08, -R * 0.06); ctx.rotate(sgn * (-0.2 + fl)); ctx.scale(sgn, 1);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(R * 0.5, -R * 0.52, R * 1.26, -R * 0.44);
      ctx.quadraticCurveTo(R * 0.98, -R * 0.12, R * 1.06, R * 0.06); ctx.quadraticCurveTo(R * 0.74, R * 0.02, R * 0.66, R * 0.22);
      ctx.quadraticCurveTo(R * 0.4, R * 0.12, R * 0.28, R * 0.3); ctx.quadraticCurveTo(R * 0.14, R * 0.14, 0, R * 0.14); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'wing' + sgn, 0, -R * 0.5, R * 1.2, R * 0.3, [0, '#ffe08a', 0.32, '#ff9d3c', 0.66, '#d8501e', 1, '#6a1c0c'], '#e0782e');
      ctx.fill(); ink(ctx, INKC, 1.8);
      if (!low) {
        ctx.strokeStyle = 'rgba(96,28,10,.6)'; ctx.lineWidth = Math.max(1, R * 0.05); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(R * 0.06, R * 0.02); ctx.quadraticCurveTo(R * 0.5, -R * 0.34, R * 1.16, -R * 0.38); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(R * 0.06, R * 0.06); ctx.quadraticCurveTo(R * 0.46, R * 0.0, R * 0.86, R * 0.04); ctx.stroke();
      }
      ctx.restore();
    }
    // 尾焰
    ctx.beginPath(); ctx.moveTo(-R * 0.42, R * 0.06); ctx.quadraticCurveTo(-R * 0.96, R * 0.02, -R * 1.12, R * 0.3); ctx.quadraticCurveTo(-R * 0.78, R * 0.28, -R * 0.66, R * 0.46); ctx.quadraticCurveTo(-R * 0.52, R * 0.28, -R * 0.36, R * 0.26); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'tail', -R * 1.1, 0, -R * 0.36, R * 0.46, [0, '#ffd36a', 0.45, '#f07a2e', 1, '#7a200c'], '#e0782e');
    ctx.fill(); ink(ctx, INKC, 1.6);
    // 身体
    orb(ctx, low, K + 'body', 0, 0, R * 0.42, '#ffe4a0', '#e08a3a', '#6e2810', INKC, 2.0, 0.9);
    // 头部 + 喙 + 眼
    pCirc(ctx, R * 0.36, -R * 0.16, R * 0.24); ctx.fillStyle = low ? '#e8a04a' : RG(ctx, K + 'head', R * 0.32, -R * 0.2, 1, R * 0.3, [0, '#fff0b8', 0.5, '#e8943e', 1, '#7a3010']); ctx.fill(); ink(ctx, INKC, 1.7);
    ctx.beginPath(); ctx.moveTo(R * 0.54, -R * 0.2); ctx.lineTo(R * 0.86, -R * 0.08); ctx.lineTo(R * 0.54, -R * 0.02); ctx.closePath();
    ctx.fillStyle = '#ffd04a'; ctx.fill(); ink(ctx, INKC, 1.4);
    pCirc(ctx, R * 0.42, -R * 0.22, R * 0.075); ctx.fillStyle = '#24120a'; ctx.fill();
    if (!low) pCirc(ctx, R * 0.4, -R * 0.24, R * 0.028); ctx.fillStyle = '#fff'; ctx.fill();
    // 爪
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(-R * 0.04, R * 0.34); ctx.lineTo(sgn * R * 0.12, R * 0.52); ctx.lineTo(sgn * R * 0.24, R * 0.38);
      ctx.strokeStyle = '#ffcf6a'; ctx.lineWidth = 2.0; ctx.lineCap = 'round'; ctx.stroke();
    }
  }

  _eNecromancer(ctx, S) {
    const R = S.R, low = S.low, ph = S.ph, mo = S.motion, t = S.t, K = 'necro' + (S.id || 0) + ':';
    const INKC = '#1a1020';
    const sway = Math.sin(ph) * 0.04 * R * mo;
    ctx.save(); ctx.translate(0, sway);
    // 长袍（暗紫破摆）
    ctx.beginPath(); ctx.moveTo(-R * 0.42, -R * 0.46); ctx.quadraticCurveTo(-R * 0.7, R * 0.34, -R * 0.78, R * 0.72);
    ctx.lineTo(-R * 0.32, R * 0.62); ctx.lineTo(-R * 0.1, R * 0.78); ctx.lineTo(R * 0.16, R * 0.64); ctx.lineTo(R * 0.46, R * 0.76);
    ctx.quadraticCurveTo(R * 0.6, R * 0.24, R * 0.44, -R * 0.46); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'robe', -R * 0.6, -R * 0.5, R * 0.6, R * 0.76, [0, '#a482d4', 0.35, '#6a4a9a', 0.75, '#3c2a60', 1, '#1e1636'], '#5a4088');
    ctx.fill(); ink(ctx, INKC, 2.2);
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.8, -R * 0.8, -R * 0.5, R * 1.6, R * 1.3); ctx.strokeStyle = 'rgba(200,255,140,.5)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(-R * 0.2, R * 0.1); ctx.lineTo(R * 0.06, R * 0.5); ctx.lineTo(-R * 0.08, R * 0.62); ctx.stroke(); ctx.restore(); }
    // 兜帽
    ctx.beginPath(); ctx.moveTo(-R * 0.46, -R * 0.42); ctx.quadraticCurveTo(-R * 0.34, -R * 1.04, R * 0.08, -R * 1.0); ctx.quadraticCurveTo(R * 0.44, -R * 0.92, R * 0.46, -R * 0.42); ctx.quadraticCurveTo(0, -R * 0.28, -R * 0.46, -R * 0.42); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'hood', -R * 0.44, -R * 1.0, R * 0.44, -R * 0.3, [0, '#b492e4', 0.4, '#6e4c9e', 1, '#2c1e4a'], '#5a4088');
    ctx.fill(); ink(ctx, INKC, 2.1);
    // 骷髅脸（暗窝 + 绿焰眼）
    pEll(ctx, R * 0.06, -R * 0.6, R * 0.26, R * 0.3, 0, 0, 0); ctx.fillStyle = low ? '#d8d2c4' : RG(ctx, K + 'skull', R * 0.02, -R * 0.62, 1, R * 0.32, [0, '#f4efe0', 0.6, '#c8c0ac', 1, '#6f6858']); ctx.fill(); ink(ctx, '#221c14', 1.5);
    for (const sgn of [-1, 1]) {
      pCirc(ctx, R * (0.06 + sgn * 0.1), -R * 0.64, R * 0.075); ctx.fillStyle = '#1a1208'; ctx.fill();
      if (!low) { this._glowAt(ctx, '#9bff5a', R * (0.06 + sgn * 0.1), -R * 0.64, R * 0.2, 0.5); pCirc(ctx, R * (0.06 + sgn * 0.1), -R * 0.64, R * 0.04); ctx.fillStyle = '#c8ff7a'; ctx.fill(); }
    }
    // 法杖（前举，骷髅杖头绿焰）
    const stx = R * 0.56, sty = -R * 0.1;
    ctx.strokeStyle = '#1c140e'; ctx.lineWidth = 4.6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(stx, R * 0.66); ctx.quadraticCurveTo(stx + R * 0.1, R * 0.16, stx - R * 0.02, sty - R * 0.42); ctx.stroke();
    ctx.strokeStyle = '#8a6a42'; ctx.lineWidth = 2.4; ctx.stroke();
    pCirc(ctx, stx - R * 0.02, sty - R * 0.52, R * 0.17); ctx.fillStyle = '#e8e0cc'; ctx.fill(); ink(ctx, '#221c14', 1.5);
    pCirc(ctx, stx - R * 0.08, sty - R * 0.55, R * 0.04); ctx.fillStyle = '#1a1208'; ctx.fill();
    pCirc(ctx, stx + R * 0.04, sty - R * 0.55, R * 0.04); ctx.fillStyle = '#1a1208'; ctx.fill();
    if (!low) { this._glowAt(ctx, '#9bff5a', stx - R * 0.02, sty - R * 0.6, R * 0.42, 0.45 + (S.healCh || S.healRel || 0) * 0.3); pCirc(ctx, stx - R * 0.02, sty - R * 0.52, R * 0.06); ctx.fillStyle = '#c8ff7a'; ctx.fill(); }
    // 施法治疗绿环
    const hk = Math.max(S.healCh || 0, S.healRel || 0);
    if (hk > 0.02 && !low) {
      ctx.globalAlpha *= 0.5 * hk;
      ctx.strokeStyle = '#9bff5a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(0, R * 0.6, R * (0.9 + 0.4 * (1 - hk)), R * (0.34 + 0.16 * (1 - hk)), 0, 0, TAU); ctx.stroke();
      ctx.globalAlpha /= 0.5 * hk;
    }
    ctx.restore();
  }

  _eToadKing(ctx, S) {
    const R = S.R, low = S.low, ph = S.ph, mo = S.motion, t = S.t, K = 'tk' + (S.id || 0) + ':';
    const INKC = '#1c160c';
    const hop = Math.abs(Math.sin(ph * 0.8)) * 0.06 * R * mo;
    ctx.save(); ctx.translate(0, -hop);
    // 后腿
    for (const sgn of [-1, 1]) {
      ctx.save(); ctx.translate(sgn * R * 0.56, R * 0.3);
      pEll(ctx, 0, 0, R * 0.34, R * 0.26, sgn * 0.35, 0, 0);
      ctx.fillStyle = F(ctx, low, K + 'leg' + sgn, -R * 0.3, -R * 0.24, R * 0.3, R * 0.24, [0, '#a8c26a', 0.5, '#688a3c', 1, '#2e3e18'], '#688a3c');
      ctx.fill(); ink(ctx, INKC, 2.2);
      ctx.restore();
    }
    // 巨躯
    orb(ctx, low, K + 'body', 0, R * 0.06, R * 0.82, '#d2e48e', '#78983f', '#35481a', INKC, 2.7, 0.82);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(0, R * 0.06, R * 0.82, R * 0.68, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'leather', 0.6, -R * 0.9, -R * 0.6, R * 1.8, R * 1.4);
      ctx.fillStyle = 'rgba(255,248,200,.36)'; ctx.beginPath(); ctx.ellipse(0, R * 0.38, R * 0.5, R * 0.3, 0, 0, TAU); ctx.fill();
      // 月纹（浅色新月 + 疣粒）
      ctx.strokeStyle = 'rgba(255,244,180,.75)'; ctx.lineWidth = R * 0.09; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(0, R * 0.34, R * 0.22, 0.5, 4.6); ctx.stroke();
      ctx.fillStyle = 'rgba(50,68,24,.55)';
      for (const w of [[-0.5, -0.34, 0.08], [-0.2, -0.46, 0.07], [0.16, -0.44, 0.08], [0.5, -0.28, 0.07], [-0.6, 0.06, 0.06]]) { ctx.beginPath(); ctx.arc(R * w[0], R * w[1], R * w[2], 0, TAU); ctx.fill(); }
      ctx.restore();
      spec(ctx, -R * 0.32, -R * 0.36, R * 0.22, R * 0.09, -0.5, 0.45);
    }
    // 双眼
    for (const sgn of [-1, 1]) {
      orb(ctx, low, K + 'bump' + sgn, sgn * R * 0.32, -R * 0.46, R * 0.25, '#f0f8b8', '#8caa4c', '#40521e', INKC, 2.4);
      pCirc(ctx, sgn * R * 0.32, -R * 0.48, R * 0.16); ctx.fillStyle = '#fff8cc'; ctx.fill(); ink(ctx, '#2a1c0c', 1.8);
      const pk = (S.cryK || 0) > 0.2 ? '#e0402a' : '#1a1208';
      pEll(ctx, sgn * R * 0.32 + (sgn > 0 ? R * 0.03 : 0), -R * 0.47, R * 0.05, R * 0.12, 0, 0, 0); ctx.fillStyle = pk; ctx.fill();
      if (!low) spec(ctx, sgn * R * 0.32 - R * 0.05, -R * 0.55, R * 0.055, R * 0.032, -0.4, 0.85);
    }
    // 大嘴（cryK 怒吼）
    const open = 0.16 + 0.5 * (S.cryK || 0) + 0.03 * Math.sin(t * 3);
    ctx.beginPath(); ctx.moveTo(-R * 0.54, R * 0.3); ctx.quadraticCurveTo(0, R * (0.3 + open), R * 0.58, R * 0.26);
    ctx.strokeStyle = '#221008'; ctx.lineWidth = 3.0; ctx.lineCap = 'round'; ctx.stroke();
    if (!low) {
      ctx.fillStyle = 'rgba(96,28,18,.7)';
      ctx.beginPath(); ctx.moveTo(-R * 0.46, R * 0.33); ctx.quadraticCurveTo(0, R * (0.33 + open * 0.75), R * 0.5, R * 0.3); ctx.quadraticCurveTo(0, R * (0.18 + open * 0.5), -R * 0.46, R * 0.33); ctx.fill();
    }
    // 芦苇金冠（三尖 + 宝石）
    ctx.beginPath(); ctx.moveTo(-R * 0.36, -R * 0.66); ctx.lineTo(-R * 0.42, -R * 0.96); ctx.lineTo(-R * 0.2, -R * 0.8); ctx.lineTo(0, -R * 1.08); ctx.lineTo(R * 0.2, -R * 0.8); ctx.lineTo(R * 0.42, -R * 0.96); ctx.lineTo(R * 0.36, -R * 0.66); ctx.quadraticCurveTo(0, -R * 0.56, -R * 0.36, -R * 0.66); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'crown', -R * 0.4, -R * 1.08, R * 0.4, -R * 0.6, [0, '#ffe98a', 0.45, '#e2b23e', 1, '#7a5210'], '#d8aa3a');
    ctx.fill(); ink(ctx, INKC, 2.2);
    pCirc(ctx, 0, -R * 0.78, R * 0.08); ctx.fillStyle = '#4fe0c8'; ctx.fill(); ink(ctx, '#0e3a34', 1.4);
    ctx.restore();
  }

  _eBonelord(ctx, S) {
    const R = S.R, low = S.low, t = S.t, mo = S.motion, ph = S.ph, K = 'bl' + (S.id || 0) + ':';
    const INKC = '#1a1610';
    const fl = Math.sin(t * 5.2 + ph * 0.4) * 0.32 * mo;
    // 骨翼（两侧，破膜 + 翼指骨）
    for (const sgn of [-1, 1]) {
      ctx.save(); ctx.translate(sgn * R * 0.12, -R * 0.2); ctx.rotate(sgn * (-0.28 + fl)); ctx.scale(sgn, 1);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(R * 0.6, -R * 0.9, R * 1.55, -R * 0.72);
      ctx.quadraticCurveTo(R * 1.24, -R * 0.3, R * 1.36, -R * 0.06); ctx.quadraticCurveTo(R * 0.98, -R * 0.14, R * 0.9, R * 0.14);
      ctx.quadraticCurveTo(R * 0.56, R * 0.02, R * 0.42, R * 0.28); ctx.quadraticCurveTo(R * 0.2, R * 0.12, 0, R * 0.18); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'wing' + sgn, 0, -R * 0.8, R * 1.4, R * 0.3, [0, '#d8cfb4', 0.3, '#8a8068', 0.62, '#4e4638', 0.85, '#2a241e', 1, '#16120e'], '#5a5242');
      ctx.fill(); ink(ctx, INKC, 2.2);
      if (!low) {
        ctx.save(); ctx.clip(); TEX(ctx, 'leather', 0.6, 0, -R * 0.9, R * 1.5, R * 1.1);
        ctx.strokeStyle = 'rgba(232,222,196,.8)'; ctx.lineWidth = R * 0.06; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(R * 0.08, -R * 0.04); ctx.quadraticCurveTo(R * 0.64, -R * 0.62, R * 1.46, -R * 0.7); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(R * 0.08, R * 0.04); ctx.quadraticCurveTo(R * 0.6, -R * 0.16, R * 1.24, -R * 0.1); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(R * 0.06, R * 0.1); ctx.quadraticCurveTo(R * 0.42, R * 0.08, R * 0.82, R * 0.12); ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }
    // 尾骨
    ctx.beginPath(); ctx.moveTo(-R * 0.52, R * 0.24); ctx.quadraticCurveTo(-R * 1.16, R * 0.34, -R * 1.34, R * 0.72); ctx.quadraticCurveTo(-R * 1.02, R * 0.52, -R * 0.86, R * 0.7);
    ctx.strokeStyle = INKC; ctx.lineWidth = 5.4; ctx.lineCap = 'round'; ctx.stroke(); ctx.strokeStyle = '#dcd2b8'; ctx.lineWidth = 2.6; ctx.stroke();
    // 肋骨躯干
    orb(ctx, low, K + 'rib', -R * 0.14, R * 0.14, R * 0.46, '#f0e6cc', '#b0a488', '#4e4636', INKC, 2.3, 0.86);
    if (!low) {
      ctx.strokeStyle = 'rgba(42,34,24,.65)'; ctx.lineWidth = Math.max(1.4, R * 0.055);
      for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(-R * 0.14 + i * R * 0.16, R * 0.02); ctx.quadraticCurveTo(-R * 0.04 + i * R * 0.16, R * 0.2, -R * 0.16 + i * R * 0.16, R * 0.42); ctx.stroke(); }
    }
    // 颈骨
    for (let i = 0; i < 3; i++) {
      pCirc(ctx, R * (0.14 + i * 0.13), -R * (0.16 + i * 0.08), R * 0.1); ctx.fillStyle = '#e6dcc2'; ctx.fill(); ink(ctx, INKC, 1.8);
    }
    // 龙头骨
    const hx = R * 0.52, hy = -R * 0.46;
    ctx.beginPath(); ctx.moveTo(hx - R * 0.26, hy + R * 0.1); ctx.quadraticCurveTo(hx - R * 0.18, hy - R * 0.34, hx + R * 0.16, hy - R * 0.3);
    ctx.lineTo(hx + R * 0.56, hy - R * 0.12); ctx.lineTo(hx + R * 0.48, hy + R * 0.08); ctx.lineTo(hx + R * 0.16, hy + R * 0.16); ctx.quadraticCurveTo(hx + R * 0.02, hy + R * 0.3, hx - R * 0.12, hy + R * 0.28); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'skull', hx - R * 0.2, hy - R * 0.34, hx + R * 0.5, hy + R * 0.24, [0, '#f6eed6', 0.45, '#c4b99c', 1, '#5c5340'], '#c4b99c');
    ctx.fill(); ink(ctx, INKC, 2.4);
    // 弯角 2
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(hx - R * 0.04 + sgn * R * 0.06, hy - R * 0.24); ctx.quadraticCurveTo(hx - R * 0.3 + sgn * R * 0.16, hy - R * 0.7, hx - R * 0.06 + sgn * R * 0.42, hy - R * 0.78);
      ctx.quadraticCurveTo(hx + R * 0.0 + sgn * R * 0.2, hy - R * 0.5, hx + R * 0.12 + sgn * R * 0.04, hy - R * 0.26); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'horn' + sgn, hx - R * 0.2, hy - R * 0.76, hx + R * 0.3, hy - R * 0.22, [0, '#f0e6ca', 0.5, '#b2a584', 1, '#544a36'], '#b2a584');
      ctx.fill(); ink(ctx, INKC, 2.0);
    }
    // 绿焰眼窝
    pEll(ctx, hx + R * 0.14, hy - R * 0.06, R * 0.1, R * 0.085, 0, 0, 0); ctx.fillStyle = '#141008'; ctx.fill();
    if (!low) { this._glowAt(ctx, '#9bff5a', hx + R * 0.14, hy - R * 0.06, R * 0.26, 0.55); pCirc(ctx, hx + R * 0.14, hy - R * 0.06, R * 0.04); ctx.fillStyle = '#d8ff8a'; ctx.fill(); }
    // 下颌（cryK 张开） + 獠牙
    const jaw = (S.cryK || 0) * 0.3 + 0.05 + 0.05 * Math.sin(t * 2.2);
    ctx.save(); ctx.translate(hx + R * 0.1, hy + R * 0.16); ctx.rotate(jaw);
    ctx.beginPath(); ctx.moveTo(-R * 0.24, 0); ctx.lineTo(R * 0.32, R * 0.04); ctx.lineTo(R * 0.42, R * 0.16); ctx.lineTo(-R * 0.12, R * 0.2); ctx.closePath();
    ctx.fillStyle = '#d8cfb4'; ctx.fill(); ink(ctx, INKC, 2.0);
    ctx.restore();
    if (!low) {
      ctx.fillStyle = '#fffbe8';
      for (const dx of [0.26, 0.36, 0.44]) { ctx.beginPath(); ctx.moveTo(hx + R * dx, hy + R * 0.06); ctx.lineTo(hx + R * (dx + 0.03), hy + R * 0.22); ctx.lineTo(hx + R * (dx + 0.07), hy + R * 0.06); ctx.closePath(); ctx.fill(); }
    }
  }

  _eClockwork(ctx, S) {
    const R = S.R, low = S.low, t = S.t, ph = S.ph, mo = S.motion, K = 'cw' + (S.id || 0) + ':';
    const INKC = '#1a140a';
    const stomp = Math.sin(ph * 1.4) * 0.05 * R * mo;
    // 粗腿 2
    for (const sgn of [-1, 1]) {
      ctx.save(); ctx.translate(sgn * R * 0.34, R * 0.44);
      pRr(ctx, -R * 0.16, -R * 0.06, R * 0.32, R * 0.42, R * 0.08);
      ctx.fillStyle = F(ctx, low, K + 'leg' + sgn, -R * 0.16, -R * 0.06, R * 0.16, R * 0.36, [0, '#e0b86a', 0.45, '#a67a34', 1, '#4a3010'], '#a67a34');
      ctx.fill(); ink(ctx, INKC, 2.2);
      pRr(ctx, -R * 0.22, R * 0.26, R * 0.44, R * 0.16, R * 0.06); ctx.fillStyle = '#8a6a36'; ctx.fill(); ink(ctx, INKC, 1.8);
      ctx.restore();
    }
    ctx.save(); ctx.translate(0, stomp);
    // 肩甲齿轮 2（旋转）
    for (const sgn of [-1, 1]) {
      const gx = sgn * R * 0.66, gy = -R * 0.1;
      ctx.save(); ctx.translate(gx, gy); ctx.rotate(t * (sgn > 0 ? 0.7 : -0.7));
      ctx.beginPath();
      for (let i = 0; i < 8; i++) { const a = i * TAU / 8; const rr = i % 2 ? R * 0.24 : R * 0.3; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
      ctx.closePath(); ctx.fillStyle = low ? '#b08a3a' : RG(ctx, K + 'gear' + sgn, -R * 0.06, -R * 0.06, 1, R * 0.34, [0, '#ffe29a', 0.5, '#c89a3a', 1, '#5a3c10']); ctx.fill(); ink(ctx, INKC, 2.0);
      pCirc(ctx, 0, 0, R * 0.1); ctx.fillStyle = '#4a3414'; ctx.fill();
      ctx.restore();
    }
    // 主躯干（锅炉铁桶 + 铆钉）
    pRr(ctx, -R * 0.52, -R * 0.46, R * 1.04, R * 1.0, R * 0.16);
    ctx.fillStyle = F(ctx, low, K + 'body', -R * 0.52, -R * 0.46, R * 0.52, R * 0.54, [0, '#e8c47a', 0.4, '#b08640', 0.8, '#6a4a1c', 1, '#32220c'], '#b08640');
    ctx.fill(); ink(ctx, INKC, 2.6);
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.75, -R * 0.54, -R * 0.48, R * 1.08, R * 1.04); ctx.restore(); }
    // 胸口钟面
    pCirc(ctx, R * 0.02, 0, R * 0.34); ctx.fillStyle = low ? '#f0e8d0' : RG(ctx, K + 'dial', 0, -R * 0.02, 1, R * 0.36, [0, '#fffbe8', 0.6, '#e4dcc0', 1, '#a89c78']); ctx.fill(); ink(ctx, INKC, 2.2);
    ctx.strokeStyle = '#5a4a2c'; ctx.lineWidth = 1.6;
    for (let i = 0; i < 12; i++) { const a = i * TAU / 12; ctx.beginPath(); ctx.moveTo(R * 0.02 + Math.cos(a) * R * 0.27, Math.sin(a) * R * 0.27); ctx.lineTo(R * 0.02 + Math.cos(a) * R * 0.31, Math.sin(a) * R * 0.31); ctx.stroke(); }
    const handA = t * (S.wind > 0.2 ? 5 : 1.6);
    ctx.strokeStyle = '#2a1c0a'; ctx.lineCap = 'round';
    ctx.lineWidth = R * 0.06; ctx.beginPath(); ctx.moveTo(R * 0.02, 0); ctx.lineTo(R * 0.02 + Math.cos(handA) * R * 0.2, Math.sin(handA) * R * 0.2); ctx.stroke();
    ctx.lineWidth = R * 0.045; ctx.beginPath(); ctx.moveTo(R * 0.02, 0); ctx.lineTo(R * 0.02 + Math.cos(handA * 0.25 + 1.2) * R * 0.25, Math.sin(handA * 0.25 + 1.2) * R * 0.25); ctx.stroke();
    pCirc(ctx, R * 0.02, 0, R * 0.055); ctx.fillStyle = '#ffb347'; ctx.fill();
    // 头部（黄铜圆顶 + 独眼炉灯）
    pRr(ctx, -R * 0.34, -R * 0.02 - R * 0.94, R * 0.68, R * 0.5, R * 0.16); ctx.fillStyle = F(ctx, low, K + 'head', -R * 0.34, -R * 0.96, R * 0.34, -R * 0.44, [0, '#f0d28a', 0.45, '#b68c44', 1, '#4e3612'], '#b68c44'); ctx.fill(); ink(ctx, INKC, 2.4);
    pCirc(ctx, R * 0.06, -R * 0.7, R * 0.17); ctx.fillStyle = '#241408'; ctx.fill(); ink(ctx, '#0e0804', 2.0);
    const eyeC = (S.cryK || 0) > 0.2 ? '#ff5a2a' : '#ffb347';
    if (!low) this._glowAt(ctx, eyeC, R * 0.06, -R * 0.7, R * 0.42, 0.65);
    pCirc(ctx, R * 0.06, -R * 0.7, R * 0.085); ctx.fillStyle = eyeC; ctx.fill();
    if (!low) pCirc(ctx, R * 0.04, -R * 0.72, R * 0.03); ctx.fillStyle = '#fff6d8'; ctx.fill();
    // 顶部烟囱 + 蒸汽
    pRr(ctx, -R * 0.16, -R * 1.16, R * 0.24, R * 0.24, R * 0.05); ctx.fillStyle = '#8a6a36'; ctx.fill(); ink(ctx, INKC, 1.8);
    if (!low) {
      for (let i = 0; i < 3; i++) {
        const u = ((t * 0.7 + i * 0.33) % 1);
        ctx.globalAlpha *= 0.5 * (1 - u);
        pCirc(ctx, -R * 0.04 + Math.sin(t * 3 + i * 2) * R * 0.12, -R * 1.2 - u * R * 0.6, R * (0.1 + 0.12 * u)); ctx.fillStyle = 'rgba(230,220,200,.8)'; ctx.fill();
        ctx.globalAlpha /= (0.5 * (1 - u)) || 1;
      }
    }
    // 巨拳 2（活塞臂）
    for (const sgn of [-1, 1]) {
      const swing = 0.3 * Math.sin(ph * 1.4 + (sgn > 0 ? 0 : Math.PI)) * mo;
      ctx.save(); ctx.translate(sgn * R * 0.78, R * 0.2); ctx.rotate(swing);
      pRr(ctx, -R * 0.12, -R * 0.4, R * 0.24, R * 0.42, R * 0.08); ctx.fillStyle = '#a67a34'; ctx.fill(); ink(ctx, INKC, 1.9);
      pRr(ctx, -R * 0.2, 0, R * 0.4, R * 0.34, R * 0.1);
      ctx.fillStyle = F(ctx, low, K + 'fist' + sgn, -R * 0.2, 0, R * 0.2, R * 0.34, [0, '#f0cc80', 0.45, '#b08640', 1, '#4a3010'], '#b08640');
      ctx.fill(); ink(ctx, INKC, 2.2);
      ctx.strokeStyle = 'rgba(60,40,12,.7)'; ctx.lineWidth = 1.4;
      for (const dx of [-0.08, 0.04]) { ctx.beginPath(); ctx.moveTo(R * dx, R * 0.08); ctx.lineTo(R * dx, R * 0.28); ctx.stroke(); }
      ctx.restore();
    }
    ctx.restore();
  }

  _eMilitia(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion;
    const K = 'mil:';
    const INKC = '#2a1708';
    const stride = Math.sin(ph);
    ctx.save();
    ctx.translate(0, Math.sin(2 * ph) * 0.045 * R * mo);

    // 远侧手臂（持棒，画在身后）
    const swingK = S.wind * 0.55 + (S.sinceHit < 0.3 ? Math.sin(Math.min(1, S.sinceHit / 0.3) * Math.PI) * 1.0 : 0);
    ctx.save();
    ctx.translate(-R * 0.66, -R * 0.2);
    ctx.rotate(-0.42 - swingK);
    // 木棒（锥形 + 木纹 + 铁钉箍）
    ctx.beginPath();
    ctx.moveTo(-R * 0.11, R * 0.1); ctx.lineTo(R * 0.11, R * 0.1);
    ctx.lineTo(R * 0.17, -R * 1.0); ctx.quadraticCurveTo(0, -R * 1.16, -R * 0.17, -R * 1.0); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'club', -R * 0.17, -R * 1.1, R * 0.17, R * 0.12, [0, '#e6b87c', 0.32, '#b5844c', 0.72, '#7a4e24', 1, '#3a220e'], '#a87840');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (1.7));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'wood', 0.9, -R * 0.2, -R * 1.2, R * 0.4, R * 1.35);
      ctx.fillStyle = 'rgba(30,14,4,.3)'; ctx.fillRect(R * 0.02, -R * 1.2, R * 0.2, R * 1.4);
      ctx.restore();
      // 铁钉 3 枚
      for (const p of [[-R * 0.04, -R * 0.86], [R * 0.06, -R * 0.72], [-R * 0.07, -R * 0.6]]) { pCirc(ctx, p[0], p[1], R * 0.05); ctx.fillStyle = '#e2eaf4'; ctx.fill(); ink(ctx, '#141c28', 0.8); }
    }
    // 握棒手
    orb(ctx, low, K + 'fistB', 0, R * 0.08, R * 0.17, '#ffe2b4', '#e0b484', '#8a5a34', INKC, 1.4);
    ctx.restore();

    // 双腿（麻布裤 + 布鞋）
    eLegs(ctx, low, R, K, ph, ['#b58a56', '#8a6a44', '#4c3822', INKC], { hipX: 0.3, hipY: 0.0, footY: 0.9, w: 0.145, boot: '#5c3d22' });

    // 躯干：麻布短褐（宽肩收腰弧面 + 布纹 + 衣褶 + 斜襟麻绳）
    ctx.beginPath();
    ctx.moveTo(-R * 0.6, -R * 0.72);
    ctx.quadraticCurveTo(-R * 0.74, -R * 0.32, -R * 0.58, R * 0.02);
    ctx.quadraticCurveTo(-R * 0.56, R * 0.12, -R * 0.48, R * 0.16);
    ctx.lineTo(R * 0.5, R * 0.16);
    ctx.quadraticCurveTo(R * 0.62, R * 0.02, R * 0.66, -R * 0.32);
    ctx.quadraticCurveTo(R * 0.66, -R * 0.72, R * 0.34, -R * 0.86);
    ctx.quadraticCurveTo(0, -R * 0.96, -R * 0.34, -R * 0.86);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'tunic', -R, -R, R, R * 0.16, [0, '#f6cc94', 0.26, '#dc9f62', 0.58, '#b2763e', 0.84, '#70461f', 1, '#3a2210'], '#c08a55');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.1));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'cloth', 0.85, -R, -R, R * 2, R * 1.2);
      // 右半背光
      ctx.fillStyle = 'rgba(50,24,8,.3)';
      ctx.beginPath(); ctx.moveTo(R * 0.06, -R); ctx.lineTo(R, -R); ctx.lineTo(R, R * 0.24); ctx.lineTo(R * 0.12, R * 0.24); ctx.closePath(); ctx.fill();
      // 衣褶（暗 + 亮成对）
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(58,30,10,.62)'; ctx.lineWidth = Math.max(1, R * 0.05);
      ctx.beginPath(); ctx.moveTo(-R * 0.3, -R * 0.66); ctx.quadraticCurveTo(-R * 0.46, -R * 0.34, -R * 0.32, -R * 0.02); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(R * 0.2, -R * 0.66); ctx.quadraticCurveTo(R * 0.32, -R * 0.36, R * 0.2, -R * 0.06); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-R * 0.04, -R * 0.6); ctx.quadraticCurveTo(R * 0.02, -R * 0.3, -R * 0.04, -R * 0.08); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,236,198,.5)'; ctx.lineWidth = Math.max(0.8, R * 0.036);
      ctx.beginPath(); ctx.moveTo(-R * 0.44, -R * 0.62); ctx.quadraticCurveTo(-R * 0.56, -R * 0.34, -R * 0.44, -R * 0.04); ctx.stroke();
      // 下摆暗边
      ctx.fillStyle = 'rgba(40,20,6,.32)'; ctx.fillRect(-R, R * 0.08, R * 2, R * 0.1);
      ctx.restore();
      // 左上受光轮廓
      ctx.strokeStyle = 'rgba(255,250,230,.7)'; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.5, -R * 0.78); ctx.quadraticCurveTo(-R * 0.62, -R * 0.56, -R * 0.62, -R * 0.32); ctx.stroke();
    }
    // 斜襟麻绳 + 补丁（故事细节：左胸方补丁 + 针脚）
    ctx.beginPath(); ctx.moveTo(-R * 0.16, -R * 0.82); ctx.quadraticCurveTo(R * 0.14, -R * 0.54, R * 0.2, -R * 0.12);
    ctx.strokeStyle = '#3e2510'; ctx.lineWidth = Math.max(1.4, R * 0.085); ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#ecd09a'; ctx.lineWidth = Math.max(0.9, R * 0.05); ctx.stroke();
    if (!low) {
      pRr(ctx, -R * 0.48, -R * 0.5, R * 0.24, R * 0.22, R * 0.03); ctx.fillStyle = '#8a9a6a'; ctx.fill(); ink(ctx, '#2a2414', 0.9);
      ctx.strokeStyle = 'rgba(30,30,14,.7)'; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(-R * 0.46, -R * 0.4); ctx.lineTo(-R * 0.26, -R * 0.4); ctx.moveTo(-R * 0.4, -R * 0.5); ctx.lineTo(-R * 0.36, -R * 0.28); ctx.stroke();
    }
    // 腰带（草绳 + 结）
    pRr(ctx, -R * 0.52, -R * 0.1, R * 1.06, R * 0.12, R * 0.05);
    ctx.fillStyle = F(ctx, low, K + 'belt', -R * 0.55, -R * 0.1, R * 0.55, R * 0.02, [0, '#f0cc94', 0.5, '#b88a52', 1, '#5a3c1c'], '#b88a52');
    ctx.fill(); ink(ctx, INKC, 1.4);
    ctx.strokeStyle = 'rgba(60,34,12,.7)'; ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.moveTo(-R * 0.5, -R * 0.055); ctx.lineTo(R * 0.5, -R * 0.055); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(R * 0.34, -R * 0.02); ctx.lineTo(R * 0.42, R * 0.1); ctx.moveTo(R * 0.34, -R * 0.02); ctx.lineTo(R * 0.3, R * 0.12);
    ctx.strokeStyle = '#4a3016'; ctx.lineWidth = Math.max(1.2, R * 0.06); ctx.stroke();
    ctx.strokeStyle = '#d9b478'; ctx.lineWidth = Math.max(0.8, R * 0.032); ctx.stroke();

    // 近侧手臂（空手，弯在身前；前摇时前伸）
    ctx.save();
    ctx.translate(R * 0.52, -R * 0.42);
    ctx.rotate(0.55 - S.wind * 0.5 + (stride * 0.06));
    ctx.beginPath(); ctx.moveTo(0, -R * 0.06); ctx.quadraticCurveTo(R * 0.24, R * 0.16, R * 0.14, R * 0.4);
    ctx.lineCap = 'round';
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.27; ctx.stroke();
    ctx.strokeStyle = low ? '#b87a40' : LG(ctx, K + 'arm', 0, -R * 0.1, R * 0.3, R * 0.42, [0, '#e6b070', 0.5, '#b87a40', 1, '#6a421e']);
    ctx.lineWidth = R * 0.2; ctx.stroke();
    if (!low) { ctx.strokeStyle = 'rgba(255,236,196,.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(R * 0.06, -R * 0.04); ctx.quadraticCurveTo(R * 0.2, R * 0.14, R * 0.12, R * 0.3); ctx.stroke(); }
    // 袖口布边 + 拳头
    ctx.beginPath(); ctx.moveTo(R * 0.02, R * 0.26); ctx.lineTo(R * 0.26, R * 0.2);
    ctx.strokeStyle = '#3e2510'; ctx.lineWidth = R * 0.075; ctx.stroke();
    ctx.strokeStyle = '#e8c890'; ctx.lineWidth = R * 0.04; ctx.stroke();
    orb(ctx, low, K + 'fistF', R * 0.15, R * 0.43, R * 0.16, '#ffe6ba', '#e0b484', '#8a5a34', INKC, 1.4);
    ctx.restore();

    // 头部：圆脸（明暗球面）+ 五官表情
    const hx = R * 0.05, hy = -R * 0.96;
    orb(ctx, low, K + 'head', hx, hy, R * 0.45, '#fff2d2', '#f0c99a', '#a8703f', INKC, 1.9, 1.0);
    if (!low) {
      // 颧骨/颊侧阴影（球面转折）
      ctx.save(); ctx.beginPath(); ctx.ellipse(hx, hy, R * 0.45, R * 0.45, 0, 0, TAU); ctx.clip();
      ctx.fillStyle = 'rgba(120,64,30,.32)'; ctx.beginPath(); ctx.ellipse(hx + R * 0.26, hy + R * 0.16, R * 0.34, R * 0.4, 0.2, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(120,64,30,.26)'; ctx.fillRect(hx - R * 0.5, hy - R * 0.5, R, R * 0.2);
      ctx.restore();
      spec(ctx, hx - R * 0.16, hy - R * 0.24, R * 0.16, R * 0.1, -0.5, 0.75);
      // 腮红
      ctx.fillStyle = 'rgba(220,110,80,.28)'; pEll(ctx, hx + R * 0.06, hy + R * 0.14, R * 0.13, R * 0.08, 0, 0, 0); ctx.fill();
    }
    this._drawFace(ctx, hx, hy, R * 0.42, S, FACE_SPEC.militia);

    // 草帽（宽檐 + 帽顶 + 草编纹 + 红帽带 + 帽檐阴影）
    // 帽檐（盖住额头，底部投下阴影）
    if (!low) {
      ctx.fillStyle = 'rgba(60,34,12,.28)';
      pEll(ctx, hx, hy - R * 0.14, R * 0.62, R * 0.17, -0.08, 0, 0); ctx.fill();
    }
    pEll(ctx, hx - R * 0.02, hy - R * 0.2, R * 0.86, R * 0.25, -0.08, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'brim', hx - R * 0.9, hy - R * 0.46, hx + R * 0.9, hy, [0, '#fff4be', 0.3, '#f0cc6c', 0.66, '#c99a34', 1, '#7a5616'], '#e8c15e');
    ctx.fill();
    ink(ctx, '#4a3008', 1.8 * (1.8));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'straw', 0.95, hx - R, hy - R * 0.5, R * 2, R * 0.6);
      // 檐右半背光 + 檐沿暗边
      ctx.fillStyle = 'rgba(60,36,8,.3)'; ctx.fillRect(hx + R * 0.1, hy - R * 0.6, R, R * 0.6);
      ctx.fillStyle = 'rgba(40,24,4,.35)'; ctx.fillRect(hx - R, hy - R * 0.06, R * 2, R * 0.08);
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,250,220,.75)'; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.ellipse(hx - R * 0.02, hy - R * 0.2, R * 0.8, R * 0.2, -0.08, 2.6, 3.9); ctx.stroke();
    }
    // 帽顶（半球）
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.42, hy - R * 0.24);
    ctx.quadraticCurveTo(hx - R * 0.44, hy - R * 0.76, hx + R * 0.02, hy - R * 0.8);
    ctx.quadraticCurveTo(hx + R * 0.48, hy - R * 0.76, hx + R * 0.44, hy - R * 0.24);
    ctx.quadraticCurveTo(hx, hy - R * 0.1, hx - R * 0.42, hy - R * 0.24);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'crown', hx - R * 0.45, hy - R * 0.8, hx + R * 0.45, hy - R * 0.14, [0, '#fff8cc', 0.34, '#f2d074', 0.66, '#cfa23c', 0.88, '#966c20', 1, '#5a3e0e'], '#e8c15e');
    ctx.fill();
    ink(ctx, '#4a3008', 1.8 * (1.9));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'straw', 1, hx - R * 0.5, hy - R * 0.84, R, R * 0.72);
      ctx.fillStyle = 'rgba(50,28,6,.34)';
      ctx.beginPath(); ctx.moveTo(hx + R * 0.06, hy - R); ctx.lineTo(hx + R * 0.5, hy - R); ctx.lineTo(hx + R * 0.5, hy - R * 0.16); ctx.lineTo(hx + R * 0.14, hy - R * 0.16); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,252,230,.32)'; ctx.beginPath(); ctx.ellipse(hx - R * 0.16, hy - R * 0.56, R * 0.16, R * 0.24, 0.2, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 红帽带 + 结穗
    ctx.beginPath(); ctx.moveTo(hx - R * 0.42, hy - R * 0.33); ctx.quadraticCurveTo(hx, hy - R * 0.18, hx + R * 0.42, hy - R * 0.33);
    ctx.strokeStyle = '#4a1210'; ctx.lineWidth = Math.max(1.4, R * 0.12); ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#c24a3a'; ctx.lineWidth = Math.max(1, R * 0.07); ctx.stroke();
    if (!low) { ctx.strokeStyle = 'rgba(255,190,160,.65)'; ctx.lineWidth = 0.9; ctx.stroke(); }
    // 帽带飘穗（随步摆）
    const sw = Math.sin(ph * 2 - 0.6) * R * 0.06 * mo;
    ctx.beginPath(); ctx.moveTo(hx - R * 0.4, hy - R * 0.3); ctx.quadraticCurveTo(hx - R * 0.62, hy - R * 0.18 + sw, hx - R * 0.58, hy + R * 0.04 + sw);
    ctx.strokeStyle = '#4a1210'; ctx.lineWidth = Math.max(1.2, R * 0.08); ctx.stroke();
    ctx.strokeStyle = '#b0463a'; ctx.lineWidth = Math.max(0.8, R * 0.045); ctx.stroke();
    // 帽顶补丁草编（故事细节：一小块深色补丁 + 旧草帽边缺口）
    if (!low) {
      pRr(ctx, hx - R * 0.28, hy - R * 0.6, R * 0.17, R * 0.14, R * 0.02); ctx.fillStyle = 'rgba(120,86,28,.75)'; ctx.fill(); ink(ctx, '#3a2608', 0.8);
      ctx.strokeStyle = 'rgba(40,26,6,.7)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(hx - R * 0.2, hy - R * 0.6); ctx.lineTo(hx - R * 0.18, hy - R * 0.46); ctx.stroke();
    }
    ctx.restore();
  }

  // ---- 斥候（皮兜帽 + 红围巾飘带 + 双匕首；瘦削快步）----
  _eScout(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'sct:';
    const INKC = '#241408';
    ctx.save();
    const bob = -Math.abs(Math.sin(ph)) * R * 0.07 * mo;
    ctx.translate(0, bob);

    // 后腿（跨步大，细长）
    eLegs(ctx, low, R, K, ph, ['#a08a64', '#6e5a3c', '#3a2c18', INKC], { hipX: 0.24, hipY: 0.02, footY: 0.92, w: 0.115, stride: 0.3, boot: '#3a2a18' });
    // 红围巾飘带（两尾向后飘扬）
    for (let k = 0; k < 2; k++) {
      const wr = Math.sin(t * 7 + k * 1.6 + S.id) * R * 0.1 * mo;
      const wr2 = Math.sin(t * 7 + k * 1.2 + 0.8) * R * 0.07 * mo;
      const oy = -R * 0.62 + k * R * 0.1;
      ctx.beginPath();
      ctx.moveTo(-R * 0.18, oy);
      ctx.quadraticCurveTo(-R * 0.7, oy - R * 0.14 + wr2, -R * 1.16, oy + R * 0.02 + wr);
      ctx.quadraticCurveTo(-R * 0.86, oy + R * 0.12 + wr * 0.6, -R * 0.66, oy + R * 0.2 + wr2);
      ctx.quadraticCurveTo(-R * 0.44, oy + R * 0.14, -R * 0.16, oy + R * 0.1);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'scarf' + k, -R * 1.2, oy - R * 0.16, -R * 0.2, oy + R * 0.22, [0, '#f07860', 0.36, '#c0392b', 0.74, '#7e2018', 1, '#3e0e0a'], '#c0392b');
      ctx.fill();
    ink(ctx, '#3a0c0a', 1.8 * (1.7));
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.85, -R * 1.25, oy - R * 0.2, R, R * 0.5);
        ctx.strokeStyle = 'rgba(60,14,10,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-R * 0.3, oy + R * 0.02); ctx.quadraticCurveTo(-R * 0.66, oy + R * 0.04 + wr2, -R * 1.1, oy + R * 0.06 + wr * 0.8); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,180,150,.45)'; ctx.beginPath(); ctx.moveTo(-R * 0.3, oy - R * 0.02); ctx.quadraticCurveTo(-R * 0.66, oy - R * 0.1 + wr2, -R * 1.06, oy - R * 0.02 + wr * 0.8); ctx.stroke();
        ctx.restore();}
    }

    // 躯干（前倾瘦削：皮甲背心 + 黄褐短衣，弧面光影）
    ctx.save();
    ctx.rotate(0.12 - S.wind * 0.12 + (S.sinceHit < 0.2 ? 0.18 : 0));
    ctx.beginPath();
    ctx.moveTo(-R * 0.42, -R * 0.62);
    ctx.quadraticCurveTo(-R * 0.52, -R * 0.2, -R * 0.36, R * 0.18);
    ctx.lineTo(R * 0.34, R * 0.2);
    ctx.quadraticCurveTo(R * 0.52, -R * 0.16, R * 0.44, -R * 0.56);
    ctx.quadraticCurveTo(R * 0.12, -R * 0.76, -R * 0.16, -R * 0.72);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'vest', -R * 0.5, -R * 0.76, R * 0.5, R * 0.2, [0, '#f8dc94', 0.3, '#e6b84c', 0.62, '#b0842c', 0.86, '#6e4e14', 1, '#3a2810'], '#e6b84c');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'leather', 0.7, -R * 0.55, -R * 0.8, R * 1.1, R);
      ctx.fillStyle = 'rgba(50,30,6,.3)'; ctx.beginPath(); ctx.moveTo(R * 0.06, -R); ctx.lineTo(R, -R); ctx.lineTo(R, R * 0.3); ctx.lineTo(R * 0.1, R * 0.3); ctx.closePath(); ctx.fill();
      // 皮背心斜系带 + 肩部扣环
      ctx.strokeStyle = 'rgba(50,28,10,.75)'; ctx.lineWidth = Math.max(1, R * 0.06);
      ctx.beginPath(); ctx.moveTo(-R * 0.3, -R * 0.56); ctx.lineTo(R * 0.3, R * 0.1); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,232,180,.45)'; ctx.lineWidth = Math.max(0.8, R * 0.036);
      ctx.beginPath(); ctx.moveTo(-R * 0.36, -R * 0.52); ctx.lineTo(-R * 0.44, -R * 0.2); ctx.stroke();
      ctx.restore();
    }
    // 腰带 + 小皮袋
    pRr(ctx, -R * 0.38, R * 0.02, R * 0.78, R * 0.14, R * 0.05);
    ctx.fillStyle = F(ctx, low, K + 'belt', -R * 0.4, 0, R * 0.4, R * 0.18, [0, '#a87a48', 0.5, '#70491f', 1, '#321a0a'], '#70491f');
    ctx.fill(); ink(ctx, INKC, 1.4);
    if (!low) { pCirc(ctx, R * 0.16, R * 0.09, R * 0.05); ctx.fillStyle = '#ffe08a'; ctx.fill(); }
    orb(ctx, low, K + 'pouch', -R * 0.3, R * 0.16, R * 0.15, '#d9a870', '#9a6a3a', '#4a2c14', INKC, 1.3);
    if (!low) { ctx.strokeStyle = '#3a220e'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-R * 0.42, R * 0.12); ctx.lineTo(-R * 0.2, R * 0.12); ctx.stroke(); }

    // 前臂（持匕首，随 wind 抬起 / sinceHit 刺出）
    const stab = S.sinceHit < 0.22 ? Math.sin((1 - S.sinceHit / 0.22) * Math.PI * 0.5) : 0;
    const armA = -0.5 - S.wind * 0.7 + stab * 0.9;
    ctx.save();
    ctx.translate(R * 0.34, -R * 0.34);
    ctx.rotate(armA);
    // 上臂（黄褐袖）
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(R * 0.28, R * 0.04);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.23; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#c99a44' : LG(ctx, K + 'arm', 0, -R * 0.14, R * 0.3, R * 0.14, [0, '#f2cc7c', 0.5, '#c99a44', 1, '#6e4c18']);
    ctx.lineWidth = R * 0.16; ctx.stroke();
    // 皮护腕
    pRr(ctx, R * 0.16, -R * 0.09, R * 0.2, R * 0.18, R * 0.05);
    ctx.fillStyle = F(ctx, low, K + 'brac', R * 0.16, -R * 0.1, R * 0.36, R * 0.1, [0, '#c08a52', 0.5, '#8a5a2c', 1, '#3e2410'], '#8a5a2c');
    ctx.fill(); ink(ctx, INKC, 1.3);
    // 匕首（叶刃 + 金护手 + 红缠柄）
    ctx.save();
    ctx.translate(R * 0.34, 0);
    ctx.rotate(1.15);
    ctx.beginPath(); ctx.moveTo(-R * 0.07, 0); ctx.lineTo(R * 0.07, 0); ctx.lineTo(R * 0.03, -R * 0.62); ctx.lineTo(0, -R * 0.74); ctx.lineTo(-R * 0.03, -R * 0.62); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'dag', -R * 0.07, -R * 0.7, R * 0.07, 0, [0, '#ffffff', 0.4, '#dfe8f4', 0.7, '#93a6c0', 1, '#44566e'], '#cfdcee');
    ctx.fill(); ink(ctx, '#141e2c', 1.4);
    if (!low) { ctx.strokeStyle = 'rgba(40,58,88,.6)'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(0.4, -R * 0.08); ctx.lineTo(0.4, -R * 0.58); ctx.stroke(); spec(ctx, -R * 0.03, -R * 0.3, R * 0.02, R * 0.16, 0, 0.8); }
    pRr(ctx, -R * 0.14, -R * 0.04, R * 0.28, R * 0.09, R * 0.03);
    ctx.fillStyle = '#e2b552'; ctx.fill(); ink(ctx, '#3a2408', 1.1);
    pRr(ctx, -R * 0.05, R * 0.05, R * 0.1, R * 0.26, R * 0.035);
    ctx.fillStyle = '#8a2a20'; ctx.fill(); ink(ctx, '#2a0e0a', 1);
    pCirc(ctx, 0, R * 0.34, R * 0.075); ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#3a2408', 0.9);
    ctx.restore();
    // 握拳手
    orb(ctx, low, K + 'fist', R * 0.34, 0, R * 0.13, '#ffe2b4', '#e0b484', '#8a5a34', INKC, 1.3);
    ctx.restore();

    // 头部：兜帽（皮）+ 瘦脸 + 黄眼（FACE_SPEC.scout）+ 红蒙面巾
    const hx = R * 0.24, hy = -R * 0.86;
    // 兜帽后垂（帽尖飘尾）
    const hoodSw = Math.sin(t * 5 + 0.5) * R * 0.06 * mo;
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.06, hy - R * 0.4);
    ctx.quadraticCurveTo(hx - R * 0.66, hy - R * 0.46 + hoodSw, hx - R * 0.78, hy - R * 0.02 + hoodSw * 1.4);
    ctx.quadraticCurveTo(hx - R * 0.44, hy - R * 0.1, hx - R * 0.2, hy + R * 0.16);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'hoodtail', hx - R * 0.8, hy - R * 0.5, hx, hy + R * 0.2, [0, '#e6b060', 0.4, '#a8703a', 1, '#4a2c12'], '#a8703a');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'leather', 0.8, hx - R * 0.85, hy - R * 0.55, R * 0.9, R * 0.8); ctx.restore(); }
    ink(ctx, INKC, 1.8);
    // 兜帽主体（包头弧面）
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.44, hy + R * 0.2);
    ctx.quadraticCurveTo(hx - R * 0.52, hy - R * 0.44, hx + R * 0.02, hy - R * 0.5);
    ctx.quadraticCurveTo(hx + R * 0.5, hy - R * 0.46, hx + R * 0.5, hy - R * 0.02);
    ctx.quadraticCurveTo(hx + R * 0.5, hy + R * 0.32, hx + R * 0.2, hy + R * 0.4);
    ctx.quadraticCurveTo(hx - R * 0.2, hy + R * 0.42, hx - R * 0.44, hy + R * 0.2);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'hood', hx - R * 0.5, hy - R * 0.5, hx + R * 0.5, hy + R * 0.42, [0, '#f6cc84', 0.3, '#dc9c50', 0.64, '#a66830', 0.88, '#6a3c18', 1, '#3a2010'], '#c98a48');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'leather', 0.75, hx - R * 0.55, hy - R * 0.55, R * 1.1, R * 1.1);
      ctx.fillStyle = 'rgba(50,26,8,.32)'; ctx.beginPath(); ctx.moveTo(hx + R * 0.16, hy - R * 0.6); ctx.lineTo(hx + R * 0.6, hy - R * 0.6); ctx.lineTo(hx + R * 0.6, hy + R * 0.5); ctx.lineTo(hx + R * 0.22, hy + R * 0.5); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,244,214,.65)'; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hx - R * 0.3, hy - R * 0.36); ctx.quadraticCurveTo(hx - R * 0.08, hy - R * 0.46, hx + R * 0.14, hy - R * 0.42); ctx.stroke();
    }
    // 兜帽开口（内暗）
    pEll(ctx, hx + R * 0.1, hy + R * 0.06, R * 0.3, R * 0.3, 0.08, 0, 0);
    ctx.fillStyle = '#2a180c'; ctx.fill(); ink(ctx, INKC, 1.5);
    // 脸（窄）
    orb(ctx, low, K + 'face', hx + R * 0.14, hy + R * 0.08, R * 0.26, '#fff0cc', '#eec08c', '#a06c40', INKC, 1.5, 1.06);
    this._drawFace(ctx, hx + R * 0.14, hy + R * 0.04, R * 0.26, S, FACE_SPEC.scout);
    // 红蒙面巾（口鼻处，带折边） + 飘尾
    ctx.beginPath();
    ctx.moveTo(hx + R * 0.3, hy + R * 0.1);
    ctx.quadraticCurveTo(hx + R * 0.14, hy + R * 0.34, hx - R * 0.1, hy + R * 0.24);
    ctx.lineTo(hx - R * 0.14, hy + R * 0.1);
    ctx.quadraticCurveTo(hx + R * 0.1, hy + R * 0.2, hx + R * 0.3, hy + R * 0.1);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'mask', hx - R * 0.14, hy + R * 0.08, hx + R * 0.32, hy + R * 0.34, [0, '#e8604c', 0.5, '#b0362a', 1, '#6a1a14'], '#b0362a');
    ctx.fill(); ink(ctx, '#3a0c0a', 1.5);
    // 兜帽沿高光饰边
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1, R * 0.05);
    ctx.beginPath(); ctx.moveTo(hx - R * 0.3, hy - R * 0.3); ctx.quadraticCurveTo(hx - R * 0.06, hy - R * 0.44, hx + R * 0.16, hy - R * 0.4); ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  // ---- 群鼠（三只叠群：乱毛 + 粉耳长尾 + 龅牙）----
  _eSwarm(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion;
    const K = 'swm:';
    const rat = (cx, cy, sc, key, hop, flip) => {
      ctx.save();
      ctx.translate(cx, cy - hop * R * 0.1 * mo);
      ctx.scale(flip ? -sc : sc, sc);
      // 长尾（粉色弯钩 + 墨线 + 高光）
      const tw = Math.sin(S.t * 6 + key.length + cx) * R * 0.12 * mo;
      ctx.beginPath(); ctx.moveTo(-R * 0.5, R * 0.18);
      ctx.bezierCurveTo(-R * 0.98, R * 0.36, -R * 1.0, -R * 0.02 + tw, -R * 0.76, -R * 0.3 + tw);
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#3a1c1c'; ctx.lineWidth = R * 0.16; ctx.stroke();
      ctx.strokeStyle = low ? '#e08a94' : LG(ctx, K + key + 'tail', -R, 0, -R * 0.6, 0, [0, '#f8b8c0', 0.5, '#e08a94', 1, '#9a4a58']);
      ctx.lineWidth = R * 0.1; ctx.stroke();
      // 后爪
      pEll(ctx, -R * 0.3, R * 0.5, R * 0.2, R * 0.1, 0.2, 0, 0); ctx.fillStyle = '#d9a0a4'; ctx.fill(); ink(ctx, '#3a1c1c', 1.2);
      // 身体（拱背椭圆 + 乱毛 + 肚皮浅色）
      ctx.beginPath();
      ctx.moveTo(-R * 0.62, R * 0.12);
      ctx.quadraticCurveTo(-R * 0.66, -R * 0.3, -R * 0.2, -R * 0.44);
      ctx.quadraticCurveTo(R * 0.24, -R * 0.54, R * 0.5, -R * 0.22);
      ctx.quadraticCurveTo(R * 0.64, R * 0.02, R * 0.52, R * 0.3);
      ctx.quadraticCurveTo(R * 0.1, R * 0.56, -R * 0.34, R * 0.46);
      ctx.quadraticCurveTo(-R * 0.58, R * 0.4, -R * 0.62, R * 0.12);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + key + 'body', -R * 0.6, -R * 0.5, R * 0.6, R * 0.5, [0, '#dfe2e6', 0.28, '#aab0b6', 0.6, '#7c8288', 0.86, '#4e555e', 1, '#2a3038'], '#9aa0a6');
      ctx.fill();
      ink(ctx, '#2a2024', 1.8 * (1.9));
      if (!low) {
        ctx.save(); ctx.clip();
        TEX(ctx, 'fur', 0.95, -R * 0.7, -R * 0.55, R * 1.4, R * 1.1);
        // 肚皮浅色 + 背脊暗
        ctx.fillStyle = 'rgba(255,244,232,.34)'; ctx.beginPath(); ctx.ellipse(R * 0.06, R * 0.32, R * 0.46, R * 0.2, 0.1, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(24,22,26,.3)'; ctx.beginPath(); ctx.ellipse(-R * 0.12, -R * 0.44, R * 0.56, R * 0.2, -0.16, 0, TAU); ctx.fill();
        ctx.restore();
      }
      // 背毛簇（锯齿）
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const bx = -R * 0.36 + k * R * 0.24, by = -R * (0.42 + k * 0.035);
        ctx.moveTo(bx - R * 0.08, by + R * 0.06); ctx.lineTo(bx + R * 0.02, by - R * 0.16); ctx.lineTo(bx + R * 0.12, by + R * 0.01);
      }
      ctx.strokeStyle = '#2a2024'; ctx.lineWidth = R * 0.11; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#b8bcc2'; ctx.lineWidth = R * 0.05; ctx.stroke();
      // 耳朵（圆耳 + 粉内耳）
      orb(ctx, low, K + key + 'ear', R * 0.28, -R * 0.5, R * 0.24, '#e6d6d8', '#b8989c', '#5a3c44', '#2a1820', 1.5);
      pEll(ctx, R * 0.29, -R * 0.48, R * 0.13, R * 0.14, 0.1, 0, 0); ctx.fillStyle = '#e89aa4'; ctx.fill();
      // 头部（楔形前探 + 腮部圆）
      ctx.beginPath();
      ctx.moveTo(R * 0.2, -R * 0.34);
      ctx.quadraticCurveTo(R * 0.54, -R * 0.36, R * 0.82, -R * 0.12);
      ctx.quadraticCurveTo(R * 0.92, R * 0.0, R * 0.8, R * 0.16);
      ctx.quadraticCurveTo(R * 0.56, R * 0.34, R * 0.24, R * 0.24);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + key + 'head', R * 0.2, -R * 0.36, R * 0.9, R * 0.3, [0, '#e6e8ea', 0.35, '#b0b4ba', 0.72, '#7a8088', 1, '#424850'], '#aab0b6');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'fur', 0.85, R * 0.16, -R * 0.4, R * 0.8, R * 0.7); ctx.restore(); }
      ink(ctx, '#2a2024', 1.8);
      // 鼻尖 + 胡须 + 眼 + 门牙
      orb(ctx, low, K + key + 'nose', R * 0.84, R * 0.02, R * 0.085, '#ffd0d0', '#e89098', '#8a3440', '#3a1418', 1.1);
      ctx.strokeStyle = '#f4e6d6'; ctx.lineWidth = 1; ctx.lineCap = 'round';
      for (const k of [-1, 0, 1]) { ctx.beginPath(); ctx.moveTo(R * 0.78, R * 0.06); ctx.lineTo(R * 0.96, R * (0.12 + k * 0.14)); ctx.stroke(); }
      // 门牙 2 颗
      ctx.fillStyle = '#fffdf2';
      pRr(ctx, R * 0.66, R * 0.2, R * 0.08, R * 0.16, R * 0.02); ctx.fill();
      pRr(ctx, R * 0.56, R * 0.2, R * 0.08, R * 0.15, R * 0.02); ctx.fill();
      ink(ctx, '#3a2a1a', 0.8);
      ctx.restore();
    };
    // 后排两只（小），再前一只（大）
    rat(-R * 0.52, -R * 0.18, 0.68, 'r1', Math.sin(ph + 1.2), true);
    rat(R * 0.6, -R * 0.34, 0.62, 'r2', Math.sin(ph + 2.6), false);
    rat(R * 0.02, R * 0.12, 1.0, 'r3', Math.sin(ph), false);
    // 前鼠面部表情（FACE_SPEC.swarm：龅牙 + 怒意）
    this._drawFace(ctx, R * 0.1 + R * 0.34, R * 0.1 - R * 0.06, R * 0.34, S, FACE_SPEC.swarm);
    if (!low) {
      // 前鼠眼白高光点
      pCirc(ctx, R * 0.38, R * 0.03, R * 0.035); ctx.fillStyle = '#fff'; ctx.fill();
    }
  }

  // ---- 盾卫（重甲 + 塔盾：铆钉铁缘 + 弧面木盾 + 红山形纹；盾面战损随血线）----
  _eShield(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion;
    const K = 'shd:';
    const INKC = '#161c26';
    ctx.save();
    ctx.translate(0, Math.sin(2 * ph) * 0.04 * R * mo);
    // 重甲双腿（钢灰 + 铁靴）
    eLegs(ctx, low, R, K, ph, ['#c2ccd8', '#8894a4', '#3e4856', INKC], { hipX: 0.32, hipY: 0.04, footY: 0.92, w: 0.185, stride: 0.12, boot: '#39424f' });
    // 背甲披风? 铁背旗（故事：背后小盾挂饰）
    // 躯干：板甲（宽胸收腰 + 金属拉丝 + 腹甲分节）
    ctx.beginPath();
    ctx.moveTo(-R * 0.58, -R * 0.66);
    ctx.quadraticCurveTo(-R * 0.72, -R * 0.24, -R * 0.5, R * 0.12);
    ctx.lineTo(R * 0.42, R * 0.14);
    ctx.quadraticCurveTo(R * 0.6, -R * 0.2, R * 0.58, -R * 0.62);
    ctx.quadraticCurveTo(R * 0.26, -R * 0.84, -R * 0.1, -R * 0.8);
    ctx.quadraticCurveTo(-R * 0.4, -R * 0.76, -R * 0.58, -R * 0.66);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'cuir', -R * 0.7, -R * 0.84, R * 0.6, R * 0.14, [0, '#f4f8ff', 0.26, '#bcc8d8', 0.56, '#808c9e', 0.82, '#4a5464', 1, '#222a36'], '#8894a4');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'metal', 0.7, -R * 0.72, -R * 0.86, R * 1.4, R * 1.02);
      ctx.fillStyle = 'rgba(10,16,26,.34)'; ctx.beginPath(); ctx.moveTo(R * 0.04, -R); ctx.lineTo(R, -R); ctx.lineTo(R, R * 0.3); ctx.lineTo(R * 0.1, R * 0.3); ctx.closePath(); ctx.fill();
      // 腹甲分节 2 道
      for (const yy of [-R * 0.24, -R * 0.06]) {
        ctx.strokeStyle = 'rgba(14,20,32,.65)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(-R * 0.56, yy); ctx.quadraticCurveTo(0, yy + R * 0.12, R * 0.5, yy); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.42)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(-R * 0.5, yy + R * 0.1); ctx.quadraticCurveTo(0, yy + R * 0.2, R * 0.46, yy + R * 0.08); ctx.stroke();
      }
      // 胸甲金边纹章（小塔纹）
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.2, R * 0.055);
      ctx.beginPath(); ctx.moveTo(R * 0.24, -R * 0.56); ctx.lineTo(R * 0.24, -R * 0.34); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(R * 0.1, -R * 0.42); ctx.lineTo(R * 0.38, -R * 0.42); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,252,240,.75)'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.48, -R * 0.68); ctx.quadraticCurveTo(-R * 0.62, -R * 0.44, -R * 0.62, -R * 0.2); ctx.stroke();
    }
    // 腰带 + 铁扣 + 挂甲片
    pRr(ctx, -R * 0.5, -R * 0.04, R * 1.0, R * 0.14, R * 0.05);
    ctx.fillStyle = F(ctx, low, K + 'belt', -R * 0.5, -R * 0.04, R * 0.5, R * 0.1, [0, '#b8843c', 0.5, '#7a5018', 1, '#3a2208'], '#7a5018');
    ctx.fill(); ink(ctx, '#1c1006', 1.4);
    pRr(ctx, R * 0.06, -R * 0.07, R * 0.16, R * 0.18, R * 0.04); ctx.fillStyle = '#e2b552'; ctx.fill(); ink(ctx, '#3a2408', 1);

    // 头盔：宽檐壶盔 + 面甲缝（FACE_SPEC.shield 白眼）+ 护鼻铁条 + 铆钉
    const hx = R * 0.16, hy = -R * 0.72;
    // 面甲内的脸（暗影里白眼）
    pEll(ctx, hx + R * 0.04, hy + R * 0.06, R * 0.32, R * 0.3, 0.05, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'facein', hx - R * 0.3, hy - R * 0.3, hx + R * 0.4, hy + R * 0.4, [0, '#6a727e', 0.5, '#454c58', 1, '#1c222c'], '#3e4550');
    ctx.fill(); ink(ctx, INKC, 1.6);
    this._drawFace(ctx, hx + R * 0.04, hy + R * 0.08, R * 0.3, S, FACE_SPEC.shield);
    // 盔檐（宽弧）
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.56, hy + R * 0.08); ctx.quadraticCurveTo(hx - R * 0.4, hy - R * 0.16, hx + R * 0.04, hy - R * 0.2);
    ctx.quadraticCurveTo(hx + R * 0.5, hy - R * 0.2, hx + R * 0.6, hy + R * 0.06);
    ctx.quadraticCurveTo(hx + R * 0.4, hy + R * 0.02, hx + R * 0.18, hy + R * 0.04);
    ctx.quadraticCurveTo(hx - R * 0.24, hy + R * 0.06, hx - R * 0.56, hy + R * 0.18);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'brim', hx - R * 0.56, hy - R * 0.12, hx + R * 0.6, hy + R * 0.2, [0, '#e6eef8', 0.4, '#9aa8ba', 0.8, '#5a6676', 1, '#2e3844'], '#8a98aa');
    ctx.fill(); ink(ctx, INKC, 1.9);
    // 盔顶（半球弧面）
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.42, hy - R * 0.08);
    ctx.quadraticCurveTo(hx - R * 0.44, hy - R * 0.56, hx + R * 0.06, hy - R * 0.6);
    ctx.quadraticCurveTo(hx + R * 0.52, hy - R * 0.56, hx + R * 0.5, hy - R * 0.14);
    ctx.quadraticCurveTo(hx + R * 0.06, hy - R * 0.05, hx - R * 0.42, hy - R * 0.08);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'helm', hx - R * 0.45, hy - R * 0.6, hx + R * 0.5, hy - R * 0.06, [0, '#ffffff', 0.28, '#cfd9e6', 0.58, '#8b97a8', 0.84, '#4a5666', 1, '#242e3a'], '#9aa8ba');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.65, hx - R * 0.5, hy - R * 0.65, R, R * 0.65);
      ctx.fillStyle = 'rgba(12,18,28,.34)'; ctx.beginPath(); ctx.moveTo(hx + R * 0.12, hy - R * 0.7); ctx.lineTo(hx + R * 0.6, hy - R * 0.7); ctx.lineTo(hx + R * 0.6, hy); ctx.lineTo(hx + R * 0.18, hy); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.ellipse(hx - R * 0.14, hy - R * 0.44, R * 0.16, R * 0.06, -0.3, 0, TAU); ctx.fill();
      ctx.restore();
      // 盔顶金饰脊
      ctx.strokeStyle = '#8a5a14'; ctx.lineWidth = Math.max(1.6, R * 0.12); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hx - R * 0.3, hy - R * 0.4); ctx.quadraticCurveTo(hx, hy - R * 0.58, hx + R * 0.3, hy - R * 0.42); ctx.stroke();
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1, R * 0.065); ctx.stroke();
    }
    // 护鼻铁条 + 铆钉
    pRr(ctx, hx + R * 0.24, hy - R * 0.1, R * 0.1, R * 0.38, R * 0.04);
    ctx.fillStyle = F(ctx, low, K + 'nasal', hx + R * 0.24, hy - R * 0.1, hx + R * 0.36, hy + R * 0.28, [0, '#eef4fc', 0.45, '#96a3b4', 1, '#39434f'], '#96a3b4');
    ctx.fill(); ink(ctx, INKC, 1.3);
    for (const p of [[hx - R * 0.36, hy - R * 0.2], [hx - R * 0.1, hy - R * 0.36], [hx + R * 0.3, hy - R * 0.36]]) {
      pCirc(ctx, p[0], p[1], R * 0.05); ctx.fillStyle = low ? '#cfd9e6' : '#e8eef7'; ctx.fill(); ink(ctx, INKC, 0.8);
    }

    // 塔盾（面朝 +x 的弧面大盾：钢缘 + 木板 + 铁箍 + 盾心凸 + 红山形纹 + 铆钉 + 战损）
    const shK = 1 - S.wind * 0.1;
    const bash = S.sinceHit < 0.22 ? Math.sin((1 - S.sinceHit / 0.22) * Math.PI * 0.5) : 0;
    ctx.save();
    ctx.translate(R * 0.32 + bash * R * 0.22, R * 0.02);
    ctx.rotate(-0.05 + S.wind * 0.06);
    ctx.scale(shK, 1);
    const sw2 = R * 0.44, shh = R * 1.26;
    // 外钢缘（整块底板，稍大于盾面）
    ctx.beginPath();
    ctx.moveTo(-sw2 - R * 0.06, -shh * 0.36);
    ctx.quadraticCurveTo(-sw2 - R * 0.06, -shh * 0.5, -sw2 + R * 0.16, -shh * 0.5);
    ctx.lineTo(sw2 - R * 0.04, -shh * 0.5);
    ctx.quadraticCurveTo(sw2 + R * 0.14, -shh * 0.48, sw2 + R * 0.12, -shh * 0.3);
    ctx.lineTo(sw2 + R * 0.1, shh * 0.26);
    ctx.quadraticCurveTo(sw2 + R * 0.08, shh * 0.44, sw2 - R * 0.16, shh * 0.5);
    ctx.lineTo(-sw2 + R * 0.1, shh * 0.5);
    ctx.quadraticCurveTo(-sw2 - R * 0.08, shh * 0.48, -sw2 - R * 0.06, shh * 0.3);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'shrim', -sw2, -shh * 0.5, sw2, shh * 0.5, [0, '#f4f8ff', 0.24, '#b8c4d4', 0.54, '#75818f', 0.8, '#414b58', 1, '#1c242e'], '#8894a2');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.8, -sw2 - R * 0.1, -shh * 0.55, sw2 * 2 + R * 0.2, shh * 1.1); ctx.restore(); }
    ink(ctx, INKC, 2.2);
    // 盾面木板（内嵌，横向微弧）
    const iw = sw2 - R * 0.11, ih = shh * 0.44;
    pRr(ctx, -iw, -ih, iw * 2, ih * 2, R * 0.08);
    ctx.fillStyle = F(ctx, low, K + 'shwood', -iw, -ih, iw, ih, [0, '#fbf0da', 0.26, '#e6d4b2', 0.62, '#c0a680', 0.86, '#8a6f4a', 1, '#52402a'], '#d8c9a8');
    ctx.fill();
    ink(ctx, '#241408', 1.8 * (1.9));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'wood', 0.9, -iw - 2, -ih - 2, iw * 2 + 4, ih * 2 + 4);
      // 横向木板缝（3 道）+ 每块板受光/背光
      for (let k = 1; k <= 3; k++) {
        const yy = -ih + (ih * 2) * k / 4;
        ctx.strokeStyle = 'rgba(34,18,8,.75)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(-iw, yy); ctx.lineTo(iw, yy); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,244,214,.5)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(-iw, yy + 1.6); ctx.lineTo(iw, yy + 1.6); ctx.stroke();
      }
      // 弧面受光带（左上）与背光（右半）
      ctx.fillStyle = 'rgba(255,252,236,.3)'; ctx.beginPath(); ctx.ellipse(-iw * 0.42, -ih * 0.4, iw * 0.3, ih * 0.5, 0.12, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(30,18,8,.28)'; ctx.beginPath(); ctx.moveTo(iw * 0.3, -ih); ctx.lineTo(iw + 2, -ih); ctx.lineTo(iw + 2, ih); ctx.lineTo(iw * 0.4, ih); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 铁箍（横 2 道 + 竖中条）
    for (const yy of [-ih * 0.62, ih * 0.62]) {
      pRr(ctx, -iw - R * 0.02, yy - R * 0.055, iw * 2 + R * 0.04, R * 0.11, R * 0.03);
      ctx.fillStyle = F(ctx, low, K + 'shband', -iw, yy - R * 0.06, iw, yy + R * 0.06, [0, '#e6eef8', 0.4, '#8e9bac', 0.8, '#4a5666', 1, '#232c38'], '#8e9bac');
      ctx.fill(); ink(ctx, INKC, 1.4);
      if (!low) { ctx.fillStyle = '#eef4fc'; for (const dx of [-0.66, -0.22, 0.22, 0.66]) { pCirc(ctx, dx * iw, yy, R * 0.035); ctx.fill(); } }
    }
    // 红色山形纹章（倒 V 双折线）
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const [off, lw] of [[0, R * 0.14], [1, R * 0.085]]) {
      ctx.beginPath();
      ctx.moveTo(-iw * 0.62, -ih * 0.02 + off * R * 0.02); ctx.lineTo(0, -ih * 0.52 + off * R * 0.02); ctx.lineTo(iw * 0.62, -ih * 0.02 + off * R * 0.02);
      ctx.strokeStyle = off ? '#b0463a' : '#3a0e0a'; ctx.lineWidth = lw; ctx.stroke();
    }
    if (!low) {
      ctx.strokeStyle = 'rgba(255,150,120,.6)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-iw * 0.56, -ih * 0.02); ctx.lineTo(0, -ih * 0.48); ctx.stroke();
    }
    // 盾心铁凸（圆穹 + 高光）
    orb(ctx, low, K + 'shboss', 0, ih * 0.02, R * 0.2, '#ffffff', '#c2ccd8', '#54606e', '#1c242e', 1.7);
    if (!low) { spec(ctx, -R * 0.06, -R * 0.04, R * 0.07, R * 0.04, -0.5, 0.95); ctx.strokeStyle = 'rgba(20,28,40,.4)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.arc(0, ih * 0.02, R * 0.13, 0.2, 2.4); ctx.stroke(); }
    // 铆钉（左右边各 4）
    for (const sgn of [-1, 1]) for (let k = 0; k < 4; k++) {
      const px = sgn * (sw2 - R * 0.07), py = -shh * 0.3 + k * (shh * 0.6 / 3);
      pCirc(ctx, px, py, R * 0.045); ctx.fillStyle = low ? '#dfe8f4' : '#f0f5fc'; ctx.fill(); ink(ctx, INKC, 0.8);
    }
    // 战损（hpPct<0.55：盾面裂痕 + 缺口；根因：纯视觉随血线增伤）
    if (!low && S.hpPct < 0.55) {
      ctx.strokeStyle = 'rgba(30,18,8,.7)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(-iw * 0.5, -ih * 0.5); ctx.lineTo(-iw * 0.2, -ih * 0.16); ctx.lineTo(-iw * 0.34, ih * 0.1); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(iw * 0.44, ih * 0.3); ctx.lineTo(iw * 0.2, ih * 0.08); ctx.stroke();
      ctx.fillStyle = 'rgba(20,12,6,.55)'; pPoly(ctx, [-iw * 0.16, -ih * 0.3, -iw * 0.04, -ih * 0.24, -iw * 0.1, -ih * 0.1]); ctx.fill();
    }
    ctx.restore();
    // 盾后伸出的钉锤（斜扛，随 wind 抬起）
    ctx.save();
    ctx.translate(-R * 0.34, -R * 0.52);
    ctx.rotate(-0.9 - S.wind * 0.5 + (S.sinceHit < 0.25 ? 1.1 : 0));
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-R * 0.42, -R * 0.62);
    ctx.strokeStyle = '#3a2410'; ctx.lineWidth = R * 0.12; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#a3743e'; ctx.lineWidth = R * 0.065; ctx.stroke();
    orb(ctx, low, K + 'mace', -R * 0.46, -R * 0.68, R * 0.17, '#f4f8ff', '#aab6c6', '#4a5666', '#18202a', 1.5);
    if (!low) { ctx.strokeStyle = '#dfe8f4'; ctx.lineWidth = 1.2; for (let k = 0; k < 4; k++) { const a = k * 1.57 + 0.4; ctx.beginPath(); ctx.moveTo(-R * 0.46 + Math.cos(a) * R * 0.14, -R * 0.68 + Math.sin(a) * R * 0.14); ctx.lineTo(-R * 0.46 + Math.cos(a) * R * 0.24, -R * 0.68 + Math.sin(a) * R * 0.24); ctx.stroke(); } }
    ctx.restore();
    ctx.restore();
  }

  // ---- 翼骑（天鹰骑手：白首蓝翼 + 鞍具小旗；振翅由 flapPh 驱动）----
  _eFlyer(ctx, S) {
    const R = S.R, low = S.low, mo = S.motion, t = S.t;
    const K = 'fly:';
    const INKC = '#1a2636';
    const flap = Math.sin(t * 9 + S.flapPh) * mo;
    // 尾羽扇（身后，先画）
    for (let k = -1; k <= 1; k++) {
      const ta = 2.72 + k * 0.26 + flap * 0.08;
      ctx.save();
      ctx.translate(-R * 0.5, R * 0.02);
      ctx.rotate(ta + Math.PI * 0.5);
      // 羽片（长椭圆尖）
      ctx.beginPath();
      ctx.moveTo(0, -R * 0.12); ctx.quadraticCurveTo(R * 0.5, -R * 0.2, R * 1.0, 0);
      ctx.quadraticCurveTo(R * 0.5, R * 0.16, 0, R * 0.12); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'tail' + k, 0, -R * 0.2, R, R * 0.2, [0, '#f4f8fc', 0.42, '#9fc4e4', 0.8, '#4a7aa8', 1, '#27486a'], '#7fb2d9');
      ctx.fill();
      ink(ctx, INKC, 1.8 * (1.6));
        if (!low) { ctx.strokeStyle = 'rgba(40,70,104,.55)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(R * 0.06, 0); ctx.lineTo(R * 0.9, 0); ctx.stroke(); }
      ctx.restore();
    }
    // 双翼（左右各三层飞羽：翼骨 + 长羽排 + 覆羽）
    const wing = (sgn, sc) => {
      ctx.save();
      ctx.translate(sgn * R * 0.22, -R * 0.26);
      // 翼面（展开 + 振翅角度）
      ctx.rotate(sgn * (-0.28 + flap * 0.34));
      ctx.scale(sc, sc);
      // 翼骨底层（大翼面）
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-R * 0.6, -R * 0.34, -R * 1.42, -R * 0.12);
      ctx.quadraticCurveTo(-R * 1.34, R * 0.12, -R * 1.1, R * 0.3);
      ctx.quadraticCurveTo(-R * 0.9, R * 0.2, -R * 0.76, R * 0.34);
      ctx.quadraticCurveTo(-R * 0.5, R * 0.16, -R * 0.2, R * 0.2);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'wing' + sgn, -R * 1.4, -R * 0.3, 0, R * 0.36, [0, '#f4faff', 0.3, '#b8d8f0', 0.62, '#7fb2d9', 0.86, '#40709c', 1, '#1e3c5c'], '#7fb2d9');
      ctx.fill();
      ink(ctx, INKC, 1.8 * (2));
      if (!low) {
        ctx.save(); ctx.clip();
        TEX(ctx, 'scale', 0.6, -R * 1.5, -R * 0.4, R * 1.6, R * 0.85);
        // 翼骨亮线（自翼根向翼尖）
        ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = Math.max(1.2, R * 0.06); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(-R * 0.06, -R * 0.04); ctx.quadraticCurveTo(-R * 0.6, -R * 0.3, -R * 1.36, -R * 0.1); ctx.stroke();
        // 长飞羽分缝（3 道）
        ctx.strokeStyle = 'rgba(26,56,88,.6)'; ctx.lineWidth = 1.2;
        for (const fx of [-0.5, -0.82, -1.1]) {
          ctx.beginPath(); ctx.moveTo(R * fx, -R * 0.1); ctx.quadraticCurveTo(R * (fx - 0.04), R * 0.08, R * (fx + 0.08), R * 0.24); ctx.stroke();
        }
        // 右半背光
        ctx.fillStyle = 'rgba(16,30,50,.3)'; ctx.fillRect(-R * 0.5, R * 0.08, R * 0.6, R * 0.3);
        ctx.restore();
      }
      // 覆羽（翼肩三片小羽，叠在翼面上）
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(-R * 0.1, R * 0.02 + k * R * 0.035);
        ctx.quadraticCurveTo(-R * 0.36, -R * 0.16 + k * R * 0.12, -R * 0.62, -R * 0.1 + k * R * 0.16);
        ctx.quadraticCurveTo(-R * 0.34, R * 0.04 + k * R * 0.14, -R * 0.1, R * 0.1 + k * R * 0.04);
        ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'cov' + sgn + k, -R * 0.64, -R * 0.2 + k * R * 0.14, -R * 0.08, R * 0.12 + k * R * 0.14, [0, '#ffffff', 0.5, '#cfe4f6', 1, '#6f9cc6'], '#b8d8f0');
        ctx.fill(); ink(ctx, INKC, 1.4);
      }
      // 翼尖金扣（鞍具装饰）
      orb(ctx, low, K + 'wingtip' + sgn, -R * 0.16, -R * 0.02, R * 0.11, '#fff6c0', '#ffd54f', '#8a5a14', '#3a2608', 1);
      ctx.restore();
    };
    wing(-1, 1.0);   // 远翼（左，稍暗处理在渐变内）
    wing(1, 0.94);   // 近翼

    // 躯干（鹰身：胸肌圆 + 腹羽 + 鞍具）
    pEll(ctx, 0, R * 0.08, R * 0.66, R * 0.44, -0.08, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'body', -R * 0.66, -R * 0.3, R * 0.66, R * 0.5, [0, '#ffffff', 0.3, '#e6eef6', 0.6, '#b8c8d8', 0.84, '#7890a8', 1, '#3c5268'], '#cdd9e4');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'fur', 0.55, -R * 0.7, -R * 0.36, R * 1.4, R * 0.9);
      ctx.fillStyle = 'rgba(60,90,120,.3)'; ctx.beginPath(); ctx.moveTo(R * 0.1, -R * 0.5); ctx.lineTo(R * 0.8, -R * 0.3); ctx.lineTo(R * 0.7, R * 0.6); ctx.lineTo(R * 0.2, R * 0.6); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 胸羽层（3 道弧线 + 高光）
    if (!low) {
      ctx.strokeStyle = 'rgba(60,92,128,.55)'; ctx.lineWidth = 1.1; ctx.lineCap = 'round';
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(R * 0.24, -R * 0.02 + k * R * 0.14); ctx.quadraticCurveTo(R * 0.46, R * 0.06 + k * R * 0.14, R * 0.56, -R * 0.04 + k * R * 0.14); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(-R * 0.4, -R * 0.14); ctx.quadraticCurveTo(-R * 0.1, -R * 0.3, R * 0.24, -R * 0.26); ctx.stroke();
    }
    // 鞍具：皮革肚带 + 金扣 + 小骑旗
    ctx.beginPath(); ctx.moveTo(-R * 0.24, -R * 0.3); ctx.quadraticCurveTo(-R * 0.02, R * 0.12, -R * 0.14, R * 0.46);
    ctx.strokeStyle = '#2e1c0c'; ctx.lineWidth = Math.max(1.6, R * 0.13); ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#a6543c'; ctx.lineWidth = Math.max(1, R * 0.075); ctx.stroke();
    orb(ctx, low, K + 'buckle', -R * 0.06, R * 0.06, R * 0.1, '#fff6c0', '#ffd54f', '#8a5a14', '#3a2608', 1.1);
    // 背旗（小三角旗 + 杆）
    ctx.beginPath(); ctx.moveTo(-R * 0.18, -R * 0.3); ctx.lineTo(-R * 0.26, -R * 0.84);
    ctx.strokeStyle = '#2e1c0c'; ctx.lineWidth = R * 0.09; ctx.stroke(); ctx.strokeStyle = '#8a5c30'; ctx.lineWidth = R * 0.05; ctx.stroke();
    this._pennant(ctx, -R * 0.26, -R * 0.84, R * 0.46, R * 0.2, '#b0463a', t, S.id, false, 1);

    // 前爪（收拢，钢爪）
    for (const sgn of [-1, 1]) {
      orb(ctx, low, K + 'talon' + sgn, R * 0.42 + sgn * R * 0.08, R * 0.44, R * 0.15, '#fff6c0', '#f0b040', '#8a5414', '#3a2008', 1.3, 0.9);
      if (!low) { ctx.strokeStyle = '#fff3c0'; ctx.lineWidth = 1.1; for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.moveTo(R * 0.44 + sgn * R * 0.08 + k * R * 0.05, R * 0.5); ctx.lineTo(R * 0.46 + sgn * R * 0.08 + k * R * 0.07, R * 0.62); ctx.stroke(); } }
    }

    // 头颈（白首猛禽：弯钩喙 + 冠羽 + 怒目）
    const hx = R * 0.7, hy = -R * 0.34;
    // 颈羽环（3 片白羽）
    for (let k = 0; k < 3; k++) {
      pEll(ctx, hx - R * 0.22, hy + R * 0.24 + k * R * 0.02, R * 0.2, R * 0.11, -0.5 + k * 0.5, 0, 0);
      ctx.fillStyle = F(ctx, low, K + 'ruff' + k, hx - R * 0.4, hy + R * 0.1, hx, hy + R * 0.32, [0, '#ffffff', 0.55, '#e6eef6', 1, '#9ab0c6'], '#e6eef6');
      ctx.fill(); ink(ctx, INKC, 1.4);
    }
    // 头（球面）
    orb(ctx, low, K + 'head', hx, hy, R * 0.36, '#ffffff', '#e8eef6', '#93a8be', INKC, 2);
    if (!low) { ctx.fillStyle = 'rgba(60,90,122,.3)'; ctx.beginPath(); ctx.ellipse(hx - R * 0.1, hy - R * 0.14, R * 0.28, R * 0.16, -0.3, 0, TAU); ctx.fill(); spec(ctx, hx - R * 0.1, hy - R * 0.18, R * 0.14, R * 0.07, -0.4, 0.9); }
    // 冠羽（3 根后掠白羽）
    for (let k = 0; k < 3; k++) {
      const ca = 3.5 + k * 0.3 + flap * 0.1;
      ctx.save(); ctx.translate(hx - R * 0.2, hy - R * 0.22); ctx.rotate(ca);
      ctx.beginPath(); ctx.moveTo(0, -R * 0.07); ctx.quadraticCurveTo(R * 0.34, -R * 0.12, R * 0.56, 0); ctx.quadraticCurveTo(R * 0.3, R * 0.1, 0, R * 0.07); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'crest' + k, 0, -R * 0.12, R * 0.56, R * 0.1, [0, '#ffffff', 0.5, '#dbe8f4', 1, '#7f9ab4'], '#dbe8f4');
      ctx.fill(); ink(ctx, INKC, 1.5); ctx.restore();
    }
    // 喙（橙黄弯钩：上喙 + 下喙 + 钩尖）
    ctx.beginPath();
    ctx.moveTo(hx + R * 0.22, hy - R * 0.12);
    ctx.quadraticCurveTo(hx + R * 0.66, hy - R * 0.1, hx + R * 0.74, hy + R * 0.1);
    ctx.quadraticCurveTo(hx + R * 0.64, hy + R * 0.2, hx + R * 0.46, hy + R * 0.12);
    ctx.quadraticCurveTo(hx + R * 0.34, hy + R * 0.1, hx + R * 0.22, hy + R * 0.06);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'beak', hx + R * 0.22, hy - R * 0.12, hx + R * 0.76, hy + R * 0.18, [0, '#fff0a8', 0.3, '#ffb347', 0.7, '#d97a22', 1, '#7a3c0a'], '#ffb347');
    ctx.fill(); ink(ctx, '#3a1c06', 1.8);
    if (!low) { ctx.strokeStyle = 'rgba(255,246,200,.8)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(hx + R * 0.3, hy - R * 0.06); ctx.quadraticCurveTo(hx + R * 0.56, hy - R * 0.04, hx + R * 0.66, hy + R * 0.08); ctx.stroke(); }
    // 眼（FACE_SPEC.flyer：one 单眼）
    this._drawFace(ctx, hx + R * 0.04, hy + R * 0.02, R * 0.3, S, FACE_SPEC.flyer);
  }

  // ---- 祭司（紫袍兜帽 + 金环 + 绿焰法杖；治愈时圣光充盈）----
  _ePriest(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'prs:';
    const INKC = '#1e1630';
    const sway = Math.sin(ph) * 0.05 * mo;
    const heal = S.healCh || 0, rel = S.healRel || 0;
    ctx.save();
    ctx.translate(sway * R, Math.sin(2 * ph) * 0.03 * R * mo);

    // 长袍（钟形 + 深褶 + 布纹 + 金边下摆 + 前襟圣带）
    ctx.beginPath();
    ctx.moveTo(-R * 0.42, -R * 0.62);
    ctx.quadraticCurveTo(-R * 0.62, -R * 0.2, -R * 0.72, R * 0.52);
    ctx.quadraticCurveTo(-R * 0.74, R * 0.78, -R * 0.6, R * 0.82);
    ctx.quadraticCurveTo(-R * 0.42, R * 0.74, -R * 0.28, R * 0.86);
    ctx.quadraticCurveTo(-R * 0.12, R * 0.76, R * 0.04, R * 0.86);
    ctx.quadraticCurveTo(R * 0.2, R * 0.76, R * 0.34, R * 0.86);
    ctx.quadraticCurveTo(R * 0.52, R * 0.74, R * 0.62, R * 0.82);
    ctx.quadraticCurveTo(R * 0.78, R * 0.74, R * 0.72, R * 0.5);
    ctx.quadraticCurveTo(R * 0.64, -R * 0.2, R * 0.44, -R * 0.62);
    ctx.quadraticCurveTo(R * 0.1, -R * 0.8, -R * 0.12, -R * 0.76);
    ctx.quadraticCurveTo(-R * 0.32, -R * 0.72, -R * 0.42, -R * 0.62);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'robe', -R * 0.74, -R * 0.8, R * 0.74, R * 0.86, [0, '#fbf7ff', 0.22, '#ddd2f6', 0.5, '#a898d8', 0.76, '#6f5eac', 0.92, '#443876', 1, '#281f4a'], '#a898d8');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.1));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'cloth', 0.85, -R * 0.78, -R * 0.84, R * 1.56, R * 1.72);
      // 右半背光
      ctx.fillStyle = 'rgba(30,22,58,.32)';
      ctx.beginPath(); ctx.moveTo(R * 0.06, -R); ctx.lineTo(R, -R); ctx.lineTo(R, R); ctx.lineTo(R * 0.1, R); ctx.closePath(); ctx.fill();
      // 袍褶（3 暗 + 3 亮成对）
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(34,24,68,.6)'; ctx.lineWidth = Math.max(1.2, R * 0.055);
      for (const [x0, x1] of [[-R * 0.3, -R * 0.5], [-R * 0.06, -R * 0.16], [R * 0.2, R * 0.36]]) {
        ctx.beginPath(); ctx.moveTo(x0, -R * 0.46); ctx.quadraticCurveTo((x0 + x1) * 0.5 - R * 0.04, R * 0.1, x1, R * 0.82); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,250,255,.5)'; ctx.lineWidth = Math.max(0.9, R * 0.04);
      for (const [x0, x1] of [[-R * 0.38, -R * 0.6], [-R * 0.14, -R * 0.26], [R * 0.1, R * 0.28]]) {
        ctx.beginPath(); ctx.moveTo(x0, -R * 0.46); ctx.quadraticCurveTo((x0 + x1) * 0.5 - R * 0.04, R * 0.1, x1, R * 0.8); ctx.stroke();
      }
      // 下摆暗带
      ctx.fillStyle = 'rgba(24,16,48,.36)';
      ctx.beginPath(); ctx.moveTo(-R, R * 0.68); ctx.lineTo(R, R * 0.68); ctx.lineTo(R, R); ctx.lineTo(-R, R); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 下摆金边（沿波浪下摆）
    ctx.beginPath();
    ctx.moveTo(-R * 0.62, R * 0.76); ctx.quadraticCurveTo(-R * 0.42, R * 0.68, -R * 0.28, R * 0.8);
    ctx.quadraticCurveTo(-R * 0.12, R * 0.7, R * 0.04, R * 0.8);
    ctx.quadraticCurveTo(R * 0.2, R * 0.7, R * 0.34, R * 0.8);
    ctx.quadraticCurveTo(R * 0.52, R * 0.68, R * 0.64, R * 0.76);
    ctx.strokeStyle = '#3a2408'; ctx.lineWidth = Math.max(1.6, R * 0.085); ctx.lineJoin = 'round'; ctx.stroke();
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1, R * 0.045); ctx.stroke();
    // 前襟圣带（金边白带 + 绿色圣徽）
    pRr(ctx, -R * 0.1, -R * 0.56, R * 0.24, R * 1.32, R * 0.05);
    ctx.fillStyle = F(ctx, low, K + 'stole', -R * 0.1, -R * 0.56, R * 0.14, R * 0.76, [0, '#ffffff', 0.5, '#efe8ff', 0.85, '#b8a8e0', 1, '#7a6cb0'], '#efe8ff');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.5, -R * 0.12, -R * 0.58, R * 0.3, R * 1.36); ctx.restore(); }
    ink(ctx, '#3a2c14', 1.6);
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1, R * 0.04);
    ctx.beginPath(); ctx.moveTo(-R * 0.07, -R * 0.5); ctx.lineTo(-R * 0.07, R * 0.68); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(R * 0.11, -R * 0.5); ctx.lineTo(R * 0.11, R * 0.68); ctx.stroke();
    if (!low) {
      // 圣徽（绿焰菱形）
      orb(ctx, low, K + 'sigil', R * 0.02, -R * 0.14, R * 0.13, '#f4ffe8', '#8fe08a', '#2f7a3a', '#123016', 1.2, 1.3);
      pPoly(ctx, [R * 0.02, R * 0.2, R * 0.13, R * 0.34, R * 0.02, R * 0.48, -R * 0.09, R * 0.34]);
      ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#4a2c0a', 1);
    }

    // 左手（前伸祝福：袖口钟形 + 手）
    ctx.save();
    ctx.translate(R * 0.38, -R * 0.26);
    ctx.rotate(0.32 - S.wind * 0.4);
    // 宽袖
    ctx.beginPath();
    ctx.moveTo(-R * 0.08, -R * 0.12); ctx.quadraticCurveTo(R * 0.3, -R * 0.3, R * 0.5, R * 0.02);
    ctx.quadraticCurveTo(R * 0.44, R * 0.26, R * 0.16, R * 0.34); ctx.quadraticCurveTo(-R * 0.02, R * 0.2, -R * 0.08, -R * 0.12);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'sleeve', -R * 0.1, -R * 0.3, R * 0.5, R * 0.36, [0, '#f4eeff', 0.36, '#c8b8ee', 0.74, '#8874c0', 1, '#4a3c7e'], '#b8a8e0');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.8, -R * 0.12, -R * 0.34, R * 0.66, R * 0.72); ctx.restore(); }
    ink(ctx, INKC, 1.9);
    // 金袖边 + 祝福手
    ctx.beginPath(); ctx.moveTo(R * 0.12, R * 0.32); ctx.quadraticCurveTo(R * 0.3, R * 0.2, R * 0.3, -R * 0.04);
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1, R * 0.055); ctx.stroke();
    orb(ctx, low, K + 'hand', R * 0.28, R * 0.3, R * 0.14, '#fff2d8', '#f0cfa4', '#a87a50', INKC, 1.3);
    ctx.restore();

    // 法杖（+x 侧竖立：木杆 + 金月牙 + 绿焰圣珠；治愈/前摇时增亮）
    const stX = R * 0.56, stTop = -R * 0.98;
    ctx.beginPath(); ctx.moveTo(stX, R * 0.82); ctx.lineTo(stX + R * 0.04, stTop);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#2a1a0e'; ctx.lineWidth = Math.max(2, R * 0.15); ctx.stroke();
    ctx.strokeStyle = low ? '#8a6238' : LG(ctx, K + 'staff', stX - R * 0.1, 0, stX + R * 0.14, 0, [0, '#e6bc84', 0.4, '#a87844', 0.8, '#5e3e1c', 1, '#2e1c0a']);
    ctx.lineWidth = Math.max(1.2, R * 0.09); ctx.stroke();
    if (!low) {
      ctx.strokeStyle = 'rgba(255,236,196,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(stX - R * 0.04, R * 0.7); ctx.lineTo(stX - R * 0.01, stTop + R * 0.1); ctx.stroke();
      // 金月牙杖头（双弧）
      for (const [lw, col] of [[R * 0.17, '#3a2408'], [R * 0.1, '#ffd54f'], [R * 0.035, '#fff6c8']]) {
        ctx.beginPath(); ctx.arc(stX + R * 0.04, stTop - R * 0.08, R * 0.3, -2.5, -0.64);
        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.stroke();
      }
      // 圣珠（绿焰）：治愈充能/治疗释放时增亮
      const orbY2 = stTop - R * 0.14;
      const gl = 0.4 + 0.14 * Math.sin(t * 3 + S.id) + 0.45 * heal + 0.5 * rel;
      this._glowAt(ctx, '#7ee07e', stX + R * 0.04, orbY2, R * (0.5 + 0.4 * heal + 0.4 * rel), gl);
      orb(ctx, low, K + 'orb', stX + R * 0.04, orbY2, R * 0.17, '#f6fff0', '#a8f090', '#3f9a4a', '#103a1a', 1.5);
      if (!low) {
        spec(ctx, stX + R * 0.0, orbY2 - R * 0.06, R * 0.06, R * 0.035, -0.5, 0.95);
        // 绿焰舌（2 小舌）
        const fl = Math.sin(t * 9 + S.id) * R * 0.05;
        ctx.beginPath(); ctx.moveTo(stX + R * 0.04 - R * 0.1, orbY2 - R * 0.1);
        ctx.quadraticCurveTo(stX + R * 0.04, orbY2 - R * 0.44 + fl, stX + R * 0.04 + R * 0.1, orbY2 - R * 0.1); ctx.closePath();
        ctx.fillStyle = 'rgba(160,240,140,.8)'; ctx.fill();
      }
      // 治疗释放：扩散绿环（healRel 1→0）
      if (rel > 0.02) {
        const pa = ctx.globalAlpha;
        ctx.globalAlpha = pa * rel * 0.8;
        ctx.strokeStyle = '#a8f090'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, R * (0.5 + (1 - rel) * 1.0), 0, TAU); ctx.stroke();
        ctx.globalAlpha = pa;
      }
    }

    // 头部：兜帽（紫，尖拱）+ 内暗 + 脸（FACE_SPEC.priest 发光眼）+ 金冠环 + 垂布
    const hx = R * 0.02, hy = -R * 0.86;
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.44, hy + R * 0.3);
    ctx.quadraticCurveTo(hx - R * 0.52, hy - R * 0.34, hx - R * 0.04, hy - R * 0.62);
    ctx.quadraticCurveTo(hx + R * 0.46, hy - R * 0.5, hx + R * 0.46, hy - R * 0.02);
    ctx.quadraticCurveTo(hx + R * 0.46, hy + R * 0.34, hx + R * 0.16, hy + R * 0.4);
    ctx.quadraticCurveTo(hx - R * 0.2, hy + R * 0.44, hx - R * 0.44, hy + R * 0.3);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'hood', hx - R * 0.5, hy - R * 0.6, hx + R * 0.46, hy + R * 0.42, [0, '#fbf7ff', 0.26, '#c8b8ee', 0.58, '#8874c0', 0.84, '#54448e', 1, '#2c2252'], '#a08dd4');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.1));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.8, hx - R * 0.54, hy - R * 0.64, R * 1.04, R * 1.1);
      ctx.fillStyle = 'rgba(28,20,58,.34)'; ctx.beginPath(); ctx.moveTo(hx + R * 0.14, hy - R * 0.7); ctx.lineTo(hx + R * 0.6, hy - R * 0.7); ctx.lineTo(hx + R * 0.6, hy + R * 0.5); ctx.lineTo(hx + R * 0.2, hy + R * 0.5); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 兜帽开口（内暗深紫）
    pEll(ctx, hx + R * 0.1, hy + R * 0.08, R * 0.3, R * 0.33, 0.06, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'hoodin', hx - R * 0.2, hy - R * 0.24, hx + R * 0.4, hy + R * 0.4, [0, '#3a2f5a', 0.5, '#241c40', 1, '#100c22'], '#241c40');
    ctx.fill(); ink(ctx, INKC, 1.6);
    // 脸（苍白）
    orb(ctx, low, K + 'face', hx + R * 0.12, hy + R * 0.1, R * 0.24, '#fbf4ff', '#e2d4f4', '#8672b0', INKC, 1.4, 1.06);
    this._drawFace(ctx, hx + R * 0.12, hy + R * 0.06, R * 0.25, S, FACE_SPEC.priest);
    if (!low) { this._glowAt(ctx, '#ffe082', hx + R * 0.2, hy + R * 0.04, R * 0.34, 0.35 + 0.12 * Math.sin(t * 2.5 + S.id)); }
    // 金冠环（额前）+ 中央宝石
    ctx.beginPath(); ctx.moveTo(hx - R * 0.26, hy - R * 0.18); ctx.quadraticCurveTo(hx + R * 0.1, hy - R * 0.34, hx + R * 0.42, hy - R * 0.14);
    ctx.strokeStyle = '#3a2408'; ctx.lineWidth = Math.max(1.8, R * 0.12); ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.1, R * 0.065); ctx.stroke();
    orb(ctx, low, K + 'gem', hx + R * 0.12, hy - R * 0.24, R * 0.09, '#fff0d0', '#ffd54f', '#b0463a', '#3a0e0a', 1.1, 1.1);
    // 兜帽垂布（两侧垂带）
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(hx + sgn * R * 0.42, hy + R * 0.02); ctx.quadraticCurveTo(hx + sgn * R * 0.52, hy + R * 0.3, hx + sgn * R * 0.4, hy + R * 0.5);
      ctx.lineTo(hx + sgn * R * 0.24, hy + R * 0.46); ctx.quadraticCurveTo(hx + sgn * R * 0.34, hy + R * 0.24, hx + sgn * R * 0.28, hy + R * 0.04); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'lapp' + sgn, hx + sgn * R * 0.5, hy, hx + sgn * R * 0.24, hy + R * 0.5, [0, '#e2d4f8', 0.35, '#a08dd4', 0.75, '#5c4c96', 1, '#2c2252'], '#a08dd4');
      ctx.fill(); ink(ctx, INKC, 1.5);
    }
    ctx.restore();
  }

  // ---- 裂体（绿黏液巨株：鼓胀分叶 + 发光胞核 + 獠牙巨口；蓄势鼓胀 / 命中塌缩）----
  _eSplitter(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'spl:';
    const INKC = '#14260e';
    const small = S.small;
    const breathe = 1 + Math.sin(ph * 2) * 0.035 * mo + S.wind * 0.07;
    const squash = S.sinceHit < 0.22 ? 1 - 0.12 * Math.sin((1 - S.sinceHit / 0.22) * Math.PI) : 1;
    ctx.save();
    ctx.scale((2 - squash) * (1 / Math.sqrt(breathe)), squash * breathe);

    // 黏液地摊（脚下渗液 + 反光）
    pEll(ctx, 0, R * 0.86, R * 0.86, R * 0.22, 0, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'puddle', -R * 0.86, R * 0.64, R * 0.86, R * 1.08, [0, '#a8e878', 0.5, '#5ea642', 1, '#2a5a20'], '#6ab04a');
    ctx.fill(); ink(ctx, '#173a14', 1.6);
    if (!low) { ctx.strokeStyle = 'rgba(230,255,200,.65)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.ellipse(-R * 0.24, R * 0.82, R * 0.3, R * 0.06, -0.1, 0, TAU); ctx.stroke(); }

    // 后叶（左右鼓包，暗面，先画）
    for (const sgn of [-1, 1]) {
      if (small && sgn > 0) continue;
      ctx.beginPath();
      ctx.moveTo(sgn * R * 0.1, R * 0.3);
      ctx.quadraticCurveTo(sgn * R * 0.98, R * 0.36, sgn * R * 0.92, -R * 0.18);
      ctx.quadraticCurveTo(sgn * R * 0.86, -R * 0.62, sgn * R * 0.4, -R * 0.56);
      ctx.quadraticCurveTo(sgn * R * 0.2, -R * 0.4, sgn * R * 0.1, R * 0.3);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'lobe' + sgn, sgn * R * 0.9, -R * 0.6, sgn * R * 0.1, R * 0.4, sgn < 0 ? [0, '#e6ffc4', 0.32, '#a2e06a', 0.68, '#5aa23e', 1, '#2c6626'] : [0, '#7cc254', 0.4, '#4f9238', 0.8, '#2f6a24', 1, '#163c14'], sgn < 0 ? '#8fd25e' : '#5aa23e');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'slime', 0.85, sgn * R, -R * 0.7, R * 1.1, R * 1.2); ctx.restore(); }
      ink(ctx, INKC, 2);
      if (!low) { // 鼓包高光点
        spec(ctx, sgn * R * 0.62, -R * 0.24, R * 0.14, R * 0.08, sgn * -0.6, 0.6);
      }
    }

    // 主躯干（梨形鼓腹：顶窄底宽 + 径向球面光）
    ctx.beginPath();
    ctx.moveTo(-R * 0.2, -R * 0.84);
    ctx.quadraticCurveTo(-R * 0.66, -R * 0.56, -R * 0.74, R * 0.1);
    ctx.quadraticCurveTo(-R * 0.8, R * 0.6, -R * 0.36, R * 0.78);
    ctx.quadraticCurveTo(0, R * 0.92, R * 0.36, R * 0.78);
    ctx.quadraticCurveTo(R * 0.8, R * 0.6, R * 0.74, R * 0.1);
    ctx.quadraticCurveTo(R * 0.66, -R * 0.56, R * 0.2, -R * 0.84);
    ctx.quadraticCurveTo(0, -R * 0.94, -R * 0.2, -R * 0.84);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'body', -R * 0.5, -R * 0.8, R * 0.6, R * 0.8, [0, '#f2ffd8', 0.24, '#c2f088', 0.5, '#86d056', 0.76, '#4e9a3a', 0.92, '#2f6a28', 1, '#1a4218'], '#8fd25e');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'slime', 0.9, -R * 0.8, -R, R * 1.6, R * 2);
      // 右侧背光 + 底部暗
      ctx.fillStyle = 'rgba(14,44,16,.34)'; ctx.beginPath(); ctx.moveTo(R * 0.14, -R); ctx.lineTo(R, -R); ctx.lineTo(R, R); ctx.lineTo(R * 0.2, R); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(12,36,12,.34)'; ctx.beginPath(); ctx.ellipse(0, R * 0.86, R * 0.8, R * 0.3, 0, 0, TAU); ctx.fill();
      // 顶部受光高光（大弧）
      ctx.fillStyle = 'rgba(255,255,236,.42)'; ctx.beginPath(); ctx.ellipse(-R * 0.28, -R * 0.44, R * 0.24, R * 0.36, 0.5, 0, TAU); ctx.fill();
      // 内芯（深色胞核 + 亮环，随 breathe 微胀）
      ctx.fillStyle = RG(ctx, K + 'core', -R * 0.08, R * 0.02, R * 0.06, R * 0.62, [0, '#fff8c0', 0.3, '#c6ec6a', 0.62, '#4c8a2e', 0.88, '#22501c', 1, 'rgba(20,50,16,0)']);
      ctx.beginPath(); ctx.ellipse(-R * 0.04, R * 0.06, R * 0.5, R * 0.46, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(30,70,20,.55)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(-R * 0.04, R * 0.06, R * 0.44, R * 0.4, 0.1, 0, TAU); ctx.stroke();
      // 胞核内亮核（发光）
      ctx.fillStyle = RG(ctx, K + 'nuc', -R * 0.06, R * 0.04, R * 0.02, R * 0.2, [0, '#ffffe0', 0.5, '#e6ff90', 1, 'rgba(150,220,80,0)']);
      ctx.beginPath(); ctx.ellipse(-R * 0.06, R * 0.04, R * 0.2, R * 0.16, 0, 0, TAU); ctx.fill();
      // 绿色荧光孢子点（3 颗）
      for (const p of [[-R * 0.5, R * 0.2], [R * 0.46, R * 0.3], [-R * 0.34, R * 0.56]]) { pCirc(ctx, p[0], p[1], R * 0.055); ctx.fillStyle = 'rgba(240,255,170,.85)'; ctx.fill(); }
      ctx.restore();
    }

    // 獠牙巨口（wind 张 / sinceHit 咬合）
    const open = 0.22 + S.wind * 0.5 + (S.sinceHit < 0.22 ? -0.16 : 0);
    const mY = R * 0.34, mX = R * 0.04;
    ctx.beginPath();
    ctx.moveTo(mX - R * 0.42, mY - R * 0.02);
    ctx.quadraticCurveTo(mX, mY - R * 0.18 - open * R * 0.16, mX + R * 0.42, mY - R * 0.04);
    ctx.quadraticCurveTo(mX + R * 0.3, mY + R * (0.1 + open * 0.34), mX, mY + R * (0.14 + open * 0.42));
    ctx.quadraticCurveTo(mX - R * 0.3, mY + R * (0.1 + open * 0.34), mX - R * 0.42, mY - R * 0.02);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'maw', mX - R * 0.4, mY - R * 0.2, mX + R * 0.4, mY + R * 0.6, [0, '#3a1420', 0.4, '#240c14', 1, '#0e0408'], '#2c1018');
    ctx.fill();
    ink(ctx, '#0e0508', 1.9);
    if (!low) {
      // 口腔内黏液反光 + 舌
      ctx.fillStyle = 'rgba(120,40,60,.6)'; ctx.beginPath(); ctx.ellipse(mX, mY + R * (0.12 + open * 0.22), R * 0.22, R * 0.08, 0, 0, TAU); ctx.fill();
      // 上排牙（4 颗尖牙）
      ctx.fillStyle = '#fffbe6';
      for (let k = 0; k < 4; k++) {
        const tx = mX - R * 0.3 + k * R * 0.2, ty = mY - R * 0.06 - open * R * 0.08 + Math.abs(k - 1.5) * R * 0.03;
        pPoly(ctx, [tx - R * 0.075, ty, tx + R * 0.075, ty, tx + (k === 0 || k === 3 ? 0.02 : -0.02) * R, ty + R * 0.16]); ctx.fill();
        ink(ctx, '#3a2a14', 0.9);
      }
      // 下排牙（3 颗，反向）
      for (let k = 0; k < 3; k++) {
        const tx = mX - R * 0.2 + k * R * 0.2, ty = mY + R * (0.12 + open * 0.36);
        pPoly(ctx, [tx - R * 0.065, ty, tx + R * 0.065, ty, tx, ty - R * 0.13]); ctx.fill();
        ink(ctx, '#3a2a14', 0.9);
      }
    }
    // 眼睛（两只小凶眼，白底黑瞳 + 怒眉）
    for (const sgn of [-1, 1]) {
      const ex = mX + sgn * R * 0.28, ey = -R * 0.16;
      orb(ctx, low, K + 'eye' + sgn, ex, ey, R * 0.13, '#ffffff', '#f6f6e8', '#a8b090', INKC, 1.5, 1.1);
      pCirc(ctx, ex + R * 0.03, ey + R * 0.02, R * 0.06); ctx.fillStyle = '#16200e'; ctx.fill();
      if (!low) { pCirc(ctx, ex - R * 0.01, ey - R * 0.03, R * 0.025); ctx.fillStyle = '#fff'; ctx.fill(); }
      // 怒眉（上眼睑斜压）
      ctx.beginPath(); ctx.moveTo(ex - sgn * R * 0.14, ey - R * 0.1); ctx.lineTo(ex + sgn * R * 0.16, ey - R * 0.2);
      ctx.strokeStyle = '#1c3414'; ctx.lineWidth = Math.max(1.4, R * 0.075); ctx.lineCap = 'round'; ctx.stroke();
    }
    // 根须短爪（两侧小爪）
    for (const sgn of [-1, 1]) {
      if (small && sgn > 0) continue;
      ctx.beginPath(); ctx.moveTo(sgn * R * 0.62, R * 0.3); ctx.quadraticCurveTo(sgn * R * 0.94, R * 0.4, sgn * R * 1.02, R * 0.62);
      ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.18; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = low ? '#6fae46' : LG(ctx, K + 'claw' + sgn, sgn * R * 0.6, R * 0.3, sgn * R * 1.0, R * 0.64, [0, '#b6e880', 0.5, '#6fae46', 1, '#2e6226']);
      ctx.lineWidth = R * 0.11; ctx.stroke();
      for (let k = 0; k < 2; k++) {
        ctx.beginPath(); ctx.moveTo(sgn * R * 1.0, R * 0.6); ctx.lineTo(sgn * (R * 1.1 + k * 0.02), R * (0.74 + k * 0.08));
        ctx.strokeStyle = '#e6f8c4'; ctx.lineWidth = R * 0.05; ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ---- 荒原狼（侧身四足：蓬尾 + 鬃毛 + 獠牙 + 琥珀狼眼；蓄势低伏张颌）----
  _eWolf(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'wlf:';
    const INKC = '#1a110b';
    const bob = -Math.abs(Math.sin(ph)) * R * 0.06 * mo;
    const jawK = Math.min(1, S.wind * 0.55 + (S.sinceHit < 0.24 ? Math.sin((1 - S.sinceHit / 0.24) * Math.PI) * 0.9 : 0));
    ctx.save();
    ctx.translate(0, bob);

    // 尾巴（蓬松上扬，毛簇锯齿缘）
    const tw = Math.sin(ph - 0.8) * 0.26 * mo;
    ctx.save();
    ctx.translate(-R * 0.66, -R * 0.06);
    ctx.rotate(-0.42 + tw);
    ctx.beginPath();
    ctx.moveTo(R * 0.04, R * 0.16);
    ctx.quadraticCurveTo(-R * 0.36, R * 0.14, -R * 0.82, -R * 0.1);
    ctx.quadraticCurveTo(-R * 0.62, -R * 0.24, -R * 0.72, -R * 0.4);
    ctx.quadraticCurveTo(-R * 0.48, -R * 0.34, -R * 0.46, -R * 0.52);
    ctx.quadraticCurveTo(-R * 0.24, -R * 0.36, -R * 0.18, -R * 0.46);
    ctx.quadraticCurveTo(-R * 0.04, -R * 0.34, R * 0.1, -R * 0.24);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'tail', -R * 0.8, -R * 0.5, R * 0.1, R * 0.16, [0, '#e6d8c4', 0.3, '#b4a08a', 0.62, '#7f7060', 0.86, '#564a40', 1, '#2e2620'], '#8a7a6a');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'fur', 1, -R * 0.86, -R * 0.56, R, R * 0.76);
      ctx.fillStyle = 'rgba(60,50,40,.34)'; ctx.beginPath(); ctx.ellipse(-R * 0.3, -R * 0.06, R * 0.5, R * 0.14, 0.1, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,246,226,.4)'; ctx.beginPath(); ctx.ellipse(-R * 0.56, -R * 0.24, R * 0.22, R * 0.08, -0.4, 0, TAU); ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // 四肢（远侧两条暗，近侧两条亮；奔跑摆动）
    const leg = (hx, hy, s2, back, front, key2) => {
      const fx = hx + s2 * R * 0.26, fy = R * 0.78 - Math.max(0, s2) * R * 0.16;
      const kx = (hx + fx) * 0.5 + (front ? -R * 0.06 : R * 0.08), ky = (hy + fy) * 0.5 + R * 0.02;
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.quadraticCurveTo(kx + (front ? -R * 0.08 : R * 0.1), ky, fx, fy - R * 0.04);
      ctx.lineCap = 'round ';
      ctx.strokeStyle = back ? '#3e322a' : (low ? '#8a7a6a' : LG(ctx, K + key2, -R, hy, R, fy, [0, '#c9b49c', 0.45, '#8a7a6a', 1, '#4c3f36']));
      ctx.lineWidth = R * (back ? 0.19 : 0.22); ctx.stroke();
      // 爪
      pEll(ctx, fx + R * 0.06, fy, R * 0.16, R * 0.09, 0.1, 0, 0);
      ctx.fillStyle = back ? '#2e2620' : (low ? '#5a4c40' : LG(ctx, K + key2 + 'p', -R, fy - R * 0.1, R, fy + R * 0.1, [0, '#9a8a78', 0.5, '#5a4c40', 1, '#241c16']));
      ctx.fill(); ink(ctx, INKC, Math.max(1.1, R * 0.05));
      if (!low) { ctx.strokeStyle = '#f2e6d2'; ctx.lineWidth = Math.max(0.9, R * 0.035); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(fx + R * 0.16, fy + R * 0.02); ctx.lineTo(fx + R * 0.24, fy + R * 0.06); ctx.moveTo(fx + R * 0.14, fy + R * 0.06); ctx.lineTo(fx + R * 0.22, fy + R * 0.11); ctx.stroke(); }
    };
    leg(-R * 0.5, R * 0.02, Math.sin(ph + 2.2), true, false, 'lhb');
    leg(R * 0.4, R * 0.06, Math.sin(ph + 1.05), true, true, 'lfb');

    // 躯干（弓背 + 腹线 + 背毛；弧面渐变 + 毛纹）
    ctx.beginPath();
    ctx.moveTo(-R * 0.86, -R * 0.02);
    ctx.quadraticCurveTo(-R * 0.68, -R * 0.5, -R * 0.16, -R * 0.48);
    ctx.quadraticCurveTo(R * 0.24, -R * 0.48, R * 0.44, -R * 0.32);
    ctx.quadraticCurveTo(R * 0.58, -R * 0.1, R * 0.5, R * 0.14);
    ctx.quadraticCurveTo(R * 0.26, R * 0.36, -R * 0.12, R * 0.34);
    ctx.quadraticCurveTo(-R * 0.58, R * 0.34, -R * 0.82, R * 0.16);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'body', -R * 0.8, -R * 0.5, R * 0.5, R * 0.36, [0, '#e6d6c0', 0.24, '#bca890', 0.54, '#8a7a6a', 0.8, '#5e5148', 1, '#332a24'], '#8a7a6a');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'fur', 1, -R * 0.9, -R * 0.52, R * 1.5, R * 0.92);
      // 腹侧浅毛
      ctx.fillStyle = 'rgba(255,246,232,.42)';
      ctx.beginPath(); ctx.ellipse(-R * 0.06, R * 0.26, R * 0.5, R * 0.14, -0.04, 0, TAU); ctx.fill();
      // 肩胛肌肉亮弧 + 腹底暗
      ctx.fillStyle = 'rgba(255,244,222,.3)'; ctx.beginPath(); ctx.ellipse(R * 0.06, -R * 0.24, R * 0.24, R * 0.16, -0.3, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(24,18,14,.34)'; ctx.beginPath(); ctx.ellipse(-R * 0.1, R * 0.38, R * 0.7, R * 0.16, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(24,18,14,.3)'; ctx.beginPath(); ctx.ellipse(-R * 0.74, R * 0.12, R * 0.24, R * 0.3, 0.2, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 背脊鬃毛（深色锯齿簇）
    ctx.beginPath();
    for (let k = 0; k < 5; k++) {
      const bx = -R * 0.66 + k * R * 0.19, by = -R * (0.42 + Math.sin((k / 4) * Math.PI) * 0.08);
      ctx.moveTo(bx - R * 0.1, by + R * 0.12); ctx.lineTo(bx - R * 0.02, by - R * 0.14 - (k % 2) * R * 0.04); ctx.lineTo(bx + R * 0.1, by + R * 0.08);
    }
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.12; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#5e5148' : LG(ctx, K + 'mane', 0, -R * 0.6, 0, -R * 0.3, [0, '#9a8a78', 0.5, '#6a5c50', 1, '#3a302a']);
    ctx.lineWidth = R * 0.06; ctx.stroke();

    // 近侧双腿（后腿 + 前腿）
    leg(-R * 0.42, R * 0.06, Math.sin(ph), false, false, 'lhf');
    leg(R * 0.46, R * 0.1, Math.sin(ph - 1.05), false, true, 'lff');
    // 肩部肌肉弧线（亮）
    if (!low) {
      ctx.strokeStyle = 'rgba(255,244,224,.55)'; ctx.lineWidth = Math.max(1, R * 0.05); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(R * 0.02, -R * 0.14, R * 0.26, 2.5, 3.8); ctx.stroke();
    }

    // 颈部毛领（锯齿粗毛，环颈）
    ctx.save();
    ctx.translate(R * 0.42, -R * 0.3);
    for (let k = 0; k < 4; k++) {
      const a = -0.5 + k * 0.42;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * R * 0.14, Math.sin(a) * R * 0.14 - R * 0.06);
      ctx.lineTo(Math.cos(a) * R * 0.36, Math.sin(a) * R * 0.3 - R * 0.16); ctx.lineTo(Math.cos(a + 0.34) * R * 0.2, Math.sin(a + 0.34) * R * 0.2 - R * 0.04); ctx.closePath();
      ctx.fillStyle = k % 2 ? '#6f6258' : '#54483e'; ctx.fill(); ink(ctx, INKC, 1.6);
    }
    ctx.restore();
    // 颈（连接躯干与头）
    ctx.beginPath();
    ctx.moveTo(R * 0.32, -R * 0.34); ctx.quadraticCurveTo(R * 0.54, -R * 0.62, R * 0.7, -R * 0.56);
    ctx.lineTo(R * 0.76, -R * 0.28); ctx.quadraticCurveTo(R * 0.56, -R * 0.2, R * 0.46, -R * 0.08); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'neck', R * 0.3, -R * 0.6, R * 0.78, -R * 0.1, [0, '#e6d6c0', 0.4, '#b09c86', 0.8, '#6e6054', 1, '#3a302a'], '#a8947e');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'fur', 0.9, R * 0.3, -R * 0.62, R * 0.5, R * 0.56); ctx.restore(); }
    ink(ctx, INKC, 2);

    // 头（楔形颅 + 长吻 + 下颌 + 牙 + 双耳 + 琥珀狼眼）
    const hx = R * 0.8, hy = -R * 0.46;
    // 下颌（随 jawK 张开）
    ctx.save();
    ctx.translate(hx + R * 0.14, hy + R * 0.16);
    ctx.rotate(jawK * 0.42);
    ctx.beginPath();
    ctx.moveTo(-R * 0.1, 0); ctx.lineTo(R * 0.38, R * 0.02); ctx.lineTo(R * 0.42, R * 0.12); ctx.lineTo(R * 0.06, R * 0.2); ctx.lineTo(-R * 0.1, R * 0.14); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'jaw', -R * 0.1, 0, R * 0.42, R * 0.2, [0, '#f0e2cc', 0.45, '#c0aa90', 1, '#6a5a4a'], '#c0aa90');
    ctx.fill(); ink(ctx, INKC, 1.9);
    if (!low) { // 下獠牙 2
      ctx.fillStyle = '#fffbe8';
      pPoly(ctx, [R * 0.3, R * 0.02, R * 0.38, R * 0.02, R * 0.34, -R * 0.12]); ctx.fill(); ink(ctx, '#3a2a14', 0.8);
      pPoly(ctx, [R * 0.14, R * 0.02, R * 0.22, R * 0.02, R * 0.18, -R * 0.09]); ctx.fill(); ink(ctx, '#3a2a14', 0.8);
    }
    ctx.restore();
    // 口腔暗部（张口时露出）
    if (jawK > 0.06) {
      ctx.beginPath(); ctx.moveTo(hx + R * 0.06, hy + R * 0.14); ctx.quadraticCurveTo(hx + R * 0.34, hy + R * 0.16, hx + R * 0.5, hy + R * 0.2);
      ctx.lineTo(hx + R * 0.48, hy + R * 0.3); ctx.quadraticCurveTo(hx + R * 0.24, hy + R * 0.34, hx + R * 0.04, hy + R * 0.3); ctx.closePath();
      ctx.fillStyle = '#3a1212'; ctx.fill();
    }
    // 上颅 + 吻部（一体弧面）
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.26, hy - R * 0.14);
    ctx.quadraticCurveTo(hx - R * 0.1, hy - R * 0.42, hx + R * 0.14, hy - R * 0.32);
    ctx.quadraticCurveTo(hx + R * 0.34, hy - R * 0.24, hx + R * 0.58, hy - R * 0.04);
    ctx.quadraticCurveTo(hx + R * 0.64, hy + R * 0.08, hx + R * 0.52, hy + R * 0.14);
    ctx.quadraticCurveTo(hx + R * 0.22, hy + R * 0.2, hx - R * 0.02, hy + R * 0.18);
    ctx.quadraticCurveTo(hx - R * 0.24, hy + R * 0.16, hx - R * 0.26, hy - R * 0.14);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'head', hx - R * 0.26, hy - R * 0.4, hx + R * 0.6, hy + R * 0.18, [0, '#f2e6d4', 0.28, '#cdb9a2', 0.58, '#9a8874', 0.86, '#5e5148', 1, '#332a24'], '#b4a08a');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.1));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'fur', 0.9, hx - R * 0.3, hy - R * 0.44, R * 0.95, R * 0.66);
      ctx.fillStyle = 'rgba(255,248,236,.4)'; ctx.beginPath(); ctx.ellipse(hx + R * 0.3, hy + R * 0.06, R * 0.24, R * 0.08, 0.1, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(30,22,16,.3)'; ctx.beginPath(); ctx.ellipse(hx + R * 0.06, hy - R * 0.3, R * 0.4, R * 0.12, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 上獠牙（13 颗）
    if (!low) {
      ctx.fillStyle = '#fffbe8';
      pPoly(ctx, [hx + R * 0.38, hy + R * 0.12, hx + R * 0.47, hy + R * 0.12, hx + R * 0.42, hy + R * 0.28]); ctx.fill(); ink(ctx, '#3a2a14', 0.8);
      pPoly(ctx, [hx + R * 0.22, hy + R * 0.14, hx + R * 0.3, hy + R * 0.14, hx + R * 0.26, hy + R * 0.24]); ctx.fill(); ink(ctx, '#3a2a14', 0.8);
    }
    // 鼻（黑湿鼻头 + 高光）
    orb(ctx, low, K + 'nose', hx + R * 0.58, hy + R * 0.02, R * 0.085, '#6a5a54', '#2e2622', '#120c0a', '#080504', 1.2, 0.86);
    if (!low) { pCirc(ctx, hx + R * 0.55, hy - R * 0.01, R * 0.022); ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.fill(); }
    // 双耳（尖三角 + 内耳深粉）
    for (const [ex, ey, er] of [[hx - R * 0.14, hy - R * 0.28, -0.34], [hx + R * 0.04, hy - R * 0.34, 0.06]]) {
      ctx.save(); ctx.translate(ex, ey); ctx.rotate(er + jawK * 0.28);
      ctx.beginPath(); ctx.moveTo(-R * 0.14, R * 0.06); ctx.lineTo(0, -R * 0.34); ctx.lineTo(R * 0.16, R * 0.04); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'ear', -R * 0.14, -R * 0.34, R * 0.16, R * 0.06, [0, '#e6d4c0', 0.45, '#9a8874', 1, '#4a3e34'], '#9a8874');
      ctx.fill(); ink(ctx, INKC, 1.9);
      ctx.beginPath(); ctx.moveTo(-R * 0.06, R * 0.02); ctx.lineTo(0, -R * 0.22); ctx.lineTo(R * 0.07, 0); ctx.closePath();
      ctx.fillStyle = '#7a4a48'; ctx.fill();
      ctx.restore();
    }
    // 狼眼（琥珀发光 + 竖瞳 + 怒眉）
    const eyeX = hx + R * 0.16, eyeY = hy - R * 0.08;
    if (!low) this._glowAt(ctx, '#ffdd55', eyeX, eyeY, R * 0.32, 0.3 + 0.32 * S.wind + (S.sinceHit < 0.2 ? 0.3 : 0));
    ctx.beginPath(); ctx.moveTo(eyeX - R * 0.14, eyeY + R * 0.02); ctx.quadraticCurveTo(eyeX, eyeY - R * 0.14, eyeX + R * 0.16, eyeY - R * 0.02);
    ctx.quadraticCurveTo(eyeX, eyeY + R * 0.08, eyeX - R * 0.14, eyeY + R * 0.02); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'eye', eyeX - R * 0.14, eyeY - R * 0.1, eyeX + R * 0.16, eyeY + R * 0.08, [0, '#fff6b0', 0.45, '#ffdd55', 1, '#d97a1e'], '#ffdd55');
    ctx.fill(); ink(ctx, '#2a1a0a', 1.4);
    pEll(ctx, eyeX + R * 0.02, eyeY - R * 0.01, R * 0.028, R * 0.08, 0.08, 0, 0); ctx.fillStyle = '#1a0e06'; ctx.fill();
    if (!low) { pCirc(ctx, eyeX - R * 0.03, eyeY - R * 0.04, R * 0.022); ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fill(); }
    // 眉脊（压眼）
    ctx.beginPath(); ctx.moveTo(eyeX - R * 0.2, eyeY - R * 0.12); ctx.quadraticCurveTo(eyeX, eyeY - R * 0.26, eyeX + R * 0.22, eyeY - R * 0.14);
    ctx.strokeStyle = INKC; ctx.lineWidth = Math.max(1.6, R * 0.075); ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#7f7060'; ctx.lineWidth = Math.max(1, R * 0.036); ctx.stroke();
    // 颊侧毛簇（2 尖）
    ctx.beginPath(); ctx.moveTo(hx - R * 0.16, hy + R * 0.04); ctx.lineTo(hx - R * 0.36, hy + R * 0.14); ctx.lineTo(hx - R * 0.12, hy + R * 0.2); ctx.closePath();
    ctx.fillStyle = low ? '#8a7a6a' : LG(ctx, K + 'tuft', hx - R * 0.36, hy, hx - R * 0.1, hy + R * 0.2, [0, '#cdb9a2', 0.5, '#8a7a6a', 1, '#4a3e34']);
    ctx.fill(); ink(ctx, INKC, 1.6);
    // 故事细节：旧伤疤（右眼上方斜疤）+ 铁项圈
    if (!low) {
      ctx.strokeStyle = 'rgba(120,60,50,.85)'; ctx.lineWidth = Math.max(1, R * 0.045); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hx + R * 0.04, hy - R * 0.24); ctx.lineTo(hx + R * 0.24, hy - R * 0.04); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(R * 0.36, -R * 0.42); ctx.quadraticCurveTo(R * 0.5, -R * 0.14, R * 0.42, R * 0.04);
    ctx.strokeStyle = '#2a1c0e'; ctx.lineWidth = Math.max(1.4, R * 0.09); ctx.stroke();
    ctx.strokeStyle = '#a08050'; ctx.lineWidth = Math.max(1, R * 0.05); ctx.stroke();
    orb(ctx, low, K + 'tag', R * 0.44, R * 0.06, R * 0.075, '#fff6c0', '#ffd54f', '#8a5a14', '#3a2608', 0.9, 1.1);
    ctx.restore();
  }

  // ---- 蝠群（三只紫蝠叠群：膜翼指骨 + 大耳 + 獠牙；flapPh 振翅）----
  _eBat(ctx, S) {
    const R = S.R, low = S.low, mo = S.motion, t = S.t;
    const KEY = 'bat' + (S.id || 0) + ':';
    const INKC = '#150e26';
    const bat = (cx, cy, sc, idx, hover) => {
      const fl = Math.sin(t * 11 + S.flapPh + idx * 1.7) * 0.52 * mo;
      ctx.save();
      ctx.translate(cx + Math.sin(t * 3 + idx * 2) * R * 0.05 * mo, cy - hover * R * 0.1 * mo);
      ctx.scale(sc, sc);
      // 双翼（左右：翼膜 + 指骨 + 翼爪）
      for (const sgn of [-1, 1]) {
        ctx.save();
        ctx.translate(sgn * R * 0.1, -R * 0.04);
        ctx.rotate(sgn * (-0.16 + fl));
        ctx.scale(sgn, 1);
        // 翼膜（扇贝形后缘）
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(R * 0.44, -R * 0.4, R * 1.16, -R * 0.34);   // 前缘至翼尖
        ctx.quadraticCurveTo(R * 1.0, -R * 0.06, R * 0.96, -R * 0.02);   // 翼尖回折
        ctx.quadraticCurveTo(R * 0.84, R * 0.14, R * 0.72, R * 0.08);    // 第 1 扇贝
        ctx.quadraticCurveTo(R * 0.6, R * 0.3, R * 0.44, R * 0.2);       // 第 2 扇贝
        ctx.quadraticCurveTo(R * 0.3, R * 0.36, R * 0.14, R * 0.22);     // 第 3 扇贝
        ctx.lineTo(0, R * 0.1);
        ctx.closePath();
        ctx.fillStyle = F(ctx, low, KEY + 'wing' + idx + sgn, 0, -R * 0.36, R * 1.1, R * 0.3, [0, '#b8a6e0', 0.3, '#8a76b8', 0.66, '#5a4a7a', 0.88, '#3a2c56', 1, '#1e1434'], '#6b5b8a');
        ctx.fill();
        ink(ctx, INKC, 1.8 * (1.8));
        if (!low) {
          ctx.save(); ctx.clip();
          TEX(ctx, 'leather', 0.7, 0, -R * 0.4, R * 1.2, R * 0.8);
          // 指骨（3 根自翼根放射）+ 受光前缘
          ctx.strokeStyle = 'rgba(26,16,48,.75)'; ctx.lineWidth = Math.max(1.2, R * 0.055); ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(R * 0.06, -R * 0.02); ctx.quadraticCurveTo(R * 0.5, -R * 0.28, R * 1.08, -R * 0.3); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(R * 0.06, R * 0.02); ctx.quadraticCurveTo(R * 0.46, R * 0.02, R * 0.68, R * 0.08); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(R * 0.04, R * 0.06); ctx.quadraticCurveTo(R * 0.3, R * 0.14, R * 0.42, R * 0.2); ctx.stroke();
          ctx.strokeStyle = 'rgba(220,204,255,.55)'; ctx.lineWidth = 1.1;
          ctx.beginPath(); ctx.moveTo(R * 0.08, -R * 0.1); ctx.quadraticCurveTo(R * 0.5, -R * 0.36, R * 1.08, -R * 0.32); ctx.stroke();
          // 膜内暗纹
          ctx.fillStyle = 'rgba(20,12,40,.24)'; ctx.beginPath(); ctx.ellipse(R * 0.6, R * 0.04, R * 0.3, R * 0.12, 0.1, 0, TAU); ctx.fill();
          ctx.restore();
        }
        // 翼爪（翼尖小钩爪）
        ctx.beginPath(); ctx.moveTo(R * 1.12, -R * 0.34); ctx.lineTo(R * 1.3, -R * 0.44); ctx.lineTo(R * 1.16, -R * 0.24); ctx.closePath();
        ctx.fillStyle = '#e6dcf8'; ctx.fill(); ink(ctx, INKC, 1.2);
        ctx.restore();
      }
      // 身体（毛茸球面 + 毛纹 + 浅腹）
      orb(ctx, low, KEY + 'body' + idx, 0, 0, R * 0.34, '#f0e6ff', '#9a8ac0', '#4a3a6c', INKC, 1.9, 1.12);
      if (!low) {
        ctx.save(); ctx.beginPath(); ctx.ellipse(0, 0, R * 0.34, R * 0.38, 0, 0, TAU); ctx.clip();
        TEX(ctx, 'fur', 0.9, -R * 0.36, -R * 0.4, R * 0.72, R * 0.8);
        ctx.fillStyle = 'rgba(255,246,255,.32)'; ctx.beginPath(); ctx.ellipse(R * 0.06, R * 0.1, R * 0.2, R * 0.2, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(18,10,36,.34)'; ctx.beginPath(); ctx.ellipse(-R * 0.16, -R * 0.12, R * 0.14, R * 0.24, 0.2, 0, TAU); ctx.fill();
        ctx.restore();
        spec(ctx, R * 0.12, -R * 0.16, R * 0.1, R * 0.06, -0.4, 0.55);
      }
      // 大耳（两只，内耳粉紫）
      for (const sgn of [-1, 1]) {
        ctx.save(); ctx.translate(sgn * R * 0.16, -R * 0.3); ctx.rotate(sgn * (0.3 - fl * 0.16));
        ctx.beginPath(); ctx.moveTo(-R * 0.12, R * 0.06); ctx.lineTo(sgn * R * 0.06, -R * 0.42); ctx.lineTo(R * 0.14, R * 0.04); ctx.closePath();
        ctx.fillStyle = F(ctx, low, KEY + 'ear' + idx + sgn, -R * 0.12, -R * 0.4, R * 0.14, R * 0.06, [0, '#cbb8f0', 0.5, '#7a6a9a', 1, '#33264e'], '#7a6a9a');
        ctx.fill(); ink(ctx, INKC, 1.7);
        ctx.beginPath(); ctx.moveTo(-R * 0.04, 0); ctx.lineTo(sgn * R * 0.03, -R * 0.28); ctx.lineTo(R * 0.07, -R * 0.01); ctx.closePath();
        ctx.fillStyle = '#b06a8a'; ctx.fill();
        ctx.restore();
      }
      // 眼（发光黄眼无瞳）+ 獠牙 2 + 小脚爪
      for (const sgn of [-1, 1]) {
        if (!low) this._glowAt(ctx, '#ffd54f', sgn * R * 0.13, -R * 0.06, R * 0.24, 0.4);
        pEll(ctx, sgn * R * 0.13, -R * 0.06, R * 0.075, R * 0.06, sgn * 0.2, 0, 0);
        ctx.fillStyle = '#ffe066'; ctx.fill(); ink(ctx, '#3a2608', 1.1);
        if (!low) { pCirc(ctx, sgn * R * 0.13 + 0.02 * R, -R * 0.075, R * 0.024); ctx.fillStyle = '#fff'; ctx.fill(); }
      }
      ctx.fillStyle = '#fffbe8';
      pPoly(ctx, [-R * 0.1, R * 0.12, -R * 0.03, R * 0.12, -R * 0.07, R * 0.24]); ctx.fill(); ink(ctx, '#3a2a14', 0.8);
      pPoly(ctx, [R * 0.03, R * 0.12, R * 0.1, R * 0.12, R * 0.07, R * 0.24]); ctx.fill(); ink(ctx, '#3a2a14', 0.8);
      // 鼻（小粉鼻） + 脚爪
      orb(ctx, low, KEY + 'nose' + idx, 0, R * 0.08, R * 0.055, '#f0c0c8', '#b06a7a', '#5a2a3a', '#2a1420', 0.9, 0.8);
      for (const sgn of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(sgn * R * 0.12, R * 0.3); ctx.lineTo(sgn * R * 0.16, R * 0.42); ctx.lineTo(sgn * R * 0.06, R * 0.4); ctx.closePath();
        ctx.fillStyle = '#cbb8e8'; ctx.fill(); ink(ctx, INKC, 1.2);
      }
      ctx.restore();
    };
    bat(-R * 0.7, -R * 0.34, 0.6, 1, Math.sin(t * 4.2 + 1));
    bat(R * 0.72, -R * 0.26, 0.56, 2, Math.sin(t * 4.2 + 3));
    bat(R * 0.02, R * 0.06, 1.0, 3, Math.sin(t * 4.2));
  }

  // ---- 铁甲重骑（披甲战马 + 铁面骑手 + 长枪；侧身冲锋）----
  _eCavalry(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'cav:';
    const INKC = '#171b24';
    const bob = -Math.abs(Math.sin(ph)) * R * 0.07 * mo;
    const thr = S.sinceHit < 0.26 ? Math.sin((1 - S.sinceHit / 0.26) * Math.PI * 0.5) : 0;
    ctx.save();
    ctx.translate(0, bob);

    // 马尾（黑长鬃，后扬）
    const tw = Math.sin(ph * 1.0 - 0.6) * 0.3 * mo;
    ctx.save();
    ctx.translate(-R * 0.72, R * 0.02);
    ctx.rotate(-0.3 + tw);
    ctx.beginPath();
    ctx.moveTo(0, -R * 0.1);
    ctx.quadraticCurveTo(-R * 0.42, -R * 0.04, -R * 0.72, R * 0.24);
    ctx.quadraticCurveTo(-R * 0.54, R * 0.3, -R * 0.56, R * 0.44);
    ctx.quadraticCurveTo(-R * 0.3, R * 0.26, -R * 0.2, R * 0.4);
    ctx.quadraticCurveTo(-R * 0.06, R * 0.2, R * 0.04, R * 0.14);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'tail', -R * 0.74, -R * 0.1, R * 0.1, R * 0.44, [0, '#6a5040', 0.4, '#3e2c22', 1, '#160e0a'], '#3e2c22');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'fur', 1, -R * 0.76, -R * 0.14, R * 0.86, R * 0.6); ctx.restore(); }
    ink(ctx, INKC, 1.9);
    ctx.restore();

    // 四肢（马腿：远侧暗 / 近侧亮；奔跑步态 + 铁蹄）
    const hLeg = (hx, hy, s2, back, front, key2) => {
      const fx = hx + s2 * R * 0.24, fy = R * 0.86 - Math.max(0, s2) * R * 0.2;
      const kx = (hx + fx) * 0.5 + (front ? -R * 0.05 : R * 0.06), ky = (hy + fy) * 0.5 + R * 0.02;
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.quadraticCurveTo(kx, ky, fx, fy - R * 0.04);
      ctx.lineCap = 'round';
      ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.24; ctx.stroke();
      ctx.strokeStyle = back ? '#2e211a' : (low ? '#5c4030' : LG(ctx, K + key2, -R, hy, R, fy, [0, '#9a7860', 0.42, '#6a4632', 1, '#33201a']));
      ctx.lineWidth = R * 0.17; ctx.stroke();
      // 腿甲（胫甲铁片）
      pRr(ctx, fx - R * 0.1, fy - R * 0.3, R * 0.2, R * 0.24, R * 0.05);
      ctx.fillStyle = F(ctx, low, K + key2 + 'gr', -R * 0.1, -R * 0.3, R * 0.1, -R * 0.06, back ? [0, '#9aa6b8', 0.5, '#55617a', 1, '#232c3c'] : [0, '#f0f5fb', 0.4, '#96a4b8', 0.8, '#4a566c', 1, '#1e2634'], back ? '#55617a' : '#96a4b8');
      ctx.fill(); ink(ctx, INKC, 1.2);
      // 铁蹄
      pEll(ctx, fx + R * 0.04, fy + R * 0.02, R * 0.13, R * 0.08, 0.08, 0, 0);
      ctx.fillStyle = F(ctx, low, K + key2 + 'hoof', -R * 0.1, fy - R * 0.08, R * 0.16, fy + R * 0.1, [0, '#9aa6b8', 0.5, '#4a5568', 1, '#161c26'], back ? '#4a5568' : '#8a98aa');
      ctx.fill(); ink(ctx, INKC, 1.2);
    };
    hLeg(-R * 0.5, R * 0.1, Math.sin(ph + 2.3), true, false, 'hlb');
    hLeg(R * 0.36, R * 0.14, Math.sin(ph + 1.1), true, true, 'hfb');

    // 马身（披甲战马：棕黑毛皮 + 铁胸甲 + 红马衣）
    ctx.beginPath();
    ctx.moveTo(-R * 0.8, R * 0.02);
    ctx.quadraticCurveTo(-R * 0.72, -R * 0.36, -R * 0.2, -R * 0.34);
    ctx.quadraticCurveTo(R * 0.24, -R * 0.34, R * 0.5, -R * 0.2);
    ctx.quadraticCurveTo(R * 0.66, R * 0.02, R * 0.56, R * 0.24);
    ctx.quadraticCurveTo(R * 0.2, R * 0.42, -R * 0.24, R * 0.4);
    ctx.quadraticCurveTo(-R * 0.64, R * 0.36, -R * 0.8, R * 0.16);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'horse', -R * 0.8, -R * 0.36, R * 0.6, R * 0.42, [0, '#b08868', 0.24, '#7c5840', 0.56, '#503428', 0.82, '#2e1c18', 1, '#160c0a'], '#6a4632');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'leather', 0.65, -R * 0.84, -R * 0.4, R * 1.5, R * 0.86);
      // 马身肌肉弧光 / 腹底暗
      ctx.fillStyle = 'rgba(255,236,208,.26)'; ctx.beginPath(); ctx.ellipse(-R * 0.2, -R * 0.16, R * 0.36, R * 0.14, -0.1, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(14,10,8,.4)'; ctx.beginPath(); ctx.ellipse(0, R * 0.4, R * 0.8, R * 0.16, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 红马衣（垂于腹侧：布纹 + 金边 + 金纹章）
    ctx.beginPath();
    ctx.moveTo(-R * 0.56, R * 0.06);
    ctx.quadraticCurveTo(-R * 0.1, R * 0.2, R * 0.44, R * 0.1);
    ctx.lineTo(R * 0.38, R * 0.5);
    ctx.quadraticCurveTo(R * 0.2, R * 0.42, R * 0.06, R * 0.54);
    ctx.quadraticCurveTo(-R * 0.12, R * 0.44, -R * 0.3, R * 0.55);
    ctx.quadraticCurveTo(-R * 0.44, R * 0.46, -R * 0.56, R * 0.52);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'capar', -R * 0.56, R * 0.04, R * 0.44, R * 0.56, [0, '#e66a52', 0.3, '#b03a2e', 0.7, '#7a221a', 1, '#3e0e0c'], '#a83a2e');
    ctx.fill();
    ink(ctx, '#2e0a08', 1.8 * (1.9));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.85, -R * 0.6, R * 0.02, R * 1.06, R * 0.56);
      ctx.strokeStyle = 'rgba(50,12,10,.6)'; ctx.lineWidth = Math.max(1, R * 0.04); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.2, R * 0.1); ctx.quadraticCurveTo(-R * 0.26, R * 0.3, -R * 0.3, R * 0.5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(R * 0.16, R * 0.12); ctx.quadraticCurveTo(R * 0.12, R * 0.32, R * 0.06, R * 0.5); ctx.stroke();
      ctx.restore();
    }
    // 马衣金边 + 金纹章（菱形）
    ctx.beginPath(); ctx.moveTo(-R * 0.54, R * 0.48); ctx.quadraticCurveTo(-R * 0.3, R * 0.42, -R * 0.12, R * 0.5); ctx.quadraticCurveTo(R * 0.06, R * 0.4, R * 0.2, R * 0.48); ctx.quadraticCurveTo(R * 0.32, R * 0.42, R * 0.4, R * 0.46);
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.2, R * 0.055); ctx.lineCap = 'round'; ctx.stroke();
    if (!low) { pPoly(ctx, [-R * 0.06, R * 0.2, R * 0.12, R * 0.34, -R * 0.06, R * 0.48, -R * 0.24, R * 0.34]); ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#4a2c0a', 1.1); }

    // 铁胸甲（马胸前的披甲片：弧面钢 + 金边 + 铆钉）
    ctx.beginPath();
    ctx.moveTo(R * 0.28, -R * 0.22);
    ctx.quadraticCurveTo(R * 0.62, -R * 0.16, R * 0.64, R * 0.14);
    ctx.quadraticCurveTo(R * 0.56, R * 0.34, R * 0.26, R * 0.34);
    ctx.quadraticCurveTo(R * 0.16, R * 0.1, R * 0.28, -R * 0.22);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'peyt', R * 0.16, -R * 0.22, R * 0.64, R * 0.34, [0, '#f4f8ff', 0.28, '#b6c4d4', 0.58, '#7888a0', 0.84, '#3e4c66', 1, '#1c2636'], '#8896aa');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2));
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.8, R * 0.14, -R * 0.24, R * 0.54, R * 0.6);
      ctx.fillStyle = 'rgba(12,18,30,.32)'; ctx.beginPath(); ctx.moveTo(R * 0.46, -R * 0.3); ctx.lineTo(R * 0.7, -R * 0.3); ctx.lineTo(R * 0.7, R * 0.4); ctx.lineTo(R * 0.5, R * 0.4); ctx.closePath(); ctx.fill();
      ctx.restore(); }
    ctx.beginPath(); ctx.moveTo(R * 0.3, -R * 0.18); ctx.quadraticCurveTo(R * 0.58, -R * 0.1, R * 0.6, R * 0.12);
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.1, R * 0.05); ctx.lineCap = 'round'; ctx.stroke();
    if (!low) for (const p of [[R * 0.4, -R * 0.06], [R * 0.48, R * 0.12], [R * 0.4, R * 0.26]]) { pCirc(ctx, p[0], p[1], R * 0.035); ctx.fillStyle = '#eef4fc'; ctx.fill(); ink(ctx, INKC, 0.7); }

    // 近侧双腿
    hLeg(-R * 0.4, R * 0.14, Math.sin(ph), false, false, 'hlf');
    hLeg(R * 0.42, R * 0.18, Math.sin(ph - 1.0), false, true, 'hff');

    // 鞍具（皮革鞍 + 金边 + 马镫带）
    pRr(ctx, -R * 0.2, -R * 0.44, R * 0.5, R * 0.16, R * 0.06);
    ctx.fillStyle = F(ctx, low, K + 'saddle', -R * 0.2, -R * 0.44, R * 0.3, -R * 0.28, [0, '#b07a48', 0.5, '#76481f', 1, '#331a0a'], '#76481f');
    ctx.fill(); ink(ctx, '#1a0e06', 1.6);
    ctx.beginPath(); ctx.moveTo(R * 0.16, -R * 0.3); ctx.lineTo(R * 0.2, R * 0.3); ctx.strokeStyle = '#2e1c0a'; ctx.lineWidth = R * 0.07; ctx.stroke();
    orb(ctx, low, K + 'stirrup', R * 0.2, R * 0.34, R * 0.1, '#fff6c0', '#d9a850', '#7a5018', '#2e1c06', 1.3, 1.1);

    // 马颈 + 头（披铁面甲 + 红缨 + 缰绳）
    ctx.beginPath();
    ctx.moveTo(R * 0.3, -R * 0.26);
    ctx.quadraticCurveTo(R * 0.54, -R * 0.5, R * 0.74, -R * 0.6);
    ctx.lineTo(R * 0.92, -R * 0.4);
    ctx.quadraticCurveTo(R * 0.7, -R * 0.26, R * 0.56, -R * 0.08);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'neck', R * 0.3, -R * 0.6, R * 0.86, -R * 0.06, [0, '#c49a78', 0.34, '#7c5840', 0.7, '#4a3024', 1, '#241410'], '#7c5840');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'leather', 0.6, R * 0.28, -R * 0.64, R * 0.66, R * 0.6); ctx.restore(); }
    ink(ctx, INKC, 2.1);
    // 颈甲（3 道叠片钢：crinet）
    for (let k = 0; k < 3; k++) {
      ctx.save(); ctx.translate(R * (0.36 + k * 0.14), -R * (0.3 + k * 0.09)); ctx.rotate(-0.62);
      pRr(ctx, -R * 0.12, -R * 0.1, R * 0.26, R * 0.18, R * 0.05);
      ctx.fillStyle = F(ctx, low, K + 'cri' + k, -R * 0.12, -R * 0.1, R * 0.14, R * 0.08, [0, '#f4f8ff', 0.35, '#a4b4c8', 0.72, '#586a84', 1, '#243248'], '#8fa0b8');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.7, -R * 0.14, -R * 0.12, R * 0.3, R * 0.22); ctx.restore(); }
      ink(ctx, INKC, 1.6); ctx.restore();
    }
    // 马头（侧面楔形 + 铁面甲 chamfron）
    ctx.save();
    ctx.translate(R * 0.86, -R * 0.56);
    ctx.rotate(0.44);
    // 头颅
    ctx.beginPath();
    ctx.moveTo(-R * 0.16, -R * 0.16); ctx.quadraticCurveTo(R * 0.14, -R * 0.2, R * 0.24, -R * 0.04);
    ctx.lineTo(R * 0.5, R * 0.1); ctx.quadraticCurveTo(R * 0.56, R * 0.2, R * 0.44, R * 0.24);
    ctx.quadraticCurveTo(R * 0.14, R * 0.28, -R * 0.14, R * 0.2); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'hhead', -R * 0.16, -R * 0.2, R * 0.5, R * 0.26, [0, '#b08868', 0.4, '#6c4a36', 1, '#2c1a14'], '#6c4a36');
    ctx.fill(); ink(ctx, INKC, 2);
    // 面甲钢片（覆盖额鼻）
    ctx.beginPath();
    ctx.moveTo(-R * 0.12, -R * 0.14); ctx.quadraticCurveTo(R * 0.16, -R * 0.22, R * 0.34, -R * 0.02);
    ctx.lineTo(R * 0.26, R * 0.1); ctx.quadraticCurveTo(R * 0.1, R * 0.02, -R * 0.1, R * 0.04); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'cham', -R * 0.12, -R * 0.18, R * 0.34, R * 0.1, [0, '#ffffff', 0.35, '#b4c4d8', 0.75, '#5a6c88', 1, '#26344c'], '#93a4bc');
    ctx.fill(); ink(ctx, INKC, 1.7);
    if (!low) { ctx.fillStyle = 'rgba(255,255,255,.65)'; ctx.beginPath(); ctx.ellipse(R * 0.06, -R * 0.08, R * 0.14, R * 0.035, -0.2, 0, TAU); ctx.fill(); spec(ctx, -R * 0.02, -R * 0.1, R * 0.06, R * 0.03, -0.4, 0.8); }
    orb(ctx, low, K + 'chboss', R * 0.1, R * 0.0, R * 0.055, '#fff8d0', '#ffd54f', '#8a5a14', '#3a2608', 0.9, 0.9);
    // 眼 + 鼻息
    pCirc(ctx, R * 0.04, R * 0.14, R * 0.045); ctx.fillStyle = '#140c08'; ctx.fill();
    if (!low) { pCirc(ctx, R * 0.02, R * 0.12, R * 0.018); ctx.fillStyle = '#fff'; ctx.fill(); }
    pCirc(ctx, R * 0.46, R * 0.16, R * 0.035); ctx.fillStyle = '#1a0e0a'; ctx.fill();
    // 耳
    ctx.beginPath(); ctx.moveTo(-R * 0.08, -R * 0.16); ctx.lineTo(-R * 0.06, -R * 0.36); ctx.lineTo(R * 0.06, -R * 0.18); ctx.closePath();
    ctx.fillStyle = '#6c4a36'; ctx.fill(); ink(ctx, INKC, 1.6);
    // 马红缨（头盔式羽饰，随速度后飘）
    const plw = Math.sin(t * 8 + S.id) * R * 0.05 * mo;
    ctx.beginPath(); ctx.moveTo(-R * 0.06, -R * 0.14);
    ctx.quadraticCurveTo(-R * 0.2, -R * 0.52, -R * 0.52 + plw, -R * 0.44);
    ctx.quadraticCurveTo(-R * 0.3, -R * 0.3, -R * 0.16, -R * 0.1); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'plume', -R * 0.52, -R * 0.5, -R * 0.06, -R * 0.1, [0, '#ff8a6a', 0.4, '#d9432f', 0.8, '#8a201a', 1, '#3e0c0a'], '#d9432f');
    ctx.fill(); ink(ctx, '#3a0c0a', 1.7);
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'fur', 0.8, -R * 0.56, -R * 0.54, R * 0.54, R * 0.5); ctx.restore(); }
    ctx.restore();

    // 骑手（铁面骑士：暗钢胸甲 + 红饰带 + 肩甲 + 头盔 + 长枪 + 小圆盾）
    // 腿部甲片（骑跨，贴马侧）
    ctx.beginPath(); ctx.moveTo(-R * 0.06, -R * 0.16); ctx.quadraticCurveTo(R * 0.14, -R * 0.02, R * 0.12, R * 0.3);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.26; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#4a5a78' : LG(ctx, K + 'rleg', 0, -R * 0.16, R * 0.2, R * 0.3, [0, '#9fb2d0', 0.5, '#5c6f90', 1, '#2c3a52']);
    ctx.lineWidth = R * 0.19; ctx.stroke();
    orb(ctx, low, K + 'rknee', R * 0.12, R * 0.16, R * 0.11, '#fff6c0', '#d9a850', '#7a5018', '#2e1c06', 1.4, 0.9);
    orb(ctx, low, K + 'rboot', R * 0.16, R * 0.34, R * 0.12, '#9aa8bc', '#4a586e', '#1c2636', INKC, 1.5, 0.9);
    // 骑手躯干（暗钢胸甲：弧面渐变 + 金边 + 红带）
    ctx.save();
    ctx.translate(-R * 0.02, -R * 0.34);
    ctx.rotate(-0.08 - S.wind * 0.14 + thr * 0.2);
    ctx.beginPath();
    ctx.moveTo(-R * 0.24, -R * 0.34);
    ctx.quadraticCurveTo(-R * 0.34, -R * 0.04, -R * 0.2, R * 0.18);
    ctx.lineTo(R * 0.2, R * 0.18);
    ctx.quadraticCurveTo(R * 0.36, -R * 0.06, R * 0.28, -R * 0.34);
    ctx.quadraticCurveTo(R * 0.06, -R * 0.48, -R * 0.06, -R * 0.46);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'cuir', -R * 0.3, -R * 0.46, R * 0.3, R * 0.2, [0, '#f2f7ff', 0.24, '#b4c4dc', 0.5, '#7288aa', 0.78, '#3c4e6e', 1, '#1a2438'], '#7f93b4');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.7, -R * 0.36, -R * 0.5, R * 0.7, R * 0.72);
      ctx.fillStyle = 'rgba(14,22,38,.34)'; ctx.beginPath(); ctx.moveTo(R * 0.04, -R * 0.5); ctx.lineTo(R * 0.4, -R * 0.5); ctx.lineTo(R * 0.4, R * 0.24); ctx.lineTo(R * 0.08, R * 0.24); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(14,22,38,.62)'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(-R * 0.24, R * 0.02); ctx.quadraticCurveTo(0, R * 0.1, R * 0.26, R * 0.0); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-R * 0.22, R * 0.08); ctx.quadraticCurveTo(0, R * 0.16, R * 0.24, R * 0.06); ctx.stroke();
      ctx.restore();
    }
    // 红饰带（自左肩斜跨）
    ctx.beginPath(); ctx.moveTo(-R * 0.2, -R * 0.36); ctx.quadraticCurveTo(R * 0.04, -R * 0.14, R * 0.16, R * 0.14);
    ctx.strokeStyle = '#3e0c0a'; ctx.lineWidth = R * 0.15; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#c0392b'; ctx.lineWidth = R * 0.09; ctx.stroke();
    if (!low) { ctx.strokeStyle = 'rgba(255,150,120,.6)'; ctx.lineWidth = 1; ctx.stroke(); }
    // 金扣 + 纹章
    pCirc(ctx, R * 0.06, -R * 0.1, R * 0.08); ctx.fillStyle = '#3a2408'; ctx.fill(); ctx.fillStyle = '#ffd54f'; pCirc(ctx, R * 0.06, -R * 0.1, R * 0.055); ctx.fill();
    // 肩甲（叠片 + 金边 + 尖刺）
    for (const sgn of [-1, 0]) {
      const px = sgn < 0 ? -R * 0.26 : R * 0.26;
      pEll(ctx, px, -R * 0.34 + (sgn < 0 ? R * 0.02 : 0), R * 0.2, R * 0.16, sgn * -0.2, 0, 0);
      ctx.fillStyle = F(ctx, low, K + 'rpa' + sgn, px - R * 0.2, -R * 0.5, px + R * 0.2, -R * 0.18, [0, '#f6faff', 0.3, '#aebfda', 0.66, '#687e9f', 1, '#2a3a54'], '#8298b8');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.65, px - R * 0.22, -R * 0.52, R * 0.44, R * 0.36); ctx.restore(); }
      ink(ctx, INKC, 1.9);
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(px, -R * 0.32, R * 0.15, 0.4, 2.4); ctx.stroke();
      if (sgn < 0) { // 左肩尖刺
        ctx.beginPath(); ctx.moveTo(px - R * 0.08, -R * 0.44); ctx.lineTo(px - R * 0.2, -R * 0.68); ctx.lineTo(px + R * 0.06, -R * 0.48); ctx.closePath();
        ctx.fillStyle = '#e6eef8'; ctx.fill(); ink(ctx, INKC, 1.4);
      }
    }
    // 头盔（面甲 + 红十字缝 + 红缨 + 呼吸孔）
    const rhx = R * 0.04, rhy = -R * 0.68;
    orb(ctx, low, K + 'rhelm', rhx, rhy, R * 0.26, '#ffffff', '#c6d4e8', '#5e7494', '#1c2a40', 2, 1.04);
    if (!low) {
      // 面甲缝（T 形十字暗缝 + 眼隙红光？不发光，保持铁骑冷峻）
      ctx.fillStyle = '#10161f';
      ctx.fillRect(rhx - R * 0.02, rhy - R * 0.1, R * 0.05, R * 0.3);
      ctx.fillRect(rhx - R * 0.16, rhy - R * 0.04, R * 0.34, R * 0.045);
      ctx.fillStyle = 'rgba(255,250,240,.7)';
      ctx.beginPath(); ctx.ellipse(rhx - R * 0.1, rhy - R * 0.14, R * 0.08, R * 0.04, -0.4, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(40,56,80,.8)';
      for (const dx of [-0.08, 0, 0.08]) { pCirc(ctx, rhx + dx * R, rhy + R * 0.14, R * 0.03); ctx.fill(); }
    }
    // 头盔红缨（后扬）
    const rpl = Math.sin(t * 6 - 0.6) * R * 0.07 * mo + 0.1;
    ctx.beginPath(); ctx.moveTo(rhx - R * 0.04, rhy - R * 0.2);
    ctx.quadraticCurveTo(rhx - R * 0.26, rhy - R * 0.54 + rpl, rhx - R * 0.62 + rpl, rhy - R * 0.34);
    ctx.quadraticCurveTo(rhx - R * 0.32, rhy - R * 0.3, rhx - R * 0.14, rhy - R * 0.1); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'rplume', rhx - R * 0.64, rhy - R * 0.54, rhx, rhy - R * 0.1, [0, '#ff8a6a', 0.4, '#d9432f', 0.8, '#8a201a', 1, '#3e0c0a'], '#d9432f');
    ctx.fill(); ink(ctx, '#3a0c0a', 1.7);
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'fur', 0.8, rhx - R * 0.66, rhy - R * 0.58, R * 0.6, R * 0.48); ctx.restore(); }
    // 持枪臂 + 长枪（随 wind 后收 / sinceHit 前刺）
    ctx.save();
    ctx.translate(R * 0.2, -R * 0.16);
    ctx.rotate(-0.52 - S.wind * 0.34 + thr * 0.62);
    // 臂
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(R * 0.26, R * 0.02);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.2; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#7f93b4' : LG(ctx, K + 'rarm', 0, -R * 0.1, R * 0.28, R * 0.1, [0, '#c6d4e8', 0.5, '#7f93b4', 1, '#33435e']);
    ctx.lineWidth = R * 0.14; ctx.stroke();
    orb(ctx, low, K + 'rgaunt', R * 0.3, R * 0.02, R * 0.1, '#f6faff', '#9db0cc', '#33435e', INKC, 1.3);
    // 长枪（木杆 + 钢叶镞 + 三角小旗 + 红缨）
    ctx.save();
    ctx.translate(R * 0.3, 0);
    ctx.rotate(0.62);
    ctx.beginPath(); ctx.moveTo(-R * 0.36, 0); ctx.lineTo(R * 1.04, 0);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.1; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#8a5c30' : LG(ctx, K + 'lance', -R * 0.36, -R * 0.05, R * 1.04, R * 0.05, [0, '#d9a468', 0.5, '#96663a', 1, '#3e2410']);
    ctx.lineWidth = R * 0.06; ctx.stroke();
    // 枪镞
    ctx.beginPath(); ctx.moveTo(R * 1.0, -R * 0.085); ctx.lineTo(R * 1.34, 0); ctx.lineTo(R * 1.0, R * 0.085); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'tip', R * 1.0, -R * 0.08, R * 1.34, R * 0.08, [0, '#ffffff', 0.45, '#cfdcec', 1, '#6a80a0'], '#cfdcec');
    ctx.fill(); ink(ctx, '#1a2740', 1.5);
    if (!low) { ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(R * 1.04, -R * 0.03); ctx.lineTo(R * 1.28, -R * 0.01); ctx.stroke(); }
    // 小旗（红三角 + 金边）
    this._pennant(ctx, R * 0.82, -R * 0.02, R * 0.34, R * 0.18, '#b03a2e', t, S.id + 0.4, true, 1.4);
    // 红缨枪饰
    ctx.beginPath(); ctx.moveTo(R * 0.94, 0); ctx.quadraticCurveTo(R * 0.8, R * 0.16, R * 0.66, R * 0.1); ctx.quadraticCurveTo(R * 0.8, R * 0.06, R * 0.94, -R * 0.04); ctx.closePath();
    ctx.fillStyle = '#c0392b'; ctx.fill(); ink(ctx, '#3a0c0a', 1.2);
    ctx.restore();
    // 小圆盾（挂在左臂侧，面侧向）
    orb(ctx, low, K + 'rsh', -R * 0.34, -R * 0.1, R * 0.2, '#f0d59a', '#b98848', '#5a3a18', '#2a1808', 1.8, 1.0);
    pCirc(ctx, -R * 0.34, -R * 0.1, R * 0.13); ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.4; ctx.stroke();
    orb(ctx, low, K + 'rshb', -R * 0.34, -R * 0.1, R * 0.055, '#fff8d0', '#e2b552', '#7a4e12', '#331f06', 1.0);
    ctx.restore();
    // 缰绳（手到马嘴）
    ctx.beginPath(); ctx.moveTo(R * 0.34, -R * 0.5); ctx.quadraticCurveTo(R * 0.66, -R * 0.36, R * 0.98, -R * 0.3);
    ctx.strokeStyle = '#2e1c0a'; ctx.lineWidth = Math.max(1.1, R * 0.035); ctx.lineWidth = 1.4; ctx.strokeStyle = '#3e2812'; ctx.stroke();
    ctx.restore(); // 闭合骑手躯干 save（translate/rotate）
    ctx.restore(); // P0 修复：闭合 _eCavalry 入口 ctx.save()（bob 平移）——此前缺失导致每帧每名重骑泄漏一层画布状态栈
  }

  // ---- 战鼓萨满（驼背羽冠 + 彩绘战鼓 + 骨饰；鼓点驱动鼓槌与鼓面脉冲）----
  _eShaman(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'shm:';
    const INKC = '#1c1208';
    const drumK = S.drumK || 0;
    ctx.save();
    ctx.translate(0, Math.sin(2 * ph) * 0.04 * R * mo);

    // 双腿（绑腿 + 草鞋）
    eLegs(ctx, low, R, K, ph, ['#c08a52', '#8a5a30', '#4a2c14', INKC], { hipX: 0.28, hipY: 0.06, footY: 0.9, w: 0.15, stride: 0.13, boot: '#5a3a1c' });
    // 后披风/羽披（肩后垂的皮毛披肩，暗色）
    ctx.beginPath();
    ctx.moveTo(-R * 0.3, -R * 0.5);
    ctx.quadraticCurveTo(-R * 0.82, -R * 0.3, -R * 0.72, R * 0.18);
    ctx.quadraticCurveTo(-R * 0.56, R * 0.1, -R * 0.5, R * 0.26);
    ctx.quadraticCurveTo(-R * 0.36, R * 0.12, -R * 0.26, R * 0.24);
    ctx.quadraticCurveTo(-R * 0.14, -R * 0.1, -R * 0.06, -R * 0.44); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'mantle', -R * 0.82, -R * 0.4, -R * 0.1, R * 0.26, [0, '#c99a64', 0.35, '#8a5c34', 0.72, '#56341a', 1, '#2a1608'], '#8a5c34');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'fur', 1, -R * 0.86, -R * 0.44, R * 0.8, R * 0.74); ctx.restore(); }
    ink(ctx, INKC, 2);

    // 躯干（前倾驼背：彩绘短衣 + 三角几何纹 + 皮毛披肩）
    ctx.save();
    ctx.rotate(0.1);
    ctx.beginPath();
    ctx.moveTo(-R * 0.26, -R * 0.46);
    ctx.quadraticCurveTo(-R * 0.58, -R * 0.18, -R * 0.44, R * 0.16);
    ctx.lineTo(R * 0.3, R * 0.18);
    ctx.quadraticCurveTo(R * 0.48, -R * 0.12, R * 0.34, -R * 0.42);
    ctx.quadraticCurveTo(R * 0.04, -R * 0.56, -R * 0.1, -R * 0.52); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'tunic', -R * 0.56, -R * 0.5, R * 0.42, R * 0.18, [0, '#f0c88c', 0.32, '#c08a50', 0.66, '#8a5a2c', 0.88, '#4e2e14', 1, '#2a160a'], '#a06a3a');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.1));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.85, -R * 0.6, -R * 0.54, R * 1.04, R * 0.76);
      // 几何彩纹（红/青三角排 + 金线）
      const patCols = ['#b03a2a', '#3f8f6e', '#e2b552', '#b03a2a'];
      for (let k = 0; k < 4; k++) {
        const bx = -R * 0.4 + k * R * 0.18;
        pPoly(ctx, [bx, R * 0.0, bx + R * 0.09, -R * 0.14, bx + R * 0.18, R * 0.0]); ctx.fillStyle = patCols[k]; ctx.fill();
      }
      ctx.strokeStyle = 'rgba(60,32,10,.7)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(-R * 0.46, R * 0.04); ctx.lineTo(R * 0.34, R * 0.06); ctx.stroke();
      // 右半暗部
      ctx.fillStyle = 'rgba(40,20,6,.3)'; ctx.beginPath(); ctx.moveTo(R * 0.06, -R); ctx.lineTo(R, -R); ctx.lineTo(R, R); ctx.lineTo(R * 0.1, R); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 皮毛披肩（肩部锯齿皮毛领：厚实毛簇）
    ctx.beginPath();
    ctx.moveTo(-R * 0.5, -R * 0.36);
    ctx.quadraticCurveTo(-R * 0.3, -R * 0.66, R * 0.06, -R * 0.6);
    ctx.quadraticCurveTo(R * 0.42, -R * 0.56, R * 0.5, -R * 0.3);
    ctx.lineTo(R * 0.36, -R * 0.26); ctx.lineTo(R * 0.42, -R * 0.08); ctx.lineTo(R * 0.24, -R * 0.2);
    ctx.lineTo(R * 0.2, -R * 0.04); ctx.lineTo(R * 0.02, -R * 0.2); ctx.lineTo(-R * 0.06, -R * 0.06); ctx.lineTo(-R * 0.2, -R * 0.2);
    ctx.lineTo(-R * 0.32, -R * 0.1); ctx.lineTo(-R * 0.4, -R * 0.24); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'fur', -R * 0.5, -R * 0.64, R * 0.5, -R * 0.04, [0, '#f0d0a0', 0.3, '#c99a64', 0.65, '#8a5c34', 0.9, '#56341a', 1, '#2e1a0c'], '#a67a4c');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'fur', 1, -R * 0.54, -R * 0.68, R * 1.06, R * 0.68); ctx.restore(); }
    ink(ctx, INKC, 2.1);
    // 腰带 + 骨饰挂坠 + 小皮袋
    pRr(ctx, -R * 0.46, R * 0.06, R * 0.9, R * 0.13, R * 0.05);
    ctx.fillStyle = '#5a3a1c'; ctx.fill(); ink(ctx, INKC, 1.4);
    pCirc(ctx, R * 0.14, R * 0.12, R * 0.07); ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#3a2408', 0.9);
    // 骨牙项链（3 根骨牙）
    for (const [dx, dy, rot] of [[-0.2, -0.34, 0.2], [-0.06, -0.3, 0.05], [0.08, -0.32, -0.1]]) {
      ctx.save(); ctx.translate(R * dx, R * dy); ctx.rotate(rot);
      ctx.beginPath(); ctx.moveTo(-R * 0.04, 0); ctx.lineTo(R * 0.04, 0); ctx.lineTo(0, R * 0.16); ctx.closePath();
      ctx.fillStyle = '#fff6dc'; ctx.fill(); ink(ctx, '#3a2a14', 1); ctx.restore();
    }
    ctx.restore(); // 躯干旋转结束

    // 战鼓（前挂大鼓：鼓身红木 + 鼓皮奶白 + 金环 + 绳网 + 红旋纹；鼓点脉冲）
    const dX = R * 0.5, dY = R * 0.34, dR = R * 0.44 * (1 + drumK * 0.05);
    ctx.save();
    ctx.translate(dX, dY);
    ctx.rotate(-0.14);
    // 鼓身（侧壁：深木红，弧面渐变）
    orb(ctx, low, K + 'drum', 0, 0, dR, '#e68458', '#a4462c', '#5a2214', '#2a0e08', 2.1, 1.04);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(0, 0, dR, dR * 1.04, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'wood', 0.9, -dR, -dR, dR * 2, dR * 2);
      ctx.fillStyle = 'rgba(24,8,4,.34)'; ctx.beginPath(); ctx.ellipse(dR * 0.5, dR * 0.16, dR * 0.8, dR * 1.05, 0.2, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,214,168,.28)'; ctx.beginPath(); ctx.ellipse(-dR * 0.5, -dR * 0.3, dR * 0.3, dR * 0.7, 0.1, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 鼓皮（正对 +x 微侧：奶白皮 + 中心磨环 + 红旋纹 + 金钉圈）
    ctx.save();
    ctx.translate(dR * 0.24, -dR * 0.02);
    ctx.rotate(0.08);
    pEll(ctx, 0, 0, dR * 0.7, dR * 0.94, 0, 0, 0);
    ctx.fillStyle = low ? '#f0e2c2' : RG(ctx, K + 'skin', -dR * 0.2, -dR * 0.3, dR * 0.1, dR * 1.3, [0, '#fffaf0', 0.4, '#f4e4c0', 0.8, '#d0b486', 1, '#8f744e']);
    ctx.fill(); ink(ctx, '#3a1c0c', 1.9);
    if (!low) {
      ctx.strokeStyle = 'rgba(140,104,52,.6)'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.ellipse(0, 0, dR * 0.44, dR * 0.6, 0, 0, TAU); ctx.stroke();
      // 红旋纹（萨满图腾）
      ctx.strokeStyle = '#b03a2a'; ctx.lineWidth = Math.max(1.4, R * 0.055); ctx.lineCap = 'round';
      ctx.beginPath();
      for (let a = 0; a < 3.6; a += 0.3) { const rr2 = dR * 0.06 * a; const px = Math.cos(a + 0.4) * rr2 * 0.62, py = Math.sin(a + 0.4) * rr2 * 0.85; if (a < 0.01) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
      ctx.stroke();
      // 鼓面高光
      ctx.fillStyle = 'rgba(255,255,255,.4)'; ctx.beginPath(); ctx.ellipse(-dR * 0.2, -dR * 0.36, dR * 0.2, dR * 0.3, 0.4, 0, TAU); ctx.fill();
    }
    // 金钉圈（鼓皮边缘 8 颗）
    for (let k = 0; k < 8; k++) { const a = k * TAU / 8 + 0.3; pCirc(ctx, Math.cos(a) * dR * 0.66, Math.sin(a) * dR * 0.9, R * 0.038); ctx.fillStyle = low ? '#ffd54f' : '#ffe08a'; ctx.fill(); ink(ctx, '#3a2408', 0.8); }
    ctx.restore();
    // 鼓身绳网（侧壁锯齿绳：金/红交替）
    if (!low) {
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
      ctx.beginPath();
      for (let k = 0; k < 5; k++) { const yy = -dR * 0.66 + k * dR * 0.34; ctx.moveTo(-dR * 0.44, yy); ctx.lineTo(-dR * 0.2, yy + dR * 0.16); ctx.lineTo(-dR * 0.44, yy + dR * 0.32); }
      ctx.stroke();
    }
    // 鼓面脉冲光（drumK）
    if (drumK > 0.02 && !low) {
      this._glowAt(ctx, '#ffcf6b', dR * 0.3, 0, dR * (1.5 + 0.8 * drumK), 0.5 * drumK);
      const pa = ctx.globalAlpha;
      ctx.globalAlpha = pa * drumK * 0.75;
      ctx.strokeStyle = '#ffe08a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(dR * 0.3, 0, dR * (0.9 + (1 - drumK) * 0.9), -1.1, 1.1); ctx.stroke();
      ctx.globalAlpha = pa * drumK * 0.4;
      ctx.beginPath(); ctx.arc(dR * 0.3, 0, dR * (0.6 + (1 - drumK) * 0.5), -1.2, 1.2); ctx.stroke();
      ctx.globalAlpha = pa;
    }
    ctx.restore();

    // 左臂（扶鼓沿：短臂 + 护腕 + 手）
    ctx.beginPath(); ctx.moveTo(R * 0.06, -R * 0.16); ctx.quadraticCurveTo(R * 0.28, -R * 0.04, R * 0.34, R * 0.14);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.22; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#c08a52' : LG(ctx, K + 'armL', 0, -R * 0.16, R * 0.36, R * 0.16, [0, '#e6b478', 0.5, '#c08a52', 1, '#6e461e']);
    ctx.lineWidth = R * 0.15; ctx.stroke();
    pRr(ctx, R * 0.2, R * 0.02, R * 0.16, R * 0.16, R * 0.05); ctx.fillStyle = '#e2b552'; ctx.fill(); ink(ctx, INKC, 1.2);
    orb(ctx, low, K + 'handL', R * 0.38, R * 0.16, R * 0.11, '#ffe6ba', '#e0b484', '#8a5a34', INKC, 1.3);

    // 右臂 + 鼓槌（drumK 击下，待机微晃）
    const hit = drumK > 0 ? Math.sin(Math.min(1, drumK * 1.6) * Math.PI) : 0;
    const sway = Math.sin(t * 2.6 + S.id) * 0.06 * mo;
    ctx.save();
    ctx.translate(R * 0.02, -R * 0.44);
    ctx.rotate(0.2 - hit * 0.9 + sway);
    // 上臂（毛皮护肩内）
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(R * 0.42, -R * 0.3);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.22; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#c08a52' : LG(ctx, K + 'armR', 0, -R * 0.34, R * 0.44, 0, [0, '#f0c488', 0.5, '#c08a52', 1, '#6e461e']);
    ctx.lineWidth = R * 0.15; ctx.stroke();
    // 手
    orb(ctx, low, K + 'handR', R * 0.44, -R * 0.32, R * 0.11, '#ffe6ba', '#e0b484', '#8a5a34', INKC, 1.3);
    // 鼓槌（木杆 + 红缠头 + 金环）
    ctx.save();
    ctx.translate(R * 0.44, -R * 0.32);
    ctx.rotate(0.9 + hit * 0.5);
    ctx.beginPath(); ctx.moveTo(-R * 0.1, 0); ctx.lineTo(R * 0.52, R * 0.1);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.1; ctx.stroke();
    ctx.strokeStyle = '#c08a52'; ctx.lineWidth = R * 0.06; ctx.stroke();
    orb(ctx, low, K + 'mallet', R * 0.56, R * 0.1, R * 0.11, '#ffd0a8', '#d95a3a', '#7a2014', '#2e0c06', 1.4, 0.92);
    if (!low) { ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(R * 0.56, R * 0.1, R * 0.07, 0.4, 2.2); ctx.stroke(); }
    ctx.restore();
    ctx.restore();

    // 头部（彩绘脸 + 骨鼻饰 + 羽冠：5 根扇形大羽）
    const hx = R * 0.16, hy = -R * 0.72;
    // 羽冠（后层：5 根羽毛自额顶扇形展开，随呼吸轻摆）
    const crown = [[-0.9, -1.05, '#b03a2a'], [-0.56, -1.24, '#e2b552'], [-0.16, -1.34, '#3f8f6e'], [0.24, -1.26, '#b03a2a'], [0.6, -1.06, '#e2b552']];
    for (let k = 0; k < crown.length; k++) {
      const cw = crown[k];
      const fl2 = Math.sin(t * 2.2 + k * 0.7 + S.id) * 0.05 * mo;
      ctx.save();
      ctx.translate(hx + R * 0.02, hy - R * 0.3);
      ctx.rotate(cw[0] + 0.42 + fl2);
      // 羽片（长叶形 + 羽轴 + 横斑）
      ctx.beginPath();
      ctx.moveTo(0, -R * 0.07);
      ctx.quadraticCurveTo(R * 0.5, -R * 0.2, R * 1.0, 0);
      ctx.quadraticCurveTo(R * 0.5, R * 0.16, 0, R * 0.07); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'fea' + k, 0, -R * 0.14, R * 1.0, R * 0.12, [0, lit(cw[2], 0.55), 0.42, cw[2], 0.86, lit(cw[2], -0.32), 1, lit(cw[2], -0.58)], cw[2]);
      ctx.fill();
      ink(ctx, '#2e1c0e', 1.8 * (1.6));
      if (!low) {
        ctx.save(); ctx.clip();
        ctx.strokeStyle = 'rgba(40,24,8,.55)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(R * 0.04, 0); ctx.lineTo(R * 0.94, 0); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,248,230,.45)'; ctx.lineWidth = 2; for (let d = 0.24; d < 0.9; d += 0.24) { ctx.beginPath(); ctx.moveTo(R * d, -R * 0.06); ctx.lineTo(R * d, R * 0.06); ctx.stroke(); }
        ctx.restore();
      }
      ctx.restore();
    }
    // 头（球面 + 战纹）
    orb(ctx, low, K + 'head', hx, hy, R * 0.34, '#fff0cc', '#d9a86a', '#8a5a30', INKC, 1.9, 1.02);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(hx, hy, R * 0.34, R * 0.35, 0, 0, TAU); ctx.clip();
      ctx.fillStyle = 'rgba(120,60,24,.34)'; ctx.beginPath(); ctx.ellipse(hx - R * 0.14, hy + R * 0.1, R * 0.26, R * 0.3, 0.2, 0, TAU); ctx.fill();
      // 战纹（两颊红条 + 额头白纹）
      ctx.fillStyle = 'rgba(176,58,42,.85)'; ctx.fillRect(hx + R * 0.04, hy - R * 0.06, R * 0.13, R * 0.05); ctx.fillRect(hx + R * 0.04, hy + R * 0.04, R * 0.11, R * 0.045);
      ctx.fillStyle = 'rgba(245,238,220,.8)'; ctx.fillRect(hx - R * 0.14, hy - R * 0.26, R * 0.045, R * 0.2);
      ctx.restore();
      spec(ctx, hx - R * 0.12, hy - R * 0.18, R * 0.1, R * 0.06, -0.4, 0.6);
    }
    this._drawFace(ctx, hx + R * 0.05, hy + R * 0.02, R * 0.31, S, FACE_SPEC.shaman);
    // 羽冠箍带（额头，红底金钉 + 骨鼻饰）
    ctx.beginPath(); ctx.moveTo(hx - R * 0.3, hy - R * 0.2); ctx.quadraticCurveTo(hx + R * 0.02, hy - R * 0.4, hx + R * 0.34, hy - R * 0.2);
    ctx.strokeStyle = '#3e0c0a'; ctx.lineWidth = R * 0.15; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#b03a2a'; ctx.lineWidth = R * 0.09; ctx.stroke();
    for (const dx of [-0.16, 0, 0.16]) { pCirc(ctx, hx + R * dx, hy - R * (0.3 + (dx === 0 ? 0.04 : 0)), R * 0.035); ctx.fillStyle = '#ffd54f'; ctx.fill(); }
    // 骨鼻饰（横骨穿过鼻中）
    ctx.beginPath(); ctx.moveTo(hx + R * 0.14, hy + R * 0.02); ctx.lineTo(hx + R * 0.42, hy + R * 0.08);
    ctx.strokeStyle = '#2e1c0e'; ctx.lineWidth = R * 0.1; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#f4ead0'; ctx.lineWidth = R * 0.06; ctx.stroke();
    // 耳垂大耳环（金）
    orb(ctx, low, K + 'earring', hx - R * 0.18, hy + R * 0.22, R * 0.08, '#fff6c0', '#ffd54f', '#8a5a14', '#3a2608', 1.1);
    ctx.restore();
  }

  // ---- 石魔像（巨岩身躯：切面明暗 + 发光裂隙 + 苔斑；蓄势举拳砸击）----
  _eGolem(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'glm:';
    const INKC = '#161c1c';
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.4 + S.id);
    const heat = 0.45 + 0.3 * pulse + 0.5 * S.wind + (S.sinceHit < 0.22 ? 0.5 * (1 - S.sinceHit / 0.22) : 0);
    const bob = Math.abs(Math.sin(ph)) * R * 0.045 * mo;
    ctx.save();
    ctx.translate(0, -bob);

    // 双腿（粗石柱 + 石板脚 + 裂隙）
    for (const sgn of [-1, 1]) {
      const lx = sgn * R * 0.3;
      pRr(ctx, lx - R * 0.19, R * 0.14, R * 0.38, R * 0.62, R * 0.1);
      ctx.fillStyle = F(ctx, low, K + 'leg' + sgn, lx - R * 0.2, R * 0.14, lx + R * 0.2, R * 0.76, sgn < 0 ? [0, '#eef2f0', 0.26, '#b6c0be', 0.56, '#879290', 0.82, '#525c5a', 1, '#2c3434'] : [0, '#c2ccca', 0.3, '#8d9996', 0.62, '#5e6866', 0.86, '#3a4442', 1, '#202828'], sgn < 0 ? '#8f9a98' : '#5e6866');
      ctx.fill();
      ink(ctx, INKC, 1.8 * (2.1));
      if (!low) {
        ctx.save(); ctx.clip(); TEX(ctx, 'rock', 0.95, lx - R * 0.22, R * 0.12, R * 0.46, R * 0.68);
        // 脚面石板受光
        ctx.fillStyle = 'rgba(255,252,240,.3)'; ctx.fillRect(lx - R * 0.2, R * 0.14, R * 0.4, R * 0.08);
        ctx.fillStyle = 'rgba(16,20,18,.36)'; ctx.fillRect(lx - R * 0.22, R * 0.6, R * 0.46, R * 0.2);
        // 腿裂（发橙光）
        ctx.strokeStyle = 'rgba(255,150,60,' + (0.55 * heat).toFixed(2) + ')'; ctx.lineWidth = R * 0.045;
        ctx.beginPath(); ctx.moveTo(lx - R * 0.06, R * 0.26); ctx.lineTo(lx + R * 0.04, R * 0.4); ctx.lineTo(lx - R * 0.04, R * 0.52); ctx.stroke();
        ctx.restore();
      }
      // 石板脚掌
      pRr(ctx, lx - R * 0.24, R * 0.68, R * 0.5, R * 0.16, R * 0.07);
      ctx.fillStyle = F(ctx, low, K + 'foot' + sgn, lx - R * 0.24, R * 0.66, lx + R * 0.26, R * 0.86, [0, '#dde4e2', 0.4, '#97a4a0', 0.8, '#566260', 1, '#252e2c'], '#8a9692');
      ctx.fill(); ink(ctx, INKC, 1.8);
      if (!low) { ctx.fillStyle = 'rgba(255,250,236,.4)'; ctx.fillRect(lx - R * 0.2, R * 0.69, R * 0.32, R * 0.035); }
    }

    // 后臂（左臂垂落：肩石 + 臂柱 + 巨拳）
    ctx.save();
    ctx.translate(-R * 0.64, -R * 0.44);
    // 臂柱
    pRr(ctx, -R * 0.2, -R * 0.04, R * 0.34, R * 0.58, R * 0.12);
    ctx.fillStyle = F(ctx, low, K + 'armL', -R * 0.2, -R * 0.04, R * 0.16, R * 0.54, [0, '#d2dcda', 0.4, '#98a4a2', 0.8, '#586462', 1, '#283230'], '#98a4a2');
    ctx.fill(); ink(ctx, INKC, 2);
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'rock', 0.9, -R * 0.22, -R * 0.06, R * 0.4, R * 0.6); ctx.restore(); }
    // 巨拳（石块 + 指节 + 裂光）
    orb(ctx, low, K + 'fistL', -R * 0.04, R * 0.64, R * 0.3, '#e6eeec', '#9aa6a4', '#545e5c', '#1e2624', 2.1, 0.94);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(-R * 0.04, R * 0.64, R * 0.3, R * 0.28, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'rock', 0.95, -R * 0.34, R * 0.36, R * 0.6, R * 0.56);
      ctx.fillStyle = 'rgba(16,22,20,.34)'; ctx.beginPath(); ctx.ellipse(R * 0.1, R * 0.76, R * 0.26, R * 0.16, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(255,150,60,' + (0.6 * heat).toFixed(2) + ')'; ctx.lineWidth = R * 0.05; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.16, R * 0.54); ctx.lineTo(-R * 0.02, R * 0.62); ctx.lineTo(-R * 0.06, R * 0.74); ctx.stroke();
      ctx.restore();
      // 指节分缝
      ctx.strokeStyle = 'rgba(14,18,18,.75)'; ctx.lineWidth = 1.6;
      for (const dx of [-0.1, 0.02, 0.12]) { ctx.beginPath(); ctx.moveTo(R * (-0.04 + dx), R * 0.5); ctx.lineTo(R * (-0.04 + dx), R * 0.56); ctx.stroke(); }
    }
    ctx.restore();

    // 躯干（巨岩：多边形切面 + 岩纹 + 苔 + 发光裂隙 + 符文）
    ctx.beginPath();
    ctx.moveTo(-R * 0.56, -R * 0.7);
    ctx.quadraticCurveTo(-R * 0.76, -R * 0.56, -R * 0.72, -R * 0.3);
    ctx.quadraticCurveTo(-R * 0.66, -R * 0.06, -R * 0.52, R * 0.26);
    ctx.quadraticCurveTo(R * 0.0, R * 0.4, R * 0.5, R * 0.26);
    ctx.quadraticCurveTo(R * 0.66, -R * 0.06, R * 0.72, -R * 0.3);
    ctx.quadraticCurveTo(R * 0.78, -R * 0.56, R * 0.56, -R * 0.7);
    ctx.quadraticCurveTo(R * 0.26, -R * 0.86, 0, -R * 0.84);
    ctx.quadraticCurveTo(-R * 0.28, -R * 0.86, -R * 0.56, -R * 0.7);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'torso', -R * 0.72, -R * 0.86, R * 0.64, R * 0.34, [0, '#f4f8f6', 0.2, '#cfd8d6', 0.46, '#9aa6a4', 0.7, '#6a7674', 0.88, '#424e4c', 1, '#26302e'], '#98a4a2');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.5));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'rock', 1, -R * 0.76, -R * 0.88, R * 1.52, R * 1.26);
      // 切面明暗：左上受光面 / 右下背光面 / 腹部中面
      ctx.fillStyle = 'rgba(255,252,242,.32)';
      pPoly(ctx, [-R * 0.56, -R * 0.7, -R * 0.1, -R * 0.84, -R * 0.2, -R * 0.36, -R * 0.56, -R * 0.24, -R * 0.72, -R * 0.32]); ctx.fill();
      ctx.fillStyle = 'rgba(14,20,18,.36)';
      pPoly(ctx, [R * 0.14, -R * 0.84, R * 0.56, -R * 0.7, R * 0.72, -R * 0.3, R * 0.62, R * 0.1, R * 0.2, -R * 0.14]); ctx.fill();
      ctx.fillStyle = 'rgba(14,20,18,.4)';
      ctx.beginPath(); ctx.ellipse(0, R * 0.34, R * 0.62, R * 0.14, 0, 0, TAU); ctx.fill();
      // 切面棱线（墨）
      ctx.strokeStyle = 'rgba(18,24,22,.6)'; ctx.lineWidth = Math.max(1.2, R * 0.045); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.52, -R * 0.28); ctx.lineTo(-R * 0.16, -R * 0.36); ctx.lineTo(R * 0.02, -R * 0.1); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(R * 0.2, -R * 0.6); ctx.lineTo(R * 0.36, -R * 0.2); ctx.lineTo(R * 0.5, R * 0.02); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-R * 0.3, R * 0.08); ctx.lineTo(-R * 0.06, R * 0.24); ctx.lineTo(R * 0.3, R * 0.18); ctx.stroke();
      // 发光裂隙（锯齿主裂 2 条：暗壳 + 橙红 + 亮黄芯）
      const vein = (pts, w) => {
        ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
        for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
        ctx.strokeStyle = '#2a1408'; ctx.lineWidth = w * 2.4; ctx.stroke();
        ctx.strokeStyle = 'rgba(230,90,30,' + (0.85 * heat).toFixed(2) + ')'; ctx.lineWidth = w * 1.5; ctx.stroke();
        ctx.strokeStyle = 'rgba(255,196,90,' + Math.min(1, heat + 0.1).toFixed(2) + ')'; ctx.lineWidth = w * 0.9; ctx.stroke();
        ctx.strokeStyle = 'rgba(255,244,190,' + (0.75 * Math.min(1, heat + 0.15)).toFixed(2) + ')'; ctx.lineWidth = w * 0.4; ctx.stroke();
      };
      vein([-R * 0.44, -R * 0.24, -R * 0.12, -R * 0.14, -R * 0.2, R * 0.06, R * 0.08, R * 0.02, -R * 0.02, R * 0.26], Math.max(1.6, R * 0.07));
      vein([R * 0.3, -R * 0.5, R * 0.2, -R * 0.3, R * 0.38, -R * 0.16, R * 0.24, R * 0.06], Math.max(1.4, R * 0.055));
      // 苔斑（左上肩 + 下腹）
      ctx.fillStyle = 'rgba(96,134,66,.72)';
      ctx.beginPath(); ctx.ellipse(-R * 0.44, -R * 0.64, R * 0.2, R * 0.1, -0.3, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-R * 0.6, -R * 0.48, R * 0.1, R * 0.16, 0.2, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(150,186,96,.55)';
      ctx.beginPath(); ctx.ellipse(-R * 0.48, -R * 0.68, R * 0.1, R * 0.05, -0.3, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(R * 0.4, R * 0.22, R * 0.14, R * 0.06, 0.2, 0, TAU); ctx.fill();
      ctx.restore();
      this._glowAt(ctx, '#ff9d3c', -R * 0.08, R * 0.0, R * (0.8 + 0.2 * pulse), 0.22 + 0.16 * heat);
    }
    // 受光轮廓（左上缘亮边）
    if (!low) {
      ctx.strokeStyle = 'rgba(255,252,240,.7)'; ctx.lineWidth = 1.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.52, -R * 0.66); ctx.quadraticCurveTo(-R * 0.68, -R * 0.54, -R * 0.68, -R * 0.34); ctx.stroke();
    }
    // 胸口符文（2 枚发光刻纹）
    if (!low) {
      ctx.strokeStyle = 'rgba(255,210,110,' + (0.6 + 0.35 * heat).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.4, R * 0.055); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(R * 0.16, -R * 0.42); ctx.lineTo(R * 0.34, -R * 0.34); ctx.lineTo(R * 0.16, -R * 0.24); ctx.moveTo(R * 0.34, -R * 0.42); ctx.lineTo(R * 0.16, -R * 0.34); ctx.stroke();
    }

    // 头（岩块 + 眉檐 + 琥珀发光眼 + 裂颌 + 苔顶）
    const hx = R * 0.02, hy = -R * 0.94;
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.3, hy + R * 0.12);
    ctx.quadraticCurveTo(hx - R * 0.34, hy - R * 0.34, hx - R * 0.04, hy - R * 0.4);
    ctx.quadraticCurveTo(hx + R * 0.34, hy - R * 0.38, hx + R * 0.32, hy + R * 0.02);
    ctx.quadraticCurveTo(hx + R * 0.3, hy + R * 0.28, hx + R * 0.06, hy + R * 0.32);
    ctx.quadraticCurveTo(hx - R * 0.2, hy + R * 0.32, hx - R * 0.3, hy + R * 0.12);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'head', hx - R * 0.32, hy - R * 0.4, hx + R * 0.32, hy + R * 0.32, [0, '#f6faf8', 0.24, '#d0d9d7', 0.5, '#98a4a2', 0.76, '#5e6a68', 0.92, '#3e4a48', 1, '#222c2a'], '#9aa6a4');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.3));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'rock', 1, hx - R * 0.34, hy - R * 0.44, R * 0.68, R * 0.8);
      ctx.fillStyle = 'rgba(14,20,18,.36)'; ctx.beginPath(); ctx.moveTo(hx + R * 0.1, hy - R * 0.5); ctx.lineTo(hx + R * 0.4, hy - R * 0.5); ctx.lineTo(hx + R * 0.4, hy + R * 0.4); ctx.lineTo(hx + R * 0.12, hy + R * 0.4); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,252,240,.34)'; ctx.beginPath(); ctx.ellipse(hx - R * 0.14, hy - R * 0.24, R * 0.16, R * 0.1, -0.4, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(96,134,66,.7)'; ctx.beginPath(); ctx.ellipse(hx - R * 0.12, hy - R * 0.36, R * 0.16, R * 0.06, -0.2, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 眉檐（石块厚眉，压出凶相）
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.3, hy - R * 0.1); ctx.lineTo(hx + R * 0.32, hy - R * 0.16); ctx.lineTo(hx + R * 0.3, hy - R * 0.02); ctx.lineTo(hx - R * 0.26, hy + R * 0.02); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'brow', hx - R * 0.3, hy - R * 0.16, hx + R * 0.3, hy + R * 0.02, [0, '#eef4f2', 0.5, '#96a2a0', 1, '#485250'], '#8e9a98');
    ctx.fill(); ink(ctx, INKC, 1.8);
    // 眼窝（暗穴 + 发光琥珀眼核，随 heat 增亮）
    for (const sgn of [-1, 1]) {
      const ex = hx + sgn * R * 0.13, ey = hy + R * 0.06;
      pRr(ctx, ex - R * 0.1, ey - R * 0.06, R * 0.2, R * 0.12, R * 0.04);
      ctx.fillStyle = '#141a18'; ctx.fill(); ink(ctx, INKC, 1.3);
      if (!low) {
        this._glowAt(ctx, '#ffb347', ex, ey, R * (0.3 + 0.12 * pulse), 0.5 + 0.3 * heat);
        pEll(ctx, ex, ey, R * 0.07, R * 0.045, 0, 0, 0);
        ctx.fillStyle = RG(ctx, K + 'eye' + sgn, 0, 0, 0, R * 0.08, [0, '#fffbe0', 0.5, '#ffcf5a', 1, '#ff8c1e']);
        ctx.fill();
        pCirc(ctx, ex - R * 0.015, ey - R * 0.01, R * 0.02); ctx.fillStyle = '#fff'; ctx.fill();
      }
    }
    // 裂颌（横向锯齿裂口，内透橙光）
    ctx.beginPath(); ctx.moveTo(hx - R * 0.16, hy + R * 0.2); ctx.lineTo(hx - R * 0.04, hy + R * 0.16); ctx.lineTo(hx + R * 0.08, hy + R * 0.22); ctx.lineTo(hx + R * 0.2, hy + R * 0.16);
    ctx.strokeStyle = '#1c1410'; ctx.lineWidth = Math.max(1.6, R * 0.06); ctx.lineCap = 'round'; ctx.stroke();
    if (!low) { ctx.strokeStyle = 'rgba(255,170,80,' + (0.5 + 0.4 * heat).toFixed(2) + ')'; ctx.lineWidth = Math.max(1, R * 0.032); ctx.stroke(); }

    // 前臂（右臂：蓄势高举 / 砸下；fist 巨岩拳 + 裂光）
    const wind = S.wind || 0;
    const slam = S.sinceHit < 0.22 ? Math.sin((1 - S.sinceHit / 0.22) * Math.PI * 0.5) : 0;
    ctx.save();
    ctx.translate(R * 0.6, -R * 0.5);
    ctx.rotate(-0.12 - wind * 1.5 + slam * 1.2);
    // 肩石（叠在躯干右肩）
    orb(ctx, low, K + 'paR', R * 0.06, -R * 0.04, R * 0.3, '#f2f8f6', '#b6c2c0', '#606c6a', '#212a28', 2.1, 0.92);
    if (!low) { ctx.save(); ctx.beginPath(); ctx.ellipse(R * 0.06, -R * 0.04, R * 0.3, R * 0.28, 0, 0, TAU); ctx.clip(); TEX(ctx, 'rock', 0.95, -R * 0.26, -R * 0.34, R * 0.62, R * 0.6); ctx.restore(); ink(ctx, INKC, 2.1); }
    // 臂柱
    pRr(ctx, R * 0.08, R * 0.16, R * 0.32, R * 0.5, R * 0.11);
    ctx.fillStyle = F(ctx, low, K + 'armR', R * 0.06, R * 0.16, R * 0.42, R * 0.66, [0, '#d6e0de', 0.4, '#98a4a2', 0.8, '#525e5c', 1, '#242e2c'], '#98a4a2');
    ctx.fill(); ink(ctx, INKC, 2);
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'rock', 0.9, R * 0.04, R * 0.14, R * 0.42, R * 0.56); ctx.restore(); }
    // 巨拳（岩块 + 指节 3 + 发光裂纹；砸击增亮）
    const fX = R * 0.24, fY = R * 0.78;
    orb(ctx, low, K + 'fistR', fX, fY, R * 0.32, '#f4faf8', '#a8b4b2', '#586462', '#1c2422', 2.2, 0.94);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(fX, fY, R * 0.32, R * 0.3, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'rock', 1, fX - R * 0.34, fY - R * 0.32, R * 0.68, R * 0.64);
      ctx.fillStyle = 'rgba(14,20,18,.36)'; ctx.beginPath(); ctx.ellipse(fX + R * 0.14, fY + R * 0.1, R * 0.26, R * 0.18, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(255,150,60,' + Math.min(1, 0.5 + heat * 0.6).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.6, R * 0.06); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(fX - R * 0.18, fY - R * 0.12); ctx.lineTo(fX - R * 0.02, fY); ctx.lineTo(fX - R * 0.08, fY + R * 0.14); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = 'rgba(14,18,18,.8)'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
      for (const dx of [-0.14, 0.0, 0.14]) { ctx.beginPath(); ctx.moveTo(fX + R * dx, fY - R * 0.26); ctx.lineTo(fX + R * dx, fY - R * 0.12); ctx.stroke(); }
      this._glowAt(ctx, '#ff9d3c', fX, fY, R * (0.5 + 0.2 * wind), 0.2 + 0.3 * heat);
      spec(ctx, fX - R * 0.1, fY - R * 0.16, R * 0.1, R * 0.05, -0.4, 0.5);
    }
    ctx.restore();

    // 碎石浮尘（蓄势时小石子浮起，跳过 lowFx）
    if (wind > 0.2 && !low) {
      for (let k = 0; k < 3; k++) {
        const a = k * 2.1 + t * 2;
        const px = Math.cos(a) * R * (0.9 + 0.1 * wind), py = -R * 0.5 + Math.sin(a * 1.3) * R * 0.5 - wind * R * 0.3;
        pPoly(ctx, [px - R * 0.06, py, px + R * 0.05, py - R * 0.07, px + R * 0.07, py + R * 0.04]); ctx.fillStyle = '#9aa6a4'; ctx.fill(); ink(ctx, INKC, 1.1);
      }
    }
    ctx.restore();
  }

  // ---- 战争领主（Boss：黑红重甲 + 尖刺肩 + 骨角盔 + 巨斩斧；cryK 咆哮 / 蓄势举斧）----
  _eWarlord(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'wld:';
    const INKC = '#1a0606';
    const cry = S.cryK || 0;
    const wind = S.wind || 0;
    const slam = S.sinceHit < 0.3 ? Math.sin((1 - S.sinceHit / 0.3) * Math.PI * 0.5) : 0;
    ctx.save();
    ctx.translate(0, Math.abs(Math.sin(ph)) * -R * 0.03 * mo);

    // 破碎披风（背后，暗红破布 + 锯齿下摆）
    const cw = Math.sin(ph - 0.7) * R * 0.08 * mo + wind * R * 0.06;
    ctx.beginPath();
    ctx.moveTo(-R * 0.3, -R * 0.56);
    ctx.quadraticCurveTo(-R * 0.78, -R * 0.4, -R * 0.84 + cw * 0.4, -R * 0.02);
    ctx.lineTo(-R * 0.94 + cw, R * 0.36); ctx.lineTo(-R * 0.74 + cw * 0.8, R * 0.24);
    ctx.lineTo(-R * 0.68 + cw * 0.9, R * 0.52); ctx.lineTo(-R * 0.5 + cw * 0.6, R * 0.3);
    ctx.lineTo(-R * 0.4 + cw * 0.6, R * 0.5); ctx.lineTo(-R * 0.26, R * 0.2); ctx.lineTo(-R * 0.12, -R * 0.4);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'cape', -R * 0.94, -R * 0.56, -R * 0.1, R * 0.52, [0, '#a2362c', 0.3, '#7a1f1a', 0.64, '#4e1210', 0.88, '#2a0a08', 1, '#160404'], '#7a1f1a');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.4));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.9, -R * 0.98, -R * 0.58, R * 0.92, R * 1.14);
      TEX(ctx, 'hatch', 0.42, -R * 0.98, -R * 0.58, R * 0.5, R * 1.14);
      ctx.strokeStyle = 'rgba(20,4,4,.65)'; ctx.lineWidth = Math.max(1.4, R * 0.045); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.4, -R * 0.44); ctx.quadraticCurveTo(-R * 0.62, -R * 0.06, -R * 0.68 + cw * 0.7, R * 0.44); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-R * 0.62, -R * 0.36); ctx.quadraticCurveTo(-R * 0.78, -R * 0.04, -R * 0.8 + cw * 0.6, R * 0.3); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,130,100,.34)'; ctx.lineWidth = Math.max(1, R * 0.035);
      ctx.beginPath(); ctx.moveTo(-R * 0.3, -R * 0.44); ctx.quadraticCurveTo(-R * 0.46, -R * 0.06, -R * 0.48 + cw * 0.5, R * 0.34); ctx.stroke();
      ctx.restore();
    }

    // 双腿（重甲胫甲 + 金膝尖刺 + 铁靴）
    eLegs(ctx, low, R, K, ph, ['#c25a4e', '#7e2a26', '#3a1210', INKC], { hipX: 0.28, hipY: 0.06, footY: 0.9, w: 0.19, stride: 0.13, boot: '#3a2c2c' });
    for (const sgn of [-1, 1]) {
      orb(ctx, low, K + 'knee' + sgn, sgn * R * 0.28, R * 0.34, R * 0.13, '#fff6c0', '#e2b552', '#8a5a14', '#3a2408', 1.6, 0.95);
      ctx.beginPath(); ctx.moveTo(sgn * R * 0.28, R * 0.24); ctx.lineTo(sgn * R * 0.28, R * 0.1); ctx.lineTo(sgn * (R * 0.28 + 0.08 * R), R * 0.24); ctx.closePath();
      ctx.fillStyle = '#e6eef8'; ctx.fill(); ink(ctx, INKC, 1.3);
    }
    // 甲裙（3 片黑红钢垂叶 + 金边 + 铆钉）
    for (let i = 0; i < 3; i++) {
      const tx = (i - 1) * R * 0.2, tr = (i - 1) * 0.16;
      ctx.save(); ctx.translate(tx, R * 0.12); ctx.rotate(tr);
      ctx.beginPath(); ctx.moveTo(-R * 0.15, 0); ctx.lineTo(R * 0.15, 0); ctx.lineTo(R * 0.17, R * 0.26); ctx.quadraticCurveTo(R * 0.07, R * 0.38, 0, R * 0.4); ctx.quadraticCurveTo(-R * 0.07, R * 0.38, -R * 0.17, R * 0.26); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'tas' + i, -R * 0.17, 0, R * 0.17, R * 0.4, [0, '#d06a5c', 0.34, '#8a2f2a', 0.7, '#481512', 1, '#1e0808'], '#6e2420');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.75, -R * 0.18, -R * 0.02, R * 0.36, R * 0.44); ctx.restore(); }
      ink(ctx, INKC, 1.9);
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.2, R * 0.045); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.14, R * 0.25); ctx.quadraticCurveTo(0, R * 0.36, R * 0.14, R * 0.25); ctx.stroke();
      if (!low) { pCirc(ctx, 0, R * 0.08, R * 0.032); ctx.fillStyle = '#ffe08a'; ctx.fill(); }
      ctx.restore();
    }

    // 躯干（黑红板甲：弧面高光 + 金饰 + 腹甲 + 胸口金骨徽）
    ctx.beginPath();
    ctx.moveTo(-R * 0.5, -R * 0.52);
    ctx.quadraticCurveTo(-R * 0.64, -R * 0.2, -R * 0.44, R * 0.14);
    ctx.lineTo(R * 0.42, R * 0.16);
    ctx.quadraticCurveTo(R * 0.6, -R * 0.16, R * 0.52, -R * 0.5);
    ctx.quadraticCurveTo(R * 0.24, -R * 0.64, -R * 0.02, -R * 0.62);
    ctx.quadraticCurveTo(-R * 0.3, -R * 0.64, -R * 0.5, -R * 0.52);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'cuir', -R * 0.6, -R * 0.64, R * 0.56, R * 0.16, [0, '#ffb49e', 0.2, '#e06a58', 0.46, '#a0342c', 0.72, '#651c18', 0.9, '#3a0f0e', 1, '#1e0606'], '#8a2f28');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.5));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.85, -R * 0.64, -R * 0.66, R * 1.2, R * 0.84);
      TEX(ctx, 'hatch', 0.46, -R * 0.04, -R * 0.66, R * 0.62, R * 0.84);
      // 右侧背光 + 底部暗
      ctx.fillStyle = 'rgba(16,4,4,.4)'; ctx.beginPath(); ctx.moveTo(R * 0.06, -R * 0.7); ctx.lineTo(R * 0.7, -R * 0.7); ctx.lineTo(R * 0.7, R * 0.3); ctx.lineTo(R * 0.1, R * 0.3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(16,4,4,.34)'; ctx.beginPath(); ctx.ellipse(0, R * 0.16, R * 0.6, R * 0.12, 0, 0, TAU); ctx.fill();
      // 胸部高光弧
      ctx.fillStyle = 'rgba(255,238,220,.4)'; ctx.beginPath(); ctx.ellipse(-R * 0.22, -R * 0.38, R * 0.18, R * 0.1, -0.4, 0, TAU); ctx.fill();
      // 腹甲分节
      for (const yy of [-R * 0.14, R * 0.0]) {
        ctx.strokeStyle = 'rgba(16,4,4,.7)'; ctx.lineWidth = Math.max(1.4, R * 0.04);
        ctx.beginPath(); ctx.moveTo(-R * 0.44, yy); ctx.quadraticCurveTo(0, yy + R * 0.09, R * 0.44, yy - R * 0.01); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,190,160,.35)'; ctx.lineWidth = Math.max(1, R * 0.025);
        ctx.beginPath(); ctx.moveTo(-R * 0.38, yy + R * 0.06); ctx.quadraticCurveTo(0, yy + R * 0.13, R * 0.38, yy + R * 0.04); ctx.stroke();
      }
      ctx.restore();
    }
    // 金领环 + 胸甲金边纹 + 胸口骨徽
    ctx.beginPath(); ctx.moveTo(-R * 0.42, -R * 0.52); ctx.quadraticCurveTo(0, -R * 0.68, R * 0.46, -R * 0.5);
    ctx.strokeStyle = '#3a2408'; ctx.lineWidth = Math.max(1.8, R * 0.08); ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.1, R * 0.045); ctx.stroke();
    if (!low) { ctx.strokeStyle = 'rgba(255,250,214,.85)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-R * 0.36, -R * 0.55); ctx.quadraticCurveTo(-R * 0.1, -R * 0.64, R * 0.1, -R * 0.62); ctx.stroke(); }
    // 金骨徽（角状双刃 + 中央红宝石）
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.6, R * 0.065); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-R * 0.2, -R * 0.3); ctx.quadraticCurveTo(0, -R * 0.44, R * 0.22, -R * 0.3); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-R * 0.26, -R * 0.18); ctx.lineTo(-R * 0.16, -R * 0.36); ctx.moveTo(R * 0.28, -R * 0.18); ctx.lineTo(R * 0.18, -R * 0.36); ctx.stroke();
    orb(ctx, low, K + 'gem', 0, -R * 0.26, R * 0.075, '#ffd0c0', '#e0432e', '#7a140e', '#2e0604', 1.3, 1.2);
    if (!low) { spec(ctx, -R * 0.02, -R * 0.29, R * 0.025, R * 0.015, -0.5, 0.9); }
    // 金钉铆线（胸甲两列）
    if (!low) for (const sgn of [-1, 1]) for (let k = 0; k < 3; k++) { pCirc(ctx, sgn * R * 0.36, -R * (0.42 - k * 0.14), R * 0.03); ctx.fillStyle = '#ffe08a'; ctx.fill(); ink(ctx, '#3a2408', 0.6); }
    // 腰带 + 巨型金扣（骷髅扣）
    pRr(ctx, -R * 0.46, R * 0.1, R * 0.94, R * 0.14, R * 0.05);
    ctx.fillStyle = F(ctx, low, K + 'belt', -R * 0.46, R * 0.1, R * 0.48, R * 0.24, [0, '#c08a40', 0.5, '#7a5018', 1, '#331e06'], '#7a5018');
    ctx.fill(); ink(ctx, '#1a0e04', 1.6);
    orb(ctx, low, K + 'buckle', R * 0.04, R * 0.17, R * 0.15, '#fff8d0', '#e2b552', '#8a5a14', '#3a2408', 1.7, 0.95);
    if (!low) { ctx.fillStyle = '#2a1c08'; pCirc(ctx, R * 0.0, R * 0.15, R * 0.045); ctx.fill(); pCirc(ctx, R * 0.09, R * 0.15, R * 0.045); ctx.fill(); ctx.fillRect(R * 0.0, R * 0.2, R * 0.085, R * 0.03); }

    // 左臂（垂落，尖刺护手 + 铁拳）
    ctx.save();
    ctx.translate(-R * 0.54, -R * 0.42);
    ctx.rotate(0.16 + wind * 0.2);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(-R * 0.14, R * 0.3, -R * 0.02, R * 0.56);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.3; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#8a2f28' : LG(ctx, K + 'armL', -R * 0.2, 0, R * 0.1, R * 0.56, [0, '#e06a58', 0.5, '#8a2f28', 1, '#3a1210']);
    ctx.lineWidth = R * 0.22; ctx.stroke();
    // 护腕尖刺 2 + 铁拳
    for (const k of [0.3, 0.44]) {
      ctx.beginPath(); ctx.moveTo(-R * 0.14, R * k); ctx.lineTo(-R * 0.34, R * (k + 0.06)); ctx.lineTo(-R * 0.12, R * (k + 0.12)); ctx.closePath();
      ctx.fillStyle = '#e6eef8'; ctx.fill(); ink(ctx, INKC, 1.4);
    }
    orb(ctx, low, K + 'fistL', R * 0.0, R * 0.66, R * 0.2, '#ffb49e', '#a03a30', '#4a1410', '#1a0606', 2, 0.94);
    if (!low) { ctx.strokeStyle = 'rgba(16,4,4,.7)'; ctx.lineWidth = 1.6; for (const dx of [-0.08, 0.02, 0.1]) { ctx.beginPath(); ctx.moveTo(R * dx, R * 0.58); ctx.lineTo(R * dx, R * 0.68); ctx.stroke(); } spec(ctx, -R * 0.06, R * 0.58, R * 0.06, R * 0.03, -0.4, 0.5); }
    // T31 参考[角盔盾卫·图鉴]：左臂残破圆木盾（铁缘铆钉 + 布补丁 + 月牙纹）
    ctx.save();
    ctx.translate(-R * 0.02, R * 0.38);
    ctx.rotate(0.1);
    pEll(ctx, 0, 0, R * 0.42, R * 0.48, 0);
    ctx.fillStyle = F(ctx, low, K + 'shield', -R * 0.42, -R * 0.48, R * 0.42, R * 0.48, [0, '#c8a26a', 0.35, '#8f6a3c', 0.7, '#5a3c1e', 1, '#2a1a0c'], '#7a5a34');
    ctx.fill();
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'wood', 0.9, -R * 0.44, -R * 0.5, R * 0.88, R * 1.0);
      TEX(ctx, 'hatch', 0.5, R * 0.02, -R * 0.5, R * 0.44, R * 1.0);
      ctx.save(); ctx.translate(R * 0.13, -R * 0.12); ctx.rotate(-0.22);
      ctx.fillStyle = 'rgba(78,90,106,.95)'; ctx.fillRect(-R * 0.15, -R * 0.11, R * 0.3, R * 0.22);
      ctx.strokeStyle = 'rgba(20,14,8,.9)'; ctx.lineWidth = 1.6; ctx.strokeRect(-R * 0.15, -R * 0.11, R * 0.3, R * 0.22);
      ctx.restore();
      ctx.restore();
    }
    ink(ctx, INKC, 2.6);
    ctx.strokeStyle = '#222c3a'; ctx.lineWidth = R * 0.11; ctx.beginPath(); ctx.ellipse(0, 0, R * 0.39, R * 0.45, 0, 0, TAU); ctx.stroke();
    ctx.strokeStyle = '#8a98aa'; ctx.lineWidth = R * 0.05; ctx.beginPath(); ctx.ellipse(0, 0, R * 0.39, R * 0.45, 0, 0, TAU); ctx.stroke();
    if (!low) for (let k = 0; k < 8; k++) { const a = k * TAU / 8 + 0.2; pCirc(ctx, Math.cos(a) * R * 0.39, Math.sin(a) * R * 0.45, R * 0.032); ctx.fillStyle = '#e4ecf6'; ctx.fill(); ink(ctx, '#10161f', 0.7); }
    orb(ctx, low, K + 'shieldBoss', 0, 0, R * 0.115, '#f4f8ff', '#8a98aa', '#3a4658', '#10161f', 1.9);
    if (!low) {
      const mr = R * 0.1;
      ctx.save(); ctx.translate(-R * 0.16, R * 0.16); ctx.rotate(-0.35);
      ctx.beginPath(); ctx.arc(0, 0, mr, 0.5, Math.PI * 2 - 0.5, false);
      ctx.arc(mr * 0.52, 0, mr * 0.86, Math.PI * 2 - 0.9, 0.9, true);
      ctx.closePath();
      ctx.fillStyle = 'rgba(240,224,170,.92)'; ctx.fill();
      ctx.strokeStyle = 'rgba(20,12,6,.7)'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    ctx.restore();
    // 左肩甲（巨大叠片 + 金边 + 骨刺 2 + 骷髅扣）
    orb(ctx, low, K + 'paL', -R * 0.6, -R * 0.48, R * 0.26, '#ffb49e', '#c04a3c', '#5c1a16', '#1a0606', 2.2, 0.88);
    if (!low) { ctx.save(); ctx.beginPath(); ctx.ellipse(-R * 0.6, -R * 0.48, R * 0.26, R * 0.23, 0, 0, TAU); ctx.clip(); TEX(ctx, 'metal', 0.8, -R * 0.88, -R * 0.72, R * 0.56, R * 0.48); spec(ctx, -R * 0.68, -R * 0.56, R * 0.1, R * 0.05, -0.4, 0.55); ctx.restore(); }
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.4, R * 0.055); ctx.beginPath(); ctx.ellipse(-R * 0.6, -R * 0.48, R * 0.2, R * 0.16, 0, 0.4, 2.7); ctx.stroke();
    for (const [spx, spy, ang] of [[-R * 0.74, -R * 0.64, -0.9], [-R * 0.5, -R * 0.7, -0.2]]) {
      ctx.save(); ctx.translate(spx, spy); ctx.rotate(ang);
      ctx.beginPath(); ctx.moveTo(-R * 0.07, R * 0.06); ctx.lineTo(0, -R * 0.34); ctx.lineTo(R * 0.07, R * 0.05); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'spike', -R * 0.07, -R * 0.34, R * 0.07, R * 0.06, [0, '#fffbe8', 0.5, '#e2d4b4', 1, '#8a7a5a'], '#e2d4b4');
      ctx.fill(); ink(ctx, INKC, 1.8); ctx.restore();
    }

    // T31 参考[维京狂战士·图鉴]：狼皮毛领（锯齿毛簇横披肩后）
    ctx.save();
    for (let k = 0; k < 9; k++) {
      const u = k / 8, fx2 = -R * 0.44 + u * R * 0.9, fy2 = -R * 0.52 + Math.sin(u * Math.PI) * R * 0.1;
      ctx.beginPath();
      ctx.moveTo(fx2 - R * 0.08, fy2 + R * 0.08);
      ctx.lineTo(fx2 - R * 0.02, fy2 - R * 0.13 - (k % 2) * R * 0.04);
      ctx.lineTo(fx2 + R * 0.05, fy2 - R * 0.05);
      ctx.lineTo(fx2 + R * 0.09, fy2 + R * 0.07);
      ctx.quadraticCurveTo(fx2, fy2 + R * 0.13, fx2 - R * 0.08, fy2 + R * 0.08);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'fur' + k, fx2 - R * 0.08, fy2 - R * 0.17, fx2 + R * 0.09, fy2 + R * 0.13, k % 2 ? [0, '#8a7a5e', 0.5, '#5c4c36', 1, '#2a2014'] : [0, '#b0a080', 0.5, '#7a6848', 1, '#3a2c1a'], '#6a5a40');
      ctx.fill(); ink(ctx, INKC, 1.5);
    }
    ctx.restore();

    // 头部（骨角盔：深钢顶 + 双巨角 + 金冠带 + 面甲内 FACE_SPEC.warlord）
    const hx = R * 0.04, hy = -R * 0.8;
    // 双巨角（先画，自盔侧上弯）
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(hx + sgn * R * 0.16, hy - R * 0.12);
      ctx.quadraticCurveTo(hx + sgn * R * 0.44, hy - R * 0.26, hx + sgn * R * 0.5, hy - R * 0.56);
      ctx.quadraticCurveTo(hx + sgn * R * 0.36, hy - R * 0.4, hx + sgn * R * 0.1, hy - R * 0.26);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'horn' + sgn, hx + sgn * R * 0.5, hy - R * 0.56, hx, hy - R * 0.1, sgn < 0 ? [0, '#fffbe8', 0.4, '#e8dabc', 0.78, '#a89670', 1, '#5e4e30'] : [0, '#e2d4b4', 0.4, '#b8a480', 0.8, '#7a6844', 1, '#3e3018'], sgn < 0 ? '#e8dabc' : '#b8a480');
      ctx.fill();
      ink(ctx, '#1e1408', 2.1);

      if (!low) { ctx.strokeStyle = 'rgba(90,72,40,.6)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(hx + sgn * R * 0.28, hy - R * 0.22); ctx.lineTo(hx + sgn * R * 0.36, hy - R * 0.34); ctx.stroke(); }
    }
    // 盔体（球面深钢）
    orb(ctx, low, K + 'helm', hx, hy, R * 0.28, '#ffd0c0', '#a03a30', '#3e1210', INKC, 2.3, 1.04);
    if (!low) { ctx.save(); ctx.beginPath(); ctx.ellipse(hx, hy, R * 0.28, R * 0.29, 0, 0, TAU); ctx.clip(); TEX(ctx, 'metal', 0.85, hx - R * 0.3, hy - R * 0.3, R * 0.6, R * 0.6); ctx.fillStyle = 'rgba(16,4,4,.4)'; ctx.beginPath(); ctx.moveTo(hx + R * 0.06, hy - R * 0.4); ctx.lineTo(hx + R * 0.4, hy - R * 0.4); ctx.lineTo(hx + R * 0.4, hy + R * 0.4); ctx.lineTo(hx + R * 0.1, hy + R * 0.4); ctx.closePath(); ctx.fill(); ctx.restore(); spec(ctx, hx - R * 0.1, hy - R * 0.16, R * 0.1, R * 0.05, -0.4, 0.6); }
    // 面甲开口（暗面 + 五官表情）
    pEll(ctx, hx + R * 0.04, hy + R * 0.06, R * 0.21, R * 0.21, 0.04, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'facein', hx - R * 0.16, hy - R * 0.14, hx + R * 0.22, hy + R * 0.26, [0, '#5c2a26', 0.5, '#331412', 1, '#140606'], '#331412');
    ctx.fill(); ink(ctx, INKC, 1.6);
    this._drawFace(ctx, hx + R * 0.04, hy + R * 0.08, R * 0.2, S, FACE_SPEC.warlord);
    // T31 参考[角盔盾卫]：鼻梁护铁（眉心至唇上，铁钉 1）
    pRr(ctx, hx + R * 0.08, hy - R * 0.02, R * 0.06, R * 0.15, R * 0.022);
    ctx.fillStyle = F(ctx, low, K + 'nasal', hx + R * 0.07, hy - R * 0.02, hx + R * 0.16, hy + R * 0.14, [0, '#eef4fc', 0.4, '#8a98aa', 0.8, '#3e4a5e', 1, '#141c2a'], '#8896aa');
    ctx.fill(); ink(ctx, INKC, 1.7);
    if (!low) { pCirc(ctx, hx + R * 0.11, hy + R * 0.05, R * 0.016); ctx.fillStyle = '#ffe08a'; ctx.fill(); }
    // 金冠带（额）+ 尖齿 3 + 护颊
    ctx.beginPath(); ctx.moveTo(hx - R * 0.26, hy - R * 0.1); ctx.quadraticCurveTo(hx, hy - R * 0.26, hx + R * 0.28, hy - R * 0.1);
    ctx.strokeStyle = '#3a2408'; ctx.lineWidth = Math.max(1.8, R * 0.1); ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.1, R * 0.055); ctx.stroke();
    for (const dx of [-0.14, 0, 0.14]) {
      const bx = hx + R * dx, by = hy - R * (0.2 + (dx === 0 ? 0.06 : 0));
      ctx.beginPath(); ctx.moveTo(bx - R * 0.045, by + R * 0.04); ctx.lineTo(bx, by - R * 0.1); ctx.lineTo(bx + R * 0.045, by + R * 0.04); ctx.closePath();
      ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#3a2408', 1.1);
    }
    // 护颊（两侧深钢片）
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(hx + sgn * R * 0.2, hy - R * 0.06); ctx.quadraticCurveTo(hx + sgn * R * 0.3, hy + R * 0.1, hx + sgn * R * 0.18, hy + R * 0.26); ctx.lineTo(hx + sgn * R * 0.08, hy + R * 0.22); ctx.quadraticCurveTo(hx + sgn * R * 0.16, hy + R * 0.08, hx + sgn * R * 0.1, hy - R * 0.04); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'cheek' + sgn, hx - R * 0.3, hy - R * 0.06, hx + R * 0.3, hy + R * 0.26, sgn < 0 ? [0, '#f0b0a0', 0.5, '#a03a30', 1, '#3e1210'] : [0, '#c05044', 0.5, '#6a1e18', 1, '#2a0a08'], '#8a2f28');
      ctx.fill(); ink(ctx, INKC, 1.8);
    }

    // 右肩甲（持斧侧，更大：叠片 + 金边 + 3 骨刺 + 骷髅饰）
    orb(ctx, low, K + 'paR', R * 0.62, -R * 0.48, R * 0.28, '#ffb49e', '#c04a3c', '#5c1a16', '#1a0606', 2.2, 0.88);
    if (!low) { ctx.save(); ctx.beginPath(); ctx.ellipse(R * 0.62, -R * 0.48, R * 0.28, R * 0.25, 0, 0, TAU); ctx.clip(); TEX(ctx, 'metal', 0.8, R * 0.34, -R * 0.74, R * 0.58, R * 0.52); ctx.fillStyle = 'rgba(16,4,4,.36)'; ctx.beginPath(); ctx.moveTo(R * 0.68, -R * 0.8); ctx.lineTo(R * 0.96, -R * 0.8); ctx.lineTo(R * 0.96, -R * 0.2); ctx.lineTo(R * 0.72, -R * 0.2); ctx.closePath(); ctx.fill(); ctx.restore(); }
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.4, R * 0.055); ctx.beginPath(); ctx.ellipse(R * 0.62, -R * 0.48, R * 0.22, R * 0.17, 0, 0.4, 2.7); ctx.stroke();
    for (const [spx, spy, ang] of [[R * 0.62, -R * 0.72, 0], [R * 0.82, -R * 0.62, 0.6], [R * 0.4, -R * 0.66, -0.5]]) {
      ctx.save(); ctx.translate(spx, spy); ctx.rotate(ang);
      ctx.beginPath(); ctx.moveTo(-R * 0.07, R * 0.06); ctx.lineTo(0, -R * 0.36); ctx.lineTo(R * 0.07, R * 0.05); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'spikeR', -R * 0.07, -R * 0.36, R * 0.07, R * 0.06, [0, '#fffbe8', 0.5, '#e2d4b4', 1, '#8a7a5a'], '#e2d4b4');
      ctx.fill(); ink(ctx, INKC, 1.8); ctx.restore();
    }
    // 持斧臂 + 巨斩斧（蓄势高举 / 劈下；斧刃红光符文随 cryK/heat 增亮）
    ctx.save();
    ctx.translate(R * 0.58, -R * 0.38);
    ctx.rotate(-0.5 - wind * 1.05 + slam * 1.5 + cry * 0.1);
    // 上臂
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(R * 0.34, -R * 0.1);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.3; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#8a2f28' : LG(ctx, K + 'armR', 0, -R * 0.26, R * 0.36, R * 0.06, [0, '#e0705c', 0.5, '#8a2f28', 1, '#3a1210']);
    ctx.lineWidth = R * 0.22; ctx.stroke();
    // 护手铁拳
    orb(ctx, low, K + 'fistR', R * 0.38, -R * 0.12, R * 0.16, '#ffb49e', '#a03a30', '#4a1410', '#1a0606', 1.9);
    // 巨斩斧：长柄 + 巨型锯齿阔刃 + 背钩
    ctx.save();
    ctx.translate(R * 0.38, -R * 0.12);
    ctx.rotate(1.02);
    // 柄（黑木 + 红缠 + 金环）
    ctx.beginPath(); ctx.moveTo(-R * 0.44, 0); ctx.lineTo(R * 1.05, 0);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.17; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#5a3a22' : LG(ctx, K + 'haft', 0, -R * 0.08, 0, R * 0.08, [0, '#a87a4c', 0.5, '#5e3c20', 1, '#28140a']);
    ctx.lineWidth = R * 0.11; ctx.stroke();
    if (!low) {
      ctx.strokeStyle = '#b03a2a'; ctx.lineWidth = R * 0.1; ctx.lineCap = 'butt';
      for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.moveTo(-R * 0.3 + k * R * 0.12, -R * 0.03); ctx.lineTo(-R * 0.24 + k * R * 0.12, R * 0.03); ctx.stroke(); }
    }
    // 斧刃（大片阔刃：自柄端向上展开 + 背钩 + 缺齿）
    ctx.beginPath();
    ctx.moveTo(R * 0.42, -R * 0.08);
    ctx.quadraticCurveTo(R * 0.82, -R * 0.5, R * 1.28, -R * 0.52);  // 上刃至刃尖
    ctx.quadraticCurveTo(R * 1.16, -R * 0.26, R * 1.3, -R * 0.12);    // 刃尖外弧
    ctx.quadraticCurveTo(R * 1.02, -R * 0.02, R * 0.86, R * 0.3);     // 下刃（大弧腹）
    ctx.lineTo(R * 0.74, R * 0.18); ctx.lineTo(R * 0.62, R * 0.34);   // 缺齿
    ctx.lineTo(R * 0.5, R * 0.16); ctx.quadraticCurveTo(R * 0.42, R * 0.06, R * 0.42, -R * 0.08);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'blade', R * 0.42, -R * 0.54, R * 1.2, R * 0.3, [0, '#f4f8fc', 0.24, '#c2cedc', 0.5, '#7e8ea2', 0.74, '#44546a', 0.9, '#2a3648', 1, '#16202e'], '#8a98aa');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.3));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'metal', 0.9, R * 0.4, -R * 0.56, R * 0.92, R * 0.94);
      TEX(ctx, 'hatch', 0.4, R * 0.84, -R * 0.5, R * 0.44, R * 0.8);
      // 刃口白亮带（外弧）
      ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = R * 0.075;
      ctx.beginPath(); ctx.moveTo(R * 1.26, -R * 0.5); ctx.quadraticCurveTo(R * 1.14, -R * 0.24, R * 1.28, -R * 0.12); ctx.stroke();
      // 血槽/暗槽
      ctx.strokeStyle = 'rgba(20,28,42,.6)'; ctx.lineWidth = R * 0.05;
      ctx.beginPath(); ctx.moveTo(R * 0.54, -R * 0.1); ctx.quadraticCurveTo(R * 0.8, -R * 0.32, R * 1.06, -R * 0.38); ctx.stroke();
      // 右半暗面
      ctx.fillStyle = 'rgba(14,20,32,.34)';
      pPoly(ctx, [R * 0.86, -R * 0.44, R * 1.3, -R * 0.54, R * 1.34, -R * 0.1, R * 0.9, R * 0.32]); ctx.fill();
      // 战损缺口（刃面旧痕）
      ctx.strokeStyle = 'rgba(16,22,34,.7)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(R * 0.96, -R * 0.36); ctx.lineTo(R * 1.06, -R * 0.28); ctx.lineTo(R * 1.0, -R * 0.2); ctx.stroke();
      // 刃身红色符文（3 道发光刻纹，随 cryK/heat 增亮）
      const runeA = 0.5 + 0.35 * Math.sin(t * 3 + S.id) + 0.4 * cry + 0.3 * wind;
      ctx.strokeStyle = 'rgba(255,110,70,' + Math.min(1, runeA).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.4, R * 0.05); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(R * 0.68, -R * 0.3); ctx.lineTo(R * 0.78, -R * 0.2); ctx.lineTo(R * 0.68, -R * 0.1); ctx.moveTo(R * 0.86, -R * 0.36); ctx.lineTo(R * 0.96, -R * 0.26); ctx.lineTo(R * 0.86, -R * 0.16); ctx.stroke();
      ctx.restore();
    }
    // 刃背金箍 + 柄尾配重球
    pRr(ctx, R * 0.36, -R * 0.13, R * 0.12, R * 0.26, R * 0.04);
    ctx.fillStyle = F(ctx, low, K + 'collar', 0, -R * 0.12, 0, R * 0.12, [0, '#fff6c0', 0.45, '#e2b552', 1, '#7a4c10'], '#e2b552');
    ctx.fill(); ink(ctx, '#3a2408', 1.6);
    orb(ctx, low, K + 'pommel', -R * 0.48, 0, R * 0.1, '#fff8d0', '#e2b552', '#7a4e12', '#331f06', 1.4);
    ctx.restore();
    ctx.restore();

    if (!low && cry > 0.1) {
      // 咆哮：头周音波/威压环
      const pa = ctx.globalAlpha;
      ctx.globalAlpha = pa * cry * 0.55;
      ctx.strokeStyle = '#ffb08a'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(hx + R * 0.1, hy + R * 0.06, R * (0.36 + (1 - cry) * 0.5), -1.1, 1.1); ctx.stroke();
      ctx.globalAlpha = pa * cry * 0.3;
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(hx + R * 0.1, hy + R * 0.06, R * (0.5 + (1 - cry) * 0.8), -1.0, 1.0); ctx.stroke();
      ctx.globalAlpha = pa;
    }
    ctx.restore();
  }

  // ---- 熔岩泰坦（Boss：黑曜岩壳 + 熔岩脉 + 熔核胸腔 + 巨爪；sumIdx 驱动熔核增辉）----
  _eTitan(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'tit:';
    const INKC = '#120806';
    const wind = S.wind || 0;
    const cry = S.cryK || 0;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.6 + S.id);
    const heat = 0.55 + 0.25 * pulse + 0.4 * wind + 0.35 * cry + 0.1 * (S.sumIdx || 0);
    const slam = S.sinceHit < 0.28 ? Math.sin((1 - S.sinceHit / 0.28) * Math.PI * 0.5) : 0;
    ctx.save();
    ctx.translate(0, Math.abs(Math.sin(ph)) * -R * 0.03 * mo);

    // T31 参考[骨龙·图鉴]：背后残破黑曜岩翼（破膜 + 翼骨 + 余烬脉）
    for (const sgn of [-1, 1]) {
      ctx.save();
      ctx.translate(sgn * R * 0.42, -R * 0.5);
      ctx.rotate(sgn * 0.42);
      ctx.beginPath();
      ctx.moveTo(0, R * 0.06);
      ctx.quadraticCurveTo(sgn * R * 0.34, -R * 0.24, sgn * R * 0.78, -R * 0.32);
      ctx.lineTo(sgn * R * 0.68, -R * 0.08);
      ctx.lineTo(sgn * R * 0.86, R * 0.04);
      ctx.lineTo(sgn * R * 0.56, R * 0.12);
      ctx.lineTo(sgn * R * 0.66, R * 0.3);
      ctx.lineTo(sgn * R * 0.36, R * 0.2);
      ctx.lineTo(sgn * R * 0.3, R * 0.4);
      ctx.lineTo(sgn * R * 0.1, R * 0.22);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'wing' + sgn, 0, -R * 0.36, sgn * R * 0.86, R * 0.4, [0, '#4a2e24', 0.45, '#2a1612', 0.82, '#140a08', 1, '#080403'], '#2a1612');
      ctx.fill();
      ink(ctx, INKC, 2.1);
      if (!low) {
        ctx.save(); ctx.clip();
        TEX(ctx, 'hatch', 0.5, sgn < 0 ? sgn * R * 0.9 : 0, -R * 0.4, R * 0.9, R * 0.84);
        ctx.strokeStyle = 'rgba(255,150,60,' + Math.min(1, 0.45 + heat * 0.35).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.2, R * 0.035); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(0, R * 0.04); ctx.quadraticCurveTo(sgn * R * 0.3, -R * 0.16, sgn * R * 0.74, -R * 0.28); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(sgn * R * 0.18, R * 0.02); ctx.lineTo(sgn * R * 0.6, R * 0.08); ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    // 背部黑曜岩尖刺（后层）
    for (const [sx, sy, sw2, ang] of [[-R * 0.52, -R * 0.62, 0.2, -0.42], [-R * 0.26, -R * 0.78, 0.17, -0.2], [R * 0.02, -R * 0.86, 0.16, 0], [R * 0.3, -R * 0.78, 0.17, 0.2], [R * 0.54, -R * 0.64, 0.19, 0.4]]) {
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(ang);
      ctx.beginPath(); ctx.moveTo(-R * sw2, R * 0.1); ctx.lineTo(-R * sw2 * 0.3, -R * 0.44); ctx.lineTo(R * sw2 * 0.2, -R * 0.36); ctx.lineTo(R * sw2, R * 0.1); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'spk' + sx.toFixed(2), -R * sw2, -R * 0.44, R * sw2, R * 0.1, [0, '#b8846c', 0.3, '#6a4434', 0.7, '#3a221a', 1, '#180c08'], '#4a2e22');
      ctx.fill();
      ink(ctx, INKC, 1.8 * (2));

      if (!low) { ctx.strokeStyle = 'rgba(255,170,110,.55)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(-R * sw2 * 0.6, -R * 0.24); ctx.lineTo(-R * sw2 * 0.1, -R * 0.4); ctx.stroke(); }
      ctx.restore();
    }

    // 双腿（黑曜岩柱 + 熔缝 + 巨趾）
    for (const sgn of [-1, 1]) {
      const lx = sgn * R * 0.3;
      pRr(ctx, lx - R * 0.19, R * 0.2, R * 0.38, R * 0.52, R * 0.08);
      ctx.fillStyle = F(ctx, low, K + 'leg' + sgn, lx - R * 0.2, R * 0.2, lx + R * 0.2, R * 0.72, sgn < 0 ? [0, '#c08a70', 0.26, '#6e4636', 0.58, '#3a241a', 0.82, '#1e100c', 1, '#0c0604'] : [0, '#7a5240', 0.32, '#452a20', 0.66, '#26140e', 1, '#0e0705'], sgn < 0 ? '#523222' : '#301c14');
      ctx.fill();
      ink(ctx, INKC, 1.8 * (2.4));
      if (!low) {
        ctx.save(); ctx.clip(); TEX(ctx, 'rock', 1, lx - R * 0.22, R * 0.18, R * 0.46, R * 0.6);
        ctx.fillStyle = 'rgba(255,190,140,.24)'; ctx.fillRect(lx - R * 0.2, R * 0.2, R * 0.16, R * 0.44);
        ctx.strokeStyle = 'rgba(255,150,60,' + Math.min(1, 0.55 + heat * 0.4).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.4, R * 0.045); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(lx - R * 0.06, R * 0.26); ctx.lineTo(lx + R * 0.04, R * 0.42); ctx.lineTo(lx - R * 0.06, R * 0.56); ctx.stroke();
        ctx.restore();
      }
      // 巨脚（石板 + 3 趾爪 + 熔光）
      pRr(ctx, lx - R * 0.26, R * 0.68, R * 0.54, R * 0.2, R * 0.08);
      ctx.fillStyle = F(ctx, low, K + 'foot' + sgn, lx - R * 0.26, R * 0.66, lx + R * 0.28, R * 0.9, [0, '#a87860', 0.35, '#5e3e30', 0.72, '#33201a', 1, '#150b08'], '#4a2e22');
      ctx.fill(); ink(ctx, INKC, 2.2);
      for (const k of [-1, 0, 1]) {
        pPoly(ctx, [lx + k * R * 0.16 - R * 0.05, R * 0.78, lx + k * R * 0.16 + R * 0.1, R * 0.88, lx + k * R * 0.16 - R * 0.06, R * 0.88]);
        ctx.fillStyle = '#1e100c'; ctx.fill(); ink(ctx, INKC, 1.4);
      }
    }

    // 左臂（垂落巨爪：上臂 + 前臂 + 巨爪 4 指 + 熔缝）
    ctx.save();
    ctx.translate(-R * 0.6, -R * 0.44);
    ctx.rotate(0.14 + wind * 0.1);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(-R * 0.2, R * 0.3, -R * 0.06, R * 0.56);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.36; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#4a2e22' : LG(ctx, K + 'armL', -R * 0.26, 0, R * 0.06, R * 0.56, [0, '#b07a62', 0.4, '#6a4434', 0.8, '#35201a', 1, '#180c08']);
    ctx.lineWidth = R * 0.27; ctx.stroke();
    if (!low) { ctx.strokeStyle = 'rgba(255,190,140,.4)'; ctx.lineWidth = R * 0.045; ctx.beginPath(); ctx.moveTo(-R * 0.15, R * 0.08); ctx.quadraticCurveTo(-R * 0.2, R * 0.3, -R * 0.12, R * 0.5); ctx.stroke(); }
    // 巨爪拳（大岩块 + 4 指 + 熔脉）
    const fL = [-R * 0.06, R * 0.68];
    orb(ctx, low, K + 'fistL', fL[0], fL[1], R * 0.28, '#c08a70', '#5e3e30', '#2a1a14', '#120806', 2.4, 0.94);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(fL[0], fL[1], R * 0.28, R * 0.26, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'rock', 1, fL[0] - R * 0.3, fL[1] - R * 0.3, R * 0.6, R * 0.6);
      ctx.strokeStyle = 'rgba(255,150,60,' + Math.min(1, 0.6 + heat * 0.4).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.4, R * 0.05); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(fL[0] - R * 0.16, fL[1] - R * 0.08); ctx.lineTo(fL[0], fL[1] + R * 0.02); ctx.lineTo(fL[0] - R * 0.06, fL[1] + R * 0.16); ctx.stroke();
      ctx.restore();
    }
    // 指爪 4（向下弯钩）
    for (let k = 0; k < 4; k++) {
      const cx2 = fL[0] - R * 0.2 + k * R * 0.13, cy2 = fL[1] + R * 0.2;
      ctx.beginPath(); ctx.moveTo(cx2 - R * 0.06, cy2 - R * 0.04); ctx.quadraticCurveTo(cx2 - R * 0.02, cy2 + R * 0.16, cx2 + R * 0.06, cy2 + R * 0.2);
      ctx.quadraticCurveTo(cx2 + R * 0.08, cy2 + R * 0.06, cx2 + R * 0.06, cy2 - R * 0.02); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'claw' + k, cx2 - R * 0.06, cy2 - R * 0.04, cx2 + R * 0.08, cy2 + R * 0.2, [0, '#d9b098', 0.5, '#6a4838', 1, '#2a1810'], '#6a4838');
      ctx.fill(); ink(ctx, INKC, 1.8);
    }
    ctx.restore();

    // 躯干（火山岩巨躯：宽肩黑曜壳 + 切面 + 熔岩脉网 + 熔核胸腔）
    ctx.beginPath();
    ctx.moveTo(-R * 0.62, -R * 0.6);
    ctx.quadraticCurveTo(-R * 0.8, -R * 0.44, -R * 0.76, -R * 0.1);
    ctx.quadraticCurveTo(-R * 0.7, R * 0.2, -R * 0.52, R * 0.32);
    ctx.quadraticCurveTo(0, R * 0.46, R * 0.52, R * 0.32);
    ctx.quadraticCurveTo(R * 0.7, R * 0.2, R * 0.76, -R * 0.1);
    ctx.quadraticCurveTo(R * 0.8, -R * 0.44, R * 0.62, -R * 0.6);
    ctx.quadraticCurveTo(R * 0.3, -R * 0.78, 0, -R * 0.76);
    ctx.quadraticCurveTo(-R * 0.3, -R * 0.78, -R * 0.62, -R * 0.6);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'torso', -R * 0.78, -R * 0.78, R * 0.7, R * 0.42, [0, '#d9a488', 0.2, '#835442', 0.46, '#4a2c22', 0.72, '#2a1610', 0.9, '#140a07', 1, '#0a0504'], '#4a2c22');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.8));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'rock', 1, -R * 0.84, -R * 0.8, R * 1.66, R * 1.3);
      TEX(ctx, 'hatch', 0.5, -R * 0.06, -R * 0.8, R * 0.9, R * 1.3);
      // 切面明暗
      ctx.fillStyle = 'rgba(255,206,166,.26)';
      pPoly(ctx, [-R * 0.6, -R * 0.58, -R * 0.1, -R * 0.74, -R * 0.18, -R * 0.3, -R * 0.56, -R * 0.16, -R * 0.74, -R * 0.3]); ctx.fill();
      ctx.fillStyle = 'rgba(8,4,2,.5)';
      pPoly(ctx, [R * 0.16, -R * 0.76, R * 0.62, -R * 0.58, R * 0.76, -R * 0.1, R * 0.62, R * 0.2, R * 0.24, -R * 0.1]); ctx.fill();
      ctx.fillStyle = 'rgba(8,4,2,.44)';
      ctx.beginPath(); ctx.ellipse(0, R * 0.38, R * 0.64, R * 0.14, 0, 0, TAU); ctx.fill();
      // 熔岩脉网（多条锯齿：暗壳 → 红 → 橙 → 亮核）
      const vein = (pts, w) => {
        ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
        for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = '#1a0a06'; ctx.lineWidth = w * 2.6; ctx.stroke();
        ctx.strokeStyle = 'rgba(190,50,20,' + Math.min(1, 0.7 + heat * 0.3).toFixed(2) + ')'; ctx.lineWidth = w * 1.7; ctx.stroke();
        ctx.strokeStyle = 'rgba(255,120,40,' + Math.min(1, 0.75 + heat * 0.25).toFixed(2) + ')'; ctx.lineWidth = w * 1.1; ctx.stroke();
        ctx.strokeStyle = 'rgba(255,214,120,' + Math.min(1, 0.55 + heat * 0.45).toFixed(2) + ')'; ctx.lineWidth = w * 0.55; ctx.stroke();
        ctx.strokeStyle = 'rgba(255,250,220,' + Math.min(1, 0.35 + heat * 0.4).toFixed(2) + ')'; ctx.lineWidth = w * 0.22; ctx.stroke();
      };
      const vw = Math.max(2, R * 0.07);
      vein([-R * 0.54, -R * 0.44, -R * 0.34, -R * 0.24, -R * 0.46, R * 0.02, -R * 0.3, R * 0.22], vw);
      vein([R * 0.5, -R * 0.36, R * 0.3, -R * 0.14, R * 0.44, R * 0.1, R * 0.26, R * 0.26], vw * 0.9);
      vein([-R * 0.1, -R * 0.62, R * 0.06, -R * 0.44, -R * 0.06, -R * 0.32], vw * 0.8);
      vein([R * 0.1, R * 0.2, R * 0.3, R * 0.16, R * 0.42, R * 0.3], vw * 0.7);
      ctx.restore();
      this._glowAt(ctx, '#ff8c42', 0, R * 0.0, R * (1.0 + 0.2 * pulse), 0.24 + 0.2 * heat);
    }
    // 左上受光壳缘
    if (!low) {
      ctx.strokeStyle = 'rgba(255,224,190,.6)'; ctx.lineWidth = 1.7; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.58, -R * 0.56); ctx.quadraticCurveTo(-R * 0.74, -R * 0.42, -R * 0.74, -R * 0.14); ctx.stroke();
    }
    // 熔核胸腔（暗壳环 + 放射热核 + 亮芯，随 heat 呼吸）
    const coreX = -R * 0.02, coreY = -R * 0.12, coreR = R * (0.24 + 0.02 * pulse);
    ctx.save();
    ctx.translate(coreX, coreY);
    // 暗壳裂口（不规则边缘）
    ctx.beginPath();
    for (let k = 0; k < 10; k++) { const a = k * TAU / 10; const rr2 = coreR * (1.28 + 0.12 * ((k % 2) ? 1 : -1)); if (!k) ctx.moveTo(Math.cos(a) * rr2, Math.sin(a) * rr2); else ctx.lineTo(Math.cos(a) * rr2, Math.sin(a) * rr2); }
    ctx.closePath();
    ctx.fillStyle = '#1c0c08'; ctx.fill(); ink(ctx, '#0c0504', 1.8);
    // 热核（径向渐变：白芯→金→橙→深红）
    pCirc(ctx, 0, 0, coreR);
    ctx.fillStyle = low ? '#ffb347' : RG(ctx, K + 'core', 0, 0, 0, coreR, [0, '#fffbe0', 0.26, '#ffe082', 0.52, '#ff9d3c', 0.78, '#d9432f', 1, '#5a1208']);
    ctx.fill();
    if (!low) {
      // 内核亮斑 + 旋流暗纹
      pCirc(ctx, -coreR * 0.14, -coreR * 0.16, coreR * 0.44);
      ctx.fillStyle = RG(ctx, K + 'corein', 0, 0, 0, coreR * 0.6, [0, 'rgba(255,255,240,.95)', 0.5, 'rgba(255,238,160,.5)', 1, 'rgba(255,210,120,0)']);
      ctx.fill();
      ctx.strokeStyle = 'rgba(120,30,10,.5)'; ctx.lineWidth = Math.max(1.4, R * 0.04); ctx.lineCap = 'round';
      for (let k = 0; k < 3; k++) {
        const a0 = t * 1.4 + k * 2.1 + S.id;
        ctx.beginPath(); ctx.arc(0, 0, coreR * (0.5 + k * 0.16), a0, a0 + 0.9); ctx.stroke();
      }
      // 核心外溢光晕
        this._glowAt(ctx, '#ff9d3c', 0, 0, coreR * (2.6 + 0.6 * heat), 0.4 + 0.3 * heat);
      }
      pCirc(ctx, 0, 0, coreR);
      ink(ctx, '#2a0c06', 1.8);
    ctx.restore();
    // T31 参考[骨龙胸腔·图鉴]：骨色岩肋环抱熔核（5 道弯肋，肋隙透出熔光）
    for (let k = 0; k < 5; k++) {
      const a0 = k * TAU / 5 + 0.2, a1 = a0 + 0.92;
      ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.15; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(coreX, coreY, coreR * 1.24, a0, a1); ctx.stroke();
      ctx.strokeStyle = low ? '#8a6a52' : '#c09a78'; ctx.lineWidth = R * 0.088;
      ctx.beginPath(); ctx.arc(coreX, coreY, coreR * 1.24, a0, a1); ctx.stroke();
      if (!low) {
        ctx.strokeStyle = 'rgba(255,214,160,.5)'; ctx.lineWidth = R * 0.028;
        ctx.beginPath(); ctx.arc(coreX, coreY, coreR * 1.24, a0 + 0.1, a1 - 0.1); ctx.stroke();
      }
    }

    // 头（黑曜岩颅 + 熔眼 + 裂口熔光 + 角状石棱）
    const hx = R * 0.04, hy = -R * 0.8;
    // T31 参考[骨龙头冠·图鉴]：后掠弯角（根粗尖细）
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(hx + sgn * R * 0.16, hy - R * 0.12);
      ctx.quadraticCurveTo(hx + sgn * R * 0.52, hy - R * 0.26, hx + sgn * R * 0.5, hy - R * 0.62);
      ctx.quadraticCurveTo(hx + sgn * R * 0.3, hy - R * 0.4, hx + sgn * R * 0.08, hy - R * 0.26);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'horn' + sgn, hx + sgn * R * 0.5, hy - R * 0.62, hx + sgn * R * 0.1, hy - R * 0.14, sgn < 0 ? [0, '#d9a488', 0.4, '#7a5240', 1, '#2a1810'] : [0, '#9a6e56', 0.4, '#4a2e22', 1, '#1a0e0a'], sgn < 0 ? '#7a5240' : '#4a2e22');
      ctx.fill(); ink(ctx, INKC, 2.1);
      if (!low) { ctx.strokeStyle = 'rgba(30,16,10,.5)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(hx + sgn * R * 0.28, hy - R * 0.22); ctx.lineTo(hx + sgn * R * 0.32, hy - R * 0.3); ctx.stroke(); }
    }
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.26, hy + R * 0.08);
    ctx.quadraticCurveTo(hx - R * 0.3, hy - R * 0.28, hx, hy - R * 0.34);
    ctx.quadraticCurveTo(hx + R * 0.3, hy - R * 0.32, hx + R * 0.28, hy + R * 0.04);
    ctx.quadraticCurveTo(hx + R * 0.24, hy + R * 0.26, hx, hy + R * 0.3);
    ctx.quadraticCurveTo(hx - R * 0.2, hy + R * 0.26, hx - R * 0.26, hy + R * 0.08);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'head', hx - R * 0.28, hy - R * 0.34, hx + R * 0.3, hy + R * 0.3, [0, '#e0aa8c', 0.24, '#7a5240', 0.56, '#452a20', 0.82, '#22120c', 1, '#0e0705'], '#5a3a2c');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.4));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'rock', 1, hx - R * 0.3, hy - R * 0.36, R * 0.6, R * 0.68);
      ctx.fillStyle = 'rgba(8,4,2,.46)'; ctx.beginPath(); ctx.moveTo(hx + R * 0.08, hy - R * 0.4); ctx.lineTo(hx + R * 0.4, hy - R * 0.4); ctx.lineTo(hx + R * 0.4, hy + R * 0.4); ctx.lineTo(hx + R * 0.1, hy + R * 0.4); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 熔光裂口（嘴部）+ 白眼窝 + FACE_SPEC.titan 表情
    pEll(ctx, hx + R * 0.04, hy + R * 0.06, R * 0.19, R * 0.19, 0.03, 0, 0);
    ctx.fillStyle = '#160a06'; ctx.fill(); ink(ctx, INKC, 1.6);
    if (!low) {
      // 眼窝熔光底
      ctx.fillStyle = 'rgba(255,150,60,' + Math.min(1, 0.55 + heat * 0.4).toFixed(2) + ')';
      pEll(ctx, hx - R * 0.05, hy + R * 0.04, R * 0.07, R * 0.05, 0.2, 0, 0); ctx.fill();
      pEll(ctx, hx + R * 0.12, hy + R * 0.04, R * 0.07, R * 0.05, -0.2, 0, 0); ctx.fill();
      this._glowAt(ctx, '#ffb347', hx + R * 0.04, hy + R * 0.05, R * (0.4 + 0.14 * pulse), 0.5 + 0.25 * heat);
    }
    this._drawFace(ctx, hx + R * 0.04, hy + R * 0.08, R * 0.19, S, FACE_SPEC.titan);
    if (!low) {
      // 额头熔裂纹
      ctx.strokeStyle = 'rgba(255,170,80,' + Math.min(1, 0.6 + heat * 0.4).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.4, R * 0.045); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hx - R * 0.14, hy - R * 0.2); ctx.lineTo(hx - R * 0.02, hy - R * 0.12); ctx.lineTo(hx + R * 0.08, hy - R * 0.2); ctx.stroke();
      // 下颌两侧石獠牙
      ctx.fillStyle = '#e2b89c';
      pPoly(ctx, [hx - R * 0.16, hy + R * 0.2, hx - R * 0.08, hy + R * 0.2, hx - R * 0.13, hy + R * 0.34]); ctx.fill(); ink(ctx, INKC, 1.2);
      pPoly(ctx, [hx + R * 0.08, hy + R * 0.2, hx + R * 0.16, hy + R * 0.2, hx + R * 0.13, hy + R * 0.34]); ctx.fill(); ink(ctx, INKC, 1.2);
    }

    // 右臂（蓄势高举 / 砸落：巨臂 + 巨爪拳 + 熔缝 + 熔滴）
    ctx.save();
    ctx.translate(R * 0.62, -R * 0.4);
    ctx.rotate(-0.16 - wind * 1.45 + slam * 1.25);
    // 肩壳（压住躯干右肩：叠片黑岩 + 熔缝 + 尖刺）
    orb(ctx, low, K + 'paR', R * 0.04, -R * 0.02, R * 0.3, '#e0aa8c', '#7a5240', '#3a221a', '#140a07', 2.4, 0.9);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(R * 0.04, -R * 0.02, R * 0.3, R * 0.27, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'rock', 1, -R * 0.28, -R * 0.32, R * 0.64, R * 0.6);
      ctx.fillStyle = 'rgba(8,4,2,.44)'; ctx.beginPath(); ctx.moveTo(R * 0.14, -R * 0.4); ctx.lineTo(R * 0.44, -R * 0.4); ctx.lineTo(R * 0.44, R * 0.4); ctx.lineTo(R * 0.18, R * 0.4); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,150,60,' + Math.min(1, 0.6 + heat * 0.4).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.4, R * 0.05); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.12, -R * 0.1); ctx.lineTo(R * 0.06, R * 0.04); ctx.lineTo(-R * 0.04, R * 0.16); ctx.stroke();
      ctx.restore();
      spec(ctx, -R * 0.06, -R * 0.12, R * 0.1, R * 0.05, -0.4, 0.5);
    }
    // 上臂柱（粗壮：双描 + 熔缝）
    ctx.beginPath(); ctx.moveTo(R * 0.02, R * 0.12); ctx.quadraticCurveTo(R * 0.1, R * 0.4, R * 0.24, R * 0.62);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.38; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#4a2e22' : LG(ctx, K + 'armR', 0, R * 0.1, R * 0.3, R * 0.62, [0, '#b07a62', 0.4, '#6a4434', 0.8, '#33201a', 1, '#160c08']);
    ctx.lineWidth = R * 0.28; ctx.stroke();
    if (!low) {
      ctx.strokeStyle = 'rgba(255,160,70,' + Math.min(1, 0.55 + heat * 0.4).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.4, R * 0.045); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(R * 0.02, R * 0.2); ctx.lineTo(R * 0.12, R * 0.3); ctx.lineTo(R * 0.06, R * 0.42); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,206,166,.4)'; ctx.lineWidth = R * 0.04;
      ctx.beginPath(); ctx.moveTo(-R * 0.06, R * 0.14); ctx.quadraticCurveTo(R * 0.0, R * 0.36, R * 0.14, R * 0.54); ctx.stroke();
    }
    // 巨爪拳（岩块 + 指爪 4 + 熔裂 + 光晕）
    const fR = [R * 0.14, R * 0.78];
    orb(ctx, low, K + 'fistR', fR[0], fR[1], R * 0.32, '#d9a488', '#6a4434', '#2e1a12', '#120806', 2.4, 0.94);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(fR[0], fR[1], R * 0.32, R * 0.3, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'rock', 1, fR[0] - R * 0.34, fR[1] - R * 0.34, R * 0.68, R * 0.64);
      ctx.fillStyle = 'rgba(8,4,2,.44)'; ctx.beginPath(); ctx.ellipse(fR[0] + R * 0.14, fR[1] + R * 0.1, R * 0.26, R * 0.2, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(255,150,60,' + Math.min(1, 0.65 + heat * 0.35).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.6, R * 0.06); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(fR[0] - R * 0.2, fR[1] - R * 0.14); ctx.lineTo(fR[0] - R * 0.02, fR[1] - R * 0.02); ctx.lineTo(fR[0] - R * 0.1, fR[1] + R * 0.12); ctx.stroke();
      ctx.restore();
      this._glowAt(ctx, '#ff9d3c', fR[0], fR[1], R * (0.6 + 0.2 * wind), 0.22 + 0.3 * heat);
      spec(ctx, fR[0] - R * 0.12, fR[1] - R * 0.16, R * 0.1, R * 0.05, -0.4, 0.55);
    }
    // 指爪 4（前伸钩爪）
    for (let k = 0; k < 4; k++) {
      const cx2 = fR[0] - R * 0.22 + k * R * 0.14, cy2 = fR[1] + R * 0.22;
      ctx.beginPath(); ctx.moveTo(cx2 - R * 0.065, cy2 - R * 0.04); ctx.quadraticCurveTo(cx2 - R * 0.02, cy2 + R * 0.18, cx2 + R * 0.07, cy2 + R * 0.22);
      ctx.quadraticCurveTo(cx2 + R * 0.09, cy2 + R * 0.06, cx2 + R * 0.065, cy2 - R * 0.02); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'clawR' + k, cx2 - R * 0.065, cy2 - R * 0.04, cx2 + R * 0.09, cy2 + R * 0.22, [0, '#e6c0a4', 0.5, '#6a4838', 1, '#2a1810'], '#6a4838');
      ctx.fill(); ink(ctx, INKC, 1.9);
    }
    ctx.restore();

    // 熔滴 + 上升火星（跳过 lowFx）
    if (!low) {
      for (let k = 0; k < 3; k++) {
        const u = (t * 0.9 + k * 0.37 + S.id * 0.11) % 1;
        const px = R * (0.28 + k * 0.14) + Math.sin(u * 6 + k) * R * 0.05, py = R * (0.3 - u * 0.9);
        ctx.fillStyle = 'rgba(255,' + Math.round(190 - 60 * u) + ',90,' + (0.9 * (1 - u)).toFixed(2) + ')';
        pEll(ctx, px, py, R * 0.035, R * (0.05 + 0.03 * u), 0, 0, 0); ctx.fill();
      }
      for (let k = 0; k < 4; k++) {
        const u = (t * 0.5 + k * 0.27 + S.id * 0.13) % 1;
        ctx.fillStyle = 'rgba(255,220,140,' + (0.85 * (1 - u)).toFixed(2) + ')';
        pCirc(ctx, Math.sin(u * 8 + k * 2.1 + S.id) * R * 0.5, -R * (0.2 + 0.3 * k * 0.3) - u * R * 1.2, R * (0.035 - u * 0.02)); ctx.fill();
      }
    }
    ctx.restore();
  }

  // ---- 白骨行者（褴褛骨白斗篷 + 外露肋骨 + 幽绿魂火；治疗/再生辉光）----
  _ePilgrim(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'plg:';
    const INKC = '#1c1a10';
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.2 + S.id);
    ctx.save();
    ctx.translate(0, Math.sin(ph) * R * 0.035 * mo);

    // 双腿白骨（腓骨 + 关节球 + 趾骨）
    for (const sgn of [-1, 1]) {
      const lift = Math.max(0, Math.sin(ph + (sgn > 0 ? 0 : Math.PI))) * R * 0.06 * mo;
      const lx = sgn * R * 0.2, ly0 = R * 0.6, ly1 = R * 0.9 - lift;
      for (const off of [-0.045, 0.045]) {
        ctx.beginPath(); ctx.moveTo(lx + off * R, ly0); ctx.quadraticCurveTo(lx + off * R * 1.3 + sgn * R * 0.03, (ly0 + ly1) * 0.5, lx + off * R * 1.5, ly1);
        ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.1; ctx.lineCap = 'round'; ctx.stroke();
        ctx.strokeStyle = low ? '#e6dfc8' : LG(ctx, K + 'shin' + sgn, lx - R * 0.1, ly0, lx + R * 0.12, ly1, [0, '#fffaf0', 0.5, '#e2d8bc', 1, '#948a6e']);
        ctx.lineWidth = R * 0.06; ctx.stroke();
      }
      orb(ctx, low, K + 'ankle' + sgn, lx + sgn * R * 0.03, ly1, R * 0.07, '#fffaf0', '#ddd2b6', '#8a8066', INKC, 1.3);
      // 趾骨 3
      for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.moveTo(lx + sgn * R * 0.03, ly1 + R * 0.03); ctx.lineTo(lx + sgn * R * 0.03 + k * R * 0.08 + R * 0.06, ly1 + R * 0.1); ctx.strokeStyle = '#f4ecd4'; ctx.lineWidth = R * 0.045; ctx.lineCap = 'round'; ctx.stroke(); }
    }

    // 破斗篷（后层：主袍 + 锯齿破下摆 + 布纹 + 褶线）
    ctx.beginPath();
    ctx.moveTo(-R * 0.44, -R * 0.62);
    ctx.quadraticCurveTo(-R * 0.66, -R * 0.2, -R * 0.72, R * 0.46);
    ctx.lineTo(-R * 0.82, R * 0.86); ctx.lineTo(-R * 0.6, R * 0.7); ctx.lineTo(-R * 0.52, R * 0.92); ctx.lineTo(-R * 0.3, R * 0.72);
    ctx.lineTo(-R * 0.16, R * 0.88); ctx.lineTo(R * 0.0, R * 0.68); ctx.lineTo(R * 0.16, R * 0.9); ctx.lineTo(R * 0.3, R * 0.7);
    ctx.lineTo(R * 0.5, R * 0.88); ctx.lineTo(R * 0.62, R * 0.68); ctx.lineTo(R * 0.76, R * 0.82); ctx.quadraticCurveTo(R * 0.68, R * 0.2, R * 0.46, -R * 0.62);
    ctx.quadraticCurveTo(R * 0.12, -R * 0.8, -R * 0.12, -R * 0.76); ctx.quadraticCurveTo(-R * 0.3, -R * 0.72, -R * 0.44, -R * 0.62);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'robe', -R * 0.74, -R * 0.78, R * 0.72, R * 0.9, [0, '#fffaf0', 0.22, '#ece2c4', 0.5, '#c4b896', 0.76, '#8a8066', 0.9, '#5e5642', 1, '#383424'], '#d8cfae');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.1));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'cloth', 0.9, -R * 0.78, -R * 0.82, R * 1.56, R * 1.76);
      // 右半背光 + 下摆暗
      ctx.fillStyle = 'rgba(26,24,12,.34)'; ctx.beginPath(); ctx.moveTo(R * 0.08, -R); ctx.lineTo(R, -R); ctx.lineTo(R, R); ctx.lineTo(R * 0.14, R); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(26,24,12,.34)'; ctx.beginPath(); ctx.moveTo(-R, R * 0.62); ctx.lineTo(R, R * 0.62); ctx.lineTo(R, R); ctx.lineTo(-R, R); ctx.closePath(); ctx.fill();
      // 长褶（暗 + 亮）
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(40,36,20,.6)'; ctx.lineWidth = Math.max(1.2, R * 0.045);
      for (const [x0, x1] of [[-R * 0.34, -R * 0.58], [-R * 0.08, -R * 0.2], [R * 0.22, R * 0.42]]) {
        ctx.beginPath(); ctx.moveTo(x0, -R * 0.5); ctx.quadraticCurveTo((x0 + x1) * 0.5 - R * 0.03, R * 0.14, x1, R * 0.78); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,252,236,.45)'; ctx.lineWidth = Math.max(0.9, R * 0.035);
      for (const [x0, x1] of [[-R * 0.42, -R * 0.68], [-R * 0.16, -R * 0.3], [R * 0.12, R * 0.3]]) {
        ctx.beginPath(); ctx.moveTo(x0, -R * 0.5); ctx.quadraticCurveTo((x0 + x1) * 0.5 - R * 0.03, R * 0.14, x1, R * 0.74); ctx.stroke();
      }
      // 破洞（2 处）
      ctx.fillStyle = 'rgba(16,16,10,.72)'; pEll(ctx, -R * 0.48, R * 0.3, R * 0.09, R * 0.16, 0.2, 0, 0); ctx.fill();
      pEll(ctx, R * 0.5, R * 0.42, R * 0.07, R * 0.12, -0.2, 0, 0); ctx.fill();
      ctx.restore();
    }
    // 斗篷前襟开口（露出胸腔暗腔）
    ctx.beginPath();
    ctx.moveTo(-R * 0.24, -R * 0.56); ctx.quadraticCurveTo(-R * 0.34, -R * 0.1, -R * 0.28, R * 0.42);
    ctx.lineTo(-R * 0.1, R * 0.5); ctx.lineTo(R * 0.04, R * 0.36); ctx.lineTo(R * 0.2, R * 0.48); ctx.lineTo(R * 0.32, R * 0.36);
    ctx.quadraticCurveTo(R * 0.36, -R * 0.1, R * 0.26, -R * 0.56); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'cavity', -R * 0.3, -R * 0.56, R * 0.34, R * 0.5, [0, '#1c261c', 0.5, '#10160e', 1, '#060a06'], '#10160e');
    ctx.fill(); ink(ctx, '#0c0e08', 1.7);
    if (!low) {
      // 胸腔幽绿魂光（脉冲）
      this._glowAt(ctx, '#7ee07e', 0.0, -R * 0.1, R * (0.44 + 0.1 * pulse), 0.42 + 0.2 * pulse);
      // 肋骨 4 对（骨质弧条：暗底 + 骨色 + 高光）
      for (let k = 0; k < 4; k++) {
        const ry = -R * 0.34 + k * R * 0.15, rw = R * (0.24 - k * 0.02);
        for (const sgn of [-1, 1]) {
          ctx.beginPath(); ctx.moveTo(0, ry); ctx.quadraticCurveTo(sgn * rw * 0.7, ry - R * 0.02, sgn * rw, ry + R * 0.09);
          ctx.strokeStyle = '#0c0e08'; ctx.lineWidth = R * 0.085; ctx.lineCap = 'round'; ctx.stroke();
          ctx.strokeStyle = low ? '#e2d8bc' : LG(ctx, K + 'rib' + k + sgn, 0, ry, sgn * rw, ry + R * 0.1, [0, '#fffaf0', 0.5, '#e6dcc0', 1, '#8f856a']);
          ctx.lineWidth = R * 0.05; ctx.stroke();
        }
      }
      // 胸骨 + 脊柱节
      for (let k = 0; k < 4; k++) { pRr(ctx, -R * 0.04, -R * 0.36 + k * R * 0.15, R * 0.08, R * 0.1, R * 0.03); ctx.fillStyle = '#f2e8cc'; ctx.fill(); ink(ctx, '#2a2618', 0.9); }
      // 魂核（绿焰心）
      const cx2 = 0, cy2 = -R * 0.12;
      pEll(ctx, cx2, cy2, R * 0.1, R * 0.15, 0, 0, 0);
      ctx.fillStyle = RG(ctx, K + 'soul', cx2, cy2, R * 0.01, R * 0.17, [0, '#ffffff', 0.35, '#c8ffb8', 0.7, '#6ee06e', 1, 'rgba(60,160,70,0)']);
      ctx.fill();
    }
    // 破布披肩（肩部两层撕裂布条）
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sgn * R * 0.08, -R * 0.66); ctx.quadraticCurveTo(sgn * R * 0.52, -R * 0.66, sgn * R * 0.6, -R * 0.32);
      ctx.lineTo(sgn * R * 0.5, -R * 0.24); ctx.lineTo(sgn * R * 0.46, -R * 0.42); ctx.lineTo(sgn * R * 0.34, -R * 0.36); ctx.lineTo(sgn * R * 0.26, -R * 0.52); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'shawl' + sgn, sgn * R * 0.06, -R * 0.66, sgn * R * 0.62, -R * 0.24, sgn < 0 ? [0, '#fffbe8', 0.3, '#ded4b6', 0.66, '#a89e82', 1, '#5e5642'] : [0, '#c4b896', 0.4, '#8a8066', 0.8, '#4e4836', 1, '#2a2618'], sgn < 0 ? '#d8cfae' : '#9a9078');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.9, sgn * R * 0.6 - R * 0.3, -R * 0.68, R * 0.6, R * 0.48); ctx.restore(); }
      ink(ctx, INKC, 1.9);
    }

    // 左臂（垂骨臂：肱骨 + 尺骨 + 指骨；暗侧）
    ctx.save();
    ctx.translate(-R * 0.5, -R * 0.44);
    ctx.rotate(0.34 + Math.sin(ph) * 0.08 * mo);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-R * 0.12, R * 0.34);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.11; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#d8cfae' : LG(ctx, K + 'uarmL', 0, 0, -R * 0.12, R * 0.34, [0, '#f6efd8', 0.5, '#c4b896', 1, '#6e664e']);
    ctx.lineWidth = R * 0.065; ctx.stroke();
    orb(ctx, low, K + 'elbL', -R * 0.12, R * 0.34, R * 0.075, '#fffaf0', '#ddd2b6', '#8a8066', INKC, 1.3);
    ctx.beginPath(); ctx.moveTo(-R * 0.12, R * 0.36); ctx.lineTo(-R * 0.06, R * 0.62);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.095; ctx.stroke();
    ctx.strokeStyle = low ? '#d8cfae' : LG(ctx, K + 'farmL', 0, R * 0.36, 0, R * 0.62, [0, '#f6efd8', 0.5, '#c4b896', 1, '#6e664e']);
    ctx.lineWidth = R * 0.055; ctx.stroke();
    // 骨爪 3（垂指）
    for (let k = -1; k <= 1; k++) {
      ctx.beginPath(); ctx.moveTo(-R * 0.06, R * 0.62); ctx.lineTo(-R * 0.06 + k * R * 0.06, R * 0.78);
      ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.06; ctx.stroke();
      ctx.strokeStyle = '#e8e0c4'; ctx.lineWidth = R * 0.035; ctx.stroke();
    }
    ctx.restore();

    // 法杖（右手持：虬曲木杖 + 顶骨 + 绿魂火；蓄势上举）
    ctx.save();
    ctx.translate(R * 0.44, -R * 0.3);
    ctx.rotate(-0.06 - S.wind * 0.2);
    const stX = R * 0.1;
    ctx.beginPath(); ctx.moveTo(stX, R * 1.06); ctx.quadraticCurveTo(stX + R * 0.08, R * 0.3, stX - R * 0.02, -R * 0.5);
    ctx.strokeStyle = '#1c140c'; ctx.lineWidth = R * 0.14; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#7a6242' : LG(ctx, K + 'staff', stX - R * 0.06, 0, stX + R * 0.1, 0, [0, '#b8966a', 0.4, '#7a5e3c', 0.8, '#463018', 1, '#1e120a']);
    ctx.lineWidth = R * 0.085; ctx.stroke();
    if (!low) {
      // 杖节（骨环 2）+ 木纹高光
      for (const yy of [R * 0.2, R * 0.56]) { pRr(ctx, stX - R * 0.09, yy, R * 0.18, R * 0.06, R * 0.02); ctx.fillStyle = '#e8e0c4'; ctx.fill(); ink(ctx, INKC, 1); }
      ctx.strokeStyle = 'rgba(255,236,200,.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(stX - R * 0.03, R * 0.9); ctx.quadraticCurveTo(stX + R * 0.02, R * 0.3, stX - R * 0.05, -R * 0.36); ctx.stroke();
    }
    // 杖顶小骷髅
    const skX = stX - R * 0.04, skY = -R * 0.62;
    orb(ctx, low, K + 'skull', skX, skY, R * 0.15, '#fffaf0', '#e2d8bc', '#8a8066', INKC, 1.7, 1.04);
    if (!low) {
      ctx.fillStyle = '#141810'; pEll(ctx, skX - R * 0.05, skY - R * 0.01, R * 0.04, R * 0.045, 0.1, 0, 0); ctx.fill(); pEll(ctx, skX + R * 0.05, skY - R * 0.01, R * 0.04, R * 0.045, -0.1, 0, 0); ctx.fill();
      ctx.fillStyle = 'rgba(140,240,140,.9)'; pCirc(ctx, skX - R * 0.05, skY - R * 0.01, R * 0.018); ctx.fill(); pCirc(ctx, skX + R * 0.05, skY - R * 0.015, R * 0.018); ctx.fill();
      ctx.fillStyle = '#1a1c12'; pPoly(ctx, [skX, skY + R * 0.03, skX - R * 0.025, skY + R * 0.08, skX + R * 0.025, skY + R * 0.08]); ctx.fill();
      ctx.strokeStyle = '#3a3626'; ctx.lineWidth = 1; for (const dx of [-0.045, 0, 0.045]) { ctx.beginPath(); ctx.moveTo(skX + R * dx, skY + R * 0.1); ctx.lineTo(skX + R * dx, skY + R * 0.15); ctx.stroke(); }
      // 绿魂火（骷髅顶上升）
      const fl = Math.sin(t * 8 + S.id) * R * 0.05;
      this._glowAt(ctx, '#7ee07e', skX, skY - R * 0.26, R * (0.42 + 0.1 * pulse), 0.55 + 0.2 * pulse);
      ctx.beginPath();
      ctx.moveTo(skX - R * 0.12, skY - R * 0.12);
      ctx.quadraticCurveTo(skX - R * 0.16, skY - R * 0.4, skX + fl, skY - R * 0.56);
      ctx.quadraticCurveTo(skX + R * 0.14, skY - R * 0.36, skX + R * 0.12, skY - R * 0.12);
      ctx.quadraticCurveTo(skX, skY - R * 0.2, skX - R * 0.12, skY - R * 0.12); ctx.closePath();
      ctx.fillStyle = 'rgba(126,224,126,.72)'; ctx.fill();
      ctx.beginPath();
      ctx.moveTo(skX - R * 0.06, skY - R * 0.14);
      ctx.quadraticCurveTo(skX - R * 0.06, skY - R * 0.3, skX + fl * 0.6, skY - R * 0.4);
      ctx.quadraticCurveTo(skX + R * 0.08, skY - R * 0.26, skX + R * 0.06, skY - R * 0.14); ctx.closePath();
      ctx.fillStyle = 'rgba(220,255,200,.85)'; ctx.fill();
    }
    orb(ctx, low, K + 'handR', stX - R * 0.02, R * 0.2, R * 0.095, '#fffaf0', '#e0d6ba', '#8a8066', INKC, 1.3);
    if (!low) { for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(stX - R * 0.08, R * (0.18 + k * 0.045)); ctx.quadraticCurveTo(stX - R * 0.16, R * (0.2 + k * 0.045), stX - R * 0.12, R * (0.25 + k * 0.045)); ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.06; ctx.lineCap = 'round'; ctx.stroke(); ctx.strokeStyle = '#e2d8bc'; ctx.lineWidth = R * 0.032; ctx.stroke(); } }
    ctx.restore();

    // 颅骨 + 兜帽（头层）：兜帽外廓（尖拱破布）+ 内暗 + 骷髅头 + 幽绿眼火
    const hx = R * 0.02, hy = -R * 0.86;
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.44, hy + R * 0.32);
    ctx.quadraticCurveTo(hx - R * 0.52, hy - R * 0.26, hx - R * 0.1, hy - R * 0.56);
    ctx.quadraticCurveTo(hx + R * 0.06, hy - R * 0.72, hx + R * 0.18, hy - R * 0.5);
    ctx.quadraticCurveTo(hx + R * 0.52, hy - R * 0.2, hx + R * 0.44, hy + R * 0.3);
    ctx.quadraticCurveTo(hx + R * 0.28, hy + R * 0.44, hx + R * 0.06, hy + R * 0.46);
    ctx.quadraticCurveTo(hx - R * 0.26, hy + R * 0.44, hx - R * 0.44, hy + R * 0.32);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'hood', hx - R * 0.5, hy - R * 0.6, hx + R * 0.44, hy + R * 0.44, [0, '#fffbe8', 0.28, '#e2d8bc', 0.58, '#a89e82', 0.84, '#6a6250', 1, '#3a3626'], '#cfc6a8');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.1));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'cloth', 0.9, hx - R * 0.54, hy - R * 0.64, R * 1.04, R * 1.12);
      ctx.fillStyle = 'rgba(26,24,12,.34)'; ctx.beginPath(); ctx.moveTo(hx + R * 0.12, hy - R * 0.8); ctx.lineTo(hx + R * 0.6, hy - R * 0.8); ctx.lineTo(hx + R * 0.6, hy + R * 0.5); ctx.lineTo(hx + R * 0.16, hy + R * 0.5); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 兜帽开口（内暗绿影）
    pEll(ctx, hx + R * 0.04, hy + R * 0.06, R * 0.3, R * 0.32, 0.05, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'hoodin', hx - R * 0.24, hy - R * 0.24, hx + R * 0.34, hy + R * 0.38, [0, '#20281a', 0.5, '#12180e', 1, '#080c06'], '#141a0e');
    ctx.fill(); ink(ctx, '#0c0e08', 1.6);
    // 骷髅头（骨色球面 + 颧骨/下颌）
    orb(ctx, low, K + 'skull2', hx + R * 0.06, hy + R * 0.02, R * 0.22, '#fffbf0', '#e6dcc0', '#8f856a', INKC, 1.6, 1.06);
    // 下颌（骨板）
    pRr(ctx, hx - R * 0.08, hy + R * 0.18, R * 0.24, R * 0.1, R * 0.04);
    ctx.fillStyle = low ? '#e6dcc0' : LG(ctx, K + 'jaw', hx - R * 0.08, hy + R * 0.18, hx + R * 0.16, hy + R * 0.28, [0, '#fffaf0', 0.5, '#d8ceb2', 1, '#8a8066']);
    ctx.fill(); ink(ctx, INKC, 1.3);
    if (!low) {
      // 眼窝（黑洞 + 绿火瞳点）+ 鼻三角 + 齿缝
      for (const sgn of [-1, 1]) {
        const ex = hx + R * 0.06 + sgn * R * 0.085, ey = hy + R * 0.0;
        pEll(ctx, ex, ey, R * 0.062, R * 0.07, sgn * 0.1, 0, 0); ctx.fillStyle = '#0e120a'; ctx.fill();
        ctx.fillStyle = 'rgba(150,250,150,.95)'; pCirc(ctx, ex + sgn * R * 0.006, ey + R * 0.01, R * 0.028); ctx.fill();
        pCirc(ctx, ex - R * 0.008, ey, R * 0.012); ctx.fillStyle = '#f4fff0'; ctx.fill();
      }
      this._glowAt(ctx, '#7ee07e', hx + R * 0.06, hy + R * 0.02, R * (0.38 + 0.1 * pulse), 0.42 + 0.16 * pulse);
      pPoly(ctx, [hx + R * 0.06, hy + R * 0.08, hx + R * 0.03, hy + R * 0.14, hx + R * 0.09, hy + R * 0.14]); ctx.fillStyle = '#141810'; ctx.fill();
      ctx.strokeStyle = '#3a3626'; ctx.lineWidth = 1;
      for (const dx of [-0.07, -0.035, 0, 0.035, 0.07]) { ctx.beginPath(); ctx.moveTo(hx + R * 0.06 + R * dx, hy + R * 0.2); ctx.lineTo(hx + R * 0.06 + R * dx, hy + R * 0.26); ctx.stroke(); }
      // 额头裂纹
      ctx.strokeStyle = 'rgba(70,64,44,.7)'; ctx.beginPath(); ctx.moveTo(hx - R * 0.02, hy - R * 0.18); ctx.lineTo(hx + R * 0.04, hy - R * 0.1); ctx.lineTo(hx + R * 0.0, hy - R * 0.04); ctx.stroke();
    }
    // 兜帽布沿高光 + 破口
    if (!low) {
      ctx.strokeStyle = 'rgba(255,252,236,.65)'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hx - R * 0.34, hy - R * 0.1); ctx.quadraticCurveTo(hx - R * 0.24, hy - R * 0.4, hx + R * 0.04, hy - R * 0.48); ctx.stroke();
    }
    // 再生绿魂（上升小光点，2 枚；low 跳过）
    if (!low) {
      for (let k = 0; k < 2; k++) {
        const u = (t * 0.5 + k * 0.5 + S.id * 0.17) % 1;
        const px = R * (0.34 + k * 0.1) + Math.sin(u * 7 + k * 2) * R * 0.08, py = R * 0.4 - u * R * 1.2;
        const pa = ctx.globalAlpha;
        ctx.globalAlpha = pa * 0.8 * (1 - u);
        ctx.fillStyle = '#b8ffb0'; pCirc(ctx, px, py, R * 0.04); ctx.fill();
        ctx.globalAlpha = pa;
      }
    }
    ctx.restore();
  }

  // ---- 破阵者（矮壮重甲 + 巨槌：黑红板甲 + 金铆钉 + 尖刺肩；蓄势举槌砸击）----
  _eBreaker(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'brk:';
    const INKC = '#1a0606';
    const wind = S.wind || 0;
    const slam = S.sinceHit < 0.26 ? Math.sin((1 - S.sinceHit / 0.26) * Math.PI * 0.5) : 0;
    ctx.save();
    ctx.translate(0, Math.abs(Math.sin(ph)) * -R * 0.035 * mo);

    // 短粗双腿（黑红腿甲 + 铁靴）
    eLegs(ctx, low, R, K, ph, ['#d06256', '#8a2f28', '#3e1412', INKC], { hipX: 0.3, hipY: 0.08, footY: 0.9, w: 0.2, stride: 0.1, boot: '#33201e' });

    // 左肩甲（远侧，先画：巨圆肩 + 金边 + 骨刺）
    orb(ctx, low, K + 'paL', -R * 0.58, -R * 0.42, R * 0.27, '#e88474', '#a8382e', '#4e1612', '#1a0606', 2.2, 0.9);
    if (!low) { ctx.save(); ctx.beginPath(); ctx.ellipse(-R * 0.58, -R * 0.42, R * 0.27, R * 0.24, 0, 0, TAU); ctx.clip(); TEX(ctx, 'metal', 0.85, -R * 0.86, -R * 0.66, R * 0.56, R * 0.48); spec(ctx, -R * 0.66, -R * 0.5, R * 0.1, R * 0.05, -0.4, 0.55); ctx.restore(); }
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.4, R * 0.055); ctx.beginPath(); ctx.ellipse(-R * 0.58, -R * 0.42, R * 0.21, R * 0.17, 0, 0.4, 2.7); ctx.stroke();
    for (const [spx, spy, ang] of [[-R * 0.64, -R * 0.6, -0.5], [-R * 0.44, -R * 0.64, -0.1]]) {
      ctx.save(); ctx.translate(spx, spy); ctx.rotate(ang);
      ctx.beginPath(); ctx.moveTo(-R * 0.07, R * 0.06); ctx.lineTo(0, -R * 0.32); ctx.lineTo(R * 0.07, R * 0.05); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'spkL', -R * 0.07, -R * 0.32, R * 0.07, R * 0.06, [0, '#fffbe8', 0.5, '#e2d4b4', 1, '#8a7a5a'], '#e2d4b4');
      ctx.fill(); ink(ctx, INKC, 1.8); ctx.restore();
    }

    // 躯干（矮壮桶胸：黑红板甲弧面 + 腹甲叠片 + 金铆钉 + 锁链斜带）
    ctx.beginPath();
    ctx.moveTo(-R * 0.5, -R * 0.5);
    ctx.quadraticCurveTo(-R * 0.68, -R * 0.16, -R * 0.5, R * 0.14);
    ctx.lineTo(R * 0.46, R * 0.16);
    ctx.quadraticCurveTo(R * 0.64, -R * 0.12, R * 0.5, -R * 0.48);
    ctx.quadraticCurveTo(R * 0.24, -R * 0.62, -R * 0.04, -R * 0.6);
    ctx.quadraticCurveTo(-R * 0.32, -R * 0.6, -R * 0.5, -R * 0.5);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'cuir', -R * 0.62, -R * 0.62, R * 0.56, R * 0.16, [0, '#ffb09a', 0.2, '#e06a5a', 0.46, '#a4342c', 0.72, '#641c18', 0.9, '#38100e', 1, '#1c0606'], '#8a2f28');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.5));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.85, -R * 0.66, -R * 0.64, R * 1.26, R * 0.84);
      ctx.fillStyle = 'rgba(14,4,4,.4)'; ctx.beginPath(); ctx.moveTo(R * 0.06, -R * 0.7); ctx.lineTo(R * 0.7, -R * 0.7); ctx.lineTo(R * 0.7, R * 0.3); ctx.lineTo(R * 0.1, R * 0.3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,236,214,.34)'; ctx.beginPath(); ctx.ellipse(-R * 0.22, -R * 0.34, R * 0.2, R * 0.1, -0.4, 0, TAU); ctx.fill();
      // 腹甲分节（3 道弧缝）
      for (const yy of [-R * 0.14, R * 0.02]) {
        ctx.strokeStyle = 'rgba(14,4,4,.72)'; ctx.lineWidth = Math.max(1.4, R * 0.04);
        ctx.beginPath(); ctx.moveTo(-R * 0.5, yy); ctx.quadraticCurveTo(0, yy + R * 0.09, R * 0.5, yy); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,180,150,.34)'; ctx.lineWidth = Math.max(1, R * 0.025);
        ctx.beginPath(); ctx.moveTo(-R * 0.42, yy + R * 0.06); ctx.quadraticCurveTo(0, yy + R * 0.13, R * 0.44, yy + R * 0.05); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(14,4,4,.36)'; ctx.beginPath(); ctx.ellipse(0, R * 0.2, R * 0.6, R * 0.12, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 金领环 + 铆钉列 + 斜跨锁链
    ctx.beginPath(); ctx.moveTo(-R * 0.4, -R * 0.5); ctx.quadraticCurveTo(0, -R * 0.64, R * 0.42, -R * 0.48);
    ctx.strokeStyle = '#3a2408'; ctx.lineWidth = Math.max(1.8, R * 0.08); ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.1, R * 0.045); ctx.stroke();
    if (!low) {
      ctx.strokeStyle = 'rgba(255,250,214,.85)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-R * 0.34, -R * 0.52); ctx.quadraticCurveTo(-R * 0.1, -R * 0.6, R * 0.08, -R * 0.58); ctx.stroke();
      for (const sgn of [-1, 1]) for (let k = 0; k < 2; k++) { pCirc(ctx, sgn * R * 0.36, -R * (0.38 - k * 0.16), R * 0.032); ctx.fillStyle = '#ffe08a'; ctx.fill(); ink(ctx, '#3a2408', 0.6); }
      // 锁链（3 环，斜跨胸口）
      for (let k = 0; k < 4; k++) {
        const cx = -R * 0.3 + k * R * 0.15, cy = -R * 0.36 + k * R * 0.1;
        pEll(ctx, cx, cy, R * 0.07, R * 0.05, 0.5, 0, 0);
        ctx.strokeStyle = '#3a2c14'; ctx.lineWidth = R * 0.045; ctx.stroke();
        ctx.strokeStyle = '#b8a070'; ctx.lineWidth = R * 0.022; ctx.stroke();
      }
    }
    // 腰带 + 金骷髅扣 + 侧挂战利品（小骷髅）
    pRr(ctx, -R * 0.48, R * 0.12, R * 0.96, R * 0.14, R * 0.05);
    ctx.fillStyle = F(ctx, low, K + 'belt', -R * 0.48, R * 0.12, R * 0.48, R * 0.26, [0, '#c08a40', 0.5, '#7a5018', 1, '#331e06'], '#7a5018');
    ctx.fill(); ink(ctx, '#1a0e04', 1.6);
    orb(ctx, low, K + 'buckle', R * 0.04, R * 0.19, R * 0.14, '#fff8d0', '#e2b552', '#8a5a14', '#3a2408', 1.7, 0.95);
    if (!low) { ctx.fillStyle = '#2a1c08'; pCirc(ctx, 0, R * 0.17, R * 0.04); ctx.fill(); pCirc(ctx, R * 0.085, R * 0.17, R * 0.04); ctx.fill(); ctx.fillRect(0, R * 0.21, R * 0.085, R * 0.028); }
    orb(ctx, low, K + 'trophy', R * 0.4, R * 0.3, R * 0.09, '#fffaf0', '#ded4b8', '#8a8066', '#1e1a0e', 1.3, 1.04);
    if (!low) { ctx.fillStyle = '#141810'; pCirc(ctx, R * 0.37, R * 0.29, R * 0.022); ctx.fill(); pCirc(ctx, R * 0.43, R * 0.29, R * 0.022); ctx.fill(); }

    // 头部（低陷铁盔 + 栅面罩 + 红眼 FACE_SPEC.breaker）
    const hx = R * 0.1, hy = -R * 0.62;
    // 面罩内脸
    pEll(ctx, hx + R * 0.02, hy + R * 0.04, R * 0.24, R * 0.22, 0.04, 0, 0);
    ctx.fillStyle = F(ctx, low, K + 'facein', hx - R * 0.22, hy - R * 0.18, hx + R * 0.26, hy + R * 0.26, [0, '#5c2a26', 0.5, '#331412', 1, '#140606'], '#331412');
    ctx.fill(); ink(ctx, INKC, 1.6);
    this._drawFace(ctx, hx + R * 0.02, hy + R * 0.04, R * 0.24, S, FACE_SPEC.breaker);
    if (!low) this._glowAt(ctx, '#ff5a3a', hx + R * 0.08, hy + R * 0.02, R * 0.32, 0.34 + 0.14 * wind);
    // 铁盔（半球 + 眉檐 + 金脊）
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.36, hy - R * 0.04);
    ctx.quadraticCurveTo(hx - R * 0.4, hy - R * 0.48, hx - R * 0.02, hy - R * 0.54);
    ctx.quadraticCurveTo(hx + R * 0.4, hy - R * 0.52, hx + R * 0.38, hy - R * 0.08);
    ctx.quadraticCurveTo(hx + R * 0.26, hy - R * 0.16, hx + R * 0.06, hy - R * 0.16);
    ctx.quadraticCurveTo(hx - R * 0.16, hy - R * 0.16, hx - R * 0.36, hy - R * 0.04);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'helm', hx - R * 0.4, hy - R * 0.54, hx + R * 0.4, hy - R * 0.02, [0, '#d9a494', 0.26, '#a03a30', 0.56, '#661e18', 0.82, '#38100e', 1, '#1a0606'], '#7a2620');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.3));

    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.85, hx - R * 0.42, hy - R * 0.56, R * 0.84, R * 0.56); ctx.fillStyle = 'rgba(14,4,4,.4)'; ctx.beginPath(); ctx.moveTo(hx + R * 0.1, hy - R * 0.6); ctx.lineTo(hx + R * 0.46, hy - R * 0.6); ctx.lineTo(hx + R * 0.46, hy); ctx.lineTo(hx + R * 0.14, hy); ctx.closePath(); ctx.fill(); spec(ctx, hx - R * 0.16, hy - R * 0.38, R * 0.14, R * 0.06, -0.4, 0.55); ctx.restore(); }
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.4, R * 0.055); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(hx - R * 0.26, hy - R * 0.36); ctx.quadraticCurveTo(hx, hy - R * 0.54, hx + R * 0.26, hy - R * 0.38); ctx.stroke();
    // 面罩铁栅（3 竖条 + 鼻梁条）
    for (const dx of [-0.14, 0.0, 0.14]) {
      pRr(ctx, hx + R * (0.06 + dx) - R * 0.035, hy - R * 0.06, R * 0.07, R * 0.36, R * 0.025);
      ctx.fillStyle = F(ctx, low, K + 'grille' + dx, 0, hy - R * 0.06, 0, hy + R * 0.3, [0, '#c9b49c', 0.5, '#8a6a52', 1, '#33201a'], '#8a6a52');
      ctx.fill(); ink(ctx, INKC, 1.3);
    }
    // 盔侧铆钉
    if (!low) for (const dx of [-0.3, -0.2, 0.3]) { pCirc(ctx, hx + R * dx, hy - R * 0.14, R * 0.03); ctx.fillStyle = '#ffe08a'; ctx.fill(); ink(ctx, '#3a2408', 0.7); }

    // 右肩甲（持槌侧：巨圆肩 + 金边 + 3 刺 + 铆钉）
    orb(ctx, low, K + 'paR', R * 0.56, -R * 0.42, R * 0.3, '#f08a7a', '#b0403a', '#521814', '#1a0606', 2.2, 0.9);
    if (!low) { ctx.save(); ctx.beginPath(); ctx.ellipse(R * 0.56, -R * 0.42, R * 0.3, R * 0.27, 0, 0, TAU); ctx.clip(); TEX(ctx, 'metal', 0.85, R * 0.26, -R * 0.68, R * 0.6, R * 0.54); ctx.fillStyle = 'rgba(14,4,4,.38)'; ctx.beginPath(); ctx.moveTo(R * 0.62, -R * 0.72); ctx.lineTo(R * 0.9, -R * 0.72); ctx.lineTo(R * 0.9, -R * 0.1); ctx.lineTo(R * 0.66, -R * 0.1); ctx.closePath(); ctx.fill(); spec(ctx, R * 0.46, -R * 0.54, R * 0.1, R * 0.05, -0.4, 0.5); ctx.restore(); }
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.4, R * 0.055); ctx.beginPath(); ctx.ellipse(R * 0.56, -R * 0.42, R * 0.24, R * 0.19, 0, 0.4, 2.7); ctx.stroke();
    for (const [spx, spy, ang] of [[R * 0.56, -R * 0.64, 0], [R * 0.76, -R * 0.54, 0.55], [R * 0.36, -R * 0.6, -0.45]]) {
      ctx.save(); ctx.translate(spx, spy); ctx.rotate(ang);
      ctx.beginPath(); ctx.moveTo(-R * 0.075, R * 0.06); ctx.lineTo(0, -R * 0.36); ctx.lineTo(R * 0.075, R * 0.05); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'spkR', -R * 0.075, -R * 0.36, R * 0.075, R * 0.06, [0, '#fffbe8', 0.5, '#e2d4b4', 1, '#8a7a5a'], '#e2d4b4');
      ctx.fill(); ink(ctx, INKC, 1.8); ctx.restore();
    }

    // 持槌臂 + 巨槌（蓄势举过头顶 → 砸落；槌头铁块 + 金箍 + 铆钉 + 撞角）
    ctx.save();
    ctx.translate(R * 0.52, -R * 0.34);
    ctx.rotate(-0.42 - wind * 1.0 + slam * 1.8);
    // 上臂
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(R * 0.34, -R * 0.16);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.32; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#8a2f28' : LG(ctx, K + 'armR', 0, -R * 0.32, R * 0.36, R * 0.02, [0, '#e0705c', 0.5, '#8a2f28', 1, '#3a1210']);
    ctx.lineWidth = R * 0.23; ctx.stroke();
    // 护手铁拳（握槌）
    orb(ctx, low, K + 'fistR', R * 0.4, -R * 0.2, R * 0.17, '#ffb49e', '#a03a30', '#4a1410', '#1a0606', 1.9);
    // 槌（柄沿 +Y 向上伸出）
    ctx.save();
    ctx.translate(R * 0.4, -R * 0.2);
    ctx.rotate(0.96);
    // 柄（粗木 + 金箍 2 + 皮缠）
    ctx.beginPath(); ctx.moveTo(-R * 0.5, 0); ctx.lineTo(R * 1.02, 0);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.19; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#6b4a2c' : LG(ctx, K + 'haft', 0, -R * 0.09, 0, R * 0.09, [0, '#c08a52', 0.45, '#7a522c', 1, '#301c0c']);
    ctx.lineWidth = R * 0.12; ctx.stroke();
    if (!low) {
      ctx.strokeStyle = 'rgba(40,22,8,.7)'; ctx.lineWidth = R * 0.05; ctx.lineCap = 'butt';
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(-R * 0.34 + k * R * 0.1, -R * 0.07); ctx.lineTo(-R * 0.28 + k * R * 0.1, R * 0.07); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(255,236,196,.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-R * 0.06, -R * 0.05); ctx.lineTo(R * 0.94, -R * 0.05); ctx.stroke();
    }
    // 槌头（巨型铁块：圆角方体 + 上下金箍 + 铆钉 + 撞角圆凸 + 高光/暗面）
    pRr(ctx, R * 0.58, -R * 0.4, R * 0.58, R * 0.8, R * 0.1);
    ctx.fillStyle = F(ctx, low, K + 'head', R * 0.58, -R * 0.4, R * 1.16, R * 0.4, [0, '#f2f7fc', 0.22, '#c2cedc', 0.5, '#808ea2', 0.76, '#48546a', 0.92, '#2a3444', 1, '#141c28'], '#8a98aa');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.3));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'metal', 0.9, R * 0.56, -R * 0.42, R * 0.62, R * 0.84);
      // 顶面受光 / 底面背光 / 右侧暗
      ctx.fillStyle = 'rgba(255,252,242,.45)'; ctx.fillRect(R * 0.58, -R * 0.38, R * 0.56, R * 0.1);
      ctx.fillStyle = 'rgba(12,16,26,.45)'; ctx.fillRect(R * 0.58, R * 0.26, R * 0.58, R * 0.14);
      ctx.fillStyle = 'rgba(12,16,26,.32)'; ctx.fillRect(R * 0.92, -R * 0.4, R * 0.26, R * 0.8);
      ctx.restore();
      // 金箍（上下 2 道横带）
      for (const gy of [-R * 0.24, R * 0.18]) {
        pRr(ctx, R * 0.56, gy, R * 0.62, R * 0.12, R * 0.03);
        ctx.fillStyle = F(ctx, low, K + 'gband', 0, gy, 0, gy + R * 0.12, [0, '#fff6c0', 0.45, '#e2b552', 1, '#7a4c10'], '#e2b552');
        ctx.fill(); ink(ctx, '#3a2408', 1.6);
      }
      // 铆钉（两排）+ 撞角（前端金凸）
      for (const gy of [-R * 0.06, R * 0.08]) for (let k = 0; k < 3; k++) { pCirc(ctx, R * (0.7 + k * 0.14), gy, R * 0.035); ctx.fillStyle = '#f4f8ff'; ctx.fill(); ink(ctx, '#10161f', 0.7); }
      orb(ctx, low, K + 'ram', R * 1.14, 0, R * 0.14, '#fff8d0', '#e2b552', '#8a5a14', '#3a2408', 1.7);
      if (!low) spec(ctx, R * 1.1, -R * 0.03, R * 0.05, R * 0.03, -0.4, 0.8);
      // 旧战损：裂纹 + 缺口
      ctx.strokeStyle = 'rgba(14,18,28,.7)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(R * 0.72, -R * 0.34); ctx.lineTo(R * 0.8, -R * 0.2); ctx.lineTo(R * 0.74, -R * 0.1); ctx.stroke();
    }
    ctx.restore();
    ctx.restore();
    ctx.restore();
  }

  // ---- 缚魂巨像（Boss：苔石图腾 + 骨面具 + 胸口缚魂核 + 锁链 + 符文浮石）----
  _eIdol(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'idl:';
    const INKC = '#161c10';
    const cry = S.cryK || 0;
    const wind = S.wind || 0;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.0 + S.id);
    const heat = 0.5 + 0.25 * pulse + 0.4 * wind + 0.45 * cry;
    const ST = ['#f2f8e2', '#c6d4a6', '#8fa272', '#5c6e48', '#2e3a24'];
    ctx.save();
    ctx.translate(0, Math.abs(Math.sin(ph)) * -R * 0.025 * mo);

    // 影子石座（底层石台）
    pRr(ctx, -R * 0.72, R * 0.66, R * 1.44, R * 0.24, R * 0.07);
    ctx.fillStyle = F(ctx, low, K + 'plinth', -R * 0.72, R * 0.66, R * 0.72, R * 0.9, [0, ST[1], 0.4, ST[2], 0.8, ST[3], 1, ST[4]], ST[2]);
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.9, -R * 0.74, R * 0.64, R * 1.48, R * 0.28); ctx.fillStyle = 'rgba(14,20,10,.4)'; ctx.fillRect(-R * 0.72, R * 0.84, R * 1.44, R * 0.08); ctx.restore(); }
    ink(ctx, INKC, 2.4);
    // 石台苔藓 + 小蘑菇（故事）
    if (!low) {
      ctx.fillStyle = 'rgba(104,142,64,.8)'; ctx.beginPath(); ctx.ellipse(-R * 0.5, R * 0.76, R * 0.18, R * 0.07, -0.1, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(R * 0.56, R * 0.82, R * 0.14, R * 0.06, 0.1, 0, TAU); ctx.fill();
      for (const [mx, ms] of [[-R * 0.62, 0.9], [-R * 0.54, 0.7]]) {
        ctx.fillStyle = '#e8e0c8'; ctx.fillRect(mx - R * 0.02, R * 0.66, R * 0.04 * ms, R * 0.08);
        pEll(ctx, mx, R * 0.66, R * 0.08 * ms, R * 0.05 * ms, 0, 0, 0); ctx.fillStyle = '#c0503a'; ctx.fill(); ink(ctx, '#3a120c', 1.1);
      }
    }

    // 下段刻纹石身（梯形巨石 + 错缝 + 符文发光 + 裂纹 + 苔）
    ctx.beginPath();
    ctx.moveTo(-R * 0.46, R * 0.68);
    ctx.quadraticCurveTo(-R * 0.5, R * 0.3, -R * 0.46, R * 0.06);
    ctx.lineTo(R * 0.46, R * 0.06);
    ctx.quadraticCurveTo(R * 0.5, R * 0.3, R * 0.46, R * 0.68);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'body', -R * 0.5, R * 0.06, R * 0.5, R * 0.68, [0, ST[0], 0.22, ST[1], 0.5, ST[2], 0.76, ST[3], 1, ST[4]], ST[2]);
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.7));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'brick', 0.9, -R * 0.52, R * 0.04, R * 1.04, R * 0.68);
      TEX(ctx, 'hatch', 0.48, R * 0.06, R * 0.04, R * 0.48, R * 0.68);
      // 右侧背光 + 底暗
      ctx.fillStyle = 'rgba(12,18,8,.38)'; ctx.beginPath(); ctx.moveTo(R * 0.12, R * 0.04); ctx.lineTo(R * 0.56, R * 0.04); ctx.lineTo(R * 0.56, R * 0.72); ctx.lineTo(R * 0.16, R * 0.72); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(12,18,8,.34)'; ctx.fillRect(-R * 0.56, R * 0.56, R * 1.1, R * 0.14);
      // 受光竖带
      ctx.fillStyle = 'rgba(255,255,230,.24)'; ctx.fillRect(-R * 0.44, R * 0.08, R * 0.12, R * 0.58);
      // 符文刻纹（左右两列绿色发光）
      ctx.strokeStyle = 'rgba(150,235,140,' + Math.min(1, 0.55 + 0.35 * heat).toFixed(2) + ')'; ctx.lineWidth = Math.max(1.8, R * 0.05); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const sgn of [-1, 1]) {
        const bx = sgn * R * 0.24;
        ctx.beginPath();
        ctx.moveTo(bx - R * 0.07, R * 0.2); ctx.lineTo(bx + R * 0.05, R * 0.26); ctx.lineTo(bx - R * 0.05, R * 0.34); ctx.lineTo(bx + R * 0.07, R * 0.4);
        ctx.moveTo(bx - R * 0.06, R * 0.46); ctx.lineTo(bx + R * 0.06, R * 0.48); ctx.moveTo(bx, R * 0.4); ctx.lineTo(bx, R * 0.54);
        ctx.stroke();
      }
      // 裂纹 + 苔斑
      ctx.strokeStyle = 'rgba(16,22,10,.7)'; ctx.lineWidth = Math.max(1.2, R * 0.035);
      ctx.beginPath(); ctx.moveTo(-R * 0.44, R * 0.5); ctx.lineTo(-R * 0.3, R * 0.56); ctx.lineTo(-R * 0.34, R * 0.66); ctx.stroke();
      ctx.fillStyle = 'rgba(100,138,62,.78)'; ctx.beginPath(); ctx.ellipse(-R * 0.4, R * 0.66, R * 0.14, R * 0.07, 0.1, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(R * 0.36, R * 0.14, R * 0.12, R * 0.08, -0.2, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(150,186,96,.5)'; ctx.beginPath(); ctx.ellipse(-R * 0.43, R * 0.62, R * 0.07, R * 0.035, 0.1, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 受光边缘
    if (!low) { ctx.strokeStyle = 'rgba(255,255,236,.65)'; ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-R * 0.44, R * 0.62); ctx.quadraticCurveTo(-R * 0.47, R * 0.3, -R * 0.44, R * 0.1); ctx.stroke(); }

    // 石臂（两侧短粗雕臂 + 巨拳，压住下段两侧）
    for (const sgn of [-1, 1]) {
      ctx.save();
      ctx.translate(sgn * R * 0.52, -R * 0.02);
      ctx.rotate(sgn * (0.12 + wind * 0.2));
      pRr(ctx, -R * 0.14, -R * 0.16, R * 0.28, R * 0.46, R * 0.08);
      ctx.fillStyle = F(ctx, low, K + 'arm' + sgn, sgn * R * 0.14, -R * 0.16, sgn * R * 0.14 + R * 0.28 * -sgn, R * 0.3, sgn < 0 ? [0, ST[0], 0.3, ST[1], 0.68, ST[2], 1, ST[3]] : [0, ST[1], 0.4, ST[2], 0.8, ST[3], 1, ST[4]], ST[2]);
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'rock', 0.95, -R * 0.16, -R * 0.18, R * 0.32, R * 0.5); ctx.fillStyle = 'rgba(12,18,8,.36)'; ctx.fillRect(sgn < 0 ? R * 0.02 : -R * 0.14, -R * 0.16, R * 0.12, R * 0.5); ctx.restore(); }
      ink(ctx, INKC, 2.4);
      // 刻环（腕部金箍藤）
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = Math.max(1.2, R * 0.035);
      ctx.beginPath(); ctx.moveTo(-R * 0.13, R * 0.1); ctx.lineTo(R * 0.13, R * 0.1); ctx.stroke();
      // 巨拳（扁石球 + 指缝 + 苔）
      orb(ctx, low, K + 'fist' + sgn, 0, R * 0.4, R * 0.2, sgn < 0 ? '#f2f8e2' : '#b8c898', sgn < 0 ? '#b8c898' : '#84966a', '#3e4c30', INKC, 2.2, 0.9);
      if (!low) {
        ctx.save(); ctx.beginPath(); ctx.ellipse(0, R * 0.4, R * 0.2, R * 0.18, 0, 0, TAU); ctx.clip(); TEX(ctx, 'rock', 0.95, -R * 0.22, R * 0.2, R * 0.44, R * 0.4);
        ctx.strokeStyle = 'rgba(14,20,10,.7)'; ctx.lineWidth = 1.6; for (const dx of [-0.08, 0.03, 0.12]) { ctx.beginPath(); ctx.moveTo(R * dx, R * 0.32); ctx.lineTo(R * dx, R * 0.48); ctx.stroke(); }
        ctx.restore();
        ctx.fillStyle = 'rgba(100,138,62,.7)'; ctx.beginPath(); ctx.ellipse(-sgn * R * 0.08, R * 0.28, R * 0.09, R * 0.04, 0, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }

    // 胸口缚魂龛（拱形石龛 + 暗腔 + 缚魂核 + 锁链 4 道）
    const nx = 0, ny = R * 0.36;
    ctx.beginPath();
    ctx.moveTo(nx - R * 0.2, ny + R * 0.24); ctx.lineTo(nx - R * 0.2, ny - R * 0.06);
    ctx.quadraticCurveTo(nx - R * 0.2, ny - R * 0.26, nx, ny - R * 0.26);
    ctx.quadraticCurveTo(nx + R * 0.2, ny - R * 0.26, nx + R * 0.2, ny - R * 0.06);
    ctx.lineTo(nx + R * 0.2, ny + R * 0.24); ctx.closePath();
    ctx.fillStyle = '#0c120a'; ctx.fill(); ink(ctx, '#080c06', 2);
    if (!low) {
      this._glowAt(ctx, '#8fe08a', nx, ny, R * (0.62 + 0.14 * pulse), 0.5 + 0.3 * heat);
      // 魂核（绿白球 + 内部旋流 + 瞳纹）
      pCirc(ctx, nx, ny, R * 0.14);
      ctx.fillStyle = RG(ctx, K + 'soul', nx - R * 0.03, ny - R * 0.04, R * 0.02, R * 0.18, [0, '#ffffff', 0.3, '#d8ffcc', 0.6, '#7ee07e', 0.88, '#2f8a4a', 1, 'rgba(20,60,30,0)']);
      ctx.fill();
      ctx.strokeStyle = 'rgba(30,80,40,.6)'; ctx.lineWidth = Math.max(1.2, R * 0.03); ctx.lineCap = 'round';
      for (let k = 0; k < 2; k++) { const a0 = t * 1.6 + k * Math.PI + S.id; ctx.beginPath(); ctx.arc(nx, ny, R * 0.08, a0, a0 + 1.4); ctx.stroke(); }
      pCirc(ctx, nx - R * 0.04, ny - R * 0.05, R * 0.035); ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fill();
    }
    // T31 参考[牢笼灯幽灵·图鉴]：龛口铁栅（4 竖栅 + 上下铁箍，缚魂核罩成提灯笼）
    ctx.strokeStyle = 'rgba(14,20,10,.92)'; ctx.lineWidth = Math.max(1.8, R * 0.045); ctx.lineCap = 'round';
    for (const bx of [-0.13, -0.045, 0.045, 0.13]) {
      ctx.beginPath(); ctx.moveTo(nx + R * bx, ny + R * 0.24); ctx.lineTo(nx + R * bx, ny - R * 0.15); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(nx - R * 0.2, ny - R * 0.02); ctx.quadraticCurveTo(nx, ny - R * 0.08, nx + R * 0.2, ny - R * 0.02); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(nx - R * 0.2, ny + R * 0.14); ctx.quadraticCurveTo(nx, ny + R * 0.2, nx + R * 0.2, ny + R * 0.14); ctx.stroke();
    // 锁链（4 条自龛缘拉向四角锚点；静中微颤）
    const chain = (x0, y0, x1, y1) => {
      const n = 5;
      for (let k = 0; k < n; k++) {
        const u = (k + 0.5) / n;
        const px = x0 + (x1 - x0) * u + Math.sin(t * 2 + k + S.id) * R * 0.008, py = y0 + (y1 - y0) * u + Math.cos(t * 2.2 + k) * R * 0.01;
        ctx.save(); ctx.translate(px, py); ctx.rotate(Math.atan2(y1 - y0, x1 - x0) + (k % 2 ? 0.5 : -0.5));
        pEll(ctx, 0, 0, R * 0.05, R * 0.032, 0, 0, 0);
        ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.04; ctx.stroke();
        ctx.strokeStyle = low ? '#b8a070' : (heat > 0.85 ? '#ffe9a6' : '#c2aa78'); ctx.lineWidth = R * 0.02; ctx.stroke();
        ctx.restore();
      }
    };
    chain(nx - R * 0.16, ny - R * 0.12, nx - R * 0.44, ny - R * 0.26);
    chain(nx + R * 0.16, ny - R * 0.12, nx + R * 0.44, ny - R * 0.26);
    chain(nx - R * 0.16, ny + R * 0.14, nx - R * 0.44, ny + R * 0.26);
    chain(nx + R * 0.16, ny + R * 0.14, nx + R * 0.44, ny + R * 0.26);
    // 锚点金钉
    for (const [ax, ay] of [[-0.44, -0.26], [0.44, -0.26], [-0.44, 0.26], [0.44, 0.26]]) orb(ctx, low, K + 'anch' + ax + ay, nx + R * ax * 1.02, ny + R * ay, R * 0.06, '#fff8d0', '#ffd54f', '#8a5a14', '#3a2408', 1.2);

    // 上段头块（骨面具巨石：宽额巨脸 + 绿眼 + 獠牙口 + 裂纹；cryK 张口增辉）
    const hy = -R * 0.34;
    // T31 参考[鹿角骨面图腾·图鉴]：头顶枯木鹿角（主干 + 内外分叉）与角挂绿魂提灯
    ctx.save();
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sgn * R * 0.24, hy - R * 0.34);
      ctx.quadraticCurveTo(sgn * R * 0.46, hy - R * 0.52, sgn * R * 0.48, hy - R * 0.8);
      ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.115; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = low ? '#b8a480' : '#cdb98c'; ctx.lineWidth = R * 0.07; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sgn * R * 0.42, hy - R * 0.56);
      ctx.quadraticCurveTo(sgn * R * 0.62, hy - R * 0.6, sgn * R * 0.68, hy - R * 0.76);
      ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.095; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = low ? '#b8a480' : '#cdb98c'; ctx.lineWidth = R * 0.055; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sgn * R * 0.32, hy - R * 0.46);
      ctx.quadraticCurveTo(sgn * R * 0.2, hy - R * 0.6, sgn * R * 0.22, hy - R * 0.76);
      ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.09; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = low ? '#b8a480' : '#cdb98c'; ctx.lineWidth = R * 0.05; ctx.stroke();
      if (!low) {
        ctx.strokeStyle = 'rgba(30,24,12,.55)'; ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.moveTo(sgn * R * 0.36, hy - R * 0.5); ctx.lineTo(sgn * R * 0.4, hy - R * 0.56); ctx.stroke();
      }
    }
    if (!low) {
      for (const [lx, ly] of [[-0.66, -0.74], [0.64, -0.72]]) {
        const sw2 = Math.sin(t * 2 + lx * 5 + S.id) * 0.12;
        ctx.save(); ctx.translate(R * lx, hy + R * ly); ctx.rotate(sw2);
        ctx.strokeStyle = '#2a2014'; ctx.lineWidth = Math.max(1.4, R * 0.028); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, R * 0.1); ctx.stroke();
        this._glowAt(ctx, '#8fe08a', 0, R * 0.19, R * 0.3, 0.5 + 0.2 * heat);
        pRr(ctx, -R * 0.08, R * 0.1, R * 0.16, R * 0.19, R * 0.035);
        ctx.fillStyle = '#241a10'; ctx.fill(); ink(ctx, '#120c08', 1.5);
        pRr(ctx, -R * 0.052, R * 0.135, R * 0.104, R * 0.12, R * 0.025);
        ctx.fillStyle = 'rgba(200,255,176,' + Math.min(1, 0.72 + 0.25 * heat).toFixed(2) + ')'; ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(-R * 0.54, hy + R * 0.34);
    ctx.quadraticCurveTo(-R * 0.6, hy - R * 0.1, -R * 0.46, hy - R * 0.34);
    ctx.quadraticCurveTo(-R * 0.2, hy - R * 0.52, R * 0.04, hy - R * 0.5);
    ctx.quadraticCurveTo(R * 0.4, hy - R * 0.48, R * 0.5, hy - R * 0.28);
    ctx.quadraticCurveTo(R * 0.6, hy - R * 0.02, R * 0.52, hy + R * 0.34);
    ctx.quadraticCurveTo(0, hy + R * 0.44, -R * 0.54, hy + R * 0.34);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'head', -R * 0.56, hy - R * 0.52, R * 0.56, hy + R * 0.4, [0, ST[0], 0.2, ST[1], 0.48, ST[2], 0.76, ST[3], 0.92, lit(ST[4], -0.2), 1, '#1a2214'], ST[2]);
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.8));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'rock', 1, -R * 0.6, hy - R * 0.52, R * 1.2, R * 0.96);
      TEX(ctx, 'hatch', 0.48, R * 0.14, hy - R * 0.52, R * 0.46, R * 0.96);
      // 右侧背光 + 左上受光
      ctx.fillStyle = 'rgba(10,16,8,.4)'; ctx.beginPath(); ctx.moveTo(R * 0.16, hy - R * 0.6); ctx.lineTo(R * 0.7, hy - R * 0.6); ctx.lineTo(R * 0.7, hy + R * 0.5); ctx.lineTo(R * 0.2, hy + R * 0.5); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,236,.3)'; ctx.beginPath(); ctx.ellipse(-R * 0.3, hy - R * 0.24, R * 0.2, R * 0.1, -0.3, 0, TAU); ctx.fill();
      // 底部暗带
      ctx.fillStyle = 'rgba(10,16,8,.34)'; ctx.fillRect(-R * 0.6, hy + R * 0.26, R * 1.2, R * 0.16);
      // 苔斑（顶部 + 左颞）
      ctx.fillStyle = 'rgba(100,138,62,.8)'; ctx.beginPath(); ctx.ellipse(-R * 0.24, hy - R * 0.42, R * 0.22, R * 0.08, -0.1, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-R * 0.48, hy - R * 0.1, R * 0.1, R * 0.16, 0.15, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(150,186,96,.55)'; ctx.beginPath(); ctx.ellipse(-R * 0.26, hy - R * 0.45, R * 0.12, R * 0.04, -0.1, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 眉檐（石雕厚眉：内压怒相）
    ctx.beginPath();
    ctx.moveTo(-R * 0.44, hy - R * 0.12); ctx.quadraticCurveTo(-R * 0.16, hy - R * 0.26, -R * 0.04, hy - R * 0.04);
    ctx.lineTo(R * 0.04, hy - R * 0.04); ctx.quadraticCurveTo(R * 0.2, hy - R * 0.26, R * 0.44, hy - R * 0.1);
    ctx.lineTo(R * 0.4, hy + R * 0.02); ctx.quadraticCurveTo(R * 0.16, hy - R * 0.08, R * 0.02, hy + R * 0.1);
    ctx.quadraticCurveTo(-R * 0.16, hy - R * 0.08, -R * 0.4, hy + R * 0.04); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'brow', -R * 0.44, hy - R * 0.26, R * 0.44, hy + R * 0.1, [0, '#f6fbe8', 0.4, ST[1], 0.78, ST[2], 1, ST[3]], ST[1]);
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'rock', 0.9, -R * 0.46, hy - R * 0.28, R * 0.92, R * 0.4); ctx.restore(); }
    ink(ctx, INKC, 2.3);
    // 眼窝（深穴 + 绿魂火眼 + 光晕）
    for (const sgn of [-1, 1]) {
      const ex = sgn * R * 0.21, ey = hy + R * 0.08;
      pEll(ctx, ex, ey, R * 0.14, R * 0.1, sgn * 0.16, 0, 0);
      ctx.fillStyle = '#0c120a'; ctx.fill(); ink(ctx, '#080c06', 1.8);
      if (!low) {
        this._glowAt(ctx, '#8fe08a', ex, ey + R * 0.01, R * (0.34 + 0.12 * pulse), 0.55 + 0.3 * heat);
        pEll(ctx, ex, ey + R * 0.01, R * 0.075, R * 0.055, 0, 0, 0);
        ctx.fillStyle = RG(ctx, K + 'eye' + sgn, 0, 0, 0, R * 0.1, [0, '#f6fff0', 0.45, '#a8f090', 1, '#2f8a4a']);
        ctx.fill();
        pCirc(ctx, ex - R * 0.02, ey - R * 0.012, R * 0.02); ctx.fillStyle = '#fff'; ctx.fill();
      }
    }
    // 鼻梁石棱
    ctx.beginPath(); ctx.moveTo(0, hy - R * 0.04); ctx.lineTo(-R * 0.05, hy + R * 0.14); ctx.lineTo(R * 0.05, hy + R * 0.14); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'nose', -R * 0.05, hy - R * 0.04, R * 0.05, hy + R * 0.14, [0, ST[1], 0.5, ST[2], 1, ST[3]], ST[2]);
    ctx.fill(); ink(ctx, INKC, 1.7);
    // 巨口（石雕獠牙口：cryK 张口 + 内透绿光）
    const mopen = 0.1 + cry * 0.22 + wind * 0.06;
    ctx.beginPath();
    ctx.moveTo(-R * 0.32, hy + R * 0.2);
    ctx.quadraticCurveTo(0, hy + R * 0.14, R * 0.32, hy + R * 0.2);
    ctx.quadraticCurveTo(R * 0.24, hy + R * (0.3 + mopen), 0, hy + R * (0.34 + mopen));
    ctx.quadraticCurveTo(-R * 0.24, hy + R * (0.3 + mopen), -R * 0.32, hy + R * 0.2); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'maw', -R * 0.32, hy + R * 0.16, R * 0.32, hy + R * 0.6, [0, '#1c2c1a', 0.5, '#0e180c', 1, '#050a05'], '#0e180c');
    ctx.fill(); ink(ctx, '#080c06', 2.1);
    if (!low) {
      this._glowAt(ctx, '#7ee07e', 0, hy + R * (0.26 + mopen * 0.4), R * (0.34 + 0.2 * cry), 0.4 + 0.35 * heat);
      // 石牙（上 4 下 3，犬牙交错）
      for (let k = 0; k < 4; k++) {
        const tx = -R * 0.24 + k * R * 0.16;
        ctx.beginPath(); ctx.moveTo(tx - R * 0.07, hy + R * 0.19); ctx.lineTo(tx + R * 0.07, hy + R * 0.19); ctx.lineTo(tx, hy + R * (0.3 + (k === 0 || k === 3 ? 0.03 : 0)));
        ctx.fillStyle = F(ctx, low, K + 'toothU' + k, -R * 0.07, hy + R * 0.19, R * 0.07, hy + R * 0.32, [0, '#fffbe8', 0.5, '#e2d8b8', 1, '#8a8060'], '#e2d8b8');
        ctx.fill(); ink(ctx, '#2e2a1a', 1.2);
      }
      for (let k = 0; k < 3; k++) {
        const tx = -R * 0.17 + k * R * 0.17;
        ctx.beginPath(); ctx.moveTo(tx - R * 0.065, hy + R * (0.34 + mopen)); ctx.lineTo(tx + R * 0.065, hy + R * (0.34 + mopen)); ctx.lineTo(tx, hy + R * (0.22 + mopen * 0.4));
        ctx.fillStyle = '#d8ceb0'; ctx.fill(); ink(ctx, '#2e2a1a', 1.2);
      }
    }
    // 额心缚魂印（金环 + 绿点）
    orb(ctx, low, K + 'seal', 0, hy - R * 0.28, R * 0.08, '#fff8d0', '#ffd54f', '#8a5a14', '#3a2408', 1.5, 1);
    if (!low) { pCirc(ctx, 0, hy - R * 0.28, R * 0.035); ctx.fillStyle = '#a8f090'; ctx.fill(); }
    // 裂纹（故事：右颞断纹 + 缺角）
    if (!low) {
      ctx.strokeStyle = 'rgba(14,20,10,.75)'; ctx.lineWidth = Math.max(1.4, R * 0.035); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(R * 0.44, hy - R * 0.24); ctx.lineTo(R * 0.32, hy - R * 0.08); ctx.lineTo(R * 0.4, hy + R * 0.06); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-R * 0.5, hy + R * 0.16); ctx.lineTo(-R * 0.38, hy + R * 0.22); ctx.stroke();
    }

    // 藤蔓缠绕（自石台绕上左臂/头块，带叶）
    if (!low) {
      ctx.strokeStyle = '#3e5c28'; ctx.lineWidth = Math.max(2, R * 0.05); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.66, R * 0.56); ctx.quadraticCurveTo(-R * 0.78, R * 0.2, -R * 0.56, -R * 0.06); ctx.quadraticCurveTo(-R * 0.42, -R * 0.24, -R * 0.5, -R * 0.44); ctx.stroke();
      ctx.strokeStyle = '#5c8a3e'; ctx.lineWidth = Math.max(1.2, R * 0.028); ctx.stroke();
      for (const [lx, ly, lr] of [[-0.72, 0.34, 0.6], [-0.68, 0.06, -0.4], [-0.52, -0.2, 0.5], [-0.56, -0.44, -0.3]]) {
        pEll(ctx, R * lx, R * ly, R * 0.085, R * 0.045, lr, 0, 0); ctx.fillStyle = '#6a9a44'; ctx.fill(); ink(ctx, '#1e3214', 1.1);
      }
    }

    // 符文浮石（3 枚小石碑绕体缓旋；发光绿纹）
    if (!low && !S.low) {
      for (let k = 0; k < 3; k++) {
        const a = t * 0.7 + k * TAU / 3 + S.id;
        const px = R * Math.cos(a) * 0.78, py = -R * 0.06 + Math.sin(a) * R * 0.16;
        ctx.save(); ctx.translate(px, py); ctx.rotate(Math.sin(a) * 0.3);
        pPoly(ctx, [0, -R * 0.11, R * 0.07, -R * 0.03, R * 0.05, R * 0.09, -R * 0.05, R * 0.09, -R * 0.07, -R * 0.03]);
        ctx.fillStyle = F(ctx, low, K + 'rune' + k, 0, -R * 0.11, 0, R * 0.09, [0, ST[1], 0.5, ST[2], 1, ST[3]], ST[2]);
        ctx.fill(); ink(ctx, INKC, 1.6);
        ctx.strokeStyle = 'rgba(150,235,140,.9)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(-R * 0.025, -R * 0.05); ctx.lineTo(R * 0.025, 0); ctx.lineTo(-R * 0.02, R * 0.05); ctx.stroke();
        ctx.restore();
      }
    }
    // 震击环（ringK）
    if ((S.ringK || 0) > 0.05 && !low) {
      const pa = ctx.globalAlpha; const rk = S.ringK;
      ctx.globalAlpha = pa * rk * 0.6; ctx.strokeStyle = '#a8f090'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(0, R * 0.1, R * (1.0 + (1 - rk) * 1.3), R * (0.4 + (1 - rk) * 0.5), 0, 0, TAU); ctx.stroke();
      ctx.globalAlpha = pa;
    }
    ctx.restore();
  }

  // ---- 缚魂残像（Idol 分裂体：断柱残面 + 飘浮碎石 + 魂尾；幽绿鬼火）----
  _eIdolEcho(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'idE:';
    const INKC = '#141a10';
    const ST = ['#e6f0d4', '#b2c296', '#7d8f63', '#4a5a3a', '#283420'];
    const hover = Math.sin(t * 2.6 + S.id) * R * 0.07 * mo;
    ctx.save();
    ctx.translate(0, -hover - R * 0.06);

    // 魂尾（半透明绿焰拖尾：3 缕上扬火舌 + 光晕）
    if (!low) {
      this._glowAt(ctx, '#7ee07e', 0, R * 0.5, R * 0.9, 0.4 + 0.08 * Math.sin(t * 4 + S.id));
      for (let k = -1; k <= 1; k++) {
        const fl = Math.sin(t * 6 + k * 1.4 + S.id) * R * 0.1 * mo;
        ctx.beginPath();
        ctx.moveTo(k * R * 0.16 - R * 0.08, R * 0.66);
        ctx.quadraticCurveTo(k * R * 0.2 - R * 0.16 + fl, R * 0.9, k * R * 0.14 + fl * 1.4, R * 1.14 + Math.abs(k) * R * 0.06);
        ctx.quadraticCurveTo(k * R * 0.2 + R * 0.14 + fl, R * 0.88, k * R * 0.16 + R * 0.08, R * 0.66);
        ctx.closePath();
        ctx.fillStyle = RG(ctx, K + 'tail' + k, 0, R * 0.9, R * 0.02, R * 0.3, [0, 'rgba(220,255,200,.85)', 0.45, 'rgba(126,224,126,.6)', 1, 'rgba(60,160,80,0)']);
        ctx.fill();
      }
    }

    // 下段残柱（梯形断柱 + 断口锯齿 + 刻纹 + 裂纹 + 苔）
    ctx.beginPath();
    ctx.moveTo(-R * 0.4, R * 0.64);
    ctx.quadraticCurveTo(-R * 0.46, R * 0.42, -R * 0.4, R * 0.28);
    ctx.lineTo(-R * 0.28, R * 0.18); ctx.lineTo(-R * 0.14, R * 0.3); ctx.lineTo(R * 0.02, R * 0.16); ctx.lineTo(R * 0.18, R * 0.3); ctx.lineTo(R * 0.32, R * 0.2); ctx.lineTo(R * 0.42, R * 0.3);
    ctx.quadraticCurveTo(R * 0.46, R * 0.44, R * 0.4, R * 0.64);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'stump', -R * 0.44, R * 0.14, R * 0.44, R * 0.66, [0, ST[0], 0.24, ST[1], 0.52, ST[2], 0.78, ST[3], 1, ST[4]], ST[2]);
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.3));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'brick', 0.9, -R * 0.46, R * 0.12, R * 0.92, R * 0.56);
      TEX(ctx, 'moss', 0.7, -R * 0.46, R * 0.12, R * 0.92, R * 0.56);
      ctx.fillStyle = 'rgba(10,16,8,.4)'; ctx.beginPath(); ctx.moveTo(R * 0.1, R * 0.1); ctx.lineTo(R * 0.5, R * 0.1); ctx.lineTo(R * 0.5, R * 0.7); ctx.lineTo(R * 0.14, R * 0.7); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,236,.26)'; ctx.fillRect(-R * 0.38, R * 0.3, R * 0.1, R * 0.32);
      ctx.restore();
    }
    // 断口高光 + 刻纹绿光
    if (!low) {
      ctx.strokeStyle = 'rgba(150,235,140,.85)'; ctx.lineWidth = Math.max(1.4, R * 0.045); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.2, R * 0.42); ctx.lineTo(-R * 0.08, R * 0.48); ctx.lineTo(-R * 0.18, R * 0.56); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(R * 0.14, R * 0.4); ctx.lineTo(R * 0.24, R * 0.44); ctx.moveTo(R * 0.19, R * 0.34); ctx.lineTo(R * 0.19, R * 0.52); ctx.stroke();
      // 断口顶面微光
      this._glowAt(ctx, '#8fe08a', 0, R * 0.26, R * 0.5, 0.35 + 0.1 * Math.sin(t * 3 + S.id));
    }

    // 上段悬浮面具块（倾斜 + 浮动 + 裂纹 + 缺角）
    const my = -R * 0.44 + Math.sin(t * 2.2 + 1 + S.id) * R * 0.05 * mo;
    ctx.save();
    ctx.translate(R * 0.02, my);
    ctx.rotate(-0.09 + Math.sin(t * 1.7 + S.id) * 0.03 * mo);
    // T31 参考[鹿角图腾残片]：面具左上的残断鹿角（仅余一叉，断口焦黑）
    ctx.save();
    ctx.rotate(-0.16);
    ctx.beginPath();
    ctx.moveTo(-R * 0.26, -R * 0.24);
    ctx.quadraticCurveTo(-R * 0.46, -R * 0.44, -R * 0.42, -R * 0.74);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.1; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#b8a480' : '#c8b488'; ctx.lineWidth = R * 0.06; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-R * 0.4, -R * 0.48);
    ctx.quadraticCurveTo(-R * 0.56, -R * 0.54, -R * 0.62, -R * 0.66);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.08; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#b8a480' : '#c8b488'; ctx.lineWidth = R * 0.045; ctx.stroke();
    ctx.restore();
    // 面具石（不规则：右上缺角）
    ctx.beginPath();
    ctx.moveTo(-R * 0.46, R * 0.28);
    ctx.quadraticCurveTo(-R * 0.52, -R * 0.08, -R * 0.36, -R * 0.3);
    ctx.lineTo(-R * 0.1, -R * 0.42); ctx.lineTo(R * 0.12, -R * 0.36); ctx.lineTo(R * 0.22, -R * 0.22); ctx.lineTo(R * 0.42, -R * 0.24); ctx.lineTo(R * 0.48, R * 0.04);
    ctx.quadraticCurveTo(R * 0.46, R * 0.3, R * 0.26, R * 0.36);
    ctx.quadraticCurveTo(-R * 0.1, R * 0.42, -R * 0.4, R * 0.34);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'mask', -R * 0.46, -R * 0.4, R * 0.46, R * 0.4, [0, ST[0], 0.22, ST[1], 0.5, ST[2], 0.78, ST[3], 1, ST[4]], ST[2]);
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.5));
    if (!low) {
      ctx.save(); ctx.clip(); TEX(ctx, 'rock', 1, -R * 0.5, -R * 0.44, R * 1.0, R * 0.88);
      TEX(ctx, 'hatch', 0.48, R * 0.06, -R * 0.44, R * 0.46, R * 0.88);
      ctx.fillStyle = 'rgba(10,16,8,.4)'; ctx.beginPath(); ctx.moveTo(R * 0.14, -R * 0.48); ctx.lineTo(R * 0.56, -R * 0.48); ctx.lineTo(R * 0.56, R * 0.48); ctx.lineTo(R * 0.18, R * 0.48); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,236,.28)'; ctx.beginPath(); ctx.ellipse(-R * 0.26, -R * 0.2, R * 0.16, R * 0.08, -0.3, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(100,138,62,.8)'; ctx.beginPath(); ctx.ellipse(-R * 0.2, -R * 0.36, R * 0.18, R * 0.06, -0.1, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 眉檐（残破，仅左侧完整）
    ctx.beginPath();
    ctx.moveTo(-R * 0.4, -R * 0.06); ctx.quadraticCurveTo(-R * 0.14, -R * 0.22, R * 0.02, -R * 0.02);
    ctx.lineTo(-R * 0.04, R * 0.04); ctx.quadraticCurveTo(-R * 0.16, -R * 0.08, -R * 0.36, R * 0.06); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'brow', -R * 0.4, -R * 0.22, R * 0.02, R * 0.06, [0, '#f6fbe8', 0.45, ST[1], 1, ST[3]], ST[1]);
    ctx.fill(); ink(ctx, INKC, 2);
    // 眼窝（左大右裂，绿魂火）
    for (const [sgn, ex, ey, rx2, ry2] of [[-1, -R * 0.18, R * 0.06, 0.13, 0.1], [1, R * 0.2, R * 0.03, 0.09, 0.085]]) {
      pEll(ctx, ex, ey, R * rx2, R * ry2, sgn * 0.14, 0, 0);
      ctx.fillStyle = '#0c120a'; ctx.fill(); ink(ctx, '#080c06', 1.7);
      if (!low) {
        this._glowAt(ctx, '#8fe08a', ex, ey, R * (0.3 + 0.08 * Math.sin(t * 4 + sgn + S.id)), 0.5);
        pEll(ctx, ex, ey + R * 0.008, R * rx2 * 0.52, R * ry2 * 0.52, 0, 0, 0);
        ctx.fillStyle = RG(ctx, K + 'eye' + sgn, 0, 0, 0, R * 0.08, [0, '#f6fff0', 0.45, '#a8f090', 1, '#2f8a4a']);
        ctx.fill();
      }
    }
    // 残口（锯齿裂口 + 绿光）
    ctx.beginPath();
    ctx.moveTo(-R * 0.24, R * 0.2); ctx.lineTo(-R * 0.1, R * 0.16); ctx.lineTo(0, R * 0.22); ctx.lineTo(R * 0.1, R * 0.15); ctx.lineTo(R * 0.24, R * 0.2);
    ctx.lineTo(R * 0.18, R * 0.3); ctx.lineTo(0, R * 0.34); ctx.lineTo(-R * 0.18, R * 0.3); ctx.closePath();
    ctx.fillStyle = '#0c120a'; ctx.fill(); ink(ctx, '#080c06', 1.7);
    if (!low) {
      this._glowAt(ctx, '#7ee07e', 0, R * 0.26, R * 0.3, 0.45);
      ctx.fillStyle = '#d8ceb0';
      pPoly(ctx, [-R * 0.14, R * 0.18, -R * 0.06, R * 0.18, -R * 0.1, R * 0.28]); ctx.fill(); ink(ctx, '#2e2a1a', 1);
      pPoly(ctx, [R * 0.04, R * 0.16, R * 0.12, R * 0.16, R * 0.08, R * 0.26]); ctx.fill(); ink(ctx, '#2e2a1a', 1);
      // 断纹
      ctx.strokeStyle = 'rgba(14,20,10,.75)'; ctx.lineWidth = Math.max(1.2, R * 0.035); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(R * 0.28, -R * 0.2); ctx.lineTo(R * 0.36, -R * 0.04); ctx.lineTo(R * 0.3, R * 0.06); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-R * 0.34, R * 0.24); ctx.lineTo(-R * 0.26, R * 0.32); ctx.stroke();
    }
    ctx.restore();

    // 魂能连线（下段断口 ↔ 上段面具：绿色鬼火弧，2 条波动）
    if (!low) {
      for (let k = 0; k < 2; k++) {
        const wob = Math.sin(t * 5 + k * 2 + S.id) * R * 0.07;
        ctx.beginPath();
        ctx.moveTo((k ? 1 : -1) * R * 0.14, R * 0.24);
        ctx.quadraticCurveTo((k ? 1 : -1) * R * 0.24 + wob, -R * 0.02, (k ? 1 : -1) * R * 0.12, my + R * 0.38);
        ctx.strokeStyle = 'rgba(126,224,126,.55)'; ctx.lineWidth = Math.max(1.6, R * 0.05); ctx.lineCap = 'round'; ctx.stroke();
        ctx.strokeStyle = 'rgba(230,255,220,.8)'; ctx.lineWidth = Math.max(0.8, R * 0.022); ctx.stroke();
      }
    }

    // T31 参考[牢笼灯幽灵·图鉴]：飘浮的残破魂灯（断笼 + 绿焰，随飘起伏）
    if (!low) {
      const cy2 = -R * 0.16 + Math.sin(t * 2.1 + 1.4 + S.id) * R * 0.06;
      ctx.save(); ctx.translate(R * 0.54, cy2); ctx.rotate(Math.sin(t * 1.3 + S.id) * 0.12);
      ctx.beginPath(); ctx.arc(0, -R * 0.2, R * 0.07, Math.PI, 0); ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.035; ctx.stroke();
      pRr(ctx, -R * 0.1, -R * 0.14, R * 0.2, R * 0.24, R * 0.05);
      ctx.fillStyle = 'rgba(10,16,10,.92)'; ctx.fill(); ink(ctx, INKC, 1.8);
      this._glowAt(ctx, '#8fe08a', 0, -R * 0.02, R * 0.34, 0.55);
      pEll(ctx, 0, -R * 0.01, R * 0.058, R * 0.085, 0, 0, 0); ctx.fillStyle = '#c8ffb0'; ctx.fill();
      pEll(ctx, 0, -R * 0.03, R * 0.03, R * 0.045, 0, 0, 0); ctx.fillStyle = '#f0ffe8'; ctx.fill();
      ctx.strokeStyle = INKC; ctx.lineWidth = Math.max(1.2, R * 0.022);
      for (const bx of [-0.05, 0, 0.05]) { ctx.beginPath(); ctx.moveTo(R * bx, -R * 0.14); ctx.lineTo(R * bx, R * 0.1); ctx.stroke(); }
      ctx.restore();
    }

    // 浮空碎石（3 块：绕体缓浮，带绿纹）
    if (!low) {
      for (let k = 0; k < 3; k++) {
        const a = t * 1.1 + k * 2.1 + S.id;
        const px = R * (0.5 + 0.1 * k * 0.4) * Math.cos(a), py = R * 0.1 + Math.sin(a * 1.3) * R * 0.36 - k * R * 0.1;
        ctx.save(); ctx.translate(px, py); ctx.rotate(a * 0.6);
        pPoly(ctx, [-R * 0.09, 0, -R * 0.03, -R * 0.09, R * 0.08, -R * 0.04, R * 0.06, R * 0.08, -R * 0.04, R * 0.07]);
        ctx.fillStyle = F(ctx, low, K + 'shard' + k, -R * 0.09, -R * 0.09, R * 0.08, R * 0.08, [0, ST[1], 0.5, ST[2], 1, ST[3]], ST[2]);
        ctx.fill(); ink(ctx, INKC, 1.5);
        ctx.fillStyle = 'rgba(150,235,140,.85)'; pCirc(ctx, 0, 0, R * 0.022); ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // ---- 巨像（Colossus Boss：棕红岩肤巨魔 + 铁甲胸带 + 背棘 + 巨拳；cryK 咆哮 / 蓄势砸地）----
  _eBoss(ctx, S) {
    const R = S.R, ph = S.ph, low = S.low, mo = S.motion, t = S.t;
    const K = 'bos:';
    const INKC = '#180c08';
    const cry = S.cryK || 0;
    const wind = S.wind || 0;
    const slam = S.sinceHit < 0.28 ? Math.sin((1 - S.sinceHit / 0.28) * Math.PI * 0.5) : 0;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.2 + S.id);
    ctx.save();
    ctx.translate(0, Math.abs(Math.sin(ph)) * -R * 0.03 * mo);

    // 背部岩棘（后层：4 根锯齿石刺 + 受光边）
    for (const [sx, sy, sw2, ang] of [[-R * 0.5, -R * 0.5, 0.2, -0.5], [-R * 0.24, -R * 0.66, 0.19, -0.24], [R * 0.06, -R * 0.72, 0.18, -0.04], [R * 0.34, -R * 0.64, 0.18, 0.22]]) {
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(ang);
      ctx.beginPath(); ctx.moveTo(-R * sw2, R * 0.12); ctx.lineTo(-R * sw2 * 0.2, -R * 0.42); ctx.lineTo(R * sw2 * 0.3, -R * 0.3); ctx.lineTo(R * sw2, R * 0.12); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'spk' + sx.toFixed(2), -R * sw2, -R * 0.42, R * sw2, R * 0.12, [0, '#e6b494', 0.3, '#96604c', 0.68, '#5a3328', 1, '#2a1610'], '#6e4034');
      ctx.fill();
      ink(ctx, INKC, 2.2);

      if (!low) { ctx.strokeStyle = 'rgba(255,214,180,.6)'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-R * sw2 * 0.7, -R * 0.2); ctx.lineTo(-R * sw2 * 0.16, -R * 0.38); ctx.stroke(); }
      ctx.restore();
    }

    // 双腿（粗壮岩腿 + 皮绑带 + 铁箍 + 大脚掌）
    eLegs(ctx, low, R, K, ph, ['#e0ac8c', '#96604c', '#4e2e24', INKC], { hipX: 0.3, hipY: 0.12, footY: 0.88, w: 0.23, stride: 0.1, boot: '#3a241c' });
    for (const sgn of [-1, 1]) {
      // 皮绑带（小腿 2 道）+ 铁钉
      for (const [yy, rr2] of [[0.44, 0.26], [0.62, 0.24]]) {
        pRr(ctx, sgn * R * (0.2 + (rr2 - 0.24) * 1.4) - R * rr2 * 0.96, R * yy, R * rr2 * 1.92, R * 0.075, R * 0.03);
        ctx.fillStyle = F(ctx, low, K + 'wrap' + sgn + yy, -R * 0.3, R * yy, R * 0.3, R * yy + R * 0.08, [0, '#a0703e', 0.5, '#6e451f', 1, '#301a0a'], '#6e451f');
        ctx.fill(); ink(ctx, '#1c1006', 1.3);
        if (!low) { pCirc(ctx, sgn * R * 0.2, R * (yy + 0.04), R * 0.028); ctx.fillStyle = '#e2b552'; ctx.fill(); }
      }
    }

    // 左臂（垂落巨臂 + 巨拳：岩肤 + 铁护腕 + 指节）
    ctx.save();
    ctx.translate(-R * 0.58, -R * 0.38);
    ctx.rotate(0.12 + wind * 0.12);
    // 肩岩
    orb(ctx, low, K + 'shL', -R * 0.02, R * 0.02, R * 0.27, '#f0c0a0', '#a8705a', '#4e2e24', '#180c08', 2.4, 0.92);
    if (!low) { ctx.save(); ctx.beginPath(); ctx.ellipse(-R * 0.02, R * 0.02, R * 0.27, R * 0.25, 0, 0, TAU); ctx.clip(); TEX(ctx, 'rock', 1, -R * 0.3, -R * 0.24, R * 0.56, R * 0.52); ctx.fillStyle = 'rgba(20,10,6,.36)'; ctx.beginPath(); ctx.moveTo(R * 0.06, -R * 0.3); ctx.lineTo(R * 0.32, -R * 0.3); ctx.lineTo(R * 0.32, R * 0.3); ctx.lineTo(R * 0.1, R * 0.3); ctx.closePath(); ctx.fill(); spec(ctx, -R * 0.1, -R * 0.1, R * 0.1, R * 0.05, -0.4, 0.5); ctx.restore(); }
    // 臂柱
    ctx.beginPath(); ctx.moveTo(-R * 0.06, R * 0.14); ctx.quadraticCurveTo(-R * 0.2, R * 0.36, -R * 0.1, R * 0.54);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.34; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#8a5a48' : LG(ctx, K + 'armL', -R * 0.28, R * 0.1, R * 0.02, R * 0.56, [0, '#d9a488', 0.4, '#8a5a48', 0.8, '#4a2c22', 1, '#22120c']);
    ctx.lineWidth = R * 0.25; ctx.stroke();
    // 铁护腕（铆钉 3）
    pRr(ctx, -R * 0.28, R * 0.3, R * 0.32, R * 0.14, R * 0.05);
    ctx.fillStyle = F(ctx, low, K + 'bracL', -R * 0.28, R * 0.3, R * 0.04, R * 0.44, [0, '#e2e9f2', 0.4, '#8a98aa', 0.8, '#445062', 1, '#1c242e'], '#8a98aa');
    ctx.fill(); ink(ctx, INKC, 1.7);
    if (!low) for (const dx of [-0.2, -0.12, -0.04]) { pCirc(ctx, R * dx, R * 0.37, R * 0.028); ctx.fillStyle = '#f4f8ff'; ctx.fill(); ink(ctx, '#10161f', 0.6); }
    // 巨拳（岩块 + 指节 3 + 铁指虎 + 伤痕）
    const fL = [-R * 0.1, R * 0.64];
    orb(ctx, low, K + 'fistL', fL[0], fL[1], R * 0.27, '#f0c0a0', '#a8705a', '#4e2e24', '#180c08', 2.4, 0.94);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(fL[0], fL[1], R * 0.27, R * 0.25, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'rock', 1, fL[0] - R * 0.28, fL[1] - R * 0.26, R * 0.56, R * 0.52);
      ctx.fillStyle = 'rgba(20,10,6,.4)'; ctx.beginPath(); ctx.ellipse(fL[0] + R * 0.1, fL[1] + R * 0.1, R * 0.24, R * 0.16, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(20,10,6,.7)'; ctx.lineWidth = 2; for (const dx of [-0.12, 0.0, 0.12]) { ctx.beginPath(); ctx.moveTo(fL[0] + R * dx, fL[1] - R * 0.24); ctx.lineTo(fL[0] + R * dx, fL[1] - R * 0.1); ctx.stroke(); }
      ctx.restore();
      spec(ctx, fL[0] - R * 0.1, fL[1] - R * 0.14, R * 0.09, R * 0.045, -0.4, 0.5);
      // 指虎铁环（指节金钉 3）
      for (const dx of [-0.12, 0.0, 0.12]) { orb(ctx, low, K + 'knL' + dx, fL[0] + R * dx, fL[1] - R * 0.2, R * 0.05, '#fff8d0', '#e2b552', '#7a4e12', '#331f06', 1.2, 0.9); }
    }
    ctx.restore();

    // 躯干（巨魔岩躯：宽胸厚腹 + 胸铁甲带 + 腹甲板 + 苔 + 疤 + 铆钉）
    ctx.beginPath();
    ctx.moveTo(-R * 0.58, -R * 0.5);
    ctx.quadraticCurveTo(-R * 0.76, -R * 0.2, -R * 0.62, R * 0.16);
    ctx.quadraticCurveTo(-R * 0.5, R * 0.38, -R * 0.2, R * 0.42);
    ctx.quadraticCurveTo(R * 0.12, R * 0.46, R * 0.36, R * 0.36);
    ctx.quadraticCurveTo(R * 0.64, R * 0.22, R * 0.72, -R * 0.1);
    ctx.quadraticCurveTo(R * 0.76, -R * 0.42, R * 0.56, -R * 0.54);
    ctx.quadraticCurveTo(R * 0.24, -R * 0.68, -R * 0.04, -R * 0.66);
    ctx.quadraticCurveTo(-R * 0.36, -R * 0.66, -R * 0.58, -R * 0.5);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'torso', -R * 0.76, -R * 0.68, R * 0.72, R * 0.46, [0, '#f6c8a8', 0.2, '#d9a084', 0.46, '#a06a56', 0.7, '#6a4034', 0.88, '#40241c', 1, '#22110c'], '#96604c');
    ctx.fill();
    ink(ctx, INKC, 1.8 * (2.7));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'rock', 1, -R * 0.8, -R * 0.7, R * 1.56, R * 1.2);
      TEX(ctx, 'hatch', 0.55, -R * 0.02, -R * 0.7, R * 0.78, R * 1.2);
      // 右侧背光 + 底部暗
      ctx.fillStyle = 'rgba(16,8,4,.4)'; ctx.beginPath(); ctx.moveTo(R * 0.1, -R * 0.74); ctx.lineTo(R * 0.84, -R * 0.74); ctx.lineTo(R * 0.84, R * 0.5); ctx.lineTo(R * 0.16, R * 0.5); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(16,8,4,.36)'; ctx.beginPath(); ctx.ellipse(0, R * 0.4, R * 0.66, R * 0.14, 0, 0, TAU); ctx.fill();
      // 左上受光
      ctx.fillStyle = 'rgba(255,250,236,.28)'; ctx.beginPath(); ctx.ellipse(-R * 0.34, -R * 0.34, R * 0.24, R * 0.14, -0.4, 0, TAU); ctx.fill();
      // 腹甲板（3 道浅色横板成叠）
      for (const [yy, ww] of [[R * 0.06, 0.46], [R * 0.18, 0.42], [R * 0.29, 0.34]]) {
        ctx.fillStyle = 'rgba(255,214,180,.24)';
        ctx.beginPath(); ctx.ellipse(0, R * yy, R * ww, R * 0.06, 0, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(16,8,4,.55)'; ctx.lineWidth = Math.max(1.4, R * 0.035);
        ctx.beginPath(); ctx.moveTo(-R * ww, R * yy); ctx.quadraticCurveTo(0, R * (yy + 0.1), R * ww, R * yy); ctx.stroke();
      }
      // 胸腹大疤（斜向旧伤：浅色疤 + 针脚）
      ctx.strokeStyle = 'rgba(255,226,200,.6)'; ctx.lineWidth = Math.max(1.8, R * 0.055); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-R * 0.36, R * 0.1); ctx.quadraticCurveTo(-R * 0.16, R * 0.26, R * 0.1, R * 0.36); ctx.stroke();
      ctx.strokeStyle = 'rgba(90,40,28,.7)'; ctx.lineWidth = Math.max(0.9, R * 0.022);
      for (let k = 0; k < 4; k++) { const u = k / 3.4, sx = -R * 0.34 + u * R * 0.42, sy = R * 0.12 + u * R * 0.2; ctx.beginPath(); ctx.moveTo(sx - R * 0.03, sy - R * 0.04); ctx.lineTo(sx + R * 0.03, sy + R * 0.05); ctx.stroke(); }
      // 苔斑（左肩下 + 右肋）
      ctx.fillStyle = 'rgba(104,138,62,.72)'; ctx.beginPath(); ctx.ellipse(-R * 0.5, -R * 0.36, R * 0.14, R * 0.08, -0.3, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(R * 0.5, R * 0.14, R * 0.12, R * 0.07, 0.3, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // 胸甲铁带（V 形双铁板 + 金铆钉 + 肩扣环）
    ctx.beginPath();
    ctx.moveTo(-R * 0.5, -R * 0.44); ctx.quadraticCurveTo(-R * 0.3, -R * 0.24, -R * 0.06, -R * 0.06);
    ctx.lineTo(-R * 0.06, R * 0.14); ctx.quadraticCurveTo(-R * 0.3, R * 0.04, -R * 0.54, -R * 0.16); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'plateL', -R * 0.54, -R * 0.44, -R * 0.06, R * 0.14, [0, '#f4f8ff', 0.26, '#b6c4d4', 0.56, '#7888a0', 0.82, '#3e4c66', 1, '#1c2636'], '#8896aa');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.85, -R * 0.56, -R * 0.46, R * 0.5, R * 0.62); ctx.restore(); }
    ink(ctx, INKC, 2.2);
    ctx.beginPath();
    ctx.moveTo(R * 0.48, -R * 0.46); ctx.quadraticCurveTo(R * 0.32, -R * 0.26, R * 0.12, -R * 0.08);
    ctx.lineTo(R * 0.12, R * 0.12); ctx.quadraticCurveTo(R * 0.34, R * 0.02, R * 0.52, -R * 0.18); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'plateR', -R * 0.1, -R * 0.46, R * 0.5, R * 0.14, [0, '#dfe8f4', 0.26, '#9aa8ba', 0.56, '#5e6e88', 0.82, '#2e3c54', 1, '#141e2e'], '#6e7e96');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.85, -R * 0.1, -R * 0.46, R * 0.5, R * 0.6); ctx.fillStyle = 'rgba(12,18,30,.3)'; ctx.fillRect(R * 0.28, -R * 0.5, R * 0.28, R * 0.7); ctx.restore(); }
    ink(ctx, INKC, 2.2);
    if (!low) {
      for (const [px, py] of [[-0.42, -0.34], [-0.26, -0.16], [-0.16, 0.02], [0.4, -0.36], [0.26, -0.16], [0.2, 0.02]]) { pCirc(ctx, R * px, R * py, R * 0.035); ctx.fillStyle = '#ffe08a'; ctx.fill(); ink(ctx, '#3a2408', 0.7); }
      ctx.strokeStyle = 'rgba(255,250,224,.7)'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(-R * 0.46, -R * 0.4); ctx.quadraticCurveTo(-R * 0.3, -R * 0.24, -R * 0.1, -R * 0.08); ctx.stroke();
    }
    // T31 参考[钟楼石巨人·图鉴]：胸口大圆石盘（刻度 12 点 + 裂纹指针，扣环作盘芯）
    ctx.save();
    ctx.translate(0, R * 0.02);
    pCirc(ctx, 0, 0, R * 0.24);
    ctx.fillStyle = F(ctx, low, K + 'dial', -R * 0.24, -R * 0.24, R * 0.24, R * 0.24, [0, '#d8cfae', 0.4, '#9a8f6a', 0.8, '#4a4130', 1, '#201b12'], '#6a6048');
    ctx.fill(); ink(ctx, INKC, 2.3);
    if (!low) {
      ctx.save(); pCirc(ctx, 0, 0, R * 0.24); ctx.clip();
      TEX(ctx, 'hatch', 0.7, -R * 0.26, -R * 0.26, R * 0.52, R * 0.52);
      ctx.restore();
      ctx.strokeStyle = 'rgba(30,22,12,.85)'; ctx.lineWidth = Math.max(1.4, R * 0.03); ctx.lineCap = 'round';
      for (let k = 0; k < 12; k++) { const a = k * TAU / 12; ctx.beginPath(); ctx.moveTo(Math.cos(a) * R * 0.165, Math.sin(a) * R * 0.165); ctx.lineTo(Math.cos(a) * R * 0.205, Math.sin(a) * R * 0.205); ctx.stroke(); }
      ctx.strokeStyle = '#ff5a3a'; ctx.lineWidth = Math.max(1.6, R * 0.038);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(R * 0.11, -R * 0.12); ctx.moveTo(0, 0); ctx.lineTo(-R * 0.08, R * 0.13); ctx.stroke();
      ctx.strokeStyle = 'rgba(16,10,6,.75)'; ctx.lineWidth = Math.max(1, R * 0.026);
      ctx.beginPath(); ctx.moveTo(R * 0.18, R * 0.05); ctx.lineTo(R * 0.1, R * 0.13); ctx.stroke();
    }
    ctx.restore();
    // 中央扣环（双铁带交汇 · 盘芯：金圆扣 + 红宝石）
    orb(ctx, low, K + 'clasp', 0, R * 0.0, R * 0.1, '#fff8d0', '#e2b552', '#8a5a14', '#3a2408', 1.9);
    if (!low) { pCirc(ctx, 0, 0, R * 0.05); ctx.fillStyle = '#c0392b'; ctx.fill(); ink(ctx, '#3a0c0a', 1); spec(ctx, -R * 0.02, -R * 0.02, R * 0.018, R * 0.012, -0.5, 0.9); }
    // 肩部铁扣环（左肩）
    pRr(ctx, -R * 0.56, -R * 0.48, R * 0.2, R * 0.09, R * 0.035);
    ctx.fillStyle = F(ctx, low, K + 'strap', -R * 0.56, -R * 0.48, -R * 0.36, -R * 0.38, [0, '#e2b552', 0.5, '#a8781e', 1, '#4a2e08'], '#c8922c');
    ctx.fill(); ink(ctx, '#2a1a06', 1.5);
    // 故事细节：插在肩上的一支断箭（箭杆 + 红羽）+ 腰间小骷髅
    if (!low) {
      ctx.save(); ctx.translate(-R * 0.3, -R * 0.56); ctx.rotate(-0.5);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-R * 0.22, -R * 0.3); ctx.strokeStyle = '#3a2a14'; ctx.lineWidth = R * 0.05; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#b98552'; ctx.lineWidth = R * 0.028; ctx.stroke();
      ctx.strokeStyle = '#c0392b'; ctx.lineWidth = R * 0.04; ctx.beginPath(); ctx.moveTo(-R * 0.16, -R * 0.2); ctx.lineTo(-R * 0.28, -R * 0.22); ctx.moveTo(-R * 0.16, -R * 0.2); ctx.lineTo(-R * 0.24, -R * 0.32); ctx.stroke();
      ctx.restore();
    }
    orb(ctx, low, K + 'skullBelt', R * 0.36, R * 0.32, R * 0.09, '#fffaf0', '#ded4b8', '#8a8066', '#1e1a0e', 1.4, 1.04);
    if (!low) { ctx.fillStyle = '#141810'; pCirc(ctx, R * 0.33, R * 0.31, R * 0.022); ctx.fill(); pCirc(ctx, R * 0.39, R * 0.31, R * 0.022); ctx.fill(); }

    // 头（低陷宽颌：岩肤球面 + 厚眉脊 + 獠牙 + FACE_SPEC.boss + 铁颌甲）
    const hx = R * 0.06, hy = -R * 0.62;
    // T31 参考[角盔兽人·图鉴]：弯曲石角（根粗尖细 + 环纹）
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(hx + sgn * R * 0.14, hy - R * 0.04);
      ctx.quadraticCurveTo(hx + sgn * R * 0.52, hy - R * 0.08, hx + sgn * R * 0.52, hy - R * 0.42);
      ctx.quadraticCurveTo(hx + sgn * R * 0.42, hy - R * 0.24, hx + sgn * R * 0.26, hy + R * 0.1);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'ear' + sgn, hx + sgn * R * 0.52, hy - R * 0.42, hx + sgn * R * 0.14, hy + R * 0.1, sgn < 0 ? [0, '#f6cba8', 0.45, '#c08a70', 0.8, '#7a5240', 1, '#3a221a'] : [0, '#b07a62', 0.45, '#6a4034', 0.8, '#3a221a', 1, '#1c0e0a'], '#8a5a48');
      ctx.fill(); ink(ctx, INKC, 2.1);
      if (!low) {
        ctx.strokeStyle = 'rgba(30,16,10,.55)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(hx + sgn * R * 0.3, hy - R * 0.1); ctx.lineTo(hx + sgn * R * 0.33, hy - R * 0.16); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(hx + sgn * R * 0.39, hy - R * 0.24); ctx.lineTo(hx + sgn * R * 0.41, hy - R * 0.3); ctx.stroke();
      }
    }
    orb(ctx, low, K + 'head', hx, hy, R * 0.31, '#f8cdae', '#b47a64', '#573326', INKC, 2.4, 1.02);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(hx, hy, R * 0.31, R * 0.32, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'rock', 1, hx - R * 0.34, hy - R * 0.34, R * 0.68, R * 0.68);
      TEX(ctx, 'hatch', 0.55, hx - R * 0.34, hy - R * 0.34, R * 0.42, R * 0.68);
      ctx.fillStyle = 'rgba(16,8,4,.4)'; ctx.beginPath(); ctx.ellipse(hx - R * 0.1, hy + R * 0.06, R * 0.24, R * 0.3, 0.2, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,250,236,.3)'; ctx.beginPath(); ctx.ellipse(hx + R * 0.08, hy - R * 0.2, R * 0.12, R * 0.06, -0.4, 0, TAU); ctx.fill();
      ctx.restore();
      this._glowAt(ctx, '#ff5a3a', hx + R * 0.08, hy, R * (0.42 + 0.16 * cry + 0.08 * pulse), 0.3 + 0.22 * cry + 0.08 * pulse);
      // 眉脊（厚重岩眉，压目）
      ctx.strokeStyle = INKC; ctx.lineWidth = Math.max(3, R * 0.11); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hx - R * 0.24, hy - R * 0.1); ctx.quadraticCurveTo(hx, hy - R * 0.22, hx + R * 0.26, hy - R * 0.08); ctx.stroke();
      ctx.strokeStyle = '#c08a70'; ctx.lineWidth = Math.max(1.6, R * 0.06); ctx.stroke();
    }
    this._drawFace(ctx, hx + R * 0.03, hy + R * 0.03, R * 0.27, S, FACE_SPEC.boss);
    // T31 参考[铆钉铁盔·兽人]：额顶铆钉铁箍（压眉铁带 + 中脊 + 金钉）
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.27, hy - R * 0.1);
    ctx.quadraticCurveTo(hx, hy - R * 0.34, hx + R * 0.29, hy - R * 0.08);
    ctx.lineTo(hx + R * 0.26, hy + R * 0.03);
    ctx.quadraticCurveTo(hx, hy - R * 0.19, hx - R * 0.24, hy + R * 0.03);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'helmBand', hx - R * 0.3, hy - R * 0.34, hx + R * 0.3, hy + R * 0.04, [0, '#eef4fc', 0.35, '#8a98aa', 0.75, '#44506a', 1, '#181e2c'], '#7a8898');
    ctx.fill(); ink(ctx, INKC, 2.1);
    if (!low) {
      for (const dx of [-0.18, -0.06, 0.08, 0.2]) { pCirc(ctx, hx + R * dx, hy - R * (0.22 - Math.abs(dx) * 0.24), R * 0.027); ctx.fillStyle = '#ffe08a'; ctx.fill(); ink(ctx, '#2a1a08', 0.6); }
      ctx.strokeStyle = 'rgba(255,244,214,.6)'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(hx - R * 0.22, hy - R * 0.12); ctx.quadraticCurveTo(hx, hy - R * 0.3, hx + R * 0.22, hy - R * 0.11); ctx.stroke();
    }
    // 下颌铁甲（U 形护颌 + 金钉）+ 上獠牙 2
    ctx.beginPath();
    ctx.moveTo(hx - R * 0.22, hy + R * 0.16); ctx.quadraticCurveTo(hx - R * 0.06, hy + R * 0.34, hx + R * 0.18, hy + R * 0.24);
    ctx.lineTo(hx + R * 0.2, hy + R * 0.34); ctx.quadraticCurveTo(hx - R * 0.08, hy + R * 0.46, hx - R * 0.28, hy + R * 0.26); ctx.closePath();
    ctx.fillStyle = F(ctx, low, K + 'jaw', hx - R * 0.28, hy + R * 0.16, hx + R * 0.2, hy + R * 0.44, [0, '#eef4fc', 0.4, '#9caac0', 0.8, '#4e5c76', 1, '#202a3c'], '#8a98ae');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.8, hx - R * 0.3, hy + R * 0.14, R * 0.52, R * 0.34); ctx.restore(); }
    ink(ctx, INKC, 2.1);
    if (!low) {
      for (const dx of [-0.16, -0.02, 0.1]) { pCirc(ctx, hx + R * dx, hy + R * 0.3, R * 0.026); ctx.fillStyle = '#ffe08a'; ctx.fill(); ink(ctx, '#3a2408', 0.6); }
      // 上獠牙（唇外 2 根）
      ctx.fillStyle = '#fffbe8';
      pPoly(ctx, [hx - R * 0.14, hy + R * 0.16, hx - R * 0.05, hy + R * 0.16, hx - R * 0.08, hy + R * 0.3]); ctx.fill(); ink(ctx, '#2e2210', 1.1);
      pPoly(ctx, [hx + R * 0.06, hy + R * 0.16, hx + R * 0.15, hy + R * 0.16, hx + R * 0.12, hy + R * 0.28]); ctx.fill(); ink(ctx, '#2e2210', 1.1);
    }

    // 右肩岩甲（持拳侧：更巨大的岩肩 + 铁片 + 金铆钉 + 2 石刺）
    orb(ctx, low, K + 'shR', R * 0.6, -R * 0.42, R * 0.3, '#f4c4a4', '#b47a64', '#573326', '#180c08', 2.5, 0.9);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(R * 0.6, -R * 0.42, R * 0.3, R * 0.27, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'rock', 1, R * 0.28, -R * 0.7, R * 0.64, R * 0.56);
      TEX(ctx, 'hatch', 0.55, R * 0.44, -R * 0.7, R * 0.5, R * 0.56);
      ctx.fillStyle = 'rgba(16,8,4,.4)'; ctx.beginPath(); ctx.moveTo(R * 0.68, -R * 0.72); ctx.lineTo(R * 0.94, -R * 0.72); ctx.lineTo(R * 0.94, -R * 0.1); ctx.lineTo(R * 0.72, -R * 0.1); ctx.closePath(); ctx.fill();
      spec(ctx, R * 0.5, -R * 0.54, R * 0.1, R * 0.05, -0.4, 0.5);
      ctx.restore();
      // 铁护片（肩甲上）+ 金铆钉 3
      pRr(ctx, R * 0.44, -R * 0.56, R * 0.3, R * 0.2, R * 0.06);
      ctx.fillStyle = F(ctx, low, K + 'shPlate', R * 0.44, -R * 0.56, R * 0.74, -R * 0.36, [0, '#f4f8ff', 0.3, '#b0bed0', 0.66, '#6e7e96', 1, '#2e3c54'], '#8896aa');
      ctx.fill();
      ink(ctx, INKC, 1.8 * (2));
      ctx.save(); ctx.beginPath(); ctx.rect(R * 0.44, -R * 0.56, R * 0.3, R * 0.2); ctx.clip(); TEX(ctx, 'metal', 0.8, R * 0.42, -R * 0.58, R * 0.34, R * 0.24); ctx.restore();
      for (const dx of [0.51, 0.6, 0.69]) { pCirc(ctx, R * dx, -R * 0.46, R * 0.026); ctx.fillStyle = '#ffe08a'; ctx.fill(); ink(ctx, '#3a2408', 0.6); }
      // 石刺 2
      for (const [spx, spy, ang, len] of [[R * 0.6, -R * 0.62, 0, 0.32], [R * 0.8, -R * 0.5, 0.5, 0.26]]) {
        ctx.save(); ctx.translate(spx, spy); ctx.rotate(ang);
        ctx.beginPath(); ctx.moveTo(-R * 0.075, R * 0.06); ctx.lineTo(0, -R * len); ctx.lineTo(R * 0.075, R * 0.05); ctx.closePath();
        ctx.fillStyle = F(ctx, low, K + 'shSp' + len, -R * 0.075, -R * len, R * 0.075, R * 0.06, [0, '#f6c8a8', 0.5, '#a8705a', 1, '#40241c'], '#a8705a');
        ctx.fill(); ink(ctx, INKC, 2); ctx.restore();
      }
    }

    // 持拳臂 + 巨拳（蓄势高举 → 砸地；铁链手铐 + 指节铁环）
    ctx.save();
    ctx.translate(R * 0.56, -R * 0.34);
    ctx.rotate(-0.14 - wind * 1.25 + slam * 1.9);
    ctx.beginPath(); ctx.moveTo(R * 0.02, R * 0.1); ctx.quadraticCurveTo(R * 0.16, R * 0.34, R * 0.24, R * 0.56);
    ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.36; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = low ? '#8a5a48' : LG(ctx, K + 'armR', R * 0.02, R * 0.08, R * 0.3, R * 0.58, [0, '#e0ac8c', 0.4, '#8a5a48', 0.8, '#4a2c22', 1, '#22120c']);
    ctx.lineWidth = R * 0.26; ctx.stroke();
    if (!low) { ctx.strokeStyle = 'rgba(255,220,190,.45)'; ctx.lineWidth = R * 0.045; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(R * 0.02, R * 0.16); ctx.quadraticCurveTo(R * 0.12, R * 0.34, R * 0.18, R * 0.5); ctx.stroke(); }
    // 手铐铁环 + 垂链 2 环（随动作甩动）
    pRr(ctx, R * 0.12, R * 0.38, R * 0.28, R * 0.12, R * 0.045);
    ctx.fillStyle = F(ctx, low, K + 'cuff', R * 0.12, R * 0.38, R * 0.4, R * 0.5, [0, '#dbe5f2', 0.42, '#7e8ea2', 1, '#242e3e'], '#7e8ea2');
    ctx.fill(); ink(ctx, INKC, 1.6);
    if (!low) {
      const sw2 = Math.sin(t * 3 + S.id) * 0.25 + wind * 0.4;
      for (let k = 0; k < 2; k++) {
        ctx.save(); ctx.translate(R * 0.34, R * 0.46 + k * R * 0.05); ctx.rotate(0.5 + sw2 + k * 0.3);
        pEll(ctx, 0, R * 0.08, R * 0.06, R * 0.085, 0, 0, 0); ctx.strokeStyle = INKC; ctx.lineWidth = R * 0.045; ctx.stroke();
        ctx.strokeStyle = '#b8a070'; ctx.lineWidth = R * 0.022; ctx.stroke(); ctx.restore();
      }
    }
    // 巨拳（大岩块 + 指节铁环 3 + 裂痕 + 高光）
    const fR = [R * 0.24, R * 0.72];
    orb(ctx, low, K + 'fistR', fR[0], fR[1], R * 0.3, '#f6c8a8', '#b47a64', '#573326', '#180c08', 2.5, 0.94);
    if (!low) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(fR[0], fR[1], R * 0.3, R * 0.28, 0, 0, TAU); ctx.clip();
      TEX(ctx, 'rock', 1, fR[0] - R * 0.32, fR[1] - R * 0.3, R * 0.64, R * 0.6);
      ctx.fillStyle = 'rgba(16,8,4,.4)'; ctx.beginPath(); ctx.ellipse(fR[0] + R * 0.12, fR[1] + R * 0.1, R * 0.26, R * 0.18, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(20,10,6,.7)'; ctx.lineWidth = R * 0.045; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(fR[0] - R * 0.06, fR[1] - R * 0.24); ctx.lineTo(fR[0] + R * 0.04, fR[1] - R * 0.1); ctx.lineTo(fR[0] - R * 0.02, fR[1] - R * 0.02); ctx.stroke();
      ctx.restore();
      spec(ctx, fR[0] - R * 0.1, fR[1] - R * 0.14, R * 0.1, R * 0.05, -0.4, 0.55);
      for (const dx of [-0.12, 0.02, 0.15]) orb(ctx, low, K + 'knR' + dx, fR[0] + R * dx, fR[1] - R * 0.2, R * 0.06, '#fff8d0', '#e2b552', '#7a4e12', '#331f06', 1.3, 0.9);
    }
    // 指爪 4（岩质短爪）
    for (let k = 0; k < 4; k++) {
      const cx2 = fR[0] - R * 0.2 + k * R * 0.13, cy2 = fR[1] + R * 0.2;
      ctx.beginPath(); ctx.moveTo(cx2 - R * 0.06, cy2 - R * 0.04); ctx.quadraticCurveTo(cx2 - R * 0.02, cy2 + R * 0.14, cx2 + R * 0.06, cy2 + R * 0.18);
      ctx.quadraticCurveTo(cx2 + R * 0.08, cy2 + R * 0.06, cx2 + R * 0.06, cy2 - R * 0.02); ctx.closePath();
      ctx.fillStyle = F(ctx, low, K + 'claw' + k, cx2 - R * 0.06, cy2 - R * 0.04, cx2 + R * 0.08, cy2 + R * 0.18, [0, '#f0c8a8', 0.5, '#8a5a48', 1, '#3a221a'], '#8a5a48');
      ctx.fill(); ink(ctx, INKC, 1.9);
    }
    ctx.restore();

    // 咆哮威压环 + 脚下尘土（cryK / slam，跳过 lowFx）
    if (!low && cry > 0.1) {
      const pa = ctx.globalAlpha;
      ctx.globalAlpha = pa * cry * 0.5;
      ctx.strokeStyle = '#ffb08a'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(hx + R * 0.08, hy + R * 0.04, R * (0.42 + (1 - cry) * 0.55), -1.15, 1.15); ctx.stroke();
      ctx.globalAlpha = pa * cry * 0.28; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(hx + R * 0.08, hy + R * 0.04, R * (0.58 + (1 - cry) * 0.8), -1.05, 1.05); ctx.stroke();
      ctx.globalAlpha = pa;
    }
    if (!low && slam > 0.02) {
      const pa = ctx.globalAlpha;
      ctx.globalAlpha = pa * slam * 0.5;
      ctx.fillStyle = 'rgba(216,200,170,.7)';
      pEll(ctx, R * 0.5, R * 0.86, R * (0.4 + (1 - slam) * 0.5), R * 0.12, 0, 0, 0); ctx.fill();
      ctx.globalAlpha = pa * slam * 0.6; ctx.strokeStyle = '#ffe0b8'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.ellipse(R * 0.5, R * 0.86, R * (0.3 + (1 - slam) * 0.9), R * (0.1 + (1 - slam) * 0.3), 0, 0, TAU); ctx.stroke();
      ctx.globalAlpha = pa;
    }
    ctx.restore();
  }


  _burnFx(ctx, e, cx, cy, R, oy, time) {
    const n = e.burn.length;
    const mo = this.motion;
    for (let i = 0; i < n; i++) {
      const bx = cx + (i - (n - 1) / 2) * R * 0.85 + Math.sin(time * 9 + i * 2.1 + e.id) * 1.5 * mo;
      const baseY = cy + oy + R * 0.15 - i * 2;
      const h = (11 + 4 * (i % 2)) * (0.8 + 0.25 * Math.sin(time * 28 + i * 1.7) * mo);
      this._flame(ctx, bx, baseY, R * 0.26 + 1, h, time * 34 + i * 2.3 + e.id, 0.95);
    }
    // 余烬 2
    ctx.save();
    ctx.fillStyle = '#ffd54f';
    for (let k = 0; k < 2; k++) {
      const u = ((time * 1.3 + k * 0.5 + e.id * 0.13) % 1);
      ctx.globalAlpha = (1 - u) * 0.8;
      ctx.beginPath();
      ctx.arc(cx + (k ? 1 : -1) * R * 0.4 + Math.sin(time * 6 + k) * 4, cy + oy - R * 0.6 - u * 22, 2.2 - 1.3 * u, 0, TAU);
      ctx.fill();
    }
    // 余烟 1 缕（灼烧持续感；低特效关闭）
    if (!this.lowFx) {
      const u2 = ((time * 0.9 + e.id * 0.37) % 1);
      ctx.globalAlpha = (1 - u2) * 0.3;
      ctx.fillStyle = '#6f6459';
      ctx.beginPath(); ctx.arc(cx + Math.sin(time * 3 + e.id) * 5, cy + oy - R * 0.8 - u2 * 26, 3 + u2 * 3.5, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  _stunStars(ctx, cx, cy, R, oy, time) {
    ctx.save();
    ctx.fillStyle = '#ffe082'; ctx.strokeStyle = '#6b4f2a'; ctx.lineWidth = 1.2;
    const baseY = cy + oy - R - 20;
    for (let k = 0; k < 3; k++) {
      const a = time * 5 + k * TAU / 3;
      const sx = cx + Math.cos(a) * 14, sy = baseY + Math.sin(a) * 4;
      this._star(ctx, sx, sy, 4, 4, 5);
      ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  _hpBar(ctx, e, cx, cy, R, oy) {
    const boss = !!e.def.boss;
    if (!boss && e.hp >= e.maxHp) return;
    const w = boss ? 86 : Math.max(34, 2.1 * R);
    const h = boss ? 7 : 5;
    const bx = cx - w / 2, by = cy + oy - R - (boss ? 16 : 12);
    ctx.fillStyle = 'rgba(14,10,22,.66)';
    this.rr(ctx, bx - 1.5, by - 1.5, w + 3, h + 3, 3); ctx.fill();
    const pct = Math.max(0, Math.min(1, e.hp / e.maxHp));
    ctx.fillStyle = pct > 0.5 ? '#5dd16a' : pct > 0.25 ? '#f2c14e' : '#ef5350';
    this.rr(ctx, bx, by, Math.max(0, w * pct), h, 2.5); ctx.fill();
    // T29：血条顶缘高光 + 暖黑描边（亮度过背景，缩放到 1280 仍清楚）
    ctx.fillStyle = 'rgba(255,255,255,.38)';
    this.rr(ctx, bx + 0.8, by + 0.7, Math.max(0, w * pct - 1.6), h * 0.32, 1.2); ctx.fill();
    ctx.strokeStyle = SB.INK; ctx.lineWidth = 1.5;
    this.rr(ctx, bx - 1.5, by - 1.5, w + 3, h + 3, 3); ctx.stroke();
    if (boss) {
      ctx.strokeStyle = 'rgba(20,14,10,.75)'; ctx.lineWidth = 1.6;
      for (const q of [0.25, 0.5, 0.75]) { const lx = bx + w * q; this._line(ctx, lx, by, lx, by + h); }
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.4;
      this.rr(ctx, bx - 1.5, by - 1.5, w + 3, h + 3, 3); ctx.stroke();
    }
  }

  // ---------- 英雄（守关骑士）与技能预览 ----------

  drawHero(ctx, h, time, view) {
    const x = h.x * CELL, y = h.y * CELL;
    const moving = h.moveTarget && h.alive;
    const runPh = moving ? time * 10 : 0;
    const bob = (moving ? Math.abs(Math.sin(runPh)) * -2.2 : Math.sin(time * 2.1) * 0.9) * this.motion;
    const facing = h.face >= 0 ? 1 : -1;
    // T18b 剑气前摇：windupT 0→windupMax 驱动举剑蓄势（工程 T18a 接口；字段未落地时保持原近战姿态）
    let wprog = 0;
    if (h.windupMax > 0 && h.windupT > 0) wprog = clamp(h.windupT / h.windupMax, 0, 1);
    const inWindup = wprog > 0;
    // 攻击相位（atkTimer 由 cd 倒计时；前摇期间让位给 windup 姿态）
    let wind = 0, since = 9;
    if (!inWindup && h.atkTimer > 0) {
      if (h.atkTimer < 0.3) wind = clamp(1 - h.atkTimer / 0.3, 0, 1);
      const sh = h.cd - h.atkTimer;
      if (sh >= 0 && sh < 0.3) since = sh;
    }
    const lunge = since < 0.3 ? 5 * Math.exp(-since / 0.07) : 0;
    // 前摇身体后倾蓄势（easeOut）；释放瞬间由 since 相位劈下前扑，衔接剑气发射帧
    const lean = inWindup ? -3.6 * wprog * (2 - wprog) : 0;
    // T19 受击踉跄（hurtT 0.15s 内向后弹出回弹，纯渲染偏移）
    const hurtK = clamp(1 - (time - (h.hurtT || -9)) / 0.15, 0, 1);
    const stagger = hurtK > 0 ? Math.sin(hurtK * Math.PI) * 2.6 : 0;
    const ox = facing * (lunge - 2 * wind + lean) - facing * stagger;
    // T19 复活崛起（0.3s 光柱中站起）
    const riseK = h.alive ? clamp((time - this._heroRiseAt) / 0.3, 0, 1) : 1;
    // —— 纯视觉放大：以脚底为锚点放大 HERO_VIS×，移动/碰撞/接触判定不变 ——
    ctx.save();
    ctx.translate(x, y + 10);
    ctx.scale(HERO_VIS, HERO_VIS);
    ctx.translate(-x, -(y + 10));
    // 选中圈
    if (view && view.heroSelected) {
      ctx.save();
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(x, y + 8, 20, 11, 0, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 0.25; ctx.fillStyle = '#ffd54f';
      ctx.beginPath(); ctx.ellipse(x, y + 8, 20, 11, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // T29：英雄足下金环（守军蓝金 + 金辉，KR 主英雄辨识度；画在影与躯干之下）
    if (!this.lowFx) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.6);
      this._glowAt(ctx, '#ffe08a', x, y + 8, 27, 0.20 + 0.08 * pulse);
      ctx.save();
      ctx.strokeStyle = SB.INK; ctx.lineWidth = 3.6; ctx.globalAlpha = 0.5;
      ctx.beginPath(); ctx.ellipse(x, y + 9, 19, 9.6, 0, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 0.95; ctx.strokeStyle = SB.GOLD; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.ellipse(x, y + 9, 19, 9.6, 0, 0, TAU); ctx.stroke();
      ctx.strokeStyle = '#7fb4ff'; ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4.2]); ctx.lineDashOffset = -time * 12 * this.motion;
      ctx.beginPath(); ctx.ellipse(x, y + 9, 15.2, 7.4, 0, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      // 环前小盾徽（阵营纹章）
      const bx = x + 19.6, by = y + 11.4;
      pCirc(ctx, bx, by, 5.2); ctx.fillStyle = SB.INK; ctx.fill();
      pCirc(ctx, bx, by, 4.1); ctx.fillStyle = '#3f78c4'; ctx.fill();
      ctx.strokeStyle = SB.GOLD; ctx.lineWidth = 1.3; ctx.stroke();
      this._facGlyph(ctx, 'shield', bx, by, 3.4);
      ctx.restore();
    }
    // 影
    ctx.fillStyle = 'rgba(18,20,36,.3)';
    ctx.beginPath(); ctx.ellipse(x, y + 10, 13, 5.5, 0, 0, TAU); ctx.fill();
    // 复活光柱（崛起期，低特效省略）
    if (riseK < 1 && !this.lowFx) {
      ctx.save();
      ctx.globalAlpha = (1 - riseK) * 0.5;
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath();
      ctx.moveTo(x - 9, y + 10);
      ctx.lineTo(x - 5, y - 46);
      ctx.lineTo(x + 5, y - 46);
      ctx.lineTo(x + 9, y + 10);
      ctx.closePath(); ctx.fill();
      ctx.restore();
      this._glowAt(ctx, '#ffe9a6', x, y - 6, 30, (1 - riseK) * 0.5);
    }
    ctx.save();
    // 崛起：以脚底为锚 y 向压缩站起
    if (riseK < 1) {
      ctx.translate(x, y + 10);
      ctx.scale(1, 0.35 + 0.65 * (riseK * riseK * (3 - 2 * riseK)));
      ctx.translate(-x, -(y + 10));
    }
    ctx.translate(x + ox, y + bob);
    ctx.scale(facing, 1);
    // 躯干绘制（供尸体系统复用）
    const HP = this._HP || (this._HP = {});
    HP.moving = moving; HP.runPh = runPh; HP.inWindup = inWindup; HP.wprog = wprog;
    HP.wind = wind; HP.since = since; HP.hurtK = hurtK; HP.idle = !moving;
    // T29：挥剑前摇 —— 剑身蓄力金辉（随 wprog 增强）+ 3 枚汇聚星芒
    if (inWindup && !this.lowFx) {
      const wg = wprog * wprog;
      this._glowAt(ctx, '#fff6d8', 13, -26, 7 + 13 * wprog, 0.32 + 0.5 * wg);
      ctx.save();
      ctx.globalAlpha = 0.55 + 0.4 * wg;
      ctx.fillStyle = '#fff3b0';
      for (let k = 0; k < 3; k++) {
        const a = time * 9 * this.motion + k * TAU / 3;
        const rr = 18 - 9 * wprog;
        this._star(ctx, 13 + Math.cos(a) * rr, -26 + Math.sin(a) * rr * 0.72, 2.8, 1.0, 4); ctx.fill();
      }
      ctx.restore();
    }
    this._heroBody(ctx, time, HP);
    ctx.restore();
    // 血条（位于放大包裹内，随 HERO_VIS 等比缩放；受击白闪）
    // T29：骑士血条 —— 金框 + 顶缘高光 + 左端守军星徽（与普通敌人血条区分，主英雄一眼可辨）
    const pct = Math.max(0, Math.min(1, h.hp / h.maxHp));
    ctx.fillStyle = 'rgba(12,10,22,.74)';
    this.rr(ctx, x - 17, y - 40, 34, 9, 3.2); ctx.fill();
    ctx.fillStyle = pct > 0.5 ? '#5fd46c' : pct > 0.25 ? '#f2c14e' : '#ef5350';
    this.rr(ctx, x - 14.5, y - 38.2, 29 * pct, 5.4, 2.4); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.4)';
    this.rr(ctx, x - 14.2, y - 37.8, Math.max(0, 28.4 * pct), 1.8, 0.9); ctx.fill();
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.5;
    this.rr(ctx, x - 17, y - 40, 34, 9, 3.2); ctx.stroke();
    this._star(ctx, x - 19.8, y - 35.4, 6.4, 2.9, 5); ctx.fillStyle = '#ffd54f'; ctx.fill();
    ink(ctx, SB.INK, 1.5);
    this._circ(ctx, x - 19.8, y - 35.4, 1.5, '#3f78c4');
    if (hurtK > 0) {
      ctx.globalAlpha = hurtK * 0.8;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - 14, y - 37, 28 * pct, 3);
      ctx.globalAlpha = 1;
    }
    // 受伤泛红
    if (hurtK > 0) {
      ctx.globalAlpha = 0.4 * hurtK; ctx.fillStyle = '#ff5a4a';
      ctx.beginPath(); ctx.arc(x, y - 10, 16, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
    }
    ctx.restore(); // HERO_VIS 包裹结束
  }

  // T23 骑士躯干（局部原点=身体锚点、面朝 +x）：层叠板甲 + 披风 + 纹章盾 + 羽饰头盔
  // 图层自后向前：披风 → 远侧腿 → 近侧腿 → 甲裙 → 胸甲/腹甲/腰带 → 肩甲 → 盾 → 头(盔+脸+盔饰+红缨) → 持剑臂+长剑
  _heroBody(ctx, time, P) {
    P = P || {};
    const low = this.lowFx;
    const mo = this.motion;
    const moving = !!P.moving;
    const runPh = P.runPh || 0;
    const inWindup = !!P.inWindup, wprog = P.wprog || 0, wind = P.wind || 0;
    const since = P.since == null ? 9 : P.since;
    const idle = !!P.idle;
    const INK_H = '#131c2c'; // 板甲墨线（冷黑）

    // ---------- 1. 披风（背后层：红布 + 布纹 + 褶皱） ----------
    const capeSway = (moving ? Math.sin(runPh - 1.4) * 2.4 : Math.sin(time * 2.1) * 1.3) * mo;
    const capeLift = inWindup ? 2.4 * wprog : 0;
    ctx.beginPath();
    ctx.moveTo(-2.2, -19);
    ctx.quadraticCurveTo(-11.5, -17.4 - capeLift * 0.4, -12.6 - (moving ? 2.2 : 0), -4.2 + capeSway * 0.4);
    ctx.quadraticCurveTo(-14.8 - (moving ? 2.8 : 0), 2.4 + capeSway * 0.7, -10.4 + capeSway * 0.5, 7.4 + capeSway * 0.9);
    ctx.quadraticCurveTo(-7.6, 4.2 + capeSway * 0.5, -5.4 + capeSway * 0.4, 7.8 + capeSway);
    ctx.quadraticCurveTo(-2.4, 4.4 + capeSway * 0.4, 0.2 + capeSway * 0.2, 7.2 + capeSway * 0.8);
    ctx.quadraticCurveTo(2.2, 2.2, 1.0, -8);
    ctx.lineTo(-0.2, -18);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, 'h:cape', -14, -18, 2, 8, [0, '#c44a3e', 0.3, '#a4332c', 0.66, '#722020', 1, '#3a1012'], '#9a2f2a');
    ctx.fill();
    ink(ctx, '#2a0c0c', 1.8 * (2));
    // T29：主英雄披风金边（双描：暗金底 → 亮金线 → 高光）+ 下摆金角饰，KR 主英雄华贵辨识
    if (!low) {
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(-4.6, -16.4);
        ctx.quadraticCurveTo(-10.6, -15.2 - capeLift * 0.32, -11.5 - (moving ? 2.0 : 0), -4.4 + capeSway * 0.36);
        ctx.quadraticCurveTo(-13.3 - (moving ? 2.6 : 0), 1.5 + capeSway * 0.62, -10.2 + capeSway * 0.5, 5.9 + capeSway * 0.84);
        ctx.lineTo(-5.6 + capeSway * 0.4, 6.2 + capeSway * 0.9);
        ctx.lineTo(-3.4 + capeSway * 0.3, 4.2 + capeSway * 0.7);
        ctx.strokeStyle = k === 0 ? '#5a3408' : k === 1 ? '#ffd54f' : 'rgba(255,250,220,.85)';
        ctx.lineWidth = k === 0 ? 3.3 : k === 1 ? 1.9 : 0.8;
        ctx.stroke();
      }
      // 金角饰 2 枚（下摆两角）
      pCirc(ctx, -10.2 + capeSway * 0.5, 5.9 + capeSway * 0.84, 1.9); ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#3a2408', 1.1);
      pCirc(ctx, -5.6 + capeSway * 0.4, 6.2 + capeSway * 0.9, 1.5); ctx.fillStyle = '#ffd54f'; ctx.fill(); ink(ctx, '#3a2408', 1.1);
    }
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'cloth', 0.6, -17, -20, 22, 30);
      // 褶皱暗线（3 道）与受光折线
      ctx.strokeStyle = 'rgba(40,10,10,.6)'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-4.6, -15); ctx.quadraticCurveTo(-8.6, -4, -8.6 + capeSway * 0.5, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-8.2, -14); ctx.quadraticCurveTo(-11.6, -3, -12.2 + capeSway * 0.4, 5); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,176,146,.4)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(-3.2, -15.4); ctx.quadraticCurveTo(-5.6, -5, -4.8 + capeSway * 0.5, 6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-6.8, -13.6); ctx.quadraticCurveTo(-9.4, -4, -9.6 + capeSway * 0.5, 2.6); ctx.stroke();
      ctx.restore();
    }

    // ---------- 2. 双腿：板甲腿（远腿暗、近腿亮）+ 膝甲 + 铁靴 ----------
    const s1 = Math.sin(runPh), s2 = -s1;
    const drawLeg = (x0, s, back) => {
      const fx = x0 + (moving ? s * 4.2 : 0);
      const fy = 9.4 - (moving && s > 0 ? s * 3.2 : 0);
      const kx = (x0 + fx) * 0.5 + 1.2, ky = 4.0 - (moving ? Math.abs(s) * 0.8 : 0);
      // 腿干（股甲 + 胫甲）
      ctx.beginPath();
      ctx.moveTo(x0 - 0.5, -1.6);
      ctx.quadraticCurveTo(kx + 0.4, ky - 1.6, fx - 0.4, fy - 1.8);
      ctx.lineCap = 'round';
      ctx.strokeStyle = back
        ? F(ctx, low, 'h:legB', -6, -2, 6, 9, [0, '#5a6880', 0.55, '#3c475d', 1, '#1f2736'], '#3c475d')
        : F(ctx, low, 'h:legF', -6, -2, 6, 9, [0, '#d4e1f3', 0.4, '#8fa5c5', 0.78, '#4c607f', 1, '#2a364c'], '#7f95b6');
      ctx.lineWidth = 4.6; ctx.stroke();
      ctx.strokeStyle = back ? 'rgba(12,18,30,.55)' : 'rgba(18,28,46,.6)'; ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x0 + 0.6, -0.6);
      ctx.quadraticCurveTo(kx + 1.4, ky - 1.0, fx + 0.8, fy - 1.4);
      ctx.stroke();
      // 大腿甲亮面
      if (!low && !back) {
        ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.moveTo(x0 - 1.4, -0.6); ctx.quadraticCurveTo(kx - 0.9, ky - 1.8, fx - 1.4, fy - 2.4); ctx.stroke();
      }
      // 铁靴
      orb(ctx, low, back ? 'h:bootB' : 'h:bootF', fx + 1.3, fy + 0.1, 3.3, back ? '#8b98ad' : '#e6eefa', back ? '#4a556a' : '#7d93b4', '#1d2534', INK_H, 1.6, 0.62);
      if (!low) spec(ctx, fx + 0.7, fy - 0.7, 1.5, 0.6, -0.25, back ? 0.35 : 0.75);
      // 膝甲（护膝小盾片）
      orb(ctx, low, back ? 'h:kneeB' : 'h:kneeF', kx + 0.9, ky - 1.4, 2.2, back ? '#93a1b8' : '#f2f7ff', back ? '#52607a' : '#93a9c8', '#263349', INK_H, 1.3, 0.85);
      if (!low) { pCirc(ctx, kx + 0.9, ky - 1.4, 0.55); ctx.fillStyle = '#ffd54f'; ctx.fill(); }
    };
    drawLeg(-2.4, s2, true);
    drawLeg(2.6, s1, false);

    // ---------- 3. 甲裙（三片垂叶甲，随步微摆） ----------
    const tSw = moving ? Math.sin(runPh * 2) * 0.08 : Math.sin(time * 1.8) * 0.03;
    for (let i = 0; i < 3; i++) {
      const tx = (i - 1) * 3.8, tr = (i - 1) * 0.24 + tSw * (i - 1);
      ctx.save();
      ctx.translate(tx, -2.4);
      ctx.rotate(tr);
      ctx.beginPath();
      ctx.moveTo(-2.5, 0); ctx.lineTo(2.5, 0); ctx.lineTo(2.9, 4.6);
      ctx.quadraticCurveTo(1.4, 6.6, 0, 6.8); ctx.quadraticCurveTo(-1.4, 6.6, -2.9, 4.6);
      ctx.closePath();
      ctx.fillStyle = F(ctx, low, 'h:tasset' + i, -3, 0, 3, 6.8, [0, '#eef4ff', 0.35, '#a9bcd9', 0.72, '#5c7194', 1, '#2a3850'], '#8096b8');
      ctx.fill();
      if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'metal', 0.5, -4, 0, 8, 8); ctx.restore(); }
      ink(ctx, INK_H, 1.5);
      // 金边下沿 + 铆钉
      ctx.beginPath(); ctx.moveTo(-2.4, 4.9); ctx.quadraticCurveTo(0, 6.4, 2.4, 4.9);
      ink(ctx, '#ffd54f', 1.4);
      if (!low) { pCirc(ctx, 0, 1.4, 0.7); ctx.fillStyle = '#ffe08a'; ctx.fill(); }
      ctx.restore();
    }

    // ---------- 4. 胸甲（宽肩收腰弧面 + 中脊 + 腹甲分节 + 金纹章） ----------
    ctx.beginPath();
    ctx.moveTo(-8.4, -16.4);
    ctx.quadraticCurveTo(-9.6, -12, -7.8, -8.8);
    ctx.quadraticCurveTo(-6.8, -5.4, -5.6, -3.4);
    ctx.lineTo(5.8, -3.4);
    ctx.quadraticCurveTo(7.0, -5.4, 7.8, -8.6);
    ctx.quadraticCurveTo(9.4, -12, 8.4, -16.4);
    ctx.quadraticCurveTo(4.2, -18.6, 0.2, -18.4);
    ctx.quadraticCurveTo(-4.4, -18.6, -8.4, -16.4);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, 'h:cuirass', -8.6, -18.2, 8.6, -3.2, [0, '#f6faff', 0.22, '#cfdcf0', 0.5, '#93a9c8', 0.78, '#4e6387', 1, '#243350'], '#8ea4c4');
    ctx.fill();
    ink(ctx, INK_H, 1.8 * (2.1));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'metal', 0.62, -10, -19, 20, 17);
      // 右侧背光暗面（弧面转折）
      ctx.fillStyle = 'rgba(18,28,48,.32)';
      ctx.beginPath(); ctx.moveTo(3.6, -19); ctx.lineTo(10, -17); ctx.lineTo(9.4, -3); ctx.lineTo(2.6, -3); ctx.closePath(); ctx.fill();
      // 左肩至肋下的受光弧
      ctx.fillStyle = 'rgba(255,250,236,.30)';
      ctx.beginPath(); ctx.moveTo(-8.6, -16.4); ctx.quadraticCurveTo(-6.4, -13.4, -6.8, -9.6); ctx.quadraticCurveTo(-7.6, -8.4, -8.4, -9.6); ctx.quadraticCurveTo(-9.2, -13, -8.6, -16.4); ctx.closePath(); ctx.fill();
      // 胸甲中脊（keel）：亮线 + 暗线成对
      ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(1.0, -16.6); ctx.quadraticCurveTo(2.2, -11.4, 0.8, -5.2); ctx.stroke();
      ctx.strokeStyle = 'rgba(20,32,52,.62)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(2.3, -16.4); ctx.quadraticCurveTo(3.5, -11.4, 2.1, -5.2); ctx.stroke();
      // 腹甲分节：两道弧缝（上暗下亮成甲片搭接）
      for (const yy of [-8.8, -6.6]) {
        ctx.strokeStyle = 'rgba(18,28,48,.68)'; ctx.lineWidth = 1.35;
        ctx.beginPath(); ctx.moveTo(-6.6, yy); ctx.quadraticCurveTo(0.4, yy + 1.7, 6.8, yy - 0.2); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(-5.8, yy + 1.5); ctx.quadraticCurveTo(0.4, yy + 2.8, 6.0, yy + 1.1); ctx.stroke();
      }
      // 胸甲下缘内收暗影（AO）
      ctx.fillStyle = 'rgba(14,22,40,.35)';
      ctx.beginPath(); ctx.moveTo(-8, -3); ctx.lineTo(8, -3); ctx.lineTo(8, -4.6); ctx.quadraticCurveTo(0, -3.4, -8, -4.8); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    if (!low) {
      // 领口高光弧（左上受光轮廓）
      ctx.strokeStyle = 'rgba(255,252,240,.75)'; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-7.6, -15.6); ctx.quadraticCurveTo(-4.4, -17.6, -0.4, -17.8); ctx.stroke();
    }

    // 金纹章盾徽（胸口）+ 腰带 + 带扣
    pPoly(ctx, [0.8, -16.4, 4.4, -13.2, 0.8, -8.6, -2.8, -13.2]);
    ctx.fillStyle = F(ctx, low, 'h:crest', -2.8, -16.4, 4.4, -8.6, [0, '#fff8cc', 0.32, '#ffd54f', 0.68, '#d99a24', 1, '#7a4c10'], '#e2b552');
    ctx.fill();
    ink(ctx, '#4a2c0a', 1.8 * (1.25));
    if (!low) {
      ctx.save(); ctx.clip();
      ctx.fillStyle = 'rgba(255,255,255,.35)';
      ctx.beginPath(); ctx.moveTo(0.8, -16.4); ctx.lineTo(-2.8, -13.2); ctx.lineTo(0.8, -13.2); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    if (!low) {
      spec(ctx, 0.0, -14.1, 1.1, 0.6, -0.5, 0.85);
      ctx.strokeStyle = 'rgba(110,66,14,.9)'; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(0.8, -15.2); ctx.lineTo(0.8, -10.2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-1.2, -12.9); ctx.lineTo(2.8, -12.9); ctx.stroke();
    }
    // 腰带（皮革 + 金扣）
    pRr(ctx, -6.4, -5.0, 12.9, 2.8, 1.2);
    ctx.fillStyle = F(ctx, low, 'h:belt', -6.4, -5, 6.5, -2.2, [0, '#a87340', 0.5, '#70481f', 1, '#341c0c'], '#70481f');
    ctx.fill();
    if (!low) { ctx.save(); ctx.clip(); TEX(ctx, 'leather', 0.6, -7, -5.4, 14, 4); ctx.restore(); }
    ink(ctx, '#1e120a', 1.4);
    pRr(ctx, 1.2, -5.4, 3.6, 3.7, 1.0);
    ctx.fillStyle = F(ctx, low, 'h:buckle', 1.2, -5.4, 4.8, -1.7, [0, '#fff4b8', 0.45, '#e9be5c', 1, '#8a5a16'], '#e2b552');
    ctx.fill(); ink(ctx, '#4a2c0a', 1.1);
    if (!low) spec(ctx, 2.2, -4.6, 0.55, 0.55, 0, 0.9);

    // ---------- 5. 肩甲（双层叠片：下片暗、上片亮 + 金铆钉 + 高光） ----------
    const pauldron = (px, py, r, key) => {
      // 下叠片
      pEll(ctx, px, py + r * 0.58, r * 1.04, r * 0.6, 0.1);
      ctx.fillStyle = F(ctx, low, key + 'lo', px - r, py, px + r, py + r * 1.2, [0, '#b3c4de', 0.45, '#6b82a6', 1, '#26344c'], '#5f7497');
      ctx.fill();
      ink(ctx, INK_H, 1.7);
      // 上主片
      pEll(ctx, px, py, r, r * 0.82, -0.14);
      ctx.fillStyle = F(ctx, low, key, px - r, py - r, px + r, py + r, [0, '#fbfdff', 0.28, '#c2d2e8', 0.62, '#7a91b4', 1, '#2c3d59'], '#8ea4c4');
      ctx.fill();
      ink(ctx, INK_H, 1.8 * (1.9));
      if (!low) {
        ctx.save(); ctx.clip();
        TEX(ctx, 'metal', 0.55, px - r - 1, py - r - 1, r * 2 + 2, r * 2 + 2);
        ctx.fillStyle = 'rgba(16,26,44,.3)';
        ctx.beginPath(); ctx.ellipse(px + r * 0.45, py + r * 0.3, r * 0.9, r * 0.6, 0.2, 0, TAU); ctx.fill();
        ctx.restore();
        spec(ctx, px - r * 0.32, py - r * 0.34, r * 0.42, r * 0.19, -0.5, 0.85);
      }
      // 金沿弧 + 铆钉
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.ellipse(px, py + r * 0.58, r * 0.92, r * 0.5, 0.1, 0.35, 2.6); ctx.stroke();
      pCirc(ctx, px - r * 0.08, py + r * 0.1, r * 0.16);
      ctx.fillStyle = '#ffe08a'; ctx.fill();
      ink(ctx, '#5a3a10', 0.8);
    };
    pauldron(-8.3, -16.6, 4.5, 'h:paL');
    pauldron(8.5, -16.3, 4.1, 'h:paR');

    // ---------- 6. 纹章盾（海军蓝盾面 + 金边 + 盾心浮雕 + 铆钉；前摇时盾微收） ----------
    const shieldBob = moving ? Math.sin(runPh + Math.PI) * 1.2 : 0;
    ctx.save();
    ctx.translate(-9.6, -6.8 + shieldBob - (inWindup ? 1.6 * wprog : 0));
    ctx.rotate(-0.08);
    ctx.beginPath();
    ctx.moveTo(-5.2, -6.8); ctx.quadraticCurveTo(0, -8.5, 5.2, -6.8);
    ctx.quadraticCurveTo(5.9, 0.6, 3.7, 4.6);
    ctx.quadraticCurveTo(1.3, 7.4, 0, 7.9);
    ctx.quadraticCurveTo(-1.3, 7.4, -3.7, 4.6);
    ctx.quadraticCurveTo(-5.9, 0.6, -5.2, -6.8);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, 'h:shield', -5.4, -8, 5.4, 8, [0, '#7fb2e6', 0.24, '#4a80bf', 0.58, '#2b568c', 1, '#12294a'], '#2c5f9e');
    ctx.fill();
    ink(ctx, '#0d1a2e', 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'metal', 0.5, -7, -9, 14, 18);
      // 左上弧面反光带（宽柔和）
      ctx.globalAlpha = 0.3; ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.ellipse(-1.8, -1.8, 2.3, 5.4, 0.42, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.16;
      ctx.beginPath(); ctx.ellipse(-2.8, -2.4, 1.1, 4.4, 0.42, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
      // 右侧背光面
      ctx.fillStyle = 'rgba(6,16,36,.34)';
      ctx.beginPath(); ctx.moveTo(0.6, -8.6); ctx.lineTo(7, -7); ctx.lineTo(6, 9); ctx.lineTo(0.2, 9); ctx.closePath(); ctx.fill();
      // 盾沿厚度暗边
      ctx.strokeStyle = 'rgba(8,16,32,.5)'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(3.4, -6.2); ctx.quadraticCurveTo(4.6, 0.8, 2.4, 4.2); ctx.stroke();
      ctx.restore();
    }
    // 金边（内嵌盾面）
    ctx.beginPath();
    ctx.moveTo(-3.9, -5.2); ctx.quadraticCurveTo(0, -6.5, 3.9, -5.2);
    ctx.quadraticCurveTo(4.4, 0.2, 2.6, 3.4);
    ctx.quadraticCurveTo(0.9, 5.4, 0, 5.9);
    ctx.quadraticCurveTo(-0.9, 5.4, -2.6, 3.4);
    ctx.quadraticCurveTo(-4.4, 0.2, -3.9, -5.2);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, 'h:shin', -3.9, -6, 4, 6, [0, '#3568a2', 0.5, '#22497a', 1, '#10284a'], '#1d3f6b');
    ctx.fill();
    ink(ctx, '#ffd54f', 1.6);
    if (!low) {
      ctx.strokeStyle = 'rgba(255,224,138,.55)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(-3.4, -4.6); ctx.lineTo(-3.4, -0.4); ctx.stroke();
    }
    // 纹章：金色立剑 + 翼饰
    ctx.strokeStyle = '#3a2508'; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, -4.0); ctx.lineTo(0, 3.6); ctx.stroke();
    ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, -4.0); ctx.lineTo(0, 3.6); ctx.stroke();
    ctx.strokeStyle = '#3a2508'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(-2.4, -1.9); ctx.lineTo(2.4, -1.9); ctx.stroke();
    ctx.strokeStyle = '#ffe08a'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(-2.4, -1.9); ctx.lineTo(2.4, -1.9); ctx.stroke();
    if (!low) {
      ctx.fillStyle = '#ffd54f';
      pPoly(ctx, [0, -5.6, 1.1, -4.0, -1.1, -4.0]); ctx.fill();
      pCirc(ctx, 0, -5.2, 0.5); ctx.fillStyle = '#fff6cc'; ctx.fill();
    }
    // 盾心浮雕（金凸圆）+ 四角铆钉
    orb(ctx, low, 'h:boss', 0, -0.4, 2.3, '#fff8d4', '#ffd54f', '#96601a', '#4a2c0a', 1.2);
    if (!low) spec(ctx, -0.7, -1.1, 0.8, 0.45, -0.5, 0.9);
    for (const p of [[-3.3, -4.9], [3.3, -4.9], [-2.6, 2.9], [2.6, 2.9]]) {
      pCirc(ctx, p[0], p[1], 0.72); ctx.fillStyle = '#ffe08a'; ctx.fill(); ink(ctx, '#5a3a10', 0.8);
    }
    ctx.restore();

    // ---------- 7. 头盔 + 露脸 + 盔饰 + 红缨 ----------
    // 护颈
    pRr(ctx, -1.8, -18.8, 6.2, 3.2, 1.4);
    ctx.fillStyle = F(ctx, low, 'h:gorget', -2, -19, 4.4, -15.6, [0, '#5a6d8c', 0.5, '#394a66', 1, '#1c2638'], '#394a66');
    ctx.fill(); ink(ctx, INK_H, 1.5);
    // 盔体（圆顶 + 后颈护片）
    ctx.beginPath();
    ctx.moveTo(-5.2, -17.4);
    ctx.bezierCurveTo(-6.8, -22.4, -4.8, -27.8, 0.2, -28.2);
    ctx.bezierCurveTo(4.4, -28.6, 7.6, -25.8, 7.5, -21.6);
    ctx.bezierCurveTo(7.4, -18.8, 6.6, -16.4, 5.4, -15.2);
    ctx.bezierCurveTo(3.6, -13.6, -2.0, -13.4, -3.8, -14.8);
    ctx.bezierCurveTo(-4.6, -15.6, -5.2, -16.4, -5.2, -17.4);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, 'h:helm', -6, -28, 7, -14, [0, '#ffffff', 0.2, '#e3ecf8', 0.48, '#a9bdd8', 0.76, '#587292', 1, '#22314a'], '#9fb2cc');
    ctx.fill();
    ink(ctx, INK_H, 1.8 * (2.2));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'metal', 0.45, -7, -29, 15, 16);
      ctx.fillStyle = 'rgba(16,26,46,.3)';
      ctx.beginPath(); ctx.moveTo(2.6, -30); ctx.lineTo(9, -28); ctx.lineTo(8, -12); ctx.lineTo(2, -12); ctx.closePath(); ctx.fill();
      ctx.restore();
      // 盔顶高光
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-3.2, -24.6); ctx.quadraticCurveTo(-1.2, -27.4, 1.4, -27.6); ctx.stroke();
    }
    // 面庞（露脸，供 _drawFace 五官绘制）
    orb(ctx, low, 'h:face', 3.35, -17.5, 4.5, '#ffedc9', '#f2ca9c', '#a86c46', INK_H, 1.7, 1.04);
    if (!low) {
      // 颊侧暗影（盔檐投影）
      ctx.save(); ctx.beginPath(); ctx.ellipse(3.35, -17.5, 4.5, 4.68, 0, 0, TAU); ctx.clip();
      ctx.fillStyle = 'rgba(120,64,34,.35)';
      ctx.beginPath(); ctx.ellipse(4.6, -14.4, 4.4, 2.4, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(96,52,28,.3)';
      ctx.fillRect(-2, -22.4, 12, 2.4);
      ctx.restore();
    }
    const HS = this._HS;
    HS.flashA = 0; HS.hitK = P.hurtK || 0; HS.wind = wind; HS.stun = false; HS.low = low; HS.cryK = 0;
    this._drawFace(ctx, 3.9, -17.4, 4.5, HS, FACE_SPEC.knight);
    // 盔檐 / 眉甲（压住前额，arc 形横条）
    ctx.beginPath();
    ctx.moveTo(-4.2, -20.9); ctx.quadraticCurveTo(2.0, -23.4, 7.3, -21.4);
    ctx.lineTo(7.5, -19.4); ctx.quadraticCurveTo(2.0, -21.4, -3.8, -19.2);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, 'h:brow', -4, -23.4, 7.5, -19, [0, '#e9f1fb', 0.4, '#a7bbd6', 0.8, '#52688a', 1, '#2c3c56'], '#8ea4c4');
    ctx.fill();
    ink(ctx, INK_H, 1.6);
    if (!low) { ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-2.6, -21.5); ctx.quadraticCurveTo(1.6, -22.6, 5.6, -21.9); ctx.stroke(); }
    // 护鼻（金色脊条）
    pPoly(ctx, [4.6, -21.6, 5.8, -21.2, 5.6, -15.6, 4.4, -15.8]);
    ctx.fillStyle = F(ctx, low, 'h:nasal', 4.4, -21.6, 5.8, -15.6, [0, '#fff2b0', 0.45, '#e2b552', 1, '#8a5a16'], '#e2b552');
    ctx.fill(); ink(ctx, '#3a2408', 1.2);
    // 护颊（右侧弧面甲）
    ctx.beginPath();
    ctx.moveTo(6.0, -20.6); ctx.quadraticCurveTo(7.9, -19.4, 7.6, -16.8);
    ctx.quadraticCurveTo(7.4, -15.4, 6.0, -15.0); ctx.quadraticCurveTo(6.4, -17.8, 6.0, -20.6);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, 'h:cheek', 6, -20.6, 8, -15, [0, '#dbe6f5', 0.5, '#8ea4c4', 1, '#3a4e6e'], '#8ea4c4');
    ctx.fill(); ink(ctx, INK_H, 1.3);
    // 盔脊金冠饰（自额至后脑的弧形冠条）
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-4.6, -24.2); ctx.quadraticCurveTo(-1.6, -30.4, 4.0, -28.4);
    ink(ctx, '#3a260c', 3.4);
    ctx.beginPath(); ctx.moveTo(-4.6, -24.2); ctx.quadraticCurveTo(-1.6, -30.4, 4.0, -28.4);
    ink(ctx, '#f0c25c', 1.9);
    if (!low) { ctx.strokeStyle = 'rgba(255,250,214,.85)'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(-4.0, -24.6); ctx.quadraticCurveTo(-1.2, -29.6, 3.6, -27.9); ctx.stroke(); }
    // 红缨（随跑动后曳 + 前摇上扬）
    const plumeSway = (moving ? Math.sin(runPh - 0.8) * 1.9 : Math.sin(time * 5) * 1.5) * mo;
    ctx.beginPath();
    ctx.moveTo(-0.4, -27.2);
    ctx.bezierCurveTo(-3.2, -32.8, -9.6, -31.6, -10.8 + plumeSway, -26.2 - (inWindup ? 1.6 * wprog : 0));
    ctx.bezierCurveTo(-7.2, -28.2, -4.2, -28.8, -2.2, -27.0);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, 'h:plume', -11, -32, 0, -26, [0, '#ff7a5c', 0.32, '#e04a3a', 0.7, '#a32a24', 1, '#5a1414'], '#e04a3a');
    ctx.fill();
    ink(ctx, '#3a0e0e', 1.8 * (1.6));
    if (!low) {
      ctx.save(); ctx.clip();
      TEX(ctx, 'fur', 0.6, -12, -33, 12, 8);
      ctx.strokeStyle = 'rgba(255,190,150,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-1.4, -28.2); ctx.quadraticCurveTo(-5.2, -30.6, -8.6 + plumeSway * 0.8, -27.6); ctx.stroke();
      ctx.strokeStyle = 'rgba(70,14,14,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-2.0, -27.4); ctx.quadraticCurveTo(-6.4, -28.2, -9.6 + plumeSway, -26.0); ctx.stroke();
      ctx.restore();
    }

    // ---------- 8. 持剑臂 + 长剑（前摇举剑蓄势 / 劈下 / 挥砍弧光，沿用原相位） ----------
    const gy = inWindup ? -10 - 3.5 * wprog * (2 - wprog) : -10;
    // 上臂 + 护臂（肘甲）
    ctx.beginPath();
    ctx.moveTo(7.3, -15.4); ctx.quadraticCurveTo(9.6, -13.2, 7.4, gy - 0.4);
    ctx.lineCap = 'round';
    ctx.strokeStyle = low ? '#7f95b6' : LG(ctx, 'h:arm', 4.4, -16, 10, -9, [0, '#c6d5ea', 0.45, '#7f95b6', 1, '#2e3e58']);
    ctx.lineWidth = 3.5; ctx.stroke();
    ctx.strokeStyle = 'rgba(20,30,48,.6)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(8.4, -14.8); ctx.quadraticCurveTo(8.8, -12.4, 8.2, gy - 1.2); ctx.stroke();
    // 肘甲金钉 + 铁手套
    orb(ctx, low, 'h:couter', 8.9, -12.9, 1.9, '#f6faff', '#aabedb', '#3c5072', INK_H, 1.2, 0.85);
    orb(ctx, low, 'h:gaunt', 7.1, gy - 0.2, 2.35, '#f6faff', '#a5bad8', '#2f4260', INK_H, 1.5);

    // 长剑（叶形刃 + 血槽 + 菱形护手 + 皮革握柄 + 圆首）
    const sway = moving && !inWindup ? Math.sin(runPh) * 0.12 : idle && !inWindup ? Math.sin(time * 2.1) * 0.035 : 0;
    let sAng = -0.5 - wind * 0.9 + sway;
    if (inWindup) {
      const e = wprog * wprog * (3 - 2 * wprog);
      sAng = -0.5 - 0.6 * e;
    } else if (since < 0.3) {
      sAng += 2.1 * Math.exp(-since / 0.09);
    }
    ctx.save();
    ctx.translate(7.1, gy);
    ctx.rotate(sAng);
    // 握柄（皮革缠带）
    pRr(ctx, -1.35, -1.0, 2.7, 5.6, 1.1);
    ctx.fillStyle = F(ctx, low, 'h:grip', -1.4, -1, 1.4, 4.6, [0, '#a06c3c', 0.5, '#6e4520', 1, '#331c0c'], '#6e4520');
    ctx.fill(); ink(ctx, '#1e120a', 1.3);
    if (!low) {
      ctx.strokeStyle = 'rgba(40,22,10,.7)'; ctx.lineWidth = 0.9;
      for (let yy = 0.2; yy < 4.4; yy += 1.15) { ctx.beginPath(); ctx.moveTo(-1.2, yy); ctx.lineTo(1.2, yy + 0.6); ctx.stroke(); }
    }
    // 圆首（金）
    orb(ctx, low, 'h:pommel', 0, 5.2, 1.8, '#fff8d0', '#e9bc58', '#8a5a16', '#3a2408', 1.2, 0.95);
    // 护手（两端微翘的金十字）
    ctx.beginPath();
    ctx.moveTo(-5.0, -2.0); ctx.quadraticCurveTo(-4.6, -3.6, -3.4, -3.0);
    ctx.lineTo(3.4, -3.0); ctx.quadraticCurveTo(4.6, -3.6, 5.0, -2.0);
    ctx.quadraticCurveTo(4.2, -1.4, 3.4, -1.6); ctx.lineTo(-3.4, -1.6); ctx.quadraticCurveTo(-4.2, -1.4, -5.0, -2.0);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, 'h:guard', -5, -3.6, 5, -1.4, [0, '#fff6c2', 0.38, '#f0c25c', 0.72, '#c08c2c', 1, '#7a4c10'], '#e2b552');
    ctx.fill(); ink(ctx, '#3a2408', 1.3);
    if (!low) { spec(ctx, -2.4, -2.6, 1.4, 0.4, -0.1, 0.8); }
    // 剑刃（叶形 + 横向金属渐变：左亮右暗 + 中脊血槽）
    ctx.beginPath();
    ctx.moveTo(-2.45, -2.9); ctx.lineTo(2.45, -2.9);
    ctx.lineTo(2.15, -13.4); ctx.quadraticCurveTo(1.5, -18.6, 0, -22.4);
    ctx.quadraticCurveTo(-1.5, -18.6, -2.15, -13.4);
    ctx.closePath();
    ctx.fillStyle = F(ctx, low, 'h:blade', -2.45, -12, 2.45, -12, [0, '#ffffff', 0.28, '#e8f1fd', 0.52, '#a9bfdb', 0.78, '#64809f', 1, '#35496a'], '#cfdcee');
    ctx.fill();
    ink(ctx, '#1a2740', 1.5);
    if (!low) {
      // 血槽
      ctx.strokeStyle = 'rgba(40,58,88,.6)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0.3, -4.2); ctx.lineTo(0.3, -16.8); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(-1.4, -4.0); ctx.lineTo(-1.3, -12.6); ctx.stroke();
      // 刃尖
      ctx.fillStyle = '#ffffff';
      pPoly(ctx, [0, -22.4, 0.5, -19.6, -0.5, -19.6]); ctx.fill();
    }
    if (inWindup && !low) {
      // 剑刃白光累积 + 剑尖辉光（随前摇进度增强）
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.2 + 0.65 * wprog).toFixed(3) + ')';
      ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(0, -21); ctx.stroke();
      ctx.fillStyle = 'rgba(200,240,255,' + (0.06 + 0.32 * wprog).toFixed(3) + ')';
      pCirc(ctx, 0, -21.4, 2.5 + 3.2 * wprog); ctx.fill();
      ctx.fillStyle = 'rgba(190,235,255,' + (0.55 + 0.35 * wprog).toFixed(3) + ')';
      for (let k = 0; k < 3; k++) {
        const ma = (time * (2.2 + k * 0.8) + k * 2.09) % TAU;
        const d = (1 - wprog) * (10 + k * 3) + 2.5;
        pCirc(ctx, Math.cos(ma) * d, -21 + Math.sin(ma) * d * 0.65, 1.4 + 0.6 * wprog); ctx.fill();
      }
    }
    ctx.restore();
    // 挥砍轨迹弧光（劈下 0.12s 白青残影）
    if (since < 0.12 && !low) {
      const q = since / 0.12;
      const pa = ctx.globalAlpha;
      ctx.globalAlpha = pa * (1 - q) * 0.7;
      ctx.strokeStyle = '#eaf6ff'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(2, -10, 17, -0.5 + q * 1.5, 0.9 + q * 1.5); ctx.stroke();
      ctx.strokeStyle = 'rgba(160,220,255,.8)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(2, -10, 19, -0.45 + q * 1.5, 0.8 + q * 1.5); ctx.stroke();
      ctx.globalAlpha = pa;
    }
  }

  _drawHeroRespawn(ctx, h, time) {
    const x = h.homeX * CELL, y = h.homeY * CELL;
    ctx.save();
    ctx.globalAlpha = 0.6;
    ctx.strokeStyle = '#ffe9a6'; ctx.lineWidth = 2; ctx.setLineDash([4, 5]);
    ctx.beginPath(); ctx.ellipse(x, y + 6, 16, 9, 0, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = '#fff3b0'; ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.ceil(Math.max(0, h.respawn))), x, y + 5);
    ctx.restore();
  }

  _drawHeroTarget(ctx, h, time) {
    const tx = h.moveTarget.x * CELL, ty = h.moveTarget.y * CELL;
    const p = 0.5 + 0.5 * Math.sin(time * 8);
    ctx.save();
    ctx.globalAlpha = 0.55 + 0.25 * p;
    ctx.strokeStyle = '#ffe08a'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.ellipse(tx, ty + 4, 12 + 3 * p, 6 + 1.5 * p, 0, 0, TAU); ctx.stroke();
    this._line(ctx, tx - 5, ty + 4, tx + 5, ty + 4);
    this._line(ctx, tx, ty - 1, tx, ty + 9);
    ctx.restore();
  }

  drawSkillPreview(ctx, pv, time) {
    const cx = pv.x * CELL, cy = pv.y * CELL, r = pv.range * CELL;
    const col = pv.color || '#ffd54f';
    ctx.save();
    ctx.globalAlpha = 0.10 + 0.04 * Math.sin(time * 6);
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = col; ctx.lineWidth = 2.4;
    ctx.setLineDash([10, 8]);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(3, r - 6), 0, TAU); ctx.stroke();
    ctx.globalAlpha = 0.9;
    this._line(ctx, cx - 9, cy, cx + 9, cy);
    this._line(ctx, cx, cy - 9, cx, cy + 9);
    ctx.restore();
  }

  // ---------- 动态环境（② 层） ----------

  _torch(ctx, x, y, time, seed) {
    const mo = this.motion;
    const fk = 1 + 0.18 * Math.sin(time * 56 + seed * 2.1) * mo;
    this._glowAt(ctx, '#ffb347', x, y - 4, 26 * fk, 0.45 + 0.15 * Math.sin(time * 13 + seed) * mo);
    this._flame(ctx, x, y, 4.2, 12 * fk, time * 30 + seed, 1);
  }

  // 云影：两片柔和阴影缓慢横移（层 ① 之上、实体之下）
  drawClouds(ctx, time) {
    if (this.lowFx || this.reduced || !this._cloud) return;
    const cloud = this._cloudFor();
    if (!cloud) return;
    const drift = (time * 12) % (W + 1000);
    ctx.save();
    ctx.globalAlpha = 0.15;
    ctx.drawImage(cloud, drift - 1000, -70, 1000, 470);
    const drift2 = ((time * 8 + 1900) % (W + 1200));
    ctx.globalAlpha = 0.11;
    ctx.drawImage(cloud, drift2 - 1200, 220, 1200, 560);
    ctx.restore();
  }

  // 主题云影精灵（按当前主题惰性烘焙缓存）
  _cloudFor() {
    const th = SCENE.theme;
    if (!THEME_META[th]) return this._cloud;
    if (!this._clouds) this._clouds = {};
    if (!this._clouds[th]) this._clouds[th] = this._makeCloudSprite(THEME_META[th].cloud);
    return this._clouds[th];
  }

  drawAmbient(ctx, time) {
    const mo = this.motion;
    const th = SCENE.theme;
    const tm = themeMeta();
    const pt0 = PATH.points[0];
    const sx = pt0.x * CELL, sy = pt0.y * CELL;
    // 出生口红雾呼吸 1.6Hz（α0.20–0.30；色相随主题：雪原冷雾 / 沼泽赤雾 / 沙漠尘雾）
    const mistCol = tm ? tm.mist : '#a8321e';
    const mistFill = tm ? tm.mistFill : '#be3c28';
    const mist = 0.25 + 0.05 * Math.sin(time * TAU * 1.6);
    this._glowAt(ctx, mistCol, sx + 8, sy + 16, 48, mist * 1.5);
    ctx.save();
    ctx.globalAlpha = 0.20 + 0.10 * Math.sin(time * TAU * 1.6 + 1);
    ctx.fillStyle = mistFill;
    ctx.beginPath(); ctx.ellipse(sx + 8, sy + 26, 17, 13, 0, 0, TAU); ctx.fill();
    ctx.restore();
    // 火把：出生口 2 + 基地 2
    this._torch(ctx, sx - 24, sy + 4, time, 1);
    this._torch(ctx, sx + 38, sy + 6, time, 2);
    const ptE = PATH.points[PATH.points.length - 1];
    const bx = ptE.x * CELL, by = ptE.y * CELL;
    this._torch(ctx, bx - 62, by + 12, time, 3);
    this._torch(ctx, bx - 18, by + 16, time, 4);
    // 基地金旗（顶点 y 偏移 sin(time*5)*2）
    const wave = Math.sin(time * 5) * 2 * mo;
    ctx.fillStyle = '#ffd54f';
    ctx.beginPath();
    ctx.moveTo(bx + 2, by - 106);
    ctx.lineTo(bx + 16, by - 101 + wave);
    ctx.lineTo(bx + 2, by - 94);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff0b0';
    ctx.beginPath();
    ctx.moveTo(bx + 2, by - 104);
    ctx.lineTo(bx + 11, by - 101 + wave * 0.6);
    ctx.lineTo(bx + 2, by - 98);
    ctx.closePath(); ctx.fill();
    // 水面微光（经典关固定点位；新主题沿场景水体相对取点）
    const glintCol = tm ? tm.water.glint : '#eaf7f7';
    if (!THEME_CUSTOM[th]) {
      const glint = [[12.4, 4.1], [13.2, 5.9], [15.4, 7.0], [18.6, 7.15], [21.3, 7.1], [24.2, 7.5]];
      for (let i = 0; i < glint.length; i++) {
        const a = 0.3 + 0.25 * Math.sin(time * 2.2 + i * 1.3) * mo;
        if (a <= 0.02) continue;
        const gx = glint[i][0] * CELL, gy = glint[i][1] * CELL;
        ctx.save();
        ctx.globalAlpha = Math.min(1, a);
        ctx.strokeStyle = glintCol; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(gx, gy, 9 + 3 * Math.sin(time * 1.3 + i), 2.6, 0.2, Math.PI * 1.05, Math.PI * 1.75); ctx.stroke();
        ctx.restore();
      }
    } else if (STREAM.length > 1 && th !== 'dunes') {
      for (let i = 0; i < 5; i++) {
        const fi = (0.1 + i * 0.18) * (STREAM.length - 1);
        const i0 = Math.floor(fi), f = fi - i0;
        const a2 = STREAM[i0], b2 = STREAM[Math.min(STREAM.length - 1, i0 + 1)];
        const gx = lerp(a2[0], b2[0], f) * CELL, gy = lerp(a2[1], b2[1], f) * CELL;
        const a = 0.22 + 0.18 * Math.sin(time * 2.2 + i * 1.3) * mo;
        if (a <= 0.02) continue;
        ctx.save();
        ctx.globalAlpha = Math.min(1, a);
        ctx.strokeStyle = glintCol; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(gx, gy, 8 + 3 * Math.sin(time * 1.3 + i), 2.4, 0.2, Math.PI * 1.05, Math.PI * 1.75); ctx.stroke();
        ctx.restore();
      }
      if (POND.rx > 0.01) {
        const a = 0.25 + 0.2 * Math.sin(time * 1.9 + 2) * mo;
        ctx.save();
        ctx.globalAlpha = Math.max(0, a);
        ctx.strokeStyle = glintCol; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(POND.x * CELL, POND.y * CELL, POND.rx * CELL * 0.5, POND.ry * CELL * 0.5, 0.2, Math.PI * 1.05, Math.PI * 1.75);
        ctx.stroke();
        ctx.restore();
      }
    }
    // 池塘涟漪（2 圈循环扩散；新主题以水潭中心为心）
    if (!this.lowFx && !THEME_CUSTOM[th] && th !== 'marsh') {
      for (let k = 0; k < 2; k++) {
        const u = ((time * 0.26 + k * 0.5) % 1);
        const rx = 7 + u * 26;
        const px = (24.1 + (k ? 0.35 : -0.3)) * CELL, py = (7.6 + (k ? 0.05 : -0.06)) * CELL;
        ctx.save();
        ctx.globalAlpha = (1 - u) * 0.42;
        ctx.strokeStyle = '#eaf7f7'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.ellipse(px, py, rx, rx * 0.42, 0, 0, TAU); ctx.stroke();
        ctx.restore();
      }
    } else if (!this.lowFx && POND.rx > 0.01 && (th === 'marsh' || th === 'dunes')) {
      for (let k = 0; k < 2; k++) {
        const u = ((time * 0.26 + k * 0.5) % 1);
        const rx = 6 + u * POND.rx * CELL * 0.55;
        const px = POND.x * CELL + (k ? 6 : -6), py = POND.y * CELL + (k ? 3 : -2);
        ctx.save();
        ctx.globalAlpha = (1 - u) * 0.36;
        ctx.strokeStyle = th === 'marsh' ? 'rgba(220,232,208,.8)' : 'rgba(240,250,230,.8)';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.ellipse(px, py, rx, rx * 0.42, 0, 0, TAU); ctx.stroke();
        ctx.restore();
      }
    }
    // T17b-2b 主题动态点缀：雪岭飘雪 + 营火 / 沼泽孢子明灭
    if (!this.lowFx) {
      if (th === 'frost') {
        // 轻量飘雪：26 片，哈希驱动 + 时间平移，零分配
        ctx.fillStyle = 'rgba(240,248,255,.75)';
        for (let i = 0; i < 26; i++) {
          const u1 = hash1(i * 7.31 + 0.7), u2 = hash1(i * 13.7 + 2.1);
          let fx = u1 * W + Math.sin(time * (0.3 + u2 * 0.3) + i * 1.7) * 30 + time * (12 + u2 * 20);
          fx = fx % W;
          if (fx < 0) fx += W;
          let fy = u2 * H + time * (24 + u1 * 30);
          fy = fy % H;
          ctx.beginPath();
          ctx.arc(fx, fy, 1.2 + u1 * 1.6, 0, TAU);
          ctx.fill();
        }
        // 哨隘营火（位置由主题装饰烘焙写入）
        if (CAMPFIRE.on) {
          this._glowAt(ctx, '#ff9c4a', CAMPFIRE.x, CAMPFIRE.y - 8, 30, 0.30 + 0.08 * Math.sin(time * 9));
          this._flame(ctx, CAMPFIRE.x, CAMPFIRE.y - 2, 6.5, 13 + 2.5 * Math.sin(time * 8.2), time * 9.5, 0.92);
        }
      } else if (th === 'marsh') {
        // 萤光孢子明灭 6 点（毒绿呼吸）
        for (let i = 0; i < 6; i++) {
          const u1 = hash1(i * 9.13 + 3.7), u2 = hash1(i * 21.7 + 1.3);
          const gx = (0.08 + u1 * 0.84) * W, gy = (0.08 + u2 * 0.84) * H;
          const a = 0.25 + 0.3 * (0.5 + 0.5 * Math.sin(time * 1.6 + i * 2.1)) * mo;
          ctx.save();
          ctx.globalAlpha = a;
          ctx.fillStyle = '#7bbf5a';
          ctx.beginPath(); ctx.arc(gx, gy, 1.8, 0, TAU); ctx.fill();
          ctx.globalAlpha = a * 0.35;
          ctx.strokeStyle = '#7bbf5a'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(gx, gy, 4.2, 0, TAU); ctx.stroke();
          ctx.restore();
        }
      }
    }
    // 蝴蝶 4 只（雪岭不放：雪原无蝶；花丛/草地附近盘旋，远离路面，不与敌人混淆）
    if (!this.lowFx && th !== 'frost') {
      // 蝴蝶 4 只（花丛/草地附近盘旋，远离路面，不与敌人混淆）
      const flies = [[5.4, 6.4, 0, '#fff3b0'], [15.2, 5.4, 1.7, '#ffd1dc'], [21.9, 5.3, 3.1, '#ffe08a'], [30.1, 6.6, 4.4, '#cfe6ff']];
      for (let i = 0; i < flies.length; i++) {
        const f = flies[i];
        const bx = (f[0] + Math.sin(time * 0.55 + f[2]) * 0.72 + Math.sin(time * 1.7 + f[2]) * 0.1) * CELL;
        const by = (f[1] + Math.cos(time * 0.47 + f[2] * 1.3) * 0.4 + Math.sin(time * 2.1 + f[2]) * 0.08) * CELL;
        const flap = 0.25 + Math.abs(Math.sin(time * 12 + f[2])) * 0.85 * mo;
        const tilt = Math.sin(time * 0.55 + f[2]) * 0.5;
        ctx.save();
        ctx.translate(bx + Math.sin(time * 1.4 + i) * 2, by - 6 + Math.cos(time * 1.9 + i) * 2);
        ctx.rotate(tilt);
        ctx.fillStyle = f[3]; ctx.strokeStyle = 'rgba(90,70,40,.55)'; ctx.lineWidth = 0.8;
        ctx.beginPath(); ctx.ellipse(-3.4 * flap, -1.6, 3.6 * flap + 0.8, 3.2, -0.45, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(3.4 * flap, -1.6, 3.6 * flap + 0.8, 3.2, 0.45, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,.55)';
        ctx.beginPath(); ctx.arc(-3.6 * flap, -2.4, 1.2, 0, TAU); ctx.arc(3.6 * flap, -2.4, 1.2, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#4a3a26'; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
        this._line(ctx, 0, -3.2, 0, 3.2);
        ctx.restore();
        ctx.fillStyle = 'rgba(20,40,20,.12)';
        ctx.beginPath(); ctx.ellipse(bx, by + 6, 3.2, 1.2, 0, 0, TAU); ctx.fill();
      }
    }
  }

  // ---------- 燃烧区（① 层） ----------

  drawZone(ctx, z, time) {
    const cx = z.x * CELL, cy = z.y * CELL, R = z.r * CELL;
    const rem = z.remaining;
    const shrink = rem < 0.6 ? Math.max(0, rem / 0.6) : 1;
    ctx.save();
    if (z.venom) {
      // T36 毒云：墨绿雾团 + 上升毒泡
      const a0 = ctx.globalAlpha;
      if (!this.lowFx) this._glowAt(ctx, '#9bd85a', cx, cy, R * 1.35, 0.16 + 0.04 * Math.sin(time * 6 + z.x));
      ctx.globalAlpha = a0 * 0.22;
      ctx.fillStyle = '#6fa83a';
      ctx.beginPath();
      for (let i = 0; i <= 10; i++) {
        const k = i % 10, ang = k * TAU / 10;
        const rr = R * (0.82 + 0.12 * Math.sin(k * 2.1 + z.x * 5 + z.y * 3 + time * 0.8));
        const px = cx + Math.cos(ang) * rr, py = cy + Math.sin(ang) * rr * 0.52;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.fill();
      ctx.globalAlpha = a0 * 0.55 * shrink;
      ctx.strokeStyle = '#b8e86a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(cx, cy, R * 0.86, R * 0.44, 0, 0, TAU); ctx.stroke();
      // 毒泡 6（lowFx 减半 + 关）
      const n = this.lowFx ? 2 : 7;
      for (let k = 0; k < n; k++) {
        const u = ((time * 0.55 + k * 0.37) % 1);
        const h1 = hash1(k * 3.7 + z.x * 9.1), h2 = hash1(k * 5.3 + z.y * 7.7);
        const bx = cx + (h1 - 0.5) * 1.5 * R + Math.sin(time * 2.4 + k) * 5;
        const by = cy + (h2 - 0.5) * 0.7 * R - u * 34 * shrink;
        ctx.globalAlpha = a0 * (1 - u) * 0.85;
        pCirc(ctx, bx, by, 2.4 + 2.2 * h1); ctx.fillStyle = 'rgba(190,240,120,.55)'; ctx.fill();
        ctx.strokeStyle = '#5f9a34'; ctx.lineWidth = 1; ctx.stroke();
      }
      ctx.globalAlpha = a0;
      ctx.restore();
      return;
    }
    // 边缘柔光
    if (!this.lowFx) this._glowAt(ctx, '#ff8c42', cx, cy, R * 1.35, 0.2 + 0.04 * Math.sin(time * 9 + z.x));
    // 地面不规则焦斑（无虚线圈）
    ctx.fillStyle = 'rgba(60,38,20,.32)';
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) {
      const k = i % 8;
      const ang = k * TAU / 8;
      const rr = R * (0.82 + 0.1 * Math.sin(k * 2.3 + z.x * 7 + z.y * 3));
      const px = cx + Math.cos(ang) * rr, py = cy + Math.sin(ang) * rr * 0.55;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    // 火舌簇（4–6 簇，lowFx 减半）
    const clusters = (this.lowFx ? 2 : 4) + (Math.sin(z.x * 5.1 + z.y * 2.7) > 0 ? (this.lowFx ? 1 : 2) : 0);
    for (let c = 0; c < clusters; c++) {
      const h1 = hash1(c * 5.13 + z.x * 11.3), h2 = hash1(c * 9.71 + z.y * 7.9);
      const bx = cx + (h1 - 0.5) * 1.5 * R, by = cy + (h2 - 0.5) * 0.8 * R;
      const baseH = (10 + 10 * h2) * shrink * (1 + 0.1 * Math.sin(time * 3 + c));
      this._flame(ctx, bx, by, 8 + 5 * h1, baseH, time * 10 + c * 1.7, 0.92);
    }
    // 上升火星 6（lowFx 关）
    if (!this.lowFx) {
      ctx.fillStyle = '#ffd54f';
      for (let k = 0; k < 6; k++) {
        const u = ((time * 0.8 + k * 0.37) % 1);
        const h1 = hash1(k * 3.1 + z.x), h2 = hash1(k * 7.3 + z.y);
        const ex = cx + (h1 - 0.5) * 1.5 * R + Math.sin(time * 5 + k) * 6;
        const ey = cy - u * 58 * shrink * (0.6 + 0.4 * h2);
        const pa = ctx.globalAlpha;
        ctx.globalAlpha = pa * (1 - u) * 0.85;
        ctx.beginPath(); ctx.arc(ex, ey, 2.2 - 1.2 * u, 0, TAU); ctx.fill();
        ctx.globalAlpha = pa;
      }
    }
    ctx.restore();
  }

  // ---------- 弹体（地面投影/预警 + 飞行体） ----------

  drawProjectileGround(ctx, game) {
    // 重炮弹坑（渲染侧 Fx 池中的长留焦土痕；画在地面层、敌人之下）
    for (const p of this._fx) {
      if (p.kind !== 'crater') continue;
      const a2 = Math.max(0, p.life / p.max);
      ctx.globalAlpha = a2 * 0.5;
      ctx.fillStyle = 'rgb(' + p.color + ')';
      ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r, p.r * 0.5, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = a2 * 0.3;
      ctx.beginPath(); ctx.ellipse(p.x + p.r * 0.22, p.y - p.r * 0.12, p.r * 0.55, p.r * 0.28, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
    }
    for (const p of game.projectiles) {
      const t = Math.min(1, p.t / p.ttl);
      const gx = lerp(p.x0, p.x1, t) * CELL, gy = lerp(p.y0, p.y1, t) * CELL;
      const kind = p.kind || (p.oil ? 'oil' : (p.splash >= 2 ? 'heavy' : 'normal'));
      const oil = p.oil || kind === 'oil';
      // 地面投影（下落越近越深越大：α 0.12→0.3，缩放 0.4→0.9，强化落点预判）
      ctx.fillStyle = 'rgba(20,26,18,' + (0.12 + 0.18 * t).toFixed(3) + ')';
      const sc = 0.4 + 0.5 * t;
      ctx.beginPath(); ctx.ellipse(gx, gy, 7 * sc, 3 * sc, 0, 0, TAU); ctx.fill();
      // 落点预警圈（r=0.35·splash 格）
      const splash = p.splash || 1;
      const rx = 0.35 * splash * CELL, ry = rx * 0.5;
      const tx = p.x1 * CELL, ty = p.y1 * CELL;
      let wa = 0.10 + 0.12 * t;
      const left = p.ttl - p.t;
      if (left < 0.15) wa += 0.18 * Math.max(0, Math.sin((left / 0.15) * Math.PI));
      ctx.save();
      ctx.globalAlpha = wa * 1.6;
      ctx.fillStyle = oil ? '#ff8c42' : '#ffe0a3';
      ctx.beginPath(); ctx.ellipse(tx, ty, rx, ry, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = oil ? '#ff8c42' : '#ffe0a3'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(tx, ty, rx, ry, 0, 0, TAU); ctx.stroke();
      ctx.restore();
    }
  }

  drawProjectiles(ctx, game) {
    for (const p of game.projectiles) {
      const t = Math.min(1, p.t / p.ttl);
      const x = lerp(p.x0, p.x1, t) * CELL;
      const gy = lerp(p.y0, p.y1, t) * CELL;
      const arc = Math.sin(Math.PI * t) * 72;
      const y = gy - arc;
      const kind = p.kind || (p.oil ? 'oil' : (p.splash >= 2 ? 'heavy' : 'normal'));
      // 尾烟 4 点（lowFx 弃）
      if (!this.lowFx) {
        for (let k = 1; k <= 4; k++) {
          const tt = Math.max(0, t - 0.03 * k);
          const sx = lerp(p.x0, p.x1, tt) * CELL;
          const sy = lerp(p.y0, p.y1, tt) * CELL - Math.sin(Math.PI * tt) * 72;
          ctx.save();
          ctx.globalAlpha = 0.28 * (1 - k / 5);
          ctx.fillStyle = kind === 'oil' ? '#ffb347' : '#cfc8b8';
          ctx.beginPath(); ctx.arc(sx, sy, 4.2 - k * 0.6, 0, TAU); ctx.fill();
          ctx.restore();
        }
      }
      // 弹体
      const r = kind === 'heavy' ? 8.5 : 7;
      ctx.fillStyle = kind === 'oil' ? '#3a2a18' : '#2f333a';
      ctx.strokeStyle = '#101214'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.stroke();
      if (kind === 'heavy') {
        ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r - 2.2, 0, TAU); ctx.stroke();
      }
      if (kind === 'oil') {
        ctx.fillStyle = '#ff8c42';
        ctx.beginPath(); ctx.arc(x, y, r * 0.56, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ffd54f';
        ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.35, 2, 0, TAU); ctx.fill();
        // 滴 2 粒火星
        ctx.fillStyle = '#ff8c42';
        const dr = (p.t * 40) % 8;
        ctx.beginPath(); ctx.arc(x - 4, y + 6 + dr, 1.8, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.arc(x + 4, y + 5 + ((p.t * 40 + 4) % 8), 1.5, 0, TAU); ctx.fill();
      }
      // 弹体自旋刻线（随 p.t 旋转；油弹以火芯示转不另加线）
      if (kind !== 'oil') {
        const sa = p.t * 18;
        ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = 1.6;
        this._line(ctx, x - Math.cos(sa) * r * 0.62, y - Math.sin(sa) * r * 0.62, x + Math.cos(sa) * r * 0.62, y + Math.sin(sa) * r * 0.62);
      }
      ctx.fillStyle = 'rgba(255,255,255,.4)';
      ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.32, r * 0.26, 0, TAU); ctx.fill();
    }
  }

  // ---------- 骑士剑气弹道（T18b：game.heroWaves，≤5 同屏，纯视觉不改判定） ----------
  // 位移模型兼容：a) 逐帧 w.x/w.y（推荐）；b) 弹道式 x0/y0→x1/y1 + t/ttl
  // 朝向优先级：w.angle（弧度）→ w.vx/vy → face(±1) 水平
  drawHeroWaves(ctx, game, time) {
    const waves = game.heroWaves;
    const seen = this._waveSeen;
    if (waves && waves.length) {
      for (let i = 0; i < waves.length; i++) {
        const w = waves[i];
        if (!w) continue;
        let wx, wy, prog = -1;
        if (w.t != null && w.ttl > 0) {
          prog = Math.min(1, w.t / w.ttl);
          wx = lerp(w.x0 != null ? w.x0 : w.x, w.x1 != null ? w.x1 : w.x, prog);
          wy = lerp(w.y0 != null ? w.y0 : w.y, w.y1 != null ? w.y1 : w.y, prog);
        } else { wx = w.x; wy = w.y; }
        if (wx == null || wy == null) continue;
        const px = wx * CELL, py = wy * CELL - 10; // 抬至敌躯干高度
        let ang = w.angle;
        if (ang == null) {
          if (w.vx != null || w.vy != null) ang = Math.atan2(w.vy || 0, w.vx || (w.face >= 0 ? 1 : -1));
          else if (w.x0 != null && w.x1 != null) ang = Math.atan2(w.y1 - w.y0, w.x1 - w.x0);
          else ang = w.face >= 0 ? 0 : Math.PI;
        }
        const expired = !!w.expired || prog >= 1;
        const st = seen.get(w);
        if (st) { st.px = px; st.py = py; st.ang = ang; st.expired = expired; st.frame = this._frame; }
        else seen.set(w, { px, py, ang, expired, frame: this._frame });
        if (this.lowFx) this._waveDot(ctx, px, py, ang);
        else this._waveCrescent(ctx, px, py, ang, w, time);
      }
    }
    // 消失结算：命中 → 白光十字爆闪；落空（expired）→ 月刃渐隐消散（复用粒子池，零每帧分配）
    if (seen.size) {
      for (const [w, st] of seen) {
        if (st.frame !== this._frame) {
          if (st.expired) this._addFx({ kind: 'waveFade', x: st.px, y: st.py, ang: st.ang, vx: 0, vy: 0, life: 0.24, max: 0.24 });
          else this._addFx({ kind: 'waveHit', x: st.px, y: st.py, ang: st.ang, vx: 0, vy: 0, life: 0.22, max: 0.22 });
          seen.delete(w);
        }
      }
    }
  }

  // 弧光月刃（青白新月）：自旋 + 2 段渐隐残影（速度感）
  _waveCrescent(ctx, px, py, ang, w, time) {
    const spin = w.spin != null ? w.spin : time * 13;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    ctx.save();
    ctx.translate(px, py);
    for (let k = 2; k >= 1; k--) { // 残影先画（在主体之下）
      ctx.save();
      ctx.translate(-dx * k * 9, -dy * k * 9);
      ctx.rotate(ang + spin * (1 - k * 0.22));
      this._waveBlade(ctx, 13 * (1 - k * 0.18), 0.3 / k);
      ctx.restore();
    }
    ctx.rotate(ang + spin);
    this._waveBlade(ctx, 13, 1);
    ctx.restore();
  }

  // 新月形剑刃：外弧亮缘 + 内弧收腰 + 内缘青线（无渐变对象，纯 path 描填）
  _waveBlade(ctx, R, alpha) {
    const cx2 = -R * 0.35, Ri = R - 3.4;
    const ex = R * Math.cos(1.05), ey = R * Math.sin(1.05);
    const aIn = Math.atan2(ey, ex - cx2);
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(150,220,255,.4)'; ctx.lineWidth = 5.5;
    ctx.beginPath(); ctx.arc(0, 0, R, -1.05, 1.05); ctx.stroke();
    ctx.fillStyle = '#eafcff';
    ctx.beginPath();
    ctx.arc(0, 0, R, -1.05, 1.05);
    ctx.arc(cx2, 0, Math.max(0.5, Ri), aIn, -aIn, true);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(127,220,255,.9)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(cx2, 0, Math.max(0.5, Ri), -aIn, aIn); ctx.stroke();
  }

  // lowFx 分支：直线光点 + 短拖尾
  _waveDot(ctx, px, py, ang) {
    const dx = Math.cos(ang), dy = Math.sin(ang);
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = '#dff6ff';
    ctx.beginPath(); ctx.arc(px, py, 3.4, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(150,220,255,.55)'; ctx.lineWidth = 2;
    this._line(ctx, px - dx * 12, py - dy * 12, px, py);
    ctx.restore();
  }

  // ---------- 渲染侧粒子池：受击火花 / 类型化击杀碎屑（纯视觉） ----------

  _addFx(p) {
    if (this._fx.length >= FX_CAP) return;
    this._fx.push(p);
  }

  _spawnHitSparks(cx, cy, R, id, time, armored, dirX, dirY) {
    // FX 增强 B1：火花沿受力反方向扇形溅射 + 重力下落（dirX/dirY 为击退方向；缺省时全向兜底）
    const baseAng = (dirX != null || dirY != null) ? Math.atan2(dirY || 0, dirX || 0) : null;
    const scatter = (k, seed) => {
      // 扇形 ±1.05rad；无方向时退回全向
      if (baseAng == null) return hash1(seed) * TAU;
      const half = 1.05;
      return baseAng + (hash1(seed) * 2 - 1) * half;
    };
    if (armored) {
      // 重甲：黄白金属铿锵火花（方向性更强、带白炽芯，冷色区分肉体暖红）
      const n = this.lowFx ? 3 : 6;
      for (let k = 0; k < n; k++) {
        const a = scatter(k, time * 53.3 + id * 9.1 + k * 17.7);
        const sp = 58 + hash1(time * 23.7 + id * 5.1 + k * 7.3) * 72;
        this._addFx({
          kind: 'spark', x: cx + Math.cos(a) * R * 0.6, y: cy + Math.sin(a) * R * 0.5,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 42, g: 135,
          r: 1.4 + hash1(id * 2.9 + k * 3.1) * 1.4,
          color: k % 3 === 0 ? '#ffffff' : k % 3 === 1 ? '#fff3b0' : '#ffe066',
          life: 0.14 + hash1(id + k * 1.9) * 0.1, max: 0.24,
        });
      }
      return;
    }
    const n = this.lowFx ? 2 : 4;
    for (let k = 0; k < n; k++) {
      const a = scatter(k, time * 61.7 + id * 7.3 + k * 13.1);
      const sp = 34 + hash1(time * 17.9 + id * 3.7 + k * 5.9) * 46;
      this._addFx({
        kind: 'spark', x: cx + Math.cos(a) * R * 0.7, y: cy + Math.sin(a) * R * 0.55,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 26, g: 90,
        r: 1.8 + hash1(id + k * 2.3) * 1.2, color: k % 2 ? '#fff6d8' : '#ffd54f',
        life: 0.16 + hash1(id * 1.7 + k) * 0.1, max: 0.26,
      });
    }
    // 肉体命中：1 粒暖红血珠（低特效关闭；沿受力方向，受重力抛物下落）
    if (!this.lowFx) {
      const a2 = baseAng == null ? hash1(time * 31.7 + id * 11.3) * TAU : baseAng + (hash1(time * 31.7 + id * 11.3) - 0.5) * 1.2;
      this._addFx({ kind: 'drop', x: cx, y: cy - R * 0.1, vx: Math.cos(a2) * 38, vy: Math.sin(a2) * 22 - 32, g: 240, r: R * 0.14 + 1, color: '#e05548', life: 0.28, max: 0.28 });
    }
  }

  _spawnDeathFx(st) {
    const type = st.type;
    const cx = st.x * CELL, cy = st.y * CELL, R = st.R || 16;
    const cap = this.lowFx ? 0.55 : 1;
    const seed = this._frame * 0.618 + cx * 0.01 + cy * 0.013;
    const rnd = (k) => hash1(seed + k * 3.17);
    const dust = (k, col, mul) => {
      const a = rnd(k) * TAU; const sp = 12 + rnd(k + 3) * 26;
      this._addFx({ kind: 'dust', x: cx + Math.cos(a) * R * 0.4, y: cy + Math.sin(a) * R * 0.3, vx: Math.cos(a) * sp, vy: -10 - rnd(k + 5) * 16, g: 0, r: R * (0.42 + rnd(k + 7) * 0.3) * (mul || 1), color: col, life: 0.42 + rnd(k + 9) * 0.2, max: 0.62 });
    };
    const shard = (k, col, col2, size, life, kind) => {
      const a = rnd(k) * TAU; const sp = 36 + rnd(k + 2) * 64;
      const lf = life || (0.5 + rnd(k + 13) * 0.22);
      const soft = kind === 'feather' || kind === 'ribbon';
      this._addFx({ kind: kind || 'shard', x: cx + (rnd(k + 1) - 0.5) * R * 0.6, y: cy - R * 0.25, vx: Math.cos(a) * sp * (soft ? 0.55 : 1), vy: -32 - rnd(k + 4) * 54, g: soft ? 55 : 200, r: R * (0.2 + rnd(k + 6) * 0.14) * (size || 1), color: col, color2: col2 || null, rot: rnd(k + 8) * TAU, vr: (rnd(k + 11) - 0.5) * 12, life: lf, max: lf });
    };
    const spark = (k, col, size) => {
      const a = rnd(k + 21) * TAU; const sp = 40 + rnd(k + 23) * 80;
      const lf = 0.24 + rnd(k + 27) * 0.18;
      this._addFx({ kind: 'spark', x: cx, y: cy - R * 0.15, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 34, g: 70, r: (2 + rnd(k + 25) * 1.6) * (size || 1), color: col, life: lf, max: lf });
    };
    const drop = (k, col) => {
      const a = rnd(k) * TAU; const sp = 30 + rnd(k + 2) * 50; const lf = 0.34 + rnd(k + 6) * 0.15;
      this._addFx({ kind: 'drop', x: cx, y: cy - R * 0.1, vx: Math.cos(a) * sp, vy: -26 - rnd(k + 4) * 40, g: 260, r: R * (0.16 + rnd(k + 3) * 0.14), color: col, life: lf, max: lf });
    };
    const ring = (col, r0, r1, lf) => this._addFx({ kind: 'ring', x: cx, y: cy + R * 0.36, r0, r1, color: col, life: lf, max: lf });

    if (type === 'militia') {
      dust(1, '#e8dcc0'); dust(2, '#e8dcc0');
      if (cap > 0.6) dust(3, '#e8dcc0');
      shard(4, '#e8c15e', '#a33a2a', 1.15, 0.8, 'hat');
      spark(5, '#ffd54f'); if (cap > 0.6) spark(6, '#fff6d8');
    } else if (type === 'scout') {
      dust(1, '#e8dcc0'); dust(2, '#e8dcc0');
      shard(3, '#c0392b', null, 0.9, 0.6, 'ribbon'); shard(4, '#c0392b', null, 0.75, 0.55, 'ribbon');
      spark(5, '#ffe08a');
    } else if (type === 'swarm') {
      dust(1, '#d9d9dc', 0.8); dust(2, '#d9d9dc', 0.7);
      if (cap > 0.6) spark(3, '#fff6d8');
    } else if (type === 'shield') {
      dust(1, '#e8dcc0'); dust(2, '#e8dcc0');
      shard(3, '#c3ccd6', '#4b5563', 1.1); shard(4, '#aab4c0', '#4b5563', 0.95); shard(5, '#d6dde6', '#4b5563', 0.85);
      spark(6, '#fff3b0', 1.1);
      if (cap > 0.6) { spark(7, '#ffe066', 0.9); ring('#fff3b0', R * 0.4, R * 1.1, 0.3); } // 碎甲金属颤鸣
    } else if (type === 'flyer') {
      dust(1, '#eef4fa', 0.8);
      shard(2, '#e8eef6', '#4a6a80', 0.8, 0.9, 'feather'); shard(3, '#d3e4f4', '#4a6a80', 0.7, 0.85, 'feather');
      if (cap > 0.6) shard(4, '#f3f8ff', '#4a6a80', 0.7, 0.8, 'feather');
      spark(5, '#cfe6ff');
    } else if (type === 'priest') {
      for (let k = 1; k <= 3; k++) spark(k, '#cfe6ff', 1.15);
      spark(5, '#7ee07e', 1.2); spark(6, '#fff3b0', 1.2);
    } else if (type === 'splitter') {
      drop(1, '#7bbf5a'); drop(2, '#8fd25e'); drop(3, '#a6d980'); drop(4, '#6bae4e');
      if (cap > 0.6) drop(5, '#7bbf5a');
      dust(6, '#a6d980', 0.9); dust(7, '#b7d98e', 0.8);
    } else if (type === 'splitterSmall') {
      drop(1, '#a6d980'); drop(2, '#8fd25e'); dust(3, '#b7d98e', 0.7);
    } else if (type === 'boss') {
      ring('#ff8a5c', R * 0.7, R * 2.7, 0.45);
      for (let k = 1; k <= 4; k++) dust(k, '#d8c9a8');
      shard(10, '#6b4040', '#2a1616', 1.5, 0.75); shard(11, '#7a4a4a', '#2a1616', 1.3, 0.7);
      shard(12, '#5a3535', '#2a1616', 1.2, 0.7); shard(13, '#8a5a5a', '#2a1616', 1.05, 0.65);
      for (let k = 20; k <= 24; k++) spark(k, k % 2 ? '#ff8a5c' : '#ffd54f', 1.35);
    } else if (type === 'wolf') {
      dust(1, '#b8a894'); dust(2, '#c9b9a4');
      shard(3, '#8a7a6a', '#3a3028', 0.9, 0.55); spark(4, '#ffd54f');
    } else if (type === 'bat') {
      dust(1, '#7a6a9a', 0.75);
      shard(2, '#b8a8e0', '#2a2040', 0.7, 0.8, 'feather'); shard(3, '#9a88cc', '#2a2040', 0.6, 0.75, 'feather');
      spark(4, '#c9b8ff');
    } else if (type === 'cavalry') {
      dust(1, '#c9c2b4'); dust(2, '#b8b0a2');
      shard(3, '#c3ccd6', '#3a3f46', 1.05); shard(4, '#aab4c0', '#3a3f46', 0.9);
      shard(5, '#c0392b', '#40241a', 0.85, 0.6, 'ribbon'); spark(6, '#ffd54f');
      if (cap > 0.6) ring('#c3ccd6', R * 0.4, R * 1.2, 0.3); // 铁甲碎裂波纹
    } else if (type === 'shaman') {
      dust(1, '#c9a67a'); dust(2, '#b88a5a');
      shard(3, '#c0392b', '#40241a', 0.9, 0.6, 'ribbon'); shard(4, '#e2b552', '#6b4f2a', 0.8, 0.6, 'ribbon');
      spark(5, '#ffb347'); spark(6, '#ffd54f');
    } else if (type === 'golem') {
      dust(1, '#d8d0c0'); dust(2, '#c9c0b0');
      shard(3, '#9aa0a0', '#3a4040', 1.25); shard(4, '#889090', '#3a4040', 1.05); shard(5, '#aeb4b4', '#3a4040', 0.9);
      spark(6, '#ffd54f', 1.1);
      if (cap > 0.6) dust(7, '#b8b0a0'); // 碎石崩溅余尘
    } else if (type === 'warlord') {
      ring('#ff8a5c', R * 0.7, R * 2.7, 0.45);
      for (let k = 1; k <= 4; k++) dust(k, '#c9b8a4');
      shard(10, '#5a3a3a', '#1e0e0e', 1.5, 0.75); shard(11, '#6e4848', '#1e0e0e', 1.3, 0.7);
      shard(12, '#7a1f1a', '#2a1010', 1.1, 0.65, 'ribbon'); shard(13, '#e2b552', '#6b4f2a', 1.0, 0.6);
      for (let k = 20; k <= 24; k++) spark(k, k % 2 ? '#ff8a5c' : '#ffd54f', 1.3);
    } else if (type === 'titan') {
      ring('#ffb347', R * 0.7, R * 3.0, 0.5);
      for (let k = 1; k <= 5; k++) dust(k, '#8a7466');
      shard(10, '#3a231a', '#160a06', 1.6, 0.8); shard(11, '#4a2a1e', '#160a06', 1.4, 0.75);
      shard(12, '#ff8c42', '#7a2f10', 1.2, 0.7); shard(13, '#2e1a14', '#160a06', 1.2, 0.7);
      for (let k = 20; k <= 26; k++) spark(k, k % 2 ? '#ff8c42' : '#ffd54f', 1.45);
    } else if (type === 'pilgrim') {
      // 白骨行者：骨屑散落 + 骨片 + 骨铃青铜坠响
      dust(1, '#e8e0cc'); dust(2, '#d8cfae');
      if (cap > 0.6) dust(3, '#e8e0cc', 0.7);
      shard(4, '#e8e0cc', '#a89e7e', 0.9); shard(5, '#d8cfae', '#a89e7e', 0.8);
      if (cap > 0.6) shard(6, '#cfc6a8', '#a89e7e', 0.7);
      spark(7, '#e2b552', 0.9); spark(8, '#cfe6c0', 0.8);
    } else if (type === 'breaker') {
      // 破阵者：甲片碎裂（暗红+青铜）+ 金属火花
      ring('#c3ccd6', R * 0.4, R * 1.2, 0.3);
      dust(1, '#8a4a42'); dust(2, '#6e3a32');
      shard(3, '#a4342c', '#2a1616', 1.15); shard(4, '#8a2f28', '#2a1616', 1.0);
      shard(5, '#8a6a2a', '#3a2c10', 0.95); shard(6, '#6e2822', '#2a1616', 0.85);
      spark(7, '#fff3b0', 1.15); spark(8, '#ffd54f', 1.0);
      if (cap > 0.6) { spark(9, '#e2b552', 0.9); dust(10, '#a8823a', 0.7); }
    } else if (type === 'idol') {
      // 缚魂巨像：柱体大爆 + 绿火余烬 + 骨片/木片飞散
      ring('#9fe8a0', R * 0.7, R * 2.7, 0.5);
      for (let k = 1; k <= 4; k++) dust(k, '#8aa070');
      if (cap > 0.6) dust(5, '#6f8a52');
      shard(10, '#e8e0cc', '#a89e7e', 1.5, 0.8); shard(11, '#d8cfae', '#a89e7e', 1.3, 0.75); // 骨片
      shard(12, '#5d6e46', '#2e3a24', 1.4, 0.75); shard(13, '#7d8f63', '#2e3a24', 1.15, 0.7); // 藤木碎片
      shard(14, '#e8e0cc', INK, 1.0, 0.65); // 面具残片
      for (let k = 20; k <= 25; k++) spark(k, k % 2 ? '#9fe8a0' : '#d8f6d0', 1.35);
      if (cap > 0.6) spark(26, '#7ee07e', 1.2);
    } else if (type === 'idolEcho') {
      // 缚魂残像：绿光渐隐消散（碎片化绿火花 + 淡绿尘 + 面具残屑）
      spark(1, '#aef0c0'); spark(2, '#9fe8a0'); spark(3, '#d8f6d0');
      dust(4, '#b7d9a8', 0.8); dust(5, '#a8c8a0', 0.7);
      shard(6, '#e8e0cc', '#a89e7e', 0.7, 0.6);
      if (cap > 0.6) spark(7, '#7ee07e', 0.8);
    } else {
      dust(1, '#e8dcc0'); spark(2, '#ffd54f');
    }
    // FX 增强 D3：精英/Boss 额外升起灵魂微光 + 地面焦痕/血渍（低配关闭灵魂光，焦痕保留）
    const ELITE = type === 'boss' || type === 'warlord' || type === 'titan' || type === 'golem' || type === 'cavalry' || type === 'shaman';
    if (ELITE && !this.lowFx) {
      const soulCol = type === 'titan' || type === 'boss' ? '255,150,80' : type === 'shaman' ? '180,230,160' : '255,224,150';
      this._addFx({ kind: 'soul', x: cx, y: cy - R * 0.4, vx: (hash1(cx + 1) - 0.5) * 8, vy: -18 - hash1(cy + 2) * 10, g: -6, r: R * 0.42, color: soulCol, life: 0.7, max: 0.7, seed: cx * 0.03 });
    }
    if (ELITE || cap > 0.6) {
      this._addFx({ kind: 'crater', x: cx, y: cy, vx: 0, vy: 0, g: 0, r: R * 0.75, color: type === 'golem' || type === 'titan' ? '48,36,28' : '60,26,22', life: 0.8, max: 0.8 });
    }
  }

  _updateFx(dt) {
    const fx = this._fx;
    let w = 0;
    for (let i = 0; i < fx.length; i++) {
      const p = fx[i];
      p.life -= dt;
      if (p.life > 0) {
        p.vy += (p.g || 0) * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.vr) p.rot += p.vr * dt;
        if (p.kind === 'feather' || p.kind === 'ribbon' || p.kind === 'hat') {
          p.vx *= Math.max(0, 1 - 1.8 * dt);
          if (p.kind === 'feather' && p.vy > 36) p.vy = 36;
        }
        if (w !== i) fx[w] = p;
        w++;
      }
    }
    fx.length = w;
  }

  _drawFx(ctx) {
    const fx = this._fx;
    if (!fx.length) return;
    ctx.save();
    for (let i = 0; i < fx.length; i++) {
      const p = fx[i];
      if (p.kind === 'crater') continue; // 弹坑画在地面层（drawProjectileGround）
      const a = Math.max(0, p.life / p.max);
      if (p.kind === 'dust') {
        ctx.globalAlpha = a * 0.5; ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1.5 - a * 0.55), 0, TAU); ctx.fill();
      } else if (p.kind === 'spark') {
        ctx.globalAlpha = Math.min(1, a * 1.7); ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0.6, p.r * (0.35 + 0.65 * a)), 0, TAU); ctx.fill();
      } else if (p.kind === 'drop') {
        ctx.globalAlpha = Math.min(1, a * 1.8); ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.6 + 0.4 * a), 0, TAU); ctx.fill();
      } else if (p.kind === 'ring') {
        const u = 1 - a; const rr = p.r0 + (p.r1 - p.r0) * u;
        ctx.globalAlpha = a * 0.75; ctx.strokeStyle = p.color; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, rr, rr * 0.42, 0, 0, TAU); ctx.stroke();
      } else if (p.kind === 'smoke') {
        // 炮口残烟（胀大上升、渐淡）
        ctx.globalAlpha = a * 0.42; ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0.5, p.r * (1.8 - a * 0.8)), 0, TAU); ctx.fill();
      } else if (p.kind === 'smokering') {
        // 炮口烟圈（沿射向扩散的椭圆环）
        const u = 1 - a; const rr = Math.max(0.5, p.r0 + (p.r1 - p.r0) * u);
        ctx.globalAlpha = a * 0.55; ctx.strokeStyle = 'rgb(' + p.color + ')'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, rr, Math.max(0.5, rr * 0.62), p.rot || 0, 0, TAU); ctx.stroke();
      } else if (p.kind === 'feather') {
        ctx.save(); ctx.globalAlpha = Math.min(1, a * 2); ctx.translate(p.x, p.y); ctx.rotate(p.rot + Math.sin(p.life * 9) * 0.4);
        ctx.fillStyle = p.color; ctx.strokeStyle = p.color2 || 'rgba(60,80,100,.6)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(0, 0, p.r * 2.1, p.r * 0.72, 0, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-p.r * 2, 0); ctx.lineTo(p.r * 2, 0); ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'ribbon') {
        ctx.save(); ctx.globalAlpha = a; ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.moveTo(-p.r * 2.2, -p.r * 0.4); ctx.lineTo(p.r * 2.2, -p.r * 0.15); ctx.lineTo(p.r * 1.7, p.r * 0.45); ctx.lineTo(-p.r * 1.9, p.r * 0.3); ctx.closePath(); ctx.fill();
        ctx.restore();
      } else if (p.kind === 'hat') {
        ctx.save(); ctx.globalAlpha = a; ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color; ctx.strokeStyle = '#6b4a1f'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.ellipse(0, 0, p.r * 2.5, p.r * 0.7, 0, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -p.r * 0.1, p.r * 1.15, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = p.color2 || '#a33a2a'; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(-p.r * 1.1, -p.r * 0.18); ctx.lineTo(p.r * 1.1, -p.r * 0.18); ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'waveHit') {
        // T18b 剑气命中：白光十字 + 短环爆闪
        const u = 1 - a;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.globalAlpha = Math.min(1, a * 1.5);
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
        const L = 4 + 9 * u;
        for (let k = 0; k < 4; k++) {
          const aa = k * Math.PI / 2 + 0.78;
          this._line(ctx, Math.cos(aa) * 2, Math.sin(aa) * 2, Math.cos(aa) * L, Math.sin(aa) * L);
        }
        ctx.globalAlpha = a * 0.7;
        ctx.strokeStyle = '#bfeaff'; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(0, 0, 4 + 13 * u, 0, TAU); ctx.stroke();
        ctx.globalAlpha = a * 0.75;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(0, 0, 3.5 * a + 1, 0, TAU); ctx.fill();
        ctx.restore();
      } else if (p.kind === 'waveFade') {
        // T18b 剑气落空：月刃微胀渐隐消散
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.ang || 0) + (1 - a) * 0.8);
        this._waveBlade(ctx, 13 * (1 + (1 - a) * 0.5), a * 0.8);
        ctx.restore();
      } else if (p.kind === 'critray') {
        // FX 增强 C1：暴击金芒（放射短线，内亮外隐，随寿命收缩）
        ctx.save(); ctx.globalAlpha = Math.min(1, a * 1.6); ctx.translate(p.x, p.y); ctx.rotate(p.ang || 0);
        const L = p.r * (0.5 + 0.5 * a);
        ctx.lineCap = 'round';
        ctx.strokeStyle = p.color; ctx.lineWidth = 2.6;
        this._line(ctx, 1, 0, L, 0);
        ctx.globalAlpha = Math.min(1, a * 1.2);
        ctx.strokeStyle = '#fffdf2'; ctx.lineWidth = 1;
        this._line(ctx, 1, 0, L * 0.62, 0);
        ctx.restore();
      } else if (p.kind === 'ember') {
        // FX 增强 D1：余烬光斑（低速明暗呼吸的暖色地面光）
        ctx.globalAlpha = a * (0.35 + 0.2 * Math.sin(p.life * 12));
        const g = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, p.r * (1.6 - a * 0.6));
        g.addColorStop(0, 'rgba(' + p.color + ',.55)');
        g.addColorStop(1, 'rgba(' + p.color + ',0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1.6 - a * 0.6), 0, TAU); ctx.fill();
      } else if (p.kind === 'soul') {
        // FX 增强 D3：灵魂微光（上升 + 横向轻摆 + 渐隐的柔光点）
        const sway = Math.sin(p.life * 5 + (p.seed || 0)) * 4;
        ctx.globalAlpha = a * a * 0.7;
        const rr = p.r * (0.7 + a * 0.5);
        const g2 = ctx.createRadialGradient(p.x + sway, p.y, 0.5, p.x + sway, p.y, rr * 1.8);
        g2.addColorStop(0, 'rgba(' + p.color + ',.85)');
        g2.addColorStop(0.45, 'rgba(' + p.color + ',.3)');
        g2.addColorStop(1, 'rgba(' + p.color + ',0)');
        ctx.fillStyle = g2;
        ctx.beginPath(); ctx.arc(p.x + sway, p.y, rr * 1.8, 0, TAU); ctx.fill();
      } else if (p.kind === 'frostmist') {
        // FX 增强 D2：霜雾环（低速扩张的冷色柔环）
        const u = 1 - a; const rr = p.r * (0.6 + u * 1.5);
        ctx.globalAlpha = a * 0.42; ctx.strokeStyle = 'rgb(' + p.color + ')'; ctx.lineWidth = 8;
        ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, TAU); ctx.stroke();
        ctx.globalAlpha = a * 0.25; ctx.lineWidth = 16;
        ctx.beginPath(); ctx.arc(p.x, p.y, rr * 0.86, 0, TAU); ctx.stroke();
      } else if (p.kind === 'iceshard') {
        // FX 增强 D2：菱形冰片（沿径向飞出并随寿命缩小，冷白亮面 + 冷蓝描边）
        ctx.save(); ctx.globalAlpha = Math.min(1, a * 1.7); ctx.translate(p.x, p.y); ctx.rotate(p.ang + p.life * 2.4);
        const rr = p.r * (0.4 + a * 0.6);
        ctx.fillStyle = p.color; ctx.strokeStyle = '#5fb6e0'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(0, -rr * 1.5); ctx.lineTo(rr * 0.6, 0); ctx.lineTo(0, rr * 1.5); ctx.lineTo(-rr * 0.6, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'shard') {
        ctx.save(); ctx.globalAlpha = Math.min(1, a * 1.8); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color; ctx.strokeStyle = 'rgba(30,22,16,.6)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(-p.r, -p.r * 0.7); ctx.lineTo(p.r * 0.9, -p.r * 0.85); ctx.lineTo(p.r, p.r * 0.6); ctx.lineTo(-p.r * 0.7, p.r * 0.8); ctx.closePath(); ctx.fill(); ctx.stroke();
        if (p.color2) {
          ctx.fillStyle = p.color2; ctx.globalAlpha *= 0.55;
          ctx.beginPath(); ctx.moveTo(-p.r * 0.5, -p.r * 0.3); ctx.lineTo(p.r * 0.5, -p.r * 0.4); ctx.lineTo(p.r * 0.3, p.r * 0.3); ctx.closePath(); ctx.fill();
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // ---------- 特效（⑥ 层，不含飘字） ----------

  drawEffect(ctx, fx, time) {
    const max = fx.max || 0.3;
    const a = Math.max(0, fx.ttl / max);
    const t = 1 - a;
    if (fx.type === 'tracer') {
      if (fx.kind === 'slash' || fx.fromId != null) this._fxSlash(ctx, fx, a);
      else this._fxArrow(ctx, fx, a);
    } else if (fx.type === 'beam') {
      this._fxBeam(ctx, fx, a);
    } else if (fx.type === 'explosion') {
      this._fxExplosion(ctx, fx, a, t);
    } else if (fx.type === 'warning') {
      this._fxWarning(ctx, fx, a, t);
    } else if (fx.type === 'ring') {
      this._fxRing(ctx, fx, a, t);
    } else if (fx.type === 'puff') {
      this._fxPuff(ctx, fx, a, t);
    }
  }

  _fxArrow(ctx, fx, a) {
    const p = 1 - a;
    // y1 上移 14px：对准 1.32× 放大后的弓位（纯视觉）
    const x1 = fx.x1 * CELL, y1 = fx.y1 * CELL - 14, x2 = fx.x2 * CELL, y2 = fx.y2 * CELL;
    const q0 = clamp(p - 0.5, 0, 1);
    // FX 增强 A1 钉入回弹：命中末段箭身越过落点后回弹 2px（纯渲染，判定早已结算）
    let over = 0;
    if (p > 0.88) over = Math.sin((p - 0.88) / 0.12 * Math.PI) * 2.4;
    const hx = lerp(x1, x2, p) + over, hy = lerp(y1, y2, p) - Math.sin(Math.PI * p) * 0.12 * CELL;
    const tx = lerp(x1, x2, q0), ty = lerp(y1, y2, q0) - Math.sin(Math.PI * q0) * 0.12 * CELL;
    let dx = hx - tx, dy = hy - ty;
    const dl = Math.hypot(dx, dy) || 1;
    dx /= dl; dy /= dl;
    const crit = !!fx.crit;
    const fade = a > 0.35 ? 1 : a / 0.35;
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.lineCap = 'round';
    // FX 增强 A1 离弦蓄力光点（0→0.1s，弓位暖白微光）
    if (p < 0.1 && !this.lowFx) {
      const g = 1 - p / 0.1;
      this._glowAt(ctx, crit ? '#ffe9a8' : '#fff4dd', x1, y1, 6 + 8 * g, 0.5 * g);
    }
    if (crit) {
      ctx.strokeStyle = 'rgba(255,213,79,.35)'; ctx.lineWidth = 8;
      this._line(ctx, tx, ty, hx, hy);
    }
    ctx.strokeStyle = crit ? '#ffd54f' : '#c9a06a';
    ctx.lineWidth = crit ? 3 : 2;
    this._line(ctx, tx, ty, hx, hy);
    // 箭头
    ctx.fillStyle = crit ? '#fff3b0' : '#f4e6c8';
    ctx.beginPath();
    ctx.moveTo(hx + dx * 5, hy + dy * 5);
    ctx.lineTo(hx - dy * 3, hy + dx * 3);
    ctx.lineTo(hx + dy * 3, hy - dx * 3);
    ctx.closePath(); ctx.fill();
    // 尾羽 2 根
    ctx.strokeStyle = '#e2b552'; ctx.lineWidth = 1.6;
    this._line(ctx, tx, ty, tx - dx * 5 - dy * 2.5, ty - dy * 5 + dx * 2.5);
    this._line(ctx, tx, ty, tx - dx * 5 + dy * 2.5, ty - dy * 5 - dx * 2.5);
    // FX 增强 A1 双色渐隐尾迹（暖金内芯 + 冷白外缘，随 p 渐隐）
    if (!this.lowFx) {
      ctx.globalAlpha = fade * 0.5 * (1 - p);
      ctx.strokeStyle = crit ? '#ffd54f' : '#e8c98a'; ctx.lineWidth = 3;
      this._line(ctx, tx, ty, tx - dx * 14, ty - dy * 14);
      ctx.globalAlpha = fade * 0.3 * (1 - p);
      ctx.strokeStyle = '#f4f8ff'; ctx.lineWidth = 1.4;
      this._line(ctx, tx, ty, tx - dx * 20, ty - dy * 20);
      ctx.globalAlpha = fade;
    }
    // 箭尖白炽点
    ctx.fillStyle = 'rgba(255,255,255,.9)';
    ctx.beginPath(); ctx.arc(hx, hy, 1.4, 0, TAU); ctx.fill();
    // FX 增强 C1 暴击四件套：命中金芒 ×8（长短交替）+ 白色冲击环 + 碎屑粒子（一次性 spawn）
    if (p > 0.9 && crit && !fx._critSpawned) {
      fx._critSpawned = true;
      if (!this.lowFx) {
        this._shakeT = 0.1; this._shakeAmp = 0.5; // 微震 0.5px / 0.1s
        for (let k = 0; k < 8; k++) {
          const ang = k * Math.PI / 4 + 0.39;
          const len = k % 2 ? 11 : 17;
          this._addFx({ kind: 'critray', x: x2, y: y2, ang, r: len, color: k % 2 ? '#fff3b0' : '#ffd54f', vx: 0, vy: 0, g: 0, life: 0.16, max: 0.16 });
        }
        for (let k = 0; k < 6; k++) {
          const ang = hash1(k * 7.7 + fx.x2) * TAU;
          const sp = 46 + hash1(k * 3.1 + fx.y2) * 52;
          this._addFx({ kind: 'spark', x: x2, y: y2, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 18, g: 190, r: 1.6 + hash1(k) * 1.4, color: k % 2 ? '#ffe066' : '#fff6d8', life: 0.24, max: 0.24 });
        }
      }
      this._addFx({ kind: 'ring', x: x2, y: y2, r0: 2, r1: crit ? 15 : 9, color: crit ? '#fff2c0' : '#ffffff', vx: 0, vy: 0, g: 0, life: 0.13, max: 0.13 });
    }
    // 命中迸线 p>0.92
    if (p > 0.92) {
      ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.8;
      for (let k = 0; k < 4; k++) {
        const ang = k * Math.PI / 2 + 0.78;
        this._line(ctx, x2 + Math.cos(ang) * 3, y2 + Math.sin(ang) * 3, x2 + Math.cos(ang) * 8, y2 + Math.sin(ang) * 8);
      }
    }
    ctx.restore();
  }

  _fxSlash(ctx, fx, a) {
    const x2 = fx.x2 * CELL, y2 = fx.y2 * CELL;
    const x1 = fx.x1 * CELL, y1 = fx.y1 * CELL;
    const base = Math.atan2(y2 - y1, x2 - x1);
    const r = 0.18 * CELL;
    const t = 1 - a;
    const sweep = Math.min(1, t * 2.4);
    const from = base - Math.PI / 3;
    const to = from + (2 * Math.PI / 3) * sweep;
    ctx.save();
    ctx.lineCap = 'round';
    // FX 增强 A2 剑气残影三连：主弧之后留 3 道逐帧衰减残影（错位半径 + 递减 alpha），lowFx 只留 1 道
    const trails = this.lowFx ? 1 : 3;
    for (let k = trails; k >= 1; k--) {
      const lag = k * 0.09;
      const sweepT = clamp((t - lag) / (1 - lag), 0, 1);
      if (sweepT <= 0) continue;
      const tr = r + k * 1.6;
      const tt = from + (2 * Math.PI / 3) * sweepT;
      ctx.globalAlpha = Math.min(1, a * 1.6) * (0.26 / k);
      ctx.strokeStyle = k === 1 ? '#cfe8ff' : (fx.color || '#fff1c9'); ctx.lineWidth = 3 - k * 0.5;
      ctx.beginPath(); ctx.arc(x2, y2, tr, from, tt); ctx.stroke();
    }
    ctx.globalAlpha = Math.min(1, a * 1.6);
    ctx.strokeStyle = 'rgba(255,241,201,.35)'; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.arc(x2, y2, r, from, to); ctx.stroke();
    ctx.strokeStyle = fx.color || '#fff1c9'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x2, y2, r, from, to); ctx.stroke();
    // 先导亮缘（扫掠前沿白线，命中顿感）
    if (to > from) {
      ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x2, y2, r, Math.max(from, to - 0.4), to); ctx.stroke();
    }
    ctx.restore();
  }

  _fxBeam(ctx, fx, a) {
    // y1 上移 33px：对准 1.32× 放大后的法球位置（纯视觉）
    const x1 = fx.x1 * CELL, y1 = fx.y1 * CELL - 33, x2 = fx.x2 * CELL, y2 = fx.y2 * CELL;
    const t = 1 - a;
    const col = fx.color || '#8fc7ff';
    let variant = fx.variant;
    if (!variant) variant = col === '#ff9d3c' ? 'pyro' : col === '#c39bff' ? 'arcane' : 'base';
    const low = this.lowFx;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.globalAlpha = Math.min(1, a * 2.2);
    if (low) {
      ctx.strokeStyle = col; ctx.lineWidth = 3;
      this._line(ctx, x1, y1, x2, y2);
    } else {
      let mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      const j = (hash2(fx.x1, fx.y1, Math.floor(t * 30) + 1) - 0.5) * 6;
      const dx = x2 - x1, dy = y2 - y1;
      const dl = Math.hypot(dx, dy) || 1;
      mx += (-dy / dl) * j; my += (dx / dl) * j;
      // 三层描边（替代 shadowBlur）
      ctx.strokeStyle = col;
      ctx.globalAlpha = Math.min(1, a * 2.2) * 0.22; ctx.lineWidth = 11;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(mx, my); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.globalAlpha = Math.min(1, a * 2.2); ctx.lineWidth = 4.5;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(mx, my); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 0.9; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(mx, my); ctx.lineTo(x2, y2); ctx.stroke();
      // 落点迸发环
      ctx.globalAlpha = a; ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x2, y2, 6 + 9 * t, 0, TAU); ctx.stroke();
      // FX 增强 A3：起手蓄力光点（系别色，0→0.18 亮起并收缩），三系起手即可分辨
      if (t < 0.18) {
        const g = 1 - t / 0.18;
        this._glowAt(ctx, col, x1, y1, 5 + 9 * g, 0.55 * g);
        ctx.globalAlpha = Math.min(1, a * 2.2) * g;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(x1, y1, 1.5 + 2 * g, 0, TAU); ctx.fill();
      }
    }
    ctx.globalAlpha = a;
    if (variant === 'lightning') {
      // 锯齿电弧（多段折线，随时间抖动）+ 落点火花
      const dx = x2 - x1, dy = y2 - y1;
      const dl = Math.hypot(dx, dy) || 1;
      const nx = -dy / dl, ny = dx / dl;
      const segs = 7;
      const pts = [];
      for (let s = 0; s <= segs; s++) {
        const tt = s / segs;
        const j = (s === 0 || s === segs) ? 0 : (hash2(fx.x1 + s * 1.7, fx.y1, Math.floor(t * 26) + s) - 0.5) * 15 * Math.sin(tt * Math.PI);
        pts.push([x1 + dx * tt + nx * j, y1 + dy * tt + ny * j]);
      }
      ctx.lineJoin = 'round';
      ctx.strokeStyle = col;
      ctx.globalAlpha = Math.min(1, a * 2.4) * 0.35; ctx.lineWidth = 9;
      ctx.beginPath(); for (let i = 0; i < pts.length; i++) { if (i) ctx.lineTo(pts[i][0], pts[i][1]); else ctx.moveTo(pts[i][0], pts[i][1]); } ctx.stroke();
      ctx.globalAlpha = Math.min(1, a * 2.4); ctx.lineWidth = 3;
      ctx.beginPath(); for (let i = 0; i < pts.length; i++) { if (i) ctx.lineTo(pts[i][0], pts[i][1]); else ctx.moveTo(pts[i][0], pts[i][1]); } ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.3; ctx.globalAlpha = Math.min(1, a * 2.8);
      ctx.beginPath(); for (let i = 0; i < pts.length; i++) { if (i) ctx.lineTo(pts[i][0], pts[i][1]); else ctx.moveTo(pts[i][0], pts[i][1]); } ctx.stroke();
      if (!low) {
        ctx.fillStyle = '#fff3b0'; ctx.globalAlpha = a;
        for (let k = 0; k < 4; k++) {
          const ang = k * 1.6 + t * 6;
          const rr2 = 5 + t * 11;
          ctx.beginPath(); ctx.arc(x2 + Math.cos(ang) * rr2, y2 + Math.sin(ang) * rr2 * 0.8, 1.9, 0, TAU); ctx.fill();
        }
        // 分叉小弧 2 条（主干中段锯齿短线，随时间抖动）
        ctx.strokeStyle = col; ctx.lineWidth = 1.3; ctx.globalAlpha = Math.min(1, a * 2) * 0.85;
        for (let k = 0; k < 2; k++) {
          const si = 2 + Math.floor(hash2(fx.x1, fx.y1 + k * 3.7, Math.floor(t * 20)) * (segs - 3));
          const p0 = pts[si]; if (!p0) continue;
          const fa = Math.atan2(dy, dx) + (k ? 1.1 : -0.9);
          const fl = 7 + 5 * hash2(fx.x2, fx.y2, k * 5.1 + Math.floor(t * 20));
          ctx.beginPath();
          ctx.moveTo(p0[0], p0[1]);
          ctx.lineTo(p0[0] + Math.cos(fa) * fl * 0.5 + (k ? 3 : -3), p0[1] + Math.sin(fa) * fl * 0.5);
          ctx.lineTo(p0[0] + Math.cos(fa) * fl, p0[1] + Math.sin(fa) * fl);
          ctx.stroke();
        }
      }
    } else if (variant === 'frost') {
      // 冰晶束：沿途菱形冰晶 + 落点雪花
      const dx = x2 - x1, dy = y2 - y1;
      const dl = Math.hypot(dx, dy) || 1;
      const nx = -dy / dl, ny = dx / dl;
      ctx.fillStyle = '#e8fbff'; ctx.strokeStyle = '#5fb6e0'; ctx.lineWidth = 1.4;
      const cnt = low ? 2 : 4;
      for (let k = 1; k <= cnt; k++) {
        const tt = k / (cnt + 1);
        const px = x1 + dx * tt + nx * ((k % 2 ? 1 : -1) * 6), py = y1 + dy * tt + ny * ((k % 2 ? 1 : -1) * 6);
        ctx.beginPath(); ctx.moveTo(px, py - 5); ctx.lineTo(px + 3.4, py); ctx.lineTo(px, py + 5); ctx.lineTo(px - 3.4, py); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      ctx.strokeStyle = '#e8fbff'; ctx.lineWidth = 2;
      for (let k = 0; k < 6; k++) {
        const a2 = k * Math.PI / 3 + t * 2;
        const r1 = 5 + 5 * t, r2 = 11 + 8 * t;
        this._line(ctx, x2 + Math.cos(a2) * r1, y2 + Math.sin(a2) * r1, x2 + Math.cos(a2) * r2, y2 + Math.sin(a2) * r2);
      }
      // 碎晶飞溅（3 片小冰菱，随 t 外抛下坠）
      ctx.fillStyle = '#d8f6ff'; ctx.strokeStyle = '#5fb6e0'; ctx.lineWidth = 1.2;
      for (let k = 0; k < 3; k++) {
        const a3 = k * 2.1 + 0.6;
        const dd = 6 + 16 * t;
        const px2 = x2 + Math.cos(a3) * dd, py2 = y2 + Math.sin(a3) * dd * 0.7 + t * 10;
        ctx.beginPath();
        ctx.moveTo(px2, py2 - 3.4); ctx.lineTo(px2 + 2.4, py2); ctx.lineTo(px2, py2 + 3.4); ctx.lineTo(px2 - 2.4, py2);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    } else if (variant === 'pyro') {
      // 3 火焰舌 + 4 粒下坠火星
      for (let k = 0; k < 3; k++) {
        const ang = k * TAU / 3 + 0.4;
        this._flame(ctx, x2 + Math.cos(ang) * 8, y2 + Math.sin(ang) * 5 + 4, 4, 12 + 4 * (k % 2), t * 30 + k * 2, 0.9);
      }
      if (!low) {
        ctx.fillStyle = '#ffd54f';
        for (let k = 0; k < 4; k++) {
          const ang = 0.4 + k * 1.5;
          const dd = 8 + t * 22;
          ctx.globalAlpha = a * 0.9;
          ctx.beginPath(); ctx.arc(x2 + Math.cos(ang) * dd, y2 + Math.sin(ang) * dd * 0.6 + t * 14, 2.2, 0, TAU); ctx.fill();
        }
      }
    } else if (variant === 'arcane') {
      // 旋转符文小环（双环 1.5 圈）+ 2 条螺旋细线
      ctx.strokeStyle = '#e3b8ff'; ctx.lineWidth = 1.8;
      const rot = t * 1.5 * TAU;
      ctx.beginPath(); ctx.arc(x2, y2, 10 + 6 * t, rot, rot + Math.PI * 1.4); ctx.stroke();
      ctx.beginPath(); ctx.arc(x2, y2, 6 + 3 * t, -rot, -rot + Math.PI * 1.5); ctx.stroke();
      if (!low) {
        ctx.lineWidth = 1.3;
        for (let k = 0; k < 2; k++) {
          const off = k * Math.PI;
          ctx.beginPath();
          for (let s = 0; s <= 8; s++) {
            const rr = (4 + s * 1.8) * (1 + 0.6 * t);
            const ang = off + s * 0.5 + t * 8;
            const px = x2 + Math.cos(ang) * rr, py = y2 + Math.sin(ang) * rr * 0.7;
            if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
      }
    } else {
      // 冷雾 2 缕
      if (!low) {
        ctx.strokeStyle = '#cfe9ff'; ctx.lineWidth = 2;
        for (let k = 0; k < 2; k++) {
          const ang = k * Math.PI + 0.7;
          ctx.globalAlpha = a * 0.6;
          ctx.beginPath();
          ctx.arc(x2 + Math.cos(ang) * (10 + t * 10), y2 + Math.sin(ang) * (7 + t * 6), 7 + t * 4, ang, ang + 1.8);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  // FX 增强 D1：陨石落点预警圈——闪烁红环 + 倒计时收缩内环 + 十字准星（可读性优先，lowFx 保留基础环）
  _fxWarning(ctx, fx, a, t) {
    const cx = fx.x * CELL, cy = fx.y * CELL, R = (fx.r || 0.5) * CELL;
    const blink = this.lowFx ? 1 : 0.55 + 0.45 * Math.sin(t * 28);
    ctx.save();
    ctx.globalAlpha = Math.min(1, a * 1.4) * blink;
    ctx.strokeStyle = fx.color || '#ff5a36'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.94, 0, TAU); ctx.stroke();
    ctx.setLineDash([6, 7]); ctx.globalAlpha *= 0.8; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.72, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    if (!this.lowFx) {
      // 收缩内环：随 t 从 R*0.66 收到 R*0.16，倒计时感
      ctx.globalAlpha = Math.min(1, a * 1.4) * (1 - t * 0.4);
      ctx.strokeStyle = '#ffd7a8'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, R * (0.66 - t * 0.5), 0, TAU); ctx.stroke();
      // 十字准星
      ctx.strokeStyle = '#ffb08a'; ctx.lineWidth = 1.6;
      this._line(ctx, cx - R * 0.3, cy, cx - R * 0.12, cy);
      this._line(ctx, cx + R * 0.12, cy, cx + R * 0.3, cy);
      this._line(ctx, cx, cy - R * 0.3, cx, cy - R * 0.12);
      this._line(ctx, cx, cy + R * 0.12, cx, cy + R * 0.3);
    }
    ctx.restore();
  }

  _fxExplosion(ctx, fx, a, t) {
    const R = (fx.r || 0.5) * CELL;
    const cx = fx.x * CELL, cy = fx.y * CELL;
    const oil = fx.color === '#ff8c42';
    const col = oil ? '#ff8c42' : (fx.color || '#ffe0a3');
    const hot = oil ? '#ffd54f' : '#fff6d8';
    // 炮击弹坑（#ffe0a3 = 重炮落地 / 油弹爆炸；长留焦土走地面层；每爆一次）
    if (!fx._crater && (fx.color === '#ffe0a3' || oil) && R > 10) {
      fx._crater = true;
      this._addFx({ kind: 'crater', x: cx, y: cy, vx: 0, vy: 0, g: 0, r: R * 0.72, color: oil ? '50,28,12' : '64,40,22', life: 1.3, max: 1.3 });
    }
    ctx.save();
    // ⑤ 地面焦痕（t>0.5，最后 0.15s 淡出）
    if (t > 0.5) {
      ctx.globalAlpha = Math.min(1, (1 - t) / 0.43);
      ctx.fillStyle = oil ? 'rgba(50,28,12,.34)' : 'rgba(70,45,25,.28)';
      ctx.beginPath(); ctx.ellipse(cx, cy, 0.75 * R, 0.35 * R, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
    }
    // ③ 烟团（6→lowFx 2；每团 3 圆叠，右上漂、胀 1.4×、α 0.5 递减）
    if (t > 0.05 && t < 0.6) {
      const k = (t - 0.05) / 0.55;
      const n = this.lowFx ? 2 : 6;
      const rise = R * 0.15 * k;
      for (let i = 0; i < n; i++) {
        const ang = i * 2.4 + 0.6;
        const rad = (0.18 + 0.26 * (((i * 37) % 10) / 10)) * R;
        const bx = cx + Math.cos(ang) * rad + rise;
        const by = cy + Math.sin(ang) * rad * 0.55 - rise;
        const pr = R * (0.22 + 0.14 * k) * (0.8 + 0.25 * (((i * 13) % 7) / 7));
        ctx.globalAlpha = 0.5 * (1 - k);
        ctx.fillStyle = oil ? (i % 2 ? '#ff9a3d' : '#ffb347') : (i % 2 ? '#6f6459' : '#9a8d7c');
        ctx.beginPath();
        ctx.arc(bx, by, pr, 0, TAU);
        ctx.arc(bx + pr * 0.6, by + pr * 0.2, pr * 0.75, 0, TAU);
        ctx.arc(bx - pr * 0.5, by + pr * 0.1, pr * 0.7, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    // ② 冲击环 r 0.4R→1.0R
    {
      const rr = lerp(0.4, 1.0, t) * R;
      ctx.globalAlpha = a * 0.9;
      ctx.strokeStyle = col; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, cy, rr, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // ④ 4 粒方形碎屑抛物飞散
    {
      ctx.globalAlpha = Math.min(1, a * 1.6);
      ctx.fillStyle = oil ? '#ffd54f' : '#7a5a3a';
      for (let i = 0; i < 4; i++) {
        const ang = 0.5 + i * 1.45;
        const sp = R * (0.8 + (i % 2) * 0.2);
        const px = cx + Math.cos(ang) * sp * (0.3 + 0.7 * t);
        const py = cy + Math.sin(ang) * sp * 0.6 * (0.3 + 0.7 * t) - Math.sin(Math.PI * t) * R * 0.55;
        ctx.fillRect(px - 2.5, py - 2.5 + t * 8, 5, 5);
      }
      ctx.globalAlpha = 1;
    }
    // ① t<0.14 白黄闪光星（核心 r0.45r + 8 条三角芒 长 1.1R）
    if (t < 0.14) {
      const fa = 1 - t / 0.14;
      if (!this.lowFx) this._glowAt(ctx, hot, cx, cy, R * 1.5, fa * 0.9);
      ctx.globalAlpha = fa;
      ctx.fillStyle = hot;
      ctx.beginPath(); ctx.arc(cx, cy, 0.45 * R * (0.6 + 0.4 * fa), 0, TAU); ctx.fill();
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const ang = i * Math.PI / 4 + 0.2;
        const len = 1.1 * R * (0.55 + 0.45 * fa) * (i % 2 ? 0.72 : 1);
        const w = 0.12 * R;
        const c = Math.cos(ang), s2 = Math.sin(ang);
        ctx.moveTo(cx + c * len, cy + s2 * len);
        ctx.lineTo(cx - s2 * w, cy + c * w);
        ctx.lineTo(cx + s2 * w, cy - c * w);
        ctx.closePath();
      }
      ctx.fill();
    }
    // FX 增强 D1/D2：技能专属余韵（一次性 spawn，纯视觉粒子）
    if (fx.variant === 'meteor' && !fx._metaSpawned) {
      fx._metaSpawned = true;
      if (!this.lowFx) {
        // 双层冲击波（第二层延迟由 ring 粒子 lifespan 表现）+ 18 枚火星 + 1.2s 余烬光斑
        this._addFx({ kind: 'ring', x: cx, y: cy, r0: R * 0.4, r1: R * 1.35, color: '#ffcf7a', vx: 0, vy: 0, g: 0, life: 0.4, max: 0.4 });
        for (let k = 0; k < (this.lowFx ? 6 : 18); k++) {
          const ang = hash1(k * 5.3 + fx.x) * TAU;
          const sp = 60 + hash1(k * 2.7 + fx.y) * 110;
          this._addFx({ kind: 'spark', x: cx, y: cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 40, g: 180, r: 1.6 + hash1(k) * 2, color: k % 3 === 0 ? '#fff3b0' : k % 3 === 1 ? '#ffb347' : '#ff6b3d', life: 0.4 + hash1(k * 1.3) * 0.25, max: 0.65 });
        }
        this._addFx({ kind: 'ember', x: cx, y: cy, r: R * 0.6, color: '255,140,60', vx: 0, vy: 0, g: 0, life: 1.2, max: 1.2 });
      }
    } else if (fx.variant === 'frostnova' && !fx._frostSpawned) {
      fx._frostSpawned = true;
      if (!this.lowFx) {
        // 8 枚菱形冰片沿径向飞出 + 低速霜雾环 + 冰壳高光闪
        for (let k = 0; k < 8; k++) {
          const ang = k * TAU / 8 + 0.2;
          const sp = 52 + hash1(k * 3.3 + fx.x) * 46;
          this._addFx({ kind: 'iceshard', x: cx, y: cy, ang, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 12, g: 60, r: R * 0.16, color: '#dffaff', vx2: 0, life: 0.32 + hash1(k) * 0.16, max: 0.48 });
        }
        this._addFx({ kind: 'frostmist', x: cx, y: cy, r: R * 0.5, color: '190,236,255', vx: 0, vy: 0, g: 0, life: 0.5, max: 0.5 });
      }
    }
    ctx.restore();
  }

  _fxRing(ctx, fx, a, t) {
    const cx = fx.x * CELL, cy = fx.y * CELL;
    const R = lerp(fx.r0, fx.r1, t) * CELL;
    const R2 = lerp(fx.r1, fx.r0, t) * CELL;
    const col = fx.color || '#ffd54f';
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = col; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
    if (!this.lowFx) {
      ctx.globalAlpha = a * 0.8; ctx.lineWidth = 1.5; ctx.setLineDash([5, 6]);
      ctx.beginPath(); ctx.arc(cx, cy, R2, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      // 外环 8 刻线
      ctx.globalAlpha = a; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const ang = k * Math.PI / 4 + t * 0.6;
        const c = Math.cos(ang), s2 = Math.sin(ang);
        ctx.moveTo(cx + c * (R - 6), cy + s2 * (R - 6));
        ctx.lineTo(cx + c * (R + 3), cy + s2 * (R + 3));
      }
      ctx.stroke();
    }
    if (col === '#7ee07e') {
      // 治疗：6 片上升小叶（绿菱形）
      ctx.fillStyle = '#7ee07e';
      ctx.globalAlpha = a * 0.9;
      for (let k = 0; k < 6; k++) {
        const ang = k * TAU / 6 + 0.4;
        const rr = R * (0.85 + 0.15 * Math.sin(k + t * 6));
        const lx = cx + Math.cos(ang) * rr, ly = cy + Math.sin(ang) * rr * 0.75 - t * 14;
        ctx.beginPath();
        ctx.moveTo(lx, ly - 4); ctx.lineTo(lx + 2.5, ly); ctx.lineTo(lx, ly + 4); ctx.lineTo(lx - 2.5, ly);
        ctx.closePath(); ctx.fill();
      }
    } else if (col === '#ffe08a' || col === '#ffd54f') {
      // 金（建造/升级）：8 粒火星
      ctx.fillStyle = '#fff0b0';
      for (let k = 0; k < 8; k++) {
        const ang = k * TAU / 8 + t * 2;
        const rr = R * (0.6 + 0.5 * (((k * 7) % 5) / 5));
        ctx.globalAlpha = a * 0.9;
        ctx.beginPath(); ctx.arc(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr - t * 8, 2.2, 0, TAU); ctx.fill();
      }
    } else if (col === '#ff6b6b') {
      // 红（Boss 召唤）：6 条锯齿闪电短线
      ctx.strokeStyle = '#ffb0a0'; ctx.lineWidth = 2;
      ctx.globalAlpha = a;
      for (let k = 0; k < 6; k++) {
        const ang = k * TAU / 6 + 0.3;
        const c = Math.cos(ang), s2 = Math.sin(ang);
        const px = -s2, py = c;
        ctx.beginPath();
        ctx.moveTo(cx + c * R * 0.68, cy + s2 * R * 0.68);
        ctx.lineTo(cx + c * R * 0.84 + px * 4, cy + s2 * R * 0.84 + py * 4);
        ctx.lineTo(cx + c * R * 0.94 - px * 3, cy + s2 * R * 0.94 - py * 3);
        ctx.lineTo(cx + c * R * 1.06, cy + s2 * R * 1.06);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _fxPuff(ctx, fx, a, t) {
    const x = fx.x * CELL, y = fx.y * CELL, r = (fx.r || 0.2) * CELL;
    ctx.save();
    if (fx.kind === 'splat') {
      // 裂体死亡绿溅
      ctx.globalAlpha = Math.min(1, a * 1.5);
      ctx.fillStyle = fx.color || '#8fd25e';
      ctx.beginPath(); ctx.arc(x, y - t * 5, r * (0.7 + 0.4 * t), 0, TAU); ctx.fill();
      for (let k = 0; k < 5; k++) {
        const ang = k * TAU / 5 + fx.x * 3.1;
        const dd = r * (0.8 + 1.1 * t);
        ctx.beginPath();
        ctx.arc(x + Math.cos(ang) * dd, y + Math.sin(ang) * dd * 0.7 - t * 6, Math.max(0.5, r * (0.26 - 0.03 * k)), 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = Math.min(1, a * 1.2);
      ctx.fillStyle = '#4e8f3a';
      ctx.beginPath(); ctx.arc(x, y - t * 5, r * 0.32 * (0.7 + 0.4 * t), 0, TAU); ctx.fill();
    } else {
      // 三圆错位上升（相位按 fx.x 散列）
      const col = fx.color || '#e8dcc0';
      const grow = 1 + 0.3 * t;
      const rise = 6 * t;
      for (let i = 0; i < 3; i++) {
        const h = hash1(fx.x * 7.1 + i * 13.7 + fx.y * 3.3);
        const ax = (i - 1) * 0.45 * r + (h - 0.5) * r * 0.2;
        const ay = (i === 1 ? -0.25 : 0.1) * r;
        const rr = r * (i === 1 ? 0.75 : i === 0 ? 0.58 : 0.65) * grow;
        ctx.globalAlpha = 0.7 * a;
        ctx.fillStyle = i === 1 ? col : this._darken(col, i === 0 ? 0.25 : 0.12);
        ctx.beginPath(); ctx.arc(x + ax, y + ay - rise, rr, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
  }

  // ---------- 飘字（⑦ 层） ----------

  drawText(ctx, fx) {
    // FX 增强 B3：lowFx 下普通伤害飘字不显示（仅暴击/技能字保留），帧率优先
    if (fx.dmgText && this.lowFx) return;
    const a = Math.max(0, fx.ttl / (fx.max || 0.9));
    const t = 1 - a;
    // 同帧多数字错峰：按 x 散列确定性横移 ±9px + 起始高度微错，避免堆叠遮挡塔位
    const lane = fx.dmgText ? (hash1(fx.id != null ? fx.id : fx.x * 31.7 + fx.y) - 0.5) : 0;
    const px = fx.x * CELL + lane * 18;
    const py = (fx.y - Math.pow(t, 0.7) * 0.75) * CELL - (fx.dmgText ? (lane + 0.5) * 10 : 0);
    const size = fx.size || 21;
    const crit = typeof fx.text === 'string' && fx.text.indexOf('暴击') === 0;
    let sc = 1;
    if (t < 0.12) sc = 1.3 - 0.3 * (t / 0.12);
    ctx.save();
    ctx.globalAlpha = Math.min(1, a * 1.6) * (fx.dmgText ? 0.85 : 1);
    ctx.translate(px, py);
    ctx.scale(sc, sc);
    ctx.font = 'bold ' + size + 'px "Trebuchet MS", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = fx.dmgText ? 3 : 4; ctx.strokeStyle = fx.dmgText ? 'rgba(20,16,10,.45)' : 'rgba(30,20,10,.5)';
    ctx.strokeText(fx.text, 0, 0);
    if (crit) {
      ctx.fillStyle = '#ffd54f';
      ctx.fillText(fx.text, 0, 0);
      // 上半亮层（模拟金色渐变）
      ctx.save();
      ctx.beginPath(); ctx.rect(-110, -size * 0.6, 220, size * 0.5); ctx.clip();
      ctx.fillStyle = 'rgba(255,246,200,.7)';
      ctx.fillText(fx.text, 0, 0);
      ctx.restore();
      // 左侧小星
      const tw = ctx.measureText ? ctx.measureText(fx.text).width : 60;
      ctx.fillStyle = '#fff0b0';
      this._star(ctx, -tw / 2 - 12, -1, 6, 2.6, 4);
      ctx.fill();
    } else {
      ctx.fillStyle = fx.color || '#fff';
      ctx.fillText(fx.text, 0, 0);
    }
    ctx.restore();
  }
}

