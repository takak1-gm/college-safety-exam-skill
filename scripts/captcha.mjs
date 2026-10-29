// captcha.mjs — read a graphic captcha in two steps with a rotation guard.
//
//   node scripts/captcha.mjs --config examples/mycourse.json grab
//       → saves <out>/captcha.png (NATIVE resolution) + captcha_src.txt, prints the src
//   node scripts/captcha.mjs --config examples/mycourse.json submit --code AB12
//       → refuses if the <img> src changed since the grab (the site rotated it),
//         saving a fresh image and exiting 3; otherwise types the code and submits.
//
// Why native resolution: Element UI renders the captcha at CSS size (e.g. 120x48) while the
// real asset is bigger (150x50). An element screenshot downscales it and OCR/vision starts
// guessing wrong. Always pull the bytes from img.src and save those.
//
// Why the guard: these widgets refresh themselves (or rotate after a failed attempt), so a
// code read 60s ago may already belong to a dead image. Verified timestamps make the race
// explicit instead of silently burning attempts.

import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep, setInputValue, lastVisibleDialog, logNetwork, loadConfig } from './cdp-lib.mjs';

const argv = process.argv.slice(2);
const cmd = argv.find((a) => !a.startsWith('--') && a !== 'grab' && a !== 'submit') || null;
const arg = (name, def = null) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : def;
};
const mode = argv.includes('submit') ? 'submit' : 'grab';
const code = arg('code');

const { cfg } = loadConfig(arg('config'));
const outDir = arg('out') || cfg.paths?.out || '.tmp';
fs.mkdirSync(outDir, { recursive: true });
const L = cfg.login;
const capSel = L.captchaSelector || "img[src*='getCaptcha']";
const srcFile = path.join(outDir, 'captcha_src.txt');

const { browser, page } = await connect({ browserURL: cfg.site.browserURL, urlPart: cfg.site.host });
logNetwork(page, /login/i);

const grab = async () => {
  for (let i = 0; i < 40; i++) {
    const ready = await page
      .evaluate((sel) => {
        const img = document.querySelector(sel);
        return !!img && img.complete && img.naturalWidth > 0;
      }, capSel)
      .catch(() => false);
    if (ready) break;
    await sleep(250);
  }
  const d = await page.evaluate(async (sel) => {
    const img = document.querySelector(sel);
    if (!img) return null;
    const res = await fetch(img.src, { cache: 'no-store' });
    const buf = new Uint8Array(await res.arrayBuffer());
    let bin = '';
    for (const b of buf) bin += String.fromCharCode(b);
    return { src: img.src, w: img.naturalWidth, h: img.naturalHeight, b64: btoa(bin) };
  }, capSel);
  if (!d) throw new Error('captcha <img> not found: ' + capSel);
  const p = path.join(outDir, 'captcha.png');
  fs.writeFileSync(p, Buffer.from(d.b64, 'base64'));
  fs.writeFileSync(srcFile, d.src, 'utf8');
  return { path: p, src: d.src, size: fs.statSync(p).size, dims: `${d.w}x${d.h}` };
};

if (mode === 'grab') {
  const g = await grab();
  console.log('captcha:', JSON.stringify(g));
  console.log('next: read the image, then `submit --code <CODE>`');
  await browser.disconnect();
  process.exit(0);
}

// submit
if (!code) {
  console.log('missing --code; run `grab` first, read the image, then `submit --code XXXX`');
  await browser.disconnect();
  process.exit(2);
}

const prevSrc = fs.existsSync(srcFile) ? fs.readFileSync(srcFile, 'utf8').trim() : '';
const curSrc = await page.evaluate((sel) => document.querySelector(sel)?.src || '', capSel);
if (prevSrc && curSrc && prevSrc !== curSrc) {
  const g = await grab();
  console.log('CAPTCHA_ROTATED — code is stale, new image saved:', JSON.stringify(g));
  await browser.disconnect();
  process.exit(3);
}

console.log('captcha filled:', JSON.stringify(await setInputValue(page, L.captchaPlaceholder, code)));
await sleep(500);

const clicked = await page.evaluate((text) => {
  const norm = (s) => (s || '').replace(/\s+/g, '');
  const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
  const el = [...document.querySelectorAll('button, div, span')].find((e) => vis(e) && norm(e.innerText) === norm(text));
  if (!el) return null;
  el.click();
  return norm(el.innerText);
}, L.submitText || '登录');
console.log('submit clicked:', clicked);

await sleep(cfg.timing?.afterLoginMs ?? 6000);
try { await page.waitForNetworkIdle({ idleTime: 1500, timeout: 20000 }); } catch {}

const after = await page.evaluate(() => ({
  url: location.href,
  hash: location.hash,
  text: (document.body.innerText || '').replace(/\n{2,}/g, '\n').slice(0, 400),
}));
console.log('AFTER LOGIN:', JSON.stringify(after, null, 2));
console.log('dialog:', JSON.stringify(await lastVisibleDialog(page)));

if (!/\/home/.test(after.hash + after.url)) {
  const g = await grab();
  console.log('LOGIN FAILED (captcha likely misread) — fresh image:', JSON.stringify(g));
  await page.screenshot({ path: path.join(outDir, 'login_failed.png') });
  await browser.disconnect();
  process.exit(1);
}

// first login often forces a password-change dialog; keep the initial password
const dismissed = await page.evaluate((text) => {
  const norm = (s) => (s || '').replace(/\s+/g, '');
  const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
  const el = [...document.querySelectorAll('button, span, div')].find(
    (e) => vis(e) && e.children.length === 0 && norm(e.innerText) === norm(text)
  );
  if (!el) return null;
  (el.closest('button') || el).click();
  return norm(el.innerText);
}, cfg.login.keepPasswordText || '暂不修改');
console.log('password dialog dismissed:', dismissed);
await sleep(1500);

const dialogs = await page.evaluate(() => {
  const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
  return [...document.querySelectorAll('.el-dialog, .el-message-box')].filter(vis).length;
});
console.log('visible dialogs remaining:', dialogs);
await page.screenshot({ path: path.join(outDir, 'home.png') });
console.log('saved', path.join(outDir, 'home.png'));
await browser.disconnect();
