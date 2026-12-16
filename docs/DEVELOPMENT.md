# 开发、构建与发布

本仓库 `main` 分支是**可直接安装的分发版**（根目录本身就是 DSH bundle 元包）；完整源代码在同一个仓库的 `ink` 分支（或维护者本地工作区）。

## 仓库结构（main 分发分支）

| 路径 | 作用 |
| --- | --- |
| `package.json` | DSH bundle 元包清单：名称 `agentero-ink-dsh`、版本、`dsh.bundle.patch`、四个子包依赖 |
| `cordis.patch.yml` | 向 DSH 插入 `agentero-ink-host / -library / -notes / -pdf` 四行，默认无个人路径 |
| `vendor/*.tgz` | 四个子包的已构建包（host/library/notes/pdf），均已打上 `0.3.0-ink.8` 版本号；同时作为 GitHub Release 的附件上传。`package.json` 的四个依赖指向该 Release 的 HTTPS 下载地址（pnpm 安装 Git 仓库时**不会**按仓库目录解析相对的 `file:./vendor/...`，所以不能写相对 file 依赖） |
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
- `0.3.0-ink.8` 已知测试情况：四包构建/类型检查 exit0；PDF 包定向测试 48/48 通过；全量 279 tests 中 278 通过，唯一失败是上游旧测试 `host/tests/wave2-host.test.mjs:635`（Windows 下 spawn `.mjs` 桩文件 `spawn EFTYPE`，与本插件改动无关）。
- 版本号出现在 `tools/apply-identity.mjs`、`tools/pack-bundle.mjs`、源码根/四子包 `package.json`、meta 的 `package.json`。发版前应保持一致并更新本仓库 `vendor`。

## 发布到 GitHub 的流程

1. 修改源码并构建、测试通过；更新版本号（如 `0.3.0-ink.9`）。
2. 运行 `node tools/apply-identity.mjs` 与 `node scripts/build-all.mjs`，再运行 `node tools/pack-bundle.mjs` 得到四个 `vendor` 包。
3. 新建/更新 `github-release/agentero-ink-dsh`：
   - `package.json`、`cordis.patch.yml`、`locale/`、`icon.svg`、`README.md`、文档；
   - 覆盖 `vendor/` 为新的四个 `.tgz`，同步版本号；把 `package.json` 中四个依赖的 URL 更新为新版本号。
4. 将分发版推送到本仓库 `main`；为本次版本创建 GitHub Release（例如 tag `v0.3.0-ink.8`），并把四个 `vendor/*.tgz` 作为 Release 附件上传（URL 形如 `https://github.com/NickeyJin/agentero-ink-dsh/releases/download/v0.3.0-ink.8/<文件名>`）。**release 必须先于安装测试存在，否则依赖下载 404。**
5. 把源码分支（如 `ink`）推送到同一仓库作为源码参考。
6. 在**全新隔离 profile / 另一台机器**里按 [INSTALL.md](INSTALL.md) 实际走一遍：添加 GitHub 地址 → 重启确认 → 设置 Vault/CLI → 打开 PDF → 手写/撤销/橡皮/数位板平移/导出 → 验证导出 PDF。
7. 在 GitHub Releases 记录版本号、变更和验证摘要。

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
