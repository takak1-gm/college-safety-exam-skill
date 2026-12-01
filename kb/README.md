# kb/ — 本地知识库（不要提交内容）

这个目录用来放**跨场次复用**的题库与答案，避免把产物留在会被清理的临时目录里：

```
kb/
├── README.md          ← 只有这个文件进 git
├── round1/
│   ├── questions.json  # collect-questions.mjs 的输出
│   ├── questions.txt   # 同上的紧凑版（n|type|题干|选项…）
│   └── answers.json    # 你/模型给出的答案：{"1":"C","36":"ABD",...}
├── round2/ …
└── corrections.json    # 官方错题本校正（可选）：[{pattern, answer, source}]
```

`.gitignore` 里已配置：`kb/*` 全忽略，`!kb/README.md` 保留该说明。

## 用法

```bash
# 采集（每场一个目录）
node scripts/collect-questions.mjs --config my.json --out kb/round3 --enter 模拟考试

# 作答（同一目录，可加 --submit）
node scripts/answer-sheet.mjs --config my.json --out kb/round3 --answers kb/round3/answers.json

# 下一场：把 kb/round* 的 questions/answers 读进来做匹配，
# 命中题直接填，未命中题交给人/模型判（详见 docs/knowledge-base.md）
```

## 红线

- 题库与答案是**平台内容**，只留在自己机器上：**不要提交、不要分享**。
- 只用于你自己有权操作的账号；不要用于替他人作答（`docs/ethics-and-scope.md`）。
