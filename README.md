# LBXUbuntuLiquidGlassDesk (AGlassDesk v1.2.0)

面向 **Ubuntu 24.04 LTS（GNOME Shell 46.0 / Wayland）** 的 **macOS 27 Golden Gate × LBX Liquid Glass** 全桌面与应用窗口液态玻璃实现。

---

## Ubuntu 24.04 一键安装（`.deb` 发布包）

从 [GitHub Releases](https://github.com/LiuBaiPang/LBXUbuntuLiquidGlassDesk/releases)（或本地 `buildspace-release/`）获取 `aglassdesk_1.2.0_all.deb` 后：

```bash
# 一键安装（或在文件管理器中双击通过 Ubuntu 应用中心安装）
sudo apt install ./aglassdesk_1.2.0_all.deb
```

- 安装时会自动备份当前桌面配置至 `~/.local/share/aglassdesk/backups/latest`，并自动部署 MacTahoe 深浅色主题、图标、光标、14 张 Apple 官方 4K 壁纸、GTK4/GTK3 半透明玻璃层及 `aglassdesk@aglassdesk.local` 扩展。
- **Wayland 首次安装提示**：首次安装完成后请**注销并重新登录一次**，GNOME Shell 即可完整加载全部 GLSL 光学折射着色器与 macOS 山峰 Dock 模块。
- **全局 `aglassdesk` 命令**：
  ```bash
  aglassdesk prefs                # 打开 5 分页图形化液态玻璃与 Dock 设置中心
  aglassdesk switch-mode toggle   # 一键切换深色暗夜水晶 <-> 浅色冰透石英
  aglassdesk status               # 查看当前版本、光学参数与 Dock 状态
  aglassdesk restore              # 一键无损还原安装前的 Ubuntu 24.04 原生桌面
  sudo apt remove aglassdesk      # 卸载软件包（卸载前自动恢复原桌面主题配置）
  ```

---

## v1.2.0 核心特性

1. **macOS 原生「山峰波浪」Dock + 最大化深色渐变 + 智能缩窄降高（`lib/dockEnhancer.js`）**
   - **山峰波浪悬停放大（Mountain Peak Fish-Eye）**：鼠标滑过底部 Dock 时，以图标底部中心 `(0.5, 0.88)` 为锚点按升余弦钟形波浪曲线实时平滑放大当前图标与邻近图标，左右邻居与分隔线自动横向推开零重叠、顶部应用名称提示胶囊随波峰同步抬升、底层液态玻璃 Dock 胶囊对称拓宽，静止时 0 定时器重绘开销。
   - **软件放大时底部深色环境渐变背板**：当软件处于最大化、全屏或覆盖屏幕底部工作区时，Dock 栏背后自动 `210ms` 渐显石板灰至黑曜石深色垂直渐变层，彻底消除深色窗口底部与悬浮 Dock 之间刺眼的亮色壁纸漏光带；窗口还原或最小化后自动淡出恢复透明悬浮。
   - **Dock 高度自由无级调节（`28px–84px`）与多软件自动缩窄降高**：设置中心内置独立 **「macOS Dock 栏」** 页面，支持 `1px` 精度自由调节 Dock 高度；当打开/固定的软件增多超出屏幕宽度占比阈值（默认 `68%`）时，高 Dock 栏自动同步压缩横向间距并降低纵向高度，关闭多余软件后自动恢复原高度。
2. **应用窗口与全桌面双通道高斯 + 圆弧透镜折射引擎（`aglassdesk@aglassdesk.local`）**
   - **4 阶段无环 GPU 离屏光学管线（`capture -> blurH -> blurV -> liquid-glass`）**：硬件双线性 9-Tap 可分离双通道高斯预模糊（等效 **289 点二维高斯积分**），彻底消除高对比黑底白字背景下的文字重影与散斑环。
   - **应用窗口底层液态玻璃（`lib/windowGlassManager.js`）**：按 Z 轴顺序仅采样当前窗口下方的壁纸与更低层窗口，在 **设置左侧边栏、文件管理器左侧边栏、终端顶部标题栏** 底层实时呈现柔焦磨砂、圆弧斜边折射、光谱微色散、127° 石英光泽与指针随动高光，右侧正文/代码区保持清晰实色可读。
3. **系统「设置」与「控制中心」原生级透明度/光效/Dock 入口（`lib/settingsIntegration.js` + `prefs.js`）**
   - **右上角控制中心（Quick Settings）内置实时通透度滑块**；
   - **系统「设置」（`gnome-control-center`）标题栏内嵌 `✨ 液态玻璃 · 透明度与光效` 胶囊入口**，直达 **5 分页图形化设置中心**（透明度与光效 / macOS Dock 栏 / 苹果官方壁纸 / macOS 窗口动画 / 组件与圆角）；
   - **应用启动器与 Dock 固定 `液态玻璃与光效设置` 图标**。
4. **Apple 官方 macOS 4K 壁纸库（内置 14 张日夜全系列）**
   - 内置 Tahoe / Sonoma / Ventura / Monterey / Big Sur 全系 14 张 Apple 官方 4K 壁纸，自动注册进 **系统「设置 -> 外观」** 与 **AGlassDesk 设置中心「苹果官方壁纸」缩略图画廊**。
5. **macOS 27 左侧五合一系统状态液态玻璃小组件墙（`lib/desktopWidgets.js`）**
   - 直读内核遥测（每 2 秒无感刷新，零子进程开销），支持双列 Bento 瀑布流与单列切换：① 时钟与连续运行时长、② CPU 负载/实时 GHz 主频/内存/电池功率、③ 系统盘与挂载分区容量、④ CPU/NVMe/Wi-Fi 温控与系统负载 2×2 矩阵、⑤ 物理网卡实时上下行网速。
6. **中文输入法（IBus）候选词框高可读磨砂液态玻璃 & macOS 神奇灯（Genie）窗口开合动画**
   - 22px 四通道高斯磨砂输入法候选框，彻底解决打字透明叠字；
   - 逐像素解析 GLSL S 形曲面漏斗神奇灯（`macos-genie`）关闭与最小化吸入底部 Dock 图标。

---

## 源码开发与打包命令

```bash
cd buildspace

# 1. 运行 6 阶段沙箱隔离自测与无头 GNOME Shell 46 实机 GPU 截图验收
./tests/self-test.sh
./tests/shot.sh dark    # 生成深色桌面、窗口玻璃、神奇灯与 4 组 Dock 特性实机截图至 .shots/dark/
./tests/shot.sh light   # 生成浅色石英模式实机渲染图至 .shots/light/
./tests/shot.sh grid    # LBX 网格背景零模糊边缘折射校准图至 .shots/grid/

# 2. 构建 Ubuntu 24.04 一键安装 .deb 发布包（输出至 ../buildspace-release/）
./scripts/build-deb.sh

# 3. 源码直接部署到当前桌面（保留初始备份与当前壁纸）
./scripts/apply.sh --no-backup --skip-wallpaper
```

---

## 版本号规范（Semantic Versioning）

本项目自 **`1.2.0`** 起严格遵循以下版本号递增规则（记录于 [`buildspace/VERSION`](buildspace/VERSION)）：
- **末尾数字（Patch，`1.2.x`）**：小改动、样式微调或 Bug 修复时 `+1`；
- **中间数字（Minor，`1.x.0`）**：新增功能或交互特性升级时 `+1`（末尾归零）；
- **开头数字（Major，`x.0.0`）**：**仅在项目作者明确指示开头数字加一时才 `+1`**。

完整架构与 LBX 液态玻璃验收记录见 [资料与说明/AGlassDesk使用与架构说明.md](资料与说明/AGlassDesk使用与架构说明.md)。
