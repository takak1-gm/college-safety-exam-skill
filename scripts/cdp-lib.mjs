// cdp-lib.mjs — thin, sandbox-friendly helpers for driving a browser over CDP.
//
// Design rules learned the hard way:
//   * connect(), never launch()   — the browser is started by the host shell.
//   * disconnect(), never close() — the session must outlive this process.
//   * dispatch real MouseEvents in-page instead of elementHandle.click(),
//     which can hang forever on Element UI targets.
//   * always re-read state after clicking; renders are async.

import puppeteer from 'puppeteer-core';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Default config path, resolved relative to this package (works from any CWD). */
export function defaultConfigPath() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', 'examples', 'mycourse.json');
}

/** Load a config: an explicit --config wins, otherwise the packaged example.
 *  Tolerates a UTF-8 BOM — Windows shells add one silently (e.g. `Set-Content -Encoding utf8`),
 *  and `JSON.parse` then dies with: Unexpected token '﻿'. */
export function loadConfig(explicitPath) {
  const p = explicitPath || defaultConfigPath();
  try {
    let text = readFileSync(p, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return { cfg: JSON.parse(text), path: p };
  } catch (e) {
    console.error('cannot read config at ' + p + ': ' + e.message);
    console.error('pass --config <path-to-config.json>');
    process.exit(2);
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Connect and return the page whose URL contains `urlPart` (or the last page). */
export async function connect({ browserURL = 'http://127.0.0.1:9222', urlPart = null } = {}) {
  const browser = await puppeteer.connect({ browserURL, defaultViewport: null });
  const pages = await browser.pages();
  const page = (urlPart && pages.find((p) => p.url().includes(urlPart))) || pages[pages.length - 1];
  page.setDefaultTimeout(20000);
  return { browser, page };
}

/** In-page: dispatch a full mouse sequence with sane coordinates. */
export const DISPATCH_CLICK = `(el) => {
  const r = el.getBoundingClientRect();
  const o = { bubbles: true, cancelable: true, view: window,
              clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
  el.dispatchEvent(new PointerEvent('pointerdown', o));
  el.dispatchEvent(new MouseEvent('mousedown', o));
  el.dispatchEvent(new PointerEvent('pointerup', o));
  el.dispatchEvent(new MouseEvent('mouseup', o));
  el.dispatchEvent(new MouseEvent('click', o));
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
}`;

/** Click by exact visible text (whitespace-insensitive). Returns a description or null. */
export async function clickByText(page, text, { selector = '*', last = false, root = null } = {}) {
  return page.evaluate(
    (sel, want, useLast, rootSel) => {
      const norm = (s) => (s || '').replace(/\s+/g, '');
      const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
      const scope = rootSel ? document.querySelector(rootSel) : document;
      if (!scope) return null;
      const hits = [...scope.querySelectorAll(sel)].filter(
        (el) => vis(el) && norm(el.innerText) === norm(want)
      );
      const el = useLast ? hits[hits.length - 1] : hits[0];
      if (!el) return null;
      const target = el.closest('button') || el;
      const r = target.getBoundingClientRect();
      const o = { bubbles: true, cancelable: true, view: window,
                  clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
      target.dispatchEvent(new MouseEvent('mousedown', o));
      target.dispatchEvent(new MouseEvent('mouseup', o));
      target.dispatchEvent(new MouseEvent('click', o));
      return `${target.tagName}.${target.className} "${norm(target.innerText).slice(0, 20)}" @${Math.round(r.x)},${Math.round(r.y)}`;
    },
    selector,
    text,
    last,
    root
  );
}

/** Click the n-th element of a selector. */
export async function clickNth(page, selector, index = 0) {
  return page.evaluate(
    (sel, i) => {
      const el = document.querySelectorAll(sel)[i];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const o = { bubbles: true, cancelable: true, view: window,
                  clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
      el.dispatchEvent(new MouseEvent('mousedown', o));
      el.dispatchEvent(new MouseEvent('mouseup', o));
      el.dispatchEvent(new MouseEvent('click', o));
      return { tag: el.tagName, cls: String(el.className).slice(0, 60) };
    },
    selector,
    index
  );
}

/** Set an input's value the way Vue's v-model expects (native setter + events).
 *  `fallbackSelector` is tried when the placeholder/name/id regex matches nothing. */
export async function setInputValue(page, placeholderRe, value, fallbackSelector = null) {
  return page.evaluate(
    (reSrc, v, fallbackSel) => {
      const re = new RegExp(reSrc);
      const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
      const inputs = [...document.querySelectorAll('input')].filter(vis);
      let el = inputs.find((i) => re.test(i.placeholder) || re.test(i.name) || re.test(i.id));
      let via = 'regex';
      if (!el && fallbackSel) {
        el = [...document.querySelectorAll(fallbackSel)].find(vis);
        via = 'fallback:' + fallbackSel;
      }
      if (!el) return null;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      el.focus();
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a' }));
      return { via, placeholder: el.placeholder, value: el.type === 'password' ? `***${el.value.length}` : el.value };
    },
    placeholderRe,
    value,
    fallbackSelector
  );
}

/** Wait until an <img> is actually decoded (naturalWidth > 0). Captchas routinely
 *  render as a blank box for the first few hundred ms. */
export async function waitForImage(page, selector, timeoutMs = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const ok = await page.evaluate((sel) => {
      const img = document.querySelector(sel);
      return !!img && img.complete && img.naturalWidth > 0;
    }, selector).catch(() => false);
    if (ok) return true;
    await sleep(250);
  }
  return false;
}

/** Recon: every visible input and every short clickable label. */
export async function recon(page) {
  return page.evaluate(() => {
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    return {
      url: location.href,
      title: document.title,
      inputs: [...document.querySelectorAll('input')].filter(vis).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          type: el.type,
          name: el.name,
          id: el.id,
          placeholder: el.placeholder,
          cls: String(el.className).slice(0, 60),
          rect: [r.x, r.y, r.width, r.height].map(Math.round),
        };
      }),
      clickables: [...document.querySelectorAll('button, a, div, span, label')]
        .filter((el) => vis(el) && el.children.length === 0 && norm(el.innerText).length <= 10)
        .slice(0, 40)
        .map((el) => ({ tag: el.tagName, text: norm(el.innerText), cls: String(el.className).slice(0, 50) })),
      dialogs: [...document.querySelectorAll('.el-dialog, .el-message-box, [role=dialog]')]
        .filter(vis)
        .map((el) => norm(el.innerText).slice(0, 200)),
    };
  });
}

/** Race a promise against a timeout — a headed window that is occluded or a locked
 *  desktop session can stall the compositor, and page.screenshot() then never resolves. */
export function withTimeout(promise, ms, label = 'operation') {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);
}

