import test from "node:test";
import assert from "node:assert/strict";
import { withAppToken, lendAppToken } from "../src/main/previewToken.mjs";

const CERT = "https://uuapp.plus4u.net/uu-certification-maing01/0123456789abcdef";
const peek = async (aud) => (aud === CERT ? "TOKEN" : null);

test("a request to the uuApp the token is for gets it", async () => {
  assert.deepEqual(await withAppToken(`${CERT}/sys/uuAppWorkspace/load`, { Accept: "application/json" }, peek), { Accept: "application/json", Authorization: "Bearer TOKEN" });
});

test("the token goes nowhere else and never over a sign-in of the page itself", async () => {
  assert.equal(await withAppToken("https://uuapp.plus4u.net/uu-other-maing01/aaaa/load", {}, peek), null); // another application
  assert.equal(await withAppToken(`${CERT}/load`, { authorization: "Bearer OWN" }, peek), null); // the page sends its own
  assert.equal(await withAppToken("https://evil.example/uu-certification-maing01/0123456789abcdef/x", {}, async () => "TOKEN"), null); // not Plus4U
  assert.equal(await withAppToken("http://uuapp.plus4u.net/uu-certification-maing01/0123456789abcdef/x", {}, async () => "TOKEN"), null); // not https
  assert.equal(await withAppToken("https://uuapp.plus4u.net/", {}, async () => "TOKEN"), null); // no application
  assert.equal(await withAppToken(`${CERT}/x`, {}, async () => { throw new Error("no"); }), null);
});

test("lendAppToken hooks the requests of the session", async () => {
  let filter, handler;
  lendAppToken({ webRequest: { onBeforeSendHeaders: (f, h) => { filter = f; handler = h; } } }, peek);
  assert.deepEqual(filter.urls, ["https://*.plus4u.net/*"]);
  const got = await new Promise((r) => handler({ url: `${CERT}/x`, requestHeaders: {} }, r));
  assert.equal(got.requestHeaders.Authorization, "Bearer TOKEN");
  assert.deepEqual(await new Promise((r) => handler({ url: "https://uuapp.plus4u.net/uu-x-maing01/b/x", requestHeaders: {} }, r)), {});
});
