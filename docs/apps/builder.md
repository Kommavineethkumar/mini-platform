# Builder

Builder makes a Mini app from what a person describes. This page covers only what a person meets around the hand-offs with
Canvas and Creative; the rest of Builder is described in its code (`apps/builder/src`) and its tests.

## Start

Start asks one question, `What do you want to make?`, with one box and `Make it`. The box has the keyboard when Start opens.
Enter makes the app; Shift+Enter starts a new line.

When the words say too little ("inventory", "make me an app"), Builder asks one or two quick questions before it makes anything.
Each has answers to tap, or you type your own. `Choose for me` goes on without an answer. A request that already says what the app
keeps or does is built at once, and nothing is asked twice ([how it decides](../design/builder-plan-first.md)).

When you change an app that you shared with others, Builder first says what the change means for the people using it and for what they put
in, and then makes it. It waits for `Make the change` only when some of what they put in would no longer show. Everyone keeps the version
they have until you share the next one. An app that only you use is changed right away
([more](../design/builder-says-first.md)).

`Style: Mini standard` in the foot of the box is how the app will look and read. A press lists the styles of the workspace or
project, or Mini's own four. Mini standard gives each app a colour, headings and corners that suit what it is about; another style gives all its apps the same ones. What you ask for in your own words comes first: "make it green" is green in any style. `Styles and
checks…` at the end of the list is where an owner or admin sets the styles, the one people start with, and whether an app gets a
[vibe check](../design/builder-styles.md) before it is shared. Working alone, the styles there are your own.

With no model chosen, Start says so with `Choose a model`; `Make it` keeps the words in the box and makes nothing, and the notice
goes by itself once a model is chosen. Leaving `Start from a template` without choosing comes back to Start.

Under the box, `Or start from an idea` has six cards for work: Project tracker, Request desk, Team leave, Meeting follow-ups,
Customer list and Decision log. Each is a small picture of the app over its name and what you get, and pressing one puts a whole brief in the box: what the app keeps, its
screens, search and filter, editing, and a widget or a reminder. Nothing is sent until the person presses `Make it`. The briefs
work for one person alone, and Request desk and Team leave also for a team that shares the records. `More ideas` shows ideas for
home in place, and `Surprise me` puts a random idea in the box.

`Your apps` lists every kept app, with search and sorting from four apps on. The app that is open now comes first, marked
`Last open`, and pressing it goes back to it; it can be renamed, duplicated and deleted there like the others. An app kept within
the last day says `New` before when it was edited. `Continue <name>` shows only for work that is not an app yet. With no apps, one
line says where they will be. `Start from a template`, which opens the developer studio's template picker, and `Keyboard
shortcuts` are at the foot of the page. An app this Mini has installed says `In your Mini`, and its menu has `Open the app`.

In a workspace or project, `Shown in <its name>` under that lists the apps that people there are making and want a look at: try one,
comment on it or on a part of it (each such part has a numbered mark, as its comment has), reply to a comment, say whether it looks good or needs changes, or make a copy of your own. `Show to the team…` in the app's More menu puts one
there, where its maker can ask for all open comments at once and say which of them a new version answers,
and in a copy `Suggest to <maker>…` gives them your version to try and use. `I'll do this` under a comment opens your copy with that
comment in the box, and tells everyone that you do it.
`Suggest other words`, for a part that you select, shows them in the app while you type; the maker presses `Use these words` and they are in.
When they show a newer version, your copy says so and can take it in together with what you changed.
`Asked for in <its name>` has what people there need an app for: ask for one, say that you want it too, or press `Make this` to
start from those words. While you describe an app, a line under the box says when someone there already shows one like it or asked for one.
The ask leads to the app once its maker shows it
([Builder: showing an app to the team](../design/builder-team-apps.md)). `Ask a teammate to try it` tells one person about it, and
`Ask which version they prefer` puts two versions beside each other for the team to choose from. `Hand it over…` asks who can carry on with an app, and `Carry on with it` makes it yours, with the comments that are open.
`Try it together` lets everyone who presses it see which part of the app the others select, and what they add to it, on records that are
only for trying. `Rules for <its name>'s apps` are a few lines that Builder keeps to in every app
made there, until you turn them off in one of yours. What people do to these apps also stands in the team's `What changed`, on the home page.

## The working screen

The app fills the window, on a ground tinted with its icon's colour. The header has `Apps` (back to Start, where the other apps and a new
one are), the app's name with the version on screen, the ways to work with it (`Try it`, `Edit`, `Map` and `Data`), `Undo`, `Redo`, `More`, `Vibe check`, `Share` and `Publish`. Undo, Redo, Vibe check, Share and Publish wait for an app
to use them on.

