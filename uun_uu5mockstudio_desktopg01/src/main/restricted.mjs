/**
 * Sections of a screen behind authorization (only signed-in users, or only some of them, see them).
 * The screen marks one with a plain wrapper: <div data-uu5mock-restricted="Only students">…</div> (empty value: for whom is not said).
 * Only the app draws the mark (an amber dashed frame with a lock label, the colour of the lock in the sitemap); "Copy as uu5String"
 * leaves the wrapper out, so a document gets the content alone.
 */
export const RESTRICTED_ATTR = "data-uu5mock-restricted";

const LOCK = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>');

export const RESTRICTED_CSS = `
[${RESTRICTED_ATTR}]{display:flex;flex-direction:column;position:relative;outline:2px dashed #d97706;outline-offset:6px;border-radius:4px}
[${RESTRICTED_ATTR}]>*{flex:1 1 auto} /* the content fills the wrapper as it filled its place before (a card in a grid row keeps the height of the row) */
[${RESTRICTED_ATTR}]::before{content:attr(${RESTRICTED_ATTR});position:absolute;z-index:2147482000;top:-17px;left:10px;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font:600 11px/18px Roboto,"Segoe UI",system-ui,sans-serif;letter-spacing:.01em;color:#fff;background:#b54708 url("${LOCK}") no-repeat 6px center/11px 11px;border-radius:9px;padding:0 8px 0 21px;pointer-events:none;box-shadow:0 1px 2px rgba(0,0,0,.15)}
[${RESTRICTED_ATTR}=""]::before{content:"Po přihlášení"}
`;

/** The style of the mark, in the head of a served screen (or at its start when it has no head). */
export function injectRestricted(html) {
  const tag = `<style data-uu5mock-restricted-style>${RESTRICTED_CSS}</style>`;
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${tag}</head>`) : tag + html;
}
