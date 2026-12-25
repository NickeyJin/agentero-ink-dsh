# PR 和 issue 处置表

[评估](README.md) · [实测](compatibility.md) · [任务](backlog.md)

截至 2026-12-12 查询时，插件可见 10 个 issue 和 5 个 PR，逐项核对了描述、可见 issue 评论、PR 补丁与合并状态。桌面仓库查看了 14 个开放 issue、2 个开放 PR，以及按更新时间排序的 100 条已合入 PR 和 100 条已关闭 issue，重点核对与插件有关的变更。桌面历史部分是筛选摘录。没有发布评论、修改工单或合并 PR。

## 插件的 10 个 issue

| 记录 | 状态 | 源码和实测证据 | 下一步 |
|---|---|---|---|
| [#16](https://github.com/poco-ai/agentero-dsh-plugin/issues/16) 安装器 peer 校验失败 | 开放 | 用户称严格安装器有 230 条解析失败。本次 DSH 0.2.2-rc.5 的 web profile 能加载 npm 0.2.0，但 `peers check` 确有 8 类缺失 | A1 按 CLI、桌面市场和本地目录分别复验。保留安装日志及实际 React 实例检查 |
| [#14](https://github.com/poco-ai/agentero-dsh-plugin/issues/14) Windows curl TLS 失败 | 开放 | [下载函数](../../packages/host/src/cli-install.ts#L284)在 curl 已存在但失败时直接抛错。查最新标签时的回退不能覆盖资产下载 | B1 复核 [PR #15](https://github.com/poco-ai/agentero-dsh-plugin/pull/15)，分别测试压缩包和校验文件 |
| [#13](https://github.com/poco-ai/agentero-dsh-plugin/issues/13) 客户端卡片样式 | 开放 | main 有[卡片视图](../../packages/library/src/client/library-card-view.tsx)、文件夹拖放和角标，npm 0.2.0 缺这一版。桌面卡片还有 PDF 首屏缩略图 | B6 发版后按实物比对封面、密度、缺 PDF 和长标题状态，再判断是否满足诉求 |
| [#12](https://github.com/poco-ai/agentero-dsh-plugin/issues/12) 编辑和删除批注 | 开放 | 用户基于 0.1.7 / 0.1.8。main [批注面板](../../packages/pdf/src/client/panels/annotations-panel.tsx#L53)能改评论、颜色和删除，[选区工具](../../packages/pdf/src/client/pdf-panel.tsx#L976)能擦除，页边卡仍以显示为主 | A5、B11 测 Windows、多目录、补充 PDF、重启和两端互改，发版后说明入口 |
| [#11](https://github.com/poco-ai/agentero-dsh-plugin/issues/11) 市场分发入口缺失 | 开放 | 记录中的 scoped 包与 Git 分发要求 index.js。当前 [根包](../../package.json)名为 agentero-dsh，以 cordis.patch.yml 组合子包。npm 四个子包均含 lib/index.js 和 lib/client.js | A1 核对市场取包名、来源和 bundle 识别，单独验收 npm 与市场。无需把构建目录直接提交到 Git |
| [#7](https://github.com/poco-ai/agentero-dsh-plugin/issues/7) 非回环绑定 403 | 已关闭 | v0.1.8 接受本地与明确绑定地址，用户确认。可信反向代理另有 [PR #10](https://github.com/poco-ai/agentero-dsh-plugin/pull/10) | B1 保留局域网场景，独立验收反向代理与 Vault 作用域 |
| [#5](https://github.com/poco-ai/agentero-dsh-plugin/issues/5) 嵌套目录论文没有笔记 | 已关闭 | 评论确认路径只认一层是原因，1a0b73b 修复，随 v0.1.8 发布 | B13 保留多级目录和裸 PDF 的正反例 |
| [#4](https://github.com/poco-ai/agentero-dsh-plugin/issues/4) 已读标识与筛选 | 已关闭 | v0.1.7 回报已修。当前已走 `paper update --state` 和 revision | A4 保留读状态冲突测试，不把旧命令名当成新接口 |
| [#3](https://github.com/poco-ai/agentero-dsh-plugin/issues/3) PDF 论文笔记入口 | 已关闭 | v0.1.7 补入口，后续嵌套目录另见 [#5](https://github.com/poco-ai/agentero-dsh-plugin/issues/5) | B13 覆盖 notes 子包在场、缺席及重新加载 |
| [#2](https://github.com/poco-ai/agentero-dsh-plugin/issues/2) 插件详情页配置 | 已关闭 | 设置页和插件行共用[配置模型](../../packages/host/src/client/index.ts#L359) | A1 两处都改一次配置并验证持久化 |

缺失的 peer 分别为 `@deepseek-ai/cordis`、`@embedpdf/plugin-history`、`preact`、`react`、`react-dom`、`scheduler`、`svelte`、`vue`。这 8 项是本次包管理器按名称分组的结果，无法直接与市场的 230 条错误比较。构建脚本将 React 和 DSH 作为外部依赖，盲目重复安装 React 可能导致运行时不一致。应先检查实际 bundle 与宿主提供的模块，再裁减运行时依赖。

## 插件的 5 个 PR

对三个开放 PR 的完整 diff 在 d6e5b95 上执行了 `git apply --check`。#15 可直接应用，并在临时源码副本编译 Host 后通过 8 个安装器测试，其中 4 个是新增的模拟传输测试。#6 在 translate.ts、#10 在 Host 的 index.ts 有上下文冲突，需要按当前实现移植。补丁检查不代表已经合并，也不代表 Windows 端到端验证通过。

| 记录 | 状态 | 评估与验收 |
|---|---|---|
| [PR #15](https://github.com/poco-ai/agentero-dsh-plugin/pull/15) 传输失败回退 fetch | 开放 | 与 [#14](https://github.com/poco-ai/agentero-dsh-plugin/issues/14) 配套，较适合独立合入。保留现有模拟测试，再在 Windows 实测 curl 成功、传输错误、404、双失败、校验不一致。不能让回退绕过校验 |
| [PR #10](https://github.com/poco-ai/agentero-dsh-plugin/pull/10) 使用 DSH 请求准入 | 开放 | 现行 [api-host.ts](../../packages/host/src/api-host.ts)校验绑定地址。补丁要求宿主 connection 服务。先确认目标版本有该接口，再测可信域、未认证读写、错误来源和更换库。与 [#7](https://github.com/poco-ai/agentero-dsh-plugin/issues/7) 范围有区别 |
| [PR #9](https://github.com/poco-ai/agentero-dsh-plugin/pull/9) 选区移除批注 | 关闭，未合并 | main 已有重叠选区擦除路径。提取遮盖比例和相邻标注测试即可。正文提及的 [#8](https://github.com/poco-ai/agentero-dsh-plugin/issues/8) 单独查询为 404，状态未知 |
| [PR #6](https://github.com/poco-ai/agentero-dsh-plugin/pull/6) 翻译路由的 sessionId | 开放 | 当前已改成 [prepareCall 和 stream](../../packages/host/src/translate.ts#L202)，未显式传递该身份。原补丁按进程共享 ID。建议按真实 DSH 会话隔离，核对 SDK 注入并测两会话并发，避免直接套旧补丁 |
| [PR #1](https://github.com/poco-ai/agentero-dsh-plugin/pull/1) 文献库风格对齐 | 已合并 | 合并提交 [abb56ef](https://github.com/poco-ai/agentero-dsh-plugin/commit/abb56efb978482e8bdddbdd659a575b563d9a76f)。后续新增表格和卡片需要新的界面对照，不能用这条合并记录代替 [#13](https://github.com/poco-ai/agentero-dsh-plugin/issues/13) 的验证 |

## 桌面开放项

| 记录 | 与插件的关系 |
|---|---|
| [#1366](https://github.com/poco-ai/Agentero/issues/1366)、[#1367](https://github.com/poco-ai/Agentero/issues/1367) | 已有基础引文存在性核验和 hover。保留库内是否被引、匹配理由和来源，期刊分区要注明数据来源。存在性匹配不能证明原文支持某个结论 |
| [#1362](https://github.com/poco-ai/Agentero/issues/1362)、[PR #1365](https://github.com/poco-ai/Agentero/pull/1365) | 单轮 CLI 取证预算可借鉴。PR 尚开放，单轮预算与每次 read 的 20,000 字符上限要分别处理 |
| [#1385](https://github.com/poco-ai/Agentero/issues/1385) | Markdown 到 Word 的期刊编号、参考文献与核验仍属提案。先做好稳定引用和书目预览 |
| [#1319](https://github.com/poco-ai/Agentero/issues/1319)、[#1391](https://github.com/poco-ai/Agentero/issues/1391) | Linux 非嵌入 CJK 字体可转为导出样本。外接屏窗口恢复由桌面 / DSH 宿主处理 |
| [#1374](https://github.com/poco-ai/Agentero/issues/1374)、[#1324](https://github.com/poco-ai/Agentero/issues/1324)、[#848](https://github.com/poco-ai/Agentero/issues/848)、[#1223](https://github.com/poco-ai/Agentero/issues/1223) | 机构代理登录、会话和下载凭据边界。保留上游处理，插件只呈现可用性和可操作的失败原因 |
| [#1214](https://github.com/poco-ai/Agentero/issues/1214)、[#1054](https://github.com/poco-ai/Agentero/issues/1054)、[#581](https://github.com/poco-ai/Agentero/issues/581) | 右栏、统一导航、可视化仍在讨论。按现有 DSH 打开器做最小地址转换层 |
| [#417](https://github.com/poco-ai/Agentero/issues/417)、[PR #1390](https://github.com/poco-ai/Agentero/pull/1390) | 移动端与订阅页演进。可借鉴触屏布局、列表和筛选，避免在插件复制移动桥 |

## 历史变更中值得迁移的部分

| 主题 | 对照记录 | 可转成的测试或工作 |
|---|---|---|
| CLI / MCP | [PR #1209](https://github.com/poco-ai/Agentero/pull/1209)、[PR #1348](https://github.com/poco-ai/Agentero/pull/1348)、[#1260](https://github.com/poco-ai/Agentero/issues/1260)、[#1315](https://github.com/poco-ai/Agentero/issues/1315) | 共享命令定义及权限。文件夹导出应另看[标签之后的提交](https://github.com/poco-ai/Agentero/commit/b86270cf1) |
| 导入和元数据 | [PR #1386](https://github.com/poco-ai/Agentero/pull/1386)、[#1384](https://github.com/poco-ai/Agentero/issues/1384)、[PR #1202](https://github.com/poco-ai/Agentero/pull/1202)、[PR #1027](https://github.com/poco-ai/Agentero/pull/1027) | 识别失败可见、离线入库可继续、批量操作不阻塞 |
| 文献库 | [PR #1303](https://github.com/poco-ai/Agentero/pull/1303)、[PR #1328](https://github.com/poco-ai/Agentero/pull/1328)、[PR #1305](https://github.com/poco-ai/Agentero/pull/1305)、[PR #1302](https://github.com/poco-ai/Agentero/pull/1302)、[PR #1063](https://github.com/poco-ai/Agentero/pull/1063)、[#1298](https://github.com/poco-ai/Agentero/issues/1298) | 引用数回填、已有标签选择、期刊指标、日期、框选和卡片拖放 |
| 论文与 Agent | [PR #1343](https://github.com/poco-ai/Agentero/pull/1343)、[#1330](https://github.com/poco-ai/Agentero/issues/1330)、[#1317](https://github.com/poco-ai/Agentero/issues/1317)、[PR #1300](https://github.com/poco-ai/Agentero/pull/1300)、[#1299](https://github.com/poco-ai/Agentero/issues/1299) | 当前论文会话绑定、图表发到正确会话、正文与附件身份隔离 |
| 笔记与 Markdown | [PR #1382](https://github.com/poco-ai/Agentero/pull/1382)、[#1379](https://github.com/poco-ai/Agentero/issues/1379)、[PR #1375](https://github.com/poco-ai/Agentero/pull/1375)、[PR #1363](https://github.com/poco-ai/Agentero/pull/1363)、[PR #1350](https://github.com/poco-ai/Agentero/pull/1350)、[PR #1356](https://github.com/poco-ai/Agentero/pull/1356) | CJK 强调、公式转义、Frontmatter 边界、字数统计，使用输入输出快照 |
| 笔记与资产 | [PR #1377](https://github.com/poco-ai/Agentero/pull/1377)、[#1369](https://github.com/poco-ai/Agentero/issues/1369)、[PR #1364](https://github.com/poco-ai/Agentero/pull/1364)、[PR #1353](https://github.com/poco-ai/Agentero/pull/1353)、[PR #1220](https://github.com/poco-ai/Agentero/pull/1220)、[#1372](https://github.com/poco-ai/Agentero/issues/1372) | 图片导出、切换恢复、笔记与 PDF 独立加载、跨目录移动 |
| PDF 与标注 | [PR #1201](https://github.com/poco-ai/Agentero/pull/1201)、[PR #1208](https://github.com/poco-ai/Agentero/pull/1208)、[PR #1081](https://github.com/poco-ai/Agentero/pull/1081)、[PR #1295](https://github.com/poco-ai/Agentero/pull/1295)、[PR #1229](https://github.com/poco-ai/Agentero/pull/1229)、[#1371](https://github.com/poco-ai/Agentero/issues/1371) | 跨页选区、译文保留、批注公式、hover 误触和原生批注去重 |
| 字体与排版 | [PR #1376](https://github.com/poco-ai/Agentero/pull/1376)、[#1370](https://github.com/poco-ai/Agentero/issues/1370)、[PR #1184](https://github.com/poco-ai/Agentero/pull/1184)、[PR #1051](https://github.com/poco-ai/Agentero/pull/1051)、[PR #1035](https://github.com/poco-ai/Agentero/pull/1035)、[PR #1052](https://github.com/poco-ai/Agentero/pull/1052) | 字体由 Host 下载及重试、重开复用排版、部分完成和自托管版面 |
| 大库及性能 | [PR #1329](https://github.com/poco-ai/Agentero/pull/1329)、[PR #1269](https://github.com/poco-ai/Agentero/pull/1269)、[PR #1226](https://github.com/poco-ai/Agentero/pull/1226)、[PR #1279](https://github.com/poco-ai/Agentero/pull/1279) | PDF 渲染上限、后台扫描、重分析与区域去重 |
| 发现、实验与写作 | [PR #1256](https://github.com/poco-ai/Agentero/pull/1256)、[PR #1373](https://github.com/poco-ai/Agentero/pull/1373)、[PR #951](https://github.com/poco-ai/Agentero/pull/951)、[PR #1314](https://github.com/poco-ai/Agentero/pull/1314)、[PR #1053](https://github.com/poco-ai/Agentero/pull/1053) | 发现页和研究表优先借鉴，远程执行、编译和云协作走独立授权 |

记录状态仅表示 GitHub 查询时的结果。关闭、合并、进入标签、npm 上架和用户环境验收分别记录。
