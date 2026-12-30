# LBXUbuntuLiquidGlassDesk (AGlassDesk v1.3.0)

面向 **Ubuntu 24.04 LTS（GNOME Shell 46.0 / Wayland）** 的 **macOS 27 Golden Gate × LBX Liquid Glass** 全桌面与应用窗口液态玻璃实现。

---

## Ubuntu 24.04 一键安装（`.deb` 发布包）

从 [GitHub Releases](https://github.com/LiuBaiPang/LBXUbuntuLiquidGlassDesk/releases)（或本地 `buildspace-release/`）获取 `aglassdesk_1.3.0_all.deb` 后：

```bash
# 一键安装（或在文件管理器中双击通过 Ubuntu 应用中心安装）
sudo apt install ./aglassdesk_1.3.0_all.deb
```

- 安装时会自动备份当前桌面配置至 `~/.local/share/aglassdesk/backups/latest`，并自动部署 MacTahoe 深浅色主题、图标、光标、14 张 Apple 官方 4K 壁纸、GTK4/GTK3 半透明玻璃层及 `aglassdesk@aglassdesk.local` 扩展。
- **Wayland 首次安装/大更新提示**：安装完成后**注销并重新登录一次**（快捷键 `Ctrl + Alt + Delete` 或点击右上角控制中心电源图标选择「注销」），GNOME Shell 即可完整加载全部最新 GLSL 光学着色器与扩展模块。
- **全局 `aglassdesk` 命令**：
  ```bash
  aglassdesk prefs                # 打开 5 分页图形化液态玻璃、自由底色与 Dock 设置中心
  aglassdesk switch-mode toggle   # 一键切换深色暗夜水晶 <-> 浅色冰透石英
  aglassdesk status               # 查看当前版本、底色色值、光学参数与 Dock 状态
  aglassdesk restore              # 一键无损还原安装前的 Ubuntu 24.04 原生桌面
  sudo apt remove aglassdesk      # 卸载软件包（卸载前自动恢复原桌面主题配置）
  ```

---

## v1.3.0 核心特性

1. **零蓝偏中性曜石玻璃底色 + 自由 RGB/Hex 调色盘与 6 款一键色板（`prefs.js` + `lib/gtkGlassSync.js`）**
   - 默认底色升级为纯正苹果原生 **曜石中性灰（`#161618`）** 与 **纯净冰晶白（`#f7f7f9`）**，彻底告别死板的蓝底偏色；
   - 设置中心「透明度与光效」页内置 **原生 GTK4 自由取色器** 与 **6 款精选色板**（曜石中性灰 / 纯透无色水晶 / 暗夜深邃炭黑 / 钛金暖砂灰 / 微醺玫瑰石英 / 松石翠雾青），调色时 60fps 实时联动全桌面 GLSL 玻璃、设置/文件左侧边栏、终端顶部标题栏与输入法候选框底色。
2. **多级 `0.5x` 严格 Nyquist 连续高斯 + 有界圆弧透镜折射引擎（`lib/liquidGlassEffect.js` + `shaders/liquid-glass.glsl`）**
   - **消除高对比边缘阶梯色块光斑**：全面废弃 `0.25x` 粗网格下采样与跨纹素稀疏采样，全程在 `0.5x` 高清离屏缓冲上执行严格锁死 `step ≤ 1.02 texel` 的多遍连续双线性高斯卷积 + 12 点黄金角 Vogel 亚纹素柔化 + 柔和色调映射焦散，即使在纯黑窗口与亮荧光绿壁纸硬边界下亦丝滑无色块。
   - **上下层应用窗口 `1:1` 亚像素精准对齐（`lib/backdropClone.js`）**：通过 `Clutter.TransformNode.new(winActor.get_transform())` 精确注入下层窗口世界矩阵，在单屏、多屏与 `1.75x` 分数缩放下实现上层窗口磨砂与下层真实窗口 **零左偏、零错位** 严丝合缝衔接。
3. **macOS 原生「山峰波浪」Dock + 最大化深色渐变 + 智能缩窄降高（`lib/dockEnhancer.js`）**
   - 底部锚点升余弦山峰悬停放大、左右邻近图标平滑退让、应用提示胶囊同步抬升、玻璃底座对称拓宽，静止 0 重绘；
   - 最大化/贴底窗口激活时 Dock 背后渐显中性曜石深色垂直渐变，彻底消除窗口底部亮色壁纸漏光带；
   - 支持 `28px–84px` `1px` 无级高度调节，软件变多时高 Dock 栏自动连续压缩横向间距并降低纵向高度。
4. **双屏 `120Hz` 多任务界面（Overview）丝滑零抖动返回桌面 & 微信 Wayland 输入法光标精准跟随**
   - 修正 `.overview-controls` 终点几何对齐并将概览模糊背景绑定 `stateAdjustment` 同步平滑淡出，彻底消除退出多任务最后瞬间的画面跳动；
   - 内置 **`ImePositionFixer`（`lib/imePositionFixer.js`）**，自动校准腾讯 Linux 微信（Wayland 原生 Qt `QIBusPlatformInputContext`）的分数缩放与窗口局部光标坐标，解决微信聊天框打字时输入法候选框总掉在屏幕最底部的问题。
5. **Apple 官方 4K 壁纸库（内置 14 张）+ 左侧五合一系统状态液态玻璃小组件墙 + GLSL 神奇灯（Genie）窗口动画**。

---

## 源码开发与打包命令

```bash
cd buildspace

# 1. 运行 6 阶段沙箱隔离自测与无头 GNOME Shell 46 实机 GPU 截图验收
./tests/self-test.sh
./tests/shot.sh dark    # 生成深色桌面、双窗口对齐、荧光绿边缘折射、山峰 Dock 等实机图至 .shots/dark/
./tests/shot.sh light   # 生成浅色石英模式实机渲染图至 .shots/light/
./tests/shot.sh grid    # LBX 网格背景零模糊边缘折射校准图至 .shots/grid/

# 2. 构建 Ubuntu 24.04 一键安装 .deb 发布包（输出至 ../buildspace-release/）
./scripts/build-deb.sh

# 3. 源码直接部署到当前桌面（保留初始备份与当前壁纸）
./scripts/apply.sh --no-backup --skip-wallpaper
```

---

## 版本号规范（Semantic Versioning）

本项目严格遵循以下版本号递增规则（记录于 [`buildspace/VERSION`](buildspace/VERSION)）：
- **末尾数字（Patch，`1.3.x`）**：小改动、样式微调或 Bug 修复时 `+1`；
- **中间数字（Minor，`1.x.0`）**：新增功能或交互特性升级时 `+1`（末尾归零）；
- **开头数字（Major，`x.0.0`）**：**仅在项目作者明确指示开头数字加一时才 `+1`**。

完整架构与 LBX 液态玻璃验收记录见 [资料与说明/AGlassDesk使用与架构说明.md](资料与说明/AGlassDesk使用与架构说明.md)。
