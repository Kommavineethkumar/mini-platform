# The menu bar window: ask, see, start

Date: 2026-12-24
Status: the owner chose the direction from a clickable design; details marked "my call" were chosen by the builder.
Builds on: `2026-11-21-menubar-island-design.md` (the glance model, approach B). That relay is unchanged; this replaces the popover's layout and adds to the model.

## Why

The window had one fixed size, so a single pinned action hid the calm message and left an empty middle. It said "Up to date" while the Agent worked, because the Agent posts no island activity for a chat's run. Every tile opened the main window: it was a launcher.

## What it is

Three views of one window.

- **Home.** The box on top (Chat, Build, Note; ⌘1 to ⌘3), then Needs you, Working now with Stop, Pick up where you left off, status, pinned actions and Find anything in Mini. With nothing to show, three starters that only fill the box.
- **Conversation.** Sending in Chat opens it: Mini's face on top, the turns, the step the run is on, an approval in place, the box at the bottom. Open Mini opens the same chat in the Agent. The window opens on it when it is going or moved in the last 10 minutes (my call).
  A recent Agent chat under Pick up where you left off goes on here too (`agent.conversations.read.v1` with `turns`); one that has to stay in the Agent, such as a bot's, opens there. A message written while Mini works is held and sent when the answer is in.
  **Send now** (or Cmd/Ctrl+Enter) hands a held message to the run at once: what was written stays above it, and the run answers it. An answer shows as it is written (D132).
  With bots, the name on top is a button: Mini, or a bot that can answer now (`agent.bots.list.v1`, read when the window opens). A bot is written to in its own chat, and the window shows what was said since it was picked.
- **Control panel.** Switches first (Pause work, Do Not Disturb, Presenting), then Chat, New app, New note, Talk, Search, Background tasks and the pinned actions, then what waits and what is at work, then the apps pinned to the sidebar (nine at most) and All apps. The window opens on home or on the panel, whichever was used last (my call).

The next event, the focus timer and my tasks each have a row under status while there is something to say (D123). A widget's row also offers the widget's first button ("Pause", "Lock now"), pressed without opening Mini, and Undo in its place for a few seconds after one that can be taken back (`GlanceWidget.button`, act `widget`; `docs/CONTRACT.md` § 3.7).

Pause, Background tasks, Customize this window…, Settings and Quit are under More. Escape goes one step back, then closes. Typing anywhere writes in the box. Unsent words and the view used last stay when the window closes, also after the desktop lets the hidden window go (the main shell holds them in memory; a lock forgets the words).

## How it works

- `state/glanceModel.ts`: optional fields `work`, `recent`, `ask`, `voice`, `chat`, `made`, `switches`; acts `ask`, `chat`, `made`, `stop`, `switch`. `glanceAllows` checks each press against the published model.
- `state/glanceAsk.ts` runs `agent.ask.v1` (with a run id, so `agent.run.get.v1` can say the step and `agent.run.cancel.v1` can stop it), `builder.draft.create.v1` and `notes.create.v1`. It passes no mode: the person's own default applies.
- `state/glanceRows.ts` reads runs, chats and sessions from the sidebar's rows.
- The desktop fits the window to `menubar.size` (200 to 600 points, `native/auxiliary.rs` `size_menubar`), keeping it on the tray icon, so with a tray at the bottom it grows upwards. A `glance` message may be up to 33 KB; the conversation takes at most 20 KB of it.
- `pause` and `resume` no longer close the window.

## Opening it

A click on the icon, or its key from any app (D130). The key is the person's binding for the `openMenubar` command: `state/menubarKey.ts` asks the desktop to register it (`shortcut.register`, name `menubar`), and the desktop opens and closes the window itself (`native/auxiliary.rs` `toggle_menubar`), so it answers while the main window is hidden. With no icon on screen the window opens in the corner the system keeps its icons in, on the screen with the pointer. The command bar runs the same command (`menubar.toggle`).

A press can take the keyboard from the window before it is reported (a click on the Windows icon, a held key on X11). The window has then just closed, so that press does not open it again.

### On Linux (D134)

- The icon's menu has "Chat, build or note…" (`background.rs` `TrayCommand::MenuBar`), because some trays show the menu for every click and never pass it on. It is left out while Mini is locked.
- On Wayland the key goes through the desktop's GlobalShortcuts portal. A portal session binds its shortcuts once, so each of Mini's keys (search, talk, this window) has a session of its own (`shortcuts.rs`); a changed key gets a new session and the old one closes once the new one holds.
- A Wayland window cannot know or choose its place, so the compositor places it, and a drag keeps it open at once.

## Keeping it open

A press on the head sends `menubar.drag` and then the window op `startDrag` (`pages/menubar/tearOff.tsx`). The desktop knows where it last put the window: more than 8 points away during a drag, the person has torn it off (D131), and `menubarShown` says `kept: true`. More › Keep this window open (`menubar.keep`) does the same without a drag, for the keyboard. Kept, its top stays where the person put it while its height follows its content. `menubar.close` puts it back on the icon. With the lab `labs.unfold` on, a window that hangs from its icon comes out of it: `menubarShown` carries `unfold` and the page answers `menubar.unfolded` (`docs/design/menubar-motion.md`).

