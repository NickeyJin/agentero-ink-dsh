# 上游同步与适配手册（Agentero PDF Ink）

这份手册只针对本仓库：`poco-ai/agentero-dsh-plugin` 的独立分叉 `agentero-ink-dsh`。
目标：上游更新后，用最少时间把新版本合并进来，同时保住手写墨迹和扫描式 PDF 导出，不把用户正在用的插件改坏。

## 0. 现在的状态（2026-12-15 已完成 0.3.0 适配）

| 项 | 值 |
| --- | --- |
| 上游远程 | `upstream` → `https://github.com/poco-ai/agentero-dsh-plugin.git` |
| 本分叉长期分支 | `ink`（当前发布 `0.3.0-ink.5`；此前已发布 `0.3.0-ink.4` / `0.3.0-ink.3`；同步分支 `sync/upstream-0.3` 已发布同版本） |
| 上一代已发布基线 | `v0.2.0` / `446cfc9`（`0.2.0-ink.1`，tag `ink/v0.2.0`） |
| 上游已合入版本 | `upstream/main` `5ce5524`（`package.json` 0.3.0，未打新 tag；领先旧基线 32 提交、200+ 文件） |
| 当前版本 | `agentero-ink-dsh@0.3.0-ink.5`（`4ec9522` 合并 + `708352f`/`8256d6f` 快捷键修复 + `476ac39`/`1fba14e` 焦点交接修复 + 墨迹线宽页面比例修复 + 平滑 Ctrl/Cmd+滚轮缩放） |
| 已装桌面端 | `desktop` profile 已安装 `0.3.0-ink.5`（五包版本回读一致；`plugin_manager` 返回 `application: applied`） |

首次试合并（在 `9c6ba4c` 上）实际冲突 **14 个文件**（均已解决，见下）；真正的工作分支从 `af3ef7f` 合并，合并提交 `4ec9522` 的父提交是 `af3ef7f` 与 `5ce5524`。

当时试出的 14 个冲突路径（已全部解决）：

```
package.json
packages/host/package.json
packages/host/src/client/settings-model.ts
packages/host/src/index.ts
packages/host/src/marks-store.ts
packages/host/src/translate.ts
packages/library/package.json
packages/notes/package.json
packages/pdf/package.json
packages/pdf/src/client/embed-reader.tsx
packages/pdf/src/client/index.ts
packages/pdf/src/client/locale.ts
packages/pdf/src/client/pdf-panel.tsx
packages/pdf/src/client/pdf-toolbar.tsx
```

上游 v0.3.0 不是小修：PDF 阅读器 chrome 重做（左侧工具栏、底部栏、引用卡片、区域裁剪、翻译等）、宿主改为 workspace 感知的 vault 路由、新增多个包/脚本/测试。这些正好压在我们接线最多的 PDF 阅读器和 host 上。

## 1. 平时怎么知道上游更新了

在 `agentero-dsh-work\src` 运行（推荐带 `--probe`）：

```powershell
node scripts/check-upstream.mjs --probe
```

- 会 `git fetch upstream`，然后对比 `upstream/main` 与分叉基线。
- 输出：上游最新版本/提交、领先多少提交、新增提交摘要、与本地改动的重叠文件。
- `--probe`：额外在临时 worktree 中按顺序试 cherry-pick 我们的提交，报告实际冲突文件后自动清理；不会改当前分支或工作区。
- 不想联网时用 `--no-fetch` 看缓存结果。
- 最近一次适配（2026-12-15）：`upstream/main` 为 v0.3.0 `5ce5524`，已在 `ink` 上合并并发布 `0.3.0-ink.3`。下次上游再更新时重新运行本命令即可看到新的领先提交。

用户不用记 git 命令：需要时直接对助手说「**检查 Agentero 上游更新并适配**」即可。是否设置定期检查可作为后续偏好另行决定。

## 2. 一键检查不是一键升级：适配步骤

### 第 1 步：保护正在使用的版本

```powershell
cd 'E:\AI project\AI plugin\agentero-dsh-work\src'
git status --short --branch          # 应为干净的 ink 分支
git worktree list
Copy-Item '..\dist' '..\dist-backup-v0.2.0-ink.1' -Recurse  # 或仅备份 dist\*.tgz 与 manifest.json
```

长期分支 `ink` 和 `dist` 里已安装的 tgz 都不要先动。适配在工作分支/临时 worktree 中进行；桌面端上仍在用旧版。

### 第 2 步：在独立工作分支上合并上游