Under the app one row has the number of versions, the box to ask, and `View` (`Full width`, `Tablet`, `Phone`, `With sample data`,
`Compare versions`, `Reload the app`). The box is one line until you write in it. It opens over the app's lower edge, with what
the newest change did, and stays open while a change runs or while there is something to answer. Esc or `Back to the app` closes
it; words you typed keep it open. Press `Chat and versions` for the chat, with every version in it, beside the app, and `Hide the
chat` to give the app the window again. Drag the line between the chat and the app to give the chat another width; Builder keeps
it, and a double-click brings back the usual one. Up in an empty box brings back the last thing you asked, and Up again older ones,
to send again or change.

**Screens** down the side shows each screen of the app as a small picture. Press one to open it. An app with one screen has no
list. **Map** shows all of them on one board with what each is for: press one to open it, `Change` to start an ask about it, or
`Add a screen`. A line joins two screens whose records belong together, such as deals and their company. `What it keeps` lists the
app's lists; press one to ask for one more detail in it. The pictures have sample data in them.

**Test**, in the row under the app, shows it live on a phone, a tablet and a wide screen, or at a width you drag to, in light, dark
or both. Beside it is what is wrong in plain words: errors, parts that run off the side, small buttons, faint words, buttons
without a name, blank screens. Press one to see where it is, `Fix` to have it put right and tested again, or `Fix all`. For an app with tables, choose what it has in it
while you look: `As it is`, `Nothing yet`, `A lot`, or `Awkward` (long names, very large numbers, gaps). These records are made up
and never saved. The test tries them too. Each fix is a version, so Undo takes it back. Some fixes need no AI model. The button has a number only when there is something to fix
([how it works](../design/builder-test.md)).

**Data** shows what the app has saved, a list at a time: search, sort, change a value where it stands, open one record, tick several
to change or delete them, import a spreadsheet and export one. `Undo` follows each, and `Changes` lists the ones before. It starts
with what you put in while trying the app; when the app is in your Mini, switch to `In your Mini` for its own records, or
tick some and press `Copy to your Mini`. What you put in stays when Builder closes, until `Start over` under `More`
([more](../design/builder-saved-data.md)).

**Sample records.** An app that keeps records can be filled with made-up ones, to see it in use: press `Records` in the app, then
`Fill it with samples`, or pick `With sample data` in Builder. Each is marked `Sample`, only you see them, and `Clear samples` takes
them all away and leaves your own. No AI model is needed ([how it works](../design/builder-samples.md)).

**Tests of its main jobs.** Builder writes a few with each app (`Add a lead`, `The total adds up`) and runs them after every
change, also one you make by hand. When a change breaks one, Builder mends it first, and says so in the chat if it can't. See them, stop
one or add one in your own words in `Test`, under `What it should do`. They run on a copy with nothing in it, never on what you
saved ([how it works](../design/builder-tests.md)).

**About this app** (More) is one sheet with what the app does, what it does in Mini and what it could do, its screens, the
lists it keeps, and what it can use, marking what Mini asks about first. All of it is read from the app, so it cannot say
something the package does not do. An offer such as "Show it on the Dashboard" writes the ask in the chat box; nothing is sent
until you send it. Its screens show as pictures: press one to open it in the app. `Change` under a screen, `Add a detail` beside a list and `Add a screen` start a sentence in the chat box,
such as "On the Report screen, ", for you to finish; words you had already typed stay above it. `Check` opens the app out of sight and looks for errors, and `Download` saves a `.minipkg`: a message names the
file and says to look in your Downloads folder, or why it could not be made. The studio's
Widget, Readiness, Problems and Ship panes are still there, under More, For developers. They show the same version number as the
chat; the package's own number is in Compose. In a narrow window their tabs are a row that scrolls, and fades at an end with more.

**Publish** opens on the app itself, its screens and its name, and says whether this Mini already has the app and which of the chat's versions it is, what the app will be able to do, and has one main
button: `Add to my Mini`, or `Update in my Mini` with `Open` beside it. When the version on screen is the one installed, `Open` is the main button. In an organisation project, sharing is a second button.

**Vibe check**, beside Share and Publish, reads the app against its style, rule by rule, and says `Clear`, `Worth a look` or
`Not checked`, with the words in the app that show it. The button keeps the answer for the version on screen. `Fix it` has Builder
put right what was found and check once more; Undo brings back the version before. The Agent can do both when it is asked
("does my stock app pass the vibe check?", "fix what it found"). An admin can say that only apps that pass are shared
([app styles](../design/builder-styles.md)).

