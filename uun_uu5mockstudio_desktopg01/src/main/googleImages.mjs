// Pictures by Google (the Gemini API, the Nano Banana models): builds the request of the Interactions API and reads its answer. No other
// module of the app is imported: the same file is in the core of the other studios (@uun/uustudio-core/googleImages): change both.
// Docs: https://ai.google.dev/gemini-api/docs/image-generation

export const GOOGLE_DEFAULT_MODEL = "gemini-nano-banana-3";
/** The models offered in the settings; `alpha` = draws a transparent background, `mask` = changes only a marked part, `sizes` = its resolutions. */
const KNOWN = {
  "gemini-nano-banana-3": { alpha: true, mask: true },
  "gemini-nano-banana-2.1": {},
  "gemini-3-pro-image": {},
  "gemini-3.1-flash-lite-image": { sizes: ["1K"] },
};
export const GOOGLE_MODELS = Object.keys(KNOWN);
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
const RATIOS = { "1024x1024": "1:1", "1536x1024": "3:2", "1024x1536": "2:3" };
/** The quality of the settings as the resolution Google bills by. */
const RESOLUTIONS = { low: "1K", medium: "2K", high: "4K" };
/** Google takes at most 20 MB in one request (text and base64 pictures together). */
const MAX_REQUEST = 19 * 1024 * 1024;

/** Why this model cannot do what is asked (said before anything is paid), or null. A name the app does not know is left to Google. */
export function googleCannot(model, { transparent = false, mask = false } = {}) {
  const m = KNOWN[model];
  if (!m) return null;
  if (transparent && !m.alpha) return `The model ${model} cannot draw a transparent background. Generate the picture on a plain background, or the user can pick ${GOOGLE_DEFAULT_MODEL} in the picture generation settings.`;
  if (mask && !m.mask) return `The model ${model} cannot change only a part of a picture. The user can pick ${GOOGLE_DEFAULT_MODEL} in the picture generation settings.`;
  return null;
}

/** The resolution of a new picture. A transparent one (a logo, an object) stays small: it is a PNG, far larger than a JPEG. */
function resolutionOf(model, quality, transparent) {
  const want = transparent ? (quality === "high" ? "2K" : "1K") : RESOLUTIONS[quality] ?? "2K";
  const sizes = KNOWN[model]?.sizes;
  return sizes && !sizes.includes(want) ? sizes.at(-1) : want;
}

function apiError(status, body) {
  const raw = String(body?.error?.message ?? "").slice(0, 300), msg = raw ? ` (${raw})` : "";
  if (status === 401 || /api key not valid|API_KEY_INVALID/i.test(JSON.stringify(body?.error ?? ""))) return new Error("Google rejected the API key. Check it in the picture generation settings.");
  if (status === 403) return new Error(`Google refused the request${msg}. The key may not be allowed to use the Gemini API.`);
  if (status === 404) return new Error(`Google does not know the image model${msg}. Pick another one in the picture generation settings.`);
  if (status === 429) return new Error(`Google limit or credit reached${msg}. Image models need a paid plan: try again later or check the billing of the account.`);
  return new Error(`Google returned ${status}${msg}.`);
}

/**
 * One picture from Google as a Buffer (the caller checks what it is). `images` = [{ buf, mime }] to start from. `mask` = { buf } a black and
 * white PNG of the size of the first picture: white is what may change; `resolution` then says how large the result is.
 */
export async function googleImage({ prompt, size, quality, transparent = false, images = [], mask = null, resolution = null }, { key, model = GOOGLE_DEFAULT_MODEL, fetchImpl = fetch }) {
  const cannot = googleCannot(model, { transparent, mask: Boolean(mask) });
  if (cannot) throw new Error(cannot);
  const picture = (r, role) => ({ type: "image", mime_type: r.mime ?? "image/png", data: r.buf.toString("base64"), ...(role ? { annotations: [{ type: "image_metadata", reference_type: role }] } : {}) });
  const input = [...images.map((r, i) => picture(r, mask && i === 0 ? "base_image" : null)), ...(mask ? [picture({ buf: mask.buf }, "mask")] : []), { type: "text", text: prompt }];
  const format = { type: "image", mime_type: transparent || mask ? "image/png" : "image/jpeg", image_size: resolution ?? resolutionOf(model, quality, transparent) };
  if (!mask) format.aspect_ratio = RATIOS[size] ?? "1:1"; // a changed part keeps the shape of its picture
  if (transparent) format.background = "transparent";
  // store: false = Google does not keep the request for later (it does by default)
  const body = JSON.stringify({ model, input, response_format: format, store: false });
  if (body.length > MAX_REQUEST) throw new Error("The pictures given as models are too large for Google (20 MB together at most). Give fewer or smaller ones.");
  let res;
  try {
    res = await fetchImpl(ENDPOINT, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key, "api-revision": "2026-05-20" }, body, signal: AbortSignal.timeout(300000) });
  } catch (e) {
    throw new Error(e?.name === "TimeoutError" ? "Google did not answer in time." : `Cannot reach Google: ${e.message}`);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw apiError(res.status, json);
  // only the answer: the steps of thinking may hold drafts of the picture
  const content = (Array.isArray(json?.steps) ? json.steps : []).filter((s) => s?.type === "model_output").flatMap((s) => s.content ?? []);
  const b64 = content.findLast((c) => c?.type === "image" && c.data)?.data;
  if (b64) return Buffer.from(b64, "base64");
  const said = String(json?.error?.message || content.filter((c) => c?.type === "text").map((c) => c.text).join(" ") || "").trim().slice(0, 300);
  throw new Error(`Google returned no picture${said ? ` (${said})` : ""}. It may have refused the description: change it.`);
}
