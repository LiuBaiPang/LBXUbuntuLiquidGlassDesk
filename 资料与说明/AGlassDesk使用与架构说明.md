# AGlassDesk v1.2.0：macOS 27 Golden Gate × LBX Liquid Glass 架构与发版说明

## 一、全桌面与应用窗口组件覆盖清单

针对 **Ubuntu 24.04.5 LTS（GNOME Shell 46.0 / Wayland / Intel 核显）**，AGlassDesk `v1.2.0` 在合成器层、Dock 交互层与 GTK3/GTK4 应用层协同实现了完整的 macOS 27 液态玻璃桌面体验，并提供开箱即用的 `.deb` 一键安装包：

| 区域 / 功能 | 实现模块 | 关键视觉与交互特征 |
| :--- | :--- | :--- |
| **macOS Dock 山峰波浪悬停放大** | `lib/dockEnhancer.js` | 底部锚点 `(0.5, 0.88)` 升余弦钟形波浪曲线，邻近图标平滑推开让位、应用提示胶囊随波峰抬升、底层液态玻璃胶囊对称拓宽，突破 `ubuntu-dock` 三重裁剪且静止 0 重绘 |
| **窗口放大底部深色渐变背板** | `lib/dockEnhancer.js` | 最大化/全屏/贴底大窗口激活时，Dock 背后 `210ms` 渐显石板灰 `rgba(20,26,40,0.955)` 至黑曜石 `rgba(3,5,10,0.996)` 垂直深色渐变，彻底消除亮色壁纸漏光带 |
| **Dock 自由调高与多图标缩窄降高** | `lib/dockEnhancer.js` + `prefs.js` | `28px–84px` `1px` 无级高度滑块；当应用图标增多超过屏幕宽度阈值（默认 `68%`）时自动连续压缩横向间距并同步降低纵向高度 |
| **设置左侧 / 文件左侧 / GTK4 应用侧栏** | `lib/windowGlassManager.js` + `lib/gtkGlassSync.js` | Z 轴下层背景离屏捕获 + 289 点双通道高斯磨砂 + 外缘圆弧透镜折射 + 127° 石英光泽；右侧内容区保持实色高可读性 |
| **终端顶部标题栏（`gnome-terminal`）** | `lib/windowGlassManager.js` + GTK3 `aglass-window.css` + Terminal RGBA Profile | 自动开启终端 Wayland RGBA 透明通道，使终端顶部标题栏呈现真实液态玻璃折射与高光描边，终端代码区保持 85%+ 深邃高对比度 |
| **5 分页图形化设置与控制中心入口** | `lib/settingsIntegration.js` + `prefs.js` | ① 控制中心内置实时通透度滑块；② 系统「设置」标题栏内嵌 `✨ 液态玻璃 · 透明度与光效` 按钮；③ 5 分页设置中心（透明度与光效 / macOS Dock 栏 / 苹果官方壁纸 / macOS 窗口动画 / 组件与圆角） |
| **Apple 官方 macOS 4K 壁纸库** | `prefs.js` + `/usr/share/backgrounds/aglassdesk/mac-wallpapers` | 内置 14 张 4K 官方苹果日夜壁纸，跨机器 `.deb` 安装后自动注册进系统「设置 -> 外观」与液态玻璃设置画廊 |
| **macOS 窗口开合与神奇灯动画** | `lib/windowAnimations.js` (`GenieDeformEffect`) | 20×20 网格 S 形曲面漏斗吸入 Dock 关闭（可选 Aqua 弹性收缩关闭）、神奇灯最小化/还原、弹性弹出启动 |
| **左侧五合一系统状态小组件墙** | `lib/desktopWidgets.js` | 双列 Bento 瀑布流（或单列）展示：① 时钟与运行时长、② CPU 负载/GHz + 内存 + 电池功率、③ 系统盘与挂载分区容量、④ CPU/NVMe/Wi-Fi 温控与负载 2×2 矩阵、⑤ 实时物理网卡上下行速率 |
| **中文输入法候选词栏（IBus）& 通知横幅** | `lib/surfaceManager.js` + `styles/aglass-*.css` | 四通道 22px 丝绒高斯磨砂候选词框 + 水平排版通知横幅，彻底解决打字透明叠字与黑底白字散斑 |
| **Ubuntu 24.04 一键 `.deb` 发行包** | `scripts/build-deb.sh` + `/usr/bin/aglassdesk` | `dpkg-deb --root-owner-group` 打包完整主题/图标/光标/4K壁纸/GNOME 46扩展/系统 Schema/自启动初始化器与卸载自动还原钩子 |

