// 世界地图选关界面 v2：一整张真实感大陆地图（横卷）。
// 16 个关卡如村镇关隘散布在大地理版图上，自西向东一段旅程：
//   起点村庄 → 农庄 → 赤岩峡谷 → 暮色林地 → 雨泽湖畔 → 熔炉谷 →
//   围城营地 → 终焉火山口 → 月夜林哨 → 双王平原 → 余烬隘口 → 峰顶黎明城堡。
// 相邻关卡以蜿蜒的乡间土路相连（Catmull-Rom 平滑 + 侧向绕行控制点），
// 画法对齐 renderer.js 的场景质感：双层描边土路 + 车辙 + 路缘草簇石子、
// 有机地形色斑、成片林冠、远山多层剪影、水域、柔和光影。
// 分段主题不再用色带硬切，改为地形自然过渡（树林疏密 / 岩体 / 色温渐变）。
// 结构：静态层（地形/路/装饰/节点小场景）一次离屏烘焙；
//       动态层只画节点状态（雾罩/呼吸/选中/徽章）与拖拽平移。
// 交互：Pointer 拖拽（带惯性）、wheel 横滚、点击可挑战节点回调 onSelect(mapId)。
// 独立 ES Module，不依赖 renderer.js（避免与并行改动的渲染器冲突）。
// T30：世界地图对齐 T29 Style Bible（renderer.js 卡通奇幻规范）——
//   ① 外轮廓统一暖棕近黑墨线 SB.INK #1e1a14（禁纯黑），线帽/拐角圆角；
//   ② 亮面向暖白 SB.LIGHT 推 / 暗面向冷紫灰 SB.SHADOW 推（lit/shade 同名推导）；
//   ③ 全局唯一光源「左上 45°」，接触影统一冷紫黑 AO（替换旧绿调阴影）；
//   ④ 树冠改为单一有机团冠（平滑 blob 一笔轮廓）+ 左上受光面 + 高光点；
//   ⑤ 土路加深色墨线外轮廓；山脊顶缘受光；新增大尺度云影（静态烘焙）；
//   ⑥ 16 个关卡小场景全部按规范补亮面/暗面/墨线/金点缀（旗帜/门把/徽记）。

const WORLD_W = 10000;
const WORLD_H = 1080;
const NODE_R = 46;          // 节点命中半径（世界像素）；小场景略大于此
const SEG_LEN = 9;          // 6 个主题段（前 4 段各 3 关 + 边荒远征 3 关 + 极夜加冕 1 关），用于名称配色与段界碑
const TAU = Math.PI * 2;

// 16 个关卡的地理坐标（旅程自西向东、上下错落，x 严格递增 → 路径不交叉不回头）
const NODE_POS = [
  { x: 280,  y: 800, scene: 'village' },    // 1  烽火隘口 · 起点村庄
  { x: 730,  y: 540, scene: 'farm' },       // 2  麦风农庄
  { x: 1210, y: 800, scene: 'gate' },       // 3  赤岩峡谷
  { x: 1700, y: 420, scene: 'tower' },      // 4  暮色林地
  { x: 2180, y: 760, scene: 'mill' },       // 5  雨泽湖畔
  { x: 2660, y: 400, scene: 'furnace' },    // 6  熔炉谷
  { x: 3150, y: 740, scene: 'camp' },       // 7  围城营地
  { x: 3620, y: 380, scene: 'volcano' },    // 8  终焉火山口
  { x: 4090, y: 800, scene: 'nightTower' }, // 9  月夜林哨
  { x: 4520, y: 500, scene: 'twin' },       // 10 双王平原
  { x: 4830, y: 780, scene: 'ember' },      // 11 余烬隘口
  { x: 5090, y: 280, scene: 'castle' },     // 12 峰顶黎明城堡
  { x: 5340, y: 720, scene: 'snowGate' },   // 13 雪岭关隘（边荒远征起点）
  { x: 5580, y: 400, scene: 'marshTrek' },  // 14 红沼泽
  { x: 5820, y: 740, scene: 'duneRuins' },  // 15 黄沙古道
  { x: 6060, y: 280, scene: 'polarKeep' },  // 16 雪岭关隘 · 极夜
  // ---- T36 新增 10 关（幽影林庭 / 残垣古道 主题旅程）----
  { x: 6340, y: 740, scene: 'grove' },       // 17 幽影林庭
  { x: 6610, y: 390, scene: 'ruinsGate' },   // 18 残垣古道
  { x: 6880, y: 760, scene: 'duneRuins' },   // 19 黄沙古道 · 赤沙
  { x: 7150, y: 380, scene: 'grove' },       // 20 幽影林庭 · 腐潮
  { x: 7420, y: 760, scene: 'snowGate' },    // 21 雪岭关隘 · 霜嚎
  { x: 7690, y: 370, scene: 'ruinsGate' },   // 22 残垣古道 · 黄昏
  { x: 7960, y: 750, scene: 'furnace' },     // 23 灰烬峡谷 · 熔心
  { x: 8230, y: 400, scene: 'marshTrek' },   // 24 红沼泽 · 疫沼
  { x: 8500, y: 760, scene: 'grove' },       // 25 幽影林庭 · 月蚀
  { x: 8790, y: 420, scene: 'ruinsGate' },   // 26 残垣古道 · 王座（终局）
];

// 地理区段（决定地形基底/山脊/装饰调色；相邻区段色彩衔接、无硬切）
const REGIONS = [
  { x0: 0,    x1: 980,  ground: '#8fb564', patch: '#7aa85c', patch2: '#9cc470', sky: '#b8d4ea', ridgeFar: '#6f9a58', ridgeNear: '#54803f', tuft: '#6fa25a', density: 26, kinds: ['tree', 'bush', 'hay', 'fence', 'sheep', 'flowers', 'well'] },
  { x0: 980,  x1: 1520, ground: '#c2704a', patch: '#b25f3c', patch2: '#d08a5c', sky: '#e8b98a', ridgeFar: '#8a4630', ridgeNear: '#a3543a', tuft: '#b8a860', density: 20, kinds: ['hoodoo', 'rock', 'cairn', 'drytree'] },
  { x0: 1520, x1: 2480, ground: '#7a6a94', patch: '#6e5a88', patch2: '#8a7aa4', sky: '#9a86b8', ridgeFar: '#5e4a78', ridgeNear: '#4a3a62', tuft: '#7e9a6a', density: 30, kinds: ['tree2', 'bush2', 'mushroom', 'rock'] },
  { x0: 2480, x1: 2960, ground: '#6e6862', patch: '#5a5450', patch2: '#7e766e', sky: '#8a8078', ridgeFar: '#4a4440', ridgeNear: '#5a524c', tuft: null,     density: 16, kinds: ['slag', 'lava', 'chimney', 'rock2'] },
  { x0: 2960, x1: 3400, ground: '#5e4e42', patch: '#4a3e38', patch2: '#6e5a4c', sky: '#6e5a52', ridgeFar: '#3a3028', ridgeNear: '#4a3c34', tuft: '#8a7a48', density: 14, kinds: ['spike', 'bones', 'banner', 'rock2'] },
  { x0: 3400, x1: 3880, ground: '#4a3e3c', patch: '#3a3232', patch2: '#5e4a44', sky: '#5a4444', ridgeFar: '#2e2626', ridgeNear: '#3a2e2e', tuft: null,     density: 16, kinds: ['rock2', 'ember', 'crack', 'burnt'] },
  { x0: 3880, x1: 4360, ground: '#4e5a78', patch: '#44506a', patch2: '#5a688a', sky: '#66789e', ridgeFar: '#323e58', ridgeNear: '#3e4a66', tuft: '#5a7a6a', density: 26, kinds: ['tree3', 'bush3', 'mushroomGlow', 'rock2'] },
  { x0: 4360, x1: 4780, ground: '#9ab060', patch: '#8aa858', patch2: '#aabf72', sky: '#c8d8c0', ridgeFar: '#7a9a52', ridgeNear: '#648544', tuft: '#7aa85c', density: 22, kinds: ['tree', 'hay', 'sheep', 'fence', 'flowers'] },
  { x0: 4780, x1: 4980, ground: '#6e5244', patch: '#5e4438', patch2: '#7e6250', sky: '#8a6a5a', ridgeFar: '#4a3a30', ridgeNear: '#5a463a', tuft: '#a08a50', density: 12, kinds: ['burnt', 'ember', 'rock2', 'cairn'] },
  { x0: 4980, x1: 5200, ground: '#a89058', patch: '#c8a05a', patch2: '#b89860', sky: '#f2d8a0', ridgeFar: '#8a6a3a', ridgeNear: '#a8804a', tuft: '#c8b060', density: 10, kinds: ['goldtree', 'cairn', 'snowrock', 'flowers2'] },
  // 边荒远征后段三带（T17b-2b 目标色：雪原 / 红沼泽 / 沙海，与游戏内主题观感对齐）
  // 雪原（13 雪岭关隘：冷白雪原 + 冻松）
  { x0: 5200, x1: 5460, ground: '#dce8f2', patch: '#c8d8e6', patch2: '#eaf4fc', sky: '#e8f2fa', ridgeFar: '#9ab4cc', ridgeNear: '#7a98b4', tuft: '#a8c4b0', density: 14, kinds: ['tree3', 'snowrock', 'cairn', 'rock2'] },
  // 红沼泽（14 红沼泽：锈红泥沼 + 毒绿点缀）
  { x0: 5460, x1: 5700, ground: '#8a5a4c', patch: '#6e463c', patch2: '#9a6a58', sky: '#9a7a6a', ridgeFar: '#5a3a30', ridgeNear: '#6e4a3c', tuft: '#7ba05a', density: 16, kinds: ['mangrove', 'reed', 'bones', 'rock'] },
  // 沙海（15 黄沙古道：金黄沙丘 + 遗迹）
  { x0: 5700, x1: 5940, ground: '#d8b870', patch: '#c4a45c', patch2: '#e4ca8a', sky: '#f0dca8', ridgeFar: '#a08040', ridgeNear: '#b8904c', tuft: '#8aa060', density: 10, kinds: ['cactus', 'pillar', 'bones', 'cairn'] },
  // 极夜加冕（16 极夜雪原：冷蓝长夜 + 极光；色带延至版图东缘 6400 保证覆盖）
  { x0: 5940, x1: 6260, ground: '#3a4668', patch: '#303c5c', patch2: '#44507a', sky: '#242c48', ridgeFar: '#1a2238', ridgeNear: '#28324e', tuft: '#4a6a8a', density: 14, kinds: ['tree3', 'snowrock', 'rock2', 'cairn'] },
  // 幽影林庭（17/20/25：深青暮林 + 荧光菌）
  { x0: 6260, x1: 6800, ground: '#35584e', patch: '#2c4c44', patch2: '#40665a', sky: '#2a4650', ridgeFar: '#1c3438', ridgeNear: '#274549', tuft: '#4f8a7a', density: 22, kinds: ['tree3', 'bush3', 'mushroomGlow', 'rock2'] },
  // 残垣古道（18/22：苔灰石原 + 石柱残柱）
  { x0: 6800, x1: 7160, ground: '#8e8f7a', patch: '#7e806c', patch2: '#9e9f8a', sky: '#98967e', ridgeFar: '#5e5e4e', ridgeNear: '#74745f', tuft: '#8a8f66', density: 16, kinds: ['pillar', 'cairn', 'bones', 'rock2'] },
  // 赤沙古道（19：赤金荒漠）
  { x0: 7160, x1: 7600, ground: '#c8a468', patch: '#b08c54', patch2: '#d8b87c', sky: '#dcb884', ridgeFar: '#8a6a3c', ridgeNear: '#a6804a', tuft: '#b09a58', density: 12, kinds: ['cactus', 'pillar', 'bones', 'cairn'] },
  // 霜嚎 / 黄昏 / 熔心过渡带（21-23）
  { x0: 7600, x1: 8220, ground: '#6a6e78', patch: '#5c606a', patch2: '#7a7e88', sky: '#5e6470', ridgeFar: '#3c404a', ridgeNear: '#4c505a', tuft: '#6a8090', density: 16, kinds: ['tree3', 'snowrock', 'spire', 'rock2'] },
  // 疫沼 / 幽影月蚀（24-25）
  { x0: 8220, x1: 8660, ground: '#5a4a5e', patch: '#4c3e50', patch2: '#68566c', sky: '#4a4258', ridgeFar: '#322a40', ridgeNear: '#423852', tuft: '#6a8a70', density: 18, kinds: ['mangrove', 'reed', 'mushroomGlow', 'bones'] },
  // 王座终章（26：残垣王城）
  { x0: 8660, x1: 10000, ground: '#7a7468', patch: '#6a645a', patch2: '#8a8476', sky: '#80786a', ridgeFar: '#4e4a42', ridgeNear: '#625d52', tuft: '#8a8a70', density: 14, kinds: ['pillar', 'bones', 'banner', 'rock2'] },
];

// 雨泽湖（湖畔磨坊 n5 坐落于北岸）
const LAKE = { x: 2080, y: 880, rx: 310, ry: 122 };

// 4 段主题（用于关卡名称配色与段序）
const SEGMENT_THEMES = [
  { name: '烽火三境', en: 'The Burning March', label: '#ffe9c9' },
  { name: '暮色远征', en: 'Twilight Campaign', label: '#f2e4ff' },
  { name: '围城血路', en: 'The Siege Road', label: '#e8d8cc' },
  { name: '破晓终章', en: 'Daybreak Finale', label: '#fff2d0' },
  { name: '边荒远征', en: 'Frontier Expedition', label: '#d8f0ff' },
  { name: '极夜加冕', en: 'Long Night Coronation', label: '#c8d4ff' },
  { name: '幽影林庭', en: 'Twilight Grove', label: '#c8ffe8' },
  { name: '残垣荒境', en: 'Ruined Wilds', label: '#f0e2c0' },
  { name: '王座终章', en: 'The Throne', label: '#ffe0c8' },
];

// 树木调色板（对齐 renderer.js _drawTree 的双层树冠 + 高光质感）
const TREE_GREEN = { trunk: '#8a5a30', a: '#4c8f45', b: '#3f7d3a', hi: 'rgba(255,250,200,0.16)', edge: '#1e1a14' };
const TREE_DUSK  = { trunk: '#5e4a66', a: '#5e8a70', b: '#4a7a62', hi: 'rgba(220,200,255,0.14)', edge: 'rgba(36,28,44,0.7)' };
const TREE_NIGHT = { trunk: '#3a4256', a: '#3e5a68', b: '#35505e', hi: 'rgba(190,220,255,0.12)', edge: 'rgba(16,22,34,0.7)' };
// T17b-2b：红沼泽暗红红树冠（对齐游戏内 _drawMangrove 锈红伞冠）
const TREE_MARSH = { trunk: '#4a3026', a: '#5a3028', b: '#6e3a30', hi: 'rgba(255,190,170,0.14)', edge: 'rgba(24,12,10,0.7)' };
const TREE_GOLD  = { trunk: '#7a5a30', a: '#c8a050', b: '#b08a42', hi: 'rgba(255,240,200,0.20)', edge: '#1e1a14' };

// T30 Style Bible：外轮廓墨线统一暖棕近黑（对齐 renderer.js SB.INK，禁纯黑）
const ROAD_EDGE = 'rgba(30,23,14,0.92)';

// ---- T30 世界地图 Style Bible（对齐 renderer.js SB）：亮面暖白 / 暗面冷紫灰 / 左上 45° 光 ----
const SB = {
  INK: '#1e1a14',        // 外轮廓墨（暖棕近黑）
  INK_SOFT: '#2a2118',   // 次级结构线墨
  LIGHT: '#fff4d2',      // 亮面混色（暖白）
  SHADOW: '#2b2140',     // 暗面混色（冷紫灰）
  AO: 'rgba(18,14,34,',  // 接触影冷紫黑
  GOLD: '#ffd54f',       // 点缀金
  GOLD_HI: '#fff3b0',
  HOT: '#ff8c42',
  LW_OUT: 2.0,           // 场景小建筑外轮廓基准
  LW_BOSS: 2.7,          // 主建筑（城堡/终章）外轮廓
};
function hexRgb(hex) {
  let h = String(hex || '#ffffff').replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16) >>> 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
// 亮面向暖白推 / 暗面向冷紫灰推（与 renderer.js lit/shade 同名同义；仅接受 hex 输入）
const lit = (c, k = 0.3) => {
  const a = hexRgb(c), b = hexRgb(SB.LIGHT);
  return 'rgb(' + [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * k)).join(',') + ')';
};
const shade = (c, k = 0.3) => {
  const a = hexRgb(c), b = hexRgb(SB.SHADOW);
  return 'rgb(' + [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * k)).join(',') + ')';
};

// T27：节点星级绶带（固定屏幕像素尺寸，不随世界缩放 r 缩小 —— 旧实现 6px 字符叠在名称下几乎不可见）
const STAR_RIBBON = { gap: 13.5, h: 17, padX: 7, starR: 5.6, starRi: 2.5, gapAboveBadge: 5 };

