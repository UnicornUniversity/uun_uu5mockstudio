// Access to uuCodebase, where the plugin marketplaces live (ssh://git@uucodebase.plus4u.net:9422/<awid>/<repo>.git): Claude Code and
// Codex clone them with the user's own git and SSH key, without a prompt. What can go wrong is checked step by step for the window
// (git, an SSH key ssh uses, the server key trusted, access to each repository), with what to do about each. Following the uuCodebase
// guide "How to start – for Developers": an ed25519 key with a passphrase, its public part stored on the Home route of uuCodebase,
// the server key checked against the official fingerprint.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const run = promisify(execFile);

export const CODEBASE = {
  host: "uucodebase.plus4u.net",
  port: 9422,
  /** The uuCodebase where the user stores the SSH key (Home): a key stored there holds for the repositories of all uuCodebase instances. */
  home: "https://uuapp.plus4u.net/uu-codebase-maing02/ec65742216410afe7eced8e5ede01102/home",
  /** The official fingerprint of the RSA host key of uuCodebase g02 (from the uuCodebase user guide). */
  fingerprint: "SHA256:NFkaaRfUvwjAd0+szZCgAcux8KBr0MEGvc9CMCZXZDs",
  /** uuCodebase user guide, "How to start – for Developers": generate an SSH key, store it in uuCodebase, the server fingerprint. */
  keyGuide: "https://uuapp.plus4u.net/uu-bookkit-maing01/f59538560b5b415f8e175b628cb4ece1/book/page?code=94960826",
  /** The uuCodebase user guide. */
  guide: "https://uuapp.plus4u.net/uu-bookkit-maing01/f59538560b5b415f8e175b628cb4ece1/book/page?code=home",
  /** uuAppPatterns, "Git installation guideline": git, the SSH key, Sourcetree, for macOS, Windows and Linux. */
  gitGuide: "https://uuapp.plus4u.net/uu-bookkit-maing01/0238a88bac124b3ca828835b57144ffa/book/page?code=codebase",
};

/** The page that installs git on this system. */
export const gitInstallUrl = (platform = process.platform) => `https://git-scm.com/install/${platform === "win32" ? "windows" : platform === "darwin" ? "mac" : "linux"}`;

/** ssh://git@uucodebase.plus4u.net:9422/<awid>/<name>.git -> { url, awid, name, homeUrl } (homeUrl: the uuCodebase where its key is stored), else null. */
export function parseRepo(source) {
  const m = /^ssh:\/\/git@([\w.-]+):(\d+)\/([0-9a-f]{32})\/([\w.-]+?)(?:\.git)?$/i.exec(String(source ?? ""));
  if (!m) return null;
  return { url: source, host: m[1], port: Number(m[2]), awid: m[3], name: m[4], homeUrl: `https://uuapp.plus4u.net/uu-codebase-maing02/${m[3]}/home` };
}

/** The fingerprint ssh shows for a public key ("ssh-rsa AAAA…"): SHA256 of the key blob, base64 without padding. */
export function fingerprintOf(publicKey) {
  const blob = String(publicKey ?? "").trim().split(/\s+/).find((p, i, a) => i > 0 && /^ssh-|^ecdsa-|^sk-/.test(a[i - 1] ?? ""));
  if (!blob) return null;
  return `SHA256:${createHash("sha256").update(Buffer.from(blob, "base64")).digest("base64").replace(/=+$/, "")}`;
}

/** The key files ssh offers by itself, without a config (ssh(1), -i). */
const DEFAULT_KEYS = ["id_rsa", "id_ecdsa", "id_ecdsa_sk", "id_ed25519", "id_ed25519_sk", "id_dsa"];

/** IdentityFile of `Host` blocks of ~/.ssh/config that match the host (exact name or a * pattern), with ~ expanded. */
export function identityFilesFor(config, host, home = os.homedir()) {
  const out = []; let match = false;
  const glob = (p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
  for (const raw of String(config ?? "").split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line.startsWith("#")) continue;
    const [k, ...rest] = line.split(/\s+|=/).filter(Boolean); const v = rest.join(" ").replace(/^"|"$/g, "");
    if (/^host$/i.test(k)) match = v.split(/\s+/).some((p) => !p.startsWith("!") && glob(p).test(host));
    else if (/^match$/i.test(k)) match = false;
    else if (match && /^identityfile$/i.test(k)) out.push(v.replace(/^~(?=\/|\\|$)/, home));
  }
  return out;
}

