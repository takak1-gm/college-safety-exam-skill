// smoke.mjs — prove the skill's helpers work against a live browser (no side effects).
//   node smoke.mjs [browserURL] [urlPart]
import { connect, recon, shoot, lastVisibleDialog } from './scripts/cdp-lib.mjs';

const browserURL = process.argv[2] || 'http://127.0.0.1:9224';
const urlPart = process.argv[3] || null;

const { browser, page } = await connect({ browserURL, urlPart });
const info = await recon(page);
console.log('URL      :', info.url);
console.log('TITLE    :', info.title);
console.log('inputs   :', info.inputs.length, JSON.stringify(info.inputs.slice(0, 3)));
console.log('clickable:', info.clickables.length, JSON.stringify(info.clickables.slice(0, 5)));
console.log('dialog   :', JSON.stringify(await lastVisibleDialog(page)).slice(0, 200));
try {
  console.log('shoot    :', JSON.stringify(await shoot(page, '.tmp/smoke.png')));
} catch (e) {
  console.log('shoot    : WARN', e.message, '(headed+occluded windows can stall the compositor; run headless for captures)');
}
await browser.disconnect();
console.log('OK: connected, read DOM, disconnected cleanly');
