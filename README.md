# LBXUbuntuLiquidGlassDesk (AGlassDesk)

面向 **Ubuntu 24.04 LTS（GNOME Shell 46.0 / Wayland）** 的苹果 macOS Tahoe 风格「液态玻璃（Liquid Glass）」桌面改造方案。

## 项目特性

- **自研 GNOME Shell 46 原生 GLSL 液态玻璃扩展（`aglassdesk@aglassdesk.local`）**
  - 专为 GNOME 46（Clutter-14 / Cogl-14 / Mutter-14）编写，零 GNOME 49+ API 依赖。
  - 实时帧缓冲捕获（折射后方壁纸与滑动窗口）+ Snell 凸面斜边折射 + RGB 边缘色散 + 13 采样双环柔焦模糊 + 菲涅尔边缘高光 + 定向镜面眩光 + 边缘彩光溢散。
  - 覆盖顶部状态栏、底部悬浮常驻 Dock、快捷控制中心、日历与通知中心、OSD 浮窗与活动概览。
  - 内置 `St.ThemeContext` Shell 主题加载器，无需额外安装 `User Themes` 扩展。
  - 自带原生 GTK4 / Libadwaita 实时调参窗口（4 套预设 + 9 个光学物理滑块 + 分区开关 + Dynamic/Eco 性能模式）。
- **macOS Tahoe 深色 + 浅色双套主题与图标资产**
  - 一键离线编译 `MacTahoe-Dark` / `MacTahoe-Light`（GNOME 46 + `--blur` + 右上角窗口按钮 `--right`）、GTK4 / Libadwaita 覆层、图标、指针与日/夜壁纸，**全程零 `sudo`**。
- **安全可逆的一键运维脚本**
  - 应用前自动完整备份原生 `dconf` 与 `gtk-4.0`，随时一键无损还原回原生 Ubuntu 24.04 桌面。
  - 完整 6 阶段隔离自测（含独立无头 GNOME Shell 46.0 实机 GPU GLSL 渲染验证）。

## 目录结构

```text
.
├── README.md
├── 资料与说明/
│   └── AGlassDesk使用与架构说明.md
├── buildspace/
│   ├── README.md
│   ├── extension/aglassdesk@aglassdesk.local/   # 自研 GNOME 46 液态玻璃扩展源码与 GLSL 着色器
│   ├── scripts/                                 # build-assets / backup / apply / switch-mode / toggle-glass / restore
│   └── tests/                                   # 隔离自测套件（含无头 GNOME Shell 46 GPU 测试）
└── buildspace-release/                          # 发布打包目录
```

## 快速开始

```bash
cd buildspace

# 1. 构建 macOS Tahoe 主题、图标、指针、壁纸与 GSettings Schema（全程零 sudo）
./scripts/build-assets.sh

# 2. 运行全自动隔离自测（不改动真实桌面）
./tests/self-test.sh

# 3. 预演安装
./scripts/apply.sh --dry-run

# 4. 正式应用到当前桌面（自动先备份原生配置，默认启用深色暗夜玻璃）
./scripts/apply.sh              # 或加 --skip-wallpaper 保留当前壁纸

# 5. 日常控制
./scripts/switch-mode.sh toggle # 一键切换深色暗夜玻璃 <-> 浅色冰透玻璃
./scripts/toggle-glass.sh prefs # 打开 GTK4 实时调参面板
./scripts/toggle-glass.sh eco   # 切换省电模式（或 dynamic 实时全屏折射）

# 6. 一键还原为原生 Ubuntu 24.04 桌面
./scripts/restore.sh --purge
```

更多架构细节与排查指南请阅读 [资料与说明/AGlassDesk使用与架构说明.md](资料与说明/AGlassDesk使用与架构说明.md)。
