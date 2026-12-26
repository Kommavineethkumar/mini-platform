# Right now: one place in the top bar for what is running

Status: built on 2026-12-26. Looked at in Mini's own window on Linux, light and dark, at 760 to 1440 px; not on a Mac, on Windows or by touch. Code: `ui/shell/src/state/nowModel.ts` (pure), `state/now.ts` (live), `frame/NowBar.tsx`, `frame/NowPanel.tsx`, `frame/NowRing.tsx`, `frame/now.css`, `frame/nowCommands.ts`.

## Why

What runs in Mini was said in several places: one status slot with "N more" in the band, a "Now" part inside Controls, the island, the sidebar's runs, and the bell. A person who wanted to stop a timer, pause a download or see what an agent was doing had to know which of them to look in. "Right now" is the one place.

## What a person meets

- **In the bar:** up to two entries (they can choose one to four; as the bar gets full, entries lose their words and then go to the button, so the island keeps its room), each an icon with a ring for how far it is and a few characters: "4:12", "62%", "in 8 min". After them one button with the number of the rest. When nothing runs, the button rests and Controls has a "Right now…" row instead.
- **The panel** (press an entry or the button): every entry in groups, "Needs you" first, then calls, timers, agents, downloads, playing, other work, coming up and app status. Each row has the controls its app gave it (Pause, Stop, Add a minute, Cancel), a "…" menu with the rest, and opens the thing itself when its name is pressed. A run of an agent can be told something without leaving the page. A request can be reviewed, and declined where that is safe. An event with a call can be joined.
- **Just ended:** what finished or failed, for six hours or until it is cleared, also after Mini was closed.
- **Start a timer:** 5, 10 or 25 minutes, or the stopwatch.
- **What the bar shows:** groups in the person's order (drag, or the arrow keys on the handle), a switch for each, how many at once, words or only icons, how early the next event shows (10, 30 or 60 minutes), and apps that were hidden from the bar.
- **Right click** (or Shift+F10) an entry: keep it in the bar, hide its app from the bar, choose what the bar shows.

Ways in besides the bar: the command bar ("Right now", "Choose what the top bar shows"), Settings › Appearance › Top bar › "What is running", and the right-click menu of the top bar. Looks without a top bar open the same panel from the command bar.

## Rules

1. **No list of its own.** The entries are the island's activities, the sidebar's live runs, the pending requests, the apps' status items and the day's things. Kept are the choices (core setting `topbar.now`, so every window and device on this Mini shows the same bar and a backup carries it; a copy on the device is for the first draw), what is pinned (on the device), and what just ended (on the device; of an agent's run only whose it was, never the chat's name).
2. **Never twice.** One thing that arrives by two ways is one entry, and the entry the island is already saying is left out of the bar. It stays in the panel.
3. **Hidden from the bar is not gone.** A group or app that is switched off is still in the panel. What waits for the person is off in the bar by default, because the bell counts it.
4. **Taking turns.** When more runs than fits, each group in the person's order gives its first entry before any gives a second, so three downloads do not push out the timer. A pinned entry comes before all.
5. **Private stays private.** Words come through the same redaction as the island. While Mini is locked there is no entry at all; while Presenting an entry says which app it is from and not what it is.
6. **An app's button is an app's button.** A press goes the same way as on the island or the status item; the panel adds no rights.
7. **Calm.** A closed panel reads no calendar beyond what the glance already has; clocks tick only while something with a clock is shown; reduced motion stills the ring.

## Quiet time

Built on Quiet hour (`state/quietHour.ts`), which holds notices and requests and ends with an account. Its Labs switch is on by default since 2026-12-26.

- **Starting it:** one press at the foot of the panel (an hour, or until tomorrow at 8:00), or "More…": 30 minutes, until the event that is on now ends, or a time that is typed ("45 min", "until 6pm").
- **While it runs:** the top bar says how long is left, beside whatever else it shows, and the panel has a card with the count held back, 30 minutes more and End now.
- **Who comes through:** apps the person lets through (`dnd.through`). The host obeys it for its own alerts and native notifications, so it holds for Do Not Disturb too. Answers to the person's own press, urgent alerts and a request that a running task waits on come through as before.
- **Afterwards:** one account lists each thing with Open, Review or its own button. It is written down on this device (`mini.quiet.v1`) from the start and until the next one, so closing Mini loses nothing: quiet time goes on, or its account opens. What a request asks for is not written; the host still has the request.
- **Left out:** letting a person through, as notices carry the app and not who wrote. Alerts the host itself held are counted, not listed, because it keeps no words of them.

## Left out

- Two Minis on two computers keep their own bar: Mini has no sync of settings between computers, only a backup that carries them.
- "Just ended" holds at most six things. Activity is the history.