/** What failed when git talked to uuCodebase: "hostkey" | "denied" | "network" | "other". */
export function classifyGitError(text) {
  const t = String(text ?? "");
  if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED|No [\w-]+ host key is known/i.test(t)) return "hostkey";
  if (/Could not resolve host|Network is unreachable|Connection timed out|Connection refused|Operation timed out|ETIMEDOUT|ENOTFOUND|timed out/i.test(t)) return "network";
  if (/Permission denied|publickey|Could not read from remote repository|not found|does not exist|access denied|unauthori[sz]ed/i.test(t)) return "denied";
  return "other";
}

/**
 * The state of access to uuCodebase for the repositories `sources` (ssh URLs): { ok, git, key, host, repos }.
 *   git:   { ok, version }
 *   key:   { ok, keys: [{ file, type, comment, publicKey, fingerprint, passphrase, inAgent, used }], problem: null | "none" | "unused" | "agent", agent }
 *          `used`: ssh offers it to uuCodebase (a default name, IdentityFile in ~/.ssh/config, or loaded in ssh-agent)
 *   host:  { ok } the server key of uuCodebase is in known_hosts
 *   repos: [{ name, url, homeUrl, ok, problem: null | "hostkey" | "denied" | "network" | "other", message }]
 * `exec(bin, args, opts)` is injectable for tests; it rejects like execFile (with stderr) when the command fails.
 */
export async function checkCodebaseAccess({ sources = [], home = os.homedir(), env = process.env, exec = (b, a, o) => run(b, a, o), probe = true } = {}) {
  const ssh = path.join(home, ".ssh"), opts = { timeout: 20000, env };
  const out = { ok: false, git: { ok: false, version: null }, key: { ok: false, keys: [], problem: "none", agent: false }, host: { ok: false }, repos: [] };

  try { const r = await exec("git", ["--version"], opts); out.git = { ok: true, version: /(\d+\.\d+[\w.]*)/.exec(r.stdout)?.[1] ?? null }; } catch { /* not installed */ }

  // the keys: every *.pub in ~/.ssh with its private file
  let names = []; try { names = fs.readdirSync(ssh); } catch { /* no ~/.ssh */ }
  let config = ""; try { config = fs.readFileSync(path.join(ssh, "config"), "utf8"); } catch { /* none */ }
  const configured = new Set(identityFilesFor(config, CODEBASE.host, home).map((f) => path.resolve(f)));
  let agentList = null;
  try { agentList = (await exec("ssh-add", ["-l"], opts)).stdout; } catch (e) { agentList = /no identities/i.test(`${e?.stdout ?? ""}${e?.stderr ?? ""}`) ? "" : null; }
  out.key.agent = agentList !== null;
  for (const n of names.filter((x) => x.endsWith(".pub")).sort()) {
    const file = path.join(ssh, n.slice(0, -4));
    if (!fs.existsSync(file)) continue;
    let publicKey = ""; try { publicKey = fs.readFileSync(path.join(ssh, n), "utf8").trim(); } catch { continue; }
    const [type, , ...comment] = publicKey.split(/\s+/);
    if (!/^(ssh-|ecdsa-|sk-)/.test(type ?? "")) continue;
    const fingerprint = fingerprintOf(publicKey);
    let passphrase = null; // can it be used without a prompt? ssh-keygen -y reads the private key; with an empty passphrase it fails if there is one
    try { await exec("ssh-keygen", ["-y", "-P", "", "-f", file], opts); passphrase = false; } catch (e) { if (/passphrase|incorrect|bad decrypt/i.test(`${e?.stderr ?? ""}${e?.message ?? ""}`)) passphrase = true; }
    const inAgent = agentList !== null && fingerprint ? agentList.includes(fingerprint) : false;
    const used = configured.size ? configured.has(path.resolve(file)) || inAgent : DEFAULT_KEYS.includes(n.slice(0, -4)) || inAgent;
    out.key.keys.push({ file, type: type.replace(/^ssh-/, ""), comment: comment.join(" ") || null, publicKey, fingerprint, passphrase, inAgent, used });
  }
  const usable = out.key.keys.filter((k) => k.used);
  out.key.problem = !out.key.keys.length ? "none" : !usable.length ? "unused" : usable.every((k) => k.passphrase === true && !k.inAgent) ? "agent" : null;
  out.key.ok = !out.key.problem;

  // the server key of uuCodebase in known_hosts (hashed names too)
  try { await exec("ssh-keygen", ["-F", `[${CODEBASE.host}]:${CODEBASE.port}`, "-f", path.join(ssh, "known_hosts")], opts); out.host.ok = true; } catch { /* not there */ }

  // each repository: git ls-remote without a prompt, as Claude Code and Codex run it
  const gitEnv = { ...env, GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=10", GIT_TERMINAL_PROMPT: "0" };
  out.repos = await Promise.all([...new Set(sources)].map(parseRepo).filter(Boolean).map(async (r) => {
    const repo = { name: r.name, url: r.url, homeUrl: r.homeUrl, ok: false, problem: null, message: null };
    if (!out.git.ok) return { ...repo, problem: "other", message: "git is not installed" };
    if (!probe) return repo;
    try { await exec("git", ["ls-remote", "--heads", r.url], { timeout: 30000, env: gitEnv }); return { ...repo, ok: true }; }
    catch (e) {
      const text = `${e?.stderr ?? ""}${e?.message ?? ""}`;
      return { ...repo, problem: e?.killed ? "network" : classifyGitError(text), message: text.split("\n").map((l) => l.trim()).filter((l) => l && !/^Command failed/.test(l)).slice(-2).join(" ") || null };
    }
  }));
  out.ok = out.git.ok && out.repos.length > 0 && out.repos.every((r) => r.ok);
  // git got in: ssh has a key and trusts the server, though not where this check looks (an Include in the config, a key of an agent…)
  if (out.ok) { out.key = { ...out.key, ok: true, problem: null }; out.host.ok = true; }
  return out;
}

/**
 * Trusts the server of uuCodebase: reads its RSA host key (ssh-keyscan), checks it against the official fingerprint and only then
 * appends it to ~/.ssh/known_hosts. { ok: true, fingerprint } | { ok: false, fingerprint, message } (nothing written).
 */
export async function trustCodebaseHost({ home = os.homedir(), env = process.env, exec = (b, a, o) => run(b, a, o) } = {}) {
  let text = "";
  try { text = (await exec("ssh-keyscan", ["-p", String(CODEBASE.port), "-t", "rsa", CODEBASE.host], { timeout: 20000, env })).stdout; }
  catch (e) { return { ok: false, fingerprint: null, message: `The server of uuCodebase did not answer: ${String(e?.stderr || e?.message || e).trim().split("\n").pop()}` }; }
  const line = String(text).split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("#") && /\sssh-rsa\s/.test(l));
  const fingerprint = line ? fingerprintOf(line.split(/\s+/).slice(1).join(" ")) : null;
  if (!line || fingerprint !== CODEBASE.fingerprint) return { ok: false, fingerprint, message: "The server key does not match the official fingerprint of uuCodebase: nothing was trusted. Check your network (VPN, proxy) and contact support." };
  const ssh = path.join(home, ".ssh"), file = path.join(ssh, "known_hosts");
  fs.mkdirSync(ssh, { recursive: true, mode: 0o700 });
  let cur = ""; try { cur = fs.readFileSync(file, "utf8"); } catch { /* none yet */ }
  if (!cur.includes(line)) fs.appendFileSync(file, `${cur && !cur.endsWith("\n") ? "\n" : ""}${line}\n`, { mode: 0o600 });
  return { ok: true, fingerprint };
}

