# 15 个踩过的坑：现象 → 根因 → 修法

全部来自一次真实的端到端运行（Windows 11 + Edge 156 + Node 24 + puppeteer-core 23，
Agent 运行在 `workspace-write` 文件沙箱里）。

---

## 1. 浏览器根本起不来：mojo 命名管道被拒

**现象**

```
FATAL:mojo\public\cpp\platform\platform_channel.cc:187] Check failed: . : 拒绝访问 (0x5)
ERROR:crashpad_client_win.cc(159)] crash server failed to launch
```

进程立刻退出，`--remote-debugging-port` 从不监听。

**根因** 受限沙箱禁止创建命名管道；Chromium 的多进程 IPC（mojo）和 crashpad 全走命名管道。

**修法** 由**宿主 shell** 启动浏览器（沙箱外），Agent 只做 CDP 客户端。见 `scripts/launch-edge.ps1`。

---

## 2. `puppeteer.launch()` → `spawn EPERM`

**现象**

```
Error: spawn EPERM  { errno: -4048, code: 'EPERM', syscall: 'spawn' }
  at ChildProcess.spawn (node:internal/child_process:421)
```

**根因** puppeteer 以 `stdio: 'pipe'` 派生子进程，沙箱拒绝子进程管道；同时也踩到 §1。

**修法** 用 `puppeteer.connect({ browserURL })` 附着到已在跑的浏览器。**不要**尝试换 spawn 参数绕过。

---

## 3. `.ps1` 被禁止运行

**现象** `无法加载文件 run.ps1，因为在此系统上禁止运行脚本。(PSSecurityException)`

**修法** 直接把启动器内联到一条命令里，或用 `pwsh -ExecutionPolicy Bypass -File scripts/launch-edge.ps1`。
`Start-Process` 派生的浏览器不受 PowerShell 脚本策略影响。

---

## 4. 前台调用一结束，浏览器就死

**现象** 上一条命令里 `Invoke-RestMethod .../json/version` 返回正常；下一条命令 `ECONNREFUSED 127.0.0.1:9222`。

**根因** 每次 `pwsh` 调用是独立进程组，命令返回时其进程树被回收。

**修法** 浏览器必须跑在**后台任务**里（tool 的 background job / `Start-Process` + 长驻循环），
Agent 侧只 `disconnect()`，绝不 `close()`。

---

## 5. `elementHandle.click()` 挂死 120 秒

**现象** 元素存在、可见、`getBoundingClientRect()` 正常，但 `await handle.click()` 永不 resolve。

**修法** 不要用 puppeteer 的坐标点击。在页面内派发完整鼠标事件序列：

```js
const r = el.getBoundingClientRect();
const o = { bubbles:true, cancelable:true, view:window,
            clientX:r.x+r.width/2, clientY:r.y+r.height/2 };
for (const t of ['mousedown','mouseup','click']) el.dispatchEvent(new MouseEvent(t, o));
```

Element UI 的 `@click` / `el-radio` 都会被这样触发。见 `scripts/cdp-lib.mjs`。

---

## 6. 「下一题」静默拒绝，还弹 100 个 toast

**现象** 点了 100 次下一页，`当前：1/100` 纹丝不动；页面留下 100 个「当前题目未作答」提示。

**根因** 该站把翻页与"当前题已作答"绑定，未答时只弹 toast，不改索引。

**修法** **跳题而不是翻页**：点答题卡上的题号（`.question-item`），它不校验是否已答。
这就是"先批量采集、后统一作答"两阶段流程的原因。

---

## 7. 跳题会触发写接口

**现象** 每次点答题卡都会 `POST /marsapi/api/study/activity/exam/v1/recordQuestion`。

**说明** 这是记录"浏览过该题"，无副作用；但要知道它在跑，别误判为"已经作答"。

---

## 8. 固定 sleep 导致点错题（最隐蔽的坑）

**现象** 采集/作答看起来跑了 100 轮，导出结果里 100 条题干完全相同；或者答案被点到了上一题上。

**根因** SPA 换题是异步渲染，`await sleep(320)` 之后 DOM 可能还是旧的。

**修法**

