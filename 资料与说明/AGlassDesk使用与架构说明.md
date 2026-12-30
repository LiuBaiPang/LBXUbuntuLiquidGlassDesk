# AGlassDesk v1.3.0：macOS 27 Golden Gate × LBX Liquid Glass 架构与发版说明

## 一、全桌面与应用窗口组件覆盖清单

针对 **Ubuntu 24.04.5 LTS（GNOME Shell 46.0 / Wayland / Intel 核显）**，AGlassDesk `v1.3.0` 在合成器层、Dock 交互层、IME 坐标校准层与 GTK3/GTK4 应用层协同实现了完整的 macOS 27 液态玻璃桌面体验，并提供开箱即用的 `.deb` 一键安装包：

| 区域 / 功能 | 实现模块 | 关键视觉与交互特征 |
| :--- | :--- | :--- |
| **零蓝偏自由玻璃底色调色盘** | `prefs.js` + `lib/constants.js` + `lib/gtkGlassSync.js` | 默认采用苹果原生曜石中性灰（`#161618`）；内置 GTK4 自由取色器与 6 款精选色板，实时联动全桌面 GLSL 玻璃、GTK 侧栏、终端顶栏与输入法候选框 |
| **上下层窗口 `1:1` 对齐与无色块高斯折射** | `lib/backdropClone.js` + `lib/liquidGlassEffect.js` + `shaders/liquid-glass.glsl` | `Clutter.TransformNode` 注入下层窗口精确世界矩阵（零左偏错位）；全程 `0.5x` 锁死 `step ≤ 1.02` 多遍连续高斯 + 12 点黄金角柔化 + 有界弧面折射（彻底消除高对比阶梯纯色光斑） |
| **Overview 退出 1:1 零抖动落位** | `styles/aglass-*.css` + `lib/surfaceManager.js` + `lib/dockEnhancer.js` | 归零 `.overview-controls` 底部 `32px` 高度偏差，概览模糊背景绑定 `stateAdjustment` 同步平滑淡出，动画期间冻结 Dock 重排，消除双屏 `120Hz` 退出多任务末尾抖动 |
| **微信（WeChat）Wayland 输入法光标定位** | `lib/imePositionFixer.js` | 自动还原原生 Wayland Qt `QIBusPlatformInputContext` 的分数缩放（`1.75x / 2x`）与窗口局部坐标至全局逻辑坐标，候选词框精准跟随微信聊天输入框光标 |
| **macOS Dock 山峰波浪 + 放大深色渐变 + 智能降高** | `lib/dockEnhancer.js` | 底部锚点升余弦山峰悬停放大、最大化窗口底部中性曜石深色垂直渐变、`28px–84px` 无级调高与多软件自动缩窄降高 |
| **设置左侧 / 文件左侧 / 终端顶栏液态玻璃** | `lib/windowGlassManager.js` + `lib/gtkGlassSync.js` | Z 轴下层背景离屏捕获 + 多遍连续高斯磨砂 + 外缘圆弧透镜折射 + 127° 石英光泽；右侧正文/代码区保持清晰高对比度 |
| **Apple 4K 壁纸库 · 五合一小组件 · 神奇灯动画** | `prefs.js` + `lib/desktopWidgets.js` + `lib/windowAnimations.js` | 内置 14 张 4K 官方壁纸、左上角双列 Bento 硬件遥测小组件墙、逐像素 GLSL 神奇灯（Genie）开合/最小化动画 |
| **Ubuntu 24.04 一键 `.deb` 发行包** | `scripts/build-deb.sh` + `/usr/bin/aglassdesk` | `aglassdesk_1.3.0_all.deb` 一键完成备份、部署与会话激活，卸载时自动恢复原桌面 |

---

## 二、v1.3.0 核心技术突破

1. **修复 Clutter-14 `ActorNode` 局部绘制导致的下层窗口左上方偏移（`lib/backdropClone.js` + `lib/liquidGlassEffect.js`）**
   - 在 Mutter / Clutter-14 PaintNode 管线中，`new Clutter.ActorNode(clone, 255)` 直接执行 `clutter_actor_continue_paint`，不会自动压入 `clone` 自身的 `(x, y)` 变换节点，导致非 `(0,0)` 起点的下层窗口在离屏捕获中整体左移 `winActor.x`、上移 `winActor.y`。现将克隆固定于局部原点并使用 `Clutter.TransformNode.new(winActor.get_transform())` 包裹，每帧重置离屏 FBO `modelview_matrix`，实现亚像素级 `1:1` 重合。
2. **消除跨纹素跳采梳状滤波阶梯光斑与弧面边缘无限斜率拉伸（`lib/liquidGlassEffect.js` + `shaders/liquid-glass.glsl`）**
   - 硬件双线性 9-Tap 高斯核仅在 `step ≤ 1.0` 纹素时连续积分，一旦下采样至 `0.25x` 且跨纹素放大 `step > 1.1`，遇到黑底与亮荧光绿硬边界便会退化为阶梯状纯色色块。现改为全 `0.5x` 分辨率三遍级联（每遍严格 `step ≤ 1.02`）叠加 12 点黄金角 Vogel 亚纹素滤波、有界斜率圆弧曲线（$x_{\text{arc}} = 0.935 x$）与柔和色调映射焦散，彻底消除纯色光斑。
3. **解决腾讯 Linux 微信 4.x 在 GNOME Wayland 分数缩放下的输入法底边贴死问题（`lib/imePositionFixer.js`）**
   - 微信 4.x 作为原生 Wayland Qt 客户端使用静态链接的 `QIBusPlatformInputContext` 调用 D-Bus `SetCursorLocation`，因 Wayland 隐藏顶层窗口全局坐标且 Qt 按 `2x` 缓冲倍率放大局部坐标（例如 `localY ≈ 535 × 2 = 1070 > 1030` 屏幕逻辑高度），致使候选词框恒被挤到屏幕最底边。`ImePositionFixer` 在合成器侧无侵入拦截 `CandidatePopup._setDummyCursorGeometry`，结合窗口 `resource_scale` 与点击焦点智能还原真实屏幕逻辑坐标。

---

## 三、版本号与发版约定

- **当前版本**：`1.3.0`（单一真源：`buildspace/VERSION`，同步 `metadata.json` `version-name: "1.3.0"` / `version: 130`）
- **递增规则**：小改动末尾 `+1`（`1.3.x`），功能改动中间 `+1`（`1.x.0`），开头主版本号仅在作者明确指示时才 `+1`。
- **发布目录**：`/home/lbx/LinuxLBXWorkSpace/AGlassDesk/buildspace-release/`（含 `aglassdesk_1.3.0_all.deb`、`SHA256SUMS` 及 `output/AGlassDesk_v1.3.0/`）。
