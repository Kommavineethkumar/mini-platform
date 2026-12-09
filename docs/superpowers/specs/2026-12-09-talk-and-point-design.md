# Talk and point: marks while you talk to Mini

Status: built behind Labs, off by default (9 Dec 2026). Nothing was looked at in a running Mini.

## Intent

While Voice listens, the person can point at what they mean instead of describing it. A click drops a numbered pin on
whatever is under the pointer; a loose loop drawn with the mouse marks an area, in red ink, and a small red "Captured" tag
appears once a picture of that area came back. When they stop talking, the words and the marks go to the Agent as one
message: "make this [1] bigger and put that [2] under it", with a short list saying what each mark is on and the pictures
attached. The reference is a demo of a floating voice pill that does the same over a whole desktop.

## Goals

- Works over Mini's own window: app panes (any app) and Mini's own parts (sidebar, pane headers, the band's parts the
  part registry names).
- Marks are numbered in the order made; Esc takes the last one back.
- A mark's number lands in the sentence where it was made when Voice has timing for the words; otherwise the marks are
  listed after the words with the second they were made.
- A region carries a picture when the app under it can share one (today only the Browser, never from a private tab);
  otherwise it stays a region with a quiet note, never an error toast.
- Off: no layer, no command to Voice, no change to how Voice hands words to the Agent.

## Non-goals (this round)