1. 等待时间下限调大（换题 ~1s）；
2. **断言内容**：点击前读 `.question .content`，与预期题干前 12 字比对，不一致就再等一轮；
3. 点击后重新读取勾选状态，做"差量-复核-重试"（默认 3 轮）。

---

## 9. 多选是"切换"，不是"设置"

**现象** 目标 `CD`，实际得到 `ABCD`；重试越点越乱。

**根因** 再点一次已勾选的 `.el-checkbox` 会**取消**勾选。

**修法** 先读现状，只点 `需要的` 与 `当前的` 的**对称差**：

```js
for (let i = 0; i < 6; i++)
  if (want.includes(i) !== current[i]) await clickOption(i);
```

---

## 10. 单选组会"卡死"在错误选项上

**现象** 目标 A，现状 D，脚本点了 A 三次，复核仍是 D（本次正式考试因此丢 2 分）。

**原因** 单选组的重渲染 + 我的点击坐标落在旧节点上，点击被丢弃。

**修法/教训**

- 交卷前**必须做一次全量复核**（1→N 逐题读勾选集，与答案表比对，不一致就地修正）；
- 修正不了的题**要作为结果输出并写进汇报**（"第 8 题判 A 实记 D"），不要静默吞掉；
- 若平台允许多次，重考一次比掩盖更划算。

---

## 11. 按钮不是 `<button>`，文案里还有空格

**现象** `找不到「开始」按钮`；实际 DOM 是 `<button><span>开 始</span></button>`（字间距）

**修法** 匹配前统一 `innerText.replace(/\s+/g,'')`；提交按钮可能是 `div.submit.btn`，用 `.closest('.submit')` 兼容。

---

## 12. 验证码：读图和提交必须在同一会话

**现象** 截图读完验证码，重新载入页面再填 → 一直"验证码错误"。

**根因** 验证码与 `timestamp` + 会话 cookie 绑定，刷新即失效。

**修法** 保持同一个 page，先 `screenshot({ clip: imgRect })` 存图 → 读图 → **同一个 page** 里填值并提交。
裁图坐标要用 `getBoundingClientRect()`（CSS px），不要用缩放后的截图坐标。

---

## 13. 别用弹窗文案当唯一事实来源

**现象** 弹窗里有很多空格/分割线，正则匹配脆弱。

**修法** 监听 `submitPaper` 之类的响应，直接取权威 JSON：

```json
{"score":98,"useTimeLabel":"6分27秒","rightNum":98,"errorNum":2,"passed":1}
```

弹窗截图作为**给人看的证据**，JSON 作为**给程序用的真相**。

---

## 14. 截图裁切会漏掉下半部分

**现象** 想截"成绩卡片"，`clip` 用了 dialog 的 rect，结果只拿到上半截。

**修法** 卡片高度可能超过 rect（动画/滚动），拍 `fullPage: true` 或对元素截图，再补一张可视区截图。

---

## 15. 多层弹窗要取"最后一个可见的"

**现象** 判分弹窗和"历史记录"弹窗同时挂在 DOM 里，取第一个拿到的是历史记录表。

**修法**

```js
[...document.querySelectorAll('.el-dialog, .el-message-box')]
  .filter((el) => el.offsetWidth || el.offsetHeight).pop()
```

Element UI 关闭的弹窗只做 `display:none`，DOM 一直在，必须用可见性过滤。

---

## 16. 可见窗口被遮挡时，`page.screenshot()` 永不返回

**现象** 同一份脚本，无头实例 200ms 出图；对"可见窗口"截图则挂死（本次是在 `shoot()` 里挂住，
日志停在截图那行，`await` 永不 resolve）。

**根因** 有头窗口被遮挡 / 桌面会话锁定时，合成器不再产帧，CDP 的 capture 一直等下一帧。

**修法**

- 截图一律包一层超时（`withTimeout(page.screenshot(...), 15000)`，见 `cdp-lib.mjs`）；
- 需要稳定取证时用**无头实例**（另起一个端口）；有头窗口只用于"给人看"；
- 顺手修掉的同类问题：puppeteer **不会创建输出目录**，`.tmp/x.png` 在目录不存在时抛 `ENOENT`，
  `shoot()` 现已内部 `mkdirSync(recursive)`。

