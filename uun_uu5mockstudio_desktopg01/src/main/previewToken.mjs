import { normalizeAudience } from "./plus4uOidc.mjs";

/**
 * The windows of the preview session (pictures of pages, Load with my access…, reading a site's structure, frames) have cookies of their own:
 * the Plus4U sign-in of the system browser cannot reach them. So the app lends them its own Plus4U sign-in (plus4uAuth.mjs, made in the
 * system browser): a request to a uuApp for which the app keeps a token gets it as `Authorization: Bearer`, unless the page sends its own.
 * A token goes only to the application it was issued for (its audience), never anywhere else.
 */

const hasAuth = (headers) => Object.keys(headers ?? {}).some((k) => k.toLowerCase() === "authorization");

/** The headers of a request to `url` with the app's token added, or null when nothing is to be added. `peek(aud)` gives a kept token or null. */
export async function withAppToken(url, headers, peek) {
  if (hasAuth(headers)) return null; // signed in in the window itself
  let u; try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" || !/(^|\.)plus4u\.net$/i.test(u.hostname)) return null;
  const aud = normalizeAudience(url);
  if (!aud) return null;
  const t = await Promise.resolve(peek(aud)).catch(() => null);
  const token = typeof t === "string" ? t : t?.access;
  return token ? { ...headers, Authorization: `Bearer ${token}` } : null;
}

/** Installs the lending on an Electron session (`ses.webRequest`); `peek(aud)` as above. */
export function lendAppToken(ses, peek) {
  ses.webRequest.onBeforeSendHeaders({ urls: ["https://*.plus4u.net/*"] }, (details, callback) => {
    withAppToken(details.url, details.requestHeaders, peek)
      .then((requestHeaders) => callback(requestHeaders ? { requestHeaders } : {}), () => callback({}));
  });
}
