# Board kits: people make the look, the objects and the scenes of their boards

Date: 2026-12-24
Status: making, using, saving as a file and sharing with a workspace or project are built behind Labs (Builder setting `labsBoardKits`, off by default). Publishing to a whole organisation or in the public list is not built; § 6 lists what it needs.

## 1. What it is

A board kit is data that changes what an agent's session board looks like and what it can draw. Mini's own kit stays underneath.

| Part | What it does | Limit |
| --- | --- | --- |
| Colours | One for each meaning (a store, a limit, a risk…). A colour changes; what it stands for does not | must show the object's black lines, 3 to 1 |
| Words | What a team calls each kind of card: "Pantry" instead of "Data store" | 16 characters |
| Objects | Small pictures made of 2 to 16 shapes, one of which can show a real value | 24 |
| Scenes | Boards to start from, each with a sentence that says what work it is for | 8 |

The format, its check (`checkKit`) and the drawing are in `ui/boardkit/src/kit.ts` and `made.ts`. A board keeps the look it was first drawn with and the objects on it, so it stays the same for others, and after a kit is changed, deleted or another one is chosen.

A new kit is checked in full. One that is kept already is asked only for what drawing needs (`checkKit(kit, { kept: true })`): a later Mini may bring a ready object with the name of a made one, and then the made one goes on standing for itself. A kit that this Mini cannot read at all is listed, so that it can be deleted.

```mermaid
flowchart LR
  P[Person in Builder] -->|by hand or in words| K[Kit, as data]
  K --> C{checkKit}
  C -->|what is wrong, in sentences| P
  C -->|canvas.kit.save.v1| S[Canvas keeps it on this device]
  S --> A[Agent reads its objects, words and scenes]
  A --> B[Board]
  K -->|.boardkit.json| F[Another person opens the file]
  K -->|Share| T[The team's shelf: a room of Builder]
  T -->|checkKit| M[A teammate uses or copies it]
```

## 2. Where it is made

Builder › New… › Board kit, beside App, Add-on, Theme and Widget. Themes are made in the same sheet, so people look for a kit there. The form is on one side and the board it makes on the other, in light or dark, and every change shows at once.

- **Look:** a ready colour set, or each colour, and the person's words.
- **Objects:** `Describe an object`, then `Draw it`. The 34 ready objects are listed below.
- **Scenes:** see § 3.
- **Use on my boards** checks the kit, gives it to Canvas and draws new boards with it. **Keep** only stores it. **Save as file** needs neither Canvas nor Mini.
- The kit being made stays while Builder is open, so closing the sheet loses nothing. Going to the list, opening a file or starting another kit asks first when something is not kept yet.
- A file or a teammate's kit with the id of one that is here, and other contents: `Replace mine` or `Keep both`.
- A colour that is close to a shape's colour gets a warning in words, and can still be used.
- With the Labs switch off, `New…` offers `Board kit` only while a kit is in use, so that a person can stop using it.

## 3. Scenes are for any kind of work

A scene is an ordinary board description without results. Nothing in the format, the form or the prompt names software: the same fields hold a wedding, a garden, a sales plan or a database move.

- **By hand:** a name, `Use for`, the goal, then cards. Each card has a title, a kind, an object, and links to other cards. Nothing is filled in for the person: what is still empty is asked for when they press Keep.
- **In words:** `Describe a scene` gives the model the board guide with this kit's objects and words. It is told to say what each place is for and to leave out numbers, dates and results. Steps and thinking are dropped, because they belong to one piece of work. A kit that holds them is refused, so that a file or a teammate cannot put a step into an agent's plan.
- **When it is used:** the agent sees each scene's name and `Use for`, picks one when the work fits, and fills it in. It can remove cards. The answer to its first drawing lists every word on the board that is still the scene's (goal, titles, values, notes, facts), and says to change what does not fit. When none fits it describes a board itself.
- **Tags** on cards keep Mini's words, or the kit's. The guide tells the agent to send its own when they are not words of this work: "Ingredients", "Guest list", "Chapter 2".

## 4. Asking the model

`core/modelAsk.ts` is shared with the theme maker. A reply is checked with the same check that Canvas uses. What is wrong goes back in sentences, twice at most. After that the person reads one plain line. Nothing from a reply is run: the preview is an SVG written by `@mini/boardkit` from checked values and shown as an image, where scripts do not run.

## 5. Choices made here

