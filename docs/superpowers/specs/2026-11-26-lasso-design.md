# Lasso: configurable actions on a selection

Status: approved to build without per-phase sign-off (26 Nov 2026).

## Intent

Select text in any mini app or on a Browser page, or drag out a region of a page, and a small panel appears next to it.
The panel lists the person's own shortcuts for what is selected, plus a text box for a one-off question. A shortcut can
ask the Agent with custom instructions, hand the selection to another app (save to Notes, run a recipe, any app action),
copy it, or open a URL built from it. Which shortcuts show depends on the app or the page address. The model is Aside's
Lasso; the look follows the reference screenshot the person supplied.

## Goals

- Works in every mini app, not only the Browser.
- Text selection and region image both feed the same panel.
- Shortcuts are the person's: add, edit, reorder, disable, delete, pick an icon, limit to apps or URL patterns.
- A prompt's answer shows in the panel by default; a setting (and a per-shortcut override) sends it to the Agent app.
- Nothing leaves a private Browser tab.

## Non-goals (this round)

- Region capture over an ordinary iframe app. The shell cannot read another origin's pixels and the desktop has no
  whole-window capture; only apps that own native pages (the Browser) can answer a capture. Other apps get a plain notice.
- A system-wide gesture (hold a modifier and circle). A shortcut key and a Palette command start region capture.
- Sharing shortcut lists between people or workspaces.

## Approaches considered

1. **Shell-owned panel, selection reported through the SDK bridge (chosen).** One panel, one settings list, every app
   gets it by rebuilding against the SDK. The app only reports what is selected and where.
2. Each app draws its own panel with a kit component. Rejected: per-app drift, and the panel could not sit above an
   app's native pages without each app handling occlusion.
3. Browser-only, extending the page context menu. Rejected: the request is explicitly for any app.

## Parts

### 1. Selection report (SDK → shell)

`sdk/js/src/selection.ts`, installed by `createMini` in every app frame. On `selectionchange` (debounced 120 ms) and on
`mouseup`/`keyup` it posts

```
{ type: "selection", text, rect?: {x,y,w,h}, editable?, url?, title?, private? }
```

`text` is trimmed and cut to 4,000 characters; empty text means "cleared". `rect` is the selection's bounding box in the
frame's viewport, CSS pixels. Password fields are never reported. An app may call `mini.ui.reportSelection(...)` itself
for content the DOM listener cannot see; the Browser does this for its native pages (part 4). The shell validates the
message in `state/bridgeMsg.ts` and drops anything malformed.

### 2. Shell panel

- `state/lassoActions.ts` (pure, unit-tested): the shortcut model, built-ins, filtering, template filling, prefs parsing.
- `state/lasso.ts`: signals for the current selection, the open panel, the run in flight; running a shortcut.
- `frame/Lasso.tsx` + `frame/lasso.css`: a small chip beside the selection; a click opens the panel (shortcut rows, text
  box, settings button, answer area). Holds an occlusion lease while open so it sits above native pages.

```ts
interface LassoAction {
  id: string; label: string; icon: string; enabled: boolean; builtin?: boolean;
  on: "text" | "image" | "any";
  run:
    | { kind: "prompt"; template: string; answer?: "panel" | "agent" }
    | { kind: "copy" }
    | { kind: "url"; template: string }
    | { kind: "intent"; intent: string; handler?: string }
    | { kind: "action"; action: string; input: string };   // input: JSON text with placeholders
  scope?: { apps?: string[]; urls?: string[] };            // empty = everywhere; urls are glob patterns
}
interface LassoPrefs { enabled: boolean; answer: "panel" | "agent"; actions: LassoAction[] }
```

Placeholders: `{text}`, `{url}`, `{title}`, `{app}`. In a URL template they are percent-encoded; in an action's JSON
input they are JSON-escaped. Built-ins: Summarize, Translate, Explain, Copy, Search the web, Save to Notes, Ask the Agent,
Add to People. Prefs live in the core setting `lasso`.

"Add to People" (`state/lassoPeople.ts`) is the one built-in that is not always there. It shows only when People is installed
and on, and the selected text plainly holds someone's contact details: an email address or a number written like a phone
number, some words besides, under 600 characters and at most 12 lines. Dates, prices, order and account numbers, addresses of
machines, code and lists of people do not count; when in doubt it stays away, since "Send to…" is still there. The test runs in
the shell on the selection the panel already has, so a private selection or a password field is never looked at. Its press opens
People's Add form through the usual intent delivery, with no chooser, and nothing is saved before Save. It comes last, and moves no
other row: when ten rows are there without it, it waits behind "More…" at the end, unless the person moved it up in Settings.

Running:

- prompt, answer in panel: `agent.ask.v1` invoked as the person; the panel shows progress, then the answer, with Copy
  and "Continue in Agent" (opens the run's conversation).
- prompt, answer in Agent: the Agent panel opens with the prompt and the selection attached, and sends.
- intent: delivered through `/api/v1/intents/deliver` as the app the selection came from, so the receiver's rules apply.
- action: `api.invoke` as the person. The person wrote the shortcut and pressed it, so no second prompt.
- copy, url: done in the shell.

### 3. Settings

A "Lasso" section in Settings: on/off, where answers show, and the shortcut list with an editor (label, icon, kind and
its fields, text/image/any, app and URL scope), reorder, disable, delete, restore built-ins.

### 4. Browser pages

The Browser's pages are native views, so the SDK listener cannot see their selection. While a normal (non-private) tab
is visible the Browser reads the page's selection and its rectangle, and reports it with the page's `url` and `title`.
Private tabs report nothing.

### 5. Region image

A shortcut key and a Palette command put the shell in region mode: a drag rectangle over the window. On release the
shell asks the frame under the rectangle (`lasso.capture {x,y,w,h}`) for a picture. The Browser answers by capturing
that area of the visible page, and refuses for a private tab. The panel then opens with the image as the selection and
shows shortcuts whose `on` is `image` or `any`. `agent.ask.v1` gains an optional `images` input so a prompt can carry it.

## Constraints

- The working tree holds other people's uncommitted work. Touch only what this needs; never revert or reformat around it.
- Apps bundle the SDK at build time, so the catalog is repacked at the end.

## Build order

1. SDK selection report + bridge validation; the pure shortcut model with tests.
2. Shell panel and running shortcuts (text).
3. Settings section.
4. Browser page selection.
5. Region capture and image prompts.
6. Type-check, lint ratchet, tests, repack; docs (CONTRACT § 5, PARITY_PLAN B23).
