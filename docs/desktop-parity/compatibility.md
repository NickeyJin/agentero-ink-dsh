# CLI 兼容性与共享数据实测

[评估](README.md) · [任务](backlog.md) · [逐条接口](interfaces.md) · [工单](github.md)

**结论**　保留 0.18 作为基础命令目录的兼容下限候选。新增特性逐项探测，不能用 `>= 0.20.3` 判断支持新导出。主线的核心故障分三类，分别是传入越界参数、丢掉 CLI 响应字段和绕过桌面数据协议。单纯升级 CLI 无法解决后两类。

## 1. 环境和验证边界

- macOS arm64，Node 26.14.0，pnpm 11.28.5。插件按锁文件安装，`pnpm typecheck` 和 `pnpm build` 通过。把 PDF 的 TypeScript 入口用 esbuild 打包后，合并运行 **170 个测试，全部通过**。直接用 Node 通配四个 PDF 的 TS 文件会遇到无扩展名模块解析错误，见文末。
- DSH 使用 [@deepseek-ai/dsh 0.2.2-rc.5](https://registry.npmjs.org/@deepseek-ai/dsh/0.2.2-rc.5)，插件开发依赖为 0.2.2-alpha.3，声明范围为 `>=0.2.1-rc.5 <0.3.0`。隔离两个 web profile，分别安装 npm 0.2.0 和本地已构建目录。两次 `--dump-config` 都列出四个子包，Host 均加载、响应 `GET /agentero/api/vault` 并正常卸载。
- [发布资产](https://github.com/poco-ai/Agentero/releases/tag/v0.20.3)中的 `agentero-cli-0.20.3-aarch64-apple-darwin.tar.gz` 通过配套 SHA-256 检查。桌面 main 用 `cargo build --locked -p agentero-cli` 在独立目标目录构建，旁置同一份 PDFium。另测 PATH 上的 0.20.1。每次都创建临时 Vault，使用两个自行生成的 PDF、一个版面索引和一条引文匹配记录。
- 验证覆盖真实 CLI、编译后的 Host 函数、DSH 启动和部分编辑器序列化。未在浏览器逐项点击，未运行 Windows / Linux / 移动端，未实测插件市场安装器、机构登录、在线翻译、真实远端同步或真实学术检索。没有向第三方发送用户论文。未把桌面全部测试或测试样本以外的数据格式视为已通过。

## 2. 版本矩阵

| 能力 | v0.18.0 / v0.19.0 | 0.20.1 和官方 0.20.3 | 桌面 main 构建的 0.20.3 |
|---|---|---|---|
| 证据等级 | 仅比对 Git 标签的 CLI 目录 | 两个二进制均运行 | 独立编译并运行 |
| `paper export --paper / --tag` | 目录已声明 | 目录已声明 | 保留 |
| `--folder / --flat`、`--style`、`--format text` | 目录无 | 目录无，folder 与 style 实测为 usage | 有。文件夹和单篇 APA 返回 1 条，包含 report |
| 书目格式 | bibtex、biblatex、ris | 同左 | 加上 text 的 apa、gbt7714、mla。IEEE、Chicago、CSL-JSON 仍需插件本地生成 |
| `read --max-chars` | 上限 20,000 | 20,000 成功，20,001 起失败 | 同左 |
| `annotation list --kind visual` | 枚举无 visual | 支持 | 支持。插件的 region 需先规范化 |
| 分析与实验 | 两标签均无 analytics、machine、campaign、run、metric 这些命令组 | 有 | 有，仍需授权和执行环境 |

[发布目录](https://github.com/poco-ai/Agentero/blob/v0.20.3/crates/agentero-core/src/ops/cli.json)与 [main 的差异](https://github.com/poco-ai/Agentero/commit/94e067bad)及[命令实现](https://github.com/poco-ai/Agentero/commit/b86270cf1)表明文件夹与文本导出在标签之后才加入。[cli-version.ts](../../packages/host/src/cli-version.ts#L1) 的注释同时误写了新参数的首发时间和 `--paper` 的引入时间。推荐版本函数只定义，运行时的[安装器](../../packages/host/src/cli-install.ts#L489)使用最低版本判断。

建议按可执行文件真实路径、修改时间、大小与版本缓存能力，先取 `paper export --help` 的参数集合，必要时在一次性测试库核对 JSON 返回。清除二进制或换路径后刷新。明确区分基础命令可用、扩展能力可用、插件本地实现、未知和不可用。对真实库不要用有副作用的导入或写入试探能力。

## 3. 可复现的问题

| 编号 | 观察结果与影响 | 定位和最小修复 |
|---|---|---|
| A3 | **源码风险**。工作区未找到父库会触发初始化。无明确 cwd 时按主会话、运行中、更新时间猜测。收到 409 后 scope 改变仍会重发原请求，包括写操作。可能在另一库重放编辑 | [Host 选择库](../../packages/host/src/vault.ts#L159)、[会话回退](../../packages/host/src/index.ts#L2634)、[客户端重发](../../packages/host/src/client/index.ts#L243)。读可重新获取，写操作携带打开文档时的库身份，库变更须中止并保留草稿 |
| A4 | **已复现**。取同一 revision，先写 New Title，再用旧 revision 写 Stale Title。两次 Host 均为 200，第二次覆盖第一条 | [更新逻辑](../../packages/host/src/catalog.ts#L589)拿新版本重放旧 patch。保留基线，只有字段未被对方修改时才合并。已读这种目标状态更新另行处理 |
| A4 | **已复现**。给含 `other: {a: b}` 等价多行嵌套映射及注释的 PAPER.md 添加 score 后，原键变成空字符串，注释消失 | [解析](../../packages/host/src/venue-metrics.ts#L326)和[重写](../../packages/host/src/venue-metrics.ts#L405)只支持部分 YAML。对无法无损修改的文档拒写，迁移到 catalog 后避免再改生成正文 |
| A5 | **源码风险**。普通笔记和论文笔记直接覆盖，目录删除会递归移除。标注以读取、修改、整文件写回为主，临时文件替换也无法阻止最后写入者覆盖 | [笔记](../../packages/host/src/notes-files.ts#L533)、[删除](../../packages/host/src/notes-files.ts#L669)、[标注](../../packages/host/src/marks-store.ts#L724)。保存队列只协调自身 writer。已有 API 优先用 revision，普通文件加内容版本和冲突副本 |
| A6 | **已复现**。发布版拒绝 folder / style，Host 仍能本地导出正确的非空单选与文件夹。相同无作者无年份样本 Beta 的 APA 分别为 `Beta (n.d.).` 和 `Beta (n.d.). Beta.` | [调用及回退](../../packages/host/src/catalog.ts#L314)遇到各种失败都可能重新读取全库再本地生成。仅对已知不支持回退，标记来源，不能掩盖无权限、无匹配或超时。区分缺少报告和确实无警告 |
| A7 | **已复现**。明确传入 `{kind:"paths", paths:[]}`，两篇样本都被导出。当前对话框有 0 条短路，直调 Host 仍可触发 | [组参](../../packages/host/src/catalog.ts#L221)、[本地范围](../../packages/host/src/paper-export.ts#L130)、[UI 保护](../../packages/library/src/client/export-dialog.tsx#L132)。空选择返回 0 或 400，只有明确全库操作能扩大范围，兼容旧全库端点 |
| A8 | **已复现**。`read` 的 6,000 和 20,000 成功，20,001、24,000、60,000 均返回 usage。参考文献缺 sidecar 且无法从 PAPER.md 提取时，正文回退必然失败。工具默认 6,000 正常，用户指定大值才触发 | [正文回退](../../packages/host/src/pdf-citations.ts#L401)、[工具](../../packages/host/src/tools.ts#L459)、[上游限制](https://github.com/poco-ai/Agentero/blob/5e30a37d5/crates/agentero-core/src/ops/cli.json#L169)。分段读取，保留 cursor、截断状态和引用。设置总预算，不能只截前 20,000 字 |
| A9 | **已复现**。CLI 给出 `box:[0.1,0.2,0.5,0.3]` 和 cite。Host 转换后二者消失，面板因缺 bbox 跳过。原始条目非空也会挡住磁盘回退 | [生成](https://github.com/poco-ai/Agentero/blob/5e30a37d5/crates/agentero-core/src/ops/execute/catalog.rs#L150)、[转换](../../packages/host/src/pdf-citations.ts#L61)、[消费](../../packages/pdf/src/client/panels/figures-panel.tsx#L96)。把数组按 x、y、w、h 映射，保留 cite 和 region，检查页基准与归一化 |
| A9 | **已复现**。CLI 在标题不同但已匹配的引文上返回 identifier、paper、match_by。文献库关系结果却为 DOI 空、inVault 为 false。PDF 直接读同一 sidecar 又正确识别了 Beta | [CLI 关系](https://github.com/poco-ai/Agentero/blob/5e30a37d5/crates/agentero-core/src/features/evidence/relations.rs#L25)、[文献库](../../packages/host/src/catalog.ts#L1031)、[PDF](../../packages/host/src/pdf-citations.ts#L306)。优先接受经验证的本库 paper 路径，区分 DOI 和 arXiv，保留 match_by、coverage、cache_state 和翻页信息 |
| A10 | **已复现**。插件测试编辑器载入并保存 `**定义：**中文` 后得到 `\*\*定义：\*\*中文`。化学公式和带别名的双链样本保留 | [插件管线](../../packages/notes/src/client/markdown-kit.ts#L43)与[桌面管线](https://github.com/poco-ai/Agentero/blob/5e30a37d5/src/lib/markdown/remark-plugins.ts#L20)。用桌面 #1382 的 CJK 规则和双次保存测试，避免全局替换星号 |

### 已验证通过和仍有条件的路径

- CLI 的 stdout 直接 JSON、stderr 错误文档、列表 items 与 next_cursor 可被 [cli-run.ts](../../packages/host/src/cli-run.ts#L156) 处理。真实样本走通建库、多级目录 PDF 导入（关闭在线识别）、列表详情、加减标签、作者 / 日期 / 状态修改、搜索、移动、回收站和还原。长列表继续翻页由单测覆盖，未做十万条负载测试。
- 官方 CLI 成功解析生成的 PDF。main 的调试版第一次抽取时隔离进程被系统终止，单独以 `--refresh` 重试成功。原因未确认，不将它认定为稳定的版本回归。[重分析逻辑](../../packages/host/src/catalog.ts#L1299)只在两步都失败时报错，容易掩盖单步失败。
- Host 新建 highlight、ask、translate 后，官方 CLI 的 `annotation list` 均可读到，Host 改评论、删除后 CLI 可见变化。只覆盖单进程和主 PDF。多窗口、原生批注、裁剪 PNG、附件与同页同坐标尚需回归。
- [工具适配](../../packages/host/src/tools.ts#L498)读磁盘时返回 `annotations/count`，按 ID 退到 CLI 时返回 `items/next_cursor`，且只传 page，漏掉 kind。CLI 有多个类型时应先正规化再过滤。搜索和正文工具也缺游标输入。
- Windows ARM64 在[桌面安装器](https://github.com/poco-ai/Agentero/blob/5e30a37d5/src-tauri/src/features/agent/install/download.rs#L42)和发布资产中都存在，[插件](../../packages/host/src/cli-install.ts#L59)只匹配 Windows x64。安装目录的 `Agentero/cli/v-<version>` 和配套 PDFium 约定一致，应保留并补平台矩阵。

## 4. 两端共享数据时的约束

| 资源 | 桌面 / 核心 | 插件现状 | 迁移原则 |
|---|---|---|---|
| 论文题录 | `.agentero/catalog.sqlite` 为准，metadata.json 是同步侧文件 | CLI 为主，[补查 SQLite](../../packages/host/src/paper-list.ts#L335)一次 SELECT 多列，部分信息用 PAPER.md 覆盖 | 给 CLI 增批量详情和可用字段。缺列时保留可读字段并报告降级，不在插件自行改表 |
| 自定义属性 | [properties.rs](https://github.com/poco-ai/Agentero/blob/5e30a37d5/crates/agentero-core/src/features/paper/catalog/properties.rs)维护 properties.json、custom_properties 和 papers.custom_props_json，单选存选项 ID | dsh-custom-properties.json 加 PAPER.md，另有数字、复选框、URL | 导出旧定义和值，先预览同名和类型冲突。文本与单选优先，扩展类型保留原始值。回读相等才标记迁移完成 |
| 阅读记录 | 单篇按 marks 和页数聚合，工作台另记使用活动 | dsh-reading-log.json、frontmatter、已读时回退 updated_at | 两种图分开命名，未知阅读时间保持未知，移动后迁移记录 |
| 笔记与双链 | 文件为准，另有别名索引、反链、改名修复与快照 | 直接读写，列表最多 500，工具查笔记最多打开 60 个，结果最多 20 条 | 用 revision 和增量索引，明确截断。改名保留引用、资源路径和打开的标签 |
| 标注 | marks/annotations.json、每 ID 文件和可选图像，部分支持 CLI 带版本更新 | 有 sourcePdfKey，目录读写和 CLI 后备并存 | 去重键需含库、论文、PDF、标注 ID。只有确认控制相应版本时才覆盖，保留未知字段 |
| 版面与引文 | source/layout.json、layout-index.json、agentero-cite.json | 读取侧文件、CLI 和在线回退，还会缓存 dsh-relations / dsh-citations | 先用本地命中，在线查询可关闭。区分缺缓存、真空集、网络失败和核验未通过 |
| 翻译 | 桌面有排版产物、任务与缓存版本 | Host 在 `.agentero/cache/dsh-translate` 按文本、模型、语言和提示词缓存。浏览器另有文本与阅读模式缓存 | 分段和整页产物分开判定。复用前核对 PDF 指纹、源布局、引擎配置与缓存版本 |

## 5. 复现

从插件根目录执行。传入可信 CLI 的完整可执行文件路径。随附的[复现脚本](probe.mjs)仅在临时目录生成样本，退出清理。输出表示观察值，命令正常结束不代表所有差异已修复。它覆盖范围导出、过期修改、读取上限、区域、引文及 YAML，完整测试还包括上面列出的独立实验。

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
node docs/desktop-parity/probe.mjs "$(command -v agentero)"
```

将最后一个参数分别换成解压后的官方 CLI 和本地构建的 agentero-cli。预期修复后，过期提交保留 New Title，三个范围分别导出 1、1、0 条或最后一个明确拒绝，区域含 bbox 和 cite，关系结果应保留 Beta 的本库路径。20,001 及以上是刻意测试 CLI 边界，插件应主动分段。

合并运行测试时只打包一个 PDF 入口，它已导入其余三个 TS 套件。仓库的 `node scripts/test-translation.mjs` 也可单独验证翻译，但和全量 mjs 套件有重叠，不能直接相加。

```sh
(
  set -e
  suite_dir="$(mktemp -d)"
  trap 'rm -f "$suite_dir/pdf.mjs" && rmdir "$suite_dir"' EXIT
  node_modules/.bin/esbuild packages/pdf/tests/translation.test.ts --bundle \
    --platform=node --format=esm --outfile="$suite_dir/pdf.mjs"
  node --test packages/*/tests/*.test.mjs packages/host/tests/cli.test.ts "$suite_dir/pdf.mjs"
)
```

编辑器往返复现使用仓库测试环境，避免引入浏览器渲染差异。

```sh
node --input-type=module <<'JS'
import {loadHarness} from './packages/notes/tests/bundle.mjs'
const {save} = await loadHarness('markdown-harness.ts')
console.log(save('**定义：**中文'))
JS
```
