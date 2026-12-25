# 开发、构建与发布

本仓库 `main` 分支是**可直接安装的分发版**（根目录本身就是 DSH bundle 元包）；完整源代码在同一个仓库的 `ink` 分支（或维护者本地工作区）。

## 仓库结构（main 分发分支）

| 路径 | 作用 |
| --- | --- |
| `package.json` | DSH bundle 元包清单：名称 `agentero-ink-dsh`、版本、`dsh.bundle.patch`、四个内嵌子包与宿主第三方运行依赖。四个子包通过 `bundleDependencies` 随包发布，**不是** Git/URL 子依赖 |
| `cordis.patch.yml` | 向 DSH 插入 `agentero-ink-host / -library / -notes / -pdf` 四行，默认无个人路径 |
| `node_modules/agentero-ink-dsh-{host,library,notes,pdf}/` | 四个已构建子包（已打 `0.3.0-ink.8` 版本号）的**内嵌分发副本**，随 Git 仓库/打包文件一起发布。`package.json` 的 `bundleDependencies` 声明它们，pnpm 安装 Git 仓库时直接使用这些内嵌包，不需要从 npm 或 GitHub Release 下载子包 |
| `vendor/*.tgz` | 四个子包的压缩归档，留作离线备份与 GitHub Release 附件；不再被 `package.json` 依赖引用 |
| `locale/*.json`、`icon.svg` | 插件管理器显示的名称/简介/图标 |
| `docs/` | 安装、设置、使用、排查与开发文档 |
| `CHANGELOG.md`、`NOTICE.md` | 版本变化、上游来源与许可提示 |

## 构建/验证环境

- Node.js v24.13.0、pnpm 11.28.5、Windows 11（本版本实际验证环境）。
- 运行依赖已在 npm 上；安装时由 pnpm 下载，不需要终端操作。
- 开发工作区（维护者本地）：

  ```text
  <repo-parent>/agentero-dsh-work/
    src/        pnpm workspace 源码（四包；构建产物 lib/ 不入 main 分发分支）
    dist/       打包产物 dist/vendor/*.tgz、meta tgz、manifest.json
    tools/      apply-identity.mjs（重命名/版本）、pack-bundle.mjs（打包）
    test-output/ 验收脚本、日志与截图（不放入分发仓库）
  ```

## 从源码构建（维护者）

```powershell
cd '<repo-parent>\agentero-dsh-work\src'
node scripts/build-all.mjs --noEmit    # 类型检查
node scripts/build-all.mjs             # 四个包：tsc + esbuild/tailwind 客户端
node scripts/test.mjs                  # 打包 .test.ts 后跑全部测试

cd '<repo-parent>\agentero-dsh-work'
node tools\pack-bundle.mjs             # 生成 dist\vendor\*.tgz 与 dist\agentero-ink-dsh-<ver>.tgz
```

- 不要用 `pnpm run build`（pnpm 11 的 `verifyDepsBeforeRun` 在旧 workspace 上可能重装依赖卡住）；直接用 Node 执行脚本。
- `0.3.0-ink.9` 已知测试情况：四包构建/类型检查 exit0；`node scripts/test.mjs` 全量 281 tests 中 280 通过，唯一失败仍是上游旧测试 `host/tests/wave2-host.test.mjs:635`（Windows 下 spawn `.mjs` 桩文件返回 502 而不是 200，与本插件改动无关）。另外在隔离 profile 和测试 Vault 上完成了长草稿真机验收：新增一笔、工具栏保存回执重渲染均不触发整页重绘；撤销/重做、橡皮、150% 缩放和保存后重新打开均正常；墨迹 PUT 成功响应从整份墨迹降为约 275 字节。
- 版本号出现在 `tools/apply-identity.mjs`、`tools/pack-bundle.mjs`、源码根/四子包 `package.json`、meta 的 `package.json`。发版前应保持一致并更新本仓库 `vendor`。

## 发布到 GitHub 的流程

