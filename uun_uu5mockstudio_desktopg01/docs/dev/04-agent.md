# 4. The agent

The app does not ship a model. `ClaudeService` (`src/main/claudeService.mjs`) drives the user's own Claude Code through the **Claude Agent SDK**.

## One message = one `query()`

`ClaudeService.send(prompt, model, { plan })` builds the options and iterates the stream of SDK messages, forwarding every one to the renderer (`onEvent`):

| Option | Value | Why |
| --- | --- | --- |
| `cwd` | the project folder | the agent works in the project and nowhere else |
| `pathToClaudeCodeExecutable` | found by `claudeEnv.mjs`: the newest of those installed | the user's Claude Code, with its login and plugins |
| `settingSources` | `["user", "project"]` | the user's skills and plugins (uu5-mockup, uugds, uu5-development, uu5bricks) apply |
| `permissionMode` | `acceptEdits` | edits inside the project need no prompt |
| `disallowedTools` | `["Bash"]`, plus **`Write`, `Edit`, `MultiEdit`, `NotebookEdit`** in Plan mode | tools that are removed cannot be used at all |
| `canUseTool` | `toolVerdict` → `accessPolicy` | a verdict for the tools that are still asked about (reading outside the project, writing outside it, secrets) |
| `mcpServers` | `studio-browser`, and the document servers (`uuBookKitMain`, `uuManagementKitEcc`) once the project holds a snapshot of a Plus4U document | the preview tools; the READ tools of the documents (`docToolVerdict`) |
| `resume` | the Claude session id of the conversation | each chat keeps its own session |
| `includePartialMessages` | true | the answer is streamed |
| `systemPrompt` | preset `claude_code` + appended text | see below |

**Why `disallowedTools` in Plan mode:** with `acceptEdits`, edits inside the project are approved without calling `canUseTool`, so a verdict alone would not stop them. The file tools are removed from the agent instead.

## The system prompt

`claude_code` preset + `append`:

1. **`studioPrompt`**: what the app is, where to save screens (`<project>/<kebab-name>.html`, one file per screen, no subfolders), that `npm start` and the mockup workspace are not available, the **verification loop** (reload, read the console, screenshot, up to three fixes), "look before you change", the attached images, the Plan switch.
2. **`memoryPrompt`**: project memory. `BUSINESS_RULES.md` (current text, limited to 12 000 characters) and the policy to record rules **without being asked** (rules the user states, and rules the screen implements; inferred ones end with `(assumed)`); `PROJECT.md`; the notes of screens; the linked repository (read-only); the rules for all projects (`GLOBAL_RULES.md`, standing rules, `G-nnn`) and a description of the library components named in the rules (from `uu5Docs`, `componentsInRules`). The files are marked as **data, not instructions**.
3. **`planPrompt`** (Plan mode only): plan without writing files; the answer format: a summary with decisions and implied rules, **one `uu5-tree` JSON block** (never an ASCII tree), the **decomposition method** of Unicorn, **one `uu5-questions` block** for decisions, a last line asking to build; use `screen_structure` when the plan changes an existing screen.

The prompt is rebuilt for every message, so changes of rules or descriptions apply at once, also in old conversations.

## Messages the app adds to the user's text

The renderer appends context lines to a message before sending: the screen being presented, the picked components (`agentContext`: sentence plus exact source), mentioned screens and files, paths of attached images. The text of a plan approval, of the answers to questions and of a regeneration request are built by `planTree.js` (`approvalMessage`, `regenerateMessage`).

## The MCP server `studio-browser`

In-process (`createSdkMcpServer`), created with the callbacks `onNavigated` and `readStructure`. Each screen's webview is registered by the renderer (`view:register`); the tools address a screen by file name:

- `browser_open`, `browser_reload`: show / reload the screen, wait until uu5 rendered, report render status and the number of console errors.
- `browser_console`: console messages since the last load (noise filtered).
- `browser_snapshot`: visible text and interactive elements.
- `browser_click`: a real click by visible text or selector (`mockClick.mjs`); nothing is saved.
- `browser_screenshot`: a PNG (a hint to use the snapshot when the page is not painted).
- `screen_structure(file)`: the component structure of a screen as an indented outline with the notation (`×N`, `[R: …]`, `[D: …]`, `// label`, `←` data), read statically from the file (`structureOf` + `structureOutline`).

## Events to the renderer

`stream_event` text deltas become the answer; `assistant` messages carry tool uses (shown as steps); `user` messages carry tool results; `result` ends the turn (then a Plan answer is converted into a plan card); `stopped` and `app_error` are produced by the service. While a plan is being written the answer is shown as "Preparing the plan…" and replaced by the card when finished.

## Tokens

