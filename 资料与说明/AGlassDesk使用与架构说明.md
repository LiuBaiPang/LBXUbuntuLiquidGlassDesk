# AGlassDesk：Ubuntu 24.04（GNOME 46）苹果液态玻璃桌面使用与架构说明

> 本文档对应工作区 `buildspace/` 中的完整构建成果。当前所有资产、自研扩展与运维脚本均已在 `buildspace/` 内构建并通过 11/11 项全自动隔离自测（含无头 GNOME Shell 46.0 实机 GPU 着色器渲染测试），**尚未修改你的真实系统桌面**，等待你确认后再决定是否应用。

---

## 一、设计目标与已落实的偏好

| 维度 | 配置方案 |
| :--- | :--- |
| **目标系统** | Ubuntu 24.04.5 LTS · GNOME Shell 46.0 · Wayland · Intel 核显 |
| **视觉路线** | **方案 B**：`MacTahoe` GTK3/GTK4/Libadwaita/Shell 主题 + 图标/指针/壁纸 + **自研 GNOME 46 原生 GLSL 液态玻璃折射扩展** |
| **明暗风格** | **深色暗夜玻璃 + 浅色冰透玻璃**双套完整构建，默认启用深色，支持一条命令无缝切换 |
| **窗口按钮** | **保留右上角**（`:minimize,maximize,close`），且 MacTahoe 主题编译时启用了 `--right` 适配 |
| **底部 Dock** | **底部悬浮居中胶囊 + 常驻显示**（不自动隐藏），复用 Ubuntu 原生 `ubuntu-dock`，无冲突 |
| **权限与安全** | **全程零 `sudo`**，全部部署在当前用户目录；应用前自动备份完整 `dconf` 与 `gtk-4.0`，支持一键无损还原 |

---

## 二、为什么自研 GNOME 46 液态玻璃扩展？

开源社区中部分热门 GNOME 液态玻璃扩展（如 `ryohsuke1231/liquid-glass`）依赖 GNOME 49+ 新 API，在 Ubuntu 24.04 的 GNOME Shell 46 上无法运行甚至会崩溃。

`aglassdesk@aglassdesk.local` 是**专门面向 GNOME Shell 46.0（Clutter-14 / Cogl-14 / Mutter-14）编写的原生 ESM 扩展**，核心特点：

1. **实时帧缓冲捕获（零依赖环、无滞后帧）**
   - 在 `Clutter.Effect.vfunc_paint_node` 中捕获当前玻璃表面正后方的屏幕像素（包含动态壁纸及滑过其下方的普通应用窗口），并自动扩展外圈采样边带（Padding Halo），避免边缘折射拉扯穿帮。
   - 使用 Mutter 46 原生 `Cogl.blit_framebuffer` 写入复用离屏纹理，再通过 `Clutter.PipelineNode` 绘制液态玻璃，完全规避 Cogl 帧缓冲依赖环断言与一帧延迟问题。
   - 直接挂载到 `Main.panel`、Ubuntu Dock `dash._background`、`quickSettings.menu.box`、`dateMenu.menu.box` 与 OSD 浮窗，**不向 `St.BoxLayout` 强插子控件**，不会破坏原生布局间距或点击命中。

2. **物理光学 GLSL 片段着色器（`shaders/liquid-glass.glsl`）**
   - **Snell 折射（IOR = 1.48）**：沿玻璃圆角斜边构建凸面超椭圆曲率高度场，模拟光线经过弯曲玻璃边缘时的真实偏移，同时在玻璃中心区域施加细腻的微凸透镜放大感。
   - **RGB 边缘色散**：仅在玻璃弯曲斜边区域按红/绿/蓝波长分离采样，中心文字区域保持锐利不重影。
   - **13 采样双环柔焦模糊**：黄金角度分布采样消除网格条纹，兼顾通透质感与文字清晰度。
   - **菲涅尔边缘高光 + 定向镜面眩光**：主光源（左上方）与对角内反射高光共同勾勒玻璃轮廓。
   - **边缘彩光溢散（Caustics）**：提取玻璃边缘下方的鲜艳色彩，在轮廓边缘产生柔和彩光折射。
   - **自适配深/浅色玻璃着色与纵深阴影**：自动跟随系统明暗或用户设定，保证白字/黑字可读性。

3. **内置 Shell 主题接管（无需安装 `User Themes` 扩展）**
   - `lib/themeManager.js` 直接通过 `St.ThemeContext` 加载 `MacTahoe-Dark` / `MacTahoe-Light` 的 `gnome-shell.css`，并叠加 `styles/aglass-dark.css` / `styles/aglass-light.css` 透明覆层。
   - 当关闭扩展或执行还原时，自动恢复为原生 Ubuntu `Yaru` 样式表。

4. **原生 GTK4 / Libadwaita 实时调参界面（`prefs.js`）**
   - 内置 4 套预设：`Tahoe Dark Glass`、`Tahoe Light Ice`、`Clear Crystal`、`Subtle Frost`。
   - 支持 **9 个光学物理滑块**（折射强度、斜边宽度、柔焦半径、RGB 色散、菲涅尔高光、镜面眩光、边缘彩光、着色浓度、纵深阴影）实时预览。
   - 支持按组件单独开关（顶栏、Dock、控制中心、日历通知、OSD、概览模糊）以及 **顶栏贴顶 / 悬浮胶囊切换**、**Dynamic 实时 / Eco 省电模式切换**。

---

## 三、应用、切换与还原操作手册

