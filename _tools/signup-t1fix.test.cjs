// T1-FIX (B106; prompt 298 part 2): runs the sign-up page's own script on the faults of the walk of 29 Dec 2026 (A, B, D,
// E, F, G, H), the used mobile number (step 4), the red line of a box and the trial words. The API is a stand-in.
// Run: node --test _tools/signup-t1fix.test.cjs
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
const FORM = {
  yourName: "Asha Rao", legalName: "ABC PVT LTD", displayName: "ABC", email: "asha@example.test", phone: "9876543210",
  commercialIntent: "TRIAL", planCode: "STARTER_MONTHLY_E2E", businessTypeCode: "COURIER", msmeBand: "MSME_MICRO",
};
const TRIAL_LINE = "Your 14-day free trial starts on the day daily work opens for your company.";
const USED = "This mobile number is already used by another NEXOS sign-in. Use a different number.";

function open(over = {}, search = "") {
  const boxes = {};
  const form = { ...FORM, ...over };
  const box = (id) => {
    assert.ok(ids.has(id) || id === "made", `the page has no element "${id}"`);
    return (boxes[id] ??= {
      id, value: form[id] ?? "", textContent: "", className: "", disabled: false, dataset: {}, style: {}, focused: 0, heard: {},
      on: new Set(new RegExp(`class="[^"]*\\bhidden\\b[^"]*"[^>]*\\bid="${id}"|\\bid="${id}"[^>]*class="[^"]*\\bhidden\\b`).test(page) ? ["hidden"] : []),
      classList: {
        add: (c) => boxes[id].on.add(c), remove: (c) => boxes[id].on.delete(c), contains: (c) => boxes[id].on.has(c),
        toggle: (c, yes) => (yes ? boxes[id].on.add(c) : boxes[id].on.delete(c)),
      },
      addEventListener(kind, fn) { (this.heard[kind] ??= []).push(fn); }, focus() { this.focused++; },
    });
  };
  let now = 1_000_000, nextTimer = 1;
  const timers = new Map(), calls = [], answers = [], items = new Map();
  class Clock extends Date { static now() { return now; } }
  const window = {
    localStorage: { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v), removeItem: (k) => void items.delete(k) },
    document: { getElementById: box, querySelectorAll: () => [], querySelector: () => null, addEventListener() {} },
    location: { hostname: "www.nexos.co.in", search, href: "" }, URLSearchParams, URL, console, crypto: webcrypto, addEventListener() {}, Date: Clock,
    setInterval: (fn) => { timers.set(nextTimer, fn); return nextTimer++; }, clearInterval: (id) => timers.delete(id),
    fetch: async (url, o) => {
      calls.push([url.replace(/^.*\/api/, ""), JSON.parse(o.body)]);
      const a = answers.shift();
      assert.ok(a, `no answer prepared for ${url}`);
      return { ok: !a.code, status: a.code ? 400 : 201, json: async () => (a.code ? { errors: [{ code: a.code, message: a.message ?? a.code }] } : { data: a }) };
    },
  };
  window.window = window;
  vm.runInNewContext(script, window);
  const settle = async () => { for (let i = 0; i < 12; i++) await null; await new Promise((r) => setImmediate(r)); };
  const p = {
    window, box, calls, settle,
    reply: (...a) => answers.push(...a),
    pass: (seconds) => { for (let i = 0; i < seconds; i++) { now += 1000; [...timers.values()].forEach((f) => f()); } },
    step: () => ["step-account", "step-otp", "step-mobile", "step-password", "step-done"].filter((s) => !box(s).on.has("hidden")).join(),
    seen: (id) => !box(id).on.has("hidden"),
    bars: () => ["d1", "d2", "d3", "d4"].filter((d) => box(d).on.has("on")).length,
    /** The person types into a box (or chooses in a list). */
    types: (id, value) => { box(id).value = value; for (const kind of ["input", "change"]) (box(id).heard[kind] ?? []).forEach((f) => f({ target: box(id) })); },
    red: (id) => (box(id).on.has("bad") ? box(`err-${id}`).textContent : ""),
    press: async (name) => { await window[name](); await settle(); },
  };
  return p;
}
const START = { signupSessionId: "s-1", newCodeInSeconds: 60 };
const SMS = { phone: "+919876543210", otpExpiresAt: new Date(1_000_000 + 600_000).toISOString(), codesLeft: 2 };
async function atEmail(p) { p.reply(START); await p.press("doInitiate"); assert.equal(p.step(), "step-otp"); return p; }
async function emailOk(p, ...sms) { p.box("otp").value = "111111"; p.reply({ status: "VERIFIED", mobileChecked: false }, ...sms); await p.press("doVerify"); return p; }
const atMobile = async (p, sms = SMS) => emailOk(await atEmail(p), sms);
async function typeSms(p, answer, code = "222222") { p.box("mobileOtp").value = code; p.reply(answer); await p.press("doMobileVerify"); }