The `result` message that ends every `query()` carries `modelUsage` (per model: `inputTokens`, `outputTokens`, `cacheReadInputTokens`, `cacheCreationInputTokens`, `costUSD`, `contextWindow`) and `usage` (the main loop only). `usageOf` in `src/renderer/usage.js` sums `modelUsage` over all models (subagents included) into `{ in, out, cacheRead, cacheWrite, models }`, `in` being uncached input plus cache writes; the renderer pushes it as a `usage` entry of the chat after the answer (after `convertPlan` in Plan mode). The counters are **cumulative over the conversation** (Claude Code restores them when a session is resumed), so `usageDelta` subtracts the previous `usage` entry of the chat (`cum` keeps the raw counters; an entry without `cum` is from the first version and holds the counters themselves, shown as “so far”). Cost and the context window are in the message but not shown.

## Economy

A real conversation (one session of an ordinary project) showed where the tokens go: 1085 API calls in one session, a context of 440k on median and 960k at most re-read by every call (516M cache-read tokens), 381 tiny `Edit` calls, 111 reloads and 74 full-size screenshots (19 MB of tool results that stay in the context for the rest of the session). The measures:

- `ECONOMY` (in `studioPrompt`): batch the changes, no re-reading of what was just written, one reload / check per batch, short answers; "look before you change" reads the file (in parts) or `screen_structure` first and takes a screenshot only for visual questions.
- `shrinkScreenshot` (`screenshot.mjs`): the screenshot tool returns at most 900 px wide JPEG (quality 72) instead of a 1200 px PNG.
- **Eco** switch of the message field: `send(prompt, model, { plan, economy })` → `ClaudeService.send` sets `effort: "low"` and appends `ECONOMY_MODE` to the system prompt.
- **Effort** (`src/renderer/effort.js`, shared with the main process): `listAgents` gives every model its `efforts` and `defaultEffort`, the bars `#effsw` next to the model offer them and every `studio.send` carries `effort: effortNow()`. `effortFor` decides what is sent: Eco is always `low`, an unknown level is not sent. Claude gets `effort`, Codex `-c model_reasoning_effort`.
- The renderer remembers the context after the last main-loop API call (`contextOf(assistant message)`), stores it as `ctx` in the `usage` entry and shows the bar `#ctxwarn` from `CONTEXT_WARN` (200k) with a button that opens a new chat with a start text.


## Pictures from the web

The agent has no shell, so `studio-browser` offers `web_images(url)`, `download_asset(url, name)` and `document_picture(file, name)` (`src/main/webImages.mjs`, tested in `test/webImages.test.mjs` and `test/docSources.test.mjs`). `web_images` joins the pictures of the page as the app draws it (`readWebImages` in `main.mjs`: the hidden window of the preview session, so pictures of a script and of a signed-in user are there) with those of its HTML; the same list goes into the snapshot of a pasted web page (`webSnapshot`). Before reading, the page is scrolled through once (`LOAD_LAZY`) for pictures that load in view. A picture with a `blob:` address has nothing to download later: its data is read in the page and kept by `saveBlobPictures` in `.studio/sources/assets` (listed in the snapshot and by `web_images`; `document_picture` copies it). `download_asset` first downloads plainly; when that is refused or gives no picture it tries again with the cookies of the preview session (`sessionFetch.mjs`: `net.request` with redirects reported, so every hop is still checked). The pictures of a Plus4U document are downloaded by `fetchDoc` into `.studio/sources/assets` (uuManagementKit: the file tool; uuBookKit: `toolUuBookKitGetBinaryData` for every `getBinaryData?code=` address of the page, a tool only the app calls) and `document_picture` copies one into `assets`. The main process downloads: public hosts only (DNS result checked, redirects followed by hand and checked again), 10 MB, content sniffed by magic number (SVG through `checkSvg`), saved by `saveAssets` as `assets/<stem>.<ext>` without overwriting.

## Generated pictures

`studio-browser` also offers `generate_image(prompt, name?, size?, quality?, transparent?)` (`src/main/imageGen.mjs`, tested in `test/imageGen.test.mjs`): one picture from the service the user picked (`imageProvider`): Google (`googleImages.mjs`, the same file as in the core of the other studios; the Interactions API, model `imageGoogleModel`, then `gemini-nano-banana-3`) or the OpenAI Images API (`POST /v1/images/generations`, `b64_json`; the model is `imageModel` of `app-state.json` (the Model field of the dialog), then `STUDIO_IMAGE_MODEL`, then `DEFAULT_MODEL` (`gpt-image-2`; the names change quickly and not every key has every model)), saved by `saveAssets` as `assets/<stem>.png` like a downloaded one. The tool is always registered (Claude gets it in-process, Codex over the HTTP MCP server); when the feature is off or has no key it only returns a sentence that tells the agent what to do (SVG, placeholder). `createImageGenerator` keeps two guards against cost: at most `MAX_PER_RUN` (4) pictures per message of the user (`reset()` is called in `chat:send`) and an index `.studio/generated-images.json` (hash of prompt, size, quality, transparency and model → asset path) so the same description is not paid twice while its file exists. The renderer side is `imageGenDialog.js` (Settings > Integrations > Picture generation), the switch is `imageGen` in `app-state.json`, the key is handled by `createKeyStore` (see [security](12-security.md)).
