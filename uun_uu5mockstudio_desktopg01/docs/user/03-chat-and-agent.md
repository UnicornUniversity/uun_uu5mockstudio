# 3. The chat and the agent

The panel has two tabs: **Agent** (the chat, with the Agent / Plan switch) and **Components** (a browser of the library components: search, filter by library, description, a **live preview** of the component (for the components of Uu5Elements and Uu5Forms that have ready-made code; drag its lower edge to make it taller) and props; **Add to message** puts `@Name` into the message and returns to Agent; **drag a component onto a screen** to add it there: a blue line shows that it goes before or after a component, a blue frame that it goes inside; Esc cancels, the toast has Undo). The app has ready-made code for the common components (Text, Block, Button, Tabs, form fields …) and builds it from the documentation for most of the others; when it cannot (a component that needs data, a library the screen does not use yet, a place the file does not allow) the message says why and **Ask the agent** gives the drop to the agent). The tab is remembered.

The chat is where you tell Claude what to build or change. It is a docked column on the left, or a floating window (**Chat → Floating / Docked Chat, ⇧⌘L**) that can be dragged, resized from every edge and minimized with the **_** button into a round chat bubble (a click on the bubble opens it, a drag moves it).


## Tokens of a request

Under every answer of the agent (also under a plan card) a small grey line shows how many **tokens** the request used, for example `17.3k tokens`. It is the new input plus the output, summed over all models the request used. (Claude Code counts cumulatively over a conversation, so the app subtracts the previous result; the first request measured in an older conversation can only show the total so far, marked “so far”.) Point at it for the details: input and output, how much was read from and written to the cache (reading from the cache is cheap and repeats with every message, so it is not in the number), and the tokens per model. The lines are part of the conversation, so they are kept with it and disappear when you delete it. A stopped request shows none.


## Spending fewer tokens

Every step of the agent reads the **whole conversation** again, so a long conversation makes every later step dear. What helps, and what the app does about it:

- **Context.** The line under an answer ends with `context 439k`: how big the conversation is now. From about 200k tokens a bar above the message field suggests a **New conversation**: the screens, rules and notes stay in the project, so little is lost; the new message field already holds a start (the screens and your last request). **✕** hides the bar until the conversation grows by another 200k.
- **Eco** (the leaf next to the model, turn it on and off): the agent thinks less, makes the smallest change that does what you ask, checks once and answers in two or three sentences. Good for small changes; turn it off for a big design.
- **Effort** (the bars next to the model): how hard the model thinks: **Low**, **Medium**, **High**, **Extra high** or **Max** (only the levels the model has). A higher level tends to be more careful, but slower, and uses more tokens. **Default** leaves it to the settings of Claude Code or Codex. The choice is remembered for each model; with **Eco** on it is always **Low**. The simple view hides the bars together with the model.
- **The agent works economically by default**: it writes a screen in one go (or a few large edits) instead of dozens of tiny ones, reloads and checks once per batch, reads big files in parts, takes a screenshot only when the question is visual, and the screenshots it gets are small (900 px, JPEG).

## The message field

One rounded box: your text, a strip of tools under it, and the round send button.

| Control | What it does |
| --- | --- |
| frame with a pointer | **Annotate**: click a component of a screen or a page of the sitemap and write what should change there, or link it in your text as `[#1]` (see below; also **A**) |
| paperclip | **Attach an image**: a screenshot or a sketch (you can also paste with ⌘V or drop it) |
| cube | **Components from the libraries**: search the uu5 libraries and add a component to the message (the same browser is the **Components** tab at the top of the panel) |
| round arrow | Send. While the agent works **Stop** is there; once you write a message, Send is next to it and puts the message into the queue. |

**A picture for the design itself** (a logo, a specific photo): every attached image starts as a *Reference* (the agent only looks at it). Click the label on its thumbnail to switch it to *In design*: the app then saves the picture in the project's `assets` folder and the agent places it into the screen as it is (`assets/logo.png`), without redrawing or copying it. The pictures travel in the ZIP export (`mockups/assets`); a single exported HTML file does not contain them. A logo can also be an **SVG**: it is only accepted as *In design*, is saved unchanged, and is refused when it contains script or an external reference.

**Links**: paste or type any web address (a page of a uuBookKit book, a document of uuManagementKit, or any other http/https page) and a card appears (a typed address once you go on with a space or a new line, or leave the field) next to the attached images: the app opens the page, keeps its text and a picture in the project, and the agent reads both when you send. Click the card for the large picture; **Load with my access…** opens the page in a window where you can sign in and show the page the way it should look. A page that cannot be opened shows the reason and does not stop the message.

