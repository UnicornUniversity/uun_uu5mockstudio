/**
 * The Plus4U sign-in runs in the system browser (plus4uAuth.mjs, as in uuCourseKit Studio): while the browser waits for the person, a strip at
 * the top of the window says so, with Open again (the tab was closed or got lost) and Cancel. A person already signed in to Plus4U in the
 * browser never sees it for long.
 */
export function createSignInWait({ api = window.studio } = {}) {
  const bar = Object.assign(document.createElement("div"), { id: "signinwait", hidden: true });
  bar.setAttribute("role", "status");
  const spin = Object.assign(document.createElement("span"), { className: "spin" });
  spin.setAttribute("aria-hidden", "true");
  const msg = Object.assign(document.createElement("span"), { className: "sw-msg", textContent: "The Plus4U sign-in is open in your browser. Finish it there (confirm MFA if you have it on); the app then goes on by itself." });
  const again = Object.assign(document.createElement("button"), { type: "button", textContent: "Open again" });
  again.onclick = () => api.plus4uReopenLogin?.().catch(() => {});
  const cancel = Object.assign(document.createElement("button"), { type: "button", textContent: "Cancel" });
  cancel.onclick = () => api.plus4uCancelLogin?.().catch(() => {});
  bar.append(spin, msg, again, cancel);
  document.body.append(bar);
  api.onPlus4uBrowser?.((p) => { bar.hidden = !p?.on; });
  return bar;
}
