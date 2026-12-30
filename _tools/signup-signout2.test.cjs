// SIGNOUT-2 (B102), points 5 and 7: runs the sign-up page's own script. A sign-up belongs to the browser that started it
// (browserKey), the key reaches the app only in a short cookie, and nothing of the sign-up stays on the page after the app
// has opened. The API is a stand-in. Run: node --test _tools/signup-signout2.test.cjs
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
const CODE = "cmmadeupsession0001." + "a".repeat(43);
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
const keyOf = (p) => p.calls.filter((c) => c[0] === "/signup/initiate").at(-1)[1].browserKey;
async function start(p) { p.reply(START); await p.window.doInitiate(); assert.equal(p.step(), "step-otp", p.box("msg1").textContent); return p; }
async function last(p, answer) {
  p.window.goPassword();
  for (const [id, v] of Object.entries({ otp: "111111", mobileOtp: "222222", mobileNew: "9123456780", password: "made-up-pass", confirm: "made-up-pass" })) p.box(id).value = v;
  p.reply(answer);
  await p.window.doComplete();
  return p;
}
const finished = async (o) => last(await start(open(o)), { accessReady: true, handoverCode: CODE });

test("5: the start and the last step carry the key of this browser: long, random, the same one", async () => {
  const p = await finished();
  assert.match(keyOf(p), KEY);
  const done = p.calls.find((c) => c[0] === "/signup/complete")[1];
  assert.deepEqual(done, { signupSessionId: "made-up-number-1", password: "made-up-pass", browserKey: keyOf(p) });
  assert.notEqual(keyOf(await start(open())), keyOf(p));
});

test("5: the key replaces the number: the number of an open sign-up is never sent with the start and never kept", async () => {
  const kept = store();
  const p = await start(open({ kept }));
  const again = await start(open({ kept }));
  assert.equal(keyOf(again), keyOf(p));
  assert.equal("signupSessionId" in again.calls[0][1], false);
  assert.equal(JSON.stringify([...kept.items]).includes("made-up-number-1"), false);
  assert.equal(JSON.stringify([...kept.items]).includes(keyOf(p)), true);
});

test("5: a number kept by the page of before this release is dropped", async () => {
  const kept = store();
  await start(open({ kept }));
  const mark = Object.keys(JSON.parse(kept.items.get("nexos.signups")))[0];
  kept.items.set("nexos.signups", JSON.stringify({ [mark]: { id: "old-number", until: Date.now() + 3600_000, at: 1 } }));
  const p = await start(open({ kept }));
  assert.match(keyOf(p), KEY);
  assert.equal(JSON.stringify([p.calls, ...kept.items]).includes("old-number"), false);
});

test("5: other details, another key", async () => {
  const kept = store();
  const a = await start(open({ kept }));
  const b = await start(open({ kept, form: { ...FORM, email: "other@example.test" } }));
  assert.notEqual(keyOf(a), keyOf(b));
});

for (const [hostname, name, rest] of [
  ["www.nexos.co.in", "nexos_signup_browser", "; Domain=nexos.co.in; Secure"], ["nexos.co.in", "nexos_signup_browser", "; Domain=nexos.co.in; Secure"],
  ["staging.nexos.co.in", "nexos_signup_browser_staging", "; Domain=nexos.co.in; Secure"], ["localhost", "nexos_signup_browser_local", ""],
]) {
  test("5: " + hostname + ": the key goes to the app in its own cookie, only for that one page, 15 minutes", async () => {
    const p = await finished({ hostname });
    assert.deepEqual(p.cookies, [`${name}=${keyOf(p)}; Path=/signup/continue; Max-Age=900; SameSite=Strict${rest}`]);
  });
}

test("5: any other address sets no cookie; no cookie before the end, without a code, or on a refusal", async () => {
  for (const hostname of ["127.0.0.1", "nexos.co.in.example.test", "preview.nexos.co.in", "xnexos.co.in"]) assert.deepEqual((await finished({ hostname })).cookies, [], hostname);
  assert.deepEqual((await start(open())).cookies, []);
  assert.deepEqual((await last(await start(open()), { accessReady: false, signupOutcome: "REVIEW_PENDING", handoverCode: null })).cookies, []);
  assert.deepEqual((await last(await start(open()), { code: "SIGNUP_OTHER_BROWSER", message: REFUSED })).cookies, []);
});

