# jojo — keep this posting

A browser extension with three jobs, and they are all the same job wearing
different hats: **it is the part of jojo that is not a page.**

1. It saves a job posting into your jojo vault exactly as it reads today.
2. It is how the Job Scout agent reads a job board.
3. It is how jojo reaches a document reader running on your own machine, and how
   it reaches a model provider that sends no CORS headers.

Nothing else in jojo can open a web page, and nothing else can call a server on
`127.0.0.1` from a page served over https.

It exists because a job posting is the one document in a search that belongs to
somebody else. The listing comes down the week after the interview and takes the
requirements with it — the ones you are about to be asked about.

## The toolbar panel

Clicking the jojo icon opens `popup.html`. It does five things, and each is
something about the EXTENSION rather than about a page — which is why they are
here and not in the app:

- **Keep this page** — the capture that used to happen on the click itself.
  Disabled with a reason on a page browsers do not let an extension read
  (`chrome://`, the Web Store, a PDF), rather than offered and then failing.
  It reports what actually happened: a page that could not be kept comes back
  with the reason. It used to answer "Kept." either way — measured on
  `chrome://version` and on a page refused as too big, both of which stored
  nothing.
- **Kept pages** — what is queued, with its address, age and size. **Save** one
  as a single HTML file, delete one, or delete all. Before this the queue was invisible and a page kept by accident could
  only be removed by clearing the extension's storage.
- **Document reader** — the loopback MarkItDown hop, with a switch, the address,
  and a dot that means something: the check is a real MCP `initialize`, because
  markitdown-mcp answers a GET with a 307 and that would make an unreachable
  server look fine.
- **Model providers** — one switch per hosted provider on the allowlist. Switch
  one off and the relay refuses to carry anything to it, naming the provider.
- **Models on my network** — one switch for model servers at a private address
  on your network, reached over http. While it is off the relay also refuses
  any port on this machine that is not a usual model port. The app reaches a
  model on this machine straight from the page, not through the relay, so that
  works either way.

The reader and provider switches default to ON. An extension that arrives
switched off looks broken, and its refusal reads exactly like the bug the relay
exists to fix. **Models on my network defaults to OFF**: the other switches each
reach one named place, and this one lets a page reach any private address it
names, so only the popup can turn it on.

`chrome.action.onClicked` no longer has a listener: Chrome does not fire it for
an action that declares a `default_popup`. The capture path is the same
function, reached from the popup through `jojo:capture-tab`.

The verbs the popup and the save page use are answered only for pages served out of this extension
— the check is the sender's own URL, in `worker/messages.js`. They are more powerful
than the ones the web app gets (`jojo:capture-tab` scripts a tab of its
choosing; `jojo:set-routing` changes what the relays carry) and no page on the
web can reach them, jojo's own included.

## Where the bridge runs

`content_scripts.matches` in `manifest.json` decides, on which origins,
`bridge.js` exists at all. It is the whole of the security boundary — a content
script cannot ask a page to prove who it is — and it is also the most common way
for this extension to look broken.

Two rules, both learned the hard way:

- **Every pattern needs a path.** `https://example.com` is invalid;
  `https://example.com/*` is not. Chrome's response to ONE invalid pattern is to
  drop the entire `content_scripts` block, so the extension installs, reports
  itself healthy, and injects nothing anywhere. The only symptom is the app
  saying "the jojo browser extension did not answer".
- **The deployed origin has to be listed.** It is
  `https://shaswata09.github.io/jojo/*`. Without it the hosted app cannot reach
  a reader or a model on your own machine at all — an `https://` page may not
  fetch `http://127.0.0.1`, and relaying that hop is the reason this extension
  exists. A fork served from somewhere else sets `JOJO_APP_ORIGIN` when packing:

  ```
  JOJO_APP_ORIGIN=https://you.github.io/jojo npm -w web run pack-extension
  ```

The dev entries are written out one port at a time rather than as a single
wildcard. A wildcard handed this bridge to every page on every local server —
any second dev server could have taken the capture queue.

**The dev entries are for the unpacked development build only.** They are
Vite's default ports, which every other local project uses too, so the zip the
app offers in Settings leaves them out: a page on `localhost:5173` could
otherwise have the extension open a site in your signed-in browser and read the
page back. `npm run dev` packs with `--dev` (as does the dev server when it
repacks), which keeps them; any other pack ships the deployed origin and
`JOJO_APP_ORIGIN` only. `scripts/extension-origins.mjs` holds the rule.