优先用正常 merge（保留已发布分叉历史；需要线性历史再考虑 rebase）：

```powershell
git switch -c sync/upstream-0.3.0 ink
git merge --no-commit upstream/main     # 或先 git rebase upstream/main 在临时分支试
# 如有冲突：按下面清单逐个解决 → git add → git commit
```

若用临时 worktree，可让主工作目录保持 `ink` 不被占用；若直接在当前目录建 `sync/...` 分支，不要安装到桌面端 profile，直到全部测试通过。

> 不要在 `ink` 上直接做半成品冲突解决；完成后把 `ink` 快进/合并到验证通过的提交，并打新 tag（如 `ink/v0.3.0`）。

### 第 3 步：按冲突清单逐层适配（核心）

总原则：**以上游新结构为准，把我们的功能重新挂上去；不要为了少解决冲突而把上游新功能整段回退成 v0.2.0 旧实现。**

1. **包身份与构建**
   - 保留四包名 `agentero-ink-dsh-host / -library / -notes / -pdf`、版本 `0.3.0-ink.1`（在 `tools\pack-bundle.mjs` 的 `VERSION`、根 `package.json`、各包 `package.json`、元包 `agentero-ink-dsh\package.json` 同步）。若上游新增/重命名包，先更新 `tools\apply-identity.mjs` 的 `packages` 映射与根 `package.json`，再决定如何并入。
   - 合并 `package.json` 时：保留上游新增的 exports/dependencies/scripts，同时保留本分叉的：`name`/`version` 改名、`exports` 的 `./icon` 与 `./locale/*.json`、`files` 追加 `icon.svg`、`locale/*.json`、pdf 的 `dsh.client.inject` 改为 `agentero-ink-dsh-host`、host 插件的 UI 设置/配置 key 指向 `agentero-ink-host`。`TAB_ID` 常量保持旧值（有意）。
   - `scripts\build-client.mjs` 若上游重写了 client 打包/资源处理：保留我们的替换逻辑——pdfium wasm 地址替换为 `location.origin + "/agentero/api/pdfium.wasm"`、notes 的 KaTeX 内联/外置差异；根据上游新代码重新落点，不要硬贴旧 hunk。
   - 上游可能新增 `scripts/check-packs.mjs`、`scripts/test.mjs` 等，保留它们并让 `tools\pack-bundle.mjs` 兼容新的产物/依赖布局。

2. **宿主端：墨迹 API 与扫描式导出**
   - 先读上游最新的 `packages/host/src/index.ts`：v0.3.0 已引入 **workspace-aware vault 路由 / session scope 请求校验**。把我们的以下入口按新路由结构重新注册（不要覆盖上游守卫）：
     - `GET/PUT /agentero/api/ink`（`handleInk` → `readInk`/`writeInk`，每论文 `papers/<ref>/marks/ink.json`）
     - `POST/GET /agentero/api/export/pdf`（`handleExportPdf` → `exportAnnotatedPdf`，返回 `{ok,path,filename,pages,bytes}`）
     - 保留 `x-agentero-vault`/scope 校验；如果上游已把 vault 解析从固定 `settings.vault` 改成按 workspace/session 解析，我们的 `handleInk`/`handleExportPdf` 也必须走同一个解析函数，不能继续用旧字段；否则多工作区下会读/写到错误库或 409。
   - 保留 `ink-store.ts`、`raster-pdf.ts`、`export-pdf.ts` 这三个核心（纯函数为主，冲突风险低）；上游 `marks-store.ts`/`translate.ts` 的变化要合并，不要回退它们的修复（作用域校验、翻译等）。
   - 若上游新增对 PDF 注释的 undo/redo 或笔记改动：注意区分上游的“标注撤销”和我们 `ink-core.ts` 的“整笔撤销/重做”，两套 history 不要混；保持 `marks-store` 的 annotations 读取兼容新格式，`export-pdf` 合并高亮时兼顾上游新标记类型（只导高亮 + 墨迹，批注文字仍按用户要求不导出）。
   - 保持导出到系统 Downloads（`os.homedir()\Downloads`），文件名 `<ref>-annotated(.pdf)`；若上游也新增了导出功能，不能与本分叉按钮/路由重名冲突。