---

## 二、v1.2.0 核心技术突破

1. **攻克 `ubuntu-dock` 三重裁剪机制实现零裁切山峰波浪（`lib/dockEnhancer.js`）**
   - `ubuntu-dock` 默认在三处截断超出原始条带高度的放大图标：① `DockDash` 启用了 `Clutter.OffscreenRedirect.ALWAYS` 离屏纹理尺寸截断；② `DashSlideContainer.vfunc_allocate` 每帧调用 `this._box.set_clip(...)`（且底部 Dock 的 `_slider.slide_x` 恒为 `0`）；③ `dash._boxContainer` 继承自 `St.Viewport`，被 `St.ScrollView` 绑定 `hadjustment/vadjustment` 后在 `st_viewport_paint()` C 层按 `content_box` 压入 Cogl 裁剪矩形。
   - 通过关闭离屏重定向、无条件外扩 `container._box.set_clip` 裁剪盒、将顶部/两侧安全余量（`128px / 190px`）移至无调整器的 `dash._box` 并为 `dash._dashContainer` 挂载继承自 `Clutter.BoxLayout` 的 `UnclippedDashLayout` 反向补偿 `_scrollView` 分配坐标，同时动态注入 `dash._background` CSS `min-width` 对称拓宽液态玻璃胶囊，实现顶部与左右边缘 100% 零裁切及零布局跳动。
2. **4 阶段无环双通道高斯 + 透镜折射管线（`shaders/gaussian-blur.glsl` + `lib/liquidGlassEffect.js`）**
   - 在 0.5× 分辨率离屏 FBO 上执行水平 + 垂直各 9 次硬件双线性插值高斯采样（等效 $17 \times 17 = 289$ 点二维高斯卷积），严格保持 `cap -> blurH -> blurV -> screen` 有向无环图。
3. **跨机器零依赖 `.deb` 会话级即时激活与无损卸载还原（`scripts/build-deb.sh`）**
   - `DEBIAN/postinst` 自动枚举 `/run/user/*/bus` 活跃图形会话（兼容命令行 `sudo apt install` 与 Ubuntu 应用中心双击 GUI 安装），以桌面用户身份执行 `/usr/bin/aglassdesk auto-init` 完成首次备份与即时主题/扩展激活；`DEBIAN/prerm` 区分 `remove` 与 `upgrade`，仅在卸载时自动还原用户原桌面配置。

---

## 三、版本号与发版约定

- **当前版本**：`1.2.0`（单一真源：`buildspace/VERSION`，同步 `metadata.json` `version-name: "1.2.0"` / `version: 120`）
- **递增规则**：
  1. 小改动 / 修复 → 末尾数字 `+1`（如 `1.2.1`）
  2. 功能改动 / 新增特性 → 中间数字 `+1`、末尾归零（如 `1.3.0`）
  3. 开头主版本号 → **仅在用户明确要求加一时才 `+1`**
- **发布目录**：`/home/lbx/LinuxLBXWorkSpace/AGlassDesk/buildspace-release/`（含 `aglassdesk_1.2.0_all.deb`、`SHA256SUMS` 及 `output/AGlassDesk_v1.2.0/` 标准归档目录，已通过 `.gitignore` 与源码 Git 物理隔离）。