test("5: the key stands in no address", async () => {
  const p = await finished();
  p.window.goToApp();
  assert.equal(JSON.stringify(p.opened).includes(keyOf(p)), false);
});

test("screen 8: the last step is refused: the words, and Start again, which opens an empty first step with a new key", async () => {
  const kept = store();
  const p = await start(open({ kept }));
  const first = keyOf(p);
  assert.equal(p.seen("btnStartAgain"), false);
  await last(p, { code: "SIGNUP_OTHER_BROWSER", message: "some other words" });
  assert.deepEqual([p.step(), p.box("msg3").textContent, p.box("msg3").className, p.seen("btnStartAgain")], ["step-password", REFUSED, "msg err", true]);
  p.window.startAgain();
  assert.deepEqual([p.step(), p.values(), p.box("msg3").textContent, p.seen("btnStartAgain")], ["step-account", EMPTY, "", false]);
  assert.equal(JSON.stringify([...kept.items]).includes(first), false);
  for (const [id, v] of Object.entries(FORM)) p.box(id).value = v;
  await start(p);
  assert.notEqual(keyOf(p), first);
});

test("screen 8: the button is a quiet button under the message; another refusal does not show it", async () => {
  assert.match(page, /<div class="msg" id="msg3"><\/div>\s*<button class="btn ghost hidden" id="btnStartAgain" onclick="startAgain\(\)">Start again<\/button>/);
  const p = await last(await start(open()), { code: "SIGNUP_WEAK_PASSWORD", message: "x" });
  assert.equal(p.seen("btnStartAgain"), false);
});

test("7: opening the app empties every box and the page's memory, and takes the sign-up page out of the history", async () => {
  const p = await finished();
  p.window.goToApp();
  assert.deepEqual(p.values(), EMPTY);
  assert.deepEqual(p.opened, [["replace", "https://app.nexos.co.in/signup/continue#code=" + CODE]]);
  assert.deepEqual([p.step(), p.box("otpEmail").textContent, p.box("mobileMasked").textContent], ["step-account", "", ""]);
  p.window.goToApp(); // nothing of the finished sign-up is left to open
  assert.equal(p.opened.length, 1);
});

test("7: without a code Sign in opens the same way", async () => {
  const p = await last(await start(open()), { accessReady: true, handoverCode: null });
  p.window.goToApp();
  assert.deepEqual([p.opened, p.values()], [[["replace", "https://app.nexos.co.in/signin"]], EMPTY]);
});

test("7: the codes and passwords are gone as soon as the sign-up is finished, also when the app is never opened", async () => {
  for (const answer of [{ accessReady: true, handoverCode: CODE }, { accessReady: false, signupOutcome: "REVIEW_PENDING" }]) {
    const p = await last(await start(open()), answer);
    assert.deepEqual([p.step(), p.values()], ["step-done", EMPTY]);
  }
});

for (const persisted of [true, false]) {
  test("7: the browser still brings the old page back filled in (" + (persisted ? "as it was" : "loaded again") + "): it is emptied", async () => {
    const tab = store();
    const p = await finished({ tab });
    p.window.goToApp();
    const back = persisted ? p : open({ tab }); // the boxes are filled in again by the browser
    for (const id of Object.keys(EMPTY)) back.box(id).value = FORM[id] || "left-over";
    back.comes(persisted);
    assert.deepEqual([back.step(), back.values()], ["step-account", EMPTY]);
    back.box("email").value = "next@example.test";
    const next = open({ tab, form: { ...FORM, email: "next@example.test" } });
    next.comes(false); // an ordinary refresh later: what is typed stays
    assert.equal(next.box("email").value, "next@example.test");
  });
}

test("7: Back or a refresh in the middle of a sign-up keeps what was typed", async () => {
  const p = await start(open());
  p.comes(true);
  assert.deepEqual([p.step(), p.box("email").value], ["step-otp", FORM.email]);
});