> 以下路径假设你在 `/home/lbx/LBXWorkSpace/AGlassDesk/buildspace` 目录下执行。

### 1. 首次应用到当前桌面

先预演一遍确认无误：

```bash
./scripts/apply.sh --dry-run
```

确认后正式应用（默认深色暗夜玻璃；如想保留自己现在的壁纸，可加 `--skip-wallpaper`）：

```bash
./scripts/apply.sh
# 或保留当前壁纸：
./scripts/apply.sh --skip-wallpaper
```

> **Wayland 首次生效提示**：
> `apply.sh` 执行后，主题、图标、窗口按钮、Dock 位置和 GTK4 样式会立即生效；但 GNOME Shell 在 Wayland 会话下首次识别刚安装到 `~/.local/share/gnome-shell/extensions/` 的**全新扩展**，需要 **注销并重新登录一次**。重新登录后 `aglassdesk@aglassdesk.local` 会自动启用，此后所有开关、调参、明暗切换全部实时生效，无需再注销。

### 2. 日常切换与调参

```bash
# 一键切换深色暗夜玻璃 <-> 浅色冰透玻璃（同步切 GTK3/GTK4/Shell/图标/指针/壁纸/着色器预设）
./scripts/switch-mode.sh toggle
./scripts/switch-mode.sh dark
./scripts/switch-mode.sh light

# 打开图形化实时调参面板（GTK4 / Libadwaita）
./scripts/toggle-glass.sh prefs

# 一键暂停 / 恢复液态玻璃效果（实时，不注销）
./scripts/toggle-glass.sh toggle
./scripts/toggle-glass.sh off
./scripts/toggle-glass.sh on

# 性能模式切换（插电用 dynamic，笔记本不插电续航优先可切 eco）
./scripts/toggle-glass.sh dynamic
./scripts/toggle-glass.sh eco

# 套用光学预设
./scripts/toggle-glass.sh preset clear-crystal   # 高通透强折射水晶
./scripts/toggle-glass.sh preset subtle-frost    # 低功耗细腻柔光
./scripts/toggle-glass.sh status                 # 查看当前参数
```

### 3. 一键无损还原

`apply.sh` 每次运行前都会自动把原桌面配置完整备份到 `~/.local/share/aglassdesk/backups/<时间戳>/`（并更新 `latest` 软链）。

随时可通过一条命令完全回到原生 Ubuntu 24.04 桌面：

```bash
# 仅还原桌面配置（保留已安装的主题与扩展文件，方便以后再启用）
./scripts/restore.sh

# 彻底还原配置 + 删除用户目录下安装的 MacTahoe 主题、图标、光标、壁纸与扩展
./scripts/restore.sh --purge
```

---

## 四、自测结果记录

执行 `./tests/self-test.sh` 的全量隔离自测结果（**11 passed, 0 failed**）：

1. **主题与资产校验**：`MacTahoe-Dark` / `MacTahoe-Light`（GNOME Shell 46 + GTK3 + GTK4 + `--blur` + `--right`）、图标、指针与壁纸均存在且编译干净（无残留未编译 SCSS 变量）。
2. **脚本静态检查与预演**：全部脚本通过 `bash -n`，`apply.sh --dry-run` 零副作用通过。
3. **Schema 与 GLSL 一致性**：`glib-compile-schemas --strict` 通过；28 个 GLSL uniform 变量、26 个 GSettings 键、4 套预设 100% 一致。
4. **全隔离沙箱全流程回归**：在临时沙箱 `HOME` + 隔离 D-Bus 中完整跑通 `apply -> switch-mode light/dark -> toggle-glass eco/dynamic/preset/off/on -> restore --purge`。
5. **无头 GNOME Shell 46.0 实机 GPU 渲染验证**：在隔离无头 Wayland GNOME Shell 46.0（1280×720 虚拟显示器 + 本机 Intel Mesa 驱动）中实际加载并激活 `aglassdesk@aglassdesk.local`（`state=ACTIVE`、`error=''`），实时编译 `liquid-glass.glsl` 并完成多组件首帧 GPU 绘制，动态切换深/浅色、悬浮顶栏、Eco/Dynamic 模式、开关扩展全程零错误。
6. **GTK4 设置面板验证**：`prefs.js` 在无头 Wayland 会话下正常拉起无异常。

---

## 五、常见问题与排查

- **Q1：应用后没立刻看到液态折射？**
  - 首次安装全新 GNOME 扩展在 Wayland 下需注销重新登录一次；登录后运行 `./scripts/toggle-glass.sh status` 或 `gnome-extensions info aglassdesk@aglassdesk.local` 应显示 `State: ACTIVE`。
- **Q2：部分第三方软件（如 Chrome / Electron 应用）窗口内部不是全透明液态玻璃？**
  - GNOME Shell 的合成器着色器主要作用于 Shell 原生界面（顶栏、Dock、快捷控制中心、日历通知、OSD、概览），GTK3/GTK4/Libadwaita 应用会套用 MacTahoe 半透明模糊主题；Chrome/VS Code 等第三方应用可按需在其自身外观设置中开启透明/跟随系统深浅色。
- **Q3：如何调整顶栏为“悬浮胶囊”样式？**
  - 运行 `./scripts/toggle-glass.sh prefs`，切到“应用区域与圆角”分页，打开 **顶部状态栏悬浮胶囊样式** 开关即可实时生效。
- **Q4：笔记本不插电时想更省电？**
  - 执行 `./scripts/toggle-glass.sh eco` 切换到省电模式，或 `./scripts/toggle-glass.sh off` 临时一键暂停着色器。
