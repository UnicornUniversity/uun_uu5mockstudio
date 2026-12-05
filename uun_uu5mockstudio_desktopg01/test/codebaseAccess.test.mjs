import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { tmp } from "./helpers.mjs";
import { parseRepo, fingerprintOf, identityFilesFor, classifyGitError, checkCodebaseAccess, trustCodebaseHost, generateCodebaseKey, CODEBASE } from "../src/main/codebaseAccess.mjs";

const HOST_KEY = "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAACAQCigQ0j/G4U1HCIBHDVehYaeKM49pAq8XMoSSwOhKM1ShbOo8zV0xe142BGgSnAljwIj66W3oxg//AyIxA9OJdQ7z1NVH8YOrX+jy1L0rQaRnfI3Mgpe1DIvVRuH1qbM2m1eqIkxjz+UqQGIou5B8PgJhlMKsRufskKdkVr8aPCE3243efWEG9CnkG06U8XXBOVE6LN2B63wctkm+ZoCVSx74let+Kd9yIWZgv3kfb1QvkLgHP3KpebUq1USDBRINmtdmfXbWLPeYV+387kKnOfQfENrA0IVbRHLXbSkV1z4oOUgaev0QBvzsjNZTycSNqrgIOZ9uDBNoyiVbRj0xAF6Yjmi5j6kO2Dc2Yq7ZVrYgrWezUyjM7ydrF8lxKbKPvOHfsIBeAfe+CVKs8PKTILUeqm1uTgX+8vJktZRYOBWfGDxWQqRMXsqgxANYorqEYLoRMrQp7/RyGxQ6hlyA0TgOxW8Dc0RamvBKLCHjt94QzRZx/m0dHXyemUiImytJJSTUVNC9JQ8a0JplNHcS56rkMYkJc908tAX7YTKauPajg8cSQO1FevBETuytG3GZ2dMjk734eqyIlCzzWscfY/LZ0BPgnSFwWfWQRRKxt2RrihjYSK6Mg6vGC7/ByAkDDuPPUJc5v7CPHzGm8Lgde91xlMt97tkIrrjrYNZSTjrw==";
const SRC = "ssh://git@uucodebase.plus4u.net:9422/ec65742216410afe7eced8e5ede01102/uu-technical-products-mp.git";
const fail = (stderr) => Object.assign(new Error("Command failed"), { stderr });

test("a repository address gives its uuCodebase (awid) and name", () => {
  assert.deepEqual(parseRepo(SRC), { url: SRC, host: "uucodebase.plus4u.net", port: 9422, awid: "ec65742216410afe7eced8e5ede01102", name: "uu-technical-products-mp", homeUrl: "https://uuapp.plus4u.net/uu-codebase-maing02/ec65742216410afe7eced8e5ede01102/home" });
  assert.equal(parseRepo("https://github.com/x/y"), null);
});

test("the fingerprint of the server key is computed as ssh shows it", () => {
  assert.equal(fingerprintOf(HOST_KEY), CODEBASE.fingerprint);
});

test("IdentityFile of a matching Host block, with ~ expanded", () => {
  const cfg = "Host codebase.plus4u.net\n  IdentityFile ~/.ssh/a_g01\nHost uucodebase.plus4u.net *.example\n  IdentityFile ~/.ssh/a_g02\n  IdentitiesOnly yes\n";
  assert.deepEqual(identityFilesFor(cfg, "uucodebase.plus4u.net", "/h"), ["/h/.ssh/a_g02"]);
  assert.deepEqual(identityFilesFor("Host *\n IdentityFile ~/.ssh/k\n", "uucodebase.plus4u.net", "/h"), ["/h/.ssh/k"]);
});

test("git errors are told apart", () => {
  assert.equal(classifyGitError("Host key verification failed.\nfatal: Could not read from remote repository."), "hostkey");
  assert.equal(classifyGitError("git@uucodebase.plus4u.net: Permission denied (publickey)."), "denied");
  assert.equal(classifyGitError("ssh: Could not resolve host uucodebase.plus4u.net"), "network");
});

async function sshHome(files) {
  const h = await tmp(); await mkdir(path.join(h, ".ssh"), { recursive: true });
  for (const [n, c] of Object.entries(files)) await writeFile(path.join(h, ".ssh", n), c);
  return h;
}
const ED = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKbx0zU3h9k0m6p3p3p3p3p3p3p3p3p3p3p3p3p3p3p3 jan@plus4u.net";

