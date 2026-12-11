import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createProxySignIn, listening } from "../src/main/proxySignIn.mjs";

/** A stand-in of the proxy's loopback server: closes once it gets an answer, as uu_aichat_mcputilityg01 does. */
async function proxyServer() {
  const got = [];
  const server = http.createServer((req, res) => { got.push(req.url); res.writeHead(302, { location: "https://example.com/" }).end(); server.close(); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const url = `https://uuidentity.plus4u.net/uu-oidc-maing02/x/oidc/auth?client_id=c&redirect_uri=${encodeURIComponent(`http://127.0.0.1:${port}`)}&response_type=code&scope=openid`;
  return { got, port, url, server };
}

const until = async (cond, ms = 3000) => { const end = Date.now() + ms; while (!cond()) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 20)); } };

test("listening tells an open port from a closed one", async () => {
  const p = await proxyServer();
  assert.equal(await listening("127.0.0.1", p.port), true);
  p.server.close();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(await listening("127.0.0.1", p.port), false);
});

test("the page opens in the browser, the strip shows until the proxy has its answer, then the app comes to the front", async () => {
  const p = await proxyServer();
  const opened = [], strip = [], done = [];
  const s = createProxySignIn({ openExternal: async (u) => opened.push(u), onWaiting: (x) => strip.push(x.on), onDone: () => done.push(1), pollMs: 20 });
  await s.open(p.url);
  assert.deepEqual(opened, [p.url]);
  assert.deepEqual(strip, [true]);
  assert.equal(s.waiting(), true);
  assert.equal(await s.reopen(), true);
  assert.equal(opened.length, 2);
  await fetch(`http://127.0.0.1:${p.port}/?code=abc`, { redirect: "manual" }); // the browser brings the code
  await until(() => !s.waiting());
  assert.deepEqual(strip, [true, false]);
  assert.deepEqual(done, [1]);
  assert.equal(await s.reopen(), false);
});

test("Cancel sends the proxy an error and hides the strip without bringing the app forward", async () => {
  const p = await proxyServer();
  const strip = [], done = [];
  const s = createProxySignIn({ openExternal: async () => {}, onWaiting: (x) => strip.push(x.on), onDone: () => done.push(1), pollMs: 20 });
  await s.open(p.url);
  assert.equal(s.cancel(), true);
  await until(() => p.got.length === 1);
  assert.match(p.got[0], /error=access_denied/);
  assert.deepEqual(strip, [true, false]);
  assert.deepEqual(done, []);
  assert.equal(s.cancel(), false);
});

test("a sign-in left waiting ends after the timeout", async () => {
  const p = await proxyServer();
  const strip = [];
  const s = createProxySignIn({ openExternal: async () => {}, onWaiting: (x) => strip.push(x.on), timeout: 60, pollMs: 1000 });
  await s.open(p.url);
  await until(() => !s.waiting());
  assert.deepEqual(strip, [true, false]);
  p.server.close();
});
