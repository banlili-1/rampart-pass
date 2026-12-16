# T27 性能优化对比报告（《隘口守卫》?v=34 → ?v=35）

探针：`node test/perf-probe.mjs --tag=after --sec=10`（无头 Edge + CDP，1280×720，DPR=1，软件光栅）。
原始数据：`test/perf-baseline.json`（优化前，8s 窗口 + CPU profile）、`test/perf-after.json`（优化后，10s 窗口）。
说明：测量期间机器同时跑着多个无头浏览器（共享负载），rAF 交付间隔抖动较大（基线 rafIv 均值 36~45ms，优化后 50~60ms），
绝对值有噪声，**以同一探针的「每场景占比 / 每帧 JS 毫秒 / 画布像素数 / 调用次数」为准**；另附轻载复测点。

## 1. 优化前后对比（主表）

| 场景 | 指标 | 优化前 | 优化后 | 变化 |
|---|---|---|---|---|
| **主菜单空闲** | 主循环 render 出图 | 28 fps / 30.5 ms/s | **0 fps / 0 ms/s**（休眠） | −100% |
| | 主循环帧回调 | 224 次 / 8s | **0 次**（仅 250ms 巡检定时器） | −100% |
| | 世界地图重绘 | 28 fps / 11.7 ms/s | 12.3 fps / 5.6 ms/s（空闲上限 ~30fps，受机器负载） | JS −52%；轻载实测 28.7fps/12.3ms/s（60→30 封顶） |
| | ui.update JS | 1.8 ms/s | 0.1 ms/s | −94% |
| | 主线程 TaskDuration 忙碌率 | 8.6%（10s 基线 13.4%） | **1.5%**（轻载复测 2.5%） | **−83% ~ −81%** |
| | Script CPU 占比 | 4.6%（10s 基线 7.2%） | **0.7%**（轻载 1.0%） | −85% ~ −86% |
| **对局波次中** | 主线程 TaskDuration 忙碌率 | 24.8%（10s 基线 22.4%） | **10.2%**（轻载 13.2%） | **−59% ~ −41%** |
| | Script CPU 占比 | 18.3%（10s 基线 15.5%） | **7.5%**（轻载 9.8%） | −59% ~ −37% |
| | renderer.render JS | 22.6 fps / 167.5 ms/s | 9.4 fps / 64.9 ms/s（k=2 隔帧） | −61%（出图次数减半 + 画布像素减 61%） |
| | 画布后备缓冲像素 | 2048×1152 = 2.36M | **1280×720 = 0.92M** | **−61%**（竖屏手机 2048×4432≈9.1M → ≈0.74M，−92%） |
| | ui.update JS | 4.1 ms/s | 1.2 ms/s | −71% |
| | game.update JS | 9.3 ms/s | 7.6 ms/s | −18%（posAtDist 零分配） |
| **暂停界面空闲** | 主循环 render | 22.3 fps / 81.1 ms/s | **0 / 0**（休眠） | −100% |
| | 主线程忙碌率 / Script | 12.9% / 8.6% | **1.7% / 0.3%** | −87% / −97% |

### 对局出图 fps 数字的解读（必读）
- 无头环境是**软件光栅**：优化前该机器对局 rAF 本身只能交付 22.6 次/秒（JS 每帧仅 ~5–7ms，瓶颈在光栅）。
- 优化后 rAF 交付间隔 EMA 持续 >24ms（<42fps）→ 触发「慢机隔帧出图」k=2：rAF 回调 175 次/10s（17.5/s，**比基线 23.1/s 略低是机器更忙**），其中出图 106 次。
- 对照实验（临时把 `SLOW_RAF_MS` 调到 9999 关闭隔帧，同一时段）：对局 rAF 仅 **12.7 次/秒**（间隔均值 78.6ms）；开启隔帧后 rAF 提升到 **28 次/秒**（轻载 run）且出图 13.9 fps > 12.7 fps —— 即隔帧在 CPU 吃紧时反而让交付帧率更高或持平，同时 render/光栅成本减半。
- 真实 60Hz+ 硬件且不卡时 `ivEma≈16.7ms` → k=1，逐帧 60fps，行为与旧版一致；仅 <42fps 的慢机才降为隔帧（约 30fps 目标）。如需关闭：把 `js/main.js` 的 `SLOW_RAF_MS` 改为 `9999`。

