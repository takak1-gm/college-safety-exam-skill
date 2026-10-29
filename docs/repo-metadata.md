# 仓库元数据（About / Topics）

GitHub 仓库页的「About」描述与 topics 不在 git 里，所以把推荐文案统一存这里，方便复用与修改。

## About —— 推荐（英文，约 130 字符，适合 About 栏）

```
Agent skill that drives a real Edge/Chrome over CDP to finish Chinese college safety-knowledge exams: captcha login, attempt gating, verified answering, evidence capture.
```

## About —— 推荐（中文，约 60 字）

```
大学生安全知识竞赛自动化 skill：CDP 驱动真实浏览器完成登录（含图形验证码）、次数校验、逐题作答与复核、交卷留证。
```

## About —— 更短的一行版（首页列表用）

```
大学生安全知识竞赛 skill · CDP browser automation for college safety-knowledge exams
```

## Topics（GitHub 最多 20 个，全部小写、连字符）

```
agent-skill
claude-skill
cdp
chrome-devtools-protocol
puppeteer-core
browser-automation
element-ui
vue2
captcha
exam-automation
quiz-automation
safety-education
china
windows
nodejs
web-scraping
```

## Social preview 文案（可选）

- 标题：`大学生安全知识竞赛 Skill`
- 副标题：`CDP 驱动真实浏览器 · 登录/验证码/答题/交卷留证`
- 右侧要点：`8 步协议 · 25 个踩坑 · 7 场实战 96–100 分`

## 仓库设置建议

| 项 | 建议值 |
|---|---|
| Repository name | `college-safety-exam-skill` |
| Description | 用上面英文或中文 About |
| Website | 留空，或指向 README 的 Quick Start |
| Topics | 用上面列表（删掉用不到的也行） |
| Visibility | Public（skill 类仓库通常公开便于复用；含平台题库请勿公开） |
| Include in the home page | ✅ Releases / Packages 都不需要勾 |
| License | MIT（已在仓库根目录） |

## 一键设置（有 gh CLI 且已登录时）

```bash
gh repo edit takak1-gm/college-safety-exam-skill \
  --description "Agent skill that drives a real Edge/Chrome over CDP to finish Chinese college safety-knowledge exams: captcha login, attempt gating, verified answering, evidence capture." \
  --add-topic agent-skill --add-topic claude-skill --add-topic cdp \
  --add-topic chrome-devtools-protocol --add-topic puppeteer-core --add-topic browser-automation \
  --add-topic element-ui --add-topic vue2 --add-topic captcha --add-topic exam-automation \
  --add-topic quiz-automation --add-topic safety-education --add-topic china --add-topic windows --add-topic nodejs
```