| Choice | Why | Instead of |
| --- | --- | --- |
| Canvas keeps the kits; Builder calls `canvas.kit.*` | Canvas draws the boards, so there is one copy | a second store in Builder |
| One kit is in use at a time, on this device | One thing to understand | a kit for each project |
| A team's kits are a room of Builder, one entry for each person and kit | works today, with the roles the workspace has; nobody shares over a teammate's | a new kind of package |
| A removed object becomes a sign in the scenes that showed it | the scene still opens | refusing to remove it |
| A colour that is too dark is refused with a reason | the object's lines would vanish | changing it silently |
| `Board kit` is not one of `KINDS` | those four make packages; this makes data | a fifth package kind today |
| A file is `{"kind": "boardkit", "kit": {…}}` | a theme file has the same shape, and one can't be taken for the other | a bare kit |

## 6. Sharing

### With a workspace or project: built

`apps/builder/src/core/kitTeam.ts`. When Builder is open in a team workspace or project, the form has `Share with <its name>`, and the list has `From your team in <its name>`.

| | |
| --- | --- |
| What is shared | only the kit on which someone presses Share, with the name they go by there. Nothing else, and nothing from a personal copy |
| Where it is | the room `board-kits` of Builder in that workspace or project, kept by the portal like a shared board |
| Who sees it | everyone who can open Builder there and has Board kits on, at once and without a review |
| What they can do | `Use` it (it goes to their own kits), or `Copy to edit` (a kit of their own) |
| Who can take it back | whoever may write there, the person who shared it included. Those who use it keep their copy |
| Roles | a guest or viewer can use and copy, not share or take back (`capabilities.canWrite`; the portal refuses it too) |
| Limits | 64 KB for a kit, 4 MB and 2,000 kits for a room. A kit that is too big says so |
| Trust | every kit read from the room goes through `checkKit` and is never run. One that fails is not shown |
| Without a connection | a shared kit waits on the device, and its row says so |

The name beside a kit is the one its entry holds. A teammate with changed software could write another name there.

A kit that is shared does not change by itself on other devices: after a change it is shared again, and people press Use again.

### With an organisation, or in the public list: not built

A whole organisation or a public list still needs the pack type below, and an approval. The portal takes packages, and a package that carries only data must be a pack of a known type. `boardkit` is not one, so a kit cannot be published today. Putting it in a pack of another type would show people "Theme pack" for something that is not a theme, so it is not done.

A `boardkit` pack type needs:

| Where | Change |
| --- | --- |
| `crates/mini-contract/src/kinds.rs:57` | add `"boardkit"` to `PACK_TYPES` |
| `crates/mini-contract/src/kinds.rs`, `PackBlock` and `validate_pack` | a `boardkit: Option<Value>` field; add it to `have`, `needs` and the object check |
| `crates/mini-contract/src/schema.rs:223` | the `boardkit` property and an `allOf` rule; then write `manifest.schema.json` again |
| `sdk/types/kinds.ts:18` and `packProblem` | the same type, field and messages. The two sides share `sdk/js/contract/kinds.cases.json`: add cases for a good kit, a missing block and a block with the wrong type |
| `tools/templates/kinds.json`, `packTypes` | a template, so `mini app new --kind pack --pack-type boardkit` works |
| `ui/shell/src/pages/library/logic.ts` | the label "Board kit" in `PACK_TYPE_LABEL` |
| `crates/mini-host/src/api.rs`, `list_apps` | Canvas has to read installed kits, and an app gets rows without manifests. Either add the block to the row of a `boardkit` pack, or have the shell hand kits over, as `readInstalledPacks` in `ui/shell/src/state/themePack.ts` does for themes |
| `apps/canvas` | list installed kits beside the person's own, read only, each through `checkKit` |
| `apps/builder`, `KitMaker` | `Share with project`: build the package and send it with `POST /api/v1/packages/publish` as `workshopStore.submit` does. A kit has no fixture to replay, so that step has to be skipped for packs |

**Older versions.** A Mini from before this refuses the package, because it does not know the type. The pack has to set `minHost`.

**Permissions.** The portal's own rules then hold with no new ones: a project maintainer publishes and others send it for review, a workspace or organisation admin approves (docs/design/app-kinds.md § 5.4). A kit asks for no capability.

**Order.** The contract and the types first, on their own. Then Canvas reading installed kits. Then the button in Builder.

## 7. Not done

- Nobody has used the maker in a running Mini or in a real browser. Tests run it in happy-dom with a scripted model.
- An object can't be edited shape by shape. It can be described again.
- A scene's checks, notes and values come from `Describe a scene`; the form edits only cards, kinds, objects and links.
- Checks in `checkKit` are worded for agents, so a person may see a card's id in one.