Under the box: the **mode** (Agent or Plan) on the left and the **model** on the right (Default is the model configured in your Claude Code). Enter sends, Shift+Enter makes a new line.

**You can send another message while it works.** Write it and press **Enter**: it joins the queue above the message field and the agent takes it once it is done with its current work. Messages go one by one in the order you sent them; the pencil puts a waiting message back into the field to edit, the cross removes it. A message does not reach into the work in progress; to make the agent stop at once, use **Stop**. After a stop, after an error, or while a proposed plan waits for you, the queue waits and you start it with **Continue**.

**The suggested next step.** When the agent has finished, the empty message field shows in grey what you would most likely ask next (for example *Add the detail of a room and link it from the table*). **Tab** (or →) puts it into the field, where you can change it and send it with Enter; just start typing to write something else. The suggestion disappears once you send a message, and each conversation keeps its own.

## Agent and Plan

- **Agent** (the default): Claude builds and changes screens right away.
- **Plan**: Claude only prepares a plan and **cannot write any file** (the file tools are taken away from it while it plans). See [Plan mode](04-plan-mode.md). When a plan waits for approval and the message field is empty, the send button reads **Build plan**.

The mode is chosen in the menu next to the model, and **Build** on a plan switches back to Agent.

## Mentioning things with `@`

Type `@` and a few letters:

