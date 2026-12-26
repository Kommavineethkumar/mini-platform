# Showing what your app keeps in Notes (`kept.items`)

Notes is the one place where a person sees and finds what every app keeps: their notes and clips, and also the Agent's memory and skills, the Browser's bookmarks, and whatever your app keeps. Your app keeps **owning and storing** its things. Notes only asks, shows rows, and opens a row in **your** app's own view. It never stores, indexes or copies them, and never hands them on.

Apps that provide today: the Agent (Memory, private; Skills), the Browser (Bookmarks; Highlights; Read later), Articles (Saved articles, private; Article highlights, private), Portal (org, team and project documents, as the person may see them), the Reader (Recent PDFs, private; with Labs' Study on, Excerpts, private), Recipes (Recipes), Moldable (Notebook pages), Cookbook (Dishes), Flashcards (Flashcard decks), Belongings (Belongings, private), Trips (Trips, private) and Canvas (Boards). The Vault never provides.

`kept.items` v1 is an interface between apps (the rules in [Integrating with Mini](integrating.md) and the repository's `docs/INTEGRATION.md` apply). Unlike a frame link such as `voice.session`, it is **action-based**: you answer two read-only worker actions, and Notes calls them through Mini's dispatcher. Your app does not need to be open: the worker answers headlessly.

The shapes, limits and boundary parsers live in `@mini/sdk/kept` (also exported from `@mini/sdk`), so your app, Notes and the tests share one copy.

## What a provider does

### 1. Declare it

```json
"provides": [ { "id": "kept.items", "version": "1.0.0", "features": ["list", "about"] } ]
```

List only the features you implement. `about` is optional.

### 2. Answer two actions

Both are `"sideEffect": "none"` and `"handler": "worker"`, and their ids are your app's own action namespace followed by `.kept.list.v1` and `.kept.about.v1` (`agent.kept.list.v1`, `browser.kept.about.v1`). Notes finds them by exactly that: an action with another side-effect class or a `ui` handler is not called, and an about action is used only next to a list action of the same namespace.

**`<ns>.kept.list.v1`**

Input: `{ source?: string, query?: string, limit?: integer 1..100 (default 50), cursor?: string }`

```ts
{ sources: KeptSource[];   // always all of your sources, even when `source` filters the items
  items: KeptItem[];       // newest or pinned first, in your own natural order
  total?: number;          // how many match in all ("and N more")
  nextCursor?: string }    // opaque; absent when there is no more
```

**`<ns>.kept.about.v1`**

Input: `{ subject: { kind: "page" | "chat" | "document"; url?: string; chatId?: string; path?: string; title?: string }, limit?: integer 1..50, source?: string }`

Output: `{ sections: { id: string; label: string; total: number; items: KeptItem[]; uses?: true }[], partial?: true }`, only the sections that hold something. A subject you know nothing about answers `{ sections: [] }`, never an error. Read the subject with `parseKeptSubject(input.subject)`: it returns null for anything unusable, and then you answer `{ sections: [] }`.

### Shapes

```ts
interface KeptSource { id: string;        // [a-z0-9-]{1,32}: "memory", "skills", "bookmarks"
                       label: string;     // at most 40 characters, sentence case, plural: "Memory", "Bookmarks"
                       icon?: string;     // a name from ui/kit/src/icons.ts
                       count?: number;    // items in this source in the current workspace or scope
                       private?: boolean } // true when only the person can ever read it (Agent memory)
interface KeptItem   { id: string;        // at most 128 characters, stable, your own id
                       source: string;    // a KeptSource id
                       title: string;     // at most 200 characters, plain text, one line
                       snippet?: string;  // at most 300 characters, plain text
                       match?: string;    // 1.2, only when a query found the row: at most 300 characters, see below
                       badge?: string;    // at most 24 characters: "Preference", "Team skill", a folder name
                       scope?: string;    // at most 60 characters: "About you", "Mini 1.4", "Acme"
                       updatedAt?: number; // ms since the epoch
                       pinned?: boolean;
                       open: { view: string; params?: Record<string, unknown> } } // YOUR view; params at most 1 KB of JSON
```

**`query` finds what a person remembers of a thing**, which is rarely its title: look in all of its words, also the ones the row has no room for, and in what the person wrote about it. When what was looked for is not in the row's `title` or `snippet`, say where it stands in `match`: one line around the words (`keptAround(text, words)`), with "Your note: " in front when they are the person's own remark. Notes marks the words in it. `keptQueryWords(query)` reads the query, and `keptHasAll(text, words)` tells whether a text holds them.

### Rules for providers

* Plain text only. No HTML, no Markdown that must be rendered, no secrets. Cut to the limits above yourself.
* Apply your own privacy rules **before** anything leaves your app (private tabs, another person's data, walled rooms, an organization context where the data may not be shown). When in doubt, leave the row out.
* Respect the caller: read `ctx.actor` the way your other actions do. Notes calls as `{ kind: "app", appId: "dev.mini.notes" }`. If your app distinguishes "the person's own view" from "an agent run", an agent run must not get more through these actions than through your existing read actions.
* Never write. Never raise an approval prompt from these actions.
* `open` must lead to a view of your own app that shows the item: an existing view id and the params it already takes, or the smallest new param needed.
* Ignore unknown input fields; bad input is an error in your app's usual wording.

### 3. Optionally, one item in full (1.1, feature `item`)

**`<ns>.kept.item.v1`**, same rules as the other two (`"sideEffect": "none"`, `"handler": "worker"`, your own namespace). Notes asks it only when a person opens one of your rows in its sources rail, to show a read-only detail, or puts one in a note.

Input: `{ source: string, id: string }` (one of your rows; read it with `parseKeptItemInput`).

```ts
{ item: KeptItem | null;   // the row again, exactly as your list gives it; null: no such row FOR THIS CALLER
  text?: string;           // the fuller plain text the title and snippet had to cut; line breaks kept, at most 4000 characters
  facts?: { label: string; value: string }[] } // at most 8: "Applies to" / "This project"; label 40, value 200 characters
```

**A passage** (a row whose `open.params` has a `quote`: a highlight, an excerpt) answers its own words in `text`, whole, and nothing else, because Notes writes `text` into a note as the quote. 4000 characters is room for the longest passage any app of Mini keeps (1200); keep yours under it, or the quote ends in "…". What the person wrote beside it is a fact, `{ label: "Your note", value }`, cut to 200 with "…".

Apply exactly the rule your list applies: a caller that would not see the row in your list gets `{ item: null }`, the same answer as an id that never existed, so nothing can be learned by asking. Declare `"features": ["list", "about", "item"]` and `"version": "1.1.0"`. Notes checks the answer with `parseKeptDetail` (an `item` whose source or id is not the one asked for counts as `null`). Without this action, Notes shows the row's own fields.

### 4. Optionally, what was made from a page or a PDF (1.2)

When the subject is a web page or a PDF, Notes also sends `source`: the place as a `sourceKey` (`page:example.com/a?id=2`, `document:papers/a.pdf`). If your app keeps where things came from (a `SourceRef`, `docs/design/sources.md`), answer with the things made from that place as one more section, marked `uses: true`. Notes puts those first and counts them with its own notes: "Used in 6 places".

```ts
const place = parseKeptPlace(input.source);                       // null: it names no page or PDF, so leave the section out
const mine = things.filter((t) => atKeptPlace(t.source, place));  // no `URL` needed, so a worker can ask
```

* One row for each thing a person would open (a board, a chat), with a short excerpt as its `snippet`, and an `open` that leads to the exact place in it.
* Answer from what is stored, in under two seconds (Notes waits 2.5). If you stop before you have looked through everything, say `partial: true`; Notes tells the person that older things may be missing.
* Everything in "Rules for providers" holds. Canvas and the Agent answer this to Notes' own call for the person alone (`isNotesActor`), and only for the workspace the call is made in.
* Nothing is asked about a private tab: the Browser never opens the panel for one.

## What Notes does with your answer

Notes checks every answer at the boundary with `parseKeptList` and `parseKeptAbout`. They never throw, and they are strict so that a provider bug cannot break Notes or mislead the person:

| field | when it is not right |
| --- | --- |
| item `id` | the row is **dropped** (1 to 128 characters, no control characters or surrounding spaces; an id cut short would name another item) |
| item `source` | the row is **dropped** unless it is a source id (in a list answer, one of `sources`) |
| item `title` | the row is **dropped** when it is not text; otherwise **cut** to one line of 200 characters |
| item `open` | the row is **dropped** when `view` is not `[A-Za-z0-9._-]{1,64}`, or `params` is not plain JSON (no functions, getters, class instances, `__proto__`/`constructor`/`prototype` keys, more than 8 deep) or is over 1 KB: cutting params would open the wrong thing |
| `snippet`, `match`, `badge`, `scope` | **cut** to one line of 300, 300, 24 and 60 characters; **left out** when not text |
| `updatedAt`, `pinned`, `count`, `icon` | **left out** when they are not a time, `true`, a whole number from 0, or an icon name |
| source `private` | anything but absent or `false` reads as private (a lock shown by mistake costs nothing) |
| source `id`, `label` | the source is **dropped** |
| section `id`, `label`, or no usable item | the section is **dropped** |
| section `uses`, answer `partial` | **left out** unless exactly `true` |
| counts | at most 16 sources, 100 list items (or what was asked), 16 sections, 50 items per section (or what was asked); a repeated id is dropped; `total` is never fewer than the rows kept |

Text is cleaned of control characters and of invisible direction marks (bidi overrides and isolates, zero-width characters), and white space is folded to single spaces. Markup is kept as text and drawn as text.

Every row is labelled with the app Notes **asked**, never an app named in the answer, and opens with `openView({ app: <the app asked>, view, params })`.

**Your sources, beside a note.** Notes also lists your rows next to the text a person is writing, and a press quotes one there. A row can be quoted when its `open.params` name a place: `{ url, quote? }` for a page or `{ path, page?, quote? }` for a PDF, with the words themselves as its `title` or its `snippet`. A row without `quote` is added as a link to the page or PDF. A row that names no place is offered only from a `private` source that answers `<ns>.kept.item.v1`. Notes asks that action for the full words when the row shows them cut with "…", so answer it if your passages can be longer than a row. Rows of one page or PDF stand together under its name, so give each passage a row of its own rather than one for the page. A row opens in the app that keeps it when that is another app than the page's or PDF's own (the Browser, the Reader).

**Find support for this.** With a sentence chosen, Notes asks your list for two of its words at a time (`query`) and shows the rows whose words, or whose `match`, say something close to it. A `match` around both words is what makes a long saved text found. Opened from there, a row that has no `quote` of its own gets one in its `params`: words from your `match`, to scroll to if your view can.

## How Notes finds you, and what the person allows

* **Discovery.** Notes reads Mini's action catalogue (`actions.invoke` op `list`), which holds only the enabled apps that apply in the current workspace, and keeps the apps that have a `*.kept.list.v1` action as above (`findKeptProviders`). It names no app in its code. An app that is not installed, is switched off or does not apply here is simply not in the list. Your app's name and icon in Notes come from Mini's app list, never from your answer.
* **Permission.** Notes declares `actions.invoke` narrowed to named actions: the three `kept.items` tails, `"*.kept.list.v1"`, `"*.kept.about.v1"` and `"*.kept.item.v1"`, plus exact ids: a note that runs (`recipes.note.*` and `moldable.notebook.*`) the citation details of a PDF (`reader.cite.details.v1`) and passages of the person's PDFs (`reader.passages.find.v1`). Its install review reads "Can use only these actions of other apps: …" followed by that list, and Mini refuses any other call Notes might make to another app (`action_not_declared`). A tail reaches only actions that change nothing: the host refuses a tail match on an action whose `sideEffect` is not `none` (`action_not_declared`), so an action that changes something has to be named by its exact id, which the person saw in the review. There is no per-provider approval: your app's own rules apply, with Notes as the actor, and without a rule a read simply runs. Each call is written to the activity log as Notes using your action.
* **No prompt storm.** Notes calls without waiting for a person. If a rule the person made says *ask* for your action, the first call raises one request and Notes leaves your app alone for as long as its view is open.
* **Time box.** Each call has 2.5 seconds. Notes shows its own sections at once and yours as you answer; a provider that is slow, refuses, fails or answers nonsense shows nothing.
* **Who is asked about what.** A web page or a document is asked of every provider. A chat is asked only of the app whose chat it is (Mini's shell says whose), so one app never learns which of another app's chats is open.
* **Memory, not disk.** Answers are reused in memory for 15 seconds (your sources for 5 minutes), forgotten when the workspace changes, and never written anywhere. `notes.about.v1`, `notes.list.v1` and `notes.search.v1` never return your items, so no agent or other app can read your things through Notes.

## Testing your provider

Run your real worker actions and check their output with the same parsers Notes uses: an answer that meets the spec comes through unchanged. Notes' contract test (`apps/notes/test/kept-contract.ts`) has `specProblems(kind, raw)`, which lists every path Notes would drop or cut, and `panelGroups(providers, subject)`, which runs the real Notes client and panel lookup over a provider's raw replies.

Vault is deliberately not a provider in v1: every Vault list raises an approval, and secrets never leave Vault.
