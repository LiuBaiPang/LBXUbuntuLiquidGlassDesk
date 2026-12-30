# AGlassDesk v1.3.5：macOS 27 Golden Gate × LBX Liquid Glass 架构与发版说明

## 一、全桌面与应用窗口组件覆盖清单

针对 **Ubuntu 24.04.5 LTS（GNOME Shell 46.0 / Wayland / Intel 核显）**，AGlassDesk `v1.3.5` 在合成器层、Dock 交互层、IME 坐标校准层与 GTK3/GTK4 应用层协同实现了完整的 macOS 27 液态玻璃桌面体验，并提供开箱即用的 `.deb` 一键安装包：

| 区域 / 功能 | 实现模块 | 关键视觉与交互特征 |
| :--- | :--- | :--- |
| **定高底座山峰 Dock + 零点击死区 + 右侧应用网格对齐** | `lib/dockEnhancer.js` | 悬停放大成山峰时 **Dock 玻璃底座与工作区高度恒定不变（`Δheight === 0px`，全屏页面零上下跳动）**；彻底移除上方与两侧隐形内边距遮挡，软件移至屏幕下半区或最大化时底部按钮/输入框 `100%` 可点可输；最右侧应用网格图标间距与水平基线 `1:1` 对齐 |
| **零蓝偏自由玻璃底色调色盘** | `prefs.js` + `lib/constants.js` + `lib/gtkGlassSync.js` | 默认采用苹果原生曜石中性灰（`#161618`）；内置 GTK4 自由取色器与 6 款精选色板，实时联动全桌面 GLSL 玻璃、GTK 侧栏、终端顶栏与输入法候选框 |
| **上下层窗口 `1:1` 对齐与无色块高斯折射** | `lib/backdropClone.js` + `lib/liquidGlassEffect.js` + `shaders/liquid-glass.glsl` | `Clutter.TransformNode` 注入下层窗口精确世界矩阵（零左偏错位）；双金字塔锁死 `step ≤ 1.0` 多遍连续高斯 + 12 点黄金角柔化 + 有界弧面折射（彻底消除高对比阶梯纯色光斑） |
| **Overview 退出 1:1 零抖动落位与全屏切换防抖** | `extension.js` + `lib/backdropClone.js` + `lib/surfaceManager.js` | 全局抑制 Mutter 46 / Intel `xe` 全屏直通扫描（Unredirect）振荡，绘制期克隆池严格只读零重排，彻底根治全屏/最大化应用切多任务再点另一应用返回后持续抖动的问题 |
| **微信（WeChat）Wayland 输入法光标定位** | `lib/imePositionFixer.js` | 自动还原原生 Wayland Qt `QIBusPlatformInputContext` 的分数缩放（`1.75x / 2x`）与窗口局部坐标至全局逻辑坐标，候选词框精准跟随微信聊天输入框光标 |
| **设置左侧 / 文件左侧 / 终端顶栏液态玻璃** | `lib/windowGlassManager.js` + `lib/gtkGlassSync.js` + `shaders/liquid-glass.glsl` | Z 轴下层背景离屏捕获 + $G^2$ 四分之一球面无合模线圆角透镜折射 + 多遍连续高斯磨砂 + 127° 石英光泽；外框圆角与 GTK4 窗口 `1:1` 贴合无漏缝 |
| **Apple 4K 壁纸库 · 五合一小组件 · 神奇灯动画** | `prefs.js` + `lib/desktopWidgets.js` + `lib/windowAnimations.js` | 内置 14 张 4K 官方壁纸、左上角双列 Bento 硬件遥测小组件墙、逐像素 GLSL 神奇灯（Genie）开合/最小化动画 |
| **Ubuntu 24.04 一键 `.deb` 发行包** | `scripts/build-deb.sh` + `/usr/bin/aglassdesk` | `aglassdesk_1.3.5_all.deb` 一键完成备份、部署与会话激活，卸载时自动恢复原桌面 |

---

## 二、v1.3.5 / v1.3.4 / v1.3.3 / v1.3.2 与 v1.3.0 核心技术突破

