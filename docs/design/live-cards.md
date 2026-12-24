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

The Browser also reads a tab once as the person leaves it, so a tab that falls asleep later still has something to show. That stays in memory and goes with the tab or its address.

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
- Open, wake, load or fetch a page.
- Show while Mini is locked, while presenting, or while the screen is shared.
- Store what it read, or send it anywhere. Only the card itself is kept, in the Browser's storage for that workspace.

No permission was added for any of this.

## Next, each behind the same switch

1. Describe a card to the agent. It suggests one, and it is saved only after the person sees it filled in.
2. Follow one card in the top bar.
3. Share a card as a file. Opening one shows the site, the parts and the preview before it is added.
4. Cards for sites that aren't open, from a feed or the site itself, after asking once for each site. This one is a new permission.