/** Screenshot an element (or the viewport) into `path`. Uses element rect in CSS px. */
export async function shoot(page, path, { selector = null, fullPage = false, timeoutMs = 15000 } = {}) {
  // puppeteer does not create directories; a missing .tmp/ is a silent ENOENT crash
  const dir = dirname(path);
  if (dir) mkdirSync(dir, { recursive: true });
  if (selector) {
    // prefer a real element screenshot: it scrolls into view and clips exactly
    const handle = await page.$(selector);
    if (handle) {
      try {
        await withTimeout(handle.screenshot({ path }), timeoutMs, 'screenshot(element)');
        const box = await handle.boundingBox();
        return { path, clip: box };
      } catch (e) {
        // fall through to the rect-based path below
      }
    }
    const box = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }, selector);
    if (box && box.width > 0 && box.height > 0) {
      await withTimeout(page.screenshot({ path, clip: box }), timeoutMs, 'screenshot(clip)');
      return { path, clip: box };
    }
  }
  await withTimeout(page.screenshot({ path, fullPage }), timeoutMs, 'screenshot');
  return { path, fullPage };
}

/** The last visible dialog (Element UI keeps closed ones in the DOM). */
export const lastVisibleDialog = (page) =>
  page.evaluate(() => {
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
    const d = [...document.querySelectorAll('.el-dialog, .el-message-box, [role=dialog]')].filter(vis).pop();
    if (!d) return null;
    return {
      text: (d.innerText || '').replace(/\n+/g, ' | '),
      buttons: [...d.querySelectorAll('button')].filter(vis).map((b) => (b.innerText || '').replace(/\s+/g, '')),
    };
  });

/** Confirm the newest dialog by clicking a button whose text matches. */
export async function confirmDialog(page, re = /^(确\s*定|确认|是|OK)$/) {
  return page.evaluate((reSrc) => {
    const rx = new RegExp(reSrc);
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight);
    const d = [...document.querySelectorAll('.el-dialog, .el-message-box, [role=dialog]')].filter(vis).pop();
    if (!d) return 'no dialog';
    const btn = [...d.querySelectorAll('button')].filter(vis).find((b) => rx.test(b.innerText || ''));
    if (!btn) return 'no matching button: ' + [...d.querySelectorAll('button')].map((b) => b.innerText).join('|');
    btn.click();
    return 'confirmed: ' + (btn.innerText || '').replace(/\s+/g, '');
  }, re.source);
}

/** Attach a network logger; `filter` is a RegExp over the URL. */
export function logNetwork(page, filter, sink = (line) => console.log(line)) {
  page.on('response', async (r) => {
    if (!filter.test(r.url())) return;
    let body = '';
    try { body = (await r.text()).slice(0, 1200); } catch { return; }
    sink(`[api] ${r.request().method()} ${r.url()} :: ${body.replace(/\s+/g, ' ').slice(0, 700)}`);
  });
}