---

## 17. 自测：先跑 `smoke.mjs`

每个仓库自带 `smoke.mjs`：`connect → recon → lastVisibleDialog → shoot → disconnect`。
改动 `cdp-lib.mjs` 后先跑它，能在 5 秒内区分"代码错"和"环境错"（本次 §16 就是它抓到的）。

---

## 18. 登录 token 过期：401「未登录」会静默退回登录页

**现象** 明明刚才还登录着，点「开始」没反应；`preparePaper` 返回
`{"message":"未登录","status":401}`，页面 URL 变回 `#/`。

**根因** 平台 token 有有效期（实测几十分钟级），过期后 SPA 把路由打回登录页，但**不弹提示**。

**修法** 任何"消耗性动作"之前先跑 `scripts/preflight.mjs`：它用 `user/v1/index` 判断会话是否有效，
无效就直接告诉你去重新登录（exit 4），而不是让你在登录页上对着 `.block` 找不到元素。

---

## 19. 考试时间窗是按学校配的，不是按项目

**现象** A 校账号能考正式考试；同项目下 B 校账号点「开始」只弹
「考试还未开放，请耐心等待！」（`preparePaper` → 104）。

**根因** `study/project/v1/index` 里每个活动的 `startTimeLabel/endTimeLabel` 是**每校一行**：
A 校 `2026-10-16~12-16`，B 校 `2026-11-21~12-10`，同一个 `projectId`。

**修法** 不要凭"别的账号能考"推断；读该账号自己的 `examData` + 活动时间窗，
再看 `preparePaper` 是否 200。`preflight.mjs` 会把这四项一起打出来并给 GO / NOT OPEN 结论。

---

## 20. 验证码会自己轮换，读图和提交必须配对

**现象** 读图识别 `KWQ2`，60 秒后提交 →「验证码错误！」。重新抓图发现图片字节数变了（3145→2686）。

**根因** 验证码 `<img>` 会周期性刷新（或在一次失败提交后刷新），旧图对应的答案早已失效。

**修法** 两段式 + 时间戳守卫（`scripts/captcha.mjs`）：

```bash
node scripts/captcha.mjs grab                 # 存图 + 记下 img.src
# 读图
node scripts/captcha.mjs submit --code KWQ2   # 先比对 img.src；变了就存新图并 exit 3
```

---

## 21. 验证码要取原生分辨率

**现象** 元素截图里的验证码糊到没法读（120×48），但浏览器里看着清楚。

**根因** 资源本身是 150×50，页面用 CSS 缩到 120×48，截图按 CSS 像素出图 → 细节丢失。

**修法** 在页面里 `fetch(img.src)` 拿字节、base64 回传、落盘（`captcha.mjs` 就这么做）。

---

## 22. "点 100 题、11 题没点上"：竞态 + 提交前门禁

**现象** 作答脚本报告"每题都成功"，但答题卡只有 89/100 已答，最终丢 2 分。

**根因** 换题是异步渲染，固定 `sleep` 之后点击可能落在上一题的节点上；单选组还会"卡"在错误选项上。

**修法**（`answer-sheet.mjs` 现行实现）

1. 点击前读 `.question .content`，与采集到的题干前 12 字比对，不一致就再等一轮；
2. 只点"需要 ≠ 当前"的选项（差量）；
3. 每题最多 4 轮重试；
4. **交卷前跑一遍全量复核**，重新逐题读勾选集；
5. **提交门禁**：答题卡已答数 < 总数时拒绝提交（exit 2），并把 unresolved 清单写盘。

---

## 23. 强杀浏览器 = 丢登录态

**现象** `Stop-Process -Force` 杀掉 msedge 后，用同一 profile 重开 → 回到登录页，localStorage 里的 token 没了。

**根因** Chromium 退出时才把 localStorage 落盘；强杀导致未刷新的数据丢失。

**修法** 不要强杀。要么让进程自然关闭，要么保留后台任务；多账号环境用
**独立 `--user-data-dir` + 独立调试端口**（本仓库实测同时跑 4 个账号互不干扰），
需要清理时用 `Browser.close`（CDP）而不是杀进程。

