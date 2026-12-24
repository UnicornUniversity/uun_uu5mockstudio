import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import path from "node:path";
import { webContents, nativeImage } from "electron";
import { captureWithFallback, shrinkScreenshot } from "./screenshot.mjs";
import { clickIn } from "./mockClick.mjs";
import { sitemapTools } from "./sitemapMcp.mjs";
import { listWebImages, downloadWebImage, copySourcePicture, mergeImages, saveBlobPictures } from "./webImages.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (t) => ({ content: [{ type: "text", text: t }] });
const LEVELS = ["verbose", "info", "warning", "error"];
const NOISE = /Electron Security Warning|^uu5\w+-[\d.]+ ©|Terms of Use:|^__studio_pick__/;
const fileParam = z.string().optional().describe("Mockup .html file name. Defaults to the one used last.");

/**
 * In-process MCP server that lets the agent verify what the app preview really renders.
 * The canvas shows one <webview> per mockup file; the renderer registers each via `register(file, id)`.
 */
/** `readImages(url)` lists the pictures of a page as the app sees it when it opens it; `fetchWithAccess` downloads with the sign-ins of the user (both optional). */
export function createStudioBrowser({ baseUrl, onNavigated, readStructure, projectDir, readImages, fetchWithAccess, generateImage }) {
  const views = new Map(); // file -> webContents id
  const logs = new Map(); // webContents id -> [{level,text}]
  let lastFile;

  const register = (file, id) => {
    views.set(file, id);
    const wc = webContents.fromId(id);
    if (!wc || logs.has(id)) return;
    logs.set(id, []);
    wc.on("did-start-navigation", (_e, _url, _inPlace, isMainFrame) => isMainFrame && (logs.get(id).length = 0));
    wc.on("console-message", (...args) => {
      const d = args[0]?.message !== undefined ? args[0] : { level: args[1], message: args[2] };
      if (NOISE.test(d.message)) return;
      const level = typeof d.level === "number" ? LEVELS[d.level] ?? "info" : d.level;
      logs.get(id).push({ level, text: String(d.message).split("\n").filter((l) => !/^\s+at /.test(l)).join("\n").slice(0, 700) });
    });
    wc.once("destroyed", () => logs.delete(id));
  };
  const unregister = (file) => views.delete(file);

  const norm = (f) => (f ? path.basename(f) : f);
  const resolve = async (file, { wait = false } = {}) => {
    const name = norm(file) ?? lastFile;
    if (!name) throw new Error("No mockup selected. Pass `file` (e.g. 'user-form.html').");
    for (let i = 0; i < (wait ? 80 : 1); i++) {
      const wc = views.has(name) ? webContents.fromId(views.get(name)) : undefined;
      if (wc && !wc.isDestroyed()) { lastFile = name; return { name, wc, buf: logs.get(wc.id) ?? [] }; }
      await sleep(250);
    }
    throw new Error(`Mockup '${name}' is not shown in the preview${wait ? " (file missing or page failed to open)" : ""}. Existing: ${[...views.keys()].join(", ") || "none"}.`);
  };

  const rendered = (wc) => wc.executeJavaScript(`document.getElementById("uu5")?.children.length ?? 0`).catch(() => 0);
  const waitRendered = async (wc) => {
    if (wc.isLoading()) await new Promise((r) => { wc.once("did-stop-loading", r); setTimeout(r, 30000); });
    for (let i = 0; i < 40 && !(await rendered(wc)); i++) await sleep(500);
    await sleep(800);
  };
  const status = async ({ name, wc, buf }) => {
    const n = await rendered(wc);
    return `file: ${name}\nrendered: ${n > 0 ? "yes" : "NO (#uu5 is empty - the page crashed or failed to load)"}\nconsole errors: ${buf.filter((m) => m.level === "error").length}, warnings: ${buf.filter((m) => m.level === "warning").length}`;
  };

  /** Visible text plus the interactive elements of the page (shared by browser_snapshot and browser_click). */
  const snapshotText = async (wc, name) => {
    const snap = await wc.executeJavaScript(`(() => {
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const label = (e) => (e.getAttribute("aria-label") || e.innerText || e.value || e.placeholder || e.name || "").trim().slice(0, 60);
      const items = [...document.querySelectorAll("button, a[href], input, select, textarea, [role=button], [role=tab]")].filter(vis)
        .map((e) => e.tagName.toLowerCase() + (e.type ? "[" + e.type + "]" : "") + ": " + label(e));
      return { title: document.title, text: document.body.innerText.slice(0, 4000), items: items.slice(0, 80) };
    })()`);
    return `file: ${name}\ntitle: ${snap.title}\n\nVISIBLE TEXT:\n${snap.text}\n\nINTERACTIVE:\n${snap.items.join("\n")}`;
  };

  const tools = [
    ...sitemapTools({ projectDir }), // the sitemap of the project: read it with ids, show one page at several places
    tool("browser_open", "Show a mockup (the .html file name in the project folder, e.g. 'user-form.html') on the app canvas, reload it, wait until uu5 has rendered, and report render status and console error count. The file must already exist.",
      { file: z.string().describe("File name of the .html screen in the project folder") },
      async ({ file }) => {
        const t = await resolve(file, { wait: true });
        onNavigated?.(t.name);
        t.buf.length = 0;
        t.wc.reloadIgnoringCache();
        await waitRendered(t.wc);
        return text(await status(t));
      }),
    tool("browser_reload", "Reload a mockup after editing its file, wait for uu5 to render, and report render status and console error count. Call this after every edit.",
      { file: fileParam },
      async ({ file }) => {
        const t = await resolve(file, { wait: true });
        t.buf.length = 0;
        t.wc.reloadIgnoringCache();
        await waitRendered(t.wc);
        return text(await status(t));
      }),
    tool("browser_console", "Return console messages of a mockup page since its last (re)load. Use after browser_reload/browser_open to find errors.",
      { file: fileParam, onlyErrors: z.boolean().optional().describe("Only errors (default true)") },
      async ({ file, onlyErrors = true }) => {
        const { buf } = await resolve(file);
        const rows = buf.filter((m) => !onlyErrors || m.level === "error");
        return text(rows.length ? rows.map((m) => `[${m.level}] ${m.text}`).join("\n---\n") : "No console messages.");
      }),
    tool("browser_snapshot", "Text snapshot of a rendered mockup: visible text plus interactive elements (buttons, inputs, links, selects). Use to verify content and form fields.",
      { file: fileParam },
      async ({ file }) => {
        const { wc, name } = await resolve(file);
        return text(await snapshotText(wc, name));
      }),
    tool("browser_click", "Click an element of a rendered mockup with real mouse input (a button, tab, link, menu item, checkbox ...) found by its visible text or by a CSS selector, then return the new visible state. Use it to open what is not visible at first (a dialog, a form, a tab, a menu) and check it with browser_screenshot. Nothing is saved: browser_reload resets the page, so clicking never changes the project files. Do not click destructive buttons just to see what happens.",
      { file: fileParam, text: z.string().optional().describe("Visible text, label or tooltip of the element (case-insensitive; an exact match wins over a partial one)"), selector: z.string().optional().describe("CSS selector instead of text"), index: z.number().int().min(0).optional().describe("Which match to click when there are several (0 = the first)") },
      async ({ file, text: label, selector, index = 0 }) => {
        if (!label && !selector) return text("Pass `text` (the visible text of the element) or `selector`.");
        const { wc, name } = await resolve(file);
        const r = await clickIn(wc, { text: label, selector, index });
        if (!r.ok) return text(`Nothing to click for ${label ? `text "${label}"` : `selector "${selector}"`}${r.count ? ` with index ${index} (${r.count} match${r.count > 1 ? "es" : ""})` : ""}. Clickable elements on the page:\n${r.items.join("\n")}`);
        await sleep(700); // the page reacts (a dialog opens, a tab switches)
        return text(`clicked: ${r.tag} "${r.label}"${r.count > 1 ? ` (match ${index + 1} of ${r.count})` : ""}${r.viaFallback ? " (through el.click())" : ""}\n\n${await snapshotText(wc, name)}`);
      }),
    tool("screen_structure", "The component structure (decomposition) of an existing screen, read from its file: the components in the order of rendering, indented by nesting; ×N = rendered once per item of a list, [R: cond] = rendered only when, [D: cond] = disabled when, ← = the data a component receives. Use it before planning a change of an existing screen and keep its component names in the plan.",
      { file: z.string().describe("File name of the .html screen in the project folder") },
      async ({ file }) => {
        try { const out = readStructure?.(file); return text(out ?? "The screen has no JSX to read."); } catch (e) { return text(`Cannot read the structure: ${e.message}`); }
      }),
    tool("web_images", "List the pictures a web page shows (<img>, srcset, og:image, CSS backgrounds) as `url — alt text`, to find a photo of a person, a logo or a product to use in the design. The app opens the page as the user sees it (also a page built by script, and with the sign-ins the user made in the app), and reads its HTML too. It takes a few seconds. Use download_asset to save one.",
      { url: z.string().describe("Address of the web page (https://…)") },
      async ({ url }) => {
        try {
          const [html, shown] = await Promise.all([listWebImages(url).catch((e) => { if (!readImages) throw e; return []; }), readImages ? readImages(url).catch(() => null) : null]);
          const list = mergeImages(shown?.images ?? [], html).slice(0, 120);
          const files = await saveBlobPictures(projectDir(), shown?.blobs).catch(() => []); // pictures the page holds only in memory: saved now, they cannot be downloaded by an address
          const lines = [...list.map((i) => `${i.url}${i.alt ? ` — ${i.alt}` : ""}`), ...(files.length ? ["", "Pictures without an address, saved by the app in .studio/sources/assets (copy one into the design with document_picture):", ...files.map((f) => `${f.name}${f.alt ? ` — ${f.alt}` : ""}${f.w && f.h ? ` (${f.w}×${f.h})` : ""}`)] : [])];
          return text(lines.length ? lines.join("\n") : "The page shows no pictures.");
        } catch (e) { return text(`Cannot read the page: ${e.message}`); }
      }),
    tool("download_asset", "Download a picture (PNG, JPEG, GIF, WebP, SVG; up to 10 MB) from an address on the internet (a picture that needs a sign-in is downloaded with the sign-ins the user made in the app) into the assets folder of the project and return its path, e.g. assets/martin-macik.jpg. Use the returned path in the screen exactly (<img src=\"assets/…\">), keep the proportions. Only download what the user asked for, and name the file after what it shows.",
      { url: z.string().describe("Address of the picture (https://…), e.g. from web_images"), name: z.string().optional().describe("Name for the file, without extension (e.g. 'martin-macik'); the file name of the address if omitted") },
      async ({ url, name }) => {
        try { return text(`Saved: ${await downloadWebImage(projectDir(), url, name, { access: fetchWithAccess })}`); } catch (e) { return text(`Cannot download: ${e.message}`); }
      }),
    tool("generate_image", "Generate a NEW picture with an AI image model (OpenAI or Google, as the user set it) and save it into the assets folder of the project; returns its path, e.g. assets/hero-mountains.png. Use the returned path in the screen exactly (<img src=\"assets/…\" alt=\"…\">). It costs the user money and is slow (up to a minute), so use it only for what the design really needs and the user asked for (a hero image, an illustration, a background, a product picture), never for icons, logos with exact text or what SVG, the icon set or a placeholder does. At most 4 pictures per request of the user; the same description is not generated twice. If it says the feature is off or has no key, tell the user how to turn it on and carry on with an SVG or a placeholder.",
      {
        prompt: z.string().describe("What the picture shows, in English: subject, style, colours, mood, composition. No text in the picture."),
        name: z.string().optional().describe("Name for the file, without extension, after what it shows (e.g. 'hero-mountains')"),
        size: z.enum(["1024x1024", "1536x1024", "1024x1536"]).optional().describe("Square (default), landscape or portrait"),
        quality: z.enum(["low", "medium", "high"]).optional().describe("medium by default; low for a quick draft, high only when asked"),
        transparent: z.boolean().optional().describe("A transparent background (an object or a figure to place on any colour)"),
      },
      async (args) => {
        if (!generateImage) return text("Picture generation is not available.");
        try { return text(await generateImage(projectDir(), args)); } catch (e) { return text(`Cannot generate the picture: ${e.message}`); }
      }),
    tool("document_picture","Copy a picture the app saved (a picture of a Plus4U document, or a picture of a web page that has no address: both are listed at the end of the snapshot in .studio/sources and by web_images, as files of .studio/sources/assets) into the assets folder of the project and return its path, e.g. assets/campus.jpg. Use the returned path in the screen exactly (<img src=\"assets/…\">). Only copy what the design needs.",
      { file: z.string().describe("File name (or path) of the picture in .studio/sources/assets, as the snapshot lists it"), name: z.string().optional().describe("Name for the file, without extension, after what the picture shows") },
      async ({ file, name }) => {
        try { return text(`Saved: ${await copySourcePicture(projectDir(), file, name)}`); } catch (e) { return text(`Cannot copy: ${e.message}`); }
      }),
    tool("browser_screenshot", "Screenshot of a mockup as shown in the app, at the frame's current device size (reduced JPEG: it stays in the conversation and costs tokens for every later step, so take one only when the problem is visual and browser_snapshot / browser_console cannot show it).",
      { file: fileParam },
      async ({ file }) => {
        const { wc } = await resolve(file);
        const img = await captureWithFallback(wc, { nativeImage });
        if (!img) return text("A screenshot is not available right now (the preview is not being painted). Do not wait for it: use browser_snapshot (visible text and interactive elements) and browser_console to check the result.");
        const jpeg = shrinkScreenshot(img);
        return { content: [{ type: "image", data: jpeg.toString("base64"), mimeType: "image/jpeg" }] };
      }),
  ];

  const viewOf = (file) => { const id = views.get(norm(file)); const wc = id ? webContents.fromId(id) : undefined; return wc && !wc.isDestroyed() ? wc : undefined; };
  return { server: createSdkMcpServer({ name: "studio-browser", version: "0.3.0", tools }), tools, register, unregister, viewOf, baseUrl };
}
