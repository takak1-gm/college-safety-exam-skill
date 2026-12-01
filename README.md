# college-safety-exam-skill

**大学生安全知识竞赛 skill** · CDP browser automation for Chinese college safety-knowledge exams
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](package.json)

> 让 Agent 通过 CDP 驱动一台**真实的** Edge/Chrome：带验证码登录、开考前校验次数与时间窗、批量读题、
> 带校验作答、留证截图、安全交卷。不需要下载浏览器内核，不需要装自动化插件——
> 浏览器由宿主 shell 启动，Agent 只做 CDP 客户端。

**TL;DR (English)** — A publishable agent skill for driving a real Chromium browser over the
Chrome DevTools Protocol from a *sandboxed* agent: launch Edge from the host shell as a background
job, attach with `puppeteer-core` (connect-only, never `launch`), read a rotating captcha in two
steps, gate every attempt on window + remaining tries, harvest items via the answer sheet, apply
answers diff-style with per-item assertions, verify the whole sheet before submitting, then capture
score / history / ranking as evidence.

---

## 为什么需要它

`puppeteer.launch()` 在受限沙箱里必然失败——Chromium 的多进程 IPC 走命名管道，被拒后直接 FATAL：

```
FATAL:mojo\public\cpp\platform\platform_channel.cc: Check failed: . : 拒绝访问 (0x5)
Error: spawn EPERM            # child_process.spawn(..., {stdio:'pipe'})
```

这个 skill 把"启动"和"驱动"拆开：宿主负责起浏览器（后台任务，长期存活），Agent 只负责连接。

## 30 秒上手

```bash
npm i                                     # 只要客户端，不下载浏览器

pwsh -ExecutionPolicy Bypass -File scripts/launch-edge.ps1 -Port 9224 -Visible

node scripts/login.mjs   --config examples/mycourse.json            # 侦察 + 填身份字段
node scripts/captcha.mjs --config examples/mycourse.json grab       # 存验证码（原生分辨率）
node scripts/captcha.mjs --config examples/mycourse.json submit --code AB12   # 带轮换守卫提交

node scripts/preflight.mjs --config examples/mycourse.json --activity 正式考试 # GO / NOT OPEN

node scripts/collect-questions.mjs --config examples/mycourse.json --out .tmp/r1
node scripts/answer-sheet.mjs      --config examples/mycourse.json --out .tmp/r1 --answers answers.json
node scripts/answer-sheet.mjs      --config examples/mycourse.json --out .tmp/r1 --answers answers.json --submit
node scripts/evidence.mjs          --config examples/mycourse.json --out .tmp/r1 --activity 正式考试
```

## 目录

| 路径 | 内容 |
|---|---|
| `SKILL.md` | Agent 面向的 8 步协议（含关口）+ 硬规则 |
| `scripts/launch-edge.ps1` | 启动 headless/可见 Edge，等端口就绪，后台保活 |
| `scripts/cdp-lib.mjs` | `connect`/`clickByText`/`setInputValue`/`recon`/`shoot`/`withTimeout` |
| `scripts/login.mjs` | 侦察 + 学校下拉 + 账号密码 |
| `scripts/captcha.mjs` | `grab` / `submit --code`，带 `img.src` 轮换守卫，保留初始密码 |
| `scripts/preflight.mjs` | 会话 + 活动时间窗 + 剩余次数 → GO / NOT OPEN |
| `scripts/collect-questions.mjs` | 按答题卡跳题抓全卷 |
| `scripts/answer-sheet.mjs` | 差量作答、逐题断言、重试、全量复核、提交门禁 |
| `scripts/evidence.mjs` | 成绩弹窗 + 历史记录 + 校内排名截图与 JSON 报告 |
| `smoke.mjs` | 5 秒自检整套客户端栈 |
| `examples/mycourse.json` | 真实站点配置（选择器 / 接口 / 文案 / 时序） |
| `docs/pitfalls.md` | **29 个坑**：现象 → 根因 → 修法 |
| `kb/` | 本地题库/答案工作目录（内容不入库，只留 `kb/README.md`） |
| `CHANGELOG.md` | 版本记录（1.2.0 修了 4 个真实回归） |
| `docs/case-study-mycourse.md` | 某省安全知识竞赛平台端到端复盘（5 账号 / 7 场次） |
| `docs/knowledge-base.md` | 跨场次复用答案 + 官方错题本纠偏 |
| `docs/ethics-and-scope.md` | 使用边界 |
| `docs/publish-github.md` | 受限网络下发布到 GitHub（代理 / SSH-443 / Gitee） |

## 实战成绩（同一平台，2026-10-29）

| 账号（脱敏） | 场次 | 得分 | 错题 | 用时 |
|---|---|---|---|---|
| 2647****39 | 模拟 ① / 模拟 ② | 96 / **100** | 4 / 0 | 7分15秒 / 3分14秒 |
| 2647****39 | 正式 ① | 98 | 2 | 6分27秒 |
| 2647****38 | 正式 ① | 98 | 2 | 7分15秒 |
| 2647****40 | 正式 ① | 98 | 2 | 6分53秒 |
| 2647****41 | 正式 ① | 97 | 3 | 6分56秒 |
| 1311****01 | 模拟 ① | 99 | 1 | 6分42秒 |

关键指标：**后续 5 场全部做到 100/100 已答、0 题未决**（首场曾有 11 题因渲染竞态漏答，
修复方式见 `docs/pitfalls.md` §22）。

## 适用边界

- 只操作**你自己有权操作**的账号；正式评价类考核请优先本人完成（判断准则见 `docs/ethics-and-scope.md`）。
- `questions*` / `answers*` / `cookies*` / `profiles/` / `out*/` / `*.png` 已在 `.gitignore` 排除——
  **题库与答案不要公开分发**。
- 验证码是为了拦机器人；本 skill 只把验证码交给"你本人或你授权的视觉环节"读取，不提供破解。

## 发布到 GitHub

仓库已就绪（作者署名 `takak1-gm <2158308528@qq.com>`，默认分支 `main`，远端已配置）：

```bash
# HTTPS（当前网络下可用）
git push -u origin main

# 或 SSH over 443（github.com:443 不通时）
git remote set-url origin git@github.com:takak1-gm/college-safety-exam-skill.git
git push -u origin main
```

若远端仓库还不存在，先在 GitHub 建空仓库（不要勾选 README/License），或：

```bash
gh repo create college-safety-exam-skill --public --source=. --push
```

网络受限时（`github.com:443` 直连超时）见 `docs/publish-github.md`：本地代理、SSH over 443、Gitee 中转。

发布前三查：`grep -riE "password|token|学号|身份证" .` 应为空；`git status --short` 不应出现 `.tmp/`、`*.png`、`answers*.json`；`docs/` 案例已脱敏。

## License

MIT
