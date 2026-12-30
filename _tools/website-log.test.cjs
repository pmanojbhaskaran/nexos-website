// T1-FIX (B106; prompt 298, PM 30 Dec 2026): the website's own server writes no address part after "?" into its access log
// (invite code ?invite=, joining code ?j=). Reads the server settings inside the Dockerfile and works out one log line
// the way nginx does. Run: node --test _tools/website-log.test.cjs
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const docker = fs.readFileSync(path.join(__dirname, "..", "Dockerfile"), "utf8").replace(/\r\n/g, "\n");
const conf = (docker.match(/COPY <<'EOF' \/etc\/nginx\/conf\.d\/default\.conf\n([\s\S]*?)\nEOF\n/) || [])[1] || "";
const server = conf.slice(conf.search(/^server \{/m));

/** Every "map $from $to { default ...; ~regex $name; }" of the settings. */
const maps = Object.fromEntries([...conf.matchAll(/^map \$(\w+) \$(\w+) \{\n([\s\S]*?)^\}/gm)].map(([, from, to, body]) => {
  const rows = body.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.match(/^"?(.+?)"?\s+(\S+);$/).slice(1));
  return [to, { from, rows }];
}));
function value(name, request) {
  const map = maps[name];
  if (!map) { assert.ok(name in request, `the log uses $${name}, which this test does not know`); return request[name]; }
  const text = value(map.from, request);
  for (const [key, out] of map.rows.filter(([k]) => k !== "default")) {
    const hit = key.startsWith("~") ? text.match(new RegExp(key.slice(1))) : key === text && {};
    if (hit) return out.startsWith("$") ? hit.groups[out.slice(1)] : out.replaceAll('"', "");
  }
  return (map.rows.find(([k]) => k === "default") || [, ""])[1].replaceAll('"', "");
}
/** The access log line of one request. */
function line(uri, referer) {
  const used = server.match(/^\s*access_log\s+\/var\/log\/nginx\/access\.log\s+(\w+);/m);
  assert.ok(used, "the server block must name its own way of writing the access log");
  const format = conf.match(new RegExp(`^log_format ${used[1]} ((?:\\s*'[^']*')+);`, "m"));
  assert.ok(format, `log_format ${used[1]} is missing`);
  const request = {
    remote_addr: "10.0.0.1", remote_user: "-", time_local: "30/Dec/2026:01:00:00 +0530", request_method: "GET", server_protocol: "HTTP/1.1", status: "200",
    body_bytes_sent: "10", http_user_agent: "Test", request_uri: uri, http_referer: referer, request: `GET ${uri} HTTP/1.1`, http_x_forwarded_for: "203.0.113.9",
  };
  return [...format[1].matchAll(/'([^']*)'/g)].map((m) => m[1]).join("").replace(/\$(\w+)/g, (_, name) => value(name, request));
}

test("invite code, joining code and every other word after ? stay out of the log", () => {
  for (const uri of ["/signup.html?invite=CODE-123", "/signup?j=CODE-123", "/?a=1&invite=CODE-123", "/x??invite=CODE-123", "/signup.html?next=%2Fa%3Finvite%3DCODE-123"]) {
    const text = line(uri, `https://www.example.test${uri}`);
    assert.ok(!text.includes("CODE-123"), `the code stands in the log: ${text}`);
    assert.ok(!text.includes("?"), text);
  }
});

test("the log still says who asked for which page, with which result", () => {
  const text = line("/signup.html?invite=CODE-123", "https://www.example.test/pricing.html?x=1");
  for (const word of ["10.0.0.1", "GET /signup.html HTTP/1.1", "200", "https://www.example.test/pricing.html", "Test", "203.0.113.9"]) assert.ok(text.includes(word), `${word} is missing: ${text}`);
  assert.ok(line("/public/logo.svg", "-").includes("GET /public/logo.svg HTTP/1.1"));
});

test("only one access log, and no full address in any log line of the settings", () => {
  assert.equal((conf.match(/access_log/g) || []).length, 1);
  assert.doesNotMatch(conf.match(/^log_format[\s\S]*?;/m)[0], /\$(request|request_uri|args|query_string|is_args|http_referer|arg_\w+)\b/);
});