/** The file name for a new key in ~/.ssh: id_ed25519 when free (ssh offers it by itself), else id_ed25519_uucodebase(_2…). */
export function newKeyName(sshDir) {
  const free = (n) => !fs.existsSync(path.join(sshDir, n)) && !fs.existsSync(path.join(sshDir, `${n}.pub`));
  if (free("id_ed25519")) return "id_ed25519";
  for (let i = 1; ; i++) { const n = i === 1 ? "id_ed25519_uucodebase" : `id_ed25519_uucodebase_${i}`; if (free(n)) return n; }
}

/**
 * Creates an SSH key for uuCodebase, as its guide says (ed25519, a passphrase recommended): ~/.ssh/id_ed25519, or id_ed25519_uucodebase
 * with a Host block for uucodebase.plus4u.net in ~/.ssh/config when id_ed25519 is taken. With a passphrase the key is loaded into ssh-agent
 * (on macOS into the keychain too, and the Host block lets ssh load it again after a restart), so git uses it without a prompt.
 * Never overwrites a key. { ok: true, file, publicKey, fingerprint, config: bool, agent: true | false | null } | { ok: false, message }
 * (agent null: no passphrase, nothing to load).
 */
export async function generateCodebaseKey({ passphrase = "", comment, home = os.homedir(), env = process.env, platform = process.platform, exec = (b, a, o) => run(b, a, o) } = {}) {
  const pass = String(passphrase ?? "");
  if (pass && pass.length < 12) return { ok: false, message: "The passphrase must have at least 12 characters." };
  const ssh = path.join(home, ".ssh");
  fs.mkdirSync(ssh, { recursive: true, mode: 0o700 });
  const name = newKeyName(ssh), file = path.join(ssh, name);
  const label = comment || `${os.userInfo().username}@${os.hostname()} (uuCodebase)`;
  try { await exec("ssh-keygen", ["-q", "-t", "ed25519", "-a", "100", "-N", pass, "-C", label, "-f", file], { timeout: 30000, env }); }
  catch (e) { return { ok: false, message: `ssh-keygen failed: ${String(e?.stderr || e?.message || e).trim().split("\n").pop()}` }; }
  let publicKey = ""; try { publicKey = fs.readFileSync(`${file}.pub`, "utf8").trim(); } catch { return { ok: false, message: "ssh-keygen did not create the key." }; }

  // a key under another name, or one with a passphrase on macOS (the keychain after a restart): a Host block for uuCodebase
  const mac = platform === "darwin", lines = [];
  if (name !== "id_ed25519") lines.push(`  IdentityFile ~/.ssh/${name}`);
  if (pass) lines.push("  AddKeysToAgent yes");
  if (pass && mac) lines.push("  UseKeychain yes");
  let config = false;
  if (lines.length) {
    const cfg = path.join(ssh, "config");
    let cur = ""; try { cur = fs.readFileSync(cfg, "utf8"); } catch { /* none yet */ }
    fs.appendFileSync(cfg, `${cur && !cur.endsWith("\n") ? "\n" : ""}${cur ? "\n" : ""}# uu5Mock Studio: the SSH key for uuCodebase\nHost ${CODEBASE.host}\n${lines.join("\n")}\n`, { mode: 0o600 });
    config = true;
  }

  // the passphrase into ssh-agent once (SSH_ASKPASS gives it to ssh-add without a terminal); not on Windows, where its own step says how
  let agent = null;
  if (pass) {
    agent = false;
    if (platform !== "win32") {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mkstudio-askpass-")), ask = path.join(dir, "askpass.sh");
      try {
        fs.writeFileSync(ask, "#!/bin/sh\nprintf '%s\\n' \"$MKSTUDIO_SSH_PASS\"\n", { mode: 0o700 });
        await exec("ssh-add", [...(mac ? ["--apple-use-keychain"] : []), file], { timeout: 20000, env: { ...env, SSH_ASKPASS: ask, SSH_ASKPASS_REQUIRE: "force", DISPLAY: env.DISPLAY || ":0", MKSTUDIO_SSH_PASS: pass } });
        agent = true;
      } catch { /* no agent running: its step says how */ }
      finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
  }
  return { ok: true, file, publicKey, fingerprint: fingerprintOf(publicKey), config, agent };
}

/**
 * Stores the public key of the user in uuCodebase (uuCodebase g02 publicKey/store, with the Plus4U sign-in of the user): the key ssh
 * then gets into all repositories the user has access to. uuCodebase keeps one key per user: this replaces the one stored before.
 * `homeUrl` is a uuCodebase Home (parseRepo), `token()` gives a Plus4U token for its base. { ok: true } | { ok: false, message }.
 */
export async function storeCodebaseKey({ homeUrl = CODEBASE.home, publicKey, token, fetchFn = fetch }) {
  const key = String(publicKey ?? "").trim();
  if (!/^(ssh-|ecdsa-|sk-)\S+ \S+/.test(key)) return { ok: false, message: "This is not an SSH public key." };
  const base = String(homeUrl ?? "").replace(/\/home\/?$/, "");
  if (!/^https:\/\/[^/]+\/uu-codebase-maing02\/[0-9a-f]{32}$/.test(base)) return { ok: false, message: "Unknown uuCodebase address." };
  let res, body = {};
  try {
    res = await fetchFn(`${base}/publicKey/store`, { method: "POST", headers: { Authorization: `Bearer ${await token(base)}`, Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ publicKey: key }), signal: AbortSignal.timeout(30000) });
    try { body = await res.json(); } catch { /* no JSON */ }
  } catch (e) { return { ok: false, message: `uuCodebase did not answer: ${e?.message ?? e}` }; }
  const err = Object.entries(body.uuAppErrorMap ?? {}).find(([, e]) => !e?.type || e.type === "error");
  if (!res.ok || err) return { ok: false, message: err?.[1]?.message ?? err?.[0] ?? `HTTP ${res.status}`, code: err?.[0] ?? null, status: res.status };
  return { ok: true };
}