test("H: the email step says it in plain words, one line for each case", async () => {
  for (const [answer, words] of [
    [{ code: "SIGNUP_OTP_INCORRECT", message: "Incorrect OTP. 4 attempts remaining." }, "This code is not right. Check the email and try again. 4 tries left."],
    [{ code: "SIGNUP_OTP_INCORRECT", message: "Incorrect OTP. 1 attempts remaining." }, "This code is not right. Check the email and try again. 1 try left."],
    [{ code: "SIGNUP_NO_ACTIVE_OTP", message: "No active OTP. Request a new one." }, "This code has expired. Send a new code."],
  ]) {
    const p = await atEmail(open());
    p.box("otp").value = "000000"; p.reply(answer);
    await p.press("doVerify");
    assert.deepEqual([p.red("otp"), p.box("msg2").textContent], [words, words]);
  }
  const p = await atEmail(open());
  p.box("otp").value = "12ab56";
  await p.press("doVerify");
  assert.deepEqual([p.red("otp"), p.calls.length], ["Enter the 6-digit code.", 1]);
});

test("H: asked again too early with other details: the wait in plain words", async () => {
  for (const [s, words] of [["55", "Wait 55 seconds before you ask for a new code."], ["1", "Wait 1 second before you ask for a new code."]]) {
    const p = open();
    p.reply({ code: "SIGNUP_OTP_COOLDOWN", message: `Please wait ${s}s before you ask for a new code.` });
    await p.press("doInitiate");
    assert.equal(p.box("msg1").textContent, words);
  }
});

test("E: too many wrong tries, on the email step and on the mobile step", async () => {
  const words = "Too many wrong tries with this code. Send a new code.";
  for (const answer of [{ code: "SIGNUP_OTP_INCORRECT", message: "Incorrect OTP. 0 attempts remaining." }, { code: "SIGNUP_OTP_MAX_ATTEMPTS", message: "Too many incorrect attempts. Request a new OTP." }]) {
    const p = await atEmail(open());
    p.box("otp").value = "000000"; p.reply(answer);
    await p.press("doVerify");
    assert.equal(p.red("otp"), words);
    const m = await atMobile(open());
    await typeSms(m, answer);
    assert.deepEqual([m.red("mobileOtp"), m.box("msgM").textContent], [words, words]);
  }
});

test("D: a new code was sent: the old red line is gone, on both steps", async () => {
  const p = await atEmail(open());
  p.box("otp").value = "000000"; p.reply({ code: "SIGNUP_OTP_INCORRECT", message: "Incorrect OTP. 4 attempts remaining." });
  await p.press("doVerify");
  p.pass(60); p.reply(START);
  await p.press("doResend");
  assert.deepEqual([p.red("otp"), p.box("msg2").textContent], ["", "We have sent a new code. Older codes no longer work."]);
  await emailOk(p, SMS);
  await typeSms(p, { code: "SIGNUP_OTP_INCORRECT", message: "Incorrect OTP. 3 attempts remaining." });
  assert.match(p.red("mobileOtp"), /3 tries left/);
  p.pass(60); p.reply(SMS);
  await p.press("doMobileResend");
  assert.deepEqual([p.red("mobileOtp"), p.box("msgM").textContent], ["", ""]);
});

