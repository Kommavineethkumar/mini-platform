# Live cards for websites

Rest the pointer on a website's tab or pinned icon in the sidebar and a small card shows what matters on that page: unread mail, the state of a pull request, a price. A person makes a card for any site by clicking the parts of its page they want. No code is involved, on either side.

Labs switch: **Live cards for websites** (core setting `labs.sitecards`, off by default). It works in the desktop app, on ordinary web tabs.

## What a card is

A card is data, never code: the site it is for, a name, and one to four parts of the page.

```json
{
  "schema": "mini.siteCard/v1",
  "id": "card-…",
  "name": "My order",
  "match": { "host": "shop.example", "path": "/orders/*" },
  "parts": [
    { "id": "part-…", "label": "Status", "as": "text",
      "find": { "path": "main > p:nth-of-type(2)", "mark": { "tag": "p", "attr": "data-testid", "value": "status" } } }
  ],
  "at": 1766500000000
}
```

- **Which pages.** One site, and all of it, only one page, or pages like it (`*` stands for one whole step of the address). The closest match wins, then the newest card.
- **Which part.** The place in the page, plus the site's own mark on it when only that part has it. If the mark is no longer there, the part counts as gone. A card never shows another part in its place.
- **What it draws.** A number, a share of a whole or a short list, in the look of Mini's widgets.

`cardOf` in `apps/browser/src/core/siteCards.ts` reads a card strictly: anything malformed drops the whole card.

## The page's own look

A card shows its parts either as only their words and numbers, or as the site draws them (`"look": "page"`, the choice for a new card). The page itself keeps running in its own tab. The card draws a copy of the chosen parts:

- The Browser's script (`core/siteCopyScript.ts`) reads the part's boxes, words, computed styles, drawn icons and small pictures. It never sends HTML, only data (`sdk/types/pageCopy.ts`).
- Both sides check the data against a fixed list of properties, shapes and value forms, and the kit builds the boxes itself in a shadow root (`ui/kit/src/pageCopy.tsx`). There are no scripts, links, forms, addresses or fonts in a copy, so it can't run, load or be pressed.
- A picture is copied only when the page may read its own pixels; others leave their space empty.
- The copy is made again every three seconds while the card is open, and drawn again only when it changed.

A press on the site at the top of the card opens the page. Where the shell can be drawn over live pages, the card is 320 px wide and may lie over the page; elsewhere it keeps to the sidebar.

## Ready-made cards

They are on with the switch, each with its own toggle in the card dialog, and a person's own card for a page replaces them.

| Card | Shown on | Where its facts come from |
|---|---|---|
| Unread | Mail and chat sites on a short list | The count in the page's title |
| Pull request | GitHub pull requests | State, reviews and checks as the page words them |
| Video | Pages playing a video | The video's own time |
| Price | Product pages | schema.org or Open Graph, as the site describes itself |
| Article | News and blog posts | The article's length and how far it is scrolled |

## How it works

1. The shell tells every Browser frame when the switch changes (`labs.sitecards {on}`, `ui/shell/src/frame/siteCardsBrowser.ts`).
2. While a card is open, the sidebar asks the Browser about that tab every three seconds: `sidebar.action {id, action: "site:card"}`. This is the shell's own question. It is not an action of the app, so agents and other apps can't ask it.
3. The Browser runs one script of its own in the open page (`core/siteCardScript.ts`). It only reads. The card's parts go in as JSON.
4. The answer is checked in the Browser (`parseRead`), and again in the shell (`ui/shell/src/state/siteCard.ts`), then drawn as text.

The Browser also reads a tab once as the person leaves it, so a tab that falls asleep later still has something to show, and to see whether a card is worth suggesting (below). That stays in memory and goes with the tab or its address.

## When there is nothing new to show

| The page | The card says |
|---|---|
| Is asleep | What it said last, faded, with its age |
| Has not been opened since Mini started | Open this tab once to fill the card. |
| Shows a sign-in form | Sign in on this site to fill the card. |
| No longer has any of the parts | This page has changed. Pick the parts again. |
| No longer has one of them | The others, and which one is missing |
| Has no card | Only the tab's title and site |

## What a card can never do

- Run code, press anything, follow a link or change the page.
- Read what someone types: form fields and editors are skipped, also inside a picked part.
- Read a private tab, an agent's tab, or a page that is not on the web.
- Open a page of its own. Only a tab the person has can be opened in the background, and only on a site they allowed (below).
- Show while Mini is locked, while presenting, or while the screen is shared.
- Store what it read, or send it anywhere. Only the card itself is kept, in the Browser's storage for that workspace.

No permission was added for any of this.

## Picked on the page

The shortest way to a card starts on the page itself: **Make a live card from parts of this page…** in the Browser's More menu, or **Make a live card from this…** in a page's right-click menu, which takes the part under the pointer (or around the selected words) at once. The right-click row is there where Mini draws that menu itself, on pages of the Chromium engine; other pages show their engine's own menu. **Pick parts of the page** in the card dialog starts the same.

