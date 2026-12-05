// Access to uuCodebase, where the plugins come from (as in uuCourseKit Studio): git, an SSH key that ssh offers without a prompt, the
// server of uuCodebase trusted, access to each repository of the marketplaces — each step with what to do (a button, a command to copy,
// a link into uuCodebase). Automatic steps first (create the key, trust the server, store the key in uuCodebase with the Plus4U sign-in),
// the manual way folded under "Set up by hand".
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.flat().filter((k) => k != null && k !== false)); return n; };
const base = (f) => String(f ?? "").split(/[\\/]/).pop();
const home = (f) => String(f ?? "").replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Z]:\\Users\\[^\\]+)/, "~");

/** `api` (window.studio), `toast(msg, opts)`, `askConfirm({ title, detail, ok, danger })`. Returns { el, check, reset, setAgent }. */
export function createCodebaseAccess({ api, toast, askConfirm }) {
  const root = el("section", { className: "cb" });
  let st = null, busy = "", pass = "", made = null, agent = "Claude Code", seq = 0;

  const openUrl = (url) => api.openExternal(url);
  const btn = (text, onclick, { primary = false, disabled = Boolean(busy) } = {}) => el("button", { type: "button", className: primary ? "primary" : "", textContent: text, disabled, onclick });
  const cmd = (text) => el("div", { className: "cb-cmd" }, el("pre", { textContent: text }),
    el("button", { type: "button", className: "cb-copy", textContent: "Copy", onclick: () => navigator.clipboard.writeText(text).then(() => toast("Copied.")) }));
  const step = (state, title, ...body) => el("li", { className: `cb-step ${state}` },
    el("span", { className: "cb-dot", ariaHidden: "true", textContent: state === "ok" ? "✓" : state === "bad" ? "✕" : state === "warn" ? "!" : "…" }),
    el("div", { className: "cb-body" }, el("b", { textContent: title }), ...body));
  const p = (text) => el("p", { textContent: text });

  async function check() {
    const my = ++seq; busy = "check"; paint();
    let r; try { r = await api.codebaseCheck(); } catch (e) { r = { error: String(e?.message ?? e) }; }
    if (my !== seq) return; // a newer check is on its way
    st = r; busy = ""; paint();
  }
  async function trust() {
    busy = "trust"; paint();
    try { const r = await api.codebaseTrust(); toast(r?.ok ? "The uuCodebase server is verified and trusted." : r?.message ?? r?.error ?? "Failed.", { err: !r?.ok, ms: 8000 }); }
    catch (e) { toast(String(e?.message ?? e), { err: true }); }
    busy = ""; await check();
  }
  async function makeKey() {
    busy = "key"; paint();
    try {
      const r = await api.codebaseKey({ passphrase: pass });
      if (!r?.ok) toast(r?.message ?? r?.error ?? "Failed.", { err: true, ms: 8000 });
      else {
        made = r; pass = "";
        await navigator.clipboard.writeText(r.publicKey).catch(() => {});
        toast("The key is created and its public part is on the clipboard. Now store it in uuCodebase.", { ms: 8000 });
      }
    } catch (e) { toast(String(e?.message ?? e), { err: true }); }
    busy = ""; await check();
  }
  async function storeKey(k) {
    const ok = await askConfirm({
      title: "Store the key in uuCodebase?",
      detail: `The app stores the public key ${base(k.file)} in uuCodebase with your Plus4U sign-in. uuCodebase keeps one key per user: this replaces the one there. If you use git with another key on another computer, it stops working there – use this key there too, or paste the key in uuCodebase by hand.`,
      ok: "Store", danger: false,
    });
    if (!ok) return;
    busy = "store"; paint();
    try {
      const r = await api.codebaseStoreKey({ publicKey: k.publicKey });
      if (!r?.ok) toast(`Couldn’t store the key in uuCodebase: ${r?.message ?? r?.error ?? "unknown error"}. Paste it there by hand (Set up by hand › Copy public key, Open uuCodebase).`, { err: true, ms: 12000 });
      else { toast("The key is stored in uuCodebase."); await new Promise((res) => setTimeout(res, 1500)); } // uuCodebase hands the key to its git server
    } catch (e) { toast(String(e?.message ?? e), { err: true }); }
    busy = ""; await check();
  }

  function head() {
    return el("div", { className: "cb-head" },
      el("h3", { textContent: "Access to uuCodebase" }),
      st && !st.error ? el("span", { className: `cb-sum ${st.ok ? "ok" : "bad"}`, textContent: st.ok ? "all fine" : "needs setting up" }) : null,
      el("span", { className: "grow" }),
      st ? el("button", { type: "button", className: "cb-link", disabled: Boolean(busy), textContent: busy === "check" ? "Checking…" : "Check again", onclick: check }) : null);
  }

  function paint() {
    if (!st) { root.replaceChildren(head(), el("p", { className: "cb-intro", textContent: "Checking git, the SSH key and access to the repositories…" })); return; }
    if (st.error) { root.replaceChildren(head(), el("p", { className: "cb-intro err", textContent: st.error })); return; }
    const { git, key, host, repos, links, platform } = st;
    const keyOf = key.keys.find((k) => k.used && /ed25519/.test(k.type)) ?? key.keys.find((k) => k.used) ?? key.keys[0];
    const win = platform === "win32", mac = platform === "darwin";
    if (st.ok) {
      root.replaceChildren(head(), el("p", { className: "cb-intro", textContent: `Git, the SSH key and access to the repositories work (${repos.map((r) => r.name).join(", ")}). If installing still fails, the problem is in ${agent}, not in access.` }));
      return;
    }
    const keyTitle = key.ok ? `SSH key ${base(keyOf?.file)} · ${keyOf?.type}` : key.problem === "none" ? "You have no SSH key" : key.problem === "unused" ? "The SSH key is not used for uuCodebase" : "The key has a passphrase and is not loaded";
    const keyBody = [];
    if ((key.problem === "none" || key.problem === "unused") && !made) {
      keyBody.push(p(`${key.problem === "unused" ? `ssh does not offer the key ${base(key.keys[0].file)} to uuCodebase by itself. The app creates a new key just for uuCodebase.` : "The app creates one for you."} The passphrase is optional (uuCodebase recommends at least 12 characters)${win ? "." : `; the app gives it to ssh-agent${mac ? " and the Keychain" : ""}, so nobody will be asked for it.`}`));
      const input = el("input", { type: "password", value: pass, placeholder: "Key passphrase (optional)", autocomplete: "new-password" });
      const make = btn(busy === "key" ? "Creating…" : "Create SSH key", makeKey, { primary: true, disabled: Boolean(busy) || (pass.length > 0 && pass.length < 12) });
      const hint = el("p", { className: "cb-hint" });
      const sync = () => { make.disabled = Boolean(busy) || (pass.length > 0 && pass.length < 12); hint.hidden = !(pass.length > 0 && pass.length < 12); hint.textContent = `${12 - pass.length} more characters.`; };
      input.oninput = () => { pass = input.value; sync(); };
      input.onkeydown = (e) => { if (e.key === "Enter" && !make.disabled) makeKey(); };
      sync();
      keyBody.push(el("div", { className: "cb-key" }, input, make), hint);
    }
    if (key.problem === "agent") {
      keyBody.push(p("The agent cannot ask for the passphrase. Load the key into ssh-agent in a terminal (you type the passphrase once):"));
      if (!key.agent && !win) keyBody.push(cmd('eval "$(ssh-agent -s)"'));
      keyBody.push(cmd(mac ? `ssh-add --apple-use-keychain ${home(keyOf?.file)}` : `ssh-add ${home(keyOf?.file)}`));
    }
    if (made) {
      const t = el("p", {}, "The key ", el("b", { textContent: base(made.file) }), " is created. Now store it in uuCodebase – the app does it with your Plus4U sign-in.");
      keyBody.push(el("div", { className: "cb-made" }, t, el("div", { className: "cb-acts" }, btn(busy === "store" ? "Storing…" : "Store in uuCodebase", () => storeKey(made), { primary: true }))));
    }
    const repoText = (r) => r.ok ? "access verified"
      : r.problem === "hostkey" ? "Verify the uuCodebase server first (above)."
      : r.problem === "network" ? "uuCodebase is not reachable – check the network or VPN."
      : r.problem === "denied" ? "Access refused: uuCodebase does not know your key. If it is there already, you lack access to the repository – ask its manager."
      : r.message || "Could not connect.";
    const steps = el("ol", { className: "cb-steps" },
      step(git.ok ? "ok" : "bad", git.ok ? `Git ${git.version ?? ""}` : "Git is not installed",
        !git.ok ? el("div", { className: "cb-acts" }, btn("How to install git ↗", () => openUrl(links.gitInstall), { disabled: false })) : null),
      step(key.ok ? "ok" : key.problem === "agent" ? "warn" : "bad", keyTitle, ...keyBody),
      step(host.ok ? "ok" : "bad", host.ok ? "The uuCodebase server is verified" : "The uuCodebase server is not verified yet",
        ...(!host.ok ? [p("The app compares the server key with the official fingerprint of uuCodebase and trusts it only when it matches."),
          el("div", { className: "cb-acts" }, btn(busy === "trust" ? "Verifying…" : "Verify and trust", trust, { primary: true }))] : [])),
      ...repos.map((r) => step(r.ok ? "ok" : r.problem === "hostkey" ? "wait" : "bad", r.name, p(repoText(r)),
        r.problem === "denied" && !made && keyOf && key.ok ? el("div", { className: "cb-acts" }, btn(busy === "store" ? "Storing…" : "Store the key in uuCodebase", () => storeKey(keyOf), { primary: true })) : null)));

    const k = made ?? keyOf;
    const manual = el("details", { className: "cb-manual" }, el("summary", { textContent: "Set up by hand" }),
      k ? p("Paste the public key in uuCodebase on the Home page (store public key).") : null,
      el("div", { className: "cb-acts" },
        k ? btn("Copy public key", () => navigator.clipboard.writeText(k.publicKey).then(() => toast("The public key is on the clipboard – paste it in uuCodebase.")), { disabled: false }) : null,
        btn("Open uuCodebase ↗", () => openUrl(links.home), { disabled: false })),
      ...(key.problem === "none" && !made ? [p("A key in a terminal:"), cmd('ssh-keygen -t ed25519 -C "name.surname@plus4u.net"')] : []),
      ...(key.problem === "unused" && !made ? [p(`Or use your key ${base(key.keys[0].file)}: add to ~/.ssh/config`), cmd(`Host uucodebase.plus4u.net\n  IdentityFile ${home(key.keys[0].file)}\n  IdentitiesOnly yes`)] : []),
      !host.ok ? el("p", { className: "cb-fp", textContent: `Server fingerprint: ${st.fingerprint}` }) : null,
      el("div", { className: "cb-foot" },
        el("a", { textContent: "Guide: an SSH key for uuCodebase ↗", onclick: () => openUrl(links.keyGuide) }),
        el("a", { textContent: "uuCodebase user guide ↗", onclick: () => openUrl(links.guide) })));
    const wasOpen = root.querySelector(".cb-manual")?.open;
    if (wasOpen) manual.open = true;
    const focused = document.activeElement?.closest?.(".cb-key") && root.contains(document.activeElement);
    root.replaceChildren(head(), el("p", { className: "cb-intro", textContent: "The plugins are downloaded from uuCodebase by git with your SSH key, without asking for a password." }), steps, manual);
    if (focused) root.querySelector(".cb-key input")?.focus();
  }

  return {
    el: root,
    check,
    /** Forgets the state (another dialog opened): the next show checks again. */
    reset: () => { seq++; st = null; busy = ""; pass = ""; made = null; paint(); },
    setAgent: (name) => { agent = name; if (st) paint(); },
    get checked() { return st !== null || busy === "check"; },
  };
}
