# AGlassDesk Buildspace

面向 **Ubuntu 24.04 LTS（GNOME Shell 46.0 / Wayland）** 的 macOS Tahoe 液态玻璃（Liquid Glass）完整桌面构建空间。

## 目录结构

```text
buildspace/
├── assets/                          # 已离线编译好的全部视觉资产（零 sudo）
│   ├── themes/                      # MacTahoe-Dark / MacTahoe-Light（GNOME 46 + blur + 右上角窗口按钮）
│   ├── gtk4/{dark,light}/           # GTK4 / Libadwaita 深浅色覆层样式
│   ├── icons/                       # MacTahoe / MacTahoe-dark / MacTahoe-light 图标主题
│   ├── cursors/                     # MacTahoe-cursors / MacTahoe-cursors-dark 指针主题
│   └── wallpapers/                  # MacTahoe-day.jpeg / MacTahoe-night.jpeg 壁纸
├── extension/
│   └── aglassdesk@aglassdesk.local/ # 自研 GNOME Shell 46 原生 GLSL 液态玻璃折射扩展
│       ├── extension.js             # 扩展入口（动态响应全部 GSettings 配置）
│       ├── prefs.js                 # 原生 GTK4 / Libadwaita 实时调参设置面板
│       ├── shaders/liquid-glass.glsl # Snell 折射 + 色散 + 柔焦 + 菲涅尔高光 + 边缘彩光着色器
│       ├── lib/                     # Cogl-14 实时帧缓冲捕获、表面管理与 Shell 主题加载器
│       ├── styles/                  # aglass-dark.css / aglass-light.css 透明覆层
│       └── schemas/                 # 已编译的 GSettings Schema（26 项参数）
├── scripts/
│   ├── backup.sh                    # 备份当前原生桌面配置
│   ├── apply.sh                     # 一键安装并应用（默认深色、窗口按钮右上角、底部常驻悬浮 Dock）
│   ├── switch-mode.sh               # dark / light / toggle 一键切换深色暗夜玻璃与浅色冰透玻璃
│   ├── toggle-glass.sh              # 一键开关液态玻璃、切换 dynamic/eco 模式、套用预设、打开设置界面
│   └── restore.sh                   # 一键完整还原原生 Ubuntu 24.04 桌面
├── tests/
│   ├── self-test.sh                 # 6 阶段全自动隔离自测（含无头 GNOME Shell 46 实机 GPU 渲染验证）
│   └── verify-extension.mjs         # GJS ESM / GLSL uniform / GSettings 静态与一致性校验
├── vendor/                          # 上游主题源码仓（MacTahoe-gtk-theme / MacTahoe-icon-theme）
└── .tools/                          # 本地免 sudo 提取的 sassc / glib-compile-resources / xmllint 构建工具
```

## 快速命令（确认后再执行）

```bash
# 1. 预演安装（不改动任何系统配置）
./scripts/apply.sh --dry-run

# 2. 正式应用到当前桌面（自动先备份原配置，默认启用深色暗夜玻璃）
./scripts/apply.sh

# 3. 保留你自己的现有壁纸应用
./scripts/apply.sh --skip-wallpaper

# 4. 一键切换深色 / 浅色玻璃
./scripts/switch-mode.sh toggle    # 或 dark / light

# 5. 液态玻璃快捷控制
./scripts/toggle-glass.sh prefs              # 打开原生 GTK4 实时调参窗口
./scripts/toggle-glass.sh toggle             # 实时开关液态玻璃
./scripts/toggle-glass.sh eco                # 切到省电柔光模式（或 dynamic 实时全屏折射）
./scripts/toggle-glass.sh preset clear-crystal

# 6. 一键还原为原生 Ubuntu 桌面
./scripts/restore.sh               # 还原配置
./scripts/restore.sh --purge       # 还原配置并清理用户目录下已安装的主题与扩展

# 7. 重新运行完整隔离自测（不触碰真实桌面）
./tests/self-test.sh
```

详细原理、参数说明与排查指南请参阅 `../资料与说明/AGlassDesk使用与架构说明.md`。
