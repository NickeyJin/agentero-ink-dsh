# Agentero PDF Ink

在 DeepSeek Harness 里阅读 Agentero 文献时，用数位板或鼠标直接写批注、画重点、擦改，并把**原有高亮 + 手写墨迹**导出成兼容性最好的扫描件式 PDF。

本仓库是可直接在 DSH 插件页安装的**独立增强插件**：它自带 Agentero 宿主、文献库、笔记和 PDF 阅读器，**不需要另装原 `agentero-dsh` 插件**；如果原来装有原版 Agentero 插件，启用本插件时请把原版开关关掉，避免重复注册。

当前版本：`0.3.0-ink.8` · 适用 DSH：`^0.3.0-rc.2`（推荐 DSH 0.3.x）· 主要平台：Windows（代码基于 Web/Node，理论支持其他 DSH 平台）

> **第一次使用？直接看 [图文操作说明](docs/INSTALL.md)：在 DSH「插件 → 添加插件」里粘贴本仓库地址即可。**

## 能做什么

- **手写批注**：支持压感数位板（`pointerType = pen`，压力映射笔宽）和鼠标；6 种颜色、细/中/粗三档、每篇论文独立保存。
- **整笔橡皮**：橡皮划过整条笔迹即删除，可撤销；三档粗细细/中/粗分别对应约 10 / 18 / 28 px 的擦除半径。
- **撤销 / 重做与笔侧键**：`Ctrl+Z`、`Ctrl+Y`、`Ctrl+Shift+Z`（macOS 用 `Cmd`）；笔侧键可映射 `Ctrl+Alt+Shift+E` 切画笔/橡皮、`Ctrl+Alt+Shift+H` 开关手写模式。所有快捷键在聊天框、笔记、搜索框等输入区域都不会抢占。
- **数位板画画平移**：阅读模式下按住**空格**，用数位笔或鼠标左键拖动画布，像常见 PDF 阅读器的手型工具一样；有 `grab` / `grabbing` 光标。先按空格再把笔移入 PDF 也可以。手写模式下不触发。
- **平滑缩放**：`Ctrl/Cmd + 滚轮` 以鼠标位置为锚点平滑缩放，每格约 10%，支持触控板连续缩放；底部滑块范围提高到 **50%–500%**。不按 Ctrl 的滚轮仍正常滚动页面。
- **行得稳的线宽**：每笔按页面宽度比例保存，在 113%、300% 或 500% 下书写、之后换任意缩放查看，屏幕和导出的相对粗细一致。
- **高清扫描件式导出**：点击顶部「导出 PDF」，把当前论文的**高亮 + 手写墨迹**合成到页面图上，以 **300 DPI** 扫描件式 PDF 保存到 `下载` 文件夹（Windows 通常是 `C:\Users\<你>\Downloads`）。文字/线稿页用无损 PNG，整页照片页才在明显更小时用高质量 JPEG（quality 92）。同名不覆盖，自动加 ` (2)`。
- **原有阅读能力保留**：Agentero 文献库、论文笔记、PDF 目录/参考文献/图表/批注、原文/译文/对照、全文与划词翻译、引用、区域裁剪等上游 0.3.0 功能都在。

## 安装（30 秒版）

1. 打开 DeepSeek Harness → 左侧 **插件**。
2. 点 **添加插件**，输入框粘贴本仓库地址：

   ```text
   https://github.com/NickeyJin/agentero-ink-dsh
   ```

   安装源保留默认的「中国大陆镜像源」即可，点 **安装**。
3. 等待安装完成（会下载约 130 个运行依赖，首次通常需要十几秒到一分钟；插件本身已内置四个子包）。
4. **完全退出并重启 DSH**。再次进入插件页，确认 **「Agentero PDF Ink 手写批注」** 已打开；如果你以前装过原版 **agentero-dsh**，把它的开关 **关掉**（两个不要同时开）。
5. 启动后到 **设置 → Agentero** 配置知识库和 Agentero CLI（[设置说明](docs/SETTINGS.md)），再从右侧 **文献** 打开一篇 PDF 就能用了。

更详细的安装/卸载/更新步骤见 [docs/INSTALL.md](docs/INSTALL.md)。升级到新版本时请先备份知识库（笔记和墨迹在知识库目录里，不在插件包里）。

## 第一次配置

插件安装后先到 **设置**（左下角齿轮）→ 左侧 **Agentero**：

- **已有 Agentero 知识库**（推荐老用户）：关闭「默认跟随当前会话工作区」，在「备用默认知识库目录」点「选择目录」选你现有的 Vault（例如 `D:\MyVault`），点「应用」。看到「当前工作区知识库：…」即可。
- **没有知识库**：保持「默认跟随当前会话工作区」开启；也可用「新建知识库」直接建一个。
- **Agentero CLI**：默认命令是 `agentero`（要求 ≥ 0.18，推荐 0.20.3+）。如果显示「未找到」，点页面上的「安装/更新」，或在输入框填 `agentero.exe` 的完整路径后点「保存」。
- **论文翻译**（可选）：引擎默认自动（优先 Harness 当前模型；没配时用内置免费翻译）。可在该页选择免费引擎或配置 OpenAI 兼容接口 / DeepSeek Harness / API Key 等。