- **another screen** of the project (`@room-list`): Claude opens it and uses it as a template;
- **a file of the linked git repository** (`@repo/…`, see [project memory](07-project-memory.md#linked-git-repository));
- **a component of the uu5 libraries** (`@Uu5Elements.Block`, `@Uu5Forms.FormText`): Claude gets the description of the component, its props and the reference file. Only components known to the documentation of the `uu5-development` and `uu5bricks` plugins are suggested; the cube button opens a browser of them with the props, defaults (long defaults are one clipped line; click to read all) and a link to the online documentation.

## Annotating screens and the sitemap

**Annotate** (the frame with a pointer in the message field, on the bar over a selected screen and on the toolbar of the sitemap, or the **A** key) is the quickest way to say *what should change where*. Click a component in the preview, or a page in the sitemap: a small window opens right next to it, write what should change and press **Enter** (Shift + Enter breaks the line, Esc cancels). The place gets an orange **number**, and a chip with the number, your note and (for a component) a small picture appears above the field. **With nothing written, Enter (the button says Link) only links the place in your text**: a link such as `[#1]` is put into your text at the cursor, so you can write *"move `[#1]` under `[#2]`"* or *"make `[#3]` look like `[#4]`"*; deleting the link from the text removes it. In the sitemap this works for several selected pages too: each gets its own link. A link can become an annotation later: click the place and the link in its list, and write a note. **⌘ / Ctrl + click** takes just the clicked copy of a component repeated by `.map` (one tile of a list). Annotate as many places as you need (up to 12), on several screens and in the map. **One place can have several notes**: click it again and its window lists the notes it has (click one to edit it) above a field for another note, which gets its own number (the frame then shows e.g. **1,2**). **✕** next to a note in that list removes it (the window stays open with the others). A click on a chip opens its note again; **Delete** in the window (or emptying the note) removes the annotation, and so does **✕** on the chip. The numbers are on the screens only in the Annotate mode (the chips keep the annotations in the other modes). **Esc** leaves the mode.

Then **Send**: with nothing written, the message is "Apply the annotations." Claude receives every annotated place with your note: a component with its exact source and a **picture of it** as it looks now, a page of the sitemap with its place in the map. Annotations of the sitemap are answered as a **plan** with the revised map: it changes only when you approve it. The annotations are part of this one message: after sending they leave the screens and the map and stay listed under your message in the chat. The annotations of one message are on one map (the sitemap of the project, or the map of one plan).

## The Edit mode

Components marked in the Edit mode can be sent to the chat too: **Use in chat** in its panel (or **Mention component in chat** in the right-click menu) links them in your text as `[#n]`, like Annotate without a note. Claude receives the exact source of each component (and, for an item of a list such as a button of an `ActionGroup`, the item as it is written in the file).

In the Edit mode you can also **drag a component to another place of the same screen**: press it and move the pointer; a blue line (before / after) or a blue frame (inside) shows where it will land, red means it cannot go there. Let go to move it in the file; the message has **Undo**, Esc cancels. Places the file does not allow (inside a condition or a list, into another component of the file) are refused with a reason; ask the agent for those.

The inspector is the **Edit mode** (the frame with a pencil on the bar over a screen, or **I**): the screen does not react to its own clicks, the frame says "editing". Click marks a component (Shift-click more), **drag** moves it, **Delete** or Backspace removes the marked ones (or **Delete component** in the panel), **⌘D** copies them (or **Duplicate component**), a **double click on a text** edits it in place (Enter saves, Esc drops; where the text is written in the file is found by what it says, so a text shared through a constant changes everywhere), **⌘Z** undoes, **Esc** first unmarks and then leaves the mode. The Edit mode opens the **Components** tab, so you can drag a component from it onto the screen (and the tab you had comes back when you leave). **Lists of objects** (the actions of an action list, an `itemList`) work the same way: click an item to mark it, **drag** it to another place of its list, **Delete** or **⌘D** removes or copies it, and **Add item after this one** in the panel adds a ready action (or a copy of the item when the list is not made of actions). The component or item you added, moved or copied is marked again once the screen is rendered. The message has **Undo**; a component in a condition or a list is refused with a reason and can be given to the agent.

## What Claude does while it works

The chat shows the steps (reading, writing, checking in the browser). Claude checks every screen it writes: it reloads the page, reads the console and takes a screenshot, and fixes errors (up to three times). A screen can be edited by you at the same time: the preview reloads on every change of the file.

## Several conversations

**Chat history** (the clock icon) lists the conversations of the project; **New chat** (⇧⌘N) starts another one without losing the previous. Each conversation keeps its own Claude session.

## Business rules written by the agent

Claude records business rules by itself: the ones you state, and the ones a screen it builds implements (who may do what, conditions of a change of state, validations, what is shown by role or state). Rules it worked out itself end with `(assumed)` so you can confirm or correct them. It says in one line which rules it recorded. See [project memory](07-project-memory.md#business-rules).

## Pictures from the web

Ask the agent to use a picture from a web page or a Plus4U document ("download the photos of the graduates from https://… and use them in the design"). It lists the pictures of the page (`web_images`), saves the ones you asked for into the `assets` folder of the project (`download_asset`) and puts `assets/<name>.jpg` into the screen.

- **A web page** is opened by the app as you would see it, so pictures that a script draws are found too. When you paste the link, the snapshot of the page lists its pictures as well.
- **A page behind a sign-in:** use **Load with my access…** in the preview of the card or in the picker of pages. A uuApp of Plus4U loads with your Plus4U sign-in from the account button (made in your browser), so there is nothing to type; another site you sign in to once in the window of the app. The pictures are then listed and downloaded with that sign-in.
- **A Plus4U document** (a uuBookKit page, a uuManagementKit document): the app downloads its pictures when it reads the document; the agent copies the ones the design needs into `assets` (`document_picture`).

Only http(s) addresses on the internet work (never your own machine or network), only PNG, JPEG, GIF, WebP or SVG up to 10 MB. The app scrolls through the page once, so pictures that load on the way down are found; a picture the page keeps only in memory (it has no address) is saved by the app and the agent copies it into `assets`. A picture that shows only after a click (a later slide of a carousel, a tab) may be missing: then attach it to the message as "to use in the design". The pictures go into the Project ZIP and into the files of a uu5String (see Export and share).

## Generated pictures

The agent can also **create** a picture for a design (a hero image, an illustration, a background) with an image model of OpenAI or Google (Nano Banana) and save it into the `assets` folder like a downloaded one. It is off until you turn it on: **Settings → Integrations → Picture generation**, switch it on, pick the **Service** and enter its API key:

- **OpenAI**: an **OpenAI API key** from platform.openai.com (a ChatGPT or Codex sign-in is not an API key).
- **Google (Nano Banana)**: a **Gemini API key** from Google AI Studio. Google has no free tier for images, so the account needs billing turned on.

The app stores the keys encrypted by your operating system and never shows them again. Each service keeps its own key and model, so switching loses nothing. The **Model** field is empty by default (the app then uses `gpt-image-2` or `gemini-nano-banana-3`, the Google model that can draw a transparent background); if OpenAI answers that the model does not exist, your key does not have it, so type the name of a model your OpenAI account offers (for example `gpt-image-1.5`).

- **What leaves your computer:** the description of the picture goes to the service you picked. Each picture is billed to the account of the key (cents per picture).
- **Limits:** at most 4 pictures for one message, and the same description is not paid twice. The agent uses SVG, the icon set or a placeholder for icons and simple graphics.
- Ask for it in words: "add a hero illustration of a mountain village to the home page". The picture goes into the Project ZIP with the other assets; a single exported HTML file does not contain it.
