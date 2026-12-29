# LBXUbuntuLiquidGlassDesk (AGlassDesk 2.0)

面向 **Ubuntu 24.04 LTS（GNOME Shell 46.0 / Wayland）** 的 **macOS 27 Golden Gate × LBX Liquid Glass 1.0** 液态玻璃桌面完整实现。

## 核心特性

- **macOS 27 Golden Gate × LBX Liquid Glass 1.0 光学引擎（`aglassdesk@aglassdesk.local`）**
  - **免裁剪全量背景克隆离屏捕获（`BackdropClone` + `Clutter.LayerNode`）**：解决 Mutter 局部重绘裁剪导致顶栏/弹层玻璃变黑的底层难题，在任意弹窗开合、概览切换后始终保持通透色彩。
  - **LBX 圆弧透镜物理管线（`shaders/liquid-glass.glsl`）**：
    - 弧面曲率权重 $1 - \sqrt{1 - x^2}$，中心阅读区完全平坦不扭曲文字，外圈圆角斜边呈现清晰可辨的光线弯曲折射，位移严格按短边 `0.44×` 限幅。
    - 3 点光谱 RGB 微色散 + 12 点黄金角螺旋（Vogel Disk）柔焦 + 轻度增饱和。
    - **127° 斜向石英玻璃光泽 + 1px 镜面内描边 + 对角背光内阴影**，在深色壁纸上依然呈现通透玻璃质感。
    - **指针随动局部反光（`pointer-light`）**：鼠标掠过 Dock、控制中心、菜单与小组件时产生 `118px` 径向随动镜面高光，静止时零重绘开销。
  - **macOS 27 通透度 / 磨砂感总滑块（`glass-clarity`）与三档渲染（`Ultra` / `Standard` / `Lite`）**：
    - 复刻 macOS 27 系统外观中的通透 <-> 磨砂连续调节；开启系统高对比度时自动降级至 `Lite` 档位。
- **全桌面组件液态玻璃覆盖**
  - **顶部苹果菜单栏**（支持贴顶铺满或悬浮胶囊形态）
  - **底部常驻悬浮胶囊 Dock**
  - **macOS 27 控制中心（Quick Settings）**：统一半透明胶囊内嵌圆形苹果蓝（`#0A84FF` / `#007AFF`）发光图标徽章、苹果蓝胶囊滑块、半透明展开子卡片
  - **日历与通知中心（DateMenu）**
  - **全局下拉菜单 / Dock 右键菜单 / 模态确认框 / 输入法候选框 / 应用文件夹弹窗 / OSD / 通知横幅 / Alt+Tab 切换器**
  - **macOS Launchpad 全屏应用网格与活动概览**：基于 `BackgroundManager` 独立彩透壁纸模糊层（不发灰）+ 胶囊玻璃搜索框
  - **macOS 27 桌面液态玻璃小组件**：壁纸左侧实时折射的「时钟日期」与「处理器/内存/电池状态」双玻璃卡片（窗口正常覆盖其上，可随时一键开关）

## 快速命令

```bash
cd buildspace

# 1. 离线构建全部 MacTahoe 深浅色主题、图标、指针、壁纸与 Schema（零 sudo）
./scripts/build-assets.sh

# 2. 运行 6 阶段隔离自测与无头 GNOME Shell 46 实机截图验收
./tests/self-test.sh
./tests/shot.sh dark    # 生成深色桌面/控制中心/菜单/Launchpad 实机渲染图至 .shots/dark/
./tests/shot.sh light   # 生成浅色石英模式实机渲染图至 .shots/light/
./tests/shot.sh grid    # LBX 网格背景零模糊边缘折射校准图至 .shots/grid/

# 3. 部署应用到当前桌面（自动先备份原桌面，首次安装需注销重登一次激活 Wayland 扩展）
./scripts/apply.sh

# 4. 日常实时控制（重登后均即时生效，无需再注销）
./scripts/toggle-glass.sh prefs          # 打开原生 GTK4 实时调参窗口
./scripts/switch-mode.sh toggle          # 一键切换深色暗夜水晶 <-> 浅色冰透石英
./scripts/toggle-glass.sh clarity 0.75   # 调节 macOS 27 通透度总滑块 (0.0~1.0)
./scripts/toggle-glass.sh widgets toggle # 开关桌面液态玻璃小组件
./scripts/toggle-glass.sh standard       # 切换 Ultra / Standard(省电) / Lite 档位

# 5. 随时一键还原为原生 Ubuntu 24.04 桌面
./scripts/restore.sh --purge
```

完整架构与 LBX 液态玻璃验收记录见 [资料与说明/AGlassDesk使用与架构说明.md](资料与说明/AGlassDesk使用与架构说明.md)。