3. **客户端：把手写重新接到新阅读器**
   - 先读上游新 `embed-reader.tsx`、`pdf-panel.tsx`、`pdf-toolbar.tsx`、`locale.ts`，以及任何新的左侧工具栏/底部栏组件。v0.3.0 的 PDF 组件结构变动最大（`pdf-panel.tsx` 增加千行）。
   - 保留的核心：`ink-core.ts`、`ink-draw.ts`、`ink-layer.tsx`、`ink-toolbar.tsx`、`ink-core.test.mjs`（几何/压力/橡皮/历史纯逻辑，通常可直接复用）。
   - 重新挂载：
     - 每页 `InkLayer` 仍在 `PagePointerProvider` 的页面坐标容器内、位于原高亮/翻译/搜索层之上，且随页缩放/滚动/虚拟化回收保持同步；父容器结构变了就找新渲染入口，不要强行用旧 props。
     - 手写模式仍要屏蔽上游的选区/文本选择/拖拽平移事件（上游 v0.3.0 新增了引用、区域裁剪等交互，要逐项确认不打架；`SelectionLayer` 隐藏与 `PanDragHandler` disabled 逻辑按新签名适配）。
     - 顶部/左侧新工具栏里保留「手写」开关和小的「导出 PDF」按钮；导出 toast 路径显示与错误态保留；手指/触控仍不书写（只 pen/mouse）。
     - 快捷键（`ink-shortcuts.ts`）只在手写模式捕获 `Ctrl/Cmd+Z`、`Ctrl+Y`、`Ctrl/Cmd+Shift+Z`；输入框/笔记编辑器/翻译卡片内必须放行。0.3.0 的 dockkit 会在绘制后把焦点交给面板外层 `section.qBtc6G_tabHost`（不在 `.agentero-pdf` 内），所以焦点归属判断必须识别这种 pane 外层容器，不能简单要求 `root.contains(activeElement)`；面板 owner 在 `pointerdown`/`focusin` 捕获阶段记录，但焦点交接不能让 owner 被清空。`PDF_ZOOM_MAX` 在 `zoom.ts` 中从 3 改为 5（滑块 min 50/max 500）。
   - 留意图层/缩放/滚动：上游 v0.3.0 已有阅读状态恢复（`scroll-point.ts` 等），要复测刷新后墨迹位置与页面坐标；`locale.ts` 合并保留原所有 key 并加入 `ink*`/`export*` 新文案。
   - `packages/pdf/src/client/index.ts`：把 `loadInk/saveInk` 的 `/agentero/api/ink?ref=` RPC 保留下来，并合并上游新增的 RPC；`pdf-panel.tsx` 中我们的 `inkMode`、自动退出、工具栏显示、导出状态逻辑按上游新的状态组织方式重接。

4. **让上游新功能与墨迹共存**
   - 手写模式开启时：选区、文本选择、翻译选区、引用生成、区域裁剪等若需要鼠标，应有明确互斥或仍能用工具条正常退出；退出后这些功能恢复。
   - 导出：上游可能新增论文笔记导出/其他 PDF 导出。用户要的是“带原高亮 + 墨迹的扫描式全页 PDF”；保持本分叉路由独立，别误接上游的导出 markdown 或纯矢量导出。
   - 上游新包/新功能若需要图标/locale：给四包现有 icon/locale 保持有效；若上游新增子包，补 `agentero-ink-*` 身份与显示元数据（否则插件管理页可能缺图标/标题）。

### 第 4 步：构建、测试、打包

```powershell
cd 'E:\AI project\AI plugin\agentero-dsh-work\src'
# 依赖若随上游变动（先看 pnpm-lock.yaml 是否变了）；网络不稳可用镜像：
# pnpm install --prefer-offline --registry=https://registry.npmmirror.com
node scripts/build-all.mjs --noEmit     # 不用 pnpm run，避开 verifyDepsBeforeRun 重装旧链接
node scripts/build-all.mjs
node scripts/test.mjs               # 0.3 新增：用 esbuild 打包 .test.ts 再跑 .mjs/.test.ts
```