## 2. 瓶颈定位（逐项成本，优化前）
- **主菜单双重燃烧**：`main.js` rAF 无条件 `game.update + renderer.render + ui.update`，主菜单下 canvas 被遮罩盖住仍以满刷新率重绘整幅场景（render 30~47 ms/s JS + 全屏 2048×1152 drawImage），叠加 `worldmap.js` 自己的满刷新率重绘（11~18 ms/s JS + 大图源区 drawImage）。而主菜单下 `game.time` 不前进，renderer 每帧画的是**完全相同的一帧**。
- **暂停/结算同样空转**：engine.update 提前 return，但 renderer 仍满帧重绘（81 ms/s JS）。
- **对局中**：`--sub=1` 细分（JS ms/帧）：drawEnemy 2.1、drawTower 1.95、drawHero 0.36、drawCorpses 0.24、drawEmptySlot 0.21、drawAmbient 0.19，其余 <0.06 —— 成本分散在大量程序化路径绘制，无单一 JS 热点；光栅/合成占比大于 JS。可动杠杆是「像素总量 × 出图次数」，而非改画法。
- **画布分辨率**：`_relayout` 直接 `canvas.width = cw`（世界逻辑尺寸 2048×1152），从未参考视口 CSS 尺寸/DPR；1280×720 屏 = 2.56× 超采样。DPR 高刷屏并未超采（2048 固定），所以不是「高 DPR 过采样」问题，而是「小视口/笔记本屏超采样」。
- **每帧分配**：engine 每敌每帧 `posAtDist` 新建 `{x,y}`、每塔开火预测一次，同帧渲染层另有多次调用；高频 GC 压力（profile 中 GC 约占 0.3%）。
- **UI 每帧 DOM**：`ui.update` 每帧无差别写 3 个 textContent + 2 个 classList + querySelectorAll 遍历技能栏并在缺失时创建节点，4 ms/s。

## 3. 优化清单（文件 / 改动 / 收益）
| 文件 | 改动 | 收益 |
|---|---|---|
| `js/main.js` | ① 休眠态：`isActive()=false`（menu / paused / victory / defeat）停 rAF，仅 250ms `idleTick` 同步 UI；UI 操作经 `ui._wake` / window click·keydown 兜底即时唤醒；帧中途进入暂停/结算当帧取消下一帧。② 渲染节奏自适应 `cadence()`：高刷屏（>75Hz）按刷新率整数倍抽帧封顶 50~72fps；慢机 rAF 间隔 EMA>24ms 持续 0.8s → 隔帧（k=2），<19ms 持续 2s 恢复。模拟 `game.update(dt)` 仍逐 rAF。③ `errStats.renders/skipped/idle`、`window.__rampartLoop()` 可观测。 | 菜单/暂停/结算 −100% 主循环渲染；慢机/高刷屏对局出图成本 −50%~−75% |
| `js/renderer.js` | ① `_relayout`：画布后备缓冲 = 显示像素×DPR（上限 1.5、rs≤1，永不超采样），逻辑坐标经 `ctx.setTransform(rs)` 映射，帧尾复位 identity；`_bakeScene` 静态层同尺寸烘焙（每帧 1:1 贴回）。② `_checkLayerOpaque` 采样验证静态层整幅不透明 → `render()` 省掉每帧全屏 `clearRect`。 | 画布像素 −61%（典型 1280×720）/ −92%（竖屏手机）；少一次全屏清除 + 静态层 1:1 blit；切图烘焙也更快 |
| `js/worldmap.js` | ① **星级绶带**（任务 A）：`STAR_RIBBON` + `_drawStars`，所有已解锁节点固定展示 3 颗五角星（实心金=已获得，暗芯描金=未获得；3★ 满星加金色外发光 + 暖金底），固定屏幕像素尺寸（星半径 5.6px，绶带 53×17px），深色圆角底衬 + 描边，位于序号徽章正上方；未解锁节点不显星（雾罩 + 锁）；渐变按局部坐标缓存（零每帧分配）。② 空闲降帧：无拖拽/惯性/定位动画时 ~30fps 出图（`_idleDrawMs=32`），交互中保持逐 rAF；`refresh/setPaused/visibility` 置 `_forceRedraw` 立即出帧。③ `resize()` 忽略被隐藏时 0 尺寸容器（修掉旧 bug：对局中画布被缩成 240×220、回菜单滚动位置被钳位丢失/画布重建）。 | 星级可见性修复；世界地图空闲重绘 −50%；修复回菜单地图位置丢失 |
| `js/ui.js` | ① `_dom` 写入去重缓存（值未变不写 textContent/classList/hidden）；② `_abEnsure()` 技能/英雄栏引用一次性缓存，去掉每帧 querySelectorAll/querySelector；③ `toMenu` 末尾 `this.update()`、`togglePause`/`btn-resume` 即时 `update()+_wake()`、`startGame/restart` `_wake()`。 | ui.update 4.1→1.2 ms/s；暂停/继续/回菜单零延迟（不依赖下一帧） |
| `js/engine.js` / `js/path.js` | 新增 `posAtDistInto(path, dist, out)`（零分配，保留 `posAtDist` 原语义）；spawnEnemy / updateEnemies / 箭塔预测 3 处热路径改用独占暂存对象。 | game.update 9.3→7.6 ms/s，去掉每敌每帧 1 个临时对象 |
| `index.html` / `js/main.js` / `js/ui.js` | 版本统一 `?v=35`。 | — |
| `test/perf-probe.mjs`（新增） | 性能探针：菜单空闲 / 世界地图拖拽 / 对局波次中 / 暂停空闲，输出各阶段 JS ms/s、出图 fps、rAF 间隔、CDP TaskDuration/ScriptDuration 忙碌率；`--sub=1` 渲染子阶段细分、`--cpu=1` CPU profile。 | 可复现对比证据 |