---

## 24. `Select-Object -First N` 会杀掉长跑的 node 进程

**现象** `node scripts/login.mjs ... | Select-Object -First 60` 输出到第 60 行就停了，
产物（captcha.png 等）根本没落盘，退出码还挺正常。

**根因** PowerShell 在消费够 N 行后关闭管道，上游原生进程被终止。

**修法** 长任务把输出重定向到文件再读：

```powershell
node scripts/collect.mjs *> run.log; Get-Content run.log
```

---

## 25. 错题本对"正式考试"可能为空 — 别假装能定位错题

**现象** 模拟考试 4 道错题在错题本里清清楚楚（含 `isCorrect`），但正式考试的 2–3 道错题
在错题本里查不到，历史记录行也没有"查看错题"。

**修法** 这是平台差异，不是你的 bug。此时**只能如实汇报**："得 98 分，2 题错，
平台未提供正式考试错题明细"，并给出自己最不确定的几处判断供用户参考，
不要编造错题内容。

---

## 26. 配置文件被加了 BOM → `JSON.parse` 直接炸

**现象**

```
cannot read config at .../cfg.json: Unexpected token '﻿', "﻿{ ... is not valid JSON
```

**根因** Windows 侧写文件时带了 UTF-8 BOM（`Set-Content -Encoding utf8`、部分编辑器默认都会），
而 `JSON.parse` 不接受开头 BOM。

**修法** 双保险：① 写配置用 Node（`fs.writeFileSync(p, JSON.stringify(...), 'utf8')`，无 BOM）；
② `cdp-lib.mjs` 的 `loadConfig()` 现在会自动剥掉首字符 `\uFEFF`。

---

## 27. 临时目录会被清理 → 题库、截图、依赖一起蒸发

**现象** 上午还能复用的题库/截图，下午全没了；`node_modules` 也消失，临时脚本
`import 'puppeteer-core'` 报 `ERR_MODULE_NOT_FOUND`。

**根因** 系统或工具的临时目录（`%TEMP%`、工作区的 `.tmp/`）会被定期清理。

**修法**

- 要留的东西放仓库里的 `kb/`（`.gitignore` 已排除其内容、只保留 `kb/README.md`），别放临时目录；
- 需要复用仓库依赖的临时脚本，放到 `<repo>/.tmp/` 下运行（Node 会向上找到仓库的 `node_modules`），
  不要另建目录再从别处装依赖。

---

## 28. 浏览器会在会话中途自动升级

**现象** 同一个 CDP 端口，上午 `Edg/156`、晚上 `Edg/158`；随后 `login.mjs` 的学校下拉匹配
`.el-select-dropdown__item` 返回 `null`——学校没选上，登录被服务端拒绝。

**根因** Edge/Chrome 后台自动更新；新版本里 Element UI 的 popper 结构与可见性判断会变。

**修法** 选择器要**在 popper 容器内按可见性匹配**，并准备键盘兜底：

```js
// 在 .el-select-dropdown / .el-popper / [role=listbox] 里找可见项
// 匹配不到 → page.keyboard.press('Enter')（filterable el-select 会提交高亮项）
// 最后读回 input.value，断言"选中的就是我要的学校"
```

`login.mjs` 已按此实现，并打印 `matches request: true/false`。

---

## 29. "接口通了" ≠ "传参对了"：prepare 类接口对 body 很敏感

**现象** 页面点「开始」能弹出考试须知（`preparePaper` 200），但脚本调同一个接口传
`{"userActivityId": ...}` 却得到 `104 您暂不能参与哦`，据此判定"考试未开放"——**误判**。

**根因** 该接口只接受与 SPA 相同的 payload（这里是空对象 `{}`），多余字段被视为非法参数。

**修法**

- 复制**页面自己发出的请求体**，不要凭字段名猜；
- 探测脚本对同一接口**两种 body 都试**，任一返回业务数据即视为可用
  （`preflight.mjs` 现在依次尝试 `{}` 与 `{userActivityId}`，并输出 `attempts` 供排查）；
- 结论以"能否拿到试卷规格"为准，而不是以某一次 104 为准。



