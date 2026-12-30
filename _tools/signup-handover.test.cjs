// SEC-MW1 (B101, PM 346): runs the sign-up page's own script, finishes a sign-up, clicks "Continue to onboarding" and
// looks at the address that opens. It must hold the one-time code only, never a sign-in key.
// Run: node --test _tools/signup-handover.test.cjs
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const page = fs.readFileSync(path.join(__dirname, "..", "signup.html"), "utf8");
const script = page.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
const CODE = "cmmadeupsession0001." + "a".repeat(43);
// Made-up keys: until release step 4 the API still sends two real ones in the same answer.
const OLD_KEYS = { accessToken: "aaaaaaaa.bbbbbbbb.cccccccc", refreshToken: "dddddddd.eeeeeeee.ffffffff", tenantId: "T-NEW", tenantCode: "NEW1" };

/** Finishes a sign-up on the page with this API answer and clicks the button if the page offers it. */
async function finish(hostname, answer) {
  const boxes = {};
  const box = (id) => (boxes[id] ??= {
    id, value: id === "password" || id === "confirm" ? "made-up-words-1" : "", textContent: "", innerHTML: "", disabled: false, dataset: {}, style: {},
    hidden: new Set(id === "btnGo" ? ["hidden"] : []),
    classList: { add: (c) => box(id).hidden.add(c), remove: (c) => box(id).hidden.delete(c), toggle: () => undefined, contains: (c) => box(id).hidden.has(c) },
    setAttribute() {}, removeAttribute() {}, addEventListener() {}, focus() {}, appendChild() {}, querySelectorAll: () => [], querySelector: () => null,
  });
  // CHANGED 30 Dec 2026 (SIGNOUT-2 point 7): the app opens in place of the sign-up page (replace), so Back does not find it.
  const location = { hostname, search: "", href: "", replace: (to) => { location.href = to; } };
  const document = { getElementById: box, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, createElement: () => box("made") };
  const reply = { ok: true, status: 201, json: async () => ({ data: answer }), text: async () => JSON.stringify({ data: answer }) };
  const window = { document, location, URLSearchParams, URL, console, crypto: webcrypto, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, scrollTo() {}, addEventListener() {}, fetch: async () => reply };
  window.window = window; // as in a browser: the page's own window is where its names live
  vm.runInNewContext(script, window);
  await window.doComplete();
  const go = box("btnGo");
  const offered = !go.disabled && !go.hidden.has("hidden");
  if (offered) window.goToApp();
  return { offered, opened: location.href };
}

for (const [host, app] of [["staging.nexos.co.in", "https://app-staging.nexos.co.in"], ["www.nexos.co.in", "https://app.nexos.co.in"], ["localhost", "http://localhost:3000"]]) {
  test(host + ": the address that opens holds the one-time code and no key", async () => {
    const r = await finish(host, { accessReady: true, handoverCode: CODE, ...OLD_KEYS });
    assert.equal(r.offered, true);
    assert.equal(r.opened, app + "/signup/continue#code=" + CODE);
    assert.doesNotMatch(r.opened, /accessToken|refreshToken|token=|[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/);
  });
}

test("the same when the API no longer sends the two keys (release step 4)", async () => {
  const r = await finish("staging.nexos.co.in", { accessReady: true, handoverCode: CODE, accessToken: null, refreshToken: null });
  assert.equal(r.opened, "https://app-staging.nexos.co.in/signup/continue#code=" + CODE);
});

test("no code in the answer: the app's Sign in opens, with nothing in the address", async () => {
  const r = await finish("staging.nexos.co.in", { accessReady: true, handoverCode: null, ...OLD_KEYS });
  assert.equal(r.opened, "https://app-staging.nexos.co.in/signin");
});

test("access waiting for review or payment: no button, and nothing opens", async () => {
  for (const extra of [{ signupOutcome: "REVIEW_PENDING" }, {}]) {
    const r = await finish("www.nexos.co.in", { accessReady: false, handoverCode: null, ...extra });
    assert.deepEqual(r, { offered: false, opened: "" });
  }
});
