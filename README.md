# LBXUbuntuLiquidGlassDesk (AGlassDesk 3.1)

面向 **Ubuntu 24.04 LTS（GNOME Shell 46.0 / Wayland）** 的 **macOS 27 Golden Gate × LBX Liquid Glass 1.0** 全桌面与应用窗口液态玻璃实现。

## AGlassDesk 3.0 核心特性

1. **应用窗口与全桌面双通道高斯 + 圆弧透镜折射引擎（`aglassdesk@aglassdesk.local`）**
   - **4 阶段无环 GPU 离屏光学管线（`capture -> blurH -> blurV -> liquid-glass`）**：
     - 硬件双线性 9-Tap 可分离双通道高斯预模糊（等效 **289 点二维高斯积分**），彻底消除高对比白字黑底代码/终端背景下的文字重影与散斑环。
     - **应用窗口底层液态玻璃（`lib/windowGlassManager.js`）**：按 Z 轴顺序仅采样当前窗口下方的壁纸与更低层窗口，在 **设置左侧边栏、文件管理器左侧边栏、终端顶部标题栏** 及 GTK4/GTK3 半透明区域底层实时呈现柔焦磨砂、圆弧斜边折射、光谱微色散、127° 石英光泽与指针随动高光，同时保持右侧正文/表格/代码区清晰实色可读。
     - **免裁剪克隆采样池（`lib/backdropClone.js`）**：解决 Mutter 局部脏区裁剪导致的顶栏/弹窗变黑问题。
2. **系统「设置」与「控制中心」原生级透明度/光效入口（`lib/settingsIntegration.js` + `prefs.js`）**
   - **右上角控制中心（Quick Settings）内置实时通透度滑块**：在音量、亮度滑块下方直接拖动即可 60fps 实时调节全局与窗口玻璃通透度/折射光效，支持一键展开切换预设或打开完整设置中心。
   - **系统「设置」（`gnome-control-center`）内嵌入口**：打开系统设置窗口时，标题栏自动停靠 **`✨ 液态玻璃 · 透明度与光效`** 胶囊按钮，点击直达 4 分页图形化设置中心（透明度与光效 / 苹果官方壁纸 / macOS 窗口动画 / 组件与圆角）。
   - **应用启动器与 Dock 固定图标**：安装 `液态玻璃与光效设置` 桌面应用图标并固定至底部悬浮 Dock。
3. **Apple 官方 macOS 4K 壁纸库（`MACwallpaper`）**
   - 内置并自动将 `/media/lbx/系统/Users/wo121/Pictures/MACwallpaper` 下 14 张 Apple 官方 4K 壁纸（Tahoe / Sonoma / Ventura / Monterey / Big Sur 日夜全系列）同时集成到 **系统「设置 -> 外观」** 与 **AGlassDesk 设置中心「苹果官方壁纸」缩略图画廊**，支持一键切换。
4. **macOS 27 左侧五合一系统状态液态玻璃小组件墙（`lib/desktopWidgets.js`）**
   - 读取本机真实硬件遥测（每 2 秒无感刷新，零子进程开销），支持 **左上角双列 Bento 瀑布流** 与 **单列贴左垂直排列** 切换及单卡独立开关：
     - **① 时钟 · 日期 · 连续运行时长**：时间、星期、开机累计时长与当前折射档位；
     - **② 核心算力 · 内存 · 电源能效**：CPU 实时负载 `%` + 多核平均主频 `GHz`、物理内存占用与电池电量/充放电功率；
     - **③ 磁盘与挂载分区容量**：自动识别 Ubuntu 系统盘 `/` 及 `/media/<用户>/*` 已挂载磁盘，高占用分区自动切换琥珀预警色条；
     - **④ 硬件温控与系统负载 2×2 矩阵**：CPU 封装温度、NVMe 固态温度、Wi-Fi/主板温度与系统平均负载/活跃进程数；
     - **⑤ 实时网络上下行速率**：自动过滤回环与代理虚拟网卡（如 `Mihomo` / `tun`），精准显示物理网卡实时 `↓ 下行 / ↑ 上行` 网速与累计流量。
5. **中文输入法（IBus）候选词框高可读磨砂液态玻璃（`lib/surfaceManager.js`）**
   - 自动捕获 `candidate-popup-boxpointer` / `candidate-popup-content`，施加 22px 四通道丝绒高斯模糊与深邃蓝宝石/冰石英高对比磨砂背板 + 苹果蓝（`#0A84FF` / `#007AFF`）选中候选胶囊，彻底消除候选词浮在编辑器代码/文字上方时的透明重叠干扰。
6. **macOS 原生窗口开合与神奇灯（Genie Effect）动画（`lib/windowAnimations.js` + `shaders/genie.glsl`）**
   - 基于逐像素解析逆映射 GLSL S 形曲面漏斗着色器：
     - **软件关闭动画**：支持 **macOS 神奇灯 S 形曲面漏斗吸入底部 Dock（`macos-genie`，默认）** 与 **macOS Aqua 灵动弹性收缩渐隐（`macos-spring`）** 两种苹果原生风格一键切换。
     - **最小化 / 还原动画**：真实 S 形曲面神奇灯变形吸入 / 弹出对应 Dock 应用图标。
     - **软件启动动画**：丝滑 `EASE_OUT_BACK` 苹果弹性弹出。

## 快速命令

```bash
cd buildspace

# 1. 运行 6 阶段隔离自测与无头 GNOME Shell 46 实机截图验收
./tests/self-test.sh
./tests/shot.sh dark    # 生成深色桌面/控制中心/通知横幅/窗口侧栏玻璃/神奇灯动画实机图至 .shots/dark/
./tests/shot.sh light   # 生成浅色石英模式实机渲染图至 .shots/light/
./tests/shot.sh grid    # LBX 网格背景零模糊边缘折射校准图至 .shots/grid/

# 2. 部署应用到当前桌面（保留初始备份时加 --no-backup）
./scripts/apply.sh

# 3. 日常实时控制
./scripts/toggle-glass.sh prefs          # 打开 4 分页图形化设置中心（透明度/光效/壁纸/窗口动画）
./scripts/switch-mode.sh toggle          # 一键切换深色暗夜水晶 <-> 浅色冰透石英
./scripts/toggle-glass.sh clarity 0.75   # 调节 macOS 27 通透度总滑块 (0.0~1.0)

# 4. 随时一键无损还原为原生 Ubuntu 24.04 桌面
./scripts/restore.sh --purge
```

完整架构与 LBX 液态玻璃验收记录见 [资料与说明/AGlassDesk使用与架构说明.md](资料与说明/AGlassDesk使用与架构说明.md)。
