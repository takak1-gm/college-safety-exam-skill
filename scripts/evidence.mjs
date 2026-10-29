// evidence.mjs — capture proof of a finished attempt: score dialog, history row, home ranking.
//
//   node scripts/evidence.mjs --config examples/mycourse.json --out .tmp/round1 --activity 正式考试
//
// Produces:
//   <out>/score.png            full viewport with the result dialog
//   <out>/score_card.png       dialog-only crop (may be tall; fullPage variant too)
//   <out>/history.png          the activity's history table (score / correct / wrong / time)
//   <out>/home.png             home page after the dialog is closed (shows ranking)
//   <out>/evidence.json        machine-readable summary (dialog text, history text, rank)
//
// The submit API JSON is the source of truth; this script captures what a human can verify.

import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep, lastVisibleDialog, confirmDialog, shoot, loadConfig } from './cdp-lib.mjs';

const argv = process.argv.slice(2);
const arg = (n, d = null) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const { cfg } = loadConfig(arg('config'));
const outDir = arg('out', cfg.paths?.out || '.tmp');
const activity = arg('activity', cfg.preflight?.defaultActivity || '正式考试');
const H = cfg.home;
const keepHistoryOpen = !argv.includes('--clean-home');
fs.mkdirSync(outDir, { recursive: true });

const { browser, page } = await connect({ browserURL: cfg.site.browserURL, urlPart: cfg.site.host });
try { await page.bringToFront(); } catch {}

const report = { activity, capturedAt: new Date().toISOString(), url: page.url() };

// 1) score dialog
const dialog = await lastVisibleDialog(page);
report.scoreDialogText = dialog?.text || null;
console.log('SCORE DIALOG:', report.scoreDialogText);
report.scoreApiFromConsole = null;
await shoot(page, path.join(outDir, 'score.png'));
const cardBox = await page.evaluate(() => {
  const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
  const d = [...document.querySelectorAll('.el-dialog, [role=dialog]')].filter(vis).pop();
  if (!d) return null;
  const r = d.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
});
if (cardBox) {
  await page.screenshot({ path: path.join(outDir, 'score_card.png'), clip: cardBox }).catch(async () => {
    await shoot(page, path.join(outDir, 'score_card.png'), { selector: '.el-dialog' });
  });
  await page.screenshot({ path: path.join(outDir, 'score_full_page.png'), fullPage: true });
}
console.log('saved score.png / score_card.png');

// 2) dismiss the dialog
if (dialog) console.log('confirm:', await confirmDialog(page));
await sleep(3500);

// 3) history row for the activity
const opened = await page.evaluate(
  (blockSel, titleSel, name, historyText) => {
    const blocks = [...document.querySelectorAll(blockSel)];
    const block = blocks.find((b) => {
      const t = (b.querySelector(titleSel)?.innerText || b.innerText || '').trim();
      return t.includes(name);
    });
    if (!block) return null;
    const btn = [...block.querySelectorAll('button')].find((b) => (b.innerText || '').includes(historyText));
    if (!btn) return null;
    btn.click();
    return 'opened ' + name + '/' + historyText;
  },
  H.blockSelector || '.block',
  H.blockTitleSelector || 'h5',
  activity,
  H.historyText || '历史记录'
);
console.log(opened || 'history button not found');
await sleep(3500);
try { await page.waitForNetworkIdle({ idleTime: 1200, timeout: 12000 }); } catch {}

const hist = await page.evaluate((apiHint) => {
  const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
  const d = [...document.querySelectorAll('.el-dialog')].filter(vis).pop();
  return d ? (d.innerText || '').replace(/\n+/g, ' | ') : null;
});
report.historyText = hist;
console.log('HISTORY:', hist);
if (hist) {
  const box = await page.evaluate(() => {
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
    const d = [...document.querySelectorAll('.el-dialog')].filter(vis).pop();
    if (!d) return null;
    const r = d.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  if (box) await page.screenshot({ path: path.join(outDir, 'history.png'), clip: box });
  await shoot(page, path.join(outDir, 'home_with_history.png'));
}

// 4) ranking on the home page
if (!keepHistoryOpen) {
  await page.evaluate(() => {
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
    const x = [...document.querySelectorAll('.el-dialog__headerbtn')].filter(vis);
    if (x.length) x[x.length - 1].click();
  });
  await sleep(1500);
}
report.rank = await page.evaluate(() => (document.body.innerText || '').match(/当前校内排名[\s\S]{0,30}/)?.[0]?.replace(/\n+/g, ' | ') || null);
console.log('RANK:', report.rank);
await shoot(page, path.join(outDir, 'home.png'));

fs.writeFileSync(path.join(outDir, 'evidence.json'), JSON.stringify(report, null, 2), 'utf8');
console.log('report:', path.join(outDir, 'evidence.json'));
await browser.disconnect();
