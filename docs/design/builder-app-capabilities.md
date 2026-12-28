# What a generated app can use (Builder)

A person types a sentence and Builder's model writes one HTML file. This page says what that file may use from Mini,
how the person is asked, and where the limits are. The single table is `apps/builder/src/core/app/platform.ts`; the
internet and the AI model live in `apps/builder/src/core/app/reach.ts`.

## What an app can call

| In the app's script | Capability | Asked? |
| --- | --- | --- |
| `localStorage` (keys under `app:`, up to 1 MB each) | `storage.kv` | No, Mini grants it |
| `mini.notify("text")` | `notify` | No, Mini grants it |
| `await mini.fetch("https://api.example.com/path", { method, headers, body })` | `net.fetch` | Yes, each site by name |
| `await mini.ask("question", { system })` | `model` | Yes |
| `await mini.open("https://site.example/page")` | none | Yes, each time, in Mini's own dialog (see "Opening a website") |
| `await mini.send("task", { title, notes, due })` (Labs) | none | Yes, each time, in Mini's own dialog (see [builder-app-sends.md](builder-app-sends.md)) |
| `await mini.show("note", id)` (Labs) | none | No: it only opens the note, task, event or file in its own app, on a press (see [builder-app-opens.md](builder-app-opens.md)) |

`mini.fetch` resolves to a small response: `ok`, `status`, `url`, `headers.get(name)`, `await text()`, `await json()`.
A `body` that is not text is sent as JSON. `mini.ask` resolves to the model's answer as plain text (one request to the
person's default model through the host's `model/complete` with `stream: false`). Both reject with a plain message when
they cannot work, and the model is told to catch that and show a friendly state.