test("B: started again within a minute: the page says that no new SMS was sent and what to do", async () => {
  const p = await emailOk(await atEmail(open()), { code: "SIGNUP_OTP_COOLDOWN", message: "Please wait 45s before requesting another OTP" });
  assert.equal(p.step(), "step-mobile");
  assert.equal(p.box("msgM").textContent, "We sent a code a moment ago. Type that code, or send a new one when the time is over.");
  assert.equal(p.red("mobileOtp"), "");
  assert.equal(p.box("btnMobileResend").textContent, "Send a new code in 0:45");
  await typeSms(p, { status: "PHONE_VERIFIED", phone: "9876543210" });
  assert.deepEqual([p.seen("mobileDoneBlock"), p.box("msgM").textContent], [true, ""]);
});

test("A: the number was checked in this same sign-up: no SMS, 'Mobile number checked' and Continue", async () => {
  const p = await atEmail(open());
  p.box("otp").value = "111111";
  p.reply({ status: "VERIFIED", mobileChecked: true, phone: "9876543210" });
  await p.press("doVerify");
  assert.equal(p.calls.some((c) => c[0] === "/signup/phone/send-otp"), false);
  assert.deepEqual([p.step(), p.seen("mobileDoneBlock"), p.seen("mobileCodeBlock"), p.seen("mobileSub")], ["step-mobile", true, false, false]);
  assert.equal(p.box("mobileChecked").textContent, "Mobile number checked: +91 98xxx x3210.");
  await p.press("goPassword");
  assert.equal(p.step(), "step-password");
});

test("F: the last screen shows 4 of 4 bars", async () => {
  const p = await atMobile(open());
  await typeSms(p, { status: "PHONE_VERIFIED" });
  await p.press("goPassword");
  p.box("password").value = p.box("confirm").value = "made-up-pass";
  p.reply({ accessReady: true, handoverCode: "x" });
  await p.press("doComplete");
  assert.deepEqual([p.step(), p.bars()], ["step-done", 4]);
});

test("G: Change mobile number has a way back; it asks for no code and the sent code can be typed", async () => {
  const p = await atMobile(open());
  await p.press("showChangeMobile");
  assert.deepEqual([p.seen("mobileCodeBlock"), p.seen("mobileChangeBlock"), p.seen("lnkBackToCode")], [false, true, true]);
  assert.match(page, /<a [^>]*id="lnkBackToCode"[^>]*>Back to the code<\/a>/);
  await p.press("doMobileSendNew"); // empty box: red
  const before = p.calls.length;
  await p.press("backToCode");
  assert.deepEqual([p.seen("mobileCodeBlock"), p.seen("mobileChangeBlock"), p.calls.length, p.red("mobileNew"), p.box("msgM").textContent], [true, false, before, "", ""]);
  await typeSms(p, { status: "PHONE_VERIFIED" });
  assert.equal(p.seen("mobileDoneBlock"), true);
});

test("4: a used number: said after the right code, the box for a new number opens, no way back to the spent code", async () => {
  const p = await atMobile(open());
  await typeSms(p, { code: "SIGNUP_MOBILE_USED", message: USED });
  assert.deepEqual([p.seen("mobileChangeBlock"), p.seen("mobileCodeBlock"), p.seen("mobileUsed"), p.box("mobileUsed").textContent, p.seen("lnkBackToCode")], [true, false, true, USED, false]);
  assert.equal(p.box("mobileNew").focused, 1);
  p.pass(60);
  p.box("mobileNew").value = "9123456780"; p.reply(SMS);
  await p.press("doMobileSendNew");
  assert.deepEqual([p.seen("mobileCodeBlock"), p.box("mobileMasked").textContent], [true, "+91 91xxx x6780"]);
  await p.press("showChangeMobile");
  assert.deepEqual([p.seen("mobileUsed"), p.seen("lnkBackToCode")], [false, true]);
});

