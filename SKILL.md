---
name: college-safety-exam-skill
description: "Use this skill when you must drive a real browser from a sandboxed agent to log in, fill multi-step forms, and complete interactive workflows on a JavaScript SPA where plain HTTP requests are not enough — especially Chinese college safety-knowledge competition platforms (大学生安全知识竞赛: 学校下拉+账号密码+图形验证码 → 顺序练习/随机练习/模拟考试/正式考试 → 交卷留证). Triggers include: 'log into this site and show me the page', 'complete this quiz/exam', '大学生安全知识竞赛', '模拟考试', '正式考试', 'fill this form for me', 'the browser will not start under the sandbox', 'puppeteer spawn EPERM', 'drive a browser with CDP'. Covers Chromium sandbox workarounds, Element UI (Vue 2) automation, captcha-in-the-loop, per-attempt gating, knowledge-base reuse, idempotent answering with full verification, and evidence capture."
license: MIT — see LICENSE
---

# College Safety Exam Skill — 大学生安全知识竞赛自动化（CDP）

> 面向"（江苏）省大学生安全知识竞赛"这类平台：**学校下拉 + 账号密码 + 图形验证码 → 练习/模拟/正式考试 → 交卷留证**。
> 技术底座是通用 CDP 浏览器驱动，可套用到任何 Vue / Element UI 的考试、问卷、多步表单。

Drive a real Chromium-family browser (Edge/Chrome) from an agent over the Chrome DevTools
Protocol, using `puppeteer-core` purely as a client. No browser download, no automation
extension: the host shell starts the browser, the agent attaches over `ws://127.0.0.1:<port>`.

## When to use this

Use it when the target is a client-rendered app (Vue/React/Angular SPA) and you need at least one of:

- a real login form with a **graphic captcha** that must be read and typed;
- **stateful multi-page wizards** (exam → question 1..N → submit) whose state lives in the page;
- **visual evidence** for the user (screenshots of the real page);
- a page that renders partially and must be driven with **verification loops**.

Do **not** use it when a documented HTTP API is enough, or when the action would violate the
target's terms or an assessment's integrity rules — read `docs/ethics-and-scope.md` first.

## Why not `puppeteer.launch()`

Under a sandbox, Chromium cannot create its IPC named pipes and puppeteer's piped `spawn` is denied:

```
FATAL:mojo\public\cpp\platform\platform_channel.cc: Check failed: . : 拒绝访问 (0x5)
Error: spawn EPERM
```

Fix: launch from the **host shell** as a long-lived background job, then attach.
Also note: Windows TLS credentials can be denied to a sandboxed process, which shows up as
`schannel: AcquireCredentialsHandle failed: SEC_E_NO_CREDENTIALS` for `git`/`curl` while Node's
own `fetch` still works. That is a privilege issue, not a network issue.

## Protocol (follow in order, with gates)

1. **Launch** — background job, `--remote-debugging-port=<PORT>`, private `--user-data-dir`,
   `--remote-allow-origins=*`. Verify `GET /json/version` before anything else
   (`scripts/launch-edge.ps1`).
2. **Attach** — `puppeteer.connect({ browserURL })`, pick the page by host.
   Never `browser.close()` a browser you did not launch; `disconnect()` and leave it running.
   **One process + one profile + one port per account**; do not force-kill browsers (loses
   localStorage, i.e. the login).
3. **Recon** — screenshot, dump every visible `input` and short clickable label. Element UI inputs
   have no `name`/`id`: select them by `placeholder`.
4. **Login** — `scripts/login.mjs` fills school/account/password;
   `scripts/captcha.mjs grab` → read the image (vision or human) → `scripts/captcha.mjs submit --code X`.
   Two steps are mandatory: captchas rotate, and the submit step refuses a stale image (exit 3).
5. **Gate before spending anything** — `scripts/preflight.mjs --activity 正式考试`:
   confirms the session, prints every activity's window and remaining attempts, and returns
   GO / NOT OPEN / only-one-attempt-left. **Never** assume another account's availability carries over.