**After it is published** an app can go on changing. `Change in Builder`, in the app's own menu and in its Library settings, opens it
here. People keep the version they have until you publish again: the header says which one that is, and Publish lists what is new
since. When a version would hide something people have put in, Publish and Share say what, and `Ask Builder to keep it` writes the ask
for you. When people have an earlier version, Share also asks `What is new in it?`; they read your words once, at the top of the app,
after they update. `Earlier versions` in Publish puts one you published before back on screen; publish it to give it to people
([how it works](../design/builder-updates.md)).
For an app that a teammate made, `Report a problem or ask for a change…` is in its menu in the sidebar: the maker gets your words as a
message and answers you, and you see what others asked already. For an app of your own the same place has `What people ask for…`, with how
many people open it, never who. `Change this…` there puts their words in the app's box in Builder ([how it works](../design/builder-team-apps.md)).

**When something cannot be saved**, an app made here says so in a line at the bottom, keeps what was typed, and saves it by itself as soon as
it can. Closing it meanwhile leaves it open out of sight. An app published before Builder 1.8.0 needs `Add again` in Publish, or Share, to get this
([how it works](../design/builder-saves.md)).

While a change is made, the chat lists what is done so far, a line for each thing, above the step it is at and for how long. When your AI model has said nothing for a few seconds, a line says
that Mini asks a busy model again by itself, up to 4 times in all, and that `Stop` gives your words back. If it still does not
answer, Builder ends there, for a new app too: it says how many times the model was asked, what the model said, and to wait or
choose another model. A first version you stop leaves your words in the box, and the stage says so.

Work that is cut off is not lost. When the model stops answering, you press `Stop`, or Mini closes, Builder says what happened and what
it has: the plan, about so many lines, or a version that starts. `Go on` picks it up from there, also after you open Mini again, and
`Discard` lets it go. An app that already starts is kept when the model stops answering during the last checks, and a line says that
they were left out ([more](../design/builder-go-on.md)).

Words typed in `Notes` or `Try another way` are still there after Esc or a press outside, until they are used or you press
`Cancel`. When your latest changes cannot be saved, a notice over the app says so, with why and `Try again`, and goes by itself once
they are saved.

Press the version in the header (or `H`, or More, `History`) for every version of the app: a picture of each by day, a large look at
the one you pick, `Compare` for any two, `Name this version`, and `Restore this version`, with Undo. Nothing is lost by restoring, and
versions that a later change replaced stay there too ([more](../design/builder-versions.md)).

A change leaves the rest of the app as it was. When one takes away more than you asked for, Builder puts it back by itself; if it
can't, the chat says what went, with `Put it back` ([more](../design/builder-keeps-the-rest.md)).

An app that keeps records comes with what people expect of one, asked for or not: a form to add and change a record, `Remove` with
`Undo`, and search, filters and sorting over a list that can grow. Before you get the app, Builder uses it as you would: it adds
something, opens the app again, changes it, looks for it, removes it and takes that back. What does not work is put right and tried
again. When something still fails, the chat says so under the version, such as `One thing doesn't work yet: …`, with `Fix it`.

Each change in the chat ends with one quiet line: `Version 3`, whether it is `On screen` or `Undone`, when, `Show changes` and
`Go back`, or `Bring back` on one that is undone. While the first version is made, the stage lists the steps and, once Builder has planned it, what the app will do. An
ask that comes to nothing stays in the chat with why, `Try again` and `Change what I asked`. Once an app has seven changes, all
but the last four fold into `8 earlier changes`: one line each, and a press opens a change in full. The version on screen never
folds.

**Edit mode.** With the no-code view on (it starts on; Settings › Advanced › Labs), the header has `Try it` and `Edit`. In `Try it` the app works as it
will in Mini. In `Edit` a press on any part of the app opens a panel beside it with `Words`, `Look` and `Behavior`: change what it says, its colors, size
and corners, hide it, or say what a press on it does. The app changes as you go; `Undo` takes back one change and `Done` keeps them as one
version. No model is needed. What cannot be changed there can be asked for in words, in the same panel. Shift and a press selects up to
three parts to talk about in the chat box. `Style` is the accent color and typeface of the whole app. Esc goes back to `Try it`. A part can also be moved, copied, removed or
followed by a new one there. Changes by hand
wait while a change runs. The reasons are in [Click to edit](../design/builder-click-to-edit.md).

With the no-code view off, the chat is always beside the app, and the bar over the app has its width, sample data, `Test` and Reload.

