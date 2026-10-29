# 案例复盘：某省大学生安全知识竞赛平台

> 脱敏说明：账号以 `2647****38` 形式表示；姓名、院系、截图均不入库；题干只保留少量示例说明数据结构。
> 所有数字来自 2026-10-29 的真实运行记录。

## 0. 任务形态

| 维度 | 情况 |
|---|---|
| 前端 | Vue 2 + Element UI 的 SPA（hash 路由，`el-input/el-select/el-radio/el-checkbox/el-dialog`） |
| 登录 | 密码登录：**学校下拉（必填）+ 账号 + 密码 + 图形验证码** |
| 活动 | 顺序练习 / 随机练习 / 模拟考试 / **正式考试** |
| 试卷 | 100 题（35 单选 + 30 多选 + 35 判断），每题 1 分，80 分合格，限时 30 分钟 |
| 次数 | 练习与模拟不限次；正式考试 10 次（按账号计） |
| 结果 | `submitPaper` 直接返回权威分数；`listHistory` 持久化；主页显示校内排名 |

## 1. 关键发现：时间窗是**按学校**配的

同一个 `projectId` 下，两所学校的正式考试窗口完全不同：

| 学校 | 正式考试窗口 | 结果 |
|---|---|---|
| A 校 | 2026-10-16 ~ 2026-12-16 | 可考，10 次机会 |
| B 校 | 2026-11-21 ~ 2026-12-10 | `preparePaper` → 104「考试还未开放，请耐心等待！」 |

所以"别的账号能考"不能推断"这个账号能考"。`preflight.mjs` 就是为这个坑写的：
先读该账号自己的 `startTimeLabel/endTimeLabel` 与 `examData{totalTimes,doneTimes}`，再看 prepare 返回。

## 2. 七个场次的真实成绩

| # | 账号（脱敏） | 场次 | 得分 | 错题 | 用时 | 备注 |
|---|---|---|---|---|---|---|
| 1 | 2647****39 | 模拟 | 96 | 4 | 7分15秒 | 首轮，暴露 4 个知识盲点 |
| 2 | 2647****39 | 模拟 | **100** | 0 | 3分14秒 | 换卷后满分 |
| 3 | 2647****39 | **正式** | 98 | 2 | 6分27秒 | 2 分丢失于单选组竞态（已如实披露） |
| 4 | 2647****38 | 正式 | 98 | 2 | 7分15秒 | 100/100 已答、0 未决，纯知识性差异 |
| 5 | 2647****40 | 正式 | 98 | 2 | 6分53秒 | 同上 |
| 6 | 2647****41 | 正式 | 97 | 3 | 6分56秒 | 该卷 55 题为新题 |
| 7 | 1311****01 | 模拟 | 99 | 1 | 6分42秒 | B 校账号（正式考试未开放） |

校内排名随提交时间变化（同一学校第 192 / 198 / 200 / 371 名），说明排名是**按得分+用时**实时排的。

## 3. 接口清单（同域 `/marsapi`）

| 接口 | 作用 | 值得注意的返回 |
|---|---|---|
| `POST /api/login/v1/listTenant` | 学校列表 | `[{code,name,userNamePrompt}]` |
| `GET /api/login/v1/getCaptcha?timestamp=` | 验证码 PNG（150×50） | 与会话绑定，**会周期性轮换** |
| `POST /api/login/v1/login` | 登录 | `token`、`realName`、`orgName`、`tenantName`、`tenantCode` |
| `POST /api/user/v1/index` | 当前用户 | 会话是否有效的判据 |
| `POST /api/study/project/v1/index` | 活动清单 | 每活动 `startTimeLabel/endTimeLabel` + `examData` |
| `POST /api/study/activity/exam/v1/preparePaper` | 考试须知 | `{questionNum,paperScore,answerTime,totalTimes,doneTimes,passScore}`；未开放返回 104 |
| `POST /api/study/activity/exam/v1/startPaper` | 开考 | 一次性下发全卷 `questionList`（含每个选项 id 与 `isRight`） |
| `POST /api/study/activity/exam/v1/recordQuestion` | 记录"跳题" | 空 data，无副作用 |
| `POST /api/study/activity/exam/v1/submitPaper` | 交卷 | `{score,useTimeLabel,rightNum,errorNum,passed,passedLabel}` |
| `POST /api/study/activity/exam/v1/listHistory` | 历史 | `[{score,rightNum,errorNum,useTime,submitTime}]` |
| `POST /api/study/activity/errorbook/v1/listErrorBook.do` | 错题本 | 逐选项 `isCorrect: 1/2`；**正式考试的错题不入库** |

## 4. 踩过的真问题（按影响排序）

1. **`下一题` 被"未作答"门控** → 第一次采集 100 条全是第 1 题，还积累 100 个 toast。改用答题卡 `.question-item` 跳题。
2. **固定 `sleep(320)` 太短** → 一轮作答里 11 题没点上（答题卡 89/100）。改成题干断言 + 差量 + 4 次重试 + 全量复核 + 提交门禁后，后续 5 场全部 100/100 已答、0 未决。
3. **单选组竞态** 仍可能卡死个别题（首场正式丢 2 分）：这类必须如实汇报，并把"重考一次"作为选项交给用户。
4. **验证码轮换** → 读图后提交报"验证码错误"；用 `img.src` 守卫后一次通过。
5. **token 静默过期** → `preparePaper` 401「未登录」+ 路由回 `#/`；先 preflight 再动手。
6. **强杀 msedge 丢登录态** → localStorage 未落盘；多账号改为独立 profile + 端口，不强杀。
7. **错题本对正式考试为空** → 无法定位丢分的具体题目，只能如实说明。

## 5. 知识库复用的实测收益

| 场次 | 命中（老题） | 新题 | 命中率 |
|---|---|---|---|
| 第 4 场 | 28 | 72 | 28% |
| 第 5 场 | 29 | 71 | 29% |
| 第 6 场 | 45 | 55 | 45% |
| 第 7 场 | 48 | 52 | 48% |

题库约 500+ 题，逐场提升的命中率来自 KB 累积 + 错题本官方更正（详见 `docs/knowledge-base.md`）。

## 6. 可复用的结论

- **两阶段**（先采集、后作答）比"边走边答"稳得多：采集不受"是否已答"门控。
- **提交门禁**是唯一能兜住竞态的手段；复核必须能输出"未解决清单"。
- 判断"还能考几次"读 `examData.totalTimes - doneTimes`，别看按钮文案。
- 分数/历史/排名**三处交叉验证**，才算"真的完成了"。
