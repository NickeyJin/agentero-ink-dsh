# 来源、署名与许可说明

## 上游来源

本插件是 **Agentero PDF Ink**，是在以下开源项目基础上修改的独立分叉：

- Agentero：<https://github.com/poco-ai/Agentero>
- `poco-ai/agentero-dsh-plugin`：<https://github.com/poco-ai/agentero-dsh-plugin>
  - 本分叉初始基线为 `v0.2.0`（commit `446cfc9`）；
  - 2026-12-15 合并同步到上游 `main` 的 v0.3.0 基线（commit `5ce5524`）。

上游 `agentero-dsh-plugin` 仓库在同步时**没有附带 LICENSE 文件**（GitHub 上显示无许可证）；`poco-ai/Agentero` 为 MIT 许可。本分发版保留了上游的版权与来源标识，并未把上游代码声明为本仓库作者的独有财产。

## 本分叉的主要改动

- 独立 bundle 身份与可分发包装（`agentero-ink-dsh*` 命名、自带宿主/文献库/笔记/PDF）。
- PDF 手写墨迹层（压感数位板/鼠标、归一化坐标、页面比例线宽 `widthNorm`）。
- 整笔橡皮、分档擦除半径、撤销/重做。
- 键盘/笔侧键快捷键（撤销/重做、切换画笔/橡皮、开关手写）。
- 平滑 `Ctrl/Cmd + 滚轮` 缩放与 50%–500% 缩放范围。
- 阅读模式空格拖动画布支持数位笔、可输入控件保护与先按空格后进入的接管。
- 扫描件式 PDF 导出：300 DPI、无损 PNG/自适应 JPEG 92、优先保证文字页无损；导出前 flush 墨迹队列。
- 本仓库的 README、安装引导、设置说明、使用说明等文档。

## 许可提示（重要）

- 因为上游插件没有明确许可证，本分发仓库**没有单方面为整个衍生作品指定新的许可证**。原上游部分的权利仍归其作者；本分叉新增部分由相应贡献者编写。
- 如果你是上游权利人，或对公开再分发有合规要求，请在合并/公开使用前确认上游许可与署名方式；如上游后续添加 LICENSE，本仓库应相应更新。
- 本插件仅用于个人学习/科研辅助；你能安装和本地使用不代表原作者授予你任何超出适用法律与上游许可的权利。

## 第三方组件

安装时 DSH/pnpm 会从 npm 下载本插件声明的依赖（包括 `@embedpdf/pdfium`、`pdf-lib`、`jpeg-js`、`fflate`、`yaml` 等的传递依赖）。它们各自遵循自己的许可证；本仓库打包的 `vendor/*.tgz` 仅包含本插件四个包的代码，不包含这些第三方依赖源码。其中上游 `packages/pdf`/`packages/host` 随包保留了 `MOTIF-LICENSE.txt` 等原有许可声明。

## 名称与商标

“Agentero”“DeepSeek Harness”“DeepSeek”等名称归其各自权利人所有。本插件是社区增强分叉，并非上游官方发布；若需要官方支持请使用上游原版插件。
