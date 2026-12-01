// preflight.mjs — decide whether an activity may be attempted, BEFORE spending anything.
//
//   node scripts/preflight.mjs --config examples/mycourse.json --activity 正式考试
//
// Reads the project/activity config and the prepare endpoint (both read-only) and prints a
// verdict. Exit codes: 0 = go, 3 = not open / no attempts left, 4 = session expired.
//
// Learned on a real platform: the same project can have DIFFERENT windows per school
// (one school open 10-16..12-16, another 11-21..12-10), and clicking "start" silently
// consumes nothing but the server answers 104 「考试还未开放，请耐心等待！」. Checking the
// window + remaining attempts first is free; guessing is not.

import fs from 'node:fs';
import { connect, loadConfig } from './cdp-lib.mjs';

const argv = process.argv.slice(2);
const arg = (n, d = null) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const { cfg } = loadConfig(arg('config'));
const activityName = arg('activity', cfg.preflight?.defaultActivity || '正式考试');
const A = cfg.api;

const { browser, page } = await connect({ browserURL: cfg.site.browserURL, urlPart: cfg.site.host });

const probe = await page.evaluate(async (api, name) => {
  const post = async (url, body = '{}') => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    let json = null;
    try { json = await r.json(); } catch {}
    return { status: r.status, json };
  };
  const user = await post(api.user);
  const proj = await post(api.project);
  const list = proj.json?.data?.result?.studyActivityList || [];
  const act = list.find((a) => a.name === name) || null;
  let prepare = null;
  if (act) {
    // The prepare endpoint is picky about its body. Seen in the wild (2026-12): the SPA posts
    // `{}` and gets 200, while `{userActivityId}` gets 104 "您暂不能参与哦" even though the exam
    // IS open — a false NOT-OPEN verdict that wastes a whole round of planning.
    // So probe both shapes and keep the first one that actually yields a paper spec.
    const bodies = ['{}', JSON.stringify({ userActivityId: act.userActivityId })];
    const tried = [];
    for (const body of bodies) {
      const p = await post(api.prepare, body);
      const entry = { body, status: p.status, code: p.json?.code, message: p.json?.message, result: p.json?.data?.result || null };
      tried.push(entry);
      if (entry.result) { prepare = entry; break; }
      if (!prepare) prepare = entry; // remember the rejection for reporting
    }
    prepare.attempts = tried;
  }
  return {
    user: user.json?.data?.result || null,
    userStatus: user.status,
    projectName: proj.json?.data?.result?.projectName || null,
    activities: list.map((a) => ({
      name: a.name,
      active: a.active,
      window: `${a.startTimeLabel} ~ ${a.endTimeLabel}`,
      totalTimes: a.examData?.totalTimes,
      doneTimes: a.examData?.doneTimes,
      answerTime: a.examData?.answerTime,
      displayState: a.examData?.displayState,
    })),
    activity: act
      ? { name: act.name, window: `${act.startTimeLabel} ~ ${act.endTimeLabel}`, totalTimes: act.examData?.totalTimes, doneTimes: act.examData?.doneTimes, active: act.active, displayState: act.examData?.displayState }
      : null,
    prepare,
  };
}, { user: A.user, project: A.project, prepare: A.prepare }, activityName);

console.log(JSON.stringify(probe, null, 2));

if (!probe.user || probe.userStatus === 401) {
  console.log('\nVERDICT: session expired — log in again (scripts/captcha.mjs grab / submit)');
  await browser.disconnect();
  process.exit(4);
}

console.log('\nLOGGED IN AS:', `${probe.user.userName} / ${probe.user.realName} / ${probe.user.tenantName} / ${probe.user.orgName}`);

if (!probe.activity) {
  console.log(`VERDICT: activity "${activityName}" not found in this project`);
  await browser.disconnect();
  process.exit(3);
}

const remaining = probe.activity.totalTimes >= 0 ? probe.activity.totalTimes - probe.activity.doneTimes : Infinity;
const open = probe.prepare?.result;
const today = new Date().toISOString().slice(0, 10);

console.log(`WINDOW      : ${probe.activity.window}`);
console.log(`ATTEMPTS    : ${probe.activity.totalTimes < 0 ? 'unlimited' : `${probe.activity.doneTimes}/${probe.activity.totalTimes} used, ${remaining} left`}`);
console.log(`SERVER SAYS : ${open ? 'prepare ok — ' + JSON.stringify({ questionNum: open.questionNum, paperScore: open.paperScore, answerTime: open.answerTime, passScore: open.passScore }) : (probe.prepare?.code ? `${probe.prepare.code} ${probe.prepare.message}` : 'n/a')}`);

if (!open) {
  console.log(`\nVERDICT: NOT OPEN (${probe.prepare?.message || 'prepare rejected'}). Today is ${today}; window starts ${probe.activity.window.split(' ~ ')[0]}.`);
  await browser.disconnect();
  process.exit(3);
}
if (remaining <= 1) {
  console.log(`\nVERDICT: only ${remaining} attempt left — STOP and get explicit human confirmation before consuming it.`);
  await browser.disconnect();
  process.exit(3);
}

console.log('\nVERDICT: GO — collect the paper, answer, verify, then submit.');
await browser.disconnect();
process.exit(0);