function rrPath(g, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

function starPath(g, cx, cy, ro, ri) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = (i % 2) ? ri : ro;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = cx + Math.cos(a) * rad, py = cy + Math.sin(a) * rad;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd01 = (s) => { const x = Math.sin(s * 127.1) * 43758.5453; return x - Math.floor(x); };
const mulberry32 = (seed) => {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export class WorldMap {
  /**
   * @param {HTMLElement} container 容器（内部创建 canvas）
   * @param {object} opts
   *   stages: [{ id, ord, name, en, difficulty, mapName, mapEn, unlocked, cleared, stars, isLast }]
   *   selectedId: 当前选中关卡
   *   lang: 'zh' | 'en'
   *   onSelect(mapId) 节点点击回调（仅可挑战节点触发）
   */
  constructor(container, opts = {}) {
    this.container = container;
    this.stages = opts.stages || [];
    this.selectedId = opts.selectedId || null;
    this.lang = opts.lang === 'en' ? 'en' : 'zh';
    this.onSelect = opts.onSelect || (() => {});

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'worldmap-canvas';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    // 节点世界坐标：按旅程地理分布（NODE_POS 与 stages 顺序一一对应）
    this.nodes = [];
    this.stages.forEach((st, i) => {
      const pos = NODE_POS[Math.min(NODE_POS.length - 1, i)];
      this.nodes.push({ st, x: pos.x, y: pos.y, scene: pos.scene, i });
    });

    this.scroll = 0;       // 当前平移（屏幕像素）
    this.vel = 0;          // 惯性速度
    this.dragging = false;
    this.dragMoved = 0;
    this._raf = 0;
    this._t = 0;
    this._hidden = false;
    this._paused = false;  // 外部（UI）控制：主菜单不可见时暂停 rAF 重绘
    this._baked = null;    // 离屏静态层
    this._ro = null;
    // T27：空闲降帧——无拖拽/惯性/定位动画时以约 30fps 重绘（交互中保持跟随 rAF 刷新率）；状态变化走 _forceRedraw 立即出帧
    this._lastDraw = -1e9;
    this._forceRedraw = true;
    this._idleDrawMs = 32;

    this._bind();
    this._targetScroll = null;
    this.resize();
  }

  // ---------- 公共 API ----------

  refresh({ stages, selectedId, lang } = {}) {
    if (stages) { this.stages = stages; this._syncNodes(); }
    if (selectedId !== undefined) this.selectedId = selectedId;
    if (lang) this.lang = lang === 'en' ? 'en' : 'zh';
    // 静态层（地形/路/装饰/小场景）不含语言与存档状态，无需重烘焙
    this._locateIfNeeded();
    this._forceRedraw = true; // 星级/选中/语言/定位变化后即使处于空闲降帧窗口也立刻重绘
  }

  // 暂停/恢复动态重绘（对局中主菜单被遮住时停 rAF，回菜单再恢复）
  setPaused(paused) {
    paused = !!paused;
    if (this._paused === paused) return;
    this._paused = paused;
    if (paused) this._stop();
    else { this._forceRedraw = true; this._locateIfNeeded(); this._start(); }
  }

  destroy() {
    this._stop();
    if (this._ro) this._ro.disconnect();
    if (this._onVis) document.removeEventListener('visibilitychange', this._onVis);
    this.canvas.remove();
  }

  // 初始定位：滚动到 lastStage 或首个未通关节点（外部通过 setFocus 指定）
  setFocus(mapId) {
    const n = this.nodes.find((nd) => nd.st.id === mapId);
    if (!n) return;
    const scale = this.scale || 1;
    const target = clamp(n.x * scale - this.cw / 2, 0, Math.max(0, WORLD_W * scale - this.cw));
    this._targetScroll = target;
  }

  // ---------- 布局 ----------

  resize() {
    const rect = this.container.getBoundingClientRect();
    // T27：容器被隐藏（display:none，如对局中主菜单遮罩）时尺寸为 0：保持上次有效布局，
    // 避免画布被缩成 240×220、滚动位置被钳位丢失，以及切回菜单时无谓重建画布。
    if (!(rect.width >= 40 && rect.height >= 40)) return;
    const cw = Math.max(240, Math.round(rect.width));
    const ch = Math.max(220, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const bw = Math.round(cw * dpr), bh = Math.round(ch * dpr);
    if (this.cw === cw && this.ch === ch && this.canvas.width === bw && this.canvas.height === bh) {
      // 尺寸未变（如从隐藏恢复显示）：无需重设画布尺寸，强制出帧并确保 rAF 在跑即可
      this._forceRedraw = true;
      this._start();
      return;
    }
    this.cw = cw;
    this.ch = ch;
    this.canvas.width = bw;
    this.canvas.height = bh;
    this.canvas.style.width = cw + 'px';
    this.canvas.style.height = ch + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 竖窄窗口下占满卡片区：按高度自适应缩放，限制可视范围合理
    this.scale = clamp(this.ch / WORLD_H, 0.3, 0.62);
    this.maxScroll = Math.max(0, WORLD_W * this.scale - this.cw);
    this.scroll = clamp(this.scroll, 0, this.maxScroll);
    this._forceRedraw = true;
    this._start();
  }

  // ---------- 内部 ----------

  _syncNodes() {
    for (const nd of this.nodes) {
      const st = this.stages.find((s) => s.id === nd.st.id);
      if (st) nd.st = st;
    }
  }

  _locateIfNeeded() {
    if (!this._located) {
      this._located = true;
      // 初始定位：优先已选（=lastStage），否则首个可挑战节点
      const sel = this.selectedId && this.nodes.find((nd) => nd.st.id === this.selectedId);
      const firstOpen = this.nodes.find((nd) => nd.st.unlocked && !nd.st.cleared);
      this.setFocus(sel ? sel.st.id : (firstOpen ? firstOpen.st.id : this.nodes[0].st.id));
      if (this._targetScroll != null) this.scroll = this._targetScroll;
    }
  }

  _bind() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      try { c.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件 / 已释放指针时忽略 */ }
      this.dragging = true;
      this.dragMoved = 0;
      this.vel = 0;
      this._lastX = e.clientX;
      this._lastT = performance.now();
      this._targetScroll = null;
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this._lastX;
      this.dragMoved += Math.abs(dx);
      this.scroll = clamp(this.scroll - dx, 0, this.maxScroll);
      const now = performance.now();
      const dt = Math.max(1, now - this._lastT);
      this.vel = -dx / dt * 16; // px/frame
      this._lastX = e.clientX;
      this._lastT = now;
    });
    const up = (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (this.dragMoved < 6) this._click(e);
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this._targetScroll = null;
      this.scroll = clamp(this.scroll + (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY), 0, this.maxScroll);
    }, { passive: false });
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.container);
    this._onVis = () => {
      this._hidden = document.hidden;
      if (this._hidden) this._stop(); else { this._forceRedraw = true; this._start(); }
    };
    document.addEventListener('visibilitychange', this._onVis);
  }

  _click(e) {
    const rect = this.canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    for (const nd of this.nodes) {
      const sx = nd.x * this.scale - this.scroll;
      const sy = nd.y * this.scale;
      const r = NODE_R * this.scale + 6;
      if ((px - sx) * (px - sx) + (py - sy) * (py - sy) <= r * r) {
        if (nd.st.unlocked) this.onSelect(nd.st.id);
        return;
      }
    }
  }

  _start() {
    if (this._raf || this._hidden || this._paused) return;
    const frame = (now) => {
      this._raf = requestAnimationFrame(frame);
      // 惯性
      let moving = false;
      if (!this.dragging && Math.abs(this.vel) > 0.4) {
        this.scroll = clamp(this.scroll + this.vel, 0, this.maxScroll);
        this.vel *= 0.92;
        moving = true;
      }
      // 定位动画
      if (this._targetScroll != null) {
        const d = this._targetScroll - this.scroll;
        if (Math.abs(d) < 2) { this.scroll = this._targetScroll; this._targetScroll = null; }
        else { this.scroll += d * 0.12; moving = true; }
      }
      this._t = now / 1000;
      // T27 空闲降帧：拖拽/惯性/定位动画期间逐 rAF 出帧；静止后限到 ~30fps（省一半世界地图重绘与光栅成本）
      const active = moving || this.dragging || this._forceRedraw;
      if (!active && now - this._lastDraw < this._idleDrawMs - 1) return;
      this._forceRedraw = false;
      this._lastDraw = now;
      this._render();
    };
    this._raf = requestAnimationFrame(frame);
  }

  _stop() {
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
  }

  // ---------- 静态层烘焙 ----------

  _bake() {
    const off = document.createElement('canvas');
    off.width = WORLD_W;
    off.height = WORLD_H;
    const g = off.getContext('2d');
    this._rng = mulberry32(20261211);

    // 旅程主路控制点 + 密集采样（含法线），供铺路与装饰避让共用
    this._buildRoad();

    this._paintBase(g);       // 地形基底：区段色横向渐变 + 天空渐隐
    this._paintCelestial(g);  // 月 / 晨光 / 火山余温环境光
    this._paintAurora(g);     // 极夜极光带（远山之前，天空区静态烘焙）
    this._paintRidges(g);     // 远山两层剪影（区段配色）
    this._paintPatches(g);    // 有机地形色斑
    this._paintLake(g);       // 雨泽湖
    this._paintNoise(g);      // 植被噪点
    this._paintRoad(g);       // 蜿蜒土路（双层描边 + 车辙 + 路缘草簇石子）
    this._paintMilestones(g); // 段界里程碑
    this._paintDecor(g);      // 各区段装饰件
    this._paintScenes(g);     // 16 个关卡小场景
    this._paintClouds(g);     // T30：大尺度云影（统一低对比纵深）
    this._paintVignette(g);   // 边缘压暗

    this._baked = off;
  }

  // ---------- 旅程主路 ----------

  // 节点间各插入 2 个侧向绕行点（交替方向、随机幅度）→ Catmull-Rom 密集采样
  _buildRoad() {
    const rng = this._rng;
    const cps = [];
    for (let i = 0; i < this.nodes.length; i++) {
      const a = this.nodes[i];
      cps.push({ x: a.x, y: a.y });
      if (i + 1 < this.nodes.length) {
        const b = this.nodes[i + 1];
        const dx = b.x - a.x, dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const side = (i % 2 === 0) ? 1 : -1; // 交替绕行方向，如道路绕山绕水
        const amp1 = 55 + rng() * 60, amp2 = 45 + rng() * 55;
        cps.push({ x: a.x + dx * 0.35 + nx * side * amp1, y: a.y + dy * 0.35 + ny * side * amp1 });
        cps.push({ x: a.x + dx * 0.70 - nx * side * amp2, y: a.y + dy * 0.70 - ny * side * amp2 });
      }
    }
    const pts = [];
    for (let i = 0; i < cps.length - 1; i++) {
      const p0 = cps[Math.max(0, i - 1)], p1 = cps[i], p2 = cps[i + 1], p3 = cps[Math.min(cps.length - 1, i + 2)];
      const steps = Math.max(6, Math.round(Math.hypot(p2.x - p1.x, p2.y - p1.y) / 16));
      for (let s = 0; s < steps; s++) {
        const t = s / steps, t2 = t * t, t3 = t2 * t;
        pts.push({
          x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
          y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
        });
      }
    }
    pts.push({ x: cps[cps.length - 1].x, y: cps[cps.length - 1].y });
    // 法线（供车辙/路缘/装饰避让使用）
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let tx = b.x - a.x, ty = b.y - a.y;
      const l = Math.hypot(tx, ty) || 1;
      pts[i].nx = -ty / l; pts[i].ny = tx / l;
    }
    this._road = pts;
  }

  _tracePts(g, pts) {
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
  }

  _offsetPts(pts, offFn) {
    return pts.map((p, i) => ({ x: p.x + p.nx * offFn(i), y: p.y + p.ny * offFn(i) }));
  }

  _regionAt(x) {
    for (const reg of REGIONS) if (x < reg.x1) return reg;
    return REGIONS[REGIONS.length - 1];
  }

  _nearRoad(x, y, dist) {
    const pts = this._road;
    for (let i = 0; i < pts.length; i += 2) {
      const dx = pts[i].x - x, dy = pts[i].y - y;
      if (dx * dx + dy * dy < dist * dist) return true;
    }
    return false;
  }

  _nearNode(x, y, dist) {
    for (const nd of this.nodes) {
      const dx = nd.x - x, dy = nd.y - y;
      if (dx * dx + dy * dy < dist * dist) return true;
    }
    return false;
  }

  _inLake(x, y, pad) {
    const dx = (x - LAKE.x) / (LAKE.rx + pad), dy = (y - LAKE.y) / (LAKE.ry + pad);
    return dx * dx + dy * dy < 1;
  }

  _paintRoad(g) {
    const pts = this._road;
    const rng = this._rng;
    g.lineJoin = 'round'; g.lineCap = 'round';

    // 路影
    g.save();
    g.translate(4, 6);
    g.strokeStyle = 'rgba(18,14,34,0.2)';
    g.lineWidth = 56;
    this._tracePts(g, pts); g.stroke();
    g.restore();

    // T30：墨线外轮廓（KR 土路统一深色描边）
    g.strokeStyle = ROAD_EDGE;
    g.lineWidth = 52;
    this._tracePts(g, pts); g.stroke();

    // 路肩土
    g.strokeStyle = '#8a6540';
    g.lineWidth = 47;
    this._tracePts(g, pts); g.stroke();

    // 路面（横向渐变暖沙色）
    const sg = g.createLinearGradient(0, 0, WORLD_W, 0);
    sg.addColorStop(0, '#cfa676');
    sg.addColorStop(0.5, '#d9b07c');
    sg.addColorStop(1, '#dfb682');
    g.strokeStyle = sg;
    g.lineWidth = 42;
    this._tracePts(g, pts); g.stroke();

    // 亮带（沿左法线偏 −6px）
    g.strokeStyle = 'rgba(243,221,176,0.30)';
    g.lineWidth = 16;
    this._tracePts(g, this._offsetPts(pts, () => -6)); g.stroke();

    // 双车辙 ±10px（周期性横向抖动）
    g.strokeStyle = 'rgba(169,127,82,0.5)';
    g.lineWidth = 5;
    this._tracePts(g, this._offsetPts(pts, (i) => 10 + Math.sin(i * 0.21) * 1.6)); g.stroke();
    this._tracePts(g, this._offsetPts(pts, (i) => -10 + Math.sin(i * 0.17 + 1.3) * 1.6)); g.stroke();

    // 两辙之间亮带
    g.strokeStyle = 'rgba(226,194,144,0.35)';
    g.lineWidth = 9;
    this._tracePts(g, pts); g.stroke();

    // 碎石 / 泥点
    for (let i = 2; i < pts.length; i += 3) {
      const p = pts[i];
      const off = (rng() - 0.5) * 34;
      const x = p.x + p.nx * off, y = p.y + p.ny * off;
      g.fillStyle = rng() > 0.5 ? 'rgba(168,154,130,0.35)' : 'rgba(243,221,176,0.35)';
      g.beginPath();
      g.ellipse(x, y, 1.5 + rng() * 2.5, 1 + rng() * 1.4, rng() * 3, 0, TAU);
      g.fill();
    }

    // 路缘草簇 / 小石子（区段调色：熔炉/火山段长不出草，换石子）
    const fringeCols = ['#6fa25a', '#8fbf70', '#5d8f4b'];
    for (let i = 3; i < pts.length; i += 4) {
      const p = pts[i];
      const side = (i % 8 < 4) ? 1 : -1;
      const x = p.x + p.nx * side * (26 + rng() * 6);
      const y = p.y + p.ny * side * (26 + rng() * 6);
      const reg = this._regionAt(x);
      if (reg.tuft) {
        const col = fringeCols[Math.floor(rng() * 3)];
        g.strokeStyle = col;
        g.lineWidth = 1.8;
        for (let k = 0; k < 3; k++) {
          const a = -Math.PI / 2 + (k - 1) * 0.5 + (rng() - 0.5) * 0.3;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + Math.cos(a) * (5 + rng() * 4), y + Math.sin(a) * (6 + rng() * 4));
          g.stroke();
        }
      } else {
        g.fillStyle = rng() > 0.5 ? 'rgba(120,110,100,0.5)' : 'rgba(90,82,76,0.5)';
        g.beginPath();
        g.ellipse(x, y, 2 + rng() * 2, 1.5 + rng() * 1.5, rng() * 3, 0, TAU);
        g.fill();
      }
    }
  }

  _paintMilestones(g) {
    // 段界里程碑：置于 3↔4、6↔7、9↔10、12↔13、15↔16 之间的路边
    const marks = [
      { x: (NODE_POS[2].x + NODE_POS[3].x) / 2, label: 'Ⅰ' },
      { x: (NODE_POS[5].x + NODE_POS[6].x) / 2, label: 'Ⅱ' },
      { x: (NODE_POS[8].x + NODE_POS[9].x) / 2, label: 'Ⅲ' },
      { x: (NODE_POS[11].x + NODE_POS[12].x) / 2, label: 'Ⅳ' },
      { x: (NODE_POS[14].x + NODE_POS[15].x) / 2, label: 'Ⅴ' },
      { x: (NODE_POS[17].x + NODE_POS[18].x) / 2, label: 'Ⅵ' },
      { x: (NODE_POS[20].x + NODE_POS[21].x) / 2, label: 'Ⅶ' },
      { x: (NODE_POS[23].x + NODE_POS[24].x) / 2, label: 'Ⅷ' },
    ];
    for (const m of marks) {
      let best = this._road[0];
      for (const p of this._road) if (Math.abs(p.x - m.x) < Math.abs(best.x - m.x)) best = p;
      const x = best.x + best.nx * 48, y = best.y + best.ny * 48;
      this._ao(g, x + 2, y + 4, 14, 5, 0.2);
      g.fillStyle = '#9a8a78';
      g.strokeStyle = SB.INK; g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(x - 8, y + 2); g.lineTo(x - 7, y - 24); g.lineTo(x, y - 30);
      g.lineTo(x + 7, y - 24); g.lineTo(x + 8, y + 2);
      g.closePath(); g.fill(); g.stroke();
      // 左上受光面
      g.fillStyle = lit('#9a8a78', 0.24);
      g.beginPath();
      g.moveTo(x - 8, y + 1); g.lineTo(x - 7, y - 24); g.lineTo(x - 2, y - 28.6); g.lineTo(x - 2, y + 1);
      g.closePath(); g.fill();
      g.fillStyle = '#5a4a3a';
      g.font = 'bold 11px sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(m.label, x, y - 14);
    }
  }

  // ---------- 地形基底 ----------

  _stopCols(g, key) {
    // T30：区段色平滑过渡（相邻区段交界处 170px 渐变混色，消除硬切竖条带）
    const grad = g.createLinearGradient(0, 0, WORLD_W, 0);
    const BW = 170;
    REGIONS.forEach((reg, i) => {
      if (i === 0) { grad.addColorStop(0, reg[key]); return; }
      const prev = REGIONS[i - 1];
      const bx = reg.x0;
      const t0 = Math.max(0, (bx - BW / 2) / WORLD_W);
      const t1 = Math.min(1, (bx + BW / 2) / WORLD_W);
      grad.addColorStop(t0, prev[key]);
      grad.addColorStop(t1, reg[key]);
    });
    grad.addColorStop(1, REGIONS[REGIONS.length - 1][key]);
    return grad;
  }

  _paintBase(g) {
    // 地面：区段色横向多段渐变（自然过渡，非色带硬切）
    g.fillStyle = this._stopCols(g, 'ground');
    g.fillRect(0, 0, WORLD_W, WORLD_H);
    // 天空：上部区段天色，向下渐隐融入地面
    g.fillStyle = this._stopCols(g, 'sky');
    g.fillRect(0, 0, WORLD_W, WORLD_H * 0.52);
    g.globalCompositeOperation = 'destination-out';
    const fade = g.createLinearGradient(0, WORLD_H * 0.26, 0, WORLD_H * 0.52);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = fade;
    g.fillRect(0, WORLD_H * 0.26, WORLD_W, WORLD_H * 0.26 + 2);
    g.globalCompositeOperation = 'source-over';
    // 纵向氛围：顶部微亮、底部微沉
    const amb = g.createLinearGradient(0, 0, 0, WORLD_H);
    amb.addColorStop(0, 'rgba(255,250,230,0.06)');
    amb.addColorStop(0.5, 'rgba(0,0,0,0)');
    amb.addColorStop(1, 'rgba(20,12,6,0.14)');
    g.fillStyle = amb;
    g.fillRect(0, 0, WORLD_W, WORLD_H);
  }

  _paintCelestial(g) {
    // 月夜林上空的月亮
    const mx = 4060, my = 150;
    let grad = g.createRadialGradient(mx, my, 8, mx, my, 110);
    grad.addColorStop(0, 'rgba(214,228,255,0.5)');
    grad.addColorStop(1, 'rgba(214,228,255,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(mx, my, 110, 0, TAU); g.fill();
    g.fillStyle = '#e6eeff';
    g.beginPath(); g.arc(mx, my, 34, 0, TAU); g.fill();
    g.fillStyle = 'rgba(160,180,220,0.4)';
    g.beginPath(); g.arc(mx - 10, my - 6, 7, 0, TAU); g.arc(mx + 9, my + 10, 5, 0, TAU); g.fill();
    // 月夜林洒一层冷光
    grad = g.createRadialGradient(mx, my + 60, 40, mx, my + 60, 620);
    grad.addColorStop(0, 'rgba(190,210,255,0.14)');
    grad.addColorStop(1, 'rgba(190,210,255,0)');
    g.fillStyle = grad;
    g.fillRect(3700, 0, 800, WORLD_H);
    // 破晓终章的晨光（右上，城堡身后）
    const sx = 5120, sy = 130;
    grad = g.createRadialGradient(sx, sy, 10, sx, sy, 420);
    grad.addColorStop(0, 'rgba(255,224,150,0.55)');
    grad.addColorStop(1, 'rgba(255,224,150,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(sx, sy, 420, 0, TAU); g.fill();
    g.fillStyle = '#fff2c8';
    g.beginPath(); g.arc(sx, sy, 40, 0, TAU); g.fill();
    // 终焉火山口余温环境光
    grad = g.createRadialGradient(3620, 520, 40, 3620, 520, 460);
    grad.addColorStop(0, 'rgba(255,110,50,0.12)');
    grad.addColorStop(1, 'rgba(255,110,50,0)');
    g.fillStyle = grad;
    g.fillRect(3160, 60, 920, WORLD_H - 60);
  }

  _paintAurora(g) {
    // T17b-2b：极夜加冕段（x≥5940）的极光带——静态烘焙两道波带（青绿主带 + 紫罗兰副带）
    // 画在远山之前（天空区），不入装饰 kinds；波形确定性（无随机流），重烘焙结果稳定
    const bands = [
      { x0: 5960, x1: 6400, y0: 118, y1: 252, col: 'rgba(110,230,180,', amp: 46, a: 0.17 },
      { x0: 6060, x1: 6400, y0: 196, y1: 330, col: 'rgba(150,140,240,', amp: 34, a: 0.13 },
    ];
    for (const b of bands) {
      const n = 10;
      g.beginPath();
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = b.x0 + (b.x1 - b.x0) * t;
        const y = b.y0 + Math.sin(t * 6.3 + b.y0 * 0.013) * b.amp * (0.6 + 0.4 * Math.sin(t * 11.7));
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      for (let i = n; i >= 0; i--) {
        const t = i / n;
        const x = b.x0 + (b.x1 - b.x0) * t;
        const y = b.y1 + Math.sin(t * 5.1 + 1.7) * b.amp * 0.7;
        g.lineTo(x, y);
      }
      g.closePath();
      const grad = g.createLinearGradient(b.x0, b.y0, b.x1, b.y1);
      grad.addColorStop(0, b.col + '0)');
      grad.addColorStop(0.5, b.col + b.a.toFixed(2) + ')');
      grad.addColorStop(1, b.col + '0)');
      g.fillStyle = grad;
      g.fill();
    }
    // 极夜冷光洒落（极光下缘向地面淡淡投光）
    const glow = g.createRadialGradient(6180, 200, 40, 6180, 200, 560);
    glow.addColorStop(0, 'rgba(150,180,225,0.12)');
    glow.addColorStop(1, 'rgba(150,180,225,0)');
    g.fillStyle = glow;
    g.fillRect(5900, 0, 500, WORLD_H);
  }

  _paintRidges(g) {
    const layers = [
      { baseY: WORLD_H * 0.30, amp: 118, count: 24, key: 'ridgeFar', alpha: 0.9 },
      { baseY: WORLD_H * 0.385, amp: 78, count: 18, key: 'ridgeNear', alpha: 0.96 },
    ];
    // T30：单层离屏绘制 → 底缘 destination-out 渐隐 → 合成主画布
    //（直接在主画布上擦除会连带打穿已画好的地面，必须逐层离屏）
    const oc = document.createElement('canvas');
    oc.width = WORLD_W; oc.height = WORLD_H;
    const og = oc.getContext('2d');
    for (const L of layers) {
      og.clearRect(0, 0, WORLD_W, WORLD_H);
      og.save();
      og.globalAlpha = L.alpha;
      og.fillStyle = this._stopCols(og, L.key);
      const crest = [];
      og.beginPath();
      og.moveTo(0, L.baseY);
      const step = WORLD_W / L.count;
      for (let i = 0; i < L.count; i++) {
        const x0 = i * step;
        const h = L.baseY - L.amp * (0.4 + 0.6 * rnd01(L.count * 7 + i * 3.1));
        crest.push([x0 + step * 0.5, h]);
        og.lineTo(x0 + step * 0.5, h);
        const yv = L.baseY - L.amp * 0.12 * rnd01(L.count * 13 + i * 7.7);
        crest.push([x0 + step, yv]);
        og.lineTo(x0 + step, yv);
      }
      og.lineTo(WORLD_W, L.baseY);
      og.lineTo(0, L.baseY);
      og.closePath();
      og.fill();
      // T30：山脊顶缘受光缘（左上 45° 光 → 峰线亮边）
      og.strokeStyle = 'rgba(255,244,210,0.18)';
      og.lineWidth = 3.4; og.lineCap = 'round'; og.lineJoin = 'round';
      og.beginPath();
      og.moveTo(crest[0][0], crest[0][1]);
      for (let i = 1; i < crest.length; i++) og.lineTo(crest[i][0], crest[i][1]);
      og.stroke();
      og.restore();
      // 底缘渐隐：山体柔和融入地面（消除水平硬边界）
      og.globalCompositeOperation = 'destination-out';
      const fade = og.createLinearGradient(0, L.baseY - L.amp * 0.3, 0, L.baseY + 90);
      fade.addColorStop(0, 'rgba(0,0,0,0)');
      fade.addColorStop(1, 'rgba(0,0,0,1)');
      og.fillStyle = fade;
      og.fillRect(0, L.baseY - L.amp * 0.3, WORLD_W, L.amp * 0.3 + 94);
      og.globalCompositeOperation = 'source-over';
      g.drawImage(oc, 0, 0);
    }
  }

  _blobPath(g, x, y, rx, ry, seed) {
    const n = 10;
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      const w = 1 + (Math.sin(seed * 91.7 + i * 2.7) * 0.5 + Math.sin(seed * 57.3 + i * 1.3) * 0.5) * 0.2;
      const px = x + Math.cos(a) * rx * w, py = y + Math.sin(a) * ry * w;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath();
  }

  _blob(g, x, y, rx, ry, seed, fill, alpha) {
    g.save();
    if (alpha !== undefined) g.globalAlpha = alpha;
    g.fillStyle = fill;
    this._blobPath(g, x, y, rx, ry, seed);
    g.fill();
    g.restore();
  }

  _paintPatches(g) {
    const rng = this._rng;
    for (const reg of REGIONS) {
      const n = Math.max(3, Math.round((reg.x1 - reg.x0) / 210));
      for (let k = 0; k < n; k++) {
        const x = reg.x0 + rng() * (reg.x1 - reg.x0);
        const y = 420 + rng() * 600;
        const col = rng() > 0.5 ? reg.patch : reg.patch2;
        this._blob(g, x, y, 90 + rng() * 150, 45 + rng() * 80, k * 3.7 + reg.x0 * 0.01, col, 0.35 + rng() * 0.25);
      }
    }
  }

  _paintNoise(g) {
    const rng = this._rng;
    for (let k = 0; k < 720; k++) {
      const x = rng() * WORLD_W;
      const y = 380 + rng() * 660;
      if (this._inLake(x, y, 24)) continue;
      const reg = this._regionAt(x);
      g.fillStyle = (rng() > 0.5 ? reg.patch2 : reg.ridgeNear) + '';
      g.globalAlpha = 0.14 + rng() * 0.12;
      g.beginPath();
      g.ellipse(x, y, 1.5 + rng() * 2.5, 1 + rng() * 1.8, rng() * 3, 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
  }

  _paintLake(g) {
    const { x, y, rx, ry } = LAKE;
    const rng = this._rng;
    // 岸滩
    this._blob(g, x, y + 6, rx * 1.15, ry * 1.24, 7.3, '#d8c08c', 0.85);
    // 水体
    this._blob(g, x, y, rx, ry, 3.1, '#5a94aa', 1);
    this._blob(g, x - rx * 0.18, y - ry * 0.16, rx * 0.7, ry * 0.68, 5.7, '#6fb0c2', 0.8);
    // 岸线
    g.save();
    g.strokeStyle = 'rgba(46,80,92,0.55)';
    g.lineWidth = 3;
    this._blobPath(g, x, y, rx, ry, 3.1);
    g.stroke();
    g.restore();
    // 波光
    g.strokeStyle = 'rgba(230,245,250,0.4)';
    g.lineWidth = 2;
    for (let k = 0; k < 5; k++) {
      const wx = x - rx * 0.5 + rng() * rx, wy = y - ry * 0.4 + rng() * ry * 0.9;
      g.beginPath();
      g.moveTo(wx - 18 - rng() * 14, wy);
      g.quadraticCurveTo(wx, wy - 3, wx + 18 + rng() * 14, wy);
      g.stroke();
    }
    // 睡莲
    for (const [lx, ly] of [[x - 140, y + 30], [x - 60, y + 52], [x + 90, y + 38], [x + 180, y + 12]]) {
      g.fillStyle = '#4d8e48';
      g.beginPath(); g.ellipse(lx, ly, 11, 8, 0.3, 0, TAU); g.fill();
      g.fillStyle = '#5fa14f';
      g.beginPath(); g.ellipse(lx - 2, ly - 2, 7, 5, 0.3, 0, TAU); g.fill();
      if (rng() > 0.5) {
        g.fillStyle = '#f2c4d8';
        g.beginPath(); g.arc(lx + 3, ly - 3, 2.5, 0, TAU); g.fill();
      }
    }
    // 水鸟两只
    for (const [dx, dy] of [[x + 40, y - 20], [x + 78, y - 8]]) {
      g.fillStyle = '#f2ead8';
      g.beginPath(); g.ellipse(dx, dy, 9, 6, 0, 0, TAU); g.fill();
      g.beginPath(); g.arc(dx + 8, dy - 6, 4, 0, TAU); g.fill();
      g.fillStyle = '#e8a03a';
      g.beginPath(); g.moveTo(dx + 11, dy - 6); g.lineTo(dx + 16, dy - 5); g.lineTo(dx + 11, dy - 3); g.closePath(); g.fill();
    }
    // 岸边芦苇
    g.strokeStyle = '#6a8a4a';
    g.lineWidth = 2;
    for (let k = 0; k < 8; k++) {
      const bx = x - rx * 0.9 + k * 26, by = y - ry * 1.02;
      g.beginPath();
      g.moveTo(bx, by);
      g.quadraticCurveTo(bx + 3, by - 12, bx + 1, by - 22 - rng() * 8);
      g.stroke();
    }
  }

  // ---------- 植被 / 装饰 ----------

  rr(g, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + rr, y);
    g.arcTo(x + w, y, x + w, y + h, rr);
    g.arcTo(x + w, y + h, x, y + h, rr);
    g.arcTo(x, y + h, x, y, rr);
    g.arcTo(x, y, x + w, y, rr);
    g.closePath();
  }

  _circ(g, x, y, r, fill, edge, lw) {
    g.fillStyle = fill;
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    if (edge) {
      g.strokeStyle = edge; g.lineWidth = lw || 1.5;
      g.stroke();
    }
  }

  // T30：接触影（Style Bible 第四层：冷紫黑 AO，统一右下落影）
  _ao(g, x, y, rx, ry, a = 0.2) {
    g.fillStyle = SB.AO + a.toFixed(2) + ')';
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, TAU);
    g.fill();
  }

  // T30：平滑有机团冠轮廓（中点二次曲线闭合，KR 树冠/灌木共用）
  _canopy(g, x, y, rx, ry, seed, n = 7) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      const w = 1 + (Math.sin(seed * 91.7 + i * 2.4) * 0.5 + Math.sin(seed * 57.3 + i * 1.7) * 0.5) * 0.17;
      pts.push([x + Math.cos(a) * rx * w, y + Math.sin(a) * ry * w]);
    }
    g.beginPath();
    g.moveTo((pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2);
    for (let i = 1; i <= n; i++) {
      const p = pts[i % n], q = pts[(i + 1) % n];
      g.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
    }
    g.closePath();
  }

  // T30：KR 风格团冠树 —— 单一有机冠形一笔轮廓 + 左上受光冠面 + 高光点 + 冷紫 AO
  _tree(g, x, y, s, seed, pal) {
    const r = 26 * s;
    const v = Math.sin(seed * 57.3) * 0.5 + Math.sin(seed * 91.7) * 0.5;
    const jx = v * r * 0.12;
    this._ao(g, x + r * 0.26, y + r * 0.5, r * 0.95, r * 0.3, 0.2);
    // 后侧小簇（右后，被主冠压住形成群簇感）
    this._circ(g, x + r * 0.52 - jx, y - r * 0.28, r * 0.4, shade(pal.b, 0.14), SB.INK, 1.7);
    // 树干（墨轮廓圆角柱）
    g.fillStyle = pal.trunk;
    g.strokeStyle = SB.INK; g.lineWidth = 1.8;
    this.rr(g, x - 3.2 * s, y - r * 0.14, 6.4 * s, r * 0.74, 2.6 * s);
    g.fill(); g.stroke();
    // 主冠（一笔平滑轮廓）
    g.fillStyle = pal.b;
    this._canopy(g, x + jx * 0.4, y - r * 0.6, r * 0.84, r * 0.76, seed);
    g.strokeStyle = SB.INK; g.lineWidth = 2.0; g.lineJoin = 'round';
    g.fill(); g.stroke();
    // 左上受光冠面（45° 光）
    g.fillStyle = lit(pal.a, 0.36);
    this._canopy(g, x - r * 0.24 + jx, y - r * 0.74, r * 0.44, r * 0.38, seed + 3.7, 6);
    g.fill();
    // 顶部高光点
    g.fillStyle = pal.hi;
    g.beginPath();
    g.arc(x - r * 0.3 + jx, y - r * 0.86, r * 0.13, 0, TAU);
    g.arc(x + r * 0.02, y - r * 0.96, r * 0.09, 0, TAU);
    g.arc(x + r * 0.26, y - r * 0.72, r * 0.08, 0, TAU);
    g.fill();
  }

  _bush(g, x, y, s, pal) {
    const r = 11 * s;
    this._ao(g, x + 2, y + r * 0.5, r * 1.35, r * 0.42, 0.18);
    const seed = x * 0.13 + y * 0.07;
    g.fillStyle = pal.b;
    this._canopy(g, x, y - r * 0.22, r * 1.15, r * 0.85, seed);
    g.strokeStyle = SB.INK; g.lineWidth = 1.8; g.lineJoin = 'round';
    g.fill(); g.stroke();
    g.fillStyle = lit(pal.a, 0.3);
    this._canopy(g, x - r * 0.24, y - r * 0.4, r * 0.55, r * 0.42, seed + 2.1, 6);
    g.fill();
    // 浆果点缀
    g.fillStyle = '#c0392b';
    g.beginPath(); g.arc(x - r * 0.4, y - r * 0.1, 1.6, 0, TAU); g.arc(x + r * 0.3, y + 1, 1.6, 0, TAU); g.fill();
  }

  _paintDecor(g) {
    const rng = this._rng;
    for (const reg of REGIONS) {
      for (let k = 0; k < reg.density; k++) {
        const x = reg.x0 + rng() * (reg.x1 - reg.x0);
        const y = 430 + rng() * 560;
        if (this._nearRoad(x, y, 85)) continue;
        if (this._nearNode(x, y, 165)) continue;
        if (this._inLake(x, y, 30)) continue;
        const kind = reg.kinds[Math.floor(rng() * reg.kinds.length)];
        this._decor(g, kind, x, y, reg, rng);
      }
    }
  }

  _decor(g, kind, x, y, reg, rng) {
    g.save();
    g.translate(x, y);
    const s = 0.8 + rng() * 0.5;
    switch (kind) {
      case 'tree': this._tree(g, 0, 0, s, rng() * 100, TREE_GREEN); break;
      case 'tree2': this._tree(g, 0, 0, s, rng() * 100, TREE_DUSK); break;
      case 'tree3': this._tree(g, 0, 0, s, rng() * 100, TREE_NIGHT); break;
      case 'goldtree': this._tree(g, 0, 0, s, rng() * 100, TREE_GOLD); break;
      case 'bush': this._bush(g, 0, 0, s, TREE_GREEN); break;
      case 'bush2': this._bush(g, 0, 0, s, TREE_DUSK); break;
      case 'bush3': this._bush(g, 0, 0, s, TREE_NIGHT); break;
      case 'hay': {
        g.fillStyle = 'rgba(18,14,34,0.2)';
        g.beginPath(); g.ellipse(3, 8, 17, 6, 0, 0, TAU); g.fill();
        this._circ(g, 0, 0, 11 * s, '#e8c15e', '#1e1a14', 1.8);
        this._circ(g, -3, -4, 6 * s, '#f6dc8c', null, 0);
        g.strokeStyle = '#a07838'; g.lineWidth = 1.6;
        g.beginPath(); g.ellipse(0, 0, 8, 9, 0.3, -1.2, 1.4); g.stroke();
        break;
      }
      case 'fence': {
        g.strokeStyle = '#1e1a14'; g.lineWidth = 3.5;
        g.beginPath();
        g.moveTo(-26, -6); g.lineTo(26, -8);
        g.moveTo(-26, 2); g.lineTo(26, 0);
        g.stroke();
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(-18, -12); g.lineTo(-18, 6);
        g.moveTo(14, -14); g.lineTo(14, 4);
        g.stroke();
        break;
      }
      case 'well': {
        g.fillStyle = 'rgba(18,14,34,0.2)';
        g.beginPath(); g.ellipse(0, 6, 14, 5, 0, 0, TAU); g.fill();
        g.fillStyle = '#9a8a78'; g.strokeStyle = ROAD_EDGE; g.lineWidth = 1.5;
        g.fillRect(-10, -10, 20, 16); g.strokeRect(-10, -10, 20, 16);
        g.fillStyle = '#7a5a38';
        g.beginPath(); g.moveTo(-12, -10); g.lineTo(0, -24); g.lineTo(12, -10); g.closePath(); g.fill(); g.stroke();
        break;
      }
      case 'sheep': {
        const flip = rng() > 0.5 ? 1 : -1;
        g.fillStyle = 'rgba(18,14,34,0.18)';
        g.beginPath(); g.ellipse(0, 7, 12, 4, 0, 0, TAU); g.fill();
        g.fillStyle = '#f2ead8';
        g.beginPath(); g.ellipse(0, 0, 10 * s, 7 * s, 0, 0, TAU); g.fill();
        this._circ(g, 9 * flip, -5, 4, '#4a3e34', null, 0);
        g.fillStyle = '#2e2622';
        g.beginPath(); g.arc(10 * flip, -6, 1.2, 0, TAU); g.fill();
        break;
      }
      case 'flowers': case 'flowers2': {
        const cols = kind === 'flowers' ? ['#e8a0b4', '#f2d860', '#d87ae0'] : ['#ffd57a', '#ffe9a0', '#f2b4d0'];
        for (let k = 0; k < 5; k++) {
          g.fillStyle = cols[k % cols.length];
          g.beginPath();
          g.arc((rng() - 0.5) * 26, (rng() - 0.5) * 14, 2 + rng() * 1.5, 0, TAU);
          g.fill();
        }
        break;
      }
      case 'hoodoo': {
        g.fillStyle = 'rgba(18,14,34,0.24)';
        g.beginPath(); g.ellipse(0, 4, 18 * s, 6, 0, 0, TAU); g.fill();
        g.fillStyle = '#a3543a'; g.strokeStyle = 'rgba(70,30,18,0.7)'; g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(-12 * s, 4); g.lineTo(-8 * s, -26 * s); g.lineTo(8 * s, -30 * s); g.lineTo(12 * s, 4);
        g.closePath(); g.fill(); g.stroke();
        g.fillStyle = '#d08a5c';
        g.beginPath(); g.ellipse(0, -30 * s, 11 * s, 5 * s, 0, 0, TAU); g.fill(); g.stroke();
        break;
      }
      case 'rock': case 'rock2': {
        const c1 = kind === 'rock' ? '#8a7a68' : '#4a423e';
        const c2 = kind === 'rock' ? '#a89478' : '#5e544e';
        g.fillStyle = 'rgba(18,14,34,0.2)';
        g.beginPath(); g.ellipse(0, 5, 18 * s, 5, 0, 0, TAU); g.fill();
        g.fillStyle = c1; g.strokeStyle = ROAD_EDGE; g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(-16 * s, 5); g.lineTo(-9 * s, -16 * s); g.lineTo(4 * s, -20 * s); g.lineTo(15 * s, 5);
        g.closePath(); g.fill(); g.stroke();
        g.fillStyle = lit(c1, 0.2);
        g.beginPath();
        g.moveTo(-16 * s, 5); g.lineTo(-9 * s, -16 * s); g.lineTo(-3 * s, -18.6 * s); g.lineTo(-11 * s, 5);
        g.closePath(); g.fill();
        g.fillStyle = c2;
        g.beginPath();
        g.moveTo(-6 * s, 5); g.lineTo(-2 * s, -12 * s); g.lineTo(10 * s, -6 * s); g.lineTo(13 * s, 5);
        g.closePath(); g.fill();
        break;
      }
      case 'cairn': {
        g.fillStyle = 'rgba(18,14,34,0.2)';
        g.beginPath(); g.ellipse(0, 5, 14, 5, 0, 0, TAU); g.fill();
        this._circ(g, 0, 0, 9 * s, '#9a8a78', ROAD_EDGE, 1.3);
        this._circ(g, 0, -9 * s, 6.5 * s, '#a89888', ROAD_EDGE, 1.3);
        this._circ(g, 0, -17 * s, 4.5 * s, '#b8a898', ROAD_EDGE, 1.3);
        break;
      }
      case 'drytree': case 'burnt': {
        const trunk = kind === 'drytree' ? '#a08a6a' : '#2e2622';
        g.strokeStyle = trunk; g.lineWidth = 3.5;
        g.beginPath(); g.moveTo(0, 4); g.lineTo(0, -30 * s); g.stroke();
        g.lineWidth = 2.2;
        g.beginPath();
        g.moveTo(0, -16 * s); g.lineTo(-10 * s, -26 * s);
        g.moveTo(0, -22 * s); g.lineTo(9 * s, -32 * s);
        g.stroke();
        if (kind === 'burnt') {
          g.fillStyle = 'rgba(255,120,50,0.7)';
          g.beginPath(); g.arc(4, -10 * s, 1.6, 0, TAU); g.arc(-3, -22 * s, 1.4, 0, TAU); g.fill();
        }
        break;
      }
      case 'mushroom': case 'mushroomGlow': {
        const glow = kind === 'mushroomGlow';
        if (glow) {
          const grad = g.createRadialGradient(0, -6, 2, 0, -6, 16);
          grad.addColorStop(0, 'rgba(120,230,200,0.35)');
          grad.addColorStop(1, 'rgba(120,230,200,0)');
          g.fillStyle = grad;
          g.beginPath(); g.arc(0, -6, 16, 0, TAU); g.fill();
        }
        g.fillStyle = '#e8e0d0';
        g.fillRect(-2, -8, 4, 8);
        g.fillStyle = glow ? '#48b898' : '#c0392b';
        g.beginPath(); g.ellipse(0, -9, 7 * s, 4.5 * s, 0, Math.PI, 0); g.fill();
        if (!glow) {
          g.fillStyle = '#f2ead8';
          g.beginPath(); g.arc(-2, -11, 1.2, 0, TAU); g.arc(3, -10, 1.2, 0, TAU); g.fill();
        }
        break;
      }
      case 'slag': {
        g.fillStyle = 'rgba(18,14,34,0.22)';
        g.beginPath(); g.ellipse(0, 4, 20 * s, 6, 0, 0, TAU); g.fill();
        g.fillStyle = '#5a524c'; g.strokeStyle = SB.INK; g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(-18 * s, 4); g.lineTo(-10 * s, -14 * s); g.lineTo(6 * s, -10 * s); g.lineTo(17 * s, 4);
        g.closePath(); g.fill(); g.stroke();
        g.fillStyle = lit('#5a524c', 0.2);
        g.beginPath();
        g.moveTo(-18 * s, 4); g.lineTo(-10 * s, -14 * s); g.lineTo(-4 * s, -12.6 * s); g.lineTo(-12 * s, 4);
        g.closePath(); g.fill();
        g.fillStyle = '#7e766e';
        g.beginPath();
        g.moveTo(-6 * s, 4); g.lineTo(0, -8 * s); g.lineTo(12 * s, 4);
        g.closePath(); g.fill();
        break;
      }
      case 'lava': {
        g.fillStyle = '#2e2624';
        this._blobPath(g, 0, 0, 18 * s, 8 * s, rng() * 10);
        g.fill();
        const grad = g.createRadialGradient(0, 0, 2, 0, 0, 14 * s);
        grad.addColorStop(0, 'rgba(255,180,80,0.95)');
        grad.addColorStop(0.5, 'rgba(240,110,50,0.8)');
        grad.addColorStop(1, 'rgba(240,110,50,0)');
        g.fillStyle = grad;
        g.beginPath(); g.ellipse(0, 0, 15 * s, 7 * s, 0, 0, TAU); g.fill();
        break;
      }
      case 'chimney': {
        g.fillStyle = '#5e564e'; g.strokeStyle = SB.INK; g.lineWidth = 1.4;
        g.fillRect(-6 * s, -30 * s, 12 * s, 32 * s); g.strokeRect(-6 * s, -30 * s, 12 * s, 32 * s);
        g.fillStyle = 'rgba(160,150,140,0.4)';
        g.beginPath();
        g.arc(2, -38 * s, 5 * s, 0, TAU); g.arc(8, -46 * s, 7 * s, 0, TAU); g.arc(16, -54 * s, 9 * s, 0, TAU);
        g.fill();
        break;
      }
      case 'spike': {
        g.strokeStyle = '#1e1a14'; g.lineWidth = 3.5; g.lineCap = 'round';
        g.beginPath();
        g.moveTo(-10, 4); g.lineTo(-2, -26 * s);
        g.moveTo(12, 4); g.lineTo(4, -20 * s);
        g.stroke();
        g.fillStyle = '#1e1a14';
        g.beginPath(); g.moveTo(-4, -28 * s); g.lineTo(-1, -20 * s); g.lineTo(-7, -21 * s); g.closePath(); g.fill();
        break;
      }
      case 'bones': {
        g.strokeStyle = 'rgba(220,210,190,0.8)'; g.lineWidth = 2.4; g.lineCap = 'round';
        for (let k = 0; k < 3; k++) {
          g.beginPath();
          g.arc(0, 2, 6 + k * 4, Math.PI * 1.1, Math.PI * 1.9);
          g.stroke();
        }
        g.fillStyle = '#e0d6c4';
        g.beginPath(); g.arc(12, -2, 4.5, 0, TAU); g.fill();
        break;
      }
      // T17b-2b 新装饰件：红沼泽红树/芦苇 + 沙海仙人掌/遗迹柱
      case 'mangrove': {
        // 伞状暗红树冠 + 气根
        g.strokeStyle = SB.INK; g.lineWidth = 2; g.lineCap = 'round';
        for (let k = -2; k <= 2; k++) {
          g.beginPath();
          g.moveTo(k * 4, -6 * s);
          g.quadraticCurveTo(k * 5.4, 2, k * 6.2, 8);
          g.stroke();
        }
        this._tree(g, 0, -4, s * 0.92, rng() * 100, TREE_MARSH);
        break;
      }
      case 'reed': {
        g.strokeStyle = '#5e6a4e'; g.lineWidth = 1.8; g.lineCap = 'round';
        g.beginPath();
        for (let k = -3; k <= 3; k++) {
          g.moveTo(k * 2.6, 2);
          g.quadraticCurveTo(k * 3.4, -8, k * 4.2, -14 - Math.abs(k % 2) * 6);
        }
        g.stroke();
        g.fillStyle = '#6b4726';
        for (let k = -2; k <= 2; k += 2) {
          g.beginPath();
          g.ellipse(k * 4.2, -16 - Math.abs(k) * 3, 1.8, 4.2, k * 0.08, 0, TAU);
          g.fill();
        }
        break;
      }
      case 'cactus': {
        g.fillStyle = 'rgba(18,14,34,0.22)';
        g.beginPath(); g.ellipse(2, 6, 11 * s, 4 * s, 0, 0, TAU); g.fill();
        g.fillStyle = '#4f8a5e'; g.strokeStyle = SB.INK; g.lineWidth = 1.8;
        this.rr(g, -4.6 * s, -34 * s, 9.2 * s, 40 * s, 4.6 * s); g.fill(); g.stroke();
        this.rr(g, -12 * s, -18 * s, 7 * s, 6, 3); g.fill(); g.stroke();
        this.rr(g, -12 * s, -28 * s, 5, 16 * s, 2.5); g.fill(); g.stroke();
        this.rr(g, 5 * s, -12 * s, 7 * s, 6, 3); g.fill(); g.stroke();
        this.rr(g, 7.6 * s, -22 * s, 5, 16 * s, 2.5); g.fill(); g.stroke();
        g.fillStyle = 'rgba(240,250,230,0.8)';
        for (let k = 0; k < 6; k++) {
          g.beginPath();
          g.arc(-5.4 * s, -28 * s + k * 5, 0.9, 0, TAU);
          g.arc(5.4 * s, -26 * s + k * 5, 0.9, 0, TAU);
          g.fill();
        }
        break;
      }
      case 'pillar': {
        // 断裂砂岩柱 + 半掩断段（遗迹意象）
        g.fillStyle = 'rgba(18,14,34,0.22)';
        g.beginPath(); g.ellipse(0, 5, 13 * s, 4.6 * s, 0, 0, TAU); g.fill();
        g.fillStyle = '#b08050'; g.strokeStyle = SB.INK; g.lineWidth = 1.8;
        g.beginPath();
        g.moveTo(-7 * s, 5);
        g.lineTo(-5.6 * s, -26 * s);
        g.lineTo(-1 * s, -29 * s);
        g.lineTo(5 * s, -22 * s);
        g.lineTo(7 * s, 5);
        g.closePath(); g.fill(); g.stroke();
        g.strokeStyle = 'rgba(90,60,30,0.7)'; g.lineWidth = 1.2;
        for (let k = 0; k < 3; k++) {
          g.beginPath(); g.moveTo(-3 * s, (-18 + k * 7) * s); g.lineTo(3.6 * s, (-18 + k * 7) * s); g.stroke();
        }
        this.rr(g, 8 * s, -1, 14 * s, 7, 3); g.fillStyle = '#a8844e'; g.fill(); g.stroke();
        g.fillStyle = 'rgba(224,196,130,0.8)';
        g.beginPath(); g.ellipse(4, 6, 12 * s, 3.4 * s, 0.1, 0, TAU); g.fill();
        break;
      }
      case 'banner': {
        g.strokeStyle = '#1e1a14'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(0, 4); g.lineTo(0, -36 * s); g.stroke();
        g.fillStyle = '#8a3a2e';
        g.beginPath();
        g.moveTo(0, -36 * s); g.lineTo(20 * s, -32 * s); g.lineTo(0, -24 * s);
        g.closePath(); g.fill();
        break;
      }
      case 'ember': {
        g.fillStyle = '#241c1a';
        this._blobPath(g, 0, 0, 14 * s, 6 * s, rng() * 8);
        g.fill();
        const grad = g.createRadialGradient(0, -1, 1, 0, -1, 10 * s);
        grad.addColorStop(0, 'rgba(255,170,70,0.9)');
        grad.addColorStop(1, 'rgba(255,110,50,0)');
        g.fillStyle = grad;
        g.beginPath(); g.ellipse(0, -1, 11 * s, 5 * s, 0, 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,160,60,0.8)';
        g.beginPath(); g.arc(4, -8, 1.3, 0, TAU); g.arc(-5, -6, 1.1, 0, TAU); g.fill();
        break;
      }
      case 'crack': {
        g.strokeStyle = SB.INK_SOFT; g.lineWidth = 2.5;
        g.beginPath();
        g.moveTo(-16 * s, 0);
        g.lineTo(-6 * s, -3); g.lineTo(2 * s, 2); g.lineTo(14 * s, -2);
        g.stroke();
        break;
      }
      case 'snowrock': {
        g.fillStyle = 'rgba(18,14,34,0.2)';
        g.beginPath(); g.ellipse(0, 5, 16 * s, 5, 0, 0, TAU); g.fill();
        g.fillStyle = '#b8a890'; g.strokeStyle = ROAD_EDGE; g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(-14 * s, 5); g.lineTo(-7 * s, -14 * s); g.lineTo(8 * s, -16 * s); g.lineTo(14 * s, 5);
        g.closePath(); g.fill(); g.stroke();
        g.fillStyle = lit('#b8a890', 0.2);
        g.beginPath();
        g.moveTo(-14 * s, 5); g.lineTo(-7 * s, -14 * s); g.lineTo(-1 * s, -15.6 * s); g.lineTo(-8 * s, 5);
        g.closePath(); g.fill();
        g.fillStyle = '#fff6e0';
        g.beginPath();
        g.moveTo(-6 * s, -12 * s); g.lineTo(-1 * s, -16 * s); g.lineTo(7 * s, -13 * s); g.lineTo(2 * s, -9 * s);
        g.closePath(); g.fill();
        break;
      }
    }
    g.restore();
  }

  // ---------- 关卡小场景 ----------

  // T30：小屋基件 —— 墙体左亮右暗、屋顶左坡受光、AO 接触影、SB.INK 轮廓
  _hut(g, x, y, w, h, wall, roof, roofHi) {
    this._ao(g, x + w * 0.16, y + 4, w * 0.66, w * 0.2, 0.24);
    g.lineJoin = 'round';
    // 墙体
    g.fillStyle = wall;
    g.beginPath();
    g.moveTo(x - w / 2, y - h * 0.55); g.lineTo(x - w / 2, y);
    g.lineTo(x + w / 2, y); g.lineTo(x + w / 2, y - h * 0.55);
    g.closePath();
    g.strokeStyle = SB.INK; g.lineWidth = SB.LW_OUT;
    g.fill(); g.stroke();
    // 右下暗面 / 左上受光面
    g.fillStyle = shade(wall, 0.26);
    g.fillRect(x + w * 0.2, y - h * 0.55, w * 0.3 - 1, h * 0.55 - 1);
    g.fillStyle = lit(wall, 0.22);
    g.fillRect(x - w / 2 + 1.5, y - h * 0.55, w * 0.28, h * 0.55 - 1.5);
    // 屋顶（左坡亮 / 右坡暗）
    g.fillStyle = roof;
    g.beginPath();
    g.moveTo(x - w * 0.6, y - h * 0.55);
    g.lineTo(x, y - h * 1.18);
    g.lineTo(x + w * 0.6, y - h * 0.55);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = SB.LW_OUT; g.stroke();
    g.fillStyle = shade(roof, 0.28);
    g.beginPath();
    g.moveTo(x, y - h * 1.18); g.lineTo(x + w * 0.6, y - h * 0.55); g.lineTo(x, y - h * 0.55);
    g.closePath(); g.fill();
    g.fillStyle = roofHi;
    g.beginPath();
    g.moveTo(x - w * 0.34, y - h * 0.62);
    g.lineTo(x, y - h * 1.1);
    g.lineTo(x, y - h * 0.62);
    g.closePath(); g.fill();
    // 门 + 金把点缀
    g.fillStyle = '#3a2c1a';
    g.fillRect(x - 4, y - 11, 8, 11);
    g.fillStyle = SB.GOLD;
    g.beginPath(); g.arc(x + 2, y - 6, 1.1, 0, TAU); g.fill();
  }

  // T30：塔楼基件 —— 收腰塔体左亮右暗、锥顶左亮右暗、金旗点缀、AO、SB.INK 轮廓
  _towerBody(g, x, y, w, h, body, roofC, winGlow) {
    this._ao(g, x + w * 0.2, y + 3, w * 0.72, w * 0.22, 0.24);
    g.lineJoin = 'round';
    const bodyPath = () => {
      g.beginPath();
      g.moveTo(x - w / 2, y); g.lineTo(x - w / 2 + 3, y - h);
      g.lineTo(x + w / 2 - 3, y - h); g.lineTo(x + w / 2, y);
      g.closePath();
    };
    // 塔体：固有色 → 左上受光带 → 右下暗面 → 墨轮廓
    bodyPath(); g.fillStyle = body; g.fill();
    g.fillStyle = lit(body, 0.26);
    g.beginPath();
    g.moveTo(x - w / 2 + 1.5, y); g.lineTo(x - w / 2 + 4.5, y - h);
    g.lineTo(x - w * 0.05, y - h); g.lineTo(x - w * 0.05, y);
    g.closePath(); g.fill();
    g.fillStyle = shade(body, 0.28);
    g.beginPath();
    g.moveTo(x + w * 0.16, y); g.lineTo(x + w * 0.16, y - h);
    g.lineTo(x + w / 2 - 3, y - h); g.lineTo(x + w / 2, y);
    g.closePath(); g.fill();
    bodyPath(); g.strokeStyle = SB.INK; g.lineWidth = SB.LW_OUT; g.stroke();
    // 锥顶（左亮右暗）
    g.fillStyle = roofC;
    g.beginPath();
    g.moveTo(x - w * 0.72, y - h); g.lineTo(x, y - h - w * 0.85); g.lineTo(x + w * 0.72, y - h);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = SB.LW_OUT; g.stroke();
    g.fillStyle = shade(roofC, 0.3);
    g.beginPath();
    g.moveTo(x, y - h - w * 0.85); g.lineTo(x + w * 0.72, y - h); g.lineTo(x, y - h);
    g.closePath(); g.fill();
    // 顶旗（金点缀）
    g.strokeStyle = SB.INK; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(x, y - h - w * 0.85); g.lineTo(x, y - h - w * 1.14); g.stroke();
    g.fillStyle = SB.GOLD;
    g.beginPath();
    g.moveTo(x, y - h - w * 1.14); g.lineTo(x + w * 0.36, y - h - w * 1.04); g.lineTo(x, y - h - w * 0.94);
    g.closePath(); g.fill();
    // 亮窗
    g.fillStyle = winGlow;
    g.beginPath(); g.arc(x, y - h * 0.45, w * 0.16, 0, TAU); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 1.2;
    g.stroke();
  }

  // T30：帐篷基件 —— 左坡受光 / 右坡暗 + 门帘暗面 + AO + SB.INK 轮廓
  _tent(g, x, y, w, h, cloth) {
    this._ao(g, x + 2, y + 2, w * 0.62, w * 0.18, 0.2);
    g.lineJoin = 'round';
    g.fillStyle = cloth;
    g.beginPath();
    g.moveTo(x - w / 2, y); g.lineTo(x, y - h); g.lineTo(x + w / 2, y);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 1.8; g.stroke();
    g.fillStyle = lit(cloth, 0.22);
    g.beginPath();
    g.moveTo(x - w / 2 + 1, y); g.lineTo(x, y - h); g.lineTo(x, y);
    g.closePath(); g.fill();
    g.fillStyle = shade(cloth, 0.32);
    g.beginPath();
    g.moveTo(x, y - h); g.lineTo(x + w * 0.16, y); g.lineTo(x, y);
    g.closePath(); g.fill();
  }

  _smoke(g, x, y, scale) {
    g.fillStyle = 'rgba(230,225,215,0.4)';
    g.beginPath();
    g.arc(x, y - 10 * scale, 4 * scale, 0, TAU);
    g.arc(x + 5 * scale, y - 20 * scale, 6 * scale, 0, TAU);
    g.arc(x + 13 * scale, y - 32 * scale, 8 * scale, 0, TAU);
    g.fill();
    g.fillStyle = 'rgba(230,225,215,0.22)';
    g.beginPath();
    g.arc(x + 24 * scale, y - 44 * scale, 10 * scale, 0, TAU);
    g.fill();
  }

  _paintScenes(g) {
    for (const nd of this.nodes) {
      const fn = {
        village: () => this._sceneVillage(g, nd.x, nd.y),
        farm: () => this._sceneFarm(g, nd.x, nd.y),
        gate: () => this._sceneGate(g, nd.x, nd.y),
        tower: () => this._sceneTower(g, nd.x, nd.y),
        mill: () => this._sceneMill(g, nd.x, nd.y),
        furnace: () => this._sceneFurnace(g, nd.x, nd.y),
        camp: () => this._sceneCamp(g, nd.x, nd.y),
        volcano: () => this._sceneVolcano(g, nd.x, nd.y),
        nightTower: () => this._sceneNightTower(g, nd.x, nd.y),
        twin: () => this._sceneTwin(g, nd.x, nd.y),
        ember: () => this._sceneEmber(g, nd.x, nd.y),
        castle: () => this._sceneCastle(g, nd.x, nd.y),
        snowGate: () => this._sceneSnowGate(g, nd.x, nd.y),
        marshTrek: () => this._sceneMarshTrek(g, nd.x, nd.y),
        duneRuins: () => this._sceneDuneRuins(g, nd.x, nd.y),
        polarKeep: () => this._scenePolarKeep(g, nd.x, nd.y),
        grove: () => this._sceneGrove(g, nd.x, nd.y),
        ruinsGate: () => this._sceneRuinsGate(g, nd.x, nd.y),
      }[nd.scene];
      if (fn) fn();
    }
  }

  // T36 幽影林庭节点场景：盘根古树 + 垂挂萤灯 + 发光菌
  _sceneGrove(g, x, y) {
    g.fillStyle = 'rgba(24,54,48,0.35)';
    g.beginPath(); g.ellipse(x + 2, y + 14, 70, 20, 0, 0, TAU); g.fill();
    // 古树干
    g.fillStyle = '#5a4632'; g.strokeStyle = SB.INK; g.lineWidth = 2.2; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(x - 12, y + 12); g.quadraticCurveTo(x - 6, y - 18, x - 2, y - 40); g.lineTo(x + 12, y - 40); g.quadraticCurveTo(x + 8, y - 14, x + 16, y + 12); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = lit('#5a4632', 0.24);
    g.beginPath(); g.moveTo(x - 12, y + 12); g.quadraticCurveTo(x - 6, y - 18, x - 2, y - 40); g.lineTo(x + 2, y - 40); g.quadraticCurveTo(x - 2, y - 12, x + 2, y + 12); g.closePath(); g.fill();
    // 树冠三层团（深青绿）
    for (const c of [[-26, -54, 30, 20, '#2f6a54'], [26, -58, 32, 21, '#275c4a'], [0, -76, 38, 24, '#357a60']]) {
      g.fillStyle = c[4]; g.strokeStyle = SB.INK; g.lineWidth = 2;
      g.beginPath(); g.ellipse(x + c[0], y + c[1], c[2], c[3], 0, 0, TAU); g.fill(); g.stroke();
      g.fillStyle = 'rgba(190,255,220,0.16)';
      g.beginPath(); g.ellipse(x + c[0] - 8, y + c[1] - 6, c[2] * 0.5, c[3] * 0.42, 0, 0, TAU); g.fill();
    }
    // 垂挂萤灯 3
    for (const lx of [-22, 4, 28]) {
      g.strokeStyle = '#2a1c12'; g.lineWidth = 1.6;
      g.beginPath(); g.moveTo(x + lx * 0.5, y - 52); g.lineTo(x + lx, y - 30 + (lx < 0 ? 4 : 0)); g.stroke();
      g.fillStyle = 'rgba(200,255,150,0.28)';
      g.beginPath(); g.arc(x + lx, y - 26 + (lx < 0 ? 4 : 0), 8, 0, TAU); g.fill();
      g.fillStyle = '#d8ff8a'; g.beginPath(); g.arc(x + lx, y - 26 + (lx < 0 ? 4 : 0), 3.4, 0, TAU); g.fill();
      g.strokeStyle = SB.INK; g.lineWidth = 1.2; g.stroke();
    }
    // 发光菌 2
    for (const m of [[-40, 6], [42, 2]]) {
      g.fillStyle = '#e2e8d0'; g.strokeStyle = SB.INK; g.lineWidth = 1.4;
      g.fillRect(x + m[0] - 1.6, y + m[1], 3.2, 8); g.strokeRect(x + m[0] - 1.6, y + m[1], 3.2, 8);
      g.fillStyle = '#9bff6a'; g.beginPath(); g.ellipse(x + m[0], y + m[1], 7.5, 4.2, 0, 0, TAU); g.fill(); g.stroke();
    }
  }

  // T36 残垣古道节点场景：断拱石门 + 石柱残垣 + 苔痕火盆
  _sceneRuinsGate(g, x, y) {
    g.fillStyle = 'rgba(40,40,30,0.3)';
    g.beginPath(); g.ellipse(x + 2, y + 14, 72, 20, 0, 0, TAU); g.fill();
    const stone = '#a8a48e', stoneD = '#7a7664';
    // 左右断柱
    for (const sgn of [-1, 1]) {
      g.fillStyle = sgn < 0 ? lit(stone, 0.16) : stone; g.strokeStyle = SB.INK; g.lineWidth = 2.2;
      g.fillRect(x + sgn * 34 - 10, y - 46, 20, 58); g.strokeRect(x + sgn * 34 - 10, y - 46, 20, 58);
      g.fillStyle = stoneD; g.fillRect(x + sgn * 34 - 12, y + 6, 24, 10); g.strokeRect(x + sgn * 34 - 12, y + 6, 24, 10);
      // 柱头
      g.fillStyle = stone; g.fillRect(x + sgn * 34 - 14, y - 52, 28, 8); g.strokeRect(x + sgn * 34 - 14, y - 52, 28, 8);
    }
    // 断拱（仅剩左半弧 + 缺口）
    g.strokeStyle = SB.INK; g.lineWidth = 14; g.beginPath(); g.arc(x - 4, y - 46, 38, Math.PI * 1.02, Math.PI * 1.58); g.stroke();
    g.strokeStyle = stone; g.lineWidth = 9.6; g.beginPath(); g.arc(x - 4, y - 46, 38, Math.PI * 1.02, Math.PI * 1.58); g.stroke();
    // 门内暗影
    g.fillStyle = 'rgba(24,22,18,0.55)'; g.beginPath(); g.ellipse(x, y - 4, 22, 26, 0, 0, TAU); g.fill();
    // 火盆（金点缀）
    g.fillStyle = '#4a4034'; g.strokeStyle = SB.INK; g.lineWidth = 1.8;
    g.beginPath(); g.moveTo(x + 6, y - 8); g.lineTo(x + 20, y - 8); g.lineTo(x + 16, y + 2); g.lineTo(x + 10, y + 2); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = SB.GOLD; g.beginPath(); g.moveTo(x + 8, y - 8); g.quadraticCurveTo(x + 13, y - 26, x + 18, y - 8); g.closePath(); g.fill();
    // 苔痕
    g.fillStyle = 'rgba(120,170,90,0.55)';
    for (const m of [[-38, 0, 7, 4], [30, 6, 9, 4], [-12, 8, 8, 4]]) { g.beginPath(); g.ellipse(x + m[0], y + m[1], m[2], m[3], 0, 0, TAU); g.fill(); }
  }

  // 起点村庄：几间小屋 + 炊烟 + 木栅
  _sceneVillage(g, x, y) {
    // T30：庭院受光地坪 + 暖窗点缀
    g.fillStyle = 'rgba(235,208,152,0.45)';
    g.beginPath(); g.ellipse(x + 2, y + 16, 76, 21, 0, 0, TAU); g.fill();
    this._hut(g, x - 44, y + 6, 44, 34, '#d8b278', '#a05232', '#b86a42');
    this._hut(g, x + 40, y + 12, 38, 30, '#c8a06a', '#8a4630', '#a05a3a');
    this._hut(g, x + 2, y - 14, 52, 40, '#e0bc84', '#b86a3a', '#cc7f4a');
    this._smoke(g, x + 10, y - 62, 0.9);
    // 暖窗光点（45° 光下的金色点缀）
    g.fillStyle = SB.GOLD;
    g.beginPath(); g.arc(x - 46, y - 8, 2.4, 0, TAU); g.arc(x + 4, y - 30, 2.6, 0, TAU); g.fill();
    g.strokeStyle = '#1e1a14'; g.lineWidth = 2.6;
    g.beginPath();
    g.moveTo(x - 84, y + 20); g.lineTo(x - 52, y + 22);
    g.moveTo(x - 80, y + 14); g.lineTo(x - 80, y + 26);
    g.moveTo(x - 62, y + 15); g.lineTo(x - 62, y + 27);
    g.stroke();
    this._tree(g, x - 66, y - 6, 0.9, 12.7, TREE_GREEN);
  }

  // 农庄：谷仓 + 风车 + 草垛 + 田垄
  _sceneFarm(g, x, y) {
    this._hut(g, x - 34, y + 4, 56, 42, '#c89058', '#b0603a', '#c47a4a');
    // 风车（T30：左亮右暗 + 墨轮廓）
    this._ao(g, x + 54, y + 8, 18, 6, 0.2);
    g.fillStyle = '#a89068'; g.strokeStyle = SB.INK; g.lineWidth = 1.7;
    g.beginPath();
    g.moveTo(x + 44, y + 6); g.lineTo(x + 47, y - 34); g.lineTo(x + 57, y - 34); g.lineTo(x + 60, y + 6);
    g.closePath(); g.fill(); g.stroke();
    g.fillStyle = shade('#a89068', 0.26);
    g.beginPath();
    g.moveTo(x + 55, y + 6); g.lineTo(x + 55.5, y - 34); g.lineTo(x + 57, y - 34); g.lineTo(x + 60, y + 6);
    g.closePath(); g.fill();
    g.save();
    g.translate(x + 52, y - 36);
    g.fillStyle = '#6e5238';
    g.strokeStyle = SB.INK_SOFT; g.lineWidth = 1;
    for (let k = 0; k < 4; k++) {
      g.rotate(Math.PI / 2);
      g.fillRect(0, -2.5, 26, 5);
      g.strokeRect(0, -2.5, 26, 5);
    }
    g.fillStyle = SB.GOLD;
    g.beginPath(); g.arc(0, 0, 2.6, 0, TAU); g.fill();
    g.restore();
    // 草垛（顶面受光）
    this._circ(g, x + 6, y + 22, 9, '#e8c15e', '#1e1a14', 1.5);
    this._circ(g, x + 3, y + 19, 4.5, '#f6dc8c', null, 0);
    this._circ(g, x + 24, y + 26, 7, '#e8c15e', '#1e1a14', 1.5);
    this._circ(g, x + 22, y + 24, 3.4, '#f6dc8c', null, 0);
    // 田垄
    g.strokeStyle = 'rgba(120,92,54,0.55)'; g.lineWidth = 3;
    for (let k = 0; k < 4; k++) {
      g.beginPath();
      g.moveTo(x - 70, y + 16 + k * 7);
      g.lineTo(x - 24, y + 12 + k * 7);
      g.stroke();
    }
  }

  // 峡谷石门：赤岩双柱 + 顶梁
  _sceneGate(g, x, y) {
    this._ao(g, x + 3, y + 8, 62, 14, 0.24);
    g.lineJoin = 'round';
    // 左柱（固有色 → 左上受光 → 右下暗面 → 墨轮廓）
    g.fillStyle = '#b25f3c'; g.strokeStyle = SB.INK; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x - 52, y + 6); g.lineTo(x - 44, y - 56); g.lineTo(x - 24, y - 62); g.lineTo(x - 18, y + 6);
    g.closePath(); g.fill();
    g.fillStyle = lit('#b25f3c', 0.24);
    g.beginPath();
    g.moveTo(x - 52, y + 6); g.lineTo(x - 44, y - 56); g.lineTo(x - 38, y - 58.6); g.lineTo(x - 46, y + 6);
    g.closePath(); g.fill();
    g.fillStyle = shade('#b25f3c', 0.24);
    g.beginPath();
    g.moveTo(x - 26, y + 6); g.lineTo(x - 26.6, y - 60.4); g.lineTo(x - 24, y - 62); g.lineTo(x - 18, y + 6);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x - 52, y + 6); g.lineTo(x - 44, y - 56); g.lineTo(x - 24, y - 62); g.lineTo(x - 18, y + 6);
    g.closePath(); g.stroke();
    // 右柱
    g.fillStyle = '#b25f3c';
    g.beginPath();
    g.moveTo(x + 18, y + 6); g.lineTo(x + 26, y - 52); g.lineTo(x + 46, y - 46); g.lineTo(x + 54, y + 6);
    g.closePath(); g.fill();
    g.fillStyle = lit('#b25f3c', 0.24);
    g.beginPath();
    g.moveTo(x + 18, y + 6); g.lineTo(x + 26, y - 52); g.lineTo(x + 32, y - 55.4); g.lineTo(x + 24, y + 6);
    g.closePath(); g.fill();
    g.fillStyle = shade('#b25f3c', 0.24);
    g.beginPath();
    g.moveTo(x + 49, y + 6); g.lineTo(x + 44.6, y - 47.6); g.lineTo(x + 46, y - 46); g.lineTo(x + 54, y + 6);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x + 18, y + 6); g.lineTo(x + 26, y - 52); g.lineTo(x + 46, y - 46); g.lineTo(x + 54, y + 6);
    g.closePath(); g.stroke();
    // 顶梁（左受光）
    g.fillStyle = '#a3543a';
    g.save();
    g.translate(x, y - 58); g.rotate(-0.06);
    g.fillRect(-34, -8, 68, 14);
    g.fillStyle = lit('#a3543a', 0.2);
    g.fillRect(-34, -8, 68, 5);
    g.strokeStyle = SB.INK; g.lineWidth = 1.8;
    g.strokeRect(-34, -8, 68, 14);
    g.restore();
    g.fillStyle = '#d08a5c';
    g.beginPath(); g.ellipse(x - 34, y - 58, 12, 5, -0.05, 0, TAU); g.fill();
    g.beginPath(); g.ellipse(x + 36, y - 50, 11, 5, 0.06, 0, TAU); g.fill();
    this._circ(g, x + 72, y + 2, 7, '#9a8a78', SB.INK, 1.3);
    this._circ(g, x - 70, y + 4, 5.5, '#a89888', SB.INK, 1.3);
  }

  // 暮色林哨塔：石塔 + 锥顶 + 暖窗
  _sceneTower(g, x, y) {
    this._towerBody(g, x, y + 4, 30, 62, '#8a7a98', '#5e4a78', '#f2d8a0');
    this._tree(g, x - 44, y + 10, 1.0, 41.3, TREE_DUSK);
    this._tree(g, x + 42, y + 6, 0.85, 8.9, TREE_DUSK);
    g.fillStyle = 'rgba(220,200,255,0.25)';
    g.beginPath(); g.arc(x - 10, y - 78, 3, 0, TAU); g.arc(x + 16, y - 84, 2.4, 0, TAU); g.fill();
  }

  // 湖畔磨坊：小屋 + 水轮 + 栈桥 + 芦苇
  _sceneMill(g, x, y) {
    this._hut(g, x - 8, y - 6, 50, 38, '#c8a06a', '#7a5a3a', '#8f6c48');
    // 水轮（T30：墨轮廓辐条 + 金色轮毂）
    g.strokeStyle = SB.INK; g.lineWidth = 3.4;
    g.beginPath(); g.arc(x + 34, y + 6, 16, 0, TAU); g.stroke();
    g.fillStyle = '#6e4a2e';
    g.lineWidth = 2.4;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU;
      g.beginPath();
      g.moveTo(x + 34, y + 6);
      g.lineTo(x + 34 + Math.cos(a) * 16, y + 6 + Math.sin(a) * 16);
      g.stroke();
    }
    g.fillStyle = SB.GOLD;
    g.beginPath(); g.arc(x + 34, y + 6, 3.2, 0, TAU); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 1.2; g.stroke();
    // 栈桥伸向湖面（板面左亮右暗）
    g.save();
    g.translate(x - 40, y + 22); g.rotate(0.24);
    g.fillStyle = '#8a6a44'; g.strokeStyle = SB.INK; g.lineWidth = 1.5;
    g.fillRect(-8, -5, 52, 9); g.strokeRect(-8, -5, 52, 9);
    g.fillStyle = lit('#8a6a44', 0.24);
    g.fillRect(-8, -5, 52, 3);
    g.restore();
    g.strokeStyle = '#5e4a30'; g.lineWidth = 2.4;
    g.beginPath(); g.moveTo(x - 60, y + 34); g.lineTo(x - 58, y + 46); g.moveTo(x - 34, y + 28); g.lineTo(x - 33, y + 42); g.stroke();
  }

  // 熔炉：石炉 + 炉口火光 + 烟囱烟
  _sceneFurnace(g, x, y) {
    this._ao(g, x + 3, y + 8, 58, 14, 0.24);
    g.lineJoin = 'round';
    // 石炉体（固有色 → 左上受光 → 右下暗面 → 墨轮廓）
    g.fillStyle = '#6e6862'; g.strokeStyle = SB.INK; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x - 40, y + 6); g.lineTo(x - 30, y - 44); g.lineTo(x + 30, y - 44); g.lineTo(x + 40, y + 6);
    g.closePath(); g.fill();
    g.fillStyle = lit('#6e6862', 0.22);
    g.beginPath();
    g.moveTo(x - 40, y + 6); g.lineTo(x - 30, y - 44); g.lineTo(x - 12, y - 44); g.lineTo(x - 22, y + 6);
    g.closePath(); g.fill();
    g.fillStyle = shade('#6e6862', 0.26);
    g.beginPath();
    g.moveTo(x + 16, y + 6); g.lineTo(x + 12, y - 44); g.lineTo(x + 30, y - 44); g.lineTo(x + 40, y + 6);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x - 40, y + 6); g.lineTo(x - 30, y - 44); g.lineTo(x + 30, y - 44); g.lineTo(x + 40, y + 6);
    g.closePath(); g.stroke();
    g.fillStyle = '#7e766e';
    g.fillRect(x - 34, y - 50, 68, 9); g.strokeRect(x - 34, y - 50, 68, 9);
    // 炉口火光
    const grad = g.createRadialGradient(x, y - 16, 3, x, y - 16, 26);
    grad.addColorStop(0, 'rgba(255,200,90,0.95)');
    grad.addColorStop(0.5, 'rgba(255,130,50,0.8)');
    grad.addColorStop(1, 'rgba(255,110,50,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y - 16, 26, 0, TAU); g.fill();
    g.fillStyle = '#2e2624';
    g.beginPath(); g.arc(x, y - 14, 12, Math.PI, 0); g.fill();
    g.fillStyle = '#ffb45a';
    g.beginPath(); g.arc(x, y - 14, 7, Math.PI, 0); g.fill();
    // 烟囱 + 烟
    g.fillStyle = '#5e564e'; g.strokeStyle = SB.INK; g.lineWidth = 1.6;
    g.fillRect(x + 22, y - 66, 12, 18); g.strokeRect(x + 22, y - 66, 12, 18);
    this._smoke(g, x + 26, y - 70, 0.8);
  }

  // 围城营地：帐篷 + 篝火 + 战旗 + 木桩栅
  _sceneCamp(g, x, y) {
    this._tent(g, x - 38, y + 8, 40, 30, '#c8b090');
    this._tent(g, x + 34, y + 12, 34, 26, '#b8a084');
    this._tent(g, x + 8, y - 10, 30, 24, '#c8b090');
    // 篝火
    g.strokeStyle = '#4a3222'; g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x - 10, y + 30); g.lineTo(x + 10, y + 34);
    g.moveTo(x - 10, y + 34); g.lineTo(x + 10, y + 30);
    g.stroke();
    const grad = g.createRadialGradient(x, y + 26, 2, x, y + 26, 20);
    grad.addColorStop(0, 'rgba(255,190,80,0.85)');
    grad.addColorStop(1, 'rgba(255,120,50,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y + 26, 20, 0, TAU); g.fill();
    // 战旗（T30：旗面左亮右暗 + 金徽点）
    g.strokeStyle = '#1e1a14'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(x + 62, y + 16); g.lineTo(x + 62, y - 44); g.stroke();
    g.fillStyle = '#8a3a2e';
    g.beginPath();
    g.moveTo(x + 62, y - 44); g.lineTo(x + 88, y - 38); g.lineTo(x + 62, y - 28);
    g.closePath(); g.fill();
    g.fillStyle = shade('#8a3a2e', 0.3);
    g.beginPath();
    g.moveTo(x + 62, y - 44); g.lineTo(x + 88, y - 38); g.lineTo(x + 62, y - 36);
    g.closePath(); g.fill();
    g.fillStyle = SB.GOLD;
    g.beginPath(); g.arc(x + 68, y - 37, 2.2, 0, TAU); g.fill();
    // 木桩栅
    g.strokeStyle = '#1e1a14'; g.lineWidth = 4;
    for (let k = 0; k < 5; k++) {
      const px = x - 74 + k * 9, py = y + 14 - k * 1.4;
      g.beginPath(); g.moveTo(px, py + 8); g.lineTo(px + 1, py - 10); g.stroke();
    }
  }

  // 终焉火山口：黑锥 + 熔口 + 岩浆流 + 烟
  _sceneVolcano(g, x, y) {
    this._ao(g, x + 4, y + 10, 74, 16, 0.28);
    g.lineJoin = 'round';
    // 锥体（固有色 → 左上受光面 → 右下暗面 → 墨轮廓）
    g.fillStyle = '#3a3232'; g.strokeStyle = SB.INK; g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(x - 62, y + 8); g.lineTo(x - 20, y - 52); g.lineTo(x + 20, y - 52); g.lineTo(x + 62, y + 8);
    g.closePath(); g.fill();
    g.fillStyle = lit('#3a3232', 0.2);
    g.beginPath();
    g.moveTo(x - 62, y + 8); g.lineTo(x - 20, y - 52); g.lineTo(x - 4, y - 52); g.lineTo(x - 34, y + 8);
    g.closePath(); g.fill();
    g.fillStyle = shade('#3a3232', 0.3);
    g.beginPath();
    g.moveTo(x + 12, y - 52); g.lineTo(x + 20, y - 52); g.lineTo(x + 62, y + 8); g.lineTo(x + 32, y + 8);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(x - 62, y + 8); g.lineTo(x - 20, y - 52); g.lineTo(x + 20, y - 52); g.lineTo(x + 62, y + 8);
    g.closePath(); g.stroke();
    g.fillStyle = '#2a2424';
    g.beginPath();
    g.moveTo(x - 26, y - 50); g.lineTo(x - 14, y - 62); g.lineTo(x + 14, y - 62); g.lineTo(x + 26, y - 50);
    g.closePath(); g.fill(); g.stroke();
    // 熔口
    const grad = g.createRadialGradient(x, y - 56, 3, x, y - 56, 24);
    grad.addColorStop(0, 'rgba(255,190,80,0.95)');
    grad.addColorStop(0.45, 'rgba(255,110,50,0.85)');
    grad.addColorStop(1, 'rgba(255,110,50,0)');
    g.fillStyle = grad;
    g.beginPath(); g.ellipse(x, y - 56, 24, 9, 0, 0, TAU); g.fill();
    // 岩浆流
    g.strokeStyle = 'rgba(240,110,50,0.85)'; g.lineWidth = 3.5; g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x - 10, y - 50); g.quadraticCurveTo(x - 24, y - 20, x - 34, y + 4);
    g.stroke();
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(x + 10, y - 50); g.quadraticCurveTo(x + 20, y - 24, x + 16, y + 2);
    g.stroke();
    this._smoke(g, x + 2, y - 66, 1.1);
    this._circ(g, x - 78, y + 6, 8, '#2a2424', SB.INK, 1.4);
    this._circ(g, x + 80, y + 8, 6, '#2a2424', SB.INK, 1.4);
  }

  // 月夜林哨：冷色高塔 + 月下窗光
  _sceneNightTower(g, x, y) {
    this._towerBody(g, x, y + 4, 26, 74, '#8a92ac', '#3e4a66', '#cfe0ff');
    this._tree(g, x - 40, y + 10, 0.95, 22.1, TREE_NIGHT);
    this._tree(g, x + 40, y + 8, 0.8, 5.6, TREE_NIGHT);
    // 萤火
    g.fillStyle = 'rgba(170,230,255,0.7)';
    g.beginPath();
    g.arc(x - 24, y - 40, 1.6, 0, TAU); g.arc(x + 20, y - 56, 1.4, 0, TAU); g.arc(x - 8, y - 70, 1.3, 0, TAU);
    g.fill();
  }

  // 双王平原：两座对峙小堡（青旗 / 赤旗）
  _sceneTwin(g, x, y) {
    // 双旗（先画，塔楼基件的金旗叠于其上）
    g.strokeStyle = '#1e1a14'; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x - 30, y - 58); g.lineTo(x - 30, y - 72);
    g.moveTo(x + 30, y - 58); g.lineTo(x + 30, y - 72);
    g.stroke();
    g.fillStyle = '#4a8a8a';
    g.beginPath(); g.moveTo(x - 30, y - 72); g.lineTo(x - 14, y - 68); g.lineTo(x - 30, y - 64); g.closePath(); g.fill();
    g.fillStyle = shade('#4a8a8a', 0.24);
    g.beginPath(); g.moveTo(x - 30, y - 72); g.lineTo(x - 14, y - 68); g.lineTo(x - 30, y - 68); g.closePath(); g.fill();
    g.fillStyle = '#a04a3a';
    g.beginPath(); g.moveTo(x + 30, y - 72); g.lineTo(x + 46, y - 68); g.lineTo(x + 30, y - 64); g.closePath(); g.fill();
    g.fillStyle = shade('#a04a3a', 0.24);
    g.beginPath(); g.moveTo(x + 30, y - 72); g.lineTo(x + 46, y - 68); g.lineTo(x + 30, y - 68); g.closePath(); g.fill();
    this._towerBody(g, x - 30, y + 8, 26, 48, '#b8a890', '#4a8a8a', '#f2e8c8');
    this._towerBody(g, x + 30, y + 8, 26, 48, '#b8a890', '#a04a3a', '#f2e8c8');
    // 旗间拱门（T30：左亮右暗 + 墨轮廓）
    g.fillStyle = '#a89880'; g.strokeStyle = SB.INK; g.lineWidth = 1.7;
    g.beginPath();
    g.moveTo(x - 10, y + 8); g.lineTo(x - 10, y - 20); g.quadraticCurveTo(x, y - 32, x + 10, y - 20); g.lineTo(x + 10, y + 8);
    g.closePath(); g.fill(); g.stroke();
    g.fillStyle = shade('#a89880', 0.26);
    g.beginPath();
    g.moveTo(x + 2, y + 8); g.lineTo(x + 2, y - 26); g.quadraticCurveTo(x + 6, y - 28.4, x + 10, y - 20); g.lineTo(x + 10, y + 8);
    g.closePath(); g.fill();
    this._circ(g, x - 66, y + 12, 8, '#e8c15e', '#1e1a14', 1.5);
  }

  // 余烬隘口：断石门 + 余烬微光 + 焦木
  _sceneEmber(g, x, y) {
    this._ao(g, x + 3, y + 8, 56, 12, 0.24);
    g.lineJoin = 'round';
    // 左断柱（固有色 → 左上受光 → 墨轮廓）
    g.fillStyle = '#5a463a'; g.strokeStyle = SB.INK; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x - 44, y + 6); g.lineTo(x - 38, y - 44); g.lineTo(x - 22, y - 40); g.lineTo(x - 16, y + 6);
    g.closePath(); g.fill();
    g.fillStyle = lit('#5a463a', 0.2);
    g.beginPath();
    g.moveTo(x - 44, y + 6); g.lineTo(x - 38, y - 44); g.lineTo(x - 33, y - 42.6); g.lineTo(x - 39, y + 6);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x - 44, y + 6); g.lineTo(x - 38, y - 44); g.lineTo(x - 22, y - 40); g.lineTo(x - 16, y + 6);
    g.closePath(); g.stroke();
    // 右断柱
    g.fillStyle = '#5a463a';
    g.beginPath();
    g.moveTo(x + 16, y + 6); g.lineTo(x + 24, y - 34); g.lineTo(x + 40, y - 30); g.lineTo(x + 46, y + 6);
    g.closePath(); g.fill();
    g.fillStyle = lit('#5a463a', 0.2);
    g.beginPath();
    g.moveTo(x + 16, y + 6); g.lineTo(x + 24, y - 34); g.lineTo(x + 29, y - 32.6); g.lineTo(x + 21, y + 6);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x + 16, y + 6); g.lineTo(x + 24, y - 34); g.lineTo(x + 40, y - 30); g.lineTo(x + 46, y + 6);
    g.closePath(); g.stroke();
    // 断柱余烬
    const grad = g.createRadialGradient(x, y - 6, 2, x, y - 6, 22);
    grad.addColorStop(0, 'rgba(255,170,70,0.7)');
    grad.addColorStop(1, 'rgba(255,110,50,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y - 6, 22, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,160,60,0.8)';
    g.beginPath();
    g.arc(x - 4, y - 12, 1.6, 0, TAU); g.arc(x + 6, y - 20, 1.3, 0, TAU); g.arc(x + 2, y - 30, 1.1, 0, TAU);
    g.fill();
    // 焦木
    g.strokeStyle = '#1e1a14'; g.lineWidth = 3.5;
    g.beginPath(); g.moveTo(x + 62, y + 6); g.lineTo(x + 58, y - 30); g.stroke();
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x + 59, y - 18); g.lineTo(x + 68, y - 26);
    g.moveTo(x + 59, y - 24); g.lineTo(x + 52, y - 32);
    g.stroke();
  }

  // 终点城堡：金色大城堡 + 晨光 rays —— 「一步步闯关到黎明」
  _sceneCastle(g, x, y) {
    // 身后晨光光束（静态烘焙）
    g.save();
    g.globalAlpha = 0.16;
    g.fillStyle = '#ffe9a0';
    for (let k = 0; k < 5; k++) {
      const a = -Math.PI / 2 + (k - 2) * 0.42;
      const len = 130 + (k % 2) * 40;
      g.beginPath();
      g.moveTo(x + 40, y - 40);
      g.lineTo(x + 40 + Math.cos(a - 0.07) * len, y - 40 + Math.sin(a - 0.07) * len);
      g.lineTo(x + 40 + Math.cos(a + 0.07) * len, y - 40 + Math.sin(a + 0.07) * len);
      g.closePath(); g.fill();
    }
    g.restore();
    g.fillStyle = 'rgba(18,14,34,0.24)';
    g.beginPath(); g.ellipse(x, y + 12, 86, 16, 0, 0, TAU); g.fill();
    // 主堡（T30：SB 基件自带左亮右暗 + 墨轮廓）
    this._hut(g, x, y + 4, 84, 62, '#d8c8a8', '#e8c05a', '#f2d88a');
    // 城齿（左亮面 + 墨轮廓）
    g.lineJoin = 'round';
    g.fillStyle = '#d8c8a8'; g.strokeStyle = SB.INK; g.lineWidth = 1.7;
    for (let k = -2; k <= 2; k++) {
      g.fillRect(x + k * 16 - 5, y - 58, 10, 10);
      g.strokeRect(x + k * 16 - 5, y - 58, 10, 10);
      g.fillStyle = lit('#d8c8a8', 0.2);
      g.fillRect(x + k * 16 - 5, y - 58, 4, 10);
      g.fillStyle = '#d8c8a8';
    }
    // 侧塔（金旗由塔楼基件自动补）
    this._towerBody(g, x - 62, y + 10, 30, 74, '#d0c0a0', '#e8c05a', '#fff2c8');
    this._towerBody(g, x + 62, y + 10, 30, 74, '#d0c0a0', '#e8c05a', '#fff2c8');
    // 大门拱（暖黑 + 金把点缀）
    g.fillStyle = '#5a4630';
    g.beginPath();
    g.moveTo(x - 13, y + 4); g.lineTo(x - 13, y - 16); g.quadraticCurveTo(x, y - 30, x + 13, y - 16); g.lineTo(x + 13, y + 4);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 1.6; g.stroke();
    g.fillStyle = SB.GOLD;
    g.beginPath(); g.arc(x + 6, y - 8, 1.6, 0, TAU); g.fill();
    // 金旗（旗面左亮右暗）
    g.strokeStyle = '#1e1a14'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x, y - 92); g.lineTo(x, y - 108); g.stroke();
    g.fillStyle = '#f2d88a';
    g.beginPath(); g.moveTo(x, y - 108); g.lineTo(x + 18, y - 103); g.lineTo(x, y - 97); g.closePath(); g.fill();
    g.fillStyle = shade('#f2d88a', 0.22);
    g.beginPath(); g.moveTo(x, y - 108); g.lineTo(x + 18, y - 103); g.lineTo(x, y - 103); g.closePath(); g.fill();
    // 台阶（上亮下暗）
    g.fillStyle = '#c8b898'; g.strokeStyle = SB.INK; g.lineWidth = 1.5;
    g.fillRect(x - 40, y + 14, 80, 7); g.strokeRect(x - 40, y + 14, 80, 7);
    g.fillStyle = lit('#c8b898', 0.22);
    g.fillRect(x - 40, y + 14, 80, 3);
    g.fillStyle = '#c8b898';
    g.fillRect(x - 30, y + 21, 60, 6); g.strokeRect(x - 30, y + 21, 60, 6);
    g.fillStyle = lit('#c8b898', 0.22);
    g.fillRect(x - 30, y + 21, 60, 2.4);
    g.fillStyle = '#c8b898';
  }

  // 霜岭哨堡（13）：雪顶石堡 + 雪堆 + 冻松
  _sceneSnowGate(g, x, y) {
    this._ao(g, x + 3, y + 10, 62, 14, 0.24);
    this._towerBody(g, x - 26, y + 8, 28, 54, '#a8b4c4', '#e8f2fa', '#f6e2b8');
    this._towerBody(g, x + 26, y + 8, 28, 54, '#a8b4c4', '#e8f2fa', '#f6e2b8');
    // 横门梁（T30：左受光条 + 墨轮廓）+ 冰棱
    g.save();
    g.translate(x, y - 50); g.rotate(-0.05);
    g.fillStyle = '#8a96a8'; g.strokeStyle = SB.INK; g.lineWidth = 1.7;
    g.fillRect(-36, -7, 72, 13);
    g.fillStyle = lit('#8a96a8', 0.24);
    g.fillRect(-36, -7, 72, 4.4);
    g.fillStyle = '#8a96a8';
    g.strokeRect(-36, -7, 72, 13);
    g.restore();
    g.fillStyle = '#dceefa';
    g.beginPath(); g.ellipse(x - 30, y - 52, 12, 5, -0.05, 0, TAU); g.fill();
    g.beginPath(); g.ellipse(x + 32, y - 48, 11, 5, 0.05, 0, TAU); g.fill();
    // 城间雪堆（受光顶面 + 冷影底）
    g.fillStyle = '#f2f8fc';
    g.beginPath(); g.ellipse(x, y + 8, 20, 8, 0, 0, TAU); g.fill();
    g.fillStyle = 'rgba(150,170,200,0.4)';
    g.beginPath(); g.ellipse(x + 6, y + 11, 13, 3.6, 0, 0, TAU); g.fill();
    // 冻松两株
    this._tree(g, x - 66, y + 6, 0.9, 33.1, TREE_NIGHT);
    this._tree(g, x + 66, y + 2, 0.8, 17.9, TREE_NIGHT);
  }

  // 赤泽栈道（14）：木栈桥 + 红树灌丛 + 赤水洼
  _sceneMarshTrek(g, x, y) {
    this._ao(g, x + 3, y + 10, 60, 13, 0.24);
    // 木栈桥（T30：板面左受光 + 墨轮廓 + 桩）
    g.save();
    g.translate(x, y + 4); g.rotate(-0.1);
    g.fillStyle = '#8a6a44'; g.strokeStyle = SB.INK; g.lineWidth = 1.6;
    g.fillRect(-46, -6, 92, 11);
    g.fillStyle = lit('#8a6a44', 0.24);
    g.fillRect(-46, -6, 92, 3.6);
    g.fillStyle = '#8a6a44';
    g.strokeRect(-46, -6, 92, 11);
    g.restore();
    g.strokeStyle = '#5e4a30'; g.lineWidth = 2.4;
    g.beginPath();
    g.moveTo(x - 34, y + 8); g.lineTo(x - 33, y + 20);
    g.moveTo(x + 2, y + 9); g.lineTo(x + 2, y + 21);
    g.moveTo(x + 36, y + 8); g.lineTo(x + 37, y + 20);
    g.stroke();
    // 红树灌丛（暗红叶冠）
    this._bush(g, x - 58, y - 8, 1.1, { trunk: '#5e3a30', a: '#8a4a3a', b: '#6e3a2e', hi: 'rgba(255,200,160,0.12)', edge: SB.INK });
    this._bush(g, x + 58, y - 4, 0.95, { trunk: '#5e3a30', a: '#8a4a3a', b: '#6e3a2e', hi: 'rgba(255,200,160,0.12)', edge: SB.INK });
    // 赤水洼（受光高光 + 岸线墨）
    g.fillStyle = '#9a5a48';
    g.beginPath(); g.ellipse(x + 44, y + 22, 18, 7, 0, 0, TAU); g.fill();
    g.strokeStyle = SB.INK_SOFT; g.lineWidth = 1.4;
    g.beginPath(); g.ellipse(x + 44, y + 22, 18, 7, 0, 0, TAU); g.stroke();
    g.strokeStyle = 'rgba(230,180,150,0.4)'; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(x + 34, y + 22); g.quadraticCurveTo(x + 44, y + 20, x + 54, y + 22); g.stroke();
  }

  // 黄沙遗迹（15）：断柱 + 石拱门 + 沙丘
  _sceneDuneRuins(g, x, y) {
    this._ao(g, x + 3, y + 10, 62, 13, 0.24);
    // 沙丘（受光顶 + 冷影底）
    g.fillStyle = '#e4ca8a';
    g.beginPath(); g.ellipse(x - 52, y + 16, 30, 9, 0, 0, TAU); g.fill();
    g.fillStyle = 'rgba(150,120,70,0.35)';
    g.beginPath(); g.ellipse(x - 46, y + 19, 22, 4.6, 0, 0, TAU); g.fill();
    g.fillStyle = '#e4ca8a';
    g.beginPath(); g.ellipse(x + 56, y + 14, 26, 8, 0, 0, TAU); g.fill();
    g.fillStyle = 'rgba(150,120,70,0.35)';
    g.beginPath(); g.ellipse(x + 62, y + 17, 18, 4, 0, 0, TAU); g.fill();
    // 断柱两根（T30：左受光条 + 墨轮廓）
    g.lineJoin = 'round';
    g.fillStyle = '#c8a860'; g.strokeStyle = SB.INK; g.lineWidth = 1.7;
    g.fillRect(x - 34, y - 34, 12, 44); g.strokeRect(x - 34, y - 34, 12, 44);
    g.fillStyle = lit('#c8a860', 0.24);
    g.fillRect(x - 34, y - 34, 4.6, 44);
    g.fillStyle = '#c8a860';
    g.fillRect(x + 22, y - 22, 11, 32); g.strokeRect(x + 22, y - 22, 11, 32);
    g.fillStyle = lit('#c8a860', 0.24);
    g.fillRect(x + 22, y - 22, 4.2, 32);
    g.fillStyle = '#c8a860';
    // 顶梁残拱（倾斜，左受光）
    g.save();
    g.translate(x - 4, y - 38); g.rotate(0.08);
    g.fillStyle = '#d0b470';
    g.fillRect(-30, -8, 62, 12);
    g.fillStyle = lit('#d0b470', 0.24);
    g.fillRect(-30, -8, 62, 4);
    g.strokeStyle = SB.INK; g.lineWidth = 1.6;
    g.strokeRect(-30, -8, 62, 12);
    g.restore();
    // 遗迹石块
    this._circ(g, x + 60, y + 4, 7, '#c8b070', SB.INK, 1.3);
    this._circ(g, x - 62, y + 6, 5, '#c8b070', SB.INK, 1.3);
  }

  // 极夜冰堡（16 终点）：暗色冰堡 + 极光带 + 雪原
  _scenePolarKeep(g, x, y) {
    // 极光带（静态烘焙：青绿色柔光弧）
    g.save();
    g.globalAlpha = 0.3;
    for (let k = 0; k < 3; k++) {
      const grad = g.createLinearGradient(x - 90, y - 120 - k * 16, x + 90, y - 90 - k * 16);
      grad.addColorStop(0, 'rgba(120,230,200,0)');
      grad.addColorStop(0.5, k % 2 ? 'rgba(140,200,255,0.5)' : 'rgba(120,230,200,0.5)');
      grad.addColorStop(1, 'rgba(120,230,200,0)');
      g.strokeStyle = grad;
      g.lineWidth = 10 - k * 2;
      g.beginPath();
      g.moveTo(x - 84, y - 96 - k * 15);
      g.quadraticCurveTo(x, y - 130 - k * 15, x + 84, y - 100 - k * 15);
      g.stroke();
    }
    g.restore();
    g.fillStyle = 'rgba(18,14,34,0.24)';
    g.beginPath(); g.ellipse(x, y + 12, 80, 15, 0, 0, TAU); g.fill();
    // 主堡（暗色冰岩 + 冷蓝冰顶尖顶；SB 基件自带左亮右暗 + 墨轮廓）
    this._hut(g, x, y + 4, 76, 56, '#3e4a66', '#2e3a54', '#3a4668');
    // 侧塔 + 冰尖
    this._towerBody(g, x - 56, y + 10, 28, 66, '#44507a', '#28324e', '#9fe8ff');
    this._towerBody(g, x + 56, y + 10, 28, 66, '#44507a', '#28324e', '#9fe8ff');
    // 城齿（左受光条 + 墨轮廓）
    g.lineJoin = 'round';
    g.fillStyle = '#44507a'; g.strokeStyle = SB.INK; g.lineWidth = 1.6;
    for (let k = -2; k <= 2; k++) {
      g.fillRect(x + k * 15 - 5, y - 56, 10, 10);
      g.strokeRect(x + k * 15 - 5, y - 56, 10, 10);
      g.fillStyle = lit('#44507a', 0.24);
      g.fillRect(x + k * 15 - 5, y - 56, 4, 10);
      g.fillStyle = '#44507a';
    }
    // 大门拱（幽蓝门光）
    const grad2 = g.createRadialGradient(x, y - 12, 2, x, y - 12, 20);
    grad2.addColorStop(0, 'rgba(159,232,255,0.9)');
    grad2.addColorStop(1, 'rgba(159,232,255,0)');
    g.fillStyle = grad2;
    g.beginPath(); g.arc(x, y - 12, 20, 0, TAU); g.fill();
    g.fillStyle = '#1a2238';
    g.beginPath();
    g.moveTo(x - 11, y + 4); g.lineTo(x - 11, y - 14); g.quadraticCurveTo(x, y - 26, x + 11, y - 14); g.lineTo(x + 11, y + 4);
    g.closePath(); g.fill();
    g.strokeStyle = SB.INK; g.lineWidth = 1.5; g.stroke();
    // 雪原 + 冻松（雪堆受光顶面）
    g.fillStyle = '#dceefa';
    g.beginPath(); g.ellipse(x - 74, y + 20, 22, 7, 0, 0, TAU); g.fill();
    g.beginPath(); g.ellipse(x + 76, y + 18, 18, 6, 0, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.beginPath(); g.ellipse(x - 78, y + 17.4, 14, 3, 0, 0, TAU); g.fill();
    g.beginPath(); g.ellipse(x + 72, y + 15.6, 11, 2.6, 0, 0, TAU); g.fill();
    this._tree(g, x - 84, y - 4, 0.85, 55.3, TREE_NIGHT);
    this._tree(g, x + 84, y - 8, 0.8, 9.1, TREE_NIGHT);
  }

  // T30：云影 —— 大尺度柔和冷紫斑（静态烘焙，叠于场景之上/渐晕之下，克制低对比）
  _paintClouds(g) {
    const rng = this._rng;
    for (let k = 0; k < 6; k++) {
      const x = 300 + rng() * (WORLD_W - 600);
      const y = 430 + rng() * 460;
      const rx = 260 + rng() * 240, ry = 0.32 + rng() * 0.12;
      g.save();
      g.translate(x, y);
      g.scale(1, ry);
      const grad = g.createRadialGradient(0, 0, rx * 0.2, 0, 0, rx);
      grad.addColorStop(0, 'rgba(18,14,34,0.06)');
      grad.addColorStop(0.72, 'rgba(18,14,34,0.04)');
      grad.addColorStop(1, 'rgba(18,14,34,0)');
      g.fillStyle = grad;
      this._blobPath(g, 0, 0, rx, rx, k * 3.1 + 2);
      g.fill();
      g.restore();
    }
  }

  _paintVignette(g) {
    const edges = [
      [0, 0, 0, 1, 220, WORLD_H],            // 左
      [WORLD_W, 0, 0, 1, 220, WORLD_H],      // 右
    ];
    for (const [x0, , dx, , w, h] of edges) {
      const grad = g.createLinearGradient(dx ? x0 - w : x0, 0, dx ? x0 : x0 + w, 0);
      grad.addColorStop(0, 'rgba(15,10,6,0.22)');
      grad.addColorStop(1, 'rgba(15,10,6,0)');
      g.fillStyle = grad;
      g.fillRect(Math.min(x0, x0 - w), 0, w, h);
    }
    const top = g.createLinearGradient(0, 0, 0, 180);
    top.addColorStop(0, 'rgba(15,10,6,0.16)');
    top.addColorStop(1, 'rgba(15,10,6,0)');
    g.fillStyle = top;
    g.fillRect(0, 0, WORLD_W, 180);
    const bot = g.createLinearGradient(0, WORLD_H - 160, 0, WORLD_H);
    bot.addColorStop(0, 'rgba(15,10,6,0)');
    bot.addColorStop(1, 'rgba(15,10,6,0.18)');
    g.fillStyle = bot;
    g.fillRect(0, WORLD_H - 160, WORLD_W, 160);
  }

  // ---------- 动态渲染 ----------

  _render() {
    const ctx = this.ctx;
    if (!this._baked) this._bake();
    this._locateIfNeeded();
    ctx.clearRect(0, 0, this.cw, this.ch);
    const scale = this.scale;
    // 静态层平移绘制（源区域裁剪避免超宽绘制）
    const sx = clamp(this.scroll / scale, 0, WORLD_W);
    const sw = Math.min(WORLD_W - sx, this.cw / scale);
    ctx.drawImage(this._baked, sx, 0, sw, WORLD_H, 0, 0, sw * scale, WORLD_H * scale);

    for (const nd of this.nodes) this._drawNode(ctx, nd, scale);
  }

  // T27：节点星级绶带（固定像素尺寸；x,y 为绶带中心）
  _drawStars(ctx, x, y, st) {
    const R = STAR_RIBBON;
    const stars = Math.max(0, Math.min(3, st.stars | 0));
    const perfect = stars >= 3;
    const w = R.gap * 2 + R.starR * 2 + R.padX * 2;
    const h = R.h;
    const x0 = -w / 2, y0 = -h / 2;
    // 渐变按局部坐标一次性缓存（每帧零 CanvasGradient 分配）
    let G = this._starGrad;
    if (!G) {
      G = this._starGrad = {};
      G.bg = ctx.createLinearGradient(0, y0, 0, y0 + h);
      G.bg.addColorStop(0, 'rgba(38,28,18,0.94)'); G.bg.addColorStop(1, 'rgba(20,14,9,0.94)');
      G.bgP = ctx.createLinearGradient(0, y0, 0, y0 + h);
      G.bgP.addColorStop(0, '#6a4a14'); G.bgP.addColorStop(1, '#35230a');
      G.star = ctx.createLinearGradient(0, 0.3 - R.starR, 0, 0.3 + R.starR);
      G.star.addColorStop(0, '#fff6b0'); G.star.addColorStop(0.45, '#ffd23f'); G.star.addColorStop(1, '#e8931c');
    }
    ctx.save();
    ctx.translate(x, y);
    // 底衬：深色半透明圆角牌 + 描边（保证在雪原/青草/熔岩等任意地形上都清晰）
    if (perfect) {
      // 满星：外发光金边 + 暖金底
      rrPath(ctx, x0 - 1.5, y0 - 1.5, w + 3, h + 3, h / 2 + 1.5);
      ctx.fillStyle = 'rgba(255, 214, 90, 0.32)';
      ctx.fill();
    }
    rrPath(ctx, x0, y0, w, h, h / 2);
    ctx.fillStyle = perfect ? G.bgP : G.bg;
    ctx.fill();
    ctx.strokeStyle = perfect ? '#ffd95a' : 'rgba(255, 216, 130, 0.72)';
    ctx.lineWidth = perfect ? 1.6 : 1.1;
    ctx.stroke();
    // 3 颗五角星：实心金 = 已获得，暗芯描金 = 未获得（0 星也固定展示 3 颗空星，进度一目了然）
    const cy = 0.3;
    for (let i = 0; i < 3; i++) {
      const cx = -R.gap + i * R.gap;
      starPath(ctx, cx, cy, R.starR, R.starRi);
      if (i < stars) {
        ctx.fillStyle = G.star;
        ctx.fill();
        ctx.strokeStyle = '#6b3f0a';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(18, 12, 8, 0.85)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 210, 120, 0.55)';
        ctx.lineWidth = 1.05;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 节点状态层：徽章/雾罩/呼吸/选中 叠加在（已烘焙的）小场景上方
  _drawNode(ctx, nd, scale) {
    const st = nd.st;
    const x = nd.x * scale - this.scroll;
    const y = nd.y * scale;
    if (x < -170 || x > this.cw + 170) return;
    const r = NODE_R * scale;
    const t = this._t;
    const zh = this.lang !== 'en';
    const selected = this.selectedId === st.id;
    const breath = st.unlocked && !st.cleared ? 1 + Math.sin(t * 2.4 + nd.i * 1.7) * 0.05 : 1;

    ctx.save();
    // 选中金色光环（围绕小场景足印）
    if (selected) {
      ctx.strokeStyle = 'rgba(255, 213, 79, 0.9)';
      ctx.lineWidth = 5 * scale;
      ctx.beginPath();
      ctx.ellipse(x, y, (r + 12 + Math.sin(t * 3) * 3) * 1.25, (r + 12 + Math.sin(t * 3) * 3) * 1.05, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 呼吸外圈（可挑战）
    if (st.unlocked && !st.cleared && !selected) {
      ctx.strokeStyle = 'rgba(255, 213, 79, 0.55)';
      ctx.lineWidth = 3 * scale;
      ctx.beginPath();
      ctx.ellipse(x, y, (r + 9 + Math.sin(t * 2.4 + nd.i) * 3) * 1.2 * scale + (r + 9) * (1 - scale), (r + 9 + Math.sin(t * 2.4 + nd.i) * 3) * 1.05, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 未解锁：雾罩盖住小场景（保留剪影可辨）
    if (!st.unlocked) {
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = 'rgba(18,13,10,0.9)';
      ctx.beginPath();
      ctx.ellipse(x, y - r * 0.35, r * 1.5, r * 1.35, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.ellipse(x, y + r * 0.5, r * 1.35, r * 0.7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    // 路径徽章（叠于小场景上方中心）：序号 / 锁
    // T28：序号徽章放大 —— 半径屏幕下限 15px（原 r*0.52 在 0.3 缩放仅 ≈7px）、字号下限 17px（原 ≈7.5px），
    // 0.3–0.62 世界缩放下序号始终 17–19px 清晰可读；外加深色墨环衬底 + 内亮环 + 亮墨双描字，任意地形上都醒目。
    // 命中判定仍走 NODE_R（_click 不变；徽章放大后仍落在节点命中圈内）。
    const br = Math.max(15, r * 0.62) * breath;
    // 徽章渐变（单位圆局部坐标，translate+scale(br) 复用；首次创建后每帧零 CanvasGradient 分配）
    let G = this._badgeGrad;
    if (!G) {
      G = this._badgeGrad = {};
      const mk = (stops) => {
        const g = ctx.createRadialGradient(0, -0.4, 0.2, 0, 0, 1);
        for (let i = 0; i < stops.length; i += 2) g.addColorStop(stops[i], stops[i + 1]);
        return g;
      };
      G.unlocked = mk([0, '#fffaf0', 0.55, '#f6e2b4', 1, '#e0b872']);
      G.cleared = mk([0, '#fff6dc', 0.55, '#eed29c', 1, '#cfa45c']);
      G.locked = mk([0, '#a89a88', 0.6, '#7e7264', 1, '#5c5248']);
    }
    // 外圈墨环（深色衬底，雪原/沙海/熔岩背景上拉出轮廓）
    ctx.beginPath(); ctx.arc(x, y, br + 2.6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(24, 15, 9, 0.74)'; ctx.fill();
    // 徽章面（径向渐变：左上受光）
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(br, br);
    ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fillStyle = st.unlocked ? (st.cleared ? G.cleared : G.unlocked) : G.locked;
    ctx.fill();
    ctx.restore();
    // 双环描边：外圈亮金环（已通关更亮）+ 内圈细暗环（金属边厚度感）
    ctx.beginPath(); ctx.arc(x, y, br, 0, Math.PI * 2);
    ctx.strokeStyle = st.unlocked ? (st.cleared ? '#ffe27a' : '#f4dca6') : '#6e6256';
    ctx.lineWidth = 2.2; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, br - 2.6, 0, Math.PI * 2);
    ctx.strokeStyle = st.unlocked ? 'rgba(116, 68, 22, 0.55)' : 'rgba(36, 28, 22, 0.6)';
    ctx.lineWidth = 1.3; ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (st.unlocked) {
      // 序号：亮色描边 + 深墨粗字（双描字，保证任何底色/渐变高光下都清晰）
      const fs = Math.max(17, Math.round(br * 1.12));
      ctx.font = `bold ${fs}px "Trebuchet MS", "Microsoft YaHei", sans-serif`;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.2; ctx.strokeStyle = 'rgba(255, 246, 220, 0.92)';
      ctx.strokeText(String(st.ord), x, y - br * 0.04);
      ctx.fillStyle = '#2a190a';
      ctx.fillText(String(st.ord), x, y - br * 0.04);
    } else {
      ctx.font = `bold ${Math.max(14, Math.round(br * 0.92))}px sans-serif`;
      ctx.fillStyle = '#2e2620';
      ctx.fillText('🔒', x, y - br * 0.06);
    }
    // 满星徽记（3★ 金章 + 绶带描金；位置：徽章右上角，随放大徽章同步）
    if (st.cleared && st.stars >= 3) {
      const brr = Math.max(7.6, br * 0.42);
      const bx = x + br * 0.94, by = y - br * 0.94;
      ctx.beginPath(); ctx.arc(bx, by, brr + 1.6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(24, 15, 9, 0.7)'; ctx.fill();
      ctx.beginPath(); ctx.arc(bx, by, brr, 0, Math.PI * 2);
      ctx.fillStyle = '#eab63f'; ctx.fill();
      ctx.strokeStyle = '#7a5014'; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.fillStyle = '#3a2c1a';
      ctx.font = `bold ${Math.max(11, Math.round(brr * 1.35))}px sans-serif`;
      ctx.fillText('★', bx, by + 1);
    }
    // T27：星级绶带——所有已解锁节点固定展示 3 颗星（实心金=已获得 / 暗底金边=未获得），
    // 悬于序号徽章正上方、固定屏幕像素尺寸（含深色底衬 + 描边，任何地形底色上都清晰可读）；
    // 数据源：st.stars = store bestStars（ui.stageStates → bestStarsAny），未解锁节点不显星（仅雾罩 + 锁）。
    if (st.unlocked) this._drawStars(ctx, x, y - br - STAR_RIBBON.gapAboveBadge - STAR_RIBBON.h / 2, st);
    // 名称（i18n）：T28 随放大徽章下移避让（nameY = max(原偏移, 徽章下缘 + 字高)），最小缩放不压字
    const name = zh ? st.name : (st.en || st.name);
    const seg = SEGMENT_THEMES[Math.min(SEG_LEN - 1, Math.floor((st.ord - 1) / 3))];
    const nameY = y + Math.max(r + 26 * scale, br + 16.4);
    ctx.font = `bold ${Math.round(Math.max(15, r * 0.52))}px "Trebuchet MS", "Microsoft YaHei", sans-serif`;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillText(name, x + 2, nameY + 2);
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(22,14,8,0.55)'; ctx.lineJoin = 'round';
    ctx.strokeText(name, x, nameY);
    ctx.fillStyle = seg.label;
    ctx.fillText(name, x, nameY);
    // 难度
    ctx.font = `${Math.round(Math.max(11, r * 0.34))}px sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fillText(zh ? `难度 ${st.difficulty}` : `Lv.${st.difficulty}`, x, nameY + Math.max(16, r * 0.5));
    ctx.restore();
  }
}