## 4. 功能验证（全绿）
- `node test/sim.mjs`：16/16 关 victory。
- `node test/render-smoke.mjs`：全 16 图 200 帧 + lowFx 强制全塔/全敌 150 帧 + T18b 分支 OK（mock ctx 下 rs=1 与原行为一致）。
- `node test/maps-check.mjs`：ALL OK；`node test/engine-probe.mjs`：ALL OK；`node test/save-resume-probe.mjs`：ALL PASS。
- `node test/audit-probe.mjs`：ALL PASS（含主菜单世界地图 rAF 运行 / 对局中暂停 / 回菜单恢复 / 多轮重开画布干净 errStats=0）。
- `node test/e2e-refresh-restore.mjs`（自起 5197 静态服务 + 9333 无头 Edge）：63 ✓ ALL PASS（真实点击开局 → 刷新自动恢复逐项全等）。
- `node test/stability-probe.mjs`：45 ✓ ALL PASS（重负载长局画布健康、lowFx 自动降级真实路径、异常隔离、音频、刷新恢复）。
- 浏览器实测（无头 Edge 1280×800）：菜单/对局/暂停/恢复/回菜单 0 异常 0 console.error；`_staticOpaque=true`、`rs=0.625`、画布 1280×720；世界地图 3★/2★/1★/0★ 绶带与 3★ 金章显示正确（截图核对）。

## 5. 遗留风险
1. **隔帧降速的体感边界**：`ivEma>24ms`（约 <42fps）即进入 k=2；在 25~35fps 边缘的机器上出图可能落到 15~30fps（rAF 吞吐通常会同步回升）。如目标机器反馈战斗变卡，可将 `SLOW_RAF_MS` 提到 `9999`（关闭隔帧）或改 `cadence()` 为 k=3 分档。
2. **高刷屏抽帧**：>100Hz 屏按整数倍抽帧（120Hz→60fps，144Hz→72fps，165Hz→55fps，90Hz 不抽保持 90fps）；非整数倍刷新率下 fps 不是整 60，仅影响节奏不影响逻辑（模拟逐 rAF dt）。
3. **画布 rs<1 的清晰度**：绘制结果与旧版「2048×1152 由浏览器缩到 1280×720」呈现尺寸一致、像素对齐更准；但依赖 `ctx.getTransform()` 为 identity 的代码/探针需在 render 帧外检查（现有探针均在帧间检查，已全部通过）。
4. **休眠态主循环帧计数**：`errStats.frames` 只在活跃（对局未暂停）帧递增，主菜单/暂停/结算不增长；依赖它的探针只在局内检查（已确认全部通过）。
5. 共享机器负载导致 perf 绝对值有噪声，报告已给「轻载复测点」与比例口径；如需要更干净的对比请在空载机器上重跑 `test/perf-probe.mjs --tag=xxx --sec=10`。