门槛：
- 四包 tsc（server/client）+ build-client 全过；`node --check` 通过。
- 0.3 起不要只跑 `node --test packages/*/tests/*.test.mjs`：会漏掉 `.test.ts`，且 `wave2-host.test.mjs` 在 Windows 上因 spawn `.mjs` 桩报 `spawn EFTYPE` 是上游测试环境问题。完整测试基线为 `node scripts/test.mjs` → 本次 `261 pass / 1 fail`（仅该上游 Windows 项）。
- 新增/原有 ink/export 测试全过：`ink-core`、`ink-store`、`ink-api`、`export-pdf`；上游旧测试如果仍失败，需确认是上游既有漂移还是本分叉引入（不要用“原来就失败”掩盖新回归）。
- 打包：`node ..\tools\pack-bundle.mjs` → 更新 `dist\` 下元包 tgz 与 `vendor\*.tgz`，写 `dist\manifest.json`。检查包名/版本/依赖为绝对 `file:` 指向 dist/vendor；四个子包 tgz 都产出。若上游加了新的内部包或改了构建输出目录，同步改 `tools\pack-bundle.mjs` 与元包 `package.json` 的 dependencies/files。

### 第 5 步：先在隔离 profile 验收，再动桌面端

- 新版本安装到全新临时 profile（如 `inktest2`），独立端口 + 无头浏览器 CDP/或手动确认：
  - 启动日志包含 `[agentero] plugin loaded`，插件管理里显示正确名称/图标（本次最终为 `agentero-ink-dsh@0.3.0-ink.3`）。
  - 打开一篇有高亮的论文：原高亮、上游新功能（引用/区域裁剪/翻译等上游新功能至少冒烟验证不崩）与手写按钮都存在。
  - 压感笔、整笔橡皮、撤销重做、刷新保留、缩放 150%/500% 书写、第 2 页蓝笔、导出到 Downloads、导出 PDF 页数/图像/高亮+墨迹成图。0.3 起需实测：绘制后**不点击任何按钮**直接 `Ctrl+Z`/`Ctrl+Y`/`Ctrl+Shift+Z`；在“跳转到页”输入框内按 `Ctrl+Z` 不得撤销墨迹；500% 下新笔的归一化坐标与落点一致；导出文字页 2550×3300 / FlateDecode、检查导出 PDF 重栅格与目视。可沿用 `agentero-ink-dsh\docs\verification-0.3.0\` 与 `docs\verification\` 的验收清单与脚本。
  - 失败场景（存储失败/导出失败）、多工作区/vault 路由（上游 v0.3.0 改了这块，必须测！）至少串一遍。
- 清理隔离 profile、测试墨迹、测试导出件；原论文库 `annotations.json` 哈希不得被测试改变。

### 第 6 步：发布到桌面 profile

1. `plugin_manager install_bundle` 目标为新的 `dist\agentero-ink-dsh-0.3.0-ink.3.tgz`（下次升级则换新版本 tgz）；
2. 若旧 bundle 名仍同 `agentero-ink-dsh`，安装器会更新它；确认 `application: restart-required` 后，让用户完全退出并重启桌面端；
3. 若新版的配置行 id/配置结构变了，先将 `cordis.patch.yml` 备份，再把旧 `agentero-ink-*` 行迁移到新 id/字段（照 v0.2.0 的 `L-005` 教训，旧行不能留）；
4. 重启后由用户或下一次验收确认插件在桌面端实际加载生效（**隔离 profile 通过 ≠ 桌面端已生效**）。

### 回滚

- 保留旧版 `dist\agentero-ink-dsh-0.2.0-ink.1.tgz`（及更早的备份）和 profile 的 `cordis.patch.yml` 备份。
- 若新版桌面端异常：用 `plugin_manager install_bundle` 装回旧 tgz，或把 profile 的 bundles/dependencies 恢复到旧状态，完全重启；必要时告知用户可回到已验证的 v0.2.0 分叉。

## 3. 给未来适配者的最短提示

1. 先跑 `node scripts/check-upstream.mjs --probe`，确认上游版本/冲突面。
2. 新建工作分支保护 `ink` 与已安装版本。
3. 以上游代码为准合并，重接四块本分叉功能：**身份/构建、宿主 ink+扫描导出、阅读器手写挂载、导出按钮与提示**。
4. 构建 → 全测试 → 打包 → 隔离 profile 真机验收 → 清测试 → 桌面安装（用户重启）。
5. 更新本项目 README、经验库（新增验证证据与教训）与 git commit（Conventional Commits，无 emoji）。

## 4. 本次 0.3.0 适配记录（2026-12-15，已完成）

- **合并**：从 `af3ef7f` 建 `sync/upstream-0.3`，`git merge --no-ff upstream/main` → `4ec9522`；随后 `ink` 快进到 `1fba14e` 并打 `ink/v0.3.0-ink.3`。工作树干净。
- **身份/构建**：五个 `package.json` 保留 `agentero-ink-dsh*` 名字，合并时先升至 `0.3.0-ink.1`（经两轮快捷键修复最终发布 `0.3.0-ink.3`），合并上游依赖与 exports；`scripts/build-client.mjs` 的 `shortName` 分支仍命中改名后的 ink notes/pdf。`tools\pack-bundle.mjs`、`tools\apply-identity.mjs` 与元包版本已升到 `0.3.0-ink.3`。
- **沿用上游新结构**：宿主新增 `requestWorkspaceOf → workspaceResolver.resolve → withResolvedVault`，所有非静态 API（含 ink/export）继续校验 `x-agentero-vault`；客户端 `requestForSession` 自动带 scope/workspace/session 头，PDF 客户端不用手工处理。v0.3 的阅读器 chrome（左侧工具栏、底部栏、原文/译文/对照、引用/批注/裁剪/翻译）全部保留。
- **新功能**：`ink-shortcuts.ts`（DOM 级判断编辑区/忽略区域/面板归属）接入 `pdf-panel.tsx` 的 window capture；`PDF_ZOOM_MAX` 3→5；`raster-pdf.ts` 默认 300 DPI、返回每页编码与统计；`export-pdf.ts` 文字页/高亮页永远无损 PNG，只有全页照片启发式通过且 JPEG(q92) 体积 ≤ PNG 的 70% 时才用 JPEG，否则回退 PNG；`jpeg-js@0.4.4` 加到 host 依赖；`flushBeforeExport` 在导前等待墨迹保存队列，失败则中止导出。
- **验证**：build-all 与四包 tsc/client tsc 全过；`node scripts/test.mjs` 261 pass / 1 fail（唯一为上游 wave2-host 的 Windows 桩 spawn EFTYPE，非本分叉回归）。隔离 profile `ink03test` 完成 0.2.0-ink.1 到 0.3.0 的重装升级、真实浏览器验收（详见 `agentero-ink-dsh\docs\verification-0.3.0\`）；最终 desktop profile 安装 `0.3.0-ink.3` 返回 `restart-required`。
- **关键教训**：快捷键不能只测 pure `planInkShortcut`；必须在真机绘制后直接按 Ctrl+Z（不先点按钮）。0.3 dockkit 的 `section.qBtc6G_tabHost` 焦点交接会清空旧 owner 或使 `root.contains(target)` 为假，两轮修复提交 `708352f`、`476ac39` 分别解决。详见经验库 L-009–L-012。
- **测试/收尾**：真实用户原有 65 笔墨迹备份后还原（SHA-256 一致）；测试导出 PDF 已删除；隔离 profile/无头 Edge/CDP 进程已清理；`annotations.json` SHA-256 仍为 `828934D5…BCAB30`。

相关：`AGENTS.md`（Conventional Commits、一次提交一件事、提交改动）、`agentero-ink-dsh\README.md`（安装/构建/验证现状）、`agentero-ink-dsh\经验沉淀.md`、`..\插件经验库\agentero-ink-dsh\`。

## 5. 2026-12-15 追加修复：墨迹线宽随页面缩放（`0.3.0-ink.4`）

- **现象**：用户反馈同一篇论文在 DSH 中以高缩放画出的笔迹，导出成 PDF 后比屏幕上粗很多，且不同缩放输入的笔粗细不一致。原因不是 0.3.0 上游回归或重复描画，而是旧实现把工具线宽（CSS px）固定下来、导出时乘 `0.75 pt/px`；屏幕 1 CSS px 对应 `zoom × 1 pt`，所以导出/屏幕线宽比 ≈ `0.75 × zoom`（500% 时约 3.75 倍）。
- **修复**：新笔存储增加 `widthNorm = width ÷ 输入时页面 CSS 宽度`（页面宽度比例）；屏幕线宽 = `widthNorm × 当前页面 CSS 宽度 × 压力系数`，导出线宽 = `widthNorm × 页面宽度(pt) × 0.75 × 压力系数`（页面适宽时等价于 `× 页面 pt × 压力系数`）。工具条的细/中/粗数值仍只是输入时的像素粗细，用来计算比例；压力系数保持 `0.35 + 0.65 × p`。
- **兼容**：`ink.json` 版本升为 `version:2`；读取 `version:1` 时对缺 `widthNorm` 的笔以 `width ÷ 3060` 迁移（3060 = 612 pt 宽页面在 500% 时的显示宽度），保留旧笔原本在 500% 下的相对粗细；点坐标、页码、id、颜色、原 `width` 不变。旧文件不主动重写，直到下一次保存才写为 v2。
- **涉及文件**：`packages/pdf/src/client/ink-core.ts`、`ink-draw.ts`、`ink-layer.tsx`；`packages/host/src/ink-store.ts`、`export-pdf.ts`；对应 `tests/ink-*.test.mjs`、`tests/export-pdf.test.mjs`；版本号在五个 `package.json`、`tools/apply-identity.mjs`、`tools/pack-bundle.mjs`、元包 `package.json` 升至 `0.3.0-ink.4`。
- **验证**：`node scripts/build-all.mjs` exit0；`node scripts/test.mjs` 263 pass / 1 fail（唯一仍是上游 Windows `spawn EFTYPE`）；专项 36/36。隔离 profile `ink04test` 真机：真实旧 100 笔显示正常；113.3% 画红粗笔、500% 画蓝细笔、300% 复测，磁盘写出 `widthNorm=0.006493506493506494`（红 4.5/693）与 `0.0008169934640522876`（蓝 2.5/3060），旧 100 笔全部迁移且 id/坐标未变；导出 300 DPI 实测红线 16.566 px（预期 16.558）、蓝线 2.086 px（预期 2.083），误差 < 0.2%。真实用户墨迹测试后已按备份逐字节还原（SHA-256 `67B892B4…F359EAF0`，100 笔），测试导出件已删除，用户原导出件未改动。
- **发布**：`dist\agentero-ink-dsh-0.3.0-ink.4.tgz` 安装到 `desktop` profile 成功，回读五包均 `0.3.0-ink.4`；不改变上游同步方式。下次同步上游时继续按上文流程，把 `widthNorm` 相关代码与测试当作本分叉必须保留的改动。

## 6. 2026-12-15 追加修复：Ctrl/Cmd+滚轮缩放过于跳跃（`0.3.0-ink.5`）

- **现象**：用户反馈 Ctrl + 上下滚轮缩放并不平滑，会按 `50% → 100% → 200% → 400% → 500%` 大档位跳变。根因在上游 `@embedpdf/plugin-zoom` 的 `ZoomGestureWrapper`：wheel handler 计算 `zoomFactor = 1 - e.deltaY * 0.01`，普通鼠标一格 `deltaY = ±100` 得到 `0` 或 `2`，随后 `requestZoomBy(delta)` 直接放大两倍或归零并被插件夹到范围边界；不是本分叉的墨迹代码或 300%→500% 改动引起的。
- **修复**：`embed-reader.tsx` 对滚轮缩放改为自己的原生 `wheel` 监听（`{ passive: false }`，仅 Ctrl/Meta 组合键，`preventDefault()`），上游 `<ZoomGestureWrapper enableWheel={false}>` 只保留 pinch；读取 `zoomProvides.getState().currentZoomLevel`，用 `nextPdfWheelZoom(current, event.deltaY, event.deltaMode)` 计算下一档，再以 `hostRef` 为坐标原点把指针位置 `{vx, vy}` 传给 `zoomProvides.requestZoom(next, { vx, vy })`。
- **算法**（`packages/pdf/src/client/zoom.ts`）：`nextPdfWheelZoom` 把 deltaMode 归一为像素（line = 100/3 px，page = 800 px），`factor = exp(-pixels × ln(1.1)/100)`，单事件夹在 `[0.75, 1.3]`，结果夹在 `[PDF_ZOOM_MIN=0.5, PDF_ZOOM_MAX=5]` 并四舍五入到 0.001。标准鼠标一格 `deltaY=±100` 为 ×1.1 / ×0.909；触控板小增量按像素连续累加；无 Ctrl 的滚轮不拦截。更新 `packages/pdf/tests/zoom.test.mjs` 共新增 3 项测试（单格比例与上下界、连续多格、line/page 模式与极端 delta）。
- **身份纠正**：重跑 `node ..\..\tools\apply-identity.mjs` 时同时把 0.3 合并冲突解里遗漏的 PDF 客户端插件导出名由 `agentero-pdf` 改为 `agentero-ink-pdf`（包名/服务端插件名本来就是 ink 身份）。隔离真机以该构建启动并成功打开文献库/阅读器，证明改名无回归。
- **验证**：`node scripts/build-all.mjs` exit 0；`node --test packages/pdf/tests/{zoom,ink-core,ink-shortcuts}.test.mjs` **36/36 pass**；`node scripts/test.mjs` **266 pass / 1 fail**（唯一仍是上游 Windows `wave2-host.test.mjs` 的 `spawn EFTYPE`）。隔离 profile `ink05test` 真机 CDP `Input.dispatchMouseEvent(mouseWheel)` + Ctrl 实测（`docs/verification-0.3.0-ink.5/wheel-acceptance-out.txt`）：113.3% 单格到 124.6%（×1.0997），无间隔 5 格连发到 200.8%，触控板 5 次 `deltaY=-20` 每次约 ×1.019，滚下每格 ×0.909；上界 500 与下界 50 稳定停住；指针锚定漂移 u=-0.0003 / v=-0.0001；不按 Ctrl 滚轮只滚动（scrollTop 0→240，缩放保持 50%）；devicePixelRatio/visualViewport 比例/innerWidth 不变。15 项断言全部 PASS。
- **发布**：`dist\agentero-ink-dsh-0.3.0-ink.5.tgz`（8,619 B，SHA-256 `6ca892f5…fe8b777`）经 `plugin_manager install_bundle` 安装到 `desktop` profile，返回 `application: applied`；回读五包均 `0.3.0-ink.5`，bundles 仍为 `… agentero-ink-dsh`（无 `agentero-dsh`）。本轮真机验收只读打开论文并改变视口缩放/滚动，不写 vault、不产生导出文件；`ink05test`、无头 Edge、CDP keeper、9231/56402 端口已清理。下次同步上游时把 `nextPdfWheelZoom`、`enableWheel={false}` 与相关测试当作本分叉必须保留的改动。

## 7. 2026-12-15 追加功能：笔侧键快捷键与分档橡皮（`0.3.0-ink.7`）

- **用户闭环**：按确认的笔侧键映射（E = `Ctrl+Alt+Shift+E`，H = `Ctrl+Alt+Shift+H`）实现手写模式内画笔/橡皮切换、阅读态/手写态开关；要求按键不依赖输入法/字母大小写、长按只切换一次、输入框等可编辑区域不抢占、退出再进保留上次工具。橡皮宽度复用细/中/粗三个按钮，半径分别为 10 / 18 / 28 CSS px（命中为半径 + 笔迹半宽），圆环指示同步当前档位。
- **本分叉实现（上游同步时必须保留）**：`packages/pdf/src/client/ink-shortcuts.ts` 的动作类型增加 `toggle-tool`/`toggle-ink`，三修饰键（Ctrl+Alt+Shift、无 Meta）按 `event.code` 的 `KeyE`/`KeyH` 路由，且该分支 `event.repeat === true` 时返回 null（Ctrl+Z/Y 的 repeat 保持）；`pdf-panel.tsx` 提升 `inkTool` 状态、始终挂 keydown capture、增加 window `pointermove` capture 让悬停 PDF 面板获得 owner；`embed-reader.tsx` 接受受控 `inkTool/onInkToolChange`（无 prop 时本地回退），宽度回调不再把工具强制切回画笔；`ink-toolbar.tsx` 的宽度高亮按 `widthPx` 而非 tool；`ink-core.ts` 导出 `INK_ERASER_RADII` 与 `inkEraserRadiusPx`，`ink-layer.tsx` 的命中与圆环都使用该半径；`ink-core`/`ink-shortcuts` 单测同步更新。
- **身份/版本**：`tools/apply-identity.mjs`、`tools/pack-bundle.mjs`、元包 `package.json` + 四个 `workspace:^` 子包统一升至 `0.3.0-ink.7`；本轮曾构建中间包 ink.6 并装隔离 profile，复查长按 repeat 后为避免同版本覆盖而升为 ink.7 重新打包/安装（元包 9,277 B，SHA-256 `01CEA035…2CF51461`）。`git status` 以实际为准，归档证据在 `agentero-ink-dsh\docs\verification-0.3.0-ink.7\`（脚本、日志、13 张截图）。
- **验证**：`node --test packages/pdf/tests/{ink-core,ink-shortcuts,zoom}.test.mjs` **42/42**；`node scripts/test.mjs` **273 tests / 272 pass / 1 fail**（唯一仍是上游 `wave2-host.test.mjs` Windows `spawn EFTYPE`，非本分叉回归）；隔离 profile `ink07test` 真机三套脚本 `SHORTCUT_UX_OK`、`REPEAT_GUARD_OK`、`SHORTCUT_ERASER_OK` 全 PASS（含仅悬停 H、E 两向切换、输入框内忽略、退出重进保留、3 次 autoRepeat H/E 不改变状态、10/18/28 px 橡皮分界与圆环）。真实 `ink.json`（空 v2，36 B，SHA-256 `5AC36064…D8A52A68`）备份后逐字节还原；真实 Downloads 无测试导出件；临时 profile、无头 Edge、keeper 与端口已清理。
- **发布**：`dist\agentero-ink-dsh-0.3.0-ink.7.tgz` 经 `plugin_manager install_bundle` 返回 `application: applied`；desktop 五包均 `0.3.0-ink.7`，bundles 含 `agentero-ink-dsh` 不含 `agentero-dsh`。下次同步上游（若发布新版本）记得保留 `toggle-tool/toggle-ink`、repeat 过滤、受控 inkTool、hover owner 与 `inkEraserRadiusPx` 等改动及对应测试；完整经验见 ADR-0010、PB-006、L-016、L-017、V-20261215-17、R-014。

## 8. 2026-12-16 追加功能：数位板空格平移（`0.3.0-ink.8`）

- **用户闭环**：用户反馈 PDF 阅读模式中鼠标按住空格可显示小手拖动画布，数位板不行，希望一致。
- **根因**：上游 `packages/pdf/src/client/pan-drag.ts` 的 pointerdown 只接受 `event.pointerType === "mouse"`，数位笔 pointerdown 被丢弃；`pan-handler.tsx` 的空格归属仅靠 `host.matches(":hover")`、host 内焦点或 body 中性焦点，笔抬离悬停范围后 `:hover` 消失、焦点又常在外层 DSH SECTION，且 keydown 那一刻未认领就不会在指针进入时重新 arm。
- **本分叉实现（上游同步时必须保留）**：`pan-drag.ts` 增加 `isPanPointerType` 白名单（mouse、pen；touch 不 pan），pointerdown 使用该判断，armed/拖动中的兼容 mousedown 继续抑制；`pan-handler.tsx` 用 window capture `pointermove`/`pointerdown` 记录最后在 PDF host 内的指针（`pointerOnViewer`）并纳入 `ownsSpaceKey`；增加本地 `spaceHeld`，在非 editable、非交互目标上的无修饰空格 keydown 记 true，鼠标/笔 pointer 进入 host 且 `spaceHeld && !armedRef.current` 时 `setArmed(true)`；已 armed 时重复 keydown 只 preventDefault，不重复切换；keyup、`disarm`（window blur/visibilitychange）清 `spaceHeld` 与 armed；输入框/按钮等目标上的 Space 不记忆不抢占；手写模式 `disabled={props.inkMode}` 保持不变。新增 `packages/pdf/tests/pan-drag.test.mjs` 6 项。未改 `ink-*` 协议或宿主。
- **验证**：构建/类型检查 exit0；定向 `ink-core + ink-shortcuts + zoom + pan-drag` **48/48**；`node scripts/test.mjs` **279 tests / 278 pass / 1 fail**（唯一仍是上游 `wave2-host.test.mjs` Windows `spawn EFTYPE`）。隔离 profile `ink08test` 真机 `pan-acceptance.mjs` → `PAN_ACCEPTANCE_OK`、`pan-hold-first.mjs` → `PAN_HOLD_FIRST_OK`：mouse/pen + Space 150% 下精确平移、grab/grabbing/grab 光标、焦点在外层且 :hover=false 仍归属、先按 Space 后 mouse/pen 进入自动 arm 并拖动、输入框内 Space 后移入不 arm、无 Space 的 pen 不滚动。真实 `ink.json` 36 B SHA-256 `5AC36064…D8A52A68` 前后不变；真实 Downloads 无测试导出件。
- **打包与发布**：`tools/apply-identity.mjs`、`tools/pack-bundle.mjs`、元包 `package.json` + 四个子包统一升为 `0.3.0-ink.8`；`dist\agentero-ink-dsh-0.3.0-ink.8.tgz` **10,119 B** SHA-256 `94026c15daf4a69363a3d5b78ac36b39cb85e53922bf5dc8a6bc59777f5e0236`；pdf vendor 1,294,720 B SHA-256 `9e35a66d…f65b380d`。`plugin_manager install_bundle` → `application: applied`，desktop 五包均 `0.3.0-ink.8`，bundles 仍含 `agentero-ink-dsh` 不含 `agentero-dsh`。临时 `ink08test`/`edge-profile-08`/无头 Edge/CDP keeper 与端口已清理。下次同步上游须保留 `isPanPointerType`、`pointerOnViewer`/`spaceHeld` 逻辑及 `pan-drag.test.mjs`；完整经验见 ADR-0011、PB-007、L-018、V-20261216-18、R-015。