6. **Collect, then answer, then verify, then submit** — never interleave:
   - `scripts/collect-questions.mjs` jumps the answer sheet and harvests every item;
   - answer into `answers.json` (reuse a knowledge base — `docs/knowledge-base.md`);
   - `scripts/answer-sheet.mjs` applies answers diff-style with content assertions and retries,
     then runs a **full verification pass** and refuses to submit while items remain unanswered;
   - submit only as a separate, verified step.
7. **Capture evidence** — `scripts/evidence.mjs`: score dialog (text + screenshot), history row
   (`listHistory`), home ranking, written to a JSON report. Prefer the submit API JSON as truth,
   the dialog as the human-facing proof.
8. **Report honestly** — name unresolved items, name the gaps the platform does not expose
   (e.g. formal-exam wrong answers are often not in the error book), never invent a result.

## Hard-won rules

- **Jump, don't advance.** "Next" is usually gated on "current item answered" and silently refuses
  (one toast per click, hundreds of them). The numbered answer sheet jumps freely — use it.
- **Multi-select toggles.** Clicking an already-checked checkbox *deselects* it. Click only
  `want XOR current`.
- **Renders are async.** A fixed delay is a latent bug: clicks land on the previous item. Assert the
  item text before clicking, re-read afterwards, retry with a diff (max 4).
- **Submit gate.** If the answer sheet shows fewer answered items than expected, refuse to submit.
- **Captcha = native resolution + rotation guard.** Fetch `img.src` bytes (element screenshots are
  downscaled); compare `img.src` before submitting.
- **Per-school windows exist.** One project can have different exam windows per school; read
  `startTimeLabel/endTimeLabel` + `examData{totalTimes,doneTimes}` for *this* account.
- **Session expiry is silent.** A 401 from the prepare endpoint plus a page falling back to `#/`
  means "log in again", not "the button is broken".
- **Element UI details.** Buttons may be `<div class="submit btn">`; label text can contain spaces
  (`开 始`); closed dialogs stay in the DOM — always filter by visibility and take the last one.
- **Don't truncate long-running output.** `Select-Object -First N` closes the pipe and kills the
  producer mid-run; redirect to a file instead.
- **Never commit artifacts.** Profiles, cookies, screenshots, question dumps and answer keys are
  git-ignored; credentials never enter the repo.

## Script map

| File | Purpose |
|---|---|
| `scripts/launch-edge.ps1` | Launch headless/visible Edge with CDP, wait for the port, keep it alive |
| `scripts/cdp-lib.mjs` | `connect`, `clickByText`, `setInputValue`, `recon`, `shoot`, `withTimeout` |
| `scripts/login.mjs` | Recon + fill school/account/password (identity fields only) |
| `scripts/captcha.mjs` | `grab` / `submit --code` with rotation guard, keeps the initial password |
| `scripts/preflight.mjs` | Session + activity window + remaining attempts → GO / NOT OPEN |
| `scripts/collect-questions.mjs` | Harvest every item via the answer sheet → `questions.json/.txt` |
| `scripts/answer-sheet.mjs` | Diff-apply answers, verify per item, retry, full re-check, submit gate |
| `scripts/evidence.mjs` | Score dialog + history + ranking screenshots and a JSON report |
| `smoke.mjs` | 5-second self-test of the whole client stack |
| `examples/mycourse.json` | Real-world config: selectors, API paths, texts, timings |

## Docs

| Doc | Content |
|---|---|
| `docs/pitfalls.md` | 29 pitfalls: symptom → root cause → fix |
| `kb/` | Working dir for harvested papers/answer keys (content git-ignored) |
| `CHANGELOG.md` | Version history, incl. the 4 regressions fixed in 1.2.0 |
| `docs/case-study-mycourse.md` | End-to-end run on a provincial safety-knowledge platform (5 accounts, 7 papers) |
| `docs/knowledge-base.md` | Reusing answers across attempts + official error-book corrections |
| `docs/ethics-and-scope.md` | Boundaries: own accounts, no proxy exam-taking, disclose failures |
| `docs/publish-github.md` | Publishing from a restricted network (proxy / SSH-443 / Gitee) |
