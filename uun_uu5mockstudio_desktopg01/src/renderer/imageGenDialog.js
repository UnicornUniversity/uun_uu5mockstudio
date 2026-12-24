/**
 * Settings > Integrations > Picture generation: the switch for the agent's generate_image tool, the service (OpenAI or Google) and its API key.
 * The key is typed here once; the app keeps it encrypted by the operating system and never shows it again (only
 * "a key is stored"). With the switch off the agent is told so and uses SVG or placeholders.
 */
import { addDialogClose } from "./dialogChrome.js";

/** What the dialog says about each service (as the dialog of the other studios, SetupDialogs.jsx of the ui). */
const SERVICES = {
  openai: { name: "OpenAI", key: "OpenAI API key", keyHint: "sk-…", where: "Create the key at platform.openai.com. A ChatGPT or Codex sign-in is not a key." },
  google: { name: "Google (Nano Banana)", key: "Gemini API key", keyHint: "AIza…", where: "Create the key in Google AI Studio. Images have no free tier: the account needs billing turned on." },
};

export function createImageGenDialog({ toast }) {
  const box = document.createElement("div");
  box.id = "imgenbox"; box.hidden = true;
  box.innerHTML = `<div class="card" role="dialog" aria-modal="true" aria-labelledby="ig-title">
    <h2 id="ig-title">Picture generation</h2>
    <p class="ig-text">The agent can create a picture for a design (a hero image, an illustration, a background) with an image model and save it into the <b>assets</b> folder of the project. It is for pictures only; icons and simple graphics are drawn without it.</p>
    <p class="ig-warn"><b>What leaves your computer:</b> the description of the picture the agent writes goes to <span id="ig-to"></span>. Every picture is paid by the account of the key (cents per picture); at most 4 pictures are made for one message and the same description is never paid twice.</p>
    <label class="ig-switch"><input type="checkbox" id="ig-on"> Allow the agent to generate pictures</label>
    <label class="ig-field">Service<select id="ig-provider">${Object.entries(SERVICES).map(([id, x]) => `<option value="${id}">${x.name}</option>`).join("")}</select></label>
    <label class="ig-field"><span id="ig-keyname"></span><input type="password" id="ig-key" autocomplete="off" spellcheck="false" ></label>
    <p class="ig-hint" id="ig-where"></p>
    <label class="ig-field">Model<input type="text" id="ig-model" autocomplete="off" spellcheck="false" list="ig-models"><datalist id="ig-models"></datalist></label>
    <p class="ig-hint" id="ig-hint"></p>
    <p class="ig-state" id="ig-state" role="status"></p>
    <div class="row"><button type="button" id="ig-clear">Remove stored key</button><span class="grow"></span><button type="button" id="ig-save" class="primary">Save</button></div></div>`;
  document.body.append(box);
  const q = (s) => box.querySelector(s);
  let state = null, keys = {}, models = {}; // what was typed, by service: switching the service does not lose it
  const close = () => { q("#ig-key").value = ""; keys = {}; box.hidden = true; };
  addDialogClose(q(".card"), close);
  box.addEventListener("mousedown", (e) => { if (e.target === box) close(); });
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });

  /** The fields of the picked service. */
  function showProvider() {
    const id = q("#ig-provider").value, p = state.providers.find((x) => x.id === id), about = SERVICES[id];
    q("#ig-to").textContent = about.name; q("#ig-keyname").textContent = about.key; q("#ig-where").textContent = about.where;
    q("#ig-clear").hidden = p.source !== "app";
    q("#ig-key").value = keys[id] ?? ""; q("#ig-key").disabled = !p.canStore;
    q("#ig-key").placeholder = p.source === "app" ? "A key is stored (type a new one to replace it)" : about.keyHint;
    q("#ig-model").value = models[id] ?? ""; q("#ig-model").placeholder = p.defaultModel;
    q("#ig-models").replaceChildren(...p.models.map((m) => Object.assign(document.createElement("option"), { value: m })));
    q("#ig-hint").textContent = id === "google"
      ? `Empty means ${p.defaultModel} (Nano Banana 3), the one that can draw a transparent background.`
      : `Empty means ${p.defaultModel}. If OpenAI says the model does not exist, your key does not have it: type another name (the models your key can use are listed in your OpenAI account).`;
    q("#ig-state").textContent = p.source === "env" ? `A key from the ${p.env} environment variable is used.` : p.hasKey ? "" : p.canStore ? "No key yet: the agent cannot generate pictures until you enter one." : `This computer cannot encrypt the key, so it cannot be stored here. Set the ${p.env} environment variable and restart the app.`;
  }
  function show(s) {
    state = s; models = Object.fromEntries(s.providers.map((p) => [p.id, p.model]));
    q("#ig-on").checked = Boolean(s.enabled); q("#ig-provider").value = s.provider;
    showProvider();
  }
  const ask = async (p) => { const r = await p; if (r?.error) { toast(r.error, { err: true }); return null; } return r; };
  q("#ig-provider").onchange = showProvider;
  q("#ig-key").oninput = (e) => { keys[q("#ig-provider").value] = e.target.value; };
  q("#ig-model").oninput = (e) => { models[q("#ig-provider").value] = e.target.value; };

  q("#ig-save").onclick = async () => {
    const r = await ask(window.studio.imageGenSave({ enabled: q("#ig-on").checked, provider: q("#ig-provider").value, keys, models }));
    if (!r) return;
    keys = {}; show(r);
    toast(r.enabled && r.hasKey ? "Picture generation is on." : r.enabled ? "Switched on, but there is no key yet." : "Picture generation is off.");
    if (r.hasKey || !r.enabled) close();
  };
  q("#ig-clear").onclick = async () => {
    const id = q("#ig-provider").value, r = await ask(window.studio.imageGenClearKey(id));
    if (!r) return;
    state = r; keys[id] = ""; showProvider(); // the rest of the form stays as the user has it
    toast("The key was removed.");
  };

  return {
    async open() {
      const r = await ask(window.studio.imageGenStatus());
      if (!r) return;
      keys = {}; show(r);
      box.hidden = false; q(q("#ig-key").disabled ? "#ig-on" : "#ig-key").focus();
    },
    isOpen: () => !box.hidden,
  };
}
