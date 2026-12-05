# 2. Main process modules (`src/main`)

| File | Responsibility |
| --- | --- |
| `templates.mjs` | Templates: parse / validate a template folder, sources (built-in, plugins, mine), merge by id, `applyTemplate`, `templatePrompt`. See [13](13-templates.md). |
| `thumbs.mjs` | Dashboard pictures: the whole canvas (`compositionHtml`: every screen as an iframe at its saved place, scaled to fit) painted in a hidden window by `main.mjs`, cached in `.studio/thumb.jpg` with a signature in `thumb.json`, one at a time. |
| `main.mjs` | Entry point. App state (`app-state.json`), projects root, the static server, the session of the open project, **all IPC handlers**, the file watchers (open project; `GLOBAL_RULES.md`), window and fullscreen, drag of files, theme, glass. Handlers return `{ error }` instead of throwing (`guard`). |
| `preload.cjs` | `window.studio`: one function per IPC channel plus event subscriptions, via `contextBridge`. |
| `webviewPreload.cjs` | Preload of every screen `<webview>`: forwards pinch/wheel and ⌘⇧F to the host, receives the pan mode. |
| `menu.mjs` | The native menu template (`buildMenuTemplate`); items send an action id to the renderer (`menu:action`), which executes it. Testable without Electron. |
| `claudeService.mjs` | `ClaudeService`: one Agent SDK `query()` per message, the system prompt (`studioPrompt`, `memoryPrompt`, `planPrompt`), tool permissions (`toolVerdict`, `disallowedTools`). See [04](04-agent.md). |
| `studioBrowserMcp.mjs` | In-process MCP server `studio-browser`: tools the agent uses to look at the preview (`browser_open`, `browser_reload`, `browser_console`, `browser_snapshot`, `browser_click`, `browser_screenshot`) and `screen_structure`. |
| `mockClick.mjs` | Real mouse click on an element found by text or selector, for `browser_click`. |
| `screenshot.mjs`, `capture.mjs` | Capture of a webview (with a fallback when it is not painted) for the agent and for **Export → Image** (PNG / JPEG / PDF by the chosen extension). |
| `mockServer.mjs` | Static server for the projects folder with in-memory routes and `transformHtml`. |
| `cdnCache.mjs`, `warmup.mjs` | Cache for the Plus4U CDN (network-first or cache-first by URL, offline mode) and the warm-up pages. |
| `jsxSource.mjs` | Babel-based reading and editing of the JSX of a screen: ordinals, props, lists, texts, structure, moves. See [05](05-screen-source.md). |
| `screenHistory.mjs` | Undo / redo steps of the changes the app makes to a screen file. |
| `rules.mjs` | Business rules, global rules, notes, descriptions: reading, appending, parsing; what a deleted screen takes with it. |
| `projects.mjs`, `paths.mjs`, `chats.mjs` | Projects (folders, names, per-project `state.json`), where the projects live, the conversations of a project (several chats, titles, Claude session ids). |
| `repo.mjs` | The linked git repository: validation, files, branches, a read-only snapshot of a branch, **`accessPolicy`** (what the agent may read or write), secret paths. |
| `componentTree.mjs`, `componentUpdate.mjs`, `componentProps.mjs` | Existing components of the linked repository: reading a component as a tree (`asIsTree`), the baseline and reference plans, the agent's tasks and prompts, library deviations; which component each screen shows (`screenBaselines`) and **Update from code** (`treeDelta`, `planUpdate`, `updateBrief`); props read from a repository file and their diff. See [15](15-existing-components.md). |
| `handoffPackage.mjs`, `handoffBranch.mjs`, `handoffLinks.mjs`, `handoffCommand.mjs`, `devTools.mjs` | Hand off for production: the package (`gatherPackage`, `packageFiles`, `screenExceptions`), the feature branch in a temporary worktree, the choices of `.studio/links.json`, BUILD.md / PROMPT.md / `/build-handoff`, and the tools found on this computer (`devTools`, `handoffTabs`). See [15](15-existing-components.md#hand-off-for-production) and [08](08-files-and-state.md). |
| `helpSearch.mjs` | The user guide in the search field of the macOS Help menu: loads the native module `native/helpsearch` (Node-API, Objective-C; `NSUserInterfaceItemSearching`) and gives it the sections of the guide (`helpSearchEntries`); a Help Topic picked there arrives as the menu action `help:open:<file>#<id>` (or `help:search:<words>` for Show All Help Topics). Without the built module nothing happens. |
| `attachments.mjs` | Images attached to a message: file type by magic bytes, saved under `.studio/attachments`. |
| `uu5Docs.mjs` | Index of the component documentation: the wiki of the `uu5-development` plugin and the registry pages of the `uu5bricks` plugin (`parseBricksDoc`); components, props, enums; search, detail, descriptions for prompts. |
| `uuGdsIcons.mjs`, `uuBml.mjs`, `mdiIcons.mjs` | Catalogs of uuGDS, uuBml and Material Design icons (the last two loaded from the network and cached in the app data; MDI = the names of the Plus4U CDN stylesheet 7.0.96 that the mockups load, with aliases and tags of the @mdi/svg metadata). |
| `exporter.mjs`, `mailDraft.mjs` | HTML / ZIP export (with a tiny server script, since uu5 pages need `http://`), and `.eml` drafts for sharing outside macOS. |
| `codebaseAccess.mjs` | Access to uuCodebase for the plugin marketplaces (ported from the shared uu Studio core): the step-by-step check (git, SSH keys, known_hosts, `git ls-remote` of each repository), trusting the server key against the official fingerprint, creating an ed25519 key (with a `Host` block in `~/.ssh/config` when needed, the passphrase into ssh-agent), storing the public key through uuCodebase `publicKey/store` with the Plus4U token. |
| `claudeEnv.mjs`, `prerequisites.mjs`, `pluginUpdates.mjs` | Finding the Claude Code binary and its environment; the checks of the setup dialog (Claude Code, sign-in, plugins); the schedule of plugin update checks. |
| `githubUpdates.mjs`, `selfUpdate.mjs`, `updater.mjs` | Checking GitHub releases; self-installing an update on macOS (download, verify size and SHA-256, check the unpacked app, a script swaps the bundle after quit); `electron-updater` for builds with a feed. |
