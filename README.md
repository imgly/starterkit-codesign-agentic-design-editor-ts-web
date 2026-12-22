# Agentic Design Editor: a design agent in CE.SDK's editor

Agentic Design Editor is CE.SDK's design editor with a chat beside it. **CE.SDK** is IMG.LY's design engine and editor. A person
describes a design in the chat, and a CoDesign design agent builds it on the canvas they are looking at. Every change
the agent makes appears as it makes it, and every change the person makes by hand is what the agent sees next.

Use it as a starting point: copy the repo, keep what fits your product, replace the rest.

> **Preview.** This kit uses `@imgly/codesign-sdk/browser` (the agent working on the editor's own engine), a preview
> API that may still change between releases. `package.json` pins the exact SDK version the kit was tested with.
> Expect small code changes when you move to a newer one.

## What you need

- Node.js 22.9 or newer, and a desktop browser (the page is tested in desktop Chrome).
- A **CoDesign license key**: the only key you need. It pays for model calls, generated images and exports, and the
  backend gets the editor's license with it. [Contact sales](https://img.ly/forms/contact-sales/) to get a CoDesign
  license key. It goes in `IMGLY_GATEWAY_API_KEY` in `.env`. Only the backend reads it; the page never sees it.

## Run it

```sh
npm install
cp .env.template .env      # then fill in IMGLY_GATEWAY_API_KEY
npm run dev                # http://localhost:5199
```

With pnpm: `pnpm install` and `pnpm dev`.

npm 11 may say it skipped install scripts; the kit does not need them.

`npm run dev` starts the page and the **backend** on one origin. The backend is your server: it holds the CoDesign
license key and adds it to what the page sends to IMG.LY. The editor asks it for a short-lived license
(`/metering/grant`), so the page carries no key. In development it signs every request in as one local person
(`dev`, or `DEV_USER`).

Other scripts: `npm run check` (type-check), `npm run build` and `npm run build:server` (see **Deploy it**),
`npm run build:site` (the page and the server: `build`, then `build:server`), `npm run preview` (the built page with
the backend, on your machine).

## What you should see

The editor is on the right, the chat on the left. Try a prompt such as "An A3 poster for a summer party at the beach,
8 pm". The agent may ask a question or two first. The first design takes about one to three minutes on the default model, CoDesign Fast; Claude Sonnet is faster.

Under each reply, a line shows the model, its tokens, the estimated cost and the time. Pick the model in the chat box,
next to the style picker.

Every message spends credits on your CoDesign license key. So does every export from the File menu.

**New design** starts a new design; the current one stays under **Your designs**. Your designs lists the designs kept
in this browser and opens one with its chat. They are kept per CE.SDK version: after an editor upgrade, older ones are
not listed.

## Make it yours

### Styles

A **style** is a folder in `skills/` that the agent reads: a `SKILL.md` with the style's rules, and any files it needs.
The person picks one in the chat's style picker, and while it is picked, every message carries its rules. The kit ships
one style as an example:

- **Photobook** (`skills/photobook/`): a square photobook of the person's own photos, in chapters by their dates and
  places, with a map page when the photos carry GPS, and an index of every photo. Every word on a page comes from a
  photo or from what the person wrote. The first photobook with a map, or the first `npm run build`, downloads
  about 13 MB of public-domain map data (Natural Earth) into `.cache/`; later runs reuse it.

To add your own, create a folder under `skills/` with a `SKILL.md` that starts with a `name` and a `description`. It
appears in the picker; no code changes. Keep the rules short, since they go with every message. `skills/README.md`
describes the format.

### Sign-in

Replace `userOf` in `server/sign-in.ts`, for example by reading your session cookie. As shipped it signs nobody in, so
every route answers 401, unless `DEV_USER` is set, which signs everybody in as that one person.

With `DEV_USER` set, `npm start` listens only on this machine's own address (`127.0.0.1`, `localhost`, `::1`).
`npm run dev -- --host` refuses to start, because the dev server always sets `DEV_USER` (`dev` when empty).

Never use `DEV_USER` behind a proxy. A proxy that adds `Forwarded` or `X-Forwarded-For` is detected. A proxy that adds
neither makes every visitor `DEV_USER`.

### Limits

`allow` in `server/quota.ts` is asked before each model call, image and export. As shipped it allows everything. Count
them per person there, and refuse past your limit.

### Isolation: where the agent's code runs

The agent edits a design by writing short JavaScript programs against the engine. The page picks where they run with
`?isolation=` (`isolationFrom` in `src/isolation.ts`, called from `src/main.ts`):

- **`none`** (the kit's default): on the page itself. The code reaches everything the page can: its DOM, its storage,
  and every endpoint on the page's origin with the person's cookies. An endless loop freezes the tab.
- **`worker`**: in a Worker on the page's origin. It protects the page's DOM and keeps the tab responsive; the code is
  stopped after 30 seconds of its own time. It does not protect the origin's cookies, IndexedDB or Cache Storage: the
  code can still call your origin with the person's cookies and read or write that storage.
- **`standard`**: in a sandboxed frame that reaches only the design: no page data, storage, cookies or network.

To keep a level as the minimum whatever `?isolation=` says, set `VITE_AGENTIC_DESIGN_EDITOR_ISOLATION` (`worker` or
`standard`) when you build. Use `standard` when your page's origin serves endpoints that act on the person's cookies, such as your backend after
you add a sign-in. A prompt can come from an uploaded image or text, not only from the person.

### Storage

Designs, chats and uploaded files stay in the person's browser (IndexedDB and Cache Storage). Keep them on your
servers if they must follow the person to another device.

## How it works

```text
 the person's browser                         your server                    IMG.LY
┌────────────────────────────────┐          ┌──────────────────┐          ┌──────────────────┐
│ the page                       │          │ the backend      │          │                  │
│  CE.SDK editor ◄── the agent   │ /gateway │  holds the       │  + key   │ AI gateway       │
│  (the executor)    loop + chat ├─────────►│  CoDesign key,   ├─────────►│ (models, images) │
│                                │/metering │  checks sign-in  │          │                  │
│  designs: IndexedDB            ├─────────►│  and limits      ├─────────►│ metering         │
└────────────────────────────────┘          └──────────────────┘          │ (export charges) │
                                                                          └──────────────────┘
```

The **CoDesign SDK** (`@imgly/codesign-sdk`) gives an AI model the tools to read, change, preview and export designs.
A **design** is a CE.SDK scene. The **executor** is where those tools run a CE.SDK engine: in this kit, the editor's
own engine, in the page. The agent loop, its tools and the executor all run in the page. The page never holds the
CoDesign license key: it sends everything that spends to the backend, on its own origin.

### Read these files first

`src/session.ts` makes the agent's tools. The executor is the editor's own engine, so what the agent changes is what
the person sees:

```ts
const executor = browserExecutor({
  engine: cesdk.engine, // the editor's engine: the agent edits the canvas
  // every export is charged through your backend
  metering: {
    baseURL: session.meteringBaseURL,
    bearer: session.getToken
  },
  isolation: edits.isolation // 'none', 'worker' or 'standard', from ?isolation=
});
const codesign = prepareCoDesign({
  conversation: 'agentic-design-editor',
  executors: executor,
  plugins: [],
  // model calls and generated images, through your backend
  gateway: {
    baseURL: session.gatewayBaseURL,
    bearer: session.getToken
  }
});
```

`session` comes from `startSession()` (`shared/src/page/session.ts`): as shipped, this origin's `/gateway` and
`/metering` routes, with a placeholder bearer that your backend replaces with the key. To send your users' own
tokens, return them from its `getToken`.

`src/main.ts` creates the agent with those tools and runs each turn (`createDesignAgent` is in
`shared/src/runner/agent.ts`):

```ts
const agent = createDesignAgent({
  tools: design.codesign.tools,
  instructions: `${prefix(unit)}\n\n${design.codesign.instructions}`, // the kit's own lines first
  gatewayBaseURL: session.gatewayBaseURL,
  model,
  getApiKey: session.getToken,
  onEvent // tool calls, results and replies, for the chat
});

await agent.prompt(text, model); // one turn
engine.editor.addUndoStep(); // the whole turn is one step of the editor's Undo
```

The kit keeps this string in `PROXY_BEARER` (`shared/src/config.ts`).

`@imgly/codesign-sdk/browser` is a preview API: it may change between releases.

The kit's backend knows the person from the sign-in cookie, so the string can be anything. If your sign-in uses
tokens, return the person's session token instead, and check it in `userOf` (`server/sign-in.ts`): the backend asks
`userOf` before it adds the key.

| Piece                          | Here                                                                                 | In your product                                   |
| ------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------- |
| The editor and the chat        | `index.html`, `src/` (`main.ts` starts both)                                         | your page, your chat, your editor configuration   |
| The tools and the executor     | `src/session.ts`, on the editor's own engine                                         | the same                                          |
| The agent loop                 | `src/main.ts`, with `shared/src/runner/agent.ts`                                     | your agent loop, or the same                      |
| Shared page code               | `shared/`, which `src/` imports: the agent, the editor's license, the backend's URLs | keep it, or fold it into your code                |
| The styles                     | `skills/` (one folder per style, see `skills/README.md`)                             | your brand's rules                                |
| Designs, chats, uploaded files | the browser's IndexedDB and Cache Storage                                            | your storage, if designs must follow the person   |
| The backend                    | `server/`: the dev server in development, `npm start` live                           | your server, or any platform that answers `fetch` |
| Who is signed in               | `server/sign-in.ts`: `DEV_USER` only                                                 | your sign-in                                      |
| Limits per person              | `server/quota.ts`: everything allowed                                                | your limits                                       |

The backend's routes:

| Route                                                                        | What the backend does                                                       |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `/gateway/v1/chat/completions`                                               | the agent's model calls, to IMG.LY's AI gateway with the key                |
| `/gateway/v1/responses`, `/gateway/v1/uploads`                               | generated images, and the images a generation starts from                   |
| `/gateway/v1/models`, `/gateway/v1/models/schema`, `/gateway/v1/responses/…` | the image model catalogue, and a generation's result                        |
| `/metering/grant`                                                            | the editor's license for the signed-in person: short-lived, without the key |
| `/metering/exports/claim`, `confirm`, `cancel`                               | each export's charge, to IMG.LY with the key, before the file is handed out |

`server/backend.ts` is a plain `fetch` handler (`Request` in, `Response` out), so it runs on Node (`server/serve.ts`)
and on any platform that takes one.

## What it costs

- **Model calls and generated images** are paid in IMG.LY AI credits on the CoDesign license key, through IMG.LY's AI
  gateway. The chat shows each reply's cost at list price (`est. $0.20`), and the design card its total. That is an
  estimate; your bill is what IMG.LY charges.
- **Exports** are charged to the same key. The File menu offers PNG, PDF and the design's `.imgly` file. Every image
  and PDF is charged, from the agent or the File menu. The executor asks your backend to claim each file before it
  hands it out, and confirms it after.
- **Free:** the `.imgly` file, editing and previews. Save (Mod+S) and Mod+Shift+S also go through CoDesign and make the
  `.imgly` file, so they are free.
- **Your balance** is in your IMG.LY dashboard, where you sign in with your IMG.LY account. For prices,
  [contact sales](https://img.ly/forms/contact-sales/).

`src/editor-exports.ts` makes the editor's exports through `codesign.export`, the same path as the agent's. Register
it after your editor plugins, or the plugins' own export actions replace it. It ignores export options such as print
marks, target size or image quality. If you add your own export buttons, call `codesign.export(...)`:
`engine.block.export` and `cesdk.utils.export` are not charged.

## Deploy it

First replace the sign-in (see **Sign-in**) and leave `DEV_USER` empty. Without a sign-in, every route answers 401.
With `DEV_USER` set, `npm start` refuses any address but this machine's.

On the server, install the packages, build the page, and start it. `npm start` loads its packages from `node_modules`, so keep them there:

```sh
npm install
VITE_CESDK_LICENSE= VITE_BILLING_PROXY_URL=/metering npm run build
npm run build:server
IMGLY_GATEWAY_API_KEY=… HOST=0.0.0.0 PORT=8080 npm start
```

`npm start` serves `dist/` and the backend's routes on one origin, and reads `.env` when there is one.

- **Serve it over HTTPS.** The executor sends export charges only to an `https:` backend (`http:` only on `localhost`
  or `127.0.0.1`).
- **Origin check.** When a request carries an `Origin` header, the backend answers only if that origin is on its own
  host. When `ALLOWED_ORIGINS` is set, only the origins it lists pass. Set it when a proxy in front of the backend
  changes the host (for example `https://design.example.com`).
- **Your domain.** Tell IMG.LY the domains your site runs on when you get the key.

| Variable                 | Read by          | Value                                                                   |
| ------------------------ | ---------------- | ----------------------------------------------------------------------- |
| `VITE_BILLING_PROXY_URL` | the page's build | `/metering` (the default): the editor gets its license from the backend |
| `VITE_CESDK_LICENSE`     | the page's build | empty (fallback only, see **Troubleshooting**)                          |
| `IMGLY_GATEWAY_API_KEY`  | the backend      | the CoDesign license key                                                |
| `HOST`, `PORT`           | `npm start`      | the address to listen on (default `127.0.0.1` and `8080`)               |
| `ALLOWED_ORIGINS`        | the backend      | your site's origins, comma-separated, when a proxy changes the host     |
| `SITE_DIR`               | `npm start`      | the page's build (default `dist`)                                       |
| `DEV_USER`               | the backend      | empty live (see **Sign-in**)                                            |

## Troubleshooting

- **"No CE.SDK license: set VITE_CESDK_LICENSE in .env and restart the page’s dev server."** `VITE_BILLING_PROXY_URL`
  is empty. Set it to `/metering` in `.env`, then restart `npm run dev`.
- **The editor does not start, and `/metering/grant` answers 502 "The license was not accepted."** IMG.LY did not
  accept the CoDesign key. Ask IMG.LY to check the key. As a fallback while you
  develop, empty `VITE_BILLING_PROXY_URL` and put a CE.SDK license key in `VITE_CESDK_LICENSE` (a 30-day trial key
  from the [IMG.LY dashboard](https://img.ly/dashboard) works). The page's build then carries that key, so anyone who
  opens the page can read it.
- **403 "This server has no CoDesign license key."** Set `IMGLY_GATEWAY_API_KEY` in `.env` or in the server's
  environment, then restart.
- **401 "Sign in first."** after you emptied `DEV_USER`: your `userOf` in `server/sign-in.ts` does not know the person
  yet. Sign in, or check that your sign-in cookie reaches the backend.
- **500 "This license cannot be handed to a browser."** from `/metering/grant`: the editor's license would carry your
  CoDesign key, so the backend refuses it. Ask IMG.LY to check the key.

## License

IMG.LY's license, the same as the CoDesign SDK's: see `LICENSE.md`.