1. **Click the parts.** Each is outlined and numbered. A click on one lets it go, ↑ or Wider takes the part around the last one, and a wider part stands in place of those inside it. Four at most. A field people type in is refused, with the reason.
2. **Say what the card should show, if you like.** A bar above the page names the parts and has one box. It stands above the page, never over it.
3. **Make card**, or **Ask the agent** once there are words. The dialog opens with the card filled in. Only Save keeps it.

Without words nothing leaves the device: the parts are the card, in the page's own look, named after the page. If the page has a card already, the parts join it.

With words, the agent chooses among the pieces of the picked parts (`core/cardAsk.ts`):

- The press sends the site, the person's words and what up to 40 pieces of those parts say, 160 characters each, to `agent.ask.v1`, reading only and in one step. The bar says so, that it uses some of the person's usage, and that the chat stays in the Agent.
- The answer is numbers of that list, short names for them, a name for the card and which look. Anything else counts as no answer, so a card can't come to show something outside the parts the person picked.
- With no Agent, no model, or no answer in 40 seconds, the card is made of the parts as they were picked, and the dialog says that.

Picking knows nothing about cards (`apps/browser/src/partsPicker.ts`, `core/partsPicker.ts`), so other features can use it. The outlines are one element that takes no clicks. They go when the pick ends, when the page moves on or another tab comes to the front, and by themselves after eight seconds without a word from the Browser. One pick runs at a time.

## Describe a card to the agent

The dialog also takes words, like "order status and delivery day". Ask the agent puts them in the Agent as a draft the person sends. The agent reads the tab the way it reads any tab of the person's (asked once per task), then calls `browser.card.suggest.v1` with a label and the exact words the page shows for each part, or the first and last words of a larger part such as a panel. The Browser looks those words up on the page and opens the dialog filled in, marked as the agent's suggestion.

The action saves nothing: only the person's Save does. It works only while the switch is on, never on a private or an agent's tab, and never replaces a card the person is working on. It answers which of the agent's own labels were found, and no words from the page (`apps/browser/src/agentCardAction.ts`).

## Cards Mini suggests

Nobody has to go and make a card. When a person keeps looking at one page only for a moment, Mini makes a card for it and shows it, filled in, at the end of the sidebar: "Keep this card for shop.example?", what Mini noticed, and Keep card, Change… and Not now. Nothing is kept without Keep card, or Save after Change….

**When.** At the end of a look, when the person has just left the page:

- five short looks at the page inside a day (one and a half to ninety seconds each), or
- the page opened on four different days of the last two weeks, and two short looks today.

A longer visit is reading, not checking, and doesn't count. Neither does a press on another pane while the page stays in view.

**Which parts.** From the second look on, the Browser compares the page's likely parts from look to look: a large number, a state such as Delivered or Failed, progress, each with the panel around it. The part that changed leads. With no change seen, only a part that clearly stands out will do, and with none there is no suggestion. Two parts at most, for that page only, in the page's own look (`apps/browser/src/core/cardPicksScript.ts`, `core/cardOffer.ts`).

**How seldom.** One suggestion a day at most. It covers nothing, takes no focus and makes no sound.

| The person | Then |
|---|---|
| Presses Not now | This page isn't suggested again for three months. After two in a row, Mini waits a week before the next suggestion, and after three a month. One line offers to stop them altogether. |
| Doesn't answer | The suggestion goes after ten minutes, or with its tab, and the page waits a week |
| Keeps a card | Back to one a day at most |
| Turns "Let Mini suggest cards" off in the card dialog | None, until it is on again |

None is shown while Mini is locked, presenting or shared, in Do Not Disturb, in a focus block, or while the sidebar is put away.

**What stays private.** All of it happens on the device, and the agent has no part in it unless the person lets it pick the parts (below).

- The looks, and which part changed, are in memory only: a number for each place on the page, never its words. They go with the switch, with a restart, with another workspace and with cleared history.
- What is kept is when Mini last asked, how it went, and a mark for each page that was turned down. The mark doesn't say the address.
- Never a private or an agent's tab, a page that asks to sign in, one that already has a card (a ready-made one too), or a site on Mini's list of banks, health, mail and sign-in pages or on the person's own list of sites never to keep.

**Why not in Recipes or on the home page.** "Ideas from what you repeat" goes by Mini's log of actions, and looking at a page is not in it, by design. The home page's "The next thing" is seen when nothing is open, and a card is wanted at the moment the person leaves the page for the fifth time. The suggestion takes its form from there: one thing, the reason, one press, Not now.

**Who picks the parts.** Mini, on the device. "Let Mini's agent pick what they show", under "Let Mini suggest cards" in the card dialog and off to start, gives the choice to the agent, which can do better on a crowded page. It changes only who chooses:

- When a card is about to be suggested, and at most once a day, the Browser asks the Agent (`agent.ask.v1`, reading only and writing nothing). It sends the site, the page's title and up to 160 characters of each of up to 20 likely parts, and which of them changed. The dialog says so beside the switch, and that it uses some of the person's usage and stays in the Agent as a chat.
- The agent answers with numbers of that list. Anything else counts as no answer, so a page can't put words or a part of its choosing on a card through it.
- With no Agent, no model, no answer in 40 seconds, or none it would show, the device's own pick stands.
- All the limits above hold, and still nothing is kept without a press. Only the person's switch turns it on: a card in a file, the agent and other apps can't.

