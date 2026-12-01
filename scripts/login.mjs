// login.mjs — recon the login form, select a dropdown option, fill credentials, solve the captcha in-session.
//
//   node scripts/login.mjs --config examples/mycourse.json
//     → prints the form layout, saves captcha.png, exits (read the captcha yourself)
//   node scripts/login.mjs --config examples/mycourse.json --captcha BNKU
//     → fills the code and submits, then screenshots the result
//
// Credentials come from env (SITE_ACCOUNT / SITE_PASSWORD) or --account/--password.
// Never hardcode them, never commit them.

import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep, recon, setInputValue, shoot, lastVisibleDialog, logNetwork, loadConfig } from './cdp-lib.mjs';

const argv = process.argv.slice(2);
const arg = (name, def = null) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : def;
};
const flag = (name) => argv.includes('--' + name);

const { cfg, path: configPath } = loadConfig(arg('config'));
console.log('config:', configPath);
const outDir = arg('out', cfg.paths?.out || '.tmp');
fs.mkdirSync(outDir, { recursive: true });

const account = arg('account') || process.env.SITE_ACCOUNT;
const password = arg('password') || process.env.SITE_PASSWORD;
const captcha = arg('captcha');
const school = arg('school') || cfg.login.defaultSchool;

const { browser, page } = await connect({ browserURL: cfg.site.browserURL, urlPart: cfg.site.host });
if (!page.url().includes(cfg.site.host)) {
  await page.goto(cfg.site.loginUrl, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(cfg.timing.afterLoadMs ?? 4000);
}
logNetwork(page, /marsapi|login|passport|auth/i);

const info = await recon(page);
console.log('REcon:', JSON.stringify({ url: info.url, title: info.title, inputs: info.inputs }, null, 2));
console.log('clickables:', JSON.stringify(info.clickables.slice(0, 12)));

// 1) school dropdown (Element UI el-select: open the popper, then click the exact option)
// Regression fixed 2026-12: matching `.el-select-dropdown__item` alone silently failed on
// Edge 158 + this site (returns null, leaving the school blank and the login rejected).
if (school && cfg.login.schoolPlaceholder) {
  const typed = await setInputValue(page, cfg.login.schoolPlaceholder, school);
  console.log('school typed:', JSON.stringify(typed));
  await sleep(cfg.timing.afterTypeMs ?? 1200);

  const openPopper = () =>
    page.evaluate(() => {
      const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
      const input = [...document.querySelectorAll('input')].filter(vis).find((i) => /学校/.test(i.placeholder));
      if (!input) return 'no school input';
      input.click();
      input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      input.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return 'popper opened';
    });

  const pick = (want) =>
    page.evaluate(
      (wantText, extraSel) => {
        const norm = (s) => (s || '').replace(/\s+/g, '');
        const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
        // the popper lives at body level; closed ones stay in the DOM, so filter by visibility
        const scopes = ['.el-select-dropdown', '.el-popper', '[role=listbox]', '.el-autocomplete-suggestion'];
        const pool = [];
        for (const sel of scopes) {
          for (const box of document.querySelectorAll(sel)) {
            if (!vis(box)) continue;
            pool.push(...box.querySelectorAll('li, .el-select-dropdown__item, [role=option], span'));
          }
        }
        const candidates = (pool.length ? pool : [...document.querySelectorAll(extraSel || 'li')]).filter(
          (el) => vis(el) && norm(el.innerText) === norm(wantText)
        );
        const el = candidates[candidates.length - 1];
        if (!el) return { ok: false, sample: pool.slice(0, 6).map((e) => norm(e.innerText).slice(0, 18)) };
        const r = el.getBoundingClientRect();
        const o = { bubbles: true, cancelable: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
        el.dispatchEvent(new MouseEvent('mousedown', o));
        el.dispatchEvent(new MouseEvent('mouseup', o));
        el.dispatchEvent(new MouseEvent('click', o));
        return { ok: true, text: el.innerText.trim(), cls: String(el.className).slice(0, 40) };
      },
      want,
      cfg.login.dropdownItem
    );

  const readSchool = () =>
    page.evaluate(() => {
      const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
      const input = [...document.querySelectorAll('input')].filter(vis).find((i) => /学校/.test(i.placeholder));
      return input ? input.value : null;
    });

  let picked = null;
  for (let attempt = 1; attempt <= 3 && !picked; attempt++) {
    if (attempt > 1) await openPopper();
    await sleep(900);
    const res = await pick(school);
    console.log(`school pick attempt ${attempt}:`, JSON.stringify(res));
    if (res.ok) picked = res.text;
  }
  if (!picked) {
    // fallback: a filterable el-select commits the highlighted option on Enter
    await page.keyboard.press('Enter').catch(() => {});
    await sleep(800);
  }
  const value = await readSchool();
  const want = school.replace(/\s+/g, '');
  const okSchool = !!value && value.replace(/\s+/g, '') === want;
  console.log('school selected:', JSON.stringify(value), '| matches request:', okSchool);
  if (!okSchool) console.log('WARNING: school field does not match — fix login.dropdownItem in your config');
  await sleep(600);
}

// 2) credentials
if (account) console.log('account:', JSON.stringify(await setInputValue(page, cfg.login.accountPlaceholder, account)));
if (password) console.log('password:', JSON.stringify(await setInputValue(page, cfg.login.passwordPlaceholder ?? 'password', password)));

// 3) captcha at NATIVE resolution, then re-run with --captcha in the SAME live session.
// Element screenshots are downscaled to the CSS box (120x48) while the asset is bigger (150x50),
// which makes the image unreadable and burns attempts on misreads.
const capPath = path.join(outDir, 'captcha.png');
const cap = await page.evaluate(async (sel) => {
  const img = document.querySelector(sel);
  if (!img) return null;
  for (let i = 0; i < 40 && !(img.complete && img.naturalWidth > 0); i++) await new Promise((r) => setTimeout(r, 250));
  const res = await fetch(img.src, { cache: 'no-store' });
  const buf = new Uint8Array(await res.arrayBuffer());
  let bin = '';
  for (const b of buf) bin += String.fromCharCode(b);
  return { src: img.src, b64: btoa(bin), w: img.naturalWidth, h: img.naturalHeight };
}, cfg.login.captchaSelector);

if (cap) {
  fs.writeFileSync(capPath, Buffer.from(cap.b64, 'base64'));
  fs.writeFileSync(path.join(outDir, 'captcha_src.txt'), cap.src, 'utf8');
  console.log('captcha saved (native):', JSON.stringify({ path: capPath, size: fs.statSync(capPath).size, dims: cap.w + 'x' + cap.h }));
} else {
  console.log('captcha <img> not found:', cfg.login.captchaSelector);
}

if (!captcha) {
  console.log('\nNext step: read ' + capPath + ' and re-run with --captcha <CODE> (do NOT reload the page).');
  if (cfg.login.submitText) await shoot(page, path.join(outDir, 'login_page.png'));
  await browser.disconnect();
  process.exit(0);
}

console.log('captcha filled:', JSON.stringify(await setInputValue(page, cfg.login.captchaPlaceholder, captcha)));
await sleep(cfg.timing.afterTypeMs ?? 800);

const clicked = await page.evaluate((text) => {
  const norm = (s) => (s || '').replace(/\s+/g, '');
  const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
  const el = [...document.querySelectorAll('button, div, span')].find((e) => vis(e) && norm(e.innerText) === norm(text));
  if (!el) return null;
  el.click();
  return norm(el.innerText);
}, cfg.login.submitText);
console.log('submit clicked:', clicked);

await sleep(cfg.timing.afterSubmitMs ?? 6000);
try { await page.waitForNetworkIdle({ idleTime: 1500, timeout: 20000 }); } catch { /* keep going */ }

const after = await page.evaluate(() => ({
  url: location.href,
  localKeys: Object.keys(localStorage),
  text: (document.body.innerText || '').replace(/\n{2,}/g, '\n').slice(0, 800),
}));
console.log('AFTER LOGIN:', JSON.stringify(after, null, 2));
console.log('dialog:', JSON.stringify(await lastVisibleDialog(page)));
await shoot(page, path.join(outDir, 'after_login.png'));
console.log('saved', path.join(outDir, 'after_login.png'));
await browser.disconnect();
