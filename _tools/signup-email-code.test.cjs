// EMAIL-DELIVERY (B100): runs the sign-up page's own script on the email code step: the wait before a new code, the
// limits, a refused address, "Use a different email address", and the sender address per site. The API is a stand-in.
// Run: node --test _tools/signup-email-code.test.cjs
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const page = fs.readFileSync(path.join(__dirname, "..", "signup.html"), "utf8");
const script = page.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
const FORM = {
  yourName: "Asha Rao", legalName: "ABC PVT LTD", displayName: "ABC", email: "asha@example.test", phone: "9876543210",
  commercialIntent: "TRIAL", planCode: "STARTER_MONTHLY_E2E", businessTypeCode: "COURIER", msmeBand: "MSME_MICRO",
};

/** `kept` = the browser's own storage; give the same one again for a refresh or a second tab. */
function open(hostname = "www.nexos.co.in", kept = browser()) {
  const boxes = {};
  const box = (id) => (boxes[id] ??= {
    id, value: FORM[id] ?? "", textContent: "", className: "", innerHTML: "", disabled: false, dataset: {}, style: {}, focused: 0,
    on: new Set(),
    classList: {
      add: (c) => box(id).on.add(c), remove: (c) => box(id).on.delete(c), contains: (c) => box(id).on.has(c),
      toggle: (c, yes) => (yes ? box(id).on.add(c) : box(id).on.delete(c)),
    },
    setAttribute() {}, removeAttribute() {}, addEventListener() {}, focus() { box(id).focused++; }, appendChild() {}, querySelectorAll: () => [], querySelector: () => null,
  });
  let now = 1_000_000;
  let nextTimer = 1;
  const timers = new Map();
  const calls = [];
  const answers = [];
  class Clock extends Date { static now() { return now; } }
  const window = {
    localStorage: kept,
    document: { getElementById: box, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, createElement: () => box("made") },
    location: { hostname, search: "", href: "" }, URLSearchParams, URL, console, crypto: webcrypto, addEventListener() {}, Date: Clock, setTimeout, clearTimeout,
    setInterval: (fn) => { timers.set(nextTimer, fn); return nextTimer++; }, clearInterval: (id) => timers.delete(id),
    fetch: async (url, o) => {
      calls.push([url.replace(/^.*\/api/, ""), JSON.parse(o.body)]);
      const a = answers.shift();
      return { ok: !a.code, status: a.code ? a.status ?? 429 : 201, json: async () => (a.code ? { errors: [{ code: a.code, message: a.message }] } : { data: a }) };
    },
  };
  window.window = window;
  vm.runInNewContext(script, window);
  return {
    window, box, calls, timers,
    reply: (a) => answers.push(a),
    pass: (seconds) => { for (let i = 0; i < seconds; i++) { now += 1000; [...timers.values()].forEach((f) => f()); } },
    shown: () => ["step-account", "step-otp", "step-mobile"].filter((s) => !box(s).on.has("hidden")),
  };
}
/** localStorage of one browser. `broken`: a browser that refuses to keep anything. */
function browser(broken = false) {
  const items = new Map();
  const use = (f) => (...a) => { if (broken) throw new Error("SecurityError"); return f(...a); };
  return { items, getItem: use((k) => items.get(k) ?? null), setItem: use((k, v) => void items.set(k, String(v))), removeItem: use((k) => void items.delete(k)) };
}
async function toEmailStep(p, answer = { signupSessionId: "s-1", newCodeInSeconds: 60 }) {
  p.reply(answer);
  await p.window.doInitiate();
  assert.deepEqual(p.shown(), ["step-otp"], p.box("msg1").textContent);
}

test("the approved help words are on the email step", () => {
  const step = page.slice(page.indexOf('id="step-otp"'), page.indexOf('id="step-mobile"')).replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  assert.ok(step.includes(
    'Did not get the code? It can take a few minutes to arrive. ' +
    '1. Look in your Junk or Spam folder for an email from NEXOS with the subject "Your NEXOS sign up code". ' +
    "2. Using a company email? Your company's mail filter may be holding it, and you may not be able to see it. Ask your IT team to look in quarantine for an email from accounts@notify.nexos.co.in. " +
    "3. Ask for a new code. Only the newest code works. " +
    "4. Still nothing? Use a different email address or write to support@nexos.co.in."), step);
});

