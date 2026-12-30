# Letting people link your app's items (`linked.items`)

A person can link an item of one app to items of others: a bill to its note and its event. Then "Linked items" in the view's options goes
from one to the other, and an assistant can follow it too. Your app keeps **owning and storing** its items. Mini keeps only which two belong
together, by your app's id and the item's key, and asks your app what the item is called each time.

The apps that take part today, and what each gives, are in `docs/design/item-links.md`. The shapes and helpers are in `@mini/sdk/linked`.

## 1. Give each item a key

- Something only this person has: `mineKey(id)`, which is `mine:` and your own id, the one your actions give.
- Something the team shares: the key you give to `mini.shared.show`.

At most 120 characters, and the same for as long as the item lives, also while the person shares it with the team. An app that moves the item
to the team and gives it a new id keeps the old one with it, as Chores does (`moved:`), so that an earlier link still opens.

When one place holds two kinds of things, put a word in front: `s:9`, `task:9`. The plain id your actions give still finds it.

## 2. Say what a key is called

Declare it, and answer one action: your action namespace followed by `.linked.items.v1`, with `"sideEffect": "none"` and
`"handler": "worker"`.

```json
"provides": [ { "id": "linked.items", "version": "1.0.0" } ]
```

```ts
import { linkedItems, mineKey, whoAsksLinked } from "@mini/sdk/linked";

async "plants.linked.items.v1"(input, ctx) {
  const who = whoAsksLinked(ctx.actor, ctx.task);     // "person" or "assistant"; anybody else is refused here
  const plants = (await all(ctx)).filter((p) => who === "person" || !p.private);
  return linkedItems(input, plants.map((p) => ({ key: mineKey(p.id), title: p.name, kind: "Plant", detail: p.room })));
}
```

The input is `{ keys }` (at most 100) or `{ query, limit? }`, and `linkedItems` answers both. Its `unattended` is true for a run that nobody
is in; declare it, and give such a run no more than your other actions do. The output is `{ items: [{ key, title, kind, detail?, was? }] }`:

| Field | What it is |
| --- | --- |
| `title` | One line, at most 120 characters. |
| `kind` | What it is, in a word: "Plant". |
| `detail?` | A few words to tell it from another, at most 120 characters. |
| `state?` | For the preview, how it stands: `{ label, tone? }`. `label` is a word or two ("Done", at most 24 characters); `tone` is `neutral`, `ok`, `progress` or `warn`. |
| `facts?` | For the preview, up to four plain things: `[{ label: "Room", value: "Kitchen" }]`, the label at most 24 characters and the value 80. |
| `was?` | Up to four other keys that this same item had, or still answers to. See below. |

`state` and `facts` are optional: an app without them goes on as it is. Name them in your action's `output`. The rule for `detail` holds for
them too, and it is stricter than it looks: never an amount, an address, a phone number, a code, or a line of what the person wrote.

**Leave out** a key that is gone, and one this caller may not see. Say no more about it: Mini has the same words for both, so that nobody
can tell them apart. Think of a shared screen: a name and a day, never an amount, an address or a line of the text.

**When an item gets another key**, as when a person's own becomes the team's, give the old one in `was`: `{ key: "bins", was: [mineKey("mybins")], … }`.
`linkedItems` then answers a link that was made with the old key, and says in `now` which key the item has today, so what was linked before stays
linked and is shown once. Name `was` and `now` in your action's `output`.

Answer within 4 seconds. Mini waits no longer.

## 3. Name the item your view shows, and open one

```ts
mini.shared.linkable(open ? { key: mineKey(open.id), title: open.name } : null);
mini.shared.onOpen((key) => {
  const id = mineId(key);
  if (id) openMine(id); else openShared(key);
});
```

`linkable` offers "Linked items" to this person and tells nobody else. `onOpen` is the one you may have already for a teammate's link. When
the item is not there, say so in one line. When the person has typed something that is not saved, keep it: open the item after they are done,
or ask first. Never open a team's item for a `mine:` key, or the person's own for a bare one: a link can come
from a stranger.

### A button of your own

```ts
<Button onClick={() => mini.shared.showLinked()}>Linked items</Button>
mini.shared.showLinked({ add: true });   // straight to the search for one more
```

It opens Mini's own list for the item `linkable` named. Your app hears nothing of what is in it or what is chosen there.

## To link items from your own code

Use `platform.items.link.v1` from an agent or a recipe that works for the person. Another app can't call it, or read what is linked. How it all
fits together is in `docs/design/item-links.md`.
