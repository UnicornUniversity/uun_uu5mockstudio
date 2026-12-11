import net from "node:net";

const LOGIN_TIMEOUT = 5 * 60 * 1000 + 15000, POLL_MS = 1500;

/** Whether something still listens at host:port (the proxy's loopback server while its sign-in waits). */
export function listening(host, port, timeout = 1000) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (v) => { s.destroy(); resolve(v); };
    s.setTimeout(timeout, () => done(true)); // no answer is not a refusal
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });
}

/**
 * The Plus4U sign-in of the MCP proxy (uu_aichat_mcputilityg01) in the system browser, as the app's own sign-in (plus4uAuth.mjs): the relay
 * (signInRelay.mjs) hands over the proxy's sign-in page, it opens in the browser, and the window shows the waiting strip with Open again and
 * Cancel. The answer goes straight to the proxy's loopback server, which closes once it has the code (or an error), so the sign-in is over
 * when nothing listens there any more. Cancel sends the proxy an error, so its login tool ends at once.
 *
 * `onWaiting({ on })` shows / hides the strip, `onDone()` says that the browser has answered (the app comes to the front).
 */
export function createProxySignIn({ openExternal, onWaiting = () => {}, onDone = () => {}, fetch = globalThis.fetch, probe = listening, timeout = LOGIN_TIMEOUT, pollMs = POLL_MS }) {
  let active = null; // { url, redirect, timer, poll }

  function end(a, answered) {
    if (!a || active !== a) return;
    active = null;
    clearTimeout(a.timer); clearInterval(a.poll);
    try { onWaiting({ on: false }); } catch { /* the app is gone */ }
    if (answered) try { onDone(); } catch { /* the app is gone */ }
  }

  /** Opens the proxy's sign-in page `url` in the browser and waits until its loopback server has its answer. */
  async function open(url) {
    const redirect = new URL(new URL(url).searchParams.get("redirect_uri"));
    if (active) end(active, false);
    const a = { url, redirect };
    active = a;
    a.timer = setTimeout(() => end(a, false), timeout);
    a.timer.unref?.();
    let busy = false;
    a.poll = setInterval(async () => {
      if (busy) return;
      busy = true;
      try { if (!(await probe(redirect.hostname, Number(redirect.port)))) end(a, true); } finally { busy = false; }
    }, pollMs);
    a.poll.unref?.();
    try { onWaiting({ on: true }); } catch { /* the app is gone */ }
    try { await openExternal(url); } catch (e) { cancel(); throw e; }
  }

  /** Opens the waiting sign-in page again (the tab was closed). */
  async function reopen() { if (!active) return false; await openExternal(active.url); return true; }

  /** Gives up the waiting sign-in: the proxy gets an error at its loopback address (its login tool ends), the strip goes away. */
  function cancel() {
    const a = active;
    if (!a) return false;
    const u = new URL(a.redirect);
    u.searchParams.set("error", "access_denied");
    fetch(u.toString(), { redirect: "manual", signal: AbortSignal.timeout(5000) }).catch(() => {});
    end(a, false);
    return true;
  }

  return { open, reopen, cancel, waiting: () => Boolean(active) };
}