test("the button counts down from the API's seconds, then can be used", async () => {
  const p = open();
  await toEmailStep(p, { signupSessionId: "s-1", newCodeInSeconds: 45 });
  const b = p.box("btnResend");
  assert.deepEqual([b.disabled, b.textContent], [true, "Send a new code in 0:45"]);
  p.pass(40);
  assert.equal(b.textContent, "Send a new code in 0:05");
  p.pass(5);
  assert.deepEqual([b.disabled, b.textContent, p.timers.size], [false, "Send a new code", 0]);
});

test("a new code: the words, the old code cleared, the wait starts again", async () => {
  const p = open();
  await toEmailStep(p);
  p.pass(60);
  p.box("otp").value = "111111";
  p.reply({ signupSessionId: "s-1", newCodeInSeconds: 60 });
  await p.window.doResend();
  // CHANGED 31 Dec 2026 (SIGNUP-KEY): the code steps send the key of this browser too.
  assert.deepEqual(p.calls.at(-1), ["/signup/otp/resend", { signupSessionId: "s-1", browserKey: sentKey(p) }]);
  assert.equal(p.box("msg2").textContent, "We have sent a new code. Older codes no longer work.");
  assert.equal(p.box("otp").value, "");
  assert.deepEqual([p.box("btnResend").disabled, p.box("btnResend").textContent], [true, "Send a new code in 1:00"]);
});

test("asked too early: the wait from the API, no error", async () => {
  const p = open();
  await toEmailStep(p);
  p.pass(60);
  p.reply({ code: "SIGNUP_OTP_COOLDOWN", message: "Please wait 12s before you ask for a new code." });
  await p.window.doResend();
  assert.equal(p.box("btnResend").textContent, "Send a new code in 0:12");
  assert.equal(p.box("msg2").textContent, "");
});

test("no more codes: the words are shown and the button stays off", async () => {
  const p = open();
  await toEmailStep(p);
  p.pass(60);
  const words = "We have sent the most codes we can for now. Wait 24 hours, use a different email address, or write to support@nexos.co.in.";
  p.reply({ code: "SIGNUP_NO_MORE_EMAIL_CODES", message: words });
  await p.window.doResend();
  assert.deepEqual([p.box("msg2").textContent, p.box("btnResend").disabled, p.box("btnResend").textContent], [words, true, "Send a new code"]);
});

test("a refused address: the words on the code step, and under the email box on step 1", async () => {
  const words = "This email address did not accept our email. Check the spelling or use a different email address.";
  const p = open();
  await toEmailStep(p);
  p.pass(60);
  p.reply({ code: "SIGNUP_EMAIL_REFUSED", message: words, status: 422 });
  await p.window.doResend();
  assert.equal(p.box("msg2").textContent, words);
  p.window.useOtherEmail();
  p.reply({ code: "SIGNUP_EMAIL_REFUSED", message: words, status: 422 });
  await p.window.doInitiate();
  assert.deepEqual([p.shown(), p.box("err-email").textContent, p.box("msg1").textContent], [["step-account"], words, words]);
});

test("Use a different email address: back to step 1 with the form still filled; the new address is used", async () => {
  const p = open();
  await toEmailStep(p);
  p.window.useOtherEmail();
  assert.deepEqual(p.shown(), ["step-account"]);
  assert.equal(p.box("legalName").value, "ABC PVT LTD");
  assert.equal(p.box("email").focused, 1);
  assert.equal(p.timers.size, 0);
  p.box("email").value = "other@example.test";
  await toEmailStep(p, { signupSessionId: "s-2", newCodeInSeconds: 60 });
  assert.equal(p.calls.at(-1)[1].email, "other@example.test");
  assert.equal(p.box("otpEmail").textContent, "other@example.test");
  assert.equal(p.box("btnResend").textContent, "Send a new code in 1:00");
});

test("the sender address shown is the site's own", () => {
  assert.equal(open("staging.nexos.co.in").box("otpSender").textContent, "accounts@staging.nexos.co.in");
  assert.equal(open("www.nexos.co.in").box("otpSender").textContent, ""); // untouched: the page's own text, live address
});

// ---- Repair I-5 (25 Dec 2026): the API gives an open sign-up back only to the browser that started it ----
// CHANGED 30 Dec 2026 (SIGNOUT-2 point 5): the browser proves it with an own random key (browserKey) instead of the number of
// the sign-up. So the first start sends a key too, and "the same sign-up" means the same key.
const until = (hours) => new Date(1_000_000 + hours * 3_600_000).toISOString();
const started = (id, hours = 24) => ({ signupSessionId: id, newCodeInSeconds: 60, sessionExpiresAt: until(hours) });
const starts = (p) => p.calls.filter((c) => c[0] === "/signup/initiate").map((c) => c[1].browserKey);
const sentKey = (p) => starts(p).at(-1);

