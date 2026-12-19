# OpenCode Go 额度悬浮球与电池组件

OpenCode Desktop 的本地 GUI 插件（`opencode-go-usage-pin`）+ 可交互的 UI 预览。当前版本 **1.6.13**，适配 GUI plugin contract `1.20`（实测 OpenCode Desktop 2.6.3）。

## 功能

- **首页悬浮球**：右下角 35px 玻璃球，球内液体高度 = 三个窗口中剩余的**最小值**（5 小时 / 每周 / 每月），按额度变色——绿色 ≥ 50%、黄色 ≥ 20%、红色 < 20%。
  - 默认只显示球体，不显示文字；悬停时在球正上方居中淡入 `5h ｜ 97%` 徽标（短标签随最低窗口变化，如 `周 ｜ 53%`）。
  - 点击后从球心向四周弹性展开面板（0.32s，约 5% 回弹，水波纹同色扩散）；移出即收起。
  - 展开面板仍逐行显示三个窗口各自的数字，底部只保留刷新按钮。
  - 仅在首页（非会话、非草稿页）显示。
- **会话顶部电池胶囊**：双色实心竖向电池（8.2×16，与上下文 16px 图标同高）+ 百分比，显示三者中最低的窗口。
  - 位于会话右上角上下文组件左侧。
  - 悬停出现与相邻按钮一致的圆角背景（`surface-hover` / `surface-press`，浅色与深色主题由宿主解析）。
  - 原生多行 tooltip，每行用全角 `｜` 分隔、`｜` 垂直对齐，`D/M HH:mm ↻` 为重置时间，例如 `5h ｜ 70% ｜ 19/12 12:00 ↻`。
  - 点击打开完整额度详情弹框。
- **数据**：统一读取 `GET /api/experimental/usage/limits?location[directory]=<目录>`，`gui/usage.js` 的 `derive()` 是唯一取整/阈值来源；每 60 秒自动刷新，并在会话执行成功、账号切换等事件后刷新。

## 目录

```
gui/plugin.toml    # GUI 插件清单（id / version / contract）
gui/init.js        # 首页悬浮球、会话顶部电池胶囊、详情弹框与动画
gui/usage.js       # 接口解析、derive、阈值、格式化与文案
preview/           # 可交互预览页与 SVG 标准资产
package.json       # 包信息与 ./gui-experimental 导出
```

## 安装（本地加载）

1. 将仓库克隆或复制到本机目录。
2. 在 `~/.config/opencode/opencode.jsonc` 的 `plugins` 数组中加入该目录的绝对路径，例如：

   ```jsonc
   "plugins": ["/Users/you/.config/opencode/plugins/opencode-go-usage-pin"]
   ```

3. 在 OpenCode Desktop 的 **设置 → 扩展 → 插件** 中重载插件（文件改动后同样重载），必要时重启应用。

## 预览

直接用浏览器打开 [`preview/preview.html`](preview/preview.html)：

- 支持浅色 / 深色切换、额度滑块（预览中每周为三者最低，显示 `周 xx%`）、悬停电池胶囊查看三行 tooltip、点击悬浮球展开面板。
- URL 参数：`?theme=light|dark&level=97&snap=1&hover=1&orbhover=1&expanded=1`（`snap=1` 关闭动画，`hover=1` 强制显示电池 tooltip，`orbhover=1` 强制显示悬浮球徽标）。
- 重新生成 `preview/svg/` 静态资产：`cd preview && node generate.mjs`。

## 版本

### v1.6.13

- 移除新建会话页（`new-session.composer.after`）的电池胶囊，只保留首页悬浮球与会话顶部电池胶囊。

### v1.6.12

- 显示三个窗口中剩余最小的数字（5 小时 / 每周 / 每月），首页悬浮球与会话顶部电池胶囊保持一致。
- 悬浮球液体与波峰按额度显示绿（≥ 50%）/ 黄（≥ 20%）/ 红（< 20%），点击展开同色水波纹。
- 悬浮球 35px，贴靠首页内容区右下角；徽标在球正上方居中，默认隐藏、悬停显示。
- 展开动画 0.32s 从球心向四周展开（约 5% 回弹）。
- 电池胶囊：更硬朗的 8.2×16 双色实心图标、与 16px 相邻组件上下对齐、悬停圆角背景。
- 悬停 tooltip 极致精炼：每时段一行、全角 `｜` 分隔且跨行对齐，`D/M HH:mm ↻` 重置时间。
