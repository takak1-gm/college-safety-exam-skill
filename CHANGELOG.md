# Changelog

所有改动按 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 组织，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.2.0] — 2026-12-01

一次真实运行（某省大学生安全知识竞赛平台，5 个账号 / 8 场考试）暴露的问题，全部修完并回归验证。

### Fixed

- **`preflight.mjs` 误判"考试未开放"**：`preparePaper` 对请求体敏感，传 `{userActivityId}`
  会返回 `104 您暂不能参与哦`，而页面自身发 `{}` 是 200。现在两种 body 都试，任一拿到试卷规格即判定可用，
  并把每次尝试记录在 `prepare.attempts` 里。**这个 bug 曾导致一整轮"以为没开放"的错误结论。**
- **`login.mjs` 学校下拉选不中**：只匹配 `.el-select-dropdown__item` 在 Edge 158 上返回 `null`，
  学校为空→登录被拒。现在改为在 `.el-select-dropdown / .el-popper / [role=listbox]` 容器内按可见性匹配，
  失败重试 3 次 + `Enter` 键盘兜底，最后读回 `input.value` 断言并打印 `matches request: true/false`。
- **`login.mjs` 验证码图不可读**：改用与 `captcha.mjs` 相同的原生分辨率取图（`fetch(img.src)` → base64 落盘），
  并写出 `captcha_src.txt` 供轮换守卫比对。
- **`loadConfig()` 遇 BOM 直接崩**：Windows 侧写配置常带 UTF-8 BOM，`JSON.parse` 报
  `Unexpected token '﻿'`。现在自动剥掉首字符 `\uFEFF`。

### Added

- `kb/` 目录约定（内容在 `.gitignore` 中排除，只保留 `kb/README.md`）：题库与答案放这里，
  不要放会被清理的临时目录。
- `docs/pitfalls.md` 新增 §26–§29：BOM、临时目录蒸发、浏览器自动升级导致选择器失效、
  "接口通了≠传参对了"（prepare 类接口的 payload 陷阱）。

### Verified

- 8 个脚本 `node --check` 全通过；`package.json` / `examples/*.json` 可解析且无 BOM。
- 正式考试流程用**发布版脚本**跑通：`preflight → collect-questions → answer-sheet（两遍复核）→ evidence`，
  100/100 已答、0 题未决，交卷得分 98（第 116 名）。

## [1.1.0] — 2026-10-29

### Added

- `scripts/captcha.mjs`：两段式验证码（`grab` / `submit --code`），带 `img.src` 轮换守卫。
- `scripts/preflight.mjs`：会话 + 活动时间窗 + 剩余次数的开考门前检查。
- `scripts/evidence.mjs`：成绩弹窗 / 历史记录 / 校内排名截图，并输出 `evidence.json`。
- `docs/knowledge-base.md`：跨场次复用答案 + 官方错题本纠偏。
- `docs/publish-github.md`：受限网络下发布（本地代理 / SSH over 443 / Gitee 中转）。
- `scripts/answer-sheet.mjs` 升级：题干断言 + 差量点击 + 4 次重试 + 全量复核 + 提交门禁。

### Changed

- 配置改为相对包根解析（`defaultConfigPath()`），可从任意工作目录运行。
- 仓库重命名为 `college-safety-exam-skill`，SKILL.md 描述加入中文触发词。

## [1.0.0] — 2026-10-29

- 首个版本：CDP 浏览器驱动 + Element UI 自动化 + 登录/验证码 + 采集/作答/交卷 + 25 条踩坑文档。