000. **修复鼠标从两个图标缝隙快速移出 Dock 后山峰放大与悬浮标签停滞不缩回，以及放大时首尾图标溢出胶囊宽度（`v1.3.5` · `lib/dockEnhancer.js`）**
   - **根因**：① 在 Mutter 46 Wayland 下，当光标停在 Dock 放大稳态（旧版此时停止了 `16ms` 定时器）并从两个图标之间的非响应间隙一步快速移入应用窗口（`MetaSurfaceActorWayland`）时，Mutter 仅发出 `related !== null` 的 `LEAVE` 事件并将后续移动直接交给客户端 `wl_pointer`，不再向 `global.stage` 派发 `MOTION` 事件，导致山峰停滞在半空；② `Clutter.BindConstraint.offset` 仅更新 `sizerBox` 的后置分配宽度而不改变 `dash._background` 在 `Clutter.BinLayout` 中的首选宽度，导致中间图标放大推开两侧时首尾图标探出胶囊边缘。
   - **修复**：在放大态（`entry.env > 0`）全程通过 `global.get_pointer()` 直接读取硬件指针实时屏幕坐标（静息态 `env === 0` 时自动停表零 CPU 占用），全量接管所有 `LEAVE` 事件并在越界瞬间同步隐藏悬浮应用名标签与按钮 `:hover` 状态，确保任意速度、任意缝隙移出均在 `16ms` 内立即丝滑缩回；同时显式驱动 `dash._background.set_width(dcW + roundedExtra)`，使胶囊左右对称包裹全部图标且高度恒定 `Δheight === 0px`。

00. **消除窗口四角 45° 斜向「合模线」与底衬外溢耳角，升级为 $G^2$ 曲率连续四分之一球面圆角玻璃（`v1.3.4` · `shaders/liquid-glass.glsl` + `lib/windowGlassManager.js` + `lib/gtkGlassSync.js`）**
   - **根因**：① 标准圆角矩形 SDF 在内缩深度 $d > R_{\text{corner}}$（例如用户 `37px` 宽棱镜大于窗口圆角半径）时退化为 $\max(q_x, q_y)$ 直角折线，法线与折射梯度沿 45° 对角线发生 $90^\circ$ 突变，形成类似两条边框斜切硬拼的「合模线」；② `MacTahoe` 主题对 GTK4/GTK3 CSD 窗口采用 `border-radius: 24px`（终端采用顶部 `24px`、底部 `0px`），而旧版合成器底衬固定 `cornerRadius = 13.0px`，导致圆角外侧多出一截玻璃耳角越过黑色窗口描边。
   - **修复**：引入球顶半径 $R_{\text{dome}} = \max(R, 1.45 B)$ 的四分之一球面光学场、$u^{1.85}$ 曲率连续（$G^2$）法线过渡与多项式 `ag_smax` 平滑内等高线，使四个角落的折射、焦散与高光真正呈现一整块圆形球面玻璃的四分之一扇区，与直边无缝融合；同时将浮动 CSD 窗口底衬统一对齐至 `inset = 0, cornerRadius = 24.25px`（终端自动识别为顶部圆角、底部直角），与窗口 `1px` 黑色外框严丝合缝重合。

0. **彻底根治全屏/最大化应用经多任务视图切换至另一应用后画面持续抖动（`v1.3.3` · `extension.js` + `lib/backdropClone.js` + `lib/dockEnhancer.js`）**
   - **抑制 Mutter 46 / Intel `xe` 全屏直通（Unredirect / Direct Scanout）振荡**：在 Mutter 46 Wayland + Intel `xe` KMS shadow-buffer + `1.75x` 分数缩放（`scale-monitor-framebuffer`）组合下，全屏窗口进入 Overview 并切换到另一非全屏窗口时，Mutter 的直通扫描面切换会陷入持续帧抖动（直至重新点击原全屏应用置顶才解除）。`v1.3.3` 在扩展启用期调用引用计数的 `Meta.disable_unredirect_for_display(global.display)`（停用时对称恢复），保持合成器全程处于统一 Cogl 合成路径。
   - **绘制期（`vfunc_paint_node`）严格零场景树变更与 Overview 背景完全卸载**：将下层窗口克隆池的创建与尺寸同步移出 `vfunc_paint_node` 至事件期，消除绘制期向 `Main.uiGroup` 添加/改尺寸引发的 `120Hz` 连续重排循环；Overview 退出归零时同步设置 `_overviewBgGroup.visible = false` 彻底卸载全屏模糊层；同时归零 `MacTahoe-Dark` 下 `.dash-background` 的 `9px` 底部偏移，使高分屏 Dock 胶囊完整包裹全部图标与运行指示点。

