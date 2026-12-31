// SIGNUP-KEY (B102, follow-up of SIGNOUT-2): runs the sign-up page's own script. The four code steps (check the email code, new
// email code, send the SMS code, check the SMS code) send the key of this browser too, and a refusal is shown in each of them
// with the button that starts again. The API is a stand-in. Run: node --test _tools/signup-key.test.cjs
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const page = fs.readFileSync(path.join(__dirname, "..", "signup.html"), "utf8");
const script = page.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
const ids = new Set([...page.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
const KEY = /^[A-Za-z0-9_-]{43}$/;
const REFUSED = "This sign-up was started in another browser. Please start again here.";
const FORM = {
  yourName: "Asha Rao", legalName: "ABC PVT LTD", displayName: "ABC", brandName: "ABC Express", email: "asha@example.test", phone: "9876543210",
  commercialIntent: "TRIAL", planCode: "STARTER_MONTHLY_E2E", billingCycle: "", businessTypeCode: "COURIER", msmeBand: "MSME_SMALL",
};
const EMPTY = {
  yourName: "", legalName: "", displayName: "", brandName: "", email: "", phone: "", msmeBand: "MSME_MICRO", commercialIntent: "TRIAL",
  planCode: "SCALE_MONTHLY_E2E", billingCycle: "", businessTypeCode: "", otp: "", mobileOtp: "", mobileNew: "", password: "", confirm: "",
};
const store = () => { const items = new Map(); return { items, getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, String(v)), removeItem: (k) => void items.delete(k) }; };

/** `kept`: the browser's own storage; `tab`: what one tab keeps. The same ones again = a refresh or Back. */
function open({ hostname = "www.nexos.co.in", kept = store(), tab = store(), form = FORM } = {}) {
  const boxes = {};
  const box = (id) => {
    assert.ok(ids.has(id), `the page has no element "${id}"`);
    return (boxes[id] ??= {
      id, value: form[id] ?? "", textContent: "", className: "", disabled: false, dataset: {}, style: {},
      on: new Set(new RegExp(`class="[^"]*\\bhidden\\b[^"]*"[^>]*\\bid="${id}"|\\bid="${id}"[^>]*class="[^"]*\\bhidden\\b`).test(page) ? ["hidden"] : []),
      classList: { add: (c) => boxes[id].on.add(c), remove: (c) => boxes[id].on.delete(c), contains: (c) => boxes[id].on.has(c), toggle: (c, yes) => (yes ? boxes[id].on.add(c) : boxes[id].on.delete(c)) },
      addEventListener() {}, focus() {},
    });
  };
  const calls = [], answers = [], cookies = [], opened = [], heard = {};
  const document = { getElementById: box, querySelectorAll: () => [], querySelector: () => null, addEventListener() {} };
  Object.defineProperty(document, "cookie", { get: () => "", set: (line) => void cookies.push(line) });
  const location = { hostname, search: "", replace: (to) => void opened.push(["replace", to]) };
  Object.defineProperty(location, "href", { get: () => "", set: (to) => void opened.push(["href", to]) });
  const window = {
    localStorage: kept, sessionStorage: tab, document, location, URLSearchParams, URL, console, crypto: webcrypto, setInterval: () => 0, clearInterval() {},
    addEventListener: (kind, fn) => (heard[kind] ??= []).push(fn),
    fetch: async (url, o) => {
      calls.push([url.replace(/^.*\/api/, ""), JSON.parse(o.body)]);
      const a = answers.shift();
      assert.ok(a, `no answer prepared for ${url}`);
      return { ok: !a.code, status: a.code ? 403 : 201, json: async () => (a.code ? { errors: [{ code: a.code, message: a.message ?? a.code }] } : { data: a }) };
    },
  };
  window.window = window;
  vm.runInNewContext(script, window);
  return {
    window, box, calls, cookies, opened, kept, tab,
    reply: (...a) => answers.push(...a),
    comes: (persisted) => (heard.pageshow ?? []).forEach((f) => f({ persisted })),
    step: () => ["step-account", "step-otp", "step-mobile", "step-password", "step-done"].filter((s) => !box(s).on.has("hidden")).join(),
    seen: (id) => !box(id).on.has("hidden"),
    values: () => Object.fromEntries(Object.keys(EMPTY).map((id) => [id, box(id).value])),
  };
}
const START = { signupSessionId: "made-up-number-1", newCodeInSeconds: 60, sessionExpiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString() };
const NO = { code: "SIGNUP_OTHER_BROWSER", message: "some other words" };
const keyOf = (p) => p.calls.filter((c) => c[0] === "/signup/initiate").at(-1)[1].browserKey;
const id = "made-up-number-1";
async function start(p = open()) { p.reply(START); await p.window.doInitiate(); assert.equal(p.step(), "step-otp", p.box("msg1").textContent); return p; }
const settle = () => new Promise((done) => setImmediate(done)); // the SMS is asked for by itself after the email code
/** The email code is right; `sms` is the answer to the SMS that is asked for by itself. */
async function toMobile(p, sms = { codesLeft: 2 }) {
  p.box("otp").value = "111111";
  p.reply({ mobileChecked: false }, sms);
  await p.window.doVerify(); await settle();
  assert.equal(p.step(), "step-mobile");
  return p;
}
const onMobile = async () => { const p = await toMobile(await start()); p.box("mobileOtp").value = "222222"; return p; };

/** Every place the page asks one of the four: how it gets there, the press, the step, its message and its button. */
const PLACES = [
  { name: "check the email code", to: async () => { const p = await start(); p.box("otp").value = "111111"; return p; }, press: (p) => p.window.doVerify(), step: "step-otp", msg: "msg2", again: "btnStartAgainEmail", call: "/signup/otp/verify", good: { mobileChecked: true, phone: "9876543210" } },
  { name: "new email code", to: () => start(), press: (p) => p.window.doResend(), step: "step-otp", msg: "msg2", again: "btnStartAgainEmail", call: "/signup/otp/resend", good: {} },
  { name: "send the SMS code again", to: onMobile, press: async (p) => { p.window.doMobileResend(); await settle(); }, step: "step-mobile", msg: "msgM", again: "btnStartAgainMobile", call: "/signup/phone/send-otp", good: { codesLeft: 1 } },
  { name: "send the SMS code to another number", to: async () => { const p = await onMobile(); p.window.showChangeMobile(); p.box("mobileNew").value = "9123456780"; return p; }, press: async (p) => { p.window.doMobileSendNew(); await settle(); }, step: "step-mobile", msg: "msgM", again: "btnStartAgainMobile", call: "/signup/phone/send-otp", good: { codesLeft: 1 } },
  { name: "check the SMS code", to: onMobile, press: (p) => p.window.doMobileVerify(), step: "step-mobile", msg: "msgM", again: "btnStartAgainMobile", call: "/signup/phone/verify", good: {} },
];

test("the four code steps send the key of this browser, the same one as the start", async () => {
  const p = await start();
  p.reply({}); await p.window.doResend();
  await toMobile(p);
  p.box("mobileOtp").value = "222222";
  p.reply({}); await p.window.doMobileVerify();
  const browserKey = keyOf(p);
  assert.match(browserKey, KEY);
  assert.deepEqual(p.calls.slice(1), [
    ["/signup/otp/resend", { signupSessionId: id, browserKey }],
    ["/signup/otp/verify", { signupSessionId: id, otp: "111111", browserKey }],
    ["/signup/phone/send-otp", { signupSessionId: id, phone: "9876543210", countryCode: "+91", browserKey }],
    ["/signup/phone/verify", { signupSessionId: id, otp: "222222", browserKey }],
  ]);
});

test("after a reload in the same browser the same details go on with the same key in the code steps", async () => {
  const kept = store();
  const before = await start(open({ kept }));
  const p = await toMobile(await start(open({ kept })));
  assert.equal(p.calls.find((c) => c[0] === "/signup/otp/verify")[1].browserKey, keyOf(before));
});

for (const at of PLACES) {
  test(at.name + ": refused: the words of screen 8 and Start again, which opens an empty first step with a new key", async () => {
    const p = await at.to();
    const first = keyOf(p);
    assert.equal(p.seen(at.again), false);
    p.reply(NO); await at.press(p);
    assert.equal(p.calls.at(-1)[0], at.call);
    assert.deepEqual([p.step(), p.box(at.msg).textContent, p.box(at.msg).className, p.seen(at.again)], [at.step, REFUSED, "msg err", true]);
    for (const field of ["otp", "mobileOtp", "mobileNew"]) assert.equal(p.box("err-" + field).textContent, "", field); // it is not about what was typed
    p.window.startAgain();
    assert.deepEqual([p.step(), p.values(), p.box(at.msg).textContent, p.seen(at.again)], ["step-account", EMPTY, "", false]);
    assert.equal(JSON.stringify([...p.kept.items]).includes(first), false);
    for (const [field, v] of Object.entries(FORM)) p.box(field).value = v;
    await start(p);
    assert.notEqual(keyOf(p), first);
  });

  test(at.name + ": the button goes with its message: gone at the next try, and never there for another refusal", async () => {
    const p = await at.to();
    p.reply(NO); await at.press(p);
    p.reply({ code: "SIGNUP_ANOTHER", message: "Another refusal." }); await at.press(p);
    assert.deepEqual([p.box(at.msg).textContent, p.seen(at.again)], ["Another refusal.", false]);
    p.reply(NO); await at.press(p);
    assert.equal(p.seen(at.again), true);
    p.reply(at.good, at.good); await at.press(p); await settle();
    assert.equal(p.seen(at.again), false);
  });
}

test("the SMS that is asked for by itself after the email code is refused: the same words and button on the mobile step", async () => {
  const p = await toMobile(await start(), NO);
  assert.deepEqual([p.box("msgM").textContent, p.seen("btnStartAgainMobile")], [REFUSED, true]);
});

test("each step has its own quiet Start again button right under its message, hidden at first", () => {
  for (const [msgId, button] of [["msg2", "btnStartAgainEmail"], ["msgM", "btnStartAgainMobile"], ["msg3", "btnStartAgain"]]) {
    assert.match(page, new RegExp(`<div class="msg" id="${msgId}"></div>\\s*<button class="btn ghost hidden" id="${button}" onclick="startAgain\\(\\)">Start again</button>`));
  }
});
