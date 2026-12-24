# Controls for what's playing

A video, a song or a podcast plays in some tab, and the person is somewhere else: another tab, or another mini app. A small control in the top bar says what it is, with Pause beside it. A press on the title goes to that tab. The rest is one press away.

Labs switch: **Controls for what's playing** (the Browser's setting `labsPlayer`, off by default). It works in the desktop app, in the Classic look, which has the top bar.

## What a person gets

| Where | What |
|---|---|
| The control | The page's icon, what plays (the page's own title for it, else the tab's), Pause or Play, and an arrow |
| Behind the arrow | The position with its time, back 10 seconds, forward 30, speed (0.75 to 2), mute, Picture in picture, Hide until it plays again |
| Two or more | The latest to start is in front, the others are a short list, and Pause all is there while two of them play |

It comes after about two seconds of sound, so a notification's ding never shows. After a pause it stays a minute, so the person can go on, and then leaves by itself. With nothing playing there is nothing in the bar, and nothing runs.

A tab that is on screen is its own player, so the control isn't there for it. It is when that tab's video is in a picture in picture window.

## Where it is drawn, and why there

Mini has four places for something small and alive. The control is the shell's own, in the top bar's right group (`ui/shell/src/frame/player/`).

| Place | Why not |
|---|---|
| An island activity | Three text buttons at most, no slider, and it waits behind a request, a run or a call. Its words also go to the Island app's frame. |
| A status item (`shell.status`) | One icon, a text and a menu of words. It goes through the host, and one item shows at a time. |
| The Browser's sidebar rows | They have Pause and Mute in their menu already (`media.ts`), but only for the person who finds the row. |

The shell's own control is in every app, opens as the kit's Popover, and what a page says stays in the window.

## How it works

1. Nothing happens until a Browser tab sounds. The shell sees that from the mark on the tab's row, and only then asks the host once whether the switch is on (`state/playerLab.ts`). The player itself loads with the first "on".
2. The shell asks each open Browser view what plays: `sidebar.action {action: "player:list"}`. As for live cards, that is the shell's own question and no action of the app, so agents and other apps can't ask it.
3. The Browser runs one script of its own in each tab that sounds or stopped less than a minute ago, eight at most (`core/playerScript.ts`). The script looks at the page's first 50 `video` and `audio` elements, picks the one the person would mean, does at most one thing, and leaves nothing behind.
4. The answer is checked in the Browser (`core/player.ts`) and again in the shell (`state/player.ts`), then drawn as text.

| It asks again | When |
|---|---|
| Every second | The panel is open and its position moves |
| Every 2 seconds | A picture in picture window is open |
| Every 5 seconds | The control shows |
| Every 15 seconds | Everything that plays is in front of the person |
| Not at all | Nothing plays, Mini is locked, the window is hidden, or the look has no top bar |

The built-in engines don't report sound. The Browser asks its pages every five seconds, but only while it is on screen, so with the switch on it asks once more as the person leaves it, and asks the page they left four times in the half minute after, in case it only now begins. A tab in the background that begins by itself while another app is in front is noticed when the person comes back to the Browser.

A page that was paused here is not put to sleep for that minute, so Play still works.

## When a page won't

| The page | What the person sees |
|---|---|
| Has no end (a live stream) | No slider, no skipping, no speed |
| Puts its speed or its place back | "This page keeps its own speed." |
| Plays inside a frame from another site, or only through Web Audio | Its title, Mute and the way to the tab, where the engine reports the sound. The built-in engines don't, so there it has no control. |
| Refuses Picture in picture | "This page didn't open picture in picture." |

Pause and Play go the same way as in the sidebar (`controlTabMedia`), so both agree on what Mini paused.

## The person's own voice

While Voice listens or speaks, a mini app is on a call, or one has the microphone through Mini, what plays is paused, and it goes on about a second after. Mini knows it from what the apps say already, their activity in the island (Voice's `recording`, any app's `call`), and from its own microphone switch; nothing is listened to for this. Only something with an end is paused, so a call or a live stream in a tab never is. What the person pauses or starts meanwhile is left alone, and after half an hour it stays paused.

It is paused and not turned down: a page's volume is the page's, and many sites draw it, keep it, or set it back.

A call in a website's tab is not known to Mini, so it changes nothing.

## Continue at 24:10

The Browser remembers, in memory, where a video or podcast of ten minutes or more was. When its tab loads again and the page starts over, "Continue at 24:10" is offered once: in a notice when the tab is in front, else in the panel. It is not offered when the site goes on by itself.

## Picture in picture

It is offered only where the page says it can, in the panel and in the page menu under More, for the video that plays. Leaving it from Mini goes back to the tab, and so does the window's own way back: the video goes on from where it was. Closing the window pauses the video and brings nobody anywhere.

| Engine | Picture in picture |
|---|---|
| macOS, built in | Safari's own (`webkitSetPresentationMode`). wry turns the preference on, and WebKit runs an app's script as the person's own press. |
| Linux, built in | Only if that build of WebKitGTK says it can; most don't |
| Windows, built in | Not offered: the engine wants a press inside the page, and a script run from outside isn't one |
| Chromium | Not offered: its pages are drawn from a browser without windows |

## What it can never do

- Name a private tab or an Agent's tab. A private one is "A private tab is playing", with Pause. An Agent's page is at work, so it can be muted, not paused. The player of neither is read.
- Name any page while Mini is presenting, its window or a tab shares the screen, or Glance-safe hides things. "A tab is playing" is left, with Pause. While Mini is locked there is nothing.
- Store what plays, or send it anywhere. It passes from one frame of the window to another, and never to the host, a paired device, the menu bar or another app.
- Start something by itself, except what it paused for the person's voice.

No permission was added.

## To try it

`apps/browser/test-pages/player/` has small pages that make their own sound; its README says what each one shows.