1. 修改源码并构建、测试通过；更新版本号（如 `0.3.0-ink.9`）。
2. 运行 `node tools/apply-identity.mjs` 与 `node scripts/build-all.mjs`，再运行 `node tools/pack-bundle.mjs` 得到四个 `vendor` 包。
3. 新建/更新 `github-release/agentero-ink-dsh`：
   - `package.json`、`cordis.patch.yml`、`locale/`、`icon.svg`、`README.md`、文档；
   - 覆盖 `vendor/` 为新的四个 `.tgz`，并把它们解压到 `node_modules/agentero-ink-dsh-{host,library,notes,pdf}/`；同步版本号。
   - 根 `package.json` 的 `dependencies` 同时包含四个内嵌子包版本和宿主运行所需的第三方包（`@embedpdf/pdfium`、`@pdf-lib/fontkit`、`fflate`、`jpeg-js`、`mermaid`、`pdf-lib`、`tar`、`yaml`），并声明 `bundleDependencies` 为四个子包名。不要写 `file:`、Git 或 URL 形式的子依赖：pnpm 11 的 `blockExoticSubdeps` 会拒绝，且相对 `file:` 会按安装根目录而非包目录解析。
4. 将分发版推送到本仓库 `main`；为本次版本创建 GitHub Release（例如 tag `v0.3.0-ink.8`），可把四个 `vendor/*.tgz` 作为离线附件上传（不再参与安装）。
5. 把源码分支（如 `ink`）推送到同一仓库作为源码参考。
6. 在**全新隔离 profile / 另一台机器**里按 [INSTALL.md](INSTALL.md) 实际走一遍：添加 GitHub 地址 → 重启确认 → 设置 Vault/CLI → 打开 PDF → 手写/撤销/橡皮/数位板平移/导出 → 验证导出 PDF。
7. 在 GitHub Releases 记录版本号、变更和验证摘要。

### `0.3.0-ink.8` 的 GitHub 直装说明

- 根包已用 `bundleDependencies` 内嵌四个子包，并把宿主第三方依赖放在顶层 `dependencies`。DSH 的「添加插件」输入 `https://github.com/NickeyJin/agentero-ink-dsh` 后，pnpm 会克隆 `main`、读取内嵌子包并从配置的 npm 镜像安装普通第三方依赖。`0.3.0-ink.8` 已在全新 profile 实测安装成功、启动日志出现 `[agentero] plugin loaded`、页面能打开 Agentero 文献/笔记入口。
- 修改版本或依赖后，先在本地执行 `npm pack --ignore-scripts` 检查 tar 必须包含 `node_modules/agentero-ink-dsh-*`，再提交并推送；更新 `node_modules/agentero-ink-dsh-*` 时要确保版本与根包一致。
- 如果以后升级 pnpm 或改变打包方式，重新在全新 profile 验证 `dsh plugin add https://github.com/NickeyJin/agentero-ink-dsh`；仅看 GitHub 页面能打开不代表可安装。

## 本地隔离安装调试（不污染主桌面）

维护者可用 DSH CLI 新建临时 profile：

```powershell
$dsh = '<DSH-install>\resources\runtime\cli\bin\dsh.cmd'
& $dsh --profile inkdev --from-default-profile web --dump-config
& $dsh plugin --profile inkdev add 'https://github.com/NickeyJin/agentero-ink-dsh' --reporter=append-only
& $dsh --profile inkdev --host 127.0.0.1 --port 56410 --no-open
```

注意：CLI 的 `dsh plugin add` 会直接走 pnpm；DSH 桌面「添加插件」还会做插件清单校验和可选重启提示。验证完毕删除临时 profile 目录，不要把临时日志/Token 提交到仓库。

## 上游同步

本分叉不会自动跟随上游。维护者在源码工作区用 `scripts/check-upstream.mjs --probe` 检查上游改动后，在独立分支合入并解决冲突、重跑全部测试与真机验收，再按上面流程发布新版本。历史同步记录与经验条目保存在维护者本地经验库，不随分发仓库公开。

## 安全提醒

- 不要提交任何真实知识库、论文全文、个人路径、API Key、DSH 登录/会话文件、浏览器用户目录。
- 测试导出会写到当前用户 Downloads，验收后记得删除测试导出件并恢复真实 `ink.json`（如使用真实 Vault 做测试）。