Under 720 px the screen shows the app or the chat, with the box under either. One row under the header has `App` and `Chat`, `Try it`
and `Edit`, `Test`, and `View` (`With sample data`, `Compare versions`, `Reload the app`) or, in `Edit`, the ways to edit. The screen turns to the chat by itself when only the person
can go on. The reasons for this layout are in [Builder's no-code view](../design/builder-no-code.md).

## Sharing an app's records

An app that keeps lists starts with a line that says `Only you can see these records`, with `Share`. In a team workspace that
lets everyone in it work on the same records; guests and viewers can only look. Teammates are asked first, and their own records
stay theirs. `Manage` goes back to your own records, stops sharing for everyone, or lets you report a problem or ask for a change. The line
also says who else has the app open, and `3 new changes` lists what teammates added, changed (and in which field) or removed since
you were last there. What a teammate put your name on stands first. Press one to open the record; **Put it back** beside a removed one brings it back for everyone.
`Comment` in the line, or beside a change, is for talking about one record: the comments stay with it, and `@Kim` puts one first for Kim. Design and limits:
[Builder: records a workspace shares](../design/builder-team-data.md).
While the app is closed, Mini's **What changed** says that a teammate added or changed something in it, or commented there; a press opens the app at the list of what is new.

## Several apps at once

Every kept app has a row under Builder in Mini's sidebar (`src/core/sideRows.ts`, `src/ui/useSideRows.ts`). A press opens it, and the plus on Builder's row starts a new one. While an app is being built, another app or a new one opens in a second Builder view and the build goes on behind it; its row says "Building", then shows a dot when it was finished out of sight or needs an answer. Closing Builder from the sidebar ends its builds. See `docs/design/open-apps.md`.

## Hand-offs with Canvas and Creative

The same words and icons name each destination in Canvas, Creative and Builder
([cross-app flow](../design/cross-app-flow.md#canvas-creative-and-builder)).

### Arriving: Make an app from this

`Make an app from this` in Canvas (a frame or shapes) or Creative (a session or one card) opens Builder on Start with the box
filled in: a sentence and an outline of what came. Above the box a small note says where it came from, `From Canvas: Trip
planner` or `From Creative: Offsite ideas`, with that app's icon, `Open in Canvas` (or `Open in Creative`) to go back to the
frame or session, and a Dismiss button that takes the note away and leaves the words. Nothing is made until the person
presses `Make it`; they can change the words first.

A send Builder cannot read, or one sent more than 10 minutes ago, is said on Start (`That was sent a while ago, so Builder did
not fill it in. Try again from Canvas.`) and the box stays as it was. The same send is filled in once: a reload that brings
the view back does not fill it in again.

### Leaving: Send to…

On the working screen, `More` has one row, `Send to…`, for an app Builder wrote (not for a page made in the visual editor). It
shows its rows in the same menu, with `Back`:

- `Get feedback in a session` opens Creative's `Start a session about this` sheet for a Review session named `Review: <app
  name>`, with no cards; people add what they think once it starts.
- `Put on a board` puts a small frame set on the open board in Canvas: the app's name, the person's first ask, and a frame
  each for its headings, buttons and fields.

Both carry the way back (`Open in Builder` there opens this app). The app's code, its data and its later changes stay in
Builder. When Creative or Canvas is not installed or is turned off, a line at the top of the working screen says so, with
what to do.

`{ project }` in Builder's view params opens one of the person's apps; when it is not there any more, Start says so under
`Your apps`.

## A setup for the Agent

An app can hold a setup for the Agent, and its page can then be the Agent's screen for that kind of work: `Make one in Builder…` in the Agent's Setups starts one, or open **Start from a template › Agent setup** (or **New… › Agent setup**) to build one directly from presets with custom Canvas stages, live controls, inputs, watch signs, and any Canvas board kit or colour palette, with a live Canvas preview. The page has one block (`data-mini-setup`) and uses `mini.work` (`start`, `watch`, `fill`, `time`, `turn`, `stop`, `choose`, `correct`, `openCanvas`, `openBoard`). Builder asks before it is kept, the package names the two actions of the Agent it may call, and the person adds the setup in the Agent. **About this app** summarises the setup's stages, controls and board kit. What it may see is in `docs/design/agent-harnesses.md`, "Made in Builder". The code is `apps/builder/src/core/app/agentSetup.ts`, `apps/builder/src/core/agentHarnessApp.ts`, and `apps/builder/src/ui/AgentSetupMaker.tsx`.

## Add-ons and colour themes

**New… › Add-on** builds an installable Mini add-on that plugs directly into Mini's command bar, Editor, or any installed app's extension point (discovered live from the apps installed in Mini). Choose a preset or target, add commands with plain-word actions or custom JavaScript handlers, test each command live in memory, and publish it like any other Builder project (`apps/builder/src/core/addonApp.ts`, `apps/builder/src/ui/AddonMaker.tsx`).

**New… › Theme** builds and previews Mini colour theme packs (`apps/builder/src/ui/ThemeMaker.tsx`), including themes saved for you by the Agent (`apps/builder/src/core/themeStore.ts`). You can jump straight into any guided maker from Mini's command bar (`Make a theme in Builder`, `Make an add-on in Builder`, `Make an Agent setup in Builder`) or from `Settings › Appearance` (More options › `Make a theme in Builder`), via `{ start: "theme" | "addon" | "agentsetup" | "widget" | "boardkit" }` view params (`apps/builder/src/core/handoff.ts`).

## Live shared data between apps

HTML apps built in Builder can publish live shared data sets to other Mini apps and subscribe to shared data sets offered by Mini apps (`apps/builder/src/core/app/sharedData.ts`). A table declared in `data-mini-tables` with `"shareData": true` (or a `<script type="application/json" data-mini-shared>` declaration) exposes a read-only `shared.data` host in the packaged app worker, while `mini.shared.list`, `mini.shared.read` and `mini.shared.watch` let the app read and react to live updates from other apps without polling.

## Working with Mini's Agent

Mini's Agent can inspect what Builder can make (`builder.capabilities.list.v1`), inspect and rename kept apps (`builder.app.get.v1`, `builder.app.rename.v1`), draft or build a working HTML app (`builder.draft.create.v1`, `builder.app.build.v1`), ask for a change (`builder.app.change.v1`), manage portable board kits (`builder.kit.list.v1`, `builder.kit.create.v1`, `builder.kit.undo.v1`), and scaffold installable add-ons (`builder.addon.create.v1`), custom Agent setups (`builder.setup.create.v1`, optionally from a structured `WorkBlueprint` exported by Canvas or Creative) and colour theme packs (`builder.theme.create.v1`). Everything stays a draft or saved theme pack until the person reviews and publishes or applies it (`apps/builder/src/core/builderActions.ts`). For drafts with a `.bot.json` pack, **Export a copy** also offers `Add to Agent` (`agent.bot.import.v1`), falling back cleanly to `Download .bot.json` when Agent is absent or turned off.

## Move or copy an app to another workspace

When you have another workspace, `Move or copy to another workspace…` is under More and in an app's menu under Your apps. Mini asks where
it goes and says what goes along and what stays. Copy the same app again to bring that copy to your newest version, or a copy to bring
your changes back to the app it came from. When both were changed, Mini offers to put both together where that works. A move puts the app
away here once it is there, and Start offers `Bring back` ([how it works](../design/builder-carry.md)).

## Board kits (Labs)

With **Board kits** on in Settings › Advanced › Labs, `New…` also offers `Board kit`: the colours, words, small objects and starting boards
(scenes) for the boards that agents draw in Canvas. It has three parts, `Look`, `Objects` and `Scenes`, beside a board that shows
each change at once in light or dark.

- `Describe an object` and `Describe a scene` ask the person's own model. The answer is checked before it is shown, and `Stop`
  ends the wait. Both can also be done without a model: a scene is built card by card, for any kind of work.
- `Use on my boards` gives the kit to Canvas and draws new boards with it. `Keep` stores it without using it. `All my kits` lists
  them, with `Use`, `Stop using`, `Edit` and `Delete`. Boards that were drawn with a kit stay as they are. What is not kept yet
  is never replaced without asking.
- `Save as file` and `Open a file` pass a kit to another person. A file is only read and checked, never run.
- `Share with <workspace or project>`, when Builder is open in a team one: everyone there with Board kits on sees the kit under
  `From your team` at once, with who shared it, and can `Use` it or `Copy to edit`. Whoever may write there can `Take back` a kit;
  those who use it keep their copy. Kits can't be published to a whole organisation or in the public list yet
  ([what that needs](../superpowers/specs/2026-12-24-board-kits-design.md#6-sharing)).

Canvas keeps the primary kit shelf when installed, and Builder falls back cleanly to its own local kit shelf (`builder.kit.*`) when Canvas is absent or turned off, so kits can still be created, listed, used by Agent, or saved as files. Turning the switch off keeps them; while one is in use, `New…` still offers `Board kit`, so that it can be stopped.
