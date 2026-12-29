# AGlassDesk 2.0：macOS 27 Golden Gate × LBX Liquid Glass 1.0 架构与验收说明

## 一、整体架构与组件覆盖清单

针对 **Ubuntu 24.04.5 LTS（GNOME Shell 46.0 / Wayland / Intel 核显）**，本项目以原生 GNOME Shell 46 扩展 + MacTahoe 深浅色主题实现了全桌面液态玻璃化：

| 桌面区域 | 渲染方式与材质档位 | 关键视觉特征 |
| :--- | :--- | :--- |
| **顶部菜单栏** (`Main.panel`) | GLSL 光学采样（柔和阅读层覆写） | 苹果左上角标、轻柔模糊通透底色、药丸悬停高光、支持切换悬浮胶囊形态 |
| **底部常驻悬浮 Dock** (`dash._background`) | GLSL Ultra 全光学透镜折射 | 24px 大圆角胶囊、明显边缘弧面折射、1px 镜面内亮边、鼠标随动高光 |
| **快捷控制中心** (`QuickSettings`) | GLSL Ultra 全光学透镜 + 苹果蓝内层胶囊 | 统一半透明胶囊内嵌 `#0A84FF` / `#007AFF` 圆形发光图标徽章、苹果蓝圆润滑块、127° 斜向玻璃光泽 |
| **日历与通知中心** (`DateMenu`) | GLSL Ultra 光学透镜 + 阅读稳定中心 | 外缘弯曲折射、中心文字零畸变、苹果蓝今日高亮圆徽章 |
| **全局下拉菜单 / 右键菜单 / 模态弹窗 / 应用文件夹** | `SurfaceManager` 动态监听自动挂载 GLSL 透镜 | 顶栏菜单、Dock 右键菜单、关机弹窗、Launchpad 文件夹弹窗全部具备真实边缘折射 |
| **OSD / 通知横幅 / Alt+Tab 切换器** | GLSL 光学透镜 | 系统音量亮度提示与横幅通知统一液态玻璃材质 |
| **活动概览与 Launchpad 应用网格** | `BackgroundManager` 独立彩透壁纸 `Shell.BlurEffect` | 彻底解决 GNOME 隐藏 `window_group` 导致的灰底问题，呈现苹果 Launchpad 全屏鲜艳模糊壁纸 + 胶囊搜索框 |
| **macOS 27 桌面液态玻璃小组件** | 挂载于 `_backgroundGroup` 的双 GLSL 透镜卡片 + 克隆防递归保护 | 左上角「时钟日期」与「CPU/内存/电源状态」实时折射玻璃卡片，普通窗口自然覆盖其上，可一键开关 |
| **GTK3 / GTK4 / Libadwaita 应用窗口** | `MacTahoe-Dark` / `MacTahoe-Light` 原生 CSS 材质 | 右上角交通灯按钮、半透明侧边栏、深浅色一键同步 |

---

## 二、关键技术突破

1. **解决 Mutter 局部重绘裁剪导致玻璃变黑（`lib/backdropClone.js`）**
   - 直接将 `global.window_group` 塞入 `Clutter.LayerNode` 时，Mutter 会按当前屏幕局部脏区（damage clip）裁剪窗口组，导致弹窗开合后顶栏离屏纹理只剩透明空像素（显示成死黑）。
   - 改为通过透明 `Clutter.Clone` 克隆 `global.window_group` 作为离屏采样源（Clutter 对克隆绘制永不施加视口脏区裁剪），并在 `LiquidGlassEffect` 首行拦截 `actor.is_in_clone_paint()` 杜绝桌面小组件自采样递归。
2. **遵循 `lbx-liquid-glass` 1.0 光学规范（`shaders/liquid-glass.glsl`）**
   - 采用圆角矩形 SDF 内距 $d$，对边宽 $w$ 计算 $x = \text{clamp}(1 - d/w, 0, 1)$ 与圆弧权重 $1 - \sqrt{1 - x^2}$，中心区域完全平直不扭曲正文，外缘产生真实透镜弯曲；最大位移严格限制在控件短边的 `0.44×` 以内。
   - 采用 12 点黄金角（`2.399963 rad`）螺旋柔化 + 3 点光谱 RGB 微分离 + 轻度饱和度提升 + `127°` 斜向玻璃光泽 + `118px` 固定物理半径指针跟随高光；鼠标静止时零定时器、零持续重绘。
