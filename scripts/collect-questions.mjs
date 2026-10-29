// collect-questions.mjs — enter an activity (optional) and harvest every item WITHOUT answering.
//
//   node scripts/collect-questions.mjs --config examples/mycourse.json --out .tmp/r1
//   node scripts/collect-questions.mjs --config examples/mycourse.json --out .tmp/r1 --enter 正式考试
//
// `--enter` clicks the activity card's 开始 button, reads the rules dialog (and prints it, so you
// can see the attempt budget), then clicks the confirm button to actually start the paper.
// Without `--enter` the script assumes an exam page is already open.
//
// Key trick: "next" is usually gated on "current item answered" and silently refuses (one toast
// per click). The numbered answer sheet jumps freely — jump by index instead.

import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep, lastVisibleDialog, loadConfig } from './cdp-lib.mjs';

const argv = process.argv.slice(2);
const arg = (n, d = null) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };

const { cfg } = loadConfig(arg('config'));
const outDir = arg('out', cfg.paths?.out || '.tmp');
fs.mkdirSync(outDir, { recursive: true });
const E = cfg.exam;
const H = cfg.home;
const jumpMs = cfg.timing?.afterJumpMs ?? 950;
const enterAs = arg('enter');

const { browser, page } = await connect({ browserURL: cfg.site.browserURL, urlPart: cfg.site.host });
try { await page.bringToFront(); } catch {}
console.log('URL:', page.url());

if (enterAs) {
  const clicked = await page.evaluate((blockSel, titleSel, name, startRe) => {
    const rx = new RegExp(startRe);
    const blocks = [...document.querySelectorAll(blockSel)];
    const block = blocks.find((b) => ((b.querySelector(titleSel)?.innerText || b.innerText || '').includes(name)));
    if (!block) return null;
    const btn = [...block.querySelectorAll('button')].find((b) => rx.test(b.innerText || ''));
    if (!btn) return null;
    btn.click();
    return 'clicked ' + name + '/' + btn.innerText.replace(/\s+/g, '');
  }, H.blockSelector || '.block', H.blockTitleSelector || 'h5', enterAs, H.startText || '开始');
  console.log(clicked || 'activity start button not found');
  await sleep(2500);

  const rules = await lastVisibleDialog(page);
  console.log('RULES:', rules?.text || 'none');
  if (rules?.text) {
    const m = rules.text.match(/共\s*(\d+)\s*次[\s\S]*?剩余\s*(\d+)\s*次/);
    if (m) console.log(`attempts: ${m[1]} total, ${m[2]} left`);
  }

  const confirmed = await page.evaluate((text) => {
    const norm = (s) => (s || '').replace(/\s+/g, '');
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
    const el = [...document.querySelectorAll('button, div, span')].find((e) => vis(e) && norm(e.innerText) === norm(text));
    if (!el) return null;
    (el.closest('button') || el).click();
    return norm(el.innerText);
  }, H.rulesConfirmText || '开始竞赛');
  console.log('confirmed:', confirmed);
  await sleep(5500);
  try { await page.waitForNetworkIdle({ idleTime: 1500, timeout: 20000 }); } catch {}
}

const sheetSize = await page.evaluate((sel) => document.querySelectorAll(sel).length, E.questionItem);
const count = Number(arg('count', sheetSize || 100));
console.log('answer-sheet items:', sheetSize, '| collecting:', count);
if (!sheetSize) {
  console.log('no answer sheet on this page — wrong page, or the paper did not start');
  await browser.disconnect();
  process.exit(1);
}

const jump = (n) =>
  page.evaluate((sel, idx) => {
    const it = document.querySelectorAll(sel)[idx];
    if (!it) return false;
    const r = it.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
    it.dispatchEvent(new MouseEvent('mousedown', o));
    it.dispatchEvent(new MouseEvent('mouseup', o));
    it.dispatchEvent(new MouseEvent('click', o));
    return true;
  }, E.questionItem, n - 1);

const read = () =>
  page.evaluate((s) => {
    const norm = (x) => (x || '').replace(/\s+/g, ' ').trim();
    return {
      counter: norm((document.body.innerText || '').match(/当前[:：]\s*\d+\s*\/\s*\d+/)?.[0]),
      type: norm(document.querySelector(s.type)?.innerText),
      content: norm(document.querySelector(s.content)?.innerText),
      opts: [...document.querySelectorAll(s.option)].map((o) => norm(o.innerText)),
    };
  }, { type: E.questionType, content: E.questionContent, option: E.questionOption });

const items = [];
for (let n = 1; n <= count; n++) {
  if (!(await jump(n))) { console.log('jump failed at', n); break; }
  await sleep(jumpMs);
  let q = await read();
  // guard against late renders: if the counter did not move, wait once more
  if (q.counter && !q.counter.replace(/\s/g, '').endsWith(`${n}/${count}`)) {
    await sleep(jumpMs);
    q = await read();
  }
  items.push({ n, ...q });
  if (n % 25 === 0) console.log('got', n, q.counter, '|', q.content.slice(0, 36));
}

const jsonPath = path.join(outDir, 'questions.json');
const txtPath = path.join(outDir, 'questions.txt');
fs.writeFileSync(jsonPath, JSON.stringify(items, null, 2), 'utf8');
fs.writeFileSync(
  txtPath,
  items.map((q) => `${q.n}|${q.type}|${q.content}|${q.opts.map((o) => o.replace(/^[A-Z]、/, '')).join('|')}`).join('\n'),
  'utf8'
);

const distinct = new Set(items.map((q) => q.content)).size;
const types = items.reduce((m, q) => ((m[q.type] = (m[q.type] || 0) + 1), m), {});
console.log('collected', items.length, JSON.stringify(types), '| distinct', distinct);
console.log('saved', jsonPath, 'and', txtPath);
if (distinct < items.length * 0.9) {
  console.log('WARNING: many duplicate items — increase timing.afterJumpMs (renders are async)');
}
await browser.disconnect();