test("4: the number was taken before the last step: back to the box for a new number, with the same words", async () => {
  const p = await atMobile(open());
  await typeSms(p, { status: "PHONE_VERIFIED" });
  await p.press("goPassword");
  p.box("password").value = p.box("confirm").value = "made-up-pass";
  p.reply({ code: "SIGNUP_MOBILE_USED", message: USED });
  await p.press("doComplete");
  assert.deepEqual([p.step(), p.bars(), p.seen("mobileChangeBlock"), p.seen("mobileDoneBlock"), p.box("mobileUsed").textContent], ["step-mobile", 3, true, false, USED]);
});

test("4: the words of the approved picture on the box for a new number", () => {
  const block = page.slice(page.indexOf('id="mobileChangeBlock"'), page.indexOf('id="mobileDoneBlock"'));
  assert.match(block, /<h2>Change mobile number<\/h2>/);
  assert.match(block, /<label for="mobileNew">New mobile number <span class="req">\*<\/span><\/label>/);
  assert.match(block, /placeholder="10 digits"/);
  assert.match(block, /id="btnMobileSendNew"[^>]*>Send code</);
});

test("the red line of a box goes away as soon as the box is right, and its line next to the button too", async () => {
  const p = open({ yourName: "", legalName: "", displayName: "", email: "x", phone: "12", businessTypeCode: "", commercialIntent: "PAID", billingCycle: "" });
  await p.press("doInitiate");
  const right = { yourName: "Asha Rao", legalName: "ABC PVT LTD", displayName: "ABC", email: "asha@example.test", phone: "9876543210", billingCycle: "MONTHLY", businessTypeCode: "COURIER" };
  let left = 7;
  assert.equal(p.box("msg1").textContent.split("\n").length, left);
  p.types("phone", "98765");
  assert.notEqual(p.red("phone"), "", "still wrong: still red");
  for (const [id, value] of Object.entries(right)) {
    const words = p.red(id);
    assert.notEqual(words, "", id);
    p.types(id, value);
    left--;
    assert.equal(p.red(id), "", id);
    assert.equal(p.box("msg1").textContent.includes(words), false, id);
    assert.equal(p.box("msg1").textContent.split("\n").filter(Boolean).length, left, id);
  }
  assert.equal(p.box("msg1").className, "msg");
});

test("the red line: the code boxes, the new number and the two passwords", async () => {
  const p = await atEmail(open());
  p.box("otp").value = "000000"; p.reply({ code: "SIGNUP_OTP_INCORRECT", message: "Incorrect OTP. 4 attempts remaining." });
  await p.press("doVerify");
  p.types("otp", "12345"); assert.notEqual(p.red("otp"), "");
  p.types("otp", "123456"); assert.deepEqual([p.red("otp"), p.box("msg2").textContent], ["", ""]);
  await emailOk(p, SMS);
  await p.press("doMobileVerify"); assert.notEqual(p.red("mobileOtp"), "");
  p.types("mobileOtp", "123456"); assert.equal(p.red("mobileOtp"), "");
  await p.press("showChangeMobile"); await p.press("doMobileSendNew"); assert.notEqual(p.red("mobileNew"), "");
  p.types("mobileNew", "+91 91234 56780"); assert.equal(p.red("mobileNew"), "");
  await p.press("goPassword");
  p.box("password").value = "short"; await p.press("doComplete"); assert.notEqual(p.red("password"), "");
  p.types("password", "long-enough"); assert.equal(p.red("password"), "");
  p.box("confirm").value = "other"; await p.press("doComplete"); assert.notEqual(p.red("confirm"), "");
  p.types("password", "other-one"); assert.notEqual(p.red("confirm"), "");
  p.types("confirm", "other-one"); assert.equal(p.red("confirm"), "");
  // the message of a box that is right stays away; a message without a box is not touched by typing
  p.reply({ code: "SIGNUP_SESSION_EXPIRED", message: "Signup session has expired. Please start over." });
  await p.press("doComplete"); p.types("password", "third-one-x");
  assert.equal(p.box("msg3").textContent, "Signup session has expired. Please start over.");
});

