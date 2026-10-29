// answer-sheet.mjs — apply an answer key to a live paper and only then submit.
//
//   node scripts/answer-sheet.mjs --config examples/mycourse.json --out .tmp/r1 --answers answers.json
//   node scripts/answer-sheet.mjs --config examples/mycourse.json --out .tmp/r1 --answers answers.json --submit
//
// answers.json: { "1": "C", "36": "ABD", "66": "A" }
//
// Pipeline per item: jump → wait → assert the item text matches what we collected → click only
// the options whose state differs → re-read → retry (default 4). Then a FULL verification pass
// over every item. Then a gate: refuse to submit while the answer sheet has unanswered items.
//
// Why: multi-selects toggle (clicking a checked box deselects it) and renders are async, so a
// blind "click all my letters" pass silently lands clicks on the previous item. On a real exam
// that cost 2 points before this pipeline existed; afterwards 5 consecutive papers ran with
// 100/100 answered and 0 unresolved.

import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep, lastVisibleDialog, confirmDialog, loadConfig } from './cdp-lib.mjs';

const argv = process.argv.slice(2);
const arg = (n, d = null) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.includes('--' + n);

const { cfg } = loadConfig(arg('config'));
const outDir = arg('out', cfg.paths?.out || '.tmp');
fs.mkdirSync(outDir, { recursive: true });
const E = cfg.exam;
const T = cfg.timing || {};
const retries = Number(arg('retries', T.verifyRetries ?? 4));
const jumpMs = T.afterJumpMs ?? 950;
const optMs = T.afterOptionClickMs ?? 260;

const answers = JSON.parse(fs.readFileSync(arg('answers', 'answers.json'), 'utf8'));

// content assertions: reuse the collected paper when available
let expectMap = new Map();
const qPath = arg('questions') || [path.join(outDir, 'questions.json')].find((p) => fs.existsSync(p));
if (qPath && fs.existsSync(qPath)) {
  for (const q of JSON.parse(fs.readFileSync(qPath, 'utf8'))) expectMap.set(q.n, q.content);
  console.log('content assertions loaded:', expectMap.size);
}

const { browser, page } = await connect({ browserURL: cfg.site.browserURL, urlPart: cfg.site.host });
try { await page.bringToFront(); } catch {}

let submitJson = '';
page.on('response', async (r) => {
  if (!/submitPaper|submit|finish/i.test(r.url())) return;
  try {
    const body = await r.text();
    if (/score/.test(body)) {
      submitJson = body.replace(/\s+/g, ' ');
      console.log('[api] submitPaper ::', submitJson.slice(0, 600));
    }
  } catch {}
});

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

const clickOption = (i) =>
  page.evaluate((sel, idx) => {
    const opt = document.querySelectorAll(sel)[idx];
    if (!opt) return false;
    const t = opt.querySelector('label') || opt;
    const r = t.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
    t.dispatchEvent(new MouseEvent('mousedown', o));
    t.dispatchEvent(new MouseEvent('mouseup', o));
    t.dispatchEvent(new MouseEvent('click', o));
    return true;
  }, E.questionOption, i);

const readState = () =>
  page.evaluate((s) => {
    const norm = (x) => (x || '').replace(/\s+/g, ' ').trim();
    return {
      content: norm(document.querySelector(s.content)?.innerText),
      checked: [...document.querySelectorAll(s.option)].map(
        (o) => !!o.querySelector('input:checked') || /is-checked/.test(o.querySelector('label')?.className || '')
      ),
      sheet: [...document.querySelectorAll(s.item)].map((i) => i.className.includes(s.answeredClass)),
    };
  }, { content: E.questionContent, option: E.questionOption, item: E.questionItem, answeredClass: E.answeredClass });

const wantOf = (letters) => {
  const idx = letters.toUpperCase().split('').map((c) => c.charCodeAt(0) - 65).sort((a, b) => a - b);
  return { idx, str: idx.map((i) => String.fromCharCode(65 + i)).join('') };
};

