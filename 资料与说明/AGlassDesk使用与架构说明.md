# AGlassDesk 3.0：macOS 27 Golden Gate × LBX Liquid Glass 1.0 架构与验收说明

## 一、全桌面与应用窗口组件覆盖清单

针对 **Ubuntu 24.04.5 LTS（GNOME Shell 46.0 / Wayland / Intel 核显）**，AGlassDesk 3.0 在合成器层与 GTK3/GTK4 应用层协同实现了完整的 macOS 27 液态玻璃体验：

| 区域 / 功能 | 实现模块 | 关键视觉与交互特征 |
| :--- | :--- | :--- |
| **设置左侧 / 文件左侧 / GTK4 应用侧栏** | `lib/windowGlassManager.js` + `lib/gtkGlassSync.js` | Z 轴下层背景离屏捕获 + 289 点双通道高斯磨砂 + 外缘圆弧透镜折射 + 127° 石英光泽；右侧内容区保持实色高可读性 |
| **终端顶部标题栏（`gnome-terminal`）** | `lib/windowGlassManager.js` + GTK3 `aglass-window.css` + Terminal RGBA Profile | 自动开启终端 Wayland RGBA 透明通道，使终端顶部标题栏呈现真实液态玻璃折射与高光描边，终端代码区保持 85%+ 深邃高对比度 |
| **设置与控制中心透明度/光效入口** | `lib/settingsIntegration.js` + `prefs.js` | ① 右上角控制中心内置通透度实时滑块与预设子菜单；② 系统「设置」标题栏停靠 `✨ 液态玻璃 · 透明度与光效` 按钮；③ 底部 Dock 固定 `液态玻璃与光效设置` 图标 |
| **Apple 官方 macOS 4K 壁纸库** | `prefs.js` 壁纸画廊 + `gnome-background-properties` XML | `/media/lbx/系统/Users/wo121/Pictures/MACwallpaper` 下 14 张 4K 官方壁纸同时出现在系统「设置 -> 外观」与液态玻璃设置中心 |
| **macOS 窗口开合与神奇灯动画** | `lib/windowAnimations.js` (`GenieDeformEffect`) | 20×20 网格 S 形曲面漏斗吸入 Dock 关闭（可选 Aqua 弹性收缩关闭）、神奇灯最小化/还原、弹性弹出启动 |
| **通知横幅（Notification Banner）** | `lib/surfaceManager.js` + `styles/aglass-*.css` + `shaders/gaussian-blur.glsl` | 修复 `MacTahoe` 负内边距与 `St.Bin` 子容器收缩导致的单字竖排 Bug；289 点双通道高斯彻底消除黑底白字散斑重影 |
| **顶部菜单栏 / 底部悬浮 Dock / 控制中心 / 日历 / 全局菜单 / Launchpad / 桌面小组件** | `lib/surfaceManager.js` + `lib/desktopWidgets.js` | 苹果蓝（`#0A84FF` / `#007AFF`）控件、常驻胶囊 Dock、全屏彩透模糊 Launchpad、壁纸左侧实时折射双小组件 |

---

## 二、AGlassDesk 3.0 核心技术突破

1. **4 阶段无环双通道高斯 + 透镜折射管线（`shaders/gaussian-blur.glsl` + `lib/liquidGlassEffect.js`）**
   - 针对高对比度 IDE 黑底 1px 白字场景，在 0.5× 分辨率离屏 FBO 上执行水平 + 垂直各 9 次硬件双线性插值高斯采样（等效 $17 \times 17 = 289$ 点二维高斯卷积），严格保持 `cap -> blurH -> blurV -> screen` 有向无环图（避免 Cogl `!find_cycle` 断言），消除一切文字残影与环状散斑。
2. **严格按 Z 轴顺序的应用窗口底层采样（`collectWindowBackdropClones`）**
   - 为 `Meta.WindowActor` 第 0 层挂载非交互式玻璃衬底 `St.Widget`（对齐 `frame_rect - buffer_rect` 扣除 GTK CSD 阴影边距），离屏采样时仅克隆壁纸组与 Z 轴严格位于当前窗口下方的窗口，并利用 `actor.is_in_clone_paint()` 阻断任何递归自采样。
3. **无侵入接管 GNOME 46 `WindowManager` 动画（`lib/windowAnimations.js`）**
   - 鉴于 GNOME 46 `WindowManager._init` 使用 `.bind(this)` 绑定 `global.window_manager` 信号且 `_mapWindow` 含异步 `await _waitForOverviewToHide()`，通过先从 `Main.wm._destroying` / `_minimizing` / `_unminimizing` / `_mapping` 集合摘除目标 `actor` 再调用 `remove_all_transitions()` 的方式无竞态接管过渡生命周期，并在动画期间自动暂停窗口底层离屏模糊采样以保障 `Clutter.DeformEffect` 满帧丝滑变形。

---

## 三、常用命令速查

```bash
cd /home/lbx/LBXWorkSpace/AGlassDesk/buildspace

# 运行 6 阶段自动化回归测试（100% 沙箱隔离，不触碰当前桌面）
./tests/self-test.sh

# 打开 4 分页图形化设置中心（透明度与光效 / 苹果官方壁纸 / macOS 窗口动画 / 组件与圆角）
./scripts/toggle-glass.sh prefs

# 一键切换深色暗夜水晶 <-> 浅色冰透石英
./scripts/switch-mode.sh toggle

# 一键无损还原回原生 Ubuntu 24.04 桌面
./scripts/restore.sh          # 附加 --purge 可同时移除已安装主题与扩展文件
```