test("the trial words: page description and the line for pilot access only", async () => {
  assert.match(page, /<meta name="description" content="[^"]*14-day free trial\. It starts on the day daily work opens for your company\.[^"]*">/);
  assert.doesNotMatch(page, /onboarding-ready 14-day trial/);
  assert.match(page, new RegExp(`<p [^>]*id="trialLine"[^>]*>${TRIAL_LINE.replace(/\./g, "\\.")}</p>`));
  const p = open();
  assert.equal(p.seen("trialLine"), true);
  p.box("commercialIntent").value = "PAID"; await p.press("syncCommercialCopy");
  assert.equal(p.seen("trialLine"), false);
  p.box("commercialIntent").value = "TRIAL"; await p.press("syncCommercialCopy");
  assert.equal(p.seen("trialLine"), true);
});

// PM 29 Dec 2026, point 4: the invite code of the sign-up address.
const INVITE = "Sales_2026-ab";
const BAD_CODE = { code: "SIGNUP_INVALID_INVITE_CODE", message: "This invite code is not valid. Check the code in your email, or sign up without it." };

test("invite: the code of the address goes with the start of the sign-up, exactly as it stands, and with nothing else", async () => {
  const p = open({}, `?invite=${INVITE}`);
  await atEmail(p);
  assert.deepEqual([p.calls[0][0], p.calls[0][1].invite], ["/signup/initiate", INVITE]);
  await emailOk(p, SMS);
  await typeSms(p, { status: "PHONE_VERIFIED", phone: "9876543210" });
  assert.ok(p.calls.length >= 4);
  assert.ok(!JSON.stringify(p.calls.slice(1)).includes(INVITE));
});

test("invite: no code in the address, or an empty one: nothing changes", async () => {
  for (const search of ["", "?invite=", "?plan=x"]) {
    const p = await atEmail(open({}, search));
    assert.deepEqual(["invite" in p.calls[0][1], p.seen("btnNoInvite")], [false, false]);
  }
});

test("invite: the server refuses the code: its own words, and a button to go on without the code", async () => {
  const p = open({}, "?invite=bad%20code");
  assert.equal(p.seen("btnNoInvite"), false);
  p.reply(BAD_CODE);
  await p.press("doInitiate");
  assert.deepEqual([p.step(), p.box("msg1").textContent, p.seen("btnNoInvite")], ["step-account", BAD_CODE.message, true]);
  assert.equal(p.calls[0][1].invite, "bad code");
  p.reply(START);
  await p.press("goOnWithoutInvite");
  assert.deepEqual([p.step(), "invite" in p.calls[1][1], p.seen("btnNoInvite"), p.box("msg1").textContent], ["step-otp", false, false, ""]);
  // Back to the first step and started again: the refused code does not come back.
  p.window.useOtherEmail(); p.box("email").value = "other@example.test"; p.reply(START);
  await p.press("doInitiate");
  assert.equal("invite" in p.calls[2][1], false);
});

test("invite: another refusal shows no such button, and the good code goes along again", async () => {
  const p = open({}, `?invite=${INVITE}`);
  p.reply({ code: "SIGNUP_INVALID_LEGAL_NAME", message: "Legal name is required (min 2 chars)" });
  await p.press("doInitiate");
  assert.equal(p.seen("btnNoInvite"), false);
  p.reply(START);
  await p.press("doInitiate");
  assert.equal(p.calls[1][1].invite, INVITE);
});

test("invite: the code is not kept in the browser, not written to the console and not passed on in an address", async () => {
  const p = open({}, `?invite=${INVITE}`);
  const said = [], kept = [];
  p.window.console = Object.fromEntries(["log", "info", "warn", "error", "debug"].map((k) => [k, (...a) => said.push(a)]));
  const store = p.window.localStorage, set = store.setItem;
  store.setItem = (k, v) => { kept.push(k + v); set(k, v); };
  await atEmail(p);
  assert.ok(kept.length > 0);
  assert.ok(!JSON.stringify([said, kept]).includes(INVITE));
  assert.ok(!p.window.location.href.includes(INVITE));
  // The browser tells other sites (fonts, the API, the app) and the next page only the name of the site, never ?invite=...
  const at = page.indexOf('<meta name="referrer" content="strict-origin">');
  assert.ok(at > 0 && at < page.indexOf("<link "));
});