完整字段解释与截图说明在 [docs/SETTINGS.md](docs/SETTINGS.md)。

## 怎么用（简版）

1. 在某个会话工作区里，点击 **打开右侧边栏** → 顶部 **文献** → 点一篇论文标题打开 PDF。
2. **手写**：点 PDF 顶部工具栏的手写图标（或按 `Ctrl+Alt+Shift+H` / 映射了它的笔侧键）。工具条出现：画笔/橡皮、6 色、三档粗细、撤销/重做、保存状态。手写时再按 `E` 快捷键或 `Ctrl+Alt+Shift+E` 在画笔和橡皮间切换。
3. **移动画布**：退出手写后，按住空格，用鼠标左键或数位笔在页面上拖动（先按空格再移入页面也可以）。不按空格时笔仍可用于选字/高亮。
4. **缩放**：`Ctrl + 滚轮` 平滑放大/缩小；最大值 500%。底部工具条也有缩放滑块和页数跳转。
5. **导出**：点顶部 **导出 PDF**，右上角会显示保存的完整路径（例如 `C:\Users\你\Downloads\论文名-annotated.pdf`）。
6. 笔迹在你落笔后自动保存到知识库中该论文的 `marks/ink.json`，切换页面/重开文档后会重新出现。

完整手势、快捷键表和导出原理见 [docs/USAGE.md](docs/USAGE.md)。

## 导出说明与限制

- 导出结果是**一页一张图的扫描件式 PDF**：任何支持 PDF 的阅读器都能打开，但文字**不可搜索/复制**，体积通常比原 PDF 大（普通 12 页论文 300 DPI 约 14–15 MB）。
- 只导出 **高亮 + 手写墨迹**。批注气泡文字、译文层、摘录卡片不会进入导出文件；原 PDF、笔记、注释和知识库文件都不会被导出修改。
- 最后约 0.4 秒内落笔后立刻强关窗口可能来不及保存；多点同时书写不支持；手写途中缩放会取消尚未抬笔的半笔。
- 导出的文字页为无损 PNG；含整页照片的页面可能用 JPEG 92，若压缩收益不到 30% 会自动回退 PNG。想自行调 DPI 或阈值可改源码 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 插件页安装卡住或 GitHub 连不上 | 确认电脑能打开 GitHub（需要代理时先开代理，再重启 DSH）；稍后重试。安装日志会显示具体下载错误。 |
| 插件安装后显示「需要重启」 | 完全退出 DSH 再打开；如果仍显示旧界面，检查是否还同时开着原版 `agentero-dsh`。 |
| 右侧文献库空白 / 没有知识库 | 设置 → Agentero → 选择已有 Vault 或新建知识库，点「应用」。 |
| 打开文献库提示 CLI 不可用/版本过旧 | 设置 → Agentero → 填入 Agentero CLI 路径或点「安装/更新」。 |
| 手写按钮/快捷键无反应 | 确认焦点在 PDF 阅读器；聊天输入框、笔记编辑器内不会响应。按 `H` 需要鼠标在 PDF 面板上。 |
| 数位板不能按住空格拖动 | 确认已退出手写模式；可用笔侧键 `H` 收起工具条。 |

更多见 [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)。

## 文档索引

- [docs/INSTALL.md](docs/INSTALL.md) — DSH 插件页安装、重启、升级、卸载与迁移
- [docs/SETTINGS.md](docs/SETTINGS.md) — 知识库、Agentero CLI、翻译等设置逐项说明
- [docs/USAGE.md](docs/USAGE.md) — 手写、橡皮、快捷键、数位板移动、缩放、导出
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) — 常见问题与日志排查
- [CHANGELOG.md](CHANGELOG.md) — 版本变化
- [NOTICE.md](NOTICE.md) — 上游来源与许可说明
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 源码、构建、打包与上游同步

## 数据、隐私与兼容性

- 插件在本机运行，**没有自建服务器、不上传你的论文/笔记/手写内容**。网络访问只来自 Agentero CLI/翻译/AI 模型等你本来就配置的服务。
- 笔记、PDF、高亮 `annotations.json`、手写 `ink.json` 全部位于你选择的 Agentero **Vault** 目录内；导出只写到系统「下载」文件夹。
- 支持 DSH `^0.3.0-rc.2`；要求 Node `>=24.9.0`（DSH 自带运行时满足）。本版本主要在 Windows 11 + DSH 0.3.0-rc.2 + Agentero CLI 0.19.2 环境完整验收。
- 这是基于上游 `poco-ai/agentero-dsh-plugin` v0.3.0 的独立分叉，上游更新**不会自动覆盖**本插件；需要同步时由维护者合并后发布新版本。详见 [NOTICE.md](NOTICE.md) 与 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

## 来源与致谢

基于 **Agentero** 与 [poco-ai/agentero-dsh-plugin](https://github.com/poco-ai/agentero-dsh-plugin)（基线 `v0.3.0` / `5ce5524`）修改而来。感谢上游作者及 Agentero 社区。手写、橡皮、快捷键、平滑缩放、空格数位板平移、300 DPI 自适应导出与安装说明为本分叉新增/改造部分。

发布维护：NickeyJin。问题反馈可在本仓库 [Issues](https://github.com/NickeyJin/agentero-ink-dsh/issues) 留言。