No permission was added: the Browser could already ask the Agent, and the reason it gives for that now names this.

## Follow a card in the top bar

"Follow its card in the top bar" in a tab's menu keeps one card in sight as an activity in the top band, read again every 15 seconds (`ui/shell/src/frame/sidebar/followCard.ts`). It stops from the same menu or from the band, when its tab closes or turns private, when the page has no card any more, when the switch goes off, and after eight hours.

An app's activities go through the host, to a paired device and to the menu bar. This one doesn't: the shell makes it in its own window (`shellActivities` in `state/islandActivities.ts`), so what the page says stays there. It is not drawn while Mini is locked, presenting or its window is shared.

## While a tab is asleep

A card for a sleeping tab shows what its page said last. "Refresh while the tab is asleep" in the card's dialog changes that for one site, after asking: "Let cards open shop.example in the background?" Then a look at the card that lasts two and a half seconds opens the tab's own page, without sound, and the card fills from it as from any open page, in the page's own look. Half a minute after the last look the page goes back to sleep (`apps/browser/src/cardRefresh.ts`).

- It is the tab the person already has, at the address it already has, with the sign-in it already has. No other address is opened and nothing is fetched beside it, so the Browser gains no permission.
- The site sees a visit. That is why it is asked, for each site, and why the list of allowed sites is in the dialog, to take back.
- One page at a time, the same one at most every five minutes, never a private, an agent's or a snoozed tab, and nothing for a pointer that passes by.
- A card in a file can't bring the setting, and the agent can't turn it on.

The first design fetched the page without the sign-in instead. It needed a permission for every website, and could show neither a signed-in page nor one that its own scripts draw, which is most of what people want on a card.

## Share a card as a file

"Save as a file" in the dialog writes the card's data and nothing it read. "Add from a file" reads such a file as strictly as Mini's own storage does and shows, before anything is added, the site it is for, each part it would read, and how it looks on the page if that page is open. Add keeps it; only then does it read anything by itself. It can do no more than a card made here, and it can't bring the setting for a sleeping tab with it (`apps/browser/src/core/siteCardFile.ts`).

## A card in a window of its own

Expand on a hover card, a drag of the card's content out of it, or "Open its card in a window" in the tab's menu puts one card in a window of its own. The window has no title bar: the card fills it, edge to edge, in the page's own look where the card has one. It stays above other windows, on every desktop space, and goes on any screen. A press anywhere in it moves it and a double press opens the page; the site's name and two buttons, Open the page and Close, come up while the pointer or the keyboard is in it. It can be made any size, and the card scales with it.

| Part | Where |
|---|---|
| The window, its place and the drag | `crates/mini-desktop/src/native/live_card.rs`; the main window alone may ask: `livecard.open {w, h, held?, back?}`, `livecard.carry`, `livecard.drop`, `livecard.close` |
| When it opens and goes, and reading the page | `ui/shell/src/frame/sidebar/floatCard.ts` |
| What the two windows say to each other | `ui/shell/src/state/floatCard.ts`, a BroadcastChannel only Mini's own windows can open |
| What it draws | `ui/shell/src/pages/livecard/` (`?livecard=1`) |

While the card is dragged out, the desktop moves the window to the pointer itself, so two screens of different scales need no arithmetic in the page. On Wayland an app may not place its windows or keep them above others: there it opens where the desktop puts it. In a plain browser (`mini serve`) it is a small browser window, which has the browser's own bar.

The card's window asks every three seconds, not the main one, because a main window behind others has its timers slowed. The page of the tab is not put to sleep on its own while the window asks (`apps/browser/src/cardInSight.ts`); a page that is behind others may still update itself less often, as in any browser. The window goes away when the person closes it, the tab closes or turns private, the page has no card any more or the switch goes off, and by itself when Mini no longer answers. While Mini is locked, presenting or shared it is gone, and it comes back to its place after. It never reads Mini's state or calls the host. It is not kept across a restart.

## From Builder

"Live card" is one of the things to make in Builder's New… while the switch is on; the shell tells Builder, as it tells the Browser (`labs.sitecards {on}`). The person says what they want to see and which website. Builder opens the Browser with both (`{ url, liveCard }`), and the card's dialog opens over the page with their words in its box: they press Ask the agent or pick the parts, see the card, and save it. Only a site and not a page of it: the tab they used last there is taken, where they are signed in.

Builder reads no page, makes nothing and keeps nothing (`apps/builder/src/core/liveCard.ts`), and the words only fill the box (`apps/browser/src/core/cardWish.ts`), so another app that opens the Browser this way gains nothing without the person's own presses.

What this does not do: put a live part of a website inside an app that Builder makes. That app would receive what a signed-in page says, which no app does today, so it needs its own permission and its own question to the person.

## Next, each behind the same switch

1. Cards made by an app of Mini's, and live parts of a website inside an app. Both need a permission of their own.