3. **复刻 macOS 27 Golden Gate「通透度 / 磨砂感」总滑块与三档回退**
   - 提供 `glass-clarity`（`0.0` 重度磨砂高对比阅读 ↔ `1.0` 清透强折射水晶透镜）实时总滑块。
   - 提供 `Ultra`（`dynamic`）、`Standard`（`eco` 省电）、`Lite`（高对比实色底）三档渲染，并监听 `org.gnome.desktop.a11y.interface` 的 `high-contrast` 自动无损切至 `Lite`。

---

## 三、LBX Liquid Glass 1.0 验收记录

- **实测环境**：Ubuntu 24.04.5 LTS · GNOME Shell 46.0 (Wayland) · Intel Graphics (`8086:b080` / Mesa) · 1920×1080 实机无头合成器渲染 + 离线 WebGL 2 样板实验室（`buildspace/web-glass-lab/index.html`）。

| 检查项 | 测试步骤与实际结果 | 状态 |
| :--- | :--- | :--- |
| **首次使用（离线 Web 样板）** | 运行 `create_lab.py` 生成 `buildspace/web-glass-lab/index.html`，纯本地离线零外部请求可直接浏览器打开；重复生成拒绝覆盖。 | 已验证通过 |
| **真实折射（网格校准）** | 执行 `./tests/shot.sh grid`：切换无隐私几何网格背景，`blur-radius=0`、`refraction-strength=1.20`。实拍截图确认桌面小组件、控制中心与 Dock 外缘网格线随圆角明显弯曲并伴随微量色散，卡片中心网格平直、所有文字零变形。 | 已验证通过 |
| **运动与静止零重绘** | `stage` 仅在 `Clutter.EventType.MOTION` 发生且光标处于控件外扩 `42px` 内时更新局部高光并请求单次重绘，事件原样 `EVENT_PROPAGATE` 透传；静止时无动画循环或逐帧定时器，移出控件后权重归零无残留。 | 已验证通过 |
| **控件与交互** | 控制中心开关、苹果蓝滑块、日历、全局弹出菜单、GTK4 `prefs.js` 全部滑条与预设下拉框数值双向同步；窗口按钮保留右上角，底部常驻悬浮 Dock 点击正常。 | 已验证通过 |
| **明暗外观与可读性** | `./tests/shot.sh dark` 与 `./tests/shot.sh light` 实拍验证深色暗夜水晶（蓝宝石灰底 + 白字）与浅色冰透石英（石英白底 + 深蓝黑字 `#101E3A`）两套主题对比度清晰，无横向溢出或裁切。 | 已验证通过 |
| **回退与无障碍偏好** | 支持手动切换 `Ultra` / `Standard` / `Lite`；开启系统 `high-contrast` 时自动切换 `Lite` 实色底（关闭折射/色散/模糊，保留圆角轮廓、主题与全部读数）。 | 已验证通过 |
| **资源生命周期** | 沙箱测试反复开关扩展、切换明暗与分辨率，离屏纹理按 `1.25×` 容量复用，`disable()` 时完整释放全部信号、克隆源、计时器与样式表，无重复绑定。 | 已验证通过 |
| **真实物理屏幕最终会话** | Wayland 下当前用户会话自 `15:18` 起尚未注销重登，已将最新版扩展与主题完整部署至用户目录并写入自动启用列表，待用户**注销重登或重启一次**即可在物理屏幕完成最终目视验收。 | 待用户重登激活 |

---

## 四、常用命令速查

```bash
cd /home/lbx/LBXWorkSpace/AGlassDesk/buildspace

# 打开图形化设置窗口（含 macOS 27 通透度总滑块、预设、分区开关）
./scripts/toggle-glass.sh prefs

# 一键切换深色 / 浅色液态玻璃
./scripts/switch-mode.sh toggle

# 命令行直接调节 macOS 27 通透度 (0.0 磨砂 ~ 1.0 清透水晶)
./scripts/toggle-glass.sh clarity 0.75

# 开关桌面左侧时钟与系统状态玻璃小组件
./scripts/toggle-glass.sh widgets toggle

# 切换渲染档位 (ultra / standard / lite)
./scripts/toggle-glass.sh ultra
./scripts/toggle-glass.sh standard

# 查看当前真实渲染档位与光学参数
./scripts/toggle-glass.sh status

# 一键无损还原回原生 Ubuntu 24.04 桌面
./scripts/restore.sh          # 附加 --purge 可同时移除已安装主题与扩展文件
```