Raw `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and `sendBeacon` stay a check error (`html.network`); the
message now points at `mini.fetch`.

## Which sites

The sites an app may reach are read from its code, never from what the model says it wants. Only an address written as
a literal at the start of a `mini.fetch(` call counts: `"https://site/..."`, `'https://site/...'` or a template literal
whose site is plain text. The site must be https, a public name (two or more labels, a top-level name in letters), with
no port and no sign-in in the address: never a wildcard, a number address, `localhost` or a local name such as
`.local` or `.internal`. An app may name at most 6 sites.

A `mini.fetch(` call whose address is not written that way is a check error (`html.fetch-url`), so the model gets a
repair turn that tells it to write the address inside the call.

The manifest of the installed app declares `net.fetch` with exactly those sites as `hosts`, and `model` only when the
script calls `mini.ask`. The page's runtime is handed the same list.

## How the person is asked

Neither capability is auto-granted (the contract's `AUTO_GRANTED`; a test pins the table against
`crates/mini-contract/src/lib.rs`).

1. **In Builder, before the turn is kept.** The thread asks "This app wants to send and receive information with
   api.example.com over the internet" or "use your AI model to answer questions", with Allow and Not now. It asks on a
   new app as well as on a change, and again each time a change adds a site. Not now keeps nothing and puts the ask back
   in the box. Saving and notifications are not asked about on a new app, as before.
2. **In Mini, when the app is added.** The package's manifest declares both, so Mini's own install review lists each
   site and the AI model. Builder draws no review of its own.

## Limits

| Limit | Value |
| --- | --- |
| Sites per app | 6 |
| Request body | 256 KB |
| Answer handed to the app | 2 MB of text (the host stops at 10 MB) |
| `mini.fetch` calls | 60 a minute |
| Question / `system` text | 12,000 / 4,000 characters |
| Answer length (`maxTokens`) | 1,024 tokens |
| `mini.ask` calls | 20 a minute, 2 at once |

## Where the boundary is

The app's script runs in the app's own page, so the runtime's checks (the site list, sizes, rates) are defence in
depth and a clear early error, not a fence: a hostile script could tamper with the page's built-ins. The fences are:

- **The manifest.** It carries only what the code was derived to use, with the exact sites.
- **The host.** `net.fetch` checks the declared sites on every request and every redirect hop
  (`crates/mini-caps/src/net.rs`); `model` injects provider keys itself and never hands them to the app. The app's
  token stays in a closure the script cannot read, and `connect-src` is narrowed to Mini's own origin, so the only way
  out is the capability route.
- **The person.** Asked in Builder and again at install.

## Preview and smoke run

The preview runs the app in a sandboxed frame with no network (`default-src 'none'`) and no host.

- **`mini.fetch` and `mini.use` in the preview** answer with a sample the app brings for that address or action
  (`<script type="application/json" data-mini-sample="https://…">`, `samples.ts`), and the page then says "Sample data. The
  real data shows once the app is in your Mini." Without one they reject with "Live data shows once the app is added to
  Mini. This preview cannot reach the internet." The test run uses the samples too, so a worked example about live data can be
  tried, except in its last pass, which checks that the app copes when a site is away. An installed app never uses them. A
  sample is what the model remembers of a site's answer: it does not prove that the site still answers that way.
- **`mini.ask` in the preview** is answered by Builder's own model (Builder's manifest has `model`) over the preview's
  message channel, only when the app's kept permissions include the AI model (the person pressed Allow). Builder
  bounds it: one question at a time, 20 per loaded preview, 600 tokens an answer, thinking off. Elsewhere (Rapid, Fan
  out, other previews) it rejects with "The AI answers once the app is added to Mini."
- **The smoke run** is offline and the same every time: both calls reject. An app that catches the failure passes. One
  that does not is reported with a message written for the model ("Wrap every mini.fetch in try/catch…"), which starts
  a repair turn. So every kept app has a working failure state.

## Not done

- An exact entry in `net.fetch` `hosts` skips the host's private-address resolver guard. Builder never writes a local
  name or a number address, but a public-looking name that resolves to a private address would be reached. Closing that
  needs a host change.
- The host has no per-request size limit below 10 MB, so the 2 MB cap is applied after the answer has arrived.

## One spelling, and changes know what apps can do

- The prompts teach one call for each: `mini.fetch` for the internet and `mini.ask` for the AI model. The declared forms
  (`mini.net.fetch`, `mini.model.ask`, core/app/uses.ts) still work, but models that were shown both wrote both, and the
  person was asked about the same site twice. When an app does use both, the declaration's question is the only one.
- A change is planned with the same list a new app is (`platformPromptLines`). It used to be told apps are offline, so
  "show live rates" was planned as a box to type rates into.
- The preview and the test run hear a form's submit (`allow-forms`, as the installed frame has). The page's CSP keeps
  `form-action 'none'`, so a form still sends nothing. Before this, a working Save button failed its worked example.

## Hardening after review

- **Consent follows the file.** What was allowed before a change is derived from the app's current file, never from what
  its header remembers, so adding a permission back after an undo asks again. The preview answers `mini.ask` on the same rule.
- **Plain calls only.** `mini?.fetch`, `mini["fetch"]`, `mini.fetch?.()` and a method kept in a variable are check errors
  (`html.mini-call`): the derivation cannot read them, so they would ship a feature that never works.
- **One screen, with one way out.** The runtime locks `window.open`, and the checks refuse it, its bracket and
  `self`/`globalThis` forms, `location` and an outside `href`. The reason: an app that reads other apps' data could send
  it out inside a web address. The one way to a website is `mini.open`, below, and its section says what that changes.
- **Public addresses only.** Every app Builder writes sets `publicOnly` on `net.fetch`, so the host refuses local names
  and names that resolve to a private address.
- **One script-type parser.** The checks, the capability derivation and the sanitiser read a script's `type` with the
  same attribute-by-attribute parser, so a script the browser runs is never taken for a data block.
- **The person's words are cut at a quarter of the token budget** (`fitAsk`), so a pasted document cannot push a prompt
  past 16,000 tokens. A repair turn on a very large app can still exceed it: it resends the file and the failed reply.

## An app an agent asks for

`builder.draft.create.v1` keeps what the person asked their agent for (up to 2,000 characters) as `asked` in a new draft. It builds
nothing and asks no model. When the person opens the draft, Start has the words in its box with the note "An agent wrote this for
you", and Make it builds the app in that same draft. The press is theirs because a build uses their model, and because the words may
come from something the agent read. A page laid out with blocks, and a copy of Builder with no model, keep the template draft.

## Printing

`await mini.print(element, title)` prints one part of the page, or saves it as a PDF from the computer's print window
(`core/app/print.ts`). Everything around the element is hidden for the print, the paper is white in dark mode too, and buttons and
anything marked `data-no-print` stay out. A long table
says the names of its columns on every page, no row is cut in two, and a table wider than the paper turns it on its side
(`builder-app-take-out.md` has how, WebKit on Linux included). It needs no permission: the print window is the person's own. In the test run a press on
Print counts as printed and opens nothing. Where a page cannot print (no `beforeprint` follows), the same part is saved as an HTML file. That file carries the app's own styles
without the theme bridge, and light values of its own, so it looks the same on any computer. The answer comes once the print window
is closed (`afterprint`): an app that draws its page again on the answer would otherwise print that page. Where a browser never says
so, the next press or key in the page counts as closed, or five minutes.

## Opening a website

**What changes.** Until now a generated app could not open a website at all, so a saved receipt link or a company's site
could only be copied. An app may now ask Mini to open one web address, and the person decides each time.

**How it works.**

1. The app calls `mini.open("https://…")` from a button press. `mini` has `open` only when the script uses it.
2. The page's runtime takes only `http` and `https`, at most 2,000 characters and no user name or password in the
   address. It needs a real press in the last few seconds, and one press asks about one website.
   Scheduled jobs and tools run with no page and no press, so the checks refuse `mini.open` in them.
3. The installed page sends the message every app already has for this, `intent.send` with `open.url` (CONTRACT § 3.8),
   always with `choose: true`. There is no new message, route or capability.
4. Mini's shell draws its "Open with" dialog, outside the app's page. It names the app and the site, and now also shows
   the whole address (for every app's web links, not only Builder's). The person presses Open or Cancel. Mini opens the
   address in the app they pick, which is Mini's Browser unless they installed another. "Always use this" does not skip
   the dialog for `mini.open`.

`mini.open` never fails. It resolves to `""`, or to one sentence the app shows when nothing opened. In Builder's preview
and the smoke run it is always that sentence, and nothing opens. Before the app is added, Builder says "It can open
websites in your browser when you press a link."

**The risk this accepts.** An address can carry data: `https://site.example/?note=…` tells that site the note. An app that
reads other apps' data, or its own records, could build such an address, and one press on Open sends it. The dialog shows
the whole address so the person can see this, but people do not always read a long one, and data can be encoded so that
it looks like an ordinary code. No list of sites limits `mini.open`, unlike `mini.fetch`.

**What the shell enforces.** The rules in step 2, and `choose: true` itself, are in the app's own page, where a hostile script
can go round them. So Mini's shell does not rely on them for an app that did not come with Mini (the host's `firstParty: false`):

- `open.url` for a website asks every time, whatever the message says or the person once remembered (`asksForSite`).
- The app's frame has no `allow-popups`, so `window.open`, a `target="_blank"` link and a form to a new window open nothing
  (`frameSandbox`).
- The shell's own page is sent with `frame-src 'self' blob:`, so an app cannot send its own frame to a website. `blob:` is there because a file an app saves is held against the same rule; a page an app makes that way keeps the app's own policy.

Before this, each of the three opened a website with no press and no question: tried in a running Mini on 2026-12-24.

**What is still not a fence.** The person can press Open without reading the address. An app allowed to reach a site with
`mini.fetch` can send anything there. An added app that was granted `shell.views` or the Browser's actions can open the Browser at an
address without the dialog; Builder never asks for either. Apps that come with Mini are not asked about.
