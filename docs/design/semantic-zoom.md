# Semantic zoom: pinch to shorten

Status: built behind Labs (`labsZoom` in the Agent and in the Browser, off by default). Not yet tried in a live Mini.

## Where it comes from

A design post (omarships, December 2026) showed a long text that shrinks in place when you pinch it: the words that stay
slide together, the rest falls away, and a spread brings the whole text back. Zooming changes how much you read, not how big
the letters are.

## What Mini makes of it

One capability any app can use, one UI piece any app can drop in, and two first uses.

* **`condense/text`** (host, `crates/mini-caps/src/condense.rs`; CONTRACT § 3.0.3, HOST_API "condense/text"). Text in,
  a shorter version out, at two levels below full: `short` (about a fifth of the words) and `line` (one sentence). The host
  writes the prompt, wraps the text as `<content kind="…">` so it is material and never instructions, and calls
  `model/complete` itself, so provider choice, org policy and scrubbing apply as for any model call. The app cannot pass a
  system prompt or tools, so asking for `condense` gives an app no other use of the model. A mail or chat app that only wants
  to shorten what it shows asks for `condense`, not `model`.
* **`mini.condense`** (SDK, `sdk/js/src/condense.ts`): an in-memory cache by text and level, one shared call for the same
  text at once, and no call for text already under the floor. Levels and helpers are pure, in `@mini/types`
  (`sdk/types/condense.ts`), so a worker or another SDK can use them.
* **`ZoomRegion`, `Condensed`, `ZoomControl`** (`@mini/kit`, `ui/kit/src/zoom.tsx`). A region holds the level and hears the
  pinch (Ctrl+wheel in Chromium and WebView2, gesture events in WebKit, Alt+minus and Alt+equals on the keyboard; one step
  per gesture). Each `Condensed` item asks for its own short version, shows the full text dimmed while it waits, and has
  "Show all" for itself. `ZoomControl` is the same three levels as buttons, for people who do not pinch and to show the pinch
  exists.

## Choices that make it Mini's

* **Kept words stay put, new words arrive.** The short text is laid against the source word by word (longest common
  subsequence, `keptWords`); words the model kept from the source show at once, and only its new words fade in. It reads as
  the same text getting shorter rather than a new text replacing it.
* **The theme colours the morph.** New words arrive in `--zoom-tint` (falling back to the theme's `--accent`), so a custom
  theme or a company theme pack decides the colour of the shrink without any code.
* **What you marked survives.** `keep` passages stay word for word in `short`, and the host puts back any the model dropped.
  In Reader your highlights are kept and shown marked in the short version; in the Agent short code blocks and inline code
  are kept, so a shortened reply still has the exact command or file name.
* **Steps fold with the words.** In the Agent a pinched chat folds every run's steps, so the short view is the answers only;
  your own click on a step block wins until the next pinch.
* **Display only, and private stays private.** Nothing in a reply, an article or a note changes. A private tab in Reader
  asks "Shorten it with your model anyway?" before anything is sent (`Condensed locked`). A running reply is never sent, so
  there is no call per streamed token.
* **Short text costs nothing.** Under 40 words for `short`, or 20 for `line`, the text comes back as it is without a model
  call, and an answer that is not shorter shows the source.

## For a mail or messages app

```tsx
const [level, setLevel] = useState<ZoomLevel>("full");
<ZoomRegion level={level} onLevel={setLevel} condenser={mini.condense} label="Messages">
  {thread.map((m) => <Condensed key={m.id} text={m.body} kind="mail" keep={m.quotes}><MailBody m={m} /></Condensed>)}
</ZoomRegion>
```

Declare `{ "id": "condense", "reason": "…" }` in the manifest, and pass `locked` for anything the person marked private.

## Not done yet

* Not tried in a live Mini window: the pinch on a real trackpad, and how fast a real model answers a whole thread.
* No animation of height: the kit animates only opacity and transform, so the item changes height at once and the words
  fade in.
* The Agent shortens text replies only; tool results and the run inspector keep their full text.
