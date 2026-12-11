import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createPlus4uAuth, browserDonePage } from "../src/main/plus4uAuth.mjs";
import { PEOPLE_BASE_URI } from "../src/main/plus4uOidc.mjs";

const CK = "https://uuapp.plus4u.net/uu-coursekit-maing02/0123456789abcdef0123456789abcdef";
const jwt = (payload) => `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;
const OIDC = { issuer: "https://idp.test/oidc", clientId: "cid", clientSecret: "sec" };
const realFetch = globalThis.fetch;

/** A fake OIDC server: discovery and the token endpoint; the token covers the audiences of the requested scope. */
function fakeFetch(log) {
  return async (url, opts = {}) => {
    if (url.endsWith("/.well-known/openid-configuration")) return new Response(JSON.stringify({ authorization_endpoint: "https://idp.test/authorize", token_endpoint: "https://idp.test/token" }));
    if (url === "https://idp.test/token") {
      const body = JSON.parse(opts.body);
      log.push(body);
      const aud = String(body.scope ?? "").split(" ").filter((s) => s.startsWith("https://"));
      const id = jwt({ aud, exp: Math.floor(Date.now() / 1000) + 3600, uuidentity: "1-1", name: "Test Person" });
      return new Response(JSON.stringify({ access_token: "opaque", id_token: id }));
    }
    throw new Error(`unexpected ${url}`);
  };
}

async function setup(t, extra = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "p4u-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const log = [], events = [];
  const safeStorage = { isEncryptionAvailable: () => false, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() };
  const auth = createPlus4uAuth({ appName: "Test Studio", file: path.join(dir, "t.enc"), safeStorage, fetch: fakeFetch(log), oidc: OIDC,
    onWaiting: (p) => events.push(["waiting", p.on]), onSignedIn: () => events.push(["signedIn"]), ...extra });
  return { auth, log, events };
}

test("the sign-in opens in the system browser and takes the code from the loopback address", async (t) => {
  const opened = [];
  const { auth, log, events } = await setup(t, {
    openExternal: async (url) => {
      opened.push(url);
      const u = new URL(url);
      assert.equal(u.origin + u.pathname, "https://idp.test/authorize");
      assert.match(u.searchParams.get("scope"), /openid .*uu-coursekit-maing02/);
      // the browser follows the redirect of the OIDC server to the app
      setTimeout(async () => {
        const res = await realFetch(`${u.searchParams.get("redirect_uri")}/?code=abc&state=${u.searchParams.get("state")}`);
        assert.match(await res.text(), /Signed in to Plus4U/);
      }, 10);
    },
  });
  assert.equal(auth.mode, "browser");
  const token = await auth.tokenFor(CK, { interactive: true });
  assert.equal(token, "opaque");
  assert.equal(opened.length, 1);
  assert.equal(log.at(-1).code, "abc");
  assert.ok(log.at(-1).code_verifier);
  assert.deepEqual(events, [["waiting", true], ["waiting", false], ["signedIn"]]);
  assert.equal((await auth.status()).name, "Test Person");
  // a kept token: no browser again
  assert.equal(await auth.tokenFor(`${CK}/course/load`, { interactive: true }), "opaque");
  assert.equal(opened.length, 1);
  assert.ok(log.at(-1).scope.includes(PEOPLE_BASE_URI));
});

test("without interaction no browser opens: a sign-in is asked for", async (t) => {
  let opened = 0;
  const { auth } = await setup(t, { openExternal: async () => { opened++; } });
  await assert.rejects(auth.tokenFor(CK), (e) => e.code === "login");
  assert.equal(opened, 0);
});

test("Cancel ends the sign-in that waits in the browser; Open again opens the same page", async (t) => {
  const opened = [];
  const { auth, events } = await setup(t, { openExternal: async (url) => { opened.push(url); } });
  const p = auth.login();
  while (!opened.length) await new Promise((r) => setTimeout(r, 5));
  assert.equal(await auth.reopen(), true);
  assert.equal(opened[1], opened[0]);
  auth.cancel();
  await assert.rejects(p, (e) => e.cancelled);
  assert.deepEqual(events, [["waiting", true], ["waiting", false]]);
  assert.equal(await auth.reopen(), false);
});

test("an error from the sign-in server ends the sign-in and the browser says so", async (t) => {
  let page = "";
  const { auth } = await setup(t, {
    openExternal: async (url) => {
      const u = new URL(url);
      setTimeout(async () => { page = await (await realFetch(`${u.searchParams.get("redirect_uri")}/?error=access_denied&state=${u.searchParams.get("state")}`)).text(); }, 10);
    },
  });
  await assert.rejects(auth.login(), /access_denied/);
  await new Promise((r) => setTimeout(r, 20));
  assert.match(page, /did not finish/);
});

test("the page after the sign-in escapes the error text", () => {
  assert.match(browserDonePage("A&B", "<x>"), /&#60;x&#62;/);
  assert.match(browserDonePage("A&B"), /A&#38;B/);
});
