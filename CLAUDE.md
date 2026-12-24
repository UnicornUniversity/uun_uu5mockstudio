# uu5Mock Studio

@../uun_uustudio/docs/STUDIO_RULES.md

Pravidla rodiny výše platí s odchylkami uvedenými níže. Mock Studio je nejstarší člen rodiny a od ostatních se technicky liší.

- **Vzor vzhledu celé rodiny:** glass, dialogy, About, tlačítko chatu, pruh aktualizace, nápověda. Změna vzhledu tady se kopíruje do `../uun_uustudio/uun_uustudio_uig01/css/mockstudio-*.css`, odkud ji přeberou CourseKit a BookKit. Ověř, že je tam nic nerozbije (jejich úpravy jsou ve vlastních `styles.css`).
- **Na `@uun/uustudio-core` ani `-ui` nezávisí.** Moduly se stejným jménem (`plus4uAuth`, `selfUpdate`, `claudeEnv`, `rules`, `imageGen`, …) jsou předci verzí v core. Opravu chyby v jednom z nich zkontroluj i v core a naopak.
- **Aplikace:** `uun_uu5mockstudio_desktopg01`.
- **Remotes:** `origin` = uuCodebase, `github` = veřejný. Vývojové větve jsou `sprint` a `release/x.y.z`. Veřejné vydání: `scripts/publish-github.mjs`.
- **Vývojářská příručka:** `uun_uu5mockstudio_desktopg01/docs/dev/01..15`. Uživatelská nápověda je v `docs/user/*.md` a je přibalená k aplikaci. Release notes: `docs/release-notes/<ver>.md`. Postup vydání popisuje `docs/RELEASING.md`.

## Odchylky od rodiny

- **Okno je plain ES moduly bez Reactu a bez bundleru** (`src/renderer/*.js`, `index.html` s CSP). Dialogy se skládají z template stringu a ukazují a skrývají se atributem `hidden` (`[hidden]{display:none!important}`). Hlavička dialogu pochází z `dialogChrome.js`.
- **UI je jen anglicky**, bez `t()`. Texty jsou krátké anglické věty, tlačítka mají jednoslovné popisky a titulek obsahuje zkratku v závorce („Close (Esc)“).
- **IPC:** `main.mjs` registruje kanály přímo `ipcMain.handle(...)` a každý handler obaluje `guard()`, který vrací `{ error }`. Okno tedy kontroluje `r.error`, nečeká výjimku. Preload vystavuje `window.studio` po jedné funkci na kanál. Soulad modulů, id v `index.html` a preloadu hlídá `test/rendererWiring.test.mjs`.
- **Agent:** `claudeService.mjs` volá `query()` s presetem `claude_code` a připojeným promptem. MCP server je `studio-browser` (`studioBrowserMcp.mjs`, `sitemapMcp.mjs`). Pravidla zapisuje agent sám přímo do `BUSINESS_RULES.md` (`R-nnn`, odvozená končí „(assumed)“) a `GLOBAL_RULES.md` (`G-nnn`). Kontrola po požadavku (`turnCheck`) zatím **neexistuje**. Pokud ji přidáš, převezmi ji z CourseKitu nebo BookKitu.
- **Data:** projekt je složka s `<screen>.html` a Markdown soubory, které jsou jediným zdrojem pravdy. Aplikace přepisuje jen řádky, které mění. Stav je v `.studio/state.json`.
- **Aktualizace:** primárně `githubUpdates` + `selfUpdate` (zip). `electron-updater` se zapne jen při buildu s `UU5STUDIO_UPDATE_URL`.
- **Commit vydání:** `Version X.Y.Z: …`.

## Příkazy (ve složce aplikace)

```bash
npm test          # node --test
npm start         # electron . (bez buildu okna)
npm run dist:mac  # build-native --strict + dmg + zip
```

UI se ověřuje samostatnou instancí přes CDP (`scripts/cdp-*.mjs`, `STUDIO_PROJECTS_DIR`, `STUDIO_NO_TOUR=1`). `scripts/e2e-chat.mjs` a `spike-*` stojí tokeny, spouštěj je jen záměrně.
