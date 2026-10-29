# 知识库复用：把每一次作答变成下一次的资产

多次考同一套题库时（练习/模拟/正式共用一个大题库），**不要每次都从零判题**。
本仓库的方法是"文本 → 答案"的本地知识库（KB），配合官方错题本做纠偏。

## 1. 为什么可行

实测同一平台的 5 套 100 题试卷，题库总量约 500+ 题，不同场次重合率 28%–48%。
也就是说：**第一次考完，你就有了下一场近一半的现成答案**，且这些答案来自你自己的
判断 + 官方错题本校正。

## 2. 数据流

```
round1: paper.txt + answers.json ─┐
round2: paper.txt + answers.json ─┼─→  KB（题面归一化 → 答案）
roundN: paper.txt + answers.json ─┘         │
                                            ↓
新试卷 paper.txt ──────────────→ 命中题直接填 / 未命中题输出成 unknown.txt 交给人/模型判
```

题面归一化：去掉题号前缀（`12、`、`12.`）、压缩所有空白，作为 key。
这样同一道题在不同试卷里的题号、排版差异都能对齐。

## 3. 纠偏：官方错题本是唯一的真值来源

自己判的答案会有错。平台的错题本接口会返回**逐选项的 `isCorrect`**：

```json
POST /marsapi/api/study/activity/errorbook/v1/listErrorBook.do
{"id":"...","title":"下列关于车祸发生时的应对方法说法正确的是____。","typeLabel":"多选题",
 "optionList":[{"content":"...","sequence":1,"isCorrect":1},{"content":"...","sequence":2,"isCorrect":1},
               {"content":"...","sequence":3,"isCorrect":1},{"content":"...","sequence":4,"isCorrect":2}]}
```

`isCorrect: 1` = 正确选项，`2` = 干扰项。于是可以生成"官方更正表"，在加载 KB 后覆盖写入：

```js
const CORRECTIONS = [
  [/关于车祸发生时的应对方法/, 'ABC'],
  [/抑郁症可以表现为单次或反复多次的抑郁发作/, 'ABCD'],
  [/吸毒是传播艾滋病的温床/, 'ABC'],
  [/数据销毁方法和技术是指/, 'B'],
];
```

**注意一个平台差异**：错题本对"练习/模拟"生效，对"正式考试"可能返回空数组
（实测某平台正式考试错题不入库、历史记录也没有"查看错题"入口）。那种情况下你拿不到真值，
必须如实告知用户"这几分是知识性差异，无法定位到具体题目"，而不是猜。

## 4. 匹配脚本骨架

```js
const key = (c) => c.replace(/^\s*\d+\s*[、\.]\s*/, '').replace(/\s+/g, '');
const kb = new Map();
for (const [paper, answers] of previousRounds) {
  const ans = JSON.parse(fs.readFileSync(answers, 'utf8'));
  for (const line of fs.readFileSync(paper, 'utf8').split(/\r?\n/)) {
    const [n, , content] = line.split('|');
    if (ans[n] && !kb.has(key(content))) kb.set(key(content), { ans: ans[n], content });
  }
}
// corrections override
for (const [pat, a] of CORRECTIONS) for (const [k, v] of kb) if (pat.test(v.content)) kb.set(k, { ...v, ans: a });

// then match the new paper; unmatched items go to unknown.txt for human/model judgement
```

完整实现见本次会话的 `analyze*.mjs` 一族脚本（已按此结构运行 5 轮）。

## 5. 规范（别踩线）

- 题库与答案属于**平台内容**，只能留在自己的机器上：本仓库 `.gitignore` 已排除
  `questions*`、`answers*`、`paper.json`、`errors.json`。
- 不要把 KB 提交、分享、上传给第三方，也不要用于替他人作答（见 `ethics-and-scope.md`）。
- KB 是"减少重复劳动"的工具，不是"绕过学习"的工具：错题应回到错题本复盘。
