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

// 1) school dropdown (Element UI el-select: click input, type, click the matching item)
if (school && cfg.login.schoolPlaceholder) {
  const sel = await setInputValue(page, cfg.login.schoolPlaceholder, school);
  console.log('school typed:', JSON.stringify(sel));
  await sleep(cfg.timing.afterTypeMs ?? 1200);
  const picked = await page.evaluate(
    (itemSel, want) => {
      const norm = (s) => (s || '').replace(/\s+/g, '');
      const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
      const items = [...document.querySelectorAll(itemSel)].filter((el) => vis(el) && norm(el.innerText).includes(norm(want)));
      const exact = items.find((el) => norm(el.innerText) === norm(want)) || items[0];
      if (!exact) return null;
      exact.click();
      return exact.innerText.trim();
    },
    cfg.login.dropdownItem,
    school
  );
  console.log('school picked:', picked);
  await sleep(cfg.timing.afterTypeMs ?? 1000);
}

// 2) credentials
if (account) console.log('account:', JSON.stringify(await setInputValue(page, cfg.login.accountPlaceholder, account)));
if (password) console.log('password:', JSON.stringify(await setInputValue(page, cfg.login.passwordPlaceholder ?? 'password', password)));

// 3) captcha: crop the image, read it, then re-run with --captcha in the SAME live session
const capPath = path.join(outDir, 'captcha.png');
const shot = await shoot(page, capPath, { selector: cfg.login.captchaSelector });
console.log('captcha saved:', JSON.stringify(shot));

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