const sync = async (n, target) => {
  for (let attempt = 1; attempt <= retries; attempt++) {
    await jump(n);
    await sleep(jumpMs);
    let st = await readState();
    const head = (expectMap.get(n) || '').slice(0, 12);
    if (head && st.content && !st.content.startsWith(head)) { await sleep(700); st = await readState(); }
    const got = () => st.checked.map((c, i) => (c ? String.fromCharCode(65 + i) : '')).join('');
    if (got() === target.str) return { n, ok: true, attempts: attempt };
    for (let i = 0; i < Math.max(6, st.checked.length); i++) {
      if (target.idx.includes(i) !== (st.checked[i] ?? false)) { await clickOption(i); await sleep(optMs); }
    }
    await sleep(200);
    st = await readState();
    if (st.checked.map((c, i) => (c ? String.fromCharCode(65 + i) : '')).join('') === target.str) {
      return { n, ok: true, attempts: attempt };
    }
  }
  const st = await readState();
  return { n, ok: false, attempts: retries, got: st.checked.map((c, i) => (c ? String.fromCharCode(65 + i) : '')).join(''), content: st.content.slice(0, 40) };
};

const nMax = Number(arg('count')) || Math.max(...Object.keys(answers).map(Number));
const t0 = Date.now();
const failed = [];

console.log('--- pass 1: apply ---');
for (let n = 1; n <= nMax; n++) {
  const letters = answers[String(n)];
  if (!letters) continue;
  const r = await sync(n, wantOf(letters));
  if (!r.ok) failed.push(r);
  if (n % 25 === 0) console.log(`  ${n}/${nMax}  ${((Date.now() - t0) / 1000).toFixed(0)}s  failed=${failed.length}`);
}

console.log('--- pass 2: verify every item ---');
const unresolved = [];
for (let n = 1; n <= nMax; n++) {
  const letters = answers[String(n)];
  if (!letters) continue;
  const r = await sync(n, wantOf(letters));
  if (!r.ok) unresolved.push({ n, want: wantOf(letters).str, got: r.got, content: r.content });
  if (n % 25 === 0) console.log(`  ${n}/${nMax}  ${((Date.now() - t0) / 1000).toFixed(0)}s  unresolved=${unresolved.length}`);
}

const final = await readState();
const answered = final.sheet.filter(Boolean).length;
const total = final.sheet.length;
console.log(`\nanswered ${answered}/${total} | unresolved ${unresolved.length} | ${((Date.now() - t0) / 1000).toFixed(0)}s`);
if (unresolved.length) {
  console.log('UNRESOLVED (report these, do not hide them):');
  for (const u of unresolved) console.log(`  q${u.n}: want ${u.want}, page shows ${u.got || '(none)'} — "${u.content}"`);
  fs.writeFileSync(path.join(outDir, 'unresolved.json'), JSON.stringify(unresolved, null, 2), 'utf8');
}
await page.screenshot({ path: path.join(outDir, 'answer_sheet.png') });

if (!has('submit')) {
  console.log('\nDry run. Re-run with --submit once the sheet is complete.');
  await browser.disconnect();
  process.exit(0);
}
if (answered < total) {
  console.log('REFUSING TO SUBMIT: unanswered items remain. Fix them or pass --force to override.');
  if (!has('force')) { await browser.disconnect(); process.exit(2); }
}

console.log('--- submit ---');
const clicked = await page.evaluate((sel, text) => {
  const norm = (s) => (s || '').replace(/\s+/g, '');
  const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
  const el = [...document.querySelectorAll('*')].find((e) => vis(e) && e.children.length === 0 && norm(e.innerText) === norm(text));
  if (!el) return null;
  (el.closest(sel) || el).click();
  return norm(el.innerText);
}, E.submitSelector, E.submitText);
console.log('submit clicked:', clicked);
await sleep(3500);

const dlg = await lastVisibleDialog(page);
if (dlg && !/分|score|通过/i.test(dlg.text)) {
  console.log('confirm dialog:', JSON.stringify(dlg));
  console.log(await confirmDialog(page));
}
await sleep(4000);
try { await page.waitForNetworkIdle({ idleTime: 1500, timeout: 15000 }); } catch {}

const result = await lastVisibleDialog(page);
console.log('RESULT DIALOG:', result?.text || 'none');
console.log('RESULT API   :', submitJson || 'not captured');
await page.screenshot({ path: path.join(outDir, 'result.png') });
await page.screenshot({ path: path.join(outDir, 'result_full.png'), fullPage: true });
console.log('saved result.png / result_full.png in', outDir);
await browser.disconnect();