**The hosted app shares its origin.** GitHub Pages serves every project site of
an account from one origin — `https://shaswata09.github.io` — and browsers keep
storage per origin, not per path. Any page published under that account (the
owner's personal site at `/` included) can read jojo's localStorage (model API
keys, the MCP link token), its IndexedDB (every record and document), and can
script a `/jojo/` window it opens, whose messages pass this bridge's
`event.source === window` check. Nothing in the code can draw a line inside one
origin: the service worker is already scoped to `/jojo/` and the content-script
pattern to `/jojo/*`, and neither is a boundary against same-origin script. So
no other Pages site on the account may load third-party or untrusted script.
The real fix is to serve jojo from an origin of its own — a custom domain on
the Pages project, or a dedicated `<name>.github.io` site — and pack the
extension with that origin as `JOJO_APP_ORIGIN`.

`npm -w web run pack-extension` refuses to build if any script in this directory
fails to parse, because that failure is otherwise completely silent.

## Why an extension and not the app

The app cannot do this, and the reason is not a missing feature.

A posting worth keeping is often behind a login: an employer's Workday or
other applicant-tracking portal, a university's HR system. The session for that
login lives in your browser, so the capture has to happen **in the tab**, after
the page's own JavaScript has run and with your cookies attached. Nothing else
has that view:

- The web app's own `fetch` is refused cross-origin. Measured against three real
  job boards: `TypeError: Failed to fetch`, every time. This is CORS, not a
  library choice, and there is no way around it from a page.
- A localhost helper would be no better. A server has no session either.

A content script running in the tab does have that view. That is the whole job.

## The same argument, for the document reader

jojo can read what is inside your PDFs and Word files by asking
[MarkItDown](https://github.com/microsoft/markitdown) — `markitdown-mcp`, run by
you, listening on `127.0.0.1:3001`. A page cannot call it, and there are two
independent reasons rather than one:

- **No CORS headers.** Measured against markitdown 1.8.1: the response carries no
  `access-control-allow-origin` at all, and the preflight `OPTIONS` answers
  **405**. So a page on one port cannot POST to it on another, however local both
  are.
- **Local Network Access.** An `https://` page may not reach `127.0.0.1` even
  with the headers, because Chrome made it a user permission rather than a header
  negotiation. `docs/NO-SERVER.md` §1.2 has the measurement, including the
  control that confirms causation.

Running jojo from the dev server hides the first and sidesteps the second: the
server proxies `/reader/mcp`, so the request is same-origin. A **hosted** copy has
no proxy to use — a static host has no process to forward anything with — so
before this the deployed app simply could not use a local reader.

The extension is not a page. It fetches under its own `host_permissions`, so
neither rule applies to it. jojo now hands it the reader request and it makes the
hop.

**Loopback only, and that is the point rather than caution.** This relays a
request the page composed, using the extension's permissions. Without a check on
the address, any script that got onto jojo's origin could ask the worker to fetch
anything on the web and read the answer back — an open proxy wearing jojo's
permissions, which is a much worse bug than the one it fixes. So the worker
parses the address and refuses anything that is not `127.0.0.1`, `localhost` or
`[::1]` over plain http. It is parsed rather than string-matched because
`http://127.0.0.1@evil.example.com/` passes a `startsWith` test and is a request
to evil.example.com; `web/src/lib/reader-relay.test.ts` imports the real
function from `worker/targets.js` and asserts exactly that case.

Board scanning is deliberately different — opening a public page IS its feature,
and it has its own guards. Reading a document has no business leaving this
machine, so it cannot.

## And the same argument again, for model providers

Several of the providers in jojo's list cannot be called from a page either, for
the first of the two reasons above. Measured against a hosted API (NVIDIA's,
before jojo removed it as a provider): the preflight
answers **200** carrying `vary: Origin` and **no `access-control-allow-origin`
at all**, so the browser blocks the real request and the page reports a bare
`Failed to fetch` that names nothing.

`jojo:call-model` relays those, and its allowlist is loopback **plus** the
provider hosts in `policy.js`. Loopback means the ports local model servers
use out of the box (Ollama 11434, LM Studio 1234, 8000, 8080 and a few more —
`LOCAL_MODEL_PORTS` in `worker/routing.js`); any other port on this machine needs
"Models on my network", and jojo's own reader (3001) and bridge (3002) are
refused outright. On this machine and on your network the PATH is pinned as
well, to the model API paths the app calls (`…/v1/chat/completions`,
`…/v1/models`, Ollama's `/api/chat` and `/api/tags`, and their neighbours —
`MODEL_API_PATH` in `worker/routing.js`), because 8000, 8080 and 5000 are also
where Django, most dev servers and Flask listen, and a port alone let a page
read `http://localhost:8000/admin/` through the relay. The hosts are transcribed from `service/kg/core/provider.ts`
and checked against it by `web/src/lib/capture-policy.test.ts`, so a host cannot
drift in or out unnoticed. Exact hostname match, not a suffix test, because
`endsWith('openai.com')` also accepts `evil-openai.com`.

A local model server needs none of this and does not use it: it is on this
machine, and the page reaches it directly.

## Loading it

Unpacked, from disk. There is no store listing.

You do not need a checkout of this repository. **Settings → Keeping postings**
has a download button, and every tagged release carries `jojo-extension.zip` as
an attachment. Unzip it and the `jojo-extension` folder is what the steps below
call "this `web/extension` folder" — the zip is that folder, packed by
`web/scripts/pack-extension.mjs`.

**Chrome, Edge, Brave, Arc**

1. Open `chrome://extensions` (Brave: `brave://extensions`, Edge: `edge://extensions`) — paste it
   into the address bar, because a web page is not allowed to link to a `chrome://` URL
2. Turn on **Developer mode**, top right
3. **Load unpacked** → choose this `web/extension` folder
4. **Pin it**: click the jigsaw-piece button in the toolbar and pin jojo. Chromium hides every
   extension behind that menu by default, so without this the button exists and is invisible —
   which looks exactly like a failed install

**Firefox**

Firefox is the one browser where this could be a genuine one-click install, and
it is worth knowing why it is not yet. Mozilla still supports self-hosted
distribution: an add-on signed as **unlisted** on addons.mozilla.org — automated,
no human review, seconds — can be served from any site as
`application/x-xpinstall`, and a plain link then raises Firefox's own install
prompt. No store listing, no browsing the add-ons site. `manifest.json` already
carries the `browser_specific_settings.gecko.id` that signing requires, and the
`background` key names both a `service_worker` and a `scripts` array because
Firefox does not support the former. It needs Firefox 140 or later
(`strict_min_version`): that is the first version whose install prompt shows
the data the add-on declares under `data_collection_permissions` and asks about
it, which Mozilla requires of new add-ons; on older versions the add-on would
have to ask with a screen of its own.

What is missing is the signing step. Until it exists, load it temporarily:
`about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → pick
`manifest.json`. **Firefox forgets temporary add-ons when it restarts**, so this
is for trying it out rather than for using it.

## Using it

1. Open the posting and sign in if it asks you to.
2. Click the jojo button in the toolbar. The badge shows how many captures are
   waiting — on that tab. It is per-tab, so it disappears when you close the
   posting; the count that matters is the one in jojo's Vault.
3. Open jojo. The Vault's **Files** tool shows a strip: _"1 posting is waiting to
   be saved here."_ Press **Save it**.

If the posting's address matches an application you are already tracking, the
capture files itself under that application. Otherwise it lands in the Vault
unattached and the file row's picker attaches it in one click.

## What it keeps, and what it does not

Every stylesheet, image and font is rewritten into the page as a `data:` URI, so
a saved posting **makes no network requests when you read it back** — verified by
loading a capture with a request counter behind it and watching it stay at zero.
That matters more than it sounds: an archive that phones out is a beacon fired at
a company you may be mid-negotiation with, from an app whose whole promise is
that nothing leaves your device.

What that costs:

- `<script>`, `<iframe>`, `<object>` and inline `on…` handlers are removed.
- Links keep their text and lose their destination. The address is preserved
  beside them in a `data-jojo-href` attribute — present in the saved file, so it
  survives an export and can be read there, but nothing in the viewer renders it
  yet. A sandbox stops a saved page navigating the tab; it does not stop a click
  navigating the frame, and that click would be a live request.
- Anything that cannot be inlined — an asset behind the same login, one over
  2 MB, one that fails — is dropped and **counted**. The count is on the file's
  note, so a page that looks plainer than you remember tells you why.
- A capture is capped at 8 MB — but a page over the cap is **not thrown away**.
  Its heaviest embedded images and fonts are left out, most expensive first,
  until it fits, and they are counted with the rest of the dropped assets. The
  text and the layout CSS are never touched. This used to discard the whole
  page: gitlab.com/jobs inlined to 8.04 MB, over by 40 KB, and was lost. Only a
  page too large even with every embedded asset removed is refused, and the
  popup says so. See `shrink.js`.

## Saving a kept page as a file

**Save** on a kept page downloads it as one `.html` file — for example
`senior-ml-engineer-2026-09-11.html`. Everything is inside it: every stylesheet
is a `<style>` block and every image and font a `data:` URI, so it opens in any
browser with **no connection**, long after the original listing has gone.
Verified with the origin server stopped: styles applied, 19 of 19 images drawn,
zero network requests.

The file opens with a comment naming the address it came from and when it was
kept, so a file found a year later can still say where it was from. Saving uses
the browser's ordinary download, so the extension needs no `downloads`
permission and asks for nothing new.

**Why the file has no scripts.** A page is captured _after_ its JavaScript has
run, so what the scripts built — the job description a board loads after the
page opens, the list it fills in — is already in the file as ordinary HTML.
Verified on a page whose requirements list is written entirely by script: every
item is in the saved file. Keeping the scripts as well would work against the
reason for saving at all. Opened offline, a modern job board's script
re-renders the page against an API that is no longer there, and usually leaves
it blank; the scripts that do run are the site's trackers, which would report
every time the file is opened. The rendered page is what you wanted to keep.

A kept page is not uploaded anywhere. The extension fetches subresources your
browser was already showing you, holds the result in `chrome.storage.local` on
your own machine, and hands it to jojo the next time you open it. What does
leave the machine, and only when you set it up: model requests jojo writes are
relayed to the model provider you chose (see "And the same argument again, for
model providers"), and they can carry a posting's text and whatever of your own
records jojo puts in the prompt. That is why the store description says "stays
on your device unless you choose a model provider" rather than "nothing is
uploaded", and why the Firefox manifest declares `websiteContent` and
`personallyIdentifyingInfo` under `data_collection_permissions`.

## The files

| File                    | What it is                                                                                                                                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest.json`         | MV3. `host_permissions` is what lets the worker fetch subresources without CORS.                                                                                                                                           |
| `serialise.js`          | The DOM walk. Injected into the tab; collects addresses, never fetches them.                                                                                                                                               |
| `background.js`         | The service worker's entry point: registers its listeners, nothing else.                                                                                                                                                   |
| `worker/`               | The service worker itself, one ES module per job — fetches those addresses, inlines them, sweeps anything left, queues the result, and relays. `background.js` lists the modules.                                          |
| `bridge.js`             | Runs on jojo's own origin and relays between the page and the worker.                                                                                                                                                      |
| `policy.js`             | What may be kept. A transcription of `service/kg/core/capture.ts`, checked below.                                                                                                                                          |
| `shrink.js`             | Fits a capture over the size cap by leaving out its heaviest embedded images and fonts, instead of discarding the page. Checked by `web/src/lib/capture-shrink.test.ts`.                                                   |
| `save.html`, `save.js`  | The tab Save opens to download a kept page. A tab rather than the popup, because a popup closes on blur and takes its download with it.                                                                                    |
| `save-file.js`          | A kept page as one file: doctype, provenance comment, filename. No side effects, so it is checked by `web/src/lib/capture-save.test.ts`.                                                                                   |
| `harvest.js`            | The link sweep on a job board. Injected into a background tab; judges nothing.                                                                                                                                             |
| `worker/crawl-rules.js` | The crawler's manners: sites never read on a schedule, robots.txt, pacing, bot checks. A transcription of `service/kg/core/robots.ts` and part of `core/board.ts`, checked by `web/src/lib/extension-crawl-rules.test.ts`. |
| `icons/`                | Four PNGs, 16 to 128. Generated — see below — never edited by hand.                                                                                                                                                        |

The icons are drawn by `web/scripts/make-extension-icons.mjs`, which runs before
every pack. They are jojo's robot head — the same mark as the browser tab's
favicon and as both app launchers, and the drawing is shared rather than
repeated: `scripts/jojo-mark.mjs` at the root of the repo holds the geometry,
copied out of `web/public/favicon.svg`'s own 512-unit viewBox rather than
redrawn by eye, and `mobile/scripts/make-app-icons.mjs` draws the phone icons
from the same file. Editing the PNGs directly is pointless: the next build
overwrites them.

`policy.js` is a hand copy, because an extension loaded from disk cannot import
from the workspace. It is not trusted to stay in step:
`web/src/lib/capture-policy.test.ts` compares it against the package's constants
and fails the build on any drift.

## Reading a job board

The Job Scout page's scout pipeline can ask this extension to read a board it
watches. That is the one thing here the app starts rather than the user: every
other message drains a queue a toolbar click filled.

It works by opening the board in a **background tab**, waiting for the page's own
JavaScript to render its listings, injecting `harvest.js`, and closing the tab
again. Both halves of that are forced:

- The worker's own `fetch` is `credentials: 'omit'`, so a board you are signed
  into would answer with its sign-in wall. A tab carries your session.
- An MV3 service worker has no `DOMParser`, and a board that renders client-side
  has no listings in its served HTML to parse anyway.

If the board redirects to another host — which is what a sign-in wall does — the
scan is refused rather than harvested, because the links on a login page are not
jobs.

### What it will not read, and how politely it reads the rest

The scout reads unattended, in your signed-in browser, so it reads the way a
well-behaved crawler does. That covers both things it opens on its own: a board
a pipeline reads, and each posting the background reader then opens from that
board's list to fill in its suggestion card. Both go through `worker/manners.js`
and keep one pacing book. The rules are `service/kg/core/robots.ts` and
`NO_AUTOMATED_ACCESS` in `service/kg/core/board.ts`, transcribed in
`worker/crawl-rules.js`:

- **Sites whose terms forbid automated access are never read on a schedule:**
  LinkedIn, Indeed, Glassdoor and ZipRecruiter. A pipeline that names one is
  told why and skips it, and the background reader never opens a posting there
  — nor one whose listed link redirects there. Saving a posting you opened
  yourself, with the toolbar button, or reading one you asked for with "From
  link", is you reading a page and is not affected.
- **robots.txt is honoured.** Before a board or a posting is opened the worker
  fetches the site's robots.txt (once per site per browser session, without
  your cookies) and refuses an address its `User-agent: *` rules disallow —
  longest match wins, Allow wins a tie. A page that redirected to another host
  is checked against that host's robots.txt before anything on it is read. A
  missing or unreachable robots.txt means allowed.
- **Pages are paced.** At least five seconds between two pages of one site, or
  the site's `Crawl-delay` if that is longer, and at most a hundred pages of one
  site a day — board pages and postings counted together. A site that asks for
  a longer gap than the worker will wait (five seconds) is not waited on: the
  read stops there and the rest is read later.
- **A bot check stops the read.** If a board or a posting answers with a
  Cloudflare, Imperva or captcha "are you human?" page, the tab is closed at
  once — before a real browser would quietly pass the check — and the scout
  reports "This board is asking for a human check; open it yourself".

An extension older than this (bridge revision 10) is never asked to open a
posting in the background: the app says it is out of date instead, and the
background reader waits until it is reloaded.

`harvest.js` returns **every** link it can see and judges none of them.
`isJobPostingUrl` in `service/kg/core/board.ts` decides what a posting is, so
that rule has one owner and is never transcribed. A predicate here would be a
second `policy.js` — and a regex is far worse to keep in step than a word list.

Nothing read this way is written to your records. It becomes a suggestion card
you approve or discard.

## Upgrading

An unpacked extension never updates itself. Chrome loads the folder you pointed
it at and keeps loading that folder, so a build from before board reading landed
goes on capturing pages perfectly and refuses to read a board — it has no `tabs`
permission to do it with, and the app says exactly that rather than reporting a
generic failure.

The fix is to reload it: download the current zip from Settings, unzip over the
old folder, and press reload on `chrome://extensions`. Settings shows the
version the browser is actually running, which is the one to compare against the
number in `manifest.json`.

Versions here restart at 0.1.0 with the app's first tagged release. Earlier
unpacked builds used the same two numbers to mean different things, which is why
this section describes the capability rather than the number: what matters is
whether the build you have can read a board, not what it calls itself.