test("after a refresh, in a second tab and after Back the same browser sends the key of the first time", async () => {
  const kept = browser();
  const p = open(undefined, kept);
  await toEmailStep(p, started("s-1"));
  const first = sentKey(p);
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  for (const again of [open(undefined, kept), open(undefined, kept)]) {
    await toEmailStep(again, started("s-1"));
    assert.equal(sentKey(again), first);
  }
  p.window.useOtherEmail(); // back to step 1, nothing changed
  await toEmailStep(p, started("s-1"));
  assert.equal(sentKey(p), first);
});

test("capitals and double spaces are the same details", async () => {
  const kept = browser();
  const before = open(undefined, kept);
  await toEmailStep(before, started("s-1"));
  const p = open(undefined, kept);
  p.box("legalName").value = " abc  pvt ltd ";
  p.box("email").value = "Asha@Example.test";
  await toEmailStep(p, started("s-1"));
  assert.equal(sentKey(p), sentKey(before));
});

test("another address or other details: a new sign-up; back to the first ones: the first sign-up is still there", async () => {
  const kept = browser();
  const p = open(undefined, kept);
  await toEmailStep(p, started("s-1"));
  for (const [field, value] of [["email", "other@example.test"], ["legalName", "XYZ PVT LTD"], ["planCode", "GROWTH_MONTHLY_E2E"], ["businessTypeCode", "COLOADER"]]) {
    const before = p.box(field).value;
    p.box(field).value = value;
    await toEmailStep(p, started(`s-${field}`));
    assert.equal(starts(p).indexOf(sentKey(p)), starts(p).length - 1, field); // a key not sent before
    p.box(field).value = before;
  }
  await toEmailStep(p, started("s-1"));
  assert.equal(sentKey(p), starts(p)[0]);
});

test("another browser has another key", async () => {
  const a = open(), b = open();
  await toEmailStep(a, started("s-1"));
  await toEmailStep(b, started("s-2"));
  assert.notEqual(sentKey(a), sentKey(b));
});

test("the API gave a new sign-up: from then on the page works with the new number", async () => {
  const kept = browser();
  await toEmailStep(open(undefined, kept), started("s-1"));
  const p = open(undefined, kept);
  await toEmailStep(p, started("s-2"));
  p.pass(60);
  p.reply({ newCodeInSeconds: 60 });
  await p.window.doResend();
  assert.deepEqual(p.calls.at(-1)[1], { signupSessionId: "s-2", browserKey: sentKey(p) });
});

test("a sign-up that ended or is finished is not kept; at most 10 are kept; no email address or name in the storage", async () => {
  const kept = browser();
  const old = open(undefined, kept);
  await toEmailStep(old, started("s-old", -1));
  const p = open(undefined, kept);
  await toEmailStep(p, started("s-1"));
  assert.notEqual(sentKey(p), sentKey(old));
  for (let i = 0; i < 12; i++) { p.box("email").value = `asha${i}@example.test`; await toEmailStep(p, started(`s-many-${i}`)); }
  const text = JSON.stringify([...kept.items]);
  const many = starts(p).slice(1);
  assert.equal(many.filter((key) => text.includes(key)).length, 10);
  assert.doesNotMatch(text, /asha|example|abc/i);
  p.box("password").value = p.box("confirm").value = "made-up-pass";
  p.reply({ signupOutcome: "REVIEW_PENDING" });
  await p.window.doComplete();
  assert.equal(JSON.stringify([...kept.items]).includes(many[11]), false);
  assert.equal(JSON.stringify([...kept.items]).includes(many[10]), true);
});

test("a browser that keeps nothing, or a broken entry: the sign-up still works", async () => {
  const p = open(undefined, browser(true));
  await toEmailStep(p, started("s-1"));
  await toEmailStep(p, started("s-1"));
  assert.equal(sentKey(p), starts(p)[0]); // the open page itself still knows it
  for (const broken of ["not json", "null", "[]", '{"x":1}']) {
    const kept = browser();
    await toEmailStep(open(undefined, kept), started("s-1"));
    for (const k of kept.items.keys()) kept.items.set(k, broken);
    await toEmailStep(open(undefined, kept), started("s-2"));
  }
});