test("check: a key with a passphrase not in ssh-agent cannot be used without a prompt; the repository is refused", async () => {
  const h = await sshHome({ id_ed25519: "PRIVATE", "id_ed25519.pub": ED });
  const exec = async (bin, args) => {
    if (bin === "git" && args[0] === "--version") return { stdout: "git version 2.43.0\n" };
    if (bin === "ssh-add") throw Object.assign(new Error("x"), { stdout: "The agent has no identities." });
    if (bin === "ssh-keygen" && args[0] === "-y") throw fail("Load key: incorrect passphrase supplied to decrypt private key");
    if (bin === "ssh-keygen" && args[0] === "-F") return { stdout: "# Host found" };
    if (bin === "git") throw fail("git@uucodebase.plus4u.net: Permission denied (publickey).\nfatal: Could not read from remote repository.");
    throw new Error(`unexpected ${bin}`);
  };
  const r = await checkCodebaseAccess({ sources: [SRC], home: h, env: {}, exec });
  assert.equal(r.git.version, "2.43.0");
  assert.equal(r.key.problem, "agent");
  assert.equal(r.key.keys[0].passphrase, true);
  assert.equal(r.key.keys[0].used, true);
  assert.equal(r.host.ok, true);
  assert.equal(r.repos[0].problem, "denied");
  assert.equal(r.ok, false);
});

test("check: no key, the server not trusted, git missing", async () => {
  const h = await sshHome({});
  const exec = async (bin) => { if (bin === "ssh-add") throw new Error("Could not open a connection to your authentication agent."); throw fail("not found"); };
  const r = await checkCodebaseAccess({ sources: [SRC], home: h, env: {}, exec });
  assert.deepEqual([r.git.ok, r.key.problem, r.key.agent, r.host.ok, r.repos[0].ok], [false, "none", false, false, false]);
});

test("check: a key with another name is used only when ~/.ssh/config names it", async () => {
  const pub = ED.replace("jan@", "eva@");
  const ok = async (bin, args) => (bin === "ssh-add" ? { stdout: "" } : bin === "git" && args[0] === "--version" ? { stdout: "git version 2.40.0" } : { stdout: "" });
  const h1 = await sshHome({ "1-2-3": "PRIVATE", "1-2-3.pub": pub });
  const refused = async (bin, args) => (bin === "git" && args[0] === "ls-remote" ? Promise.reject(fail("Permission denied (publickey).")) : ok(bin, args));
  assert.equal((await checkCodebaseAccess({ sources: [SRC], home: h1, env: {}, exec: refused })).key.problem, "unused");
  const h2 = await sshHome({ "1-2-3": "PRIVATE", "1-2-3.pub": pub, config: "Host uucodebase.plus4u.net\n  IdentityFile ~/.ssh/1-2-3\n" });
  const r = await checkCodebaseAccess({ sources: [SRC], home: h2, env: {}, exec: ok });
  assert.equal(r.key.problem, null);
  assert.equal(r.ok, true);
});

test("trust: the server key is written to known_hosts only when its fingerprint is the official one", async () => {
  const h = await sshHome({});
  const good = async () => ({ stdout: `# uucodebase.plus4u.net:9422 SSH-2.0-OpenSSH_8.0\n[uucodebase.plus4u.net]:9422 ${HOST_KEY}\n` });
  const r = await trustCodebaseHost({ home: h, env: {}, exec: good });
  assert.equal(r.ok, true);
  assert.match(await readFile(path.join(h, ".ssh", "known_hosts"), "utf8"), /^\[uucodebase\.plus4u\.net\]:9422 ssh-rsa AAAA/);
  await trustCodebaseHost({ home: h, env: {}, exec: good }); // not twice
  assert.equal((await readFile(path.join(h, ".ssh", "known_hosts"), "utf8")).split("\n").filter(Boolean).length, 1);

  const h2 = await sshHome({});
  const bad = async () => ({ stdout: `[uucodebase.plus4u.net]:9422 ${ED.replace("ssh-ed25519", "ssh-rsa")}\n` });
  const r2 = await trustCodebaseHost({ home: h2, env: {}, exec: bad });
  assert.equal(r2.ok, false);
  await assert.rejects(readFile(path.join(h2, ".ssh", "known_hosts"), "utf8"));
});

test("check: when git gets into every repository, the key and the server count as working", async () => {
  const h = await sshHome({});
  const exec = async (bin, args) => (bin === "git" ? { stdout: args[0] === "--version" ? "git version 2.40.0" : "abc\trefs/heads/main" } : bin === "ssh-add" ? { stdout: "" } : Promise.reject(fail("no")));
  const r = await checkCodebaseAccess({ sources: [SRC], home: h, env: {}, exec });
  assert.deepEqual([r.ok, r.key.ok, r.host.ok], [true, true, true]);
});