- Marking outside Mini's window, or in pop-out windows.
- Pins on the top band itself: the layer starts under the band so the island's Done and Mute stay pressable.
- Pictures of ordinary iframe apps (the shell cannot read another origin's pixels; same limit as Lasso).
- Sending a marked sentence to a named bot ("ask Sam to …"): marked sentences go to the Agent's panel.

## Approaches considered

1. **The shell keeps the marks and tells Voice; Voice sends (chosen).** The shell already knows the window (frames,
   parts, the Browser's page, Lasso's capture). Voice already owns the moment the words are final, their timing, and the
   hand-off. The shell pushes the current marks to Voice with a shell → app command on every change; Voice merges them into
   the words when it sends. Uses only message kinds both sides already speak (`command` to Voice, `openView` from Voice);
   no new bridge message, no SDK change, no manifest or permission change.
2. Voice tells the shell its final words and the shell sends through the `ask.agent` intent, like Lasso. Rejected: it
   needs a new app → shell request and reply in the bridge and SDK, and the Agent opens an `ask.agent` intent with the
   words in the composer, unsent (`apps/agent/src/core/launch.ts` drops `send` for intents, on purpose: any app may send an
   intent). That would change what Voice does today, which is send.
3. Give `agent.ask.v1` images. Rejected: it widens the Agent's action surface for every caller.

## Parts

### 1. Switch

`labs.talkpoint`, a core setting, off by default (`ui/shell/src/state/labs.ts`, `labSignals.ts`), with Settings search
keywords "Talk and point" and "Point while you talk" landing on its row.

### 2. Knowing when Voice listens

Voice publishes its session on the `voice.session` link whether or not anyone consumes it. The link broker
(`state/islandLink.ts`) gained `onState(link, appId, data)`, called for every published state and with `undefined` when the
provider leaves. `state/talkPointLive.ts` follows only `dev.mini.voice`'s session: listening is phase `listening`, not muted.
Leaving listening (the words are being sent, a mute, the end) clears the shell's marks without telling Voice, which is
sending them.

### 3. The layer

`frame/TalkPointOverlay.tsx` + `talkPoint.css`, mounted beside Lasso's capture layer in the main window. Up only while the
lab is on and Voice listens, and not while Lasso's capture, pointing, the layout editor or the voice stage is up. It holds
the occlusion (`useOverlayHold("talk-point")`) so it sits above native pages, starts under the top band, and shows the hint
"Click to pin, draw to capture · Esc undoes". A press that moves less than 6 px is a pin; a loop whose box is 12 px or more
on each side is a region (a thinner stroke is a pin at its middle). Each mark is a list item with an accessible name
("Mark 2, area on Browser, example.com, captured"); new marks and undos are announced politely.

Esc: the island's own Escape handling (`frame/voice/IslandHost.tsx`, which would end the session) and the layer both ask
`escapeTalkMark`, which undoes once per key press. With no marks Esc does what it always did.

### 4. What a mark records

```ts
interface TalkMark {
  n: number; kind: "pin" | "region";
  at: number;          // epoch ms
  ms: number;          // since listening started
  box: { x; y; w; h }; // window CSS px; a pin has w = h = 0
  on: string;          // "Notes", "Browser, example.com/path", "Browser, a private tab", "Mini: Sidebar"
  app?: string;        // app id under it
  picture?: { mediaType; data };  // regions only
  note?: string;       // why a region has no picture
}
```

`on` comes from the frame under the mark (Lasso's `frameUnder` over the visible frames) and, for the Browser, from the
`toolbar.state` it already publishes to the band (host and path, never the query; a private tab is named as one). Off any
frame it is the part registry's name for the part under the point (`point.ts` `targetAt`, `partName`).

### 5. Pictures

A region asks the frame under its box for a picture through Lasso's path: `lasso.capture` over `callFrame`, checked with
`checkCapture` (`state/lassoCapture.ts`). A private Browser tab is never asked. At most 4 pictures per message and
2 × `MAX_CAPTURE_BYTES` in all; past that the region keeps a note. A failure, a timeout, or an app that does not answer
becomes a note on the mark ("Notes can't share a picture of that area") and a quiet "No picture" tag.

### 6. Shell → Voice

`command voice.marks {since, marks}` (`TALK_MARKS_COMMAND`), sent to Voice's session frame on every change while it listens:
a new mark, a picture that came back, an undo. An empty list is sent only to take marks back (undo to none, the lab turned
off). A region still waiting for its picture is sent with the note "the picture was not ready in time" and sent again when
it lands. The shape, its check (`parseTalkMarks`) and the message builder live in `@mini/types/talkPoint`, shared by both.

### 7. Voice's hand-off

`apps/voice/src/controller.ts`: each listening turn starts with no marks and records the interim words with their times.
`setMarks` keeps only marks made since this turn started, and only while its words are still to be sent. When the words
are final (after the existing echo and non-speech checks):

- no marks: exactly as before (the headless `agent.ask.v1` when available, else the panel hand-off);
- marks: `talkPointMessage` builds the prompt and Voice opens the Agent's panel with it through the same `openView`
  hand-off it already uses (`prompt`, `send: true`, `source: "voice"`), plus `attachments` in the shape the Agent's launch
  takes (`{kind: "image", title: "Mark n", mediaType, data}`), and says "Okay, asking the agent with your marks."

The prompt: the words with each mark's number placed after the words heard before it (the heard word count is scaled to
the final words, since recognition revises as it goes), a blank line, "Marks:", one line per mark:

```
make this [1] bigger and put that [2] under it

Marks:
[1] pin on Notes, 0.9 s into the sentence
[2] area on Browser, example.com, 1.9 s into the sentence, picture attached as "Mark 2"
```

With a recording transcribed at the end (no interim words) the numbers are not placed and only the list says when.

## Constraints

- No new permissions or capabilities for any app, no new host capabilities, no change to `agent.ask.v1`.
- Voice's version is not bumped and the catalog is not repacked, as with the other Labs app changes on this branch.

## Not built

- Marking in pop-out windows and on the top band.
- Pictures from apps other than the Browser.
- A marked sentence to a named bot, and a spoken answer for it (the panel runs it).
- Whether the Browser's capture answers while its native page is swapped for a picture by the occlusion hold was not
  checked in a running Mini; if it does not, regions arrive with the "could not share a picture" note.

## Second step (9 Dec 2026)

- Pins show what they point at: a pin over a frame that shares pictures asks for a 320 × 200 px area around it, moved to stay
  inside the frame, and the mark carries `spot` (the pin's place in the picture, as fractions). The Marks line says
  `picture attached as "Mark n" with the pin 50% across and 40% down`. A pin without a picture says nothing about it.
- Areas come first: an area that finds the four pictures full takes the newest pins' places; the pins stay with a note.
- `to: {instance, view: "panel"}` on `voice.marks` names an Agent `panel` view on screen (a Pair split's Agent first, else the
  focused one, else the only one). Voice opens its usual `panel` / `sidebar-panel` view with that `instance`, so the shell
  delivers the words to the open view and falls back to the side panel when it is gone. Only with marks.
- Still no new bridge message, permission or host capability: `instance` is an existing `openView` field.