1. **Dock 恒定底座高度锁定、零幽灵空白格、零窗口点击死区与最右侧应用网格对齐（`v1.3.2` · `lib/dockEnhancer.js`）**
   - **彻底杜绝图标移除/拖拽时的幽灵透明空白格（`v1.3.2`）**：上游 GNOME Shell 的 `DashItemContainer` 通过自身的 `scale_x / scale_y / opacity` 执行 `show(animate)` 与 `animateOutAndDestroy()`，且仅当 `scale-x` 过渡以 `isFinished === true` 自然结束时才触发 `onComplete: () => this.destroy()`。若直接对 `DashItemContainer` 调用 `set_scale(1, 1)` 会中断 `scale-x` 过渡（`isFinished = false`），导致被移除或移动的图标透明度降至 `0` 却永不销毁，留下空白占位格。`v1.3.2` 将山峰悬停缩放与水平退让完全下沉至内部按钮 `item.child`（`St.Button`），永不触碰外层 `DashItemContainer` 的原生生命周期过渡。
   - **恒定高度零页面跳动**：Clutter-14 的 `BoxLayout` 默认将子项首选高度乘以 `child.scale_y`，导致鼠标横扫放大图标时 Dock 高度与 `workArea` 呈正弦波跳变。现通过解绑 `St.Viewport` 裁剪轴（`hadjustment = null, vadjustment = null`）替代旧版 `128px` 顶部隐形垫高，并在静息态测量后显式锁定 `_box / _scrollView / _dashContainer / dash` 固定高度，使悬停前后 Dock 高度与工作区高度恒定 `Δ === 0px`。
   - **消除屏幕底部软件点击/输入死区**：彻底删除旧版伸入工作区上方 `128px` 与左右 `190px` 的 `St.ScrollView` 透明遮挡层，将悬停触发顶边严格限制在静止 Dock 胶囊上沿 `bgY`，并在光标上移离开 Dock 回弹期间临时关闭突出图标的 `reactive` 拾取，使最大化或移至屏幕底部的软件底部按钮与输入框第一时间 `100%` 响应点击与输入。
   - **修复最右侧应用网格图标重叠与高低错位**：恢复 `#dashtodockDashContainer` 原生 `St.BoxLayout` 消除 `20px` 二次内边距内缩重叠，并对全部应用槽位与 `DockShowAppsIcon` 同步施加完全一致的上下对称内边距与外边距，实现像素级水平基线对齐。
2. **修复 Clutter-14 `ActorNode` 局部绘制导致的下层窗口左上方偏移（`v1.3.0` · `lib/backdropClone.js` + `lib/liquidGlassEffect.js`）**
   - 使用 `Clutter.TransformNode.new(winActor.get_transform())` 包裹原点克隆并每帧重置离屏 FBO `modelview_matrix`，实现亚像素级 `1:1` 重合。
3. **消除跨纹素跳采梳状滤波阶梯光斑与微信 Wayland 输入法底边贴死（`v1.3.0` · `lib/liquidGlassEffect.js` + `lib/imePositionFixer.js`）**
   - 双金字塔锁死 `step ≤ 1.0` 多遍连续双线性高斯核 + 12 点黄金角柔化彻底消除纯色光斑；`ImePositionFixer` 自动修正微信 4.x 原生 Wayland Qt `2x` 缓冲坐标。

---

## 三、版本号与发版约定

- **当前版本**：`1.3.5`（单一真源：`buildspace/VERSION`，同步 `metadata.json` `version-name: "1.3.5"` / `version: 135`）
- **递增规则**：小改动末尾 `+1`（`1.3.x`），功能改动中间 `+1`（`1.x.0`），开头主版本号仅在作者明确指示时才 `+1`。
- **发布目录**：`/home/lbx/LinuxLBXWorkSpace/AGlassDesk/buildspace-release/`（含 `aglassdesk_1.3.5_all.deb`、`SHA256SUMS` 及 `output/AGlassDesk_v1.3.5/`）。