## What you copied, with a message (D122)

- Three ways in, all the person's own: paste a picture into the box, press Add what you copied, or drop a picture on it. Copied words of more than 1,200 characters become a file beside the message instead of filling the box; shorter ones are pasted as words.
- Each waits as a chip that can be removed. Up to three go with one message, to Chat only, and only once there are words that say what to do.
- A picture is redrawn at most 1,568 pixels long and made lighter until it is under 450 KB. Copied text is cut at 40,000 characters, which is what the Agent reads of one file, and the chip says so.
- They travel inside the `ask` act (`files`, base64) and reach `agent.ask.v1` as `attachments`, which the Agent marks as untrusted. The desktop takes a `glance.act` up to 2 MB only when it is a message to the Agent with files; every other limit is as it was. The main shell checks type, count and size again.
- The conversation here keeps the names, never the bytes. A lock drops what was waiting.
- What waits stays in the window's own page and nowhere else. On a Mac a closed window is let go after a minute, and the main shell keeps the words for the next one; so while something waits the page says so (`menubar.hold`) and the desktop holds on to the closed window. Only critical memory still takes it, and the next window then says that what was added is gone (`keep.files`), so the words are never sent alone unnoticed.
- The clipboard is read when the person presses the button, never before. When the system refuses, the box says which keys paste.

## Files, with a message (D160)

- Three ways in: let go of files anywhere on the window while the box is there, paste files copied in a folder window, or + › Files. Pasted ones win over the names a folder window copies with them.
- What a file is, is told by its bytes (`attachFile` in `pages/menubar/attach.ts`, `readFileWords` in `ui/filetext`). A picture goes as a picture, redrawn as PNG or JPEG when it is of another kind the window can open. Everything else goes as its words, as `text/plain` under the file's own name, so the act, the desktop's limit and the Agent's checks are those of copied text.
- A PDF is read page by page under `[Page N]` headings and stops between two pages; pages without words are named. A long file ends with a line that says it was cut, for the Agent, and the chip says how much of it goes.
- Refused, each by name and in one sentence: empty, larger than the readers take (24 MB, Office 15 MB), locked with a password, damaged, a PDF without words, a kind Mini cannot read, a folder, no longer there. More than three: the ones left out are named.
- `menubar.files` opens the system's dialog, for the menu bar window only (`crates/mini-desktop/src/menubar_files.rs`). The window steps aside as it does for a picture of the screen and comes back where it was. The desktop reads up to three files off the main thread and hands each over by itself (`menubarFiles`): a name and bytes, or a name and a reason. A lock meanwhile drops them.
- On Linux WebKitGTK tells a page that something was dropped and hands it no file, so there the desktop takes the drop (`menubar_files::drops`) and hands the files over the same way. Words and links let go on the window stay the page's.
- On a Mac the window closes when a click elsewhere takes the keyboard. A file dragged straight out of a folder window behind it should not do that (still to be tried on a Mac); a window that is kept open (D131) stays either way.

## Talking (D159)

The microphone in the box and Talk in the control panel begin a talk; the bar (`pages/menubar/TalkBar.tsx`) stands where the box is until it ends. One round button does what comes next: send now, talk, talk over the answer, stop the work, try again. Escape, the X, Back or simply typing ends it.

- `state/glanceTalk.ts` is the talk: whose turn it is and what comes next. The words are an ordinary `ask` in the window's chat, so approvals, Stop, bots and going on by typing are unchanged. An answer that is one more question for the person ("I need your answer first") is said once.
- **Voice does the listening and the speaking.** Its session frame in the main window gets `voice.sayit {on, recorded}`, `voice.listen`, `voice.send`, `voice.say {text}`, `voice.retry` and `voice.end`, and answers with its `voice.session` state (`hearing` is new). `recorded` means the sound comes as a recording, so the browser's own recogniser is not used.
- **The window records.** The main window is often hidden, and `state/mic.ts` lets nothing listen in a hidden window. So while a talk is on in the open window, the microphone Voice asks for is opened there: the model carries `talk.mic {id, deviceId?, stop?}`, and the window answers with the act `mic` (`open`, `level`, `clip`, `error`; `state/micElsewhere.ts`, `pages/menubar/talkMic.ts`). Voice's grant, the one recording at a time, the length cap and the "Mic in use" sign are the same code as before. The recording passes through the desktop, which takes a long `glance.act` only for this and for a message with files.
- **The system's question.** Asking for the microphone can put the system's own question in front of the window and take its keyboard. The page says so first (`menubar.asking`), and for at most a minute losing the keyboard does not close the window. When Mac or Windows refuses, the bar opens the system's list (`menubar.mic.settings`).
- **Closing** ends the talk. With words in the air, what was recorded is still read, and the words wait in the box (`said`), not sent. A lock forgets them; Presenting ends the talk.
- Hands-free, 12 seconds of quiet before the microphone goes off, and at most 700 characters read out (the rest is on screen) are my calls.

## Privacy

Locked: counts only, and what was asked and made is forgotten. Presenting: no titles, chats, notes or box; the switches stay, so Presenting can be turned off. A private sidebar row is never named. An answer's links are shown as words. The island can neither ask nor switch.

## Not in this change

Calls with bots.