test("generate: an ed25519 key without a passphrase as id_ed25519 (real ssh-keygen), no config needed", async () => {
  const h = await tmp();
  const r = await generateCodebaseKey({ home: h, env: process.env, comment: "test" });
  assert.equal(r.ok, true, r.message);
  assert.equal(path.basename(r.file), "id_ed25519");
  assert.match(r.publicKey, /^ssh-ed25519 \S+ test$/);
  assert.equal(r.fingerprint, fingerprintOf(r.publicKey));
  assert.equal(r.config, false);
  assert.equal(r.agent, null);
  const again = await generateCodebaseKey({ home: h, env: process.env, comment: "test" });
  assert.equal(path.basename(again.file), "id_ed25519_uucodebase"); // never overwrites
  assert.match(await readFile(path.join(h, ".ssh", "config"), "utf8"), /Host uucodebase\.plus4u\.net\n {2}IdentityFile ~\/\.ssh\/id_ed25519_uucodebase\n/);
});

test("generate: with a passphrase it is loaded into ssh-agent through askpass; on macOS into the keychain", async () => {
  const h = await tmp(), calls = [];
  const exec = async (bin, args, o) => {
    calls.push({ bin, args, env: o.env });
    if (bin === "ssh-keygen") { const f = args[args.indexOf("-f") + 1]; await writeFile(f, "PRIVATE"); await writeFile(`${f}.pub`, `${ED}\n`); return { stdout: "" }; }
    if (bin === "ssh-add") { assert.equal(o.env.MKSTUDIO_SSH_PASS, "dlouhe-heslo-123"); assert.equal(o.env.SSH_ASKPASS_REQUIRE, "force"); return { stdout: "" }; }
    throw new Error(`unexpected ${bin}`);
  };
  assert.equal((await generateCodebaseKey({ home: h, env: {}, exec, passphrase: "short" })).ok, false);
  const r = await generateCodebaseKey({ home: h, env: {}, exec, platform: "darwin", passphrase: "dlouhe-heslo-123" });
  assert.equal(r.ok, true);
  assert.equal(r.agent, true);
  assert.deepEqual(calls.find((c) => c.bin === "ssh-add").args.slice(0, 1), ["--apple-use-keychain"]);
  assert.match(await readFile(path.join(h, ".ssh", "config"), "utf8"), /Host uucodebase\.plus4u\.net\n {2}AddKeysToAgent yes\n {2}UseKeychain yes\n/);
  const failing = async (bin, args) => { if (bin === "ssh-add") throw fail("Could not open a connection to your authentication agent."); return exec(bin, args, { env: {} }); };
  const r2 = await generateCodebaseKey({ home: await tmp(), env: {}, exec: failing, platform: "linux", passphrase: "dlouhe-heslo-123" });
  assert.equal(r2.agent, false);
});

test("store key: POST publicKey/store of the uuCodebase of the repository with the Plus4U token; errors come back", async () => {
  const { storeCodebaseKey } = await import("../src/main/codebaseAccess.mjs");
  const home = parseRepo(SRC).homeUrl, calls = [];
  const fetchFn = async (url, o) => { calls.push({ url, o }); return { ok: true, status: 200, json: async () => ({ id: "x", uuAppErrorMap: {} }) }; };
  const r = await storeCodebaseKey({ homeUrl: home, publicKey: ED, token: async (b) => `T:${b}`, fetchFn });
  assert.equal(r.ok, true);
  assert.equal(calls[0].url, "https://uuapp.plus4u.net/uu-codebase-maing02/ec65742216410afe7eced8e5ede01102/publicKey/store");
  assert.equal(calls[0].o.headers.Authorization, "Bearer T:https://uuapp.plus4u.net/uu-codebase-maing02/ec65742216410afe7eced8e5ede01102");
  assert.deepEqual(JSON.parse(calls[0].o.body), { publicKey: ED });
  const bad = async () => ({ ok: false, status: 400, json: async () => ({ uuAppErrorMap: { "uu-codebase-main/publicKey/store/invalidDtoIn": { type: "error", message: "DtoIn is not valid." } } }) });
  assert.deepEqual(await storeCodebaseKey({ homeUrl: home, publicKey: ED, token: async () => "T", fetchFn: bad }), { ok: false, message: "DtoIn is not valid.", code: "uu-codebase-main/publicKey/store/invalidDtoIn", status: 400 });
  assert.equal((await storeCodebaseKey({ homeUrl: home, publicKey: "nonsense", token: async () => "T", fetchFn })).ok, false);
});
