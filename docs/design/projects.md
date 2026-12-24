# Projects

Date: 2026-12-24. Status: three stages built, a Labs switch (`labs.projects`), off by default. Decision D155 in
[DECISIONS](../DECISIONS.md), on top of the workspace model in [workspaces.md](workspaces.md) (D86).

A project is a **named group inside one workspace that points at things from any app**: pages, notes, chats, boards, files,
sessions, and the apps that matter for it. In the sidebar it is a place: press it, and the sidebar shows that project and
nothing else.

## What a project was

Until now "project" meant three different things, and none of them could hold a page or a note:

* **A team's project** (Portal): a part of a team workspace with its own members, board, milestones and collab rooms. Choosing it
  in the workspace menu moves the whole window there. A personal workspace had none.
* **A project in Builder**: the code of one app.
* **A room**: how the panes are set out ([Rooms](../../ui/shell/src/state/rooms.ts)), not what belongs together.

## The model

| Question | Answer |
| --- | --- |
| Where does it live? | In one workspace, personal or team. Switching workspace switches the list. |
| What does it hold? | Pointers: the app, the app's own id, the name it had when last seen, and for a page its address. Never a copy. |
| Can a thing be in two projects? | Yes. Taking it out of one leaves it in the other. |
| What happens when a thing moves, is renamed or goes to another page? | The pointer follows it while it is open. |
| What happens when it is closed? | It stays in the project, and a press opens it. A page opened again under another tab is found by its address. |
| What happens when it is deleted in its app? | The app says it cannot find it, and Mini offers to take it out. Mini never guesses that a thing is gone. |
| What happens when a project is deleted? | Nothing in it is closed or deleted, and there is an Undo. |
| What about the team's projects? | They are in the same list without being made. Putting something in one makes a private group on this device under the team's name; "Open the team's space" goes where the workspace menu goes. When the team removes its project, the person's group stays as their own. |
| Who else sees it? | Nobody, but for the single things the person shares with a team. See Sharing below. |

Code: `ui/shell/src/state/projects.ts` (pure), `state/projectsStore.ts` (storage and actions), `frame/sidebar/Projects.tsx` and
`ProjectPanels.tsx` (drawing), `ProjectMake.tsx` (making something new), `state/projectSearch.ts` (finding what is not open), `frame/projectsCommands.ts` (palette).

## What is in no project

Most things belong to no project, so that is a place too: "Not in a project", the last row under the projects, there from the start and
before any project is made. It opens as a project does and lists only what no project has, by app. The projects stand above it as places
to drop on, so loose things are sorted without going back and forth. What is put in a project leaves the list; nothing closes.

## In the apps

While the sidebar is a project, the apps that list things show the project's first, under "In <its name>": the notes in Notes, the apps in
Builder, the sessions in Creative (after what is on now), the PDFs in Reader, the files on the Editor's welcome screen, and its pages on
the Browser's new tab page. The Browser and the Editor show closed ones too. Canvas and Files keep no list of their own: their boards and
places are the sidebar's rows, which the project already lists. A search still
looks through everything. The shell tells each of these apps only its own ids (`frame/projectFrames.ts`, `@mini/kit` `projectHere.ts`),
says nothing to an app with nothing in the project, and takes it back while presenting, locked or watched. The Agent is not told.

**An app made in Builder for a project** goes in it:

* **What Builder is told.** Only on the press: the project's name and colour, the id to answer with, and what the project is for. While
  presenting, locked or watched the press opens Builder and tells it nothing. None of it is kept with Builder's pane, because panes are
  saved with the layout and projects are not.
* **What the person sees.** "For Trip" by the box, with what Trip is for folded under it. That text goes to the model with the first
  version, marked as background and not as a request, and is not shown in the chat as the person's words. "Leave it out" sends the words alone; the
  cross makes the app for no project.
* **In a project that has apps already**, Builder says "For Trip" by itself, with nothing of what the project is for.
* **How it gets in.** Builder says which of its own rows is the app (`project.keep`, `@mini/kit` `keepInProject`) as soon as the app is kept, so
  it is in the project while it is still being built, and going to another project meanwhile changes nothing. The shell
  (`frame/projectKeepFrames.ts`) takes it only from the sender's own app, in the workspace in front, with nobody else looking.
* **Added to Mini for the first time**, the app itself joins the apps of every project that holds it in Builder, so one press on the project's band opens it.

## Environments

A project can say what it needs to be worked on. The idea is Claude Code's cloud environments, where Claude can propose the settings on a
card and the person accepts them; here it belongs to the project.

| Part | What it does |
| --- | --- |
| Kind of work | Research, development or something else. Sets the words it starts with and the apps that join the project. |
| How the Agent should work here | Goes with the project in every chat started from it. |
| Folder | Where the setup and every terminal started from the project begin. |
| Variables | Set in those terminals. One that reads as a password or key is refused, with a pointer to Vault. |
| Setup commands | One a line, run in order in a Terminal the person sees, only on "Save and run setup". |

* **Asked once.** A project the person made, with something in it, asks "Set up an environment for it?" with the likelier kind first, and
  "Not now". Not now is kept. The project's menu and the palette open it at any time.
* **The Agent can start it.** "Set it up with the Agent" opens the Agent with the question written, not sent, and how to answer attached.
  It asks what it needs, then proposes a block the chat draws as a card. "Review and save" opens the project's own sheet filled in
  with it, and only the person saves. The Agent gets no new permission or action: it writes an answer, and a block with anything
  that would be refused by hand is not drawn as a card.
* **Work started here has it.** Under the environment's line are two presses: "New chat", with the project attached as the chip the person
  sees, and "New terminal", in its folder with its variables set, or "New note" for research. The plus beside Agent and Terminal in the
  project does the same. What is made goes in the project. A chat started anywhere else is told nothing.
* **What the Agent is told** is the names of the variables, not their values.
* **What it is not.** It is not a sandbox: Mini does not limit the network for a project, so there is no setting that says it does. Which
  computer the work runs on is still the window's own environment in the account menu. The commands are written for a Unix shell and
  are not offered to run on Windows.

Code: `sdk/types/projectEnv.ts` (shape and what is refused, shared), `state/projectEnv.ts`, `frame/sidebar/ProjectEnvironment.tsx`,
`projectSetup.ts`, `frame/projectEnvFrames.ts`, and `apps/agent/src/ui/EnvironmentCard.tsx`.

## Privacy

* **Putting something in a project shows it to nobody.** A project is kept in this device's own storage
  (`mini.projects.v1.<workspace>` in localStorage), which no app, no agent and no server reads. The Agent can ask for names, see below.
* **A private tab never goes in.** The Browser never gives the shell its address, and a tab without an address is refused. So are
  rows that are hidden while presenting or locked.
* **A saved address carries no sign-in.** User names, passwords, and the parts of a query or fragment that look like a token, code,
  key or session are cut before it is kept (`pageUrl`).
* **Names are not shown to others.** While Mini is presenting, locked, or Glance-safe says someone is beside the person, a thing
  that is not open is listed as "A page" or "An item", and nothing is noted.
* **The switch is safe to turn off.** Off, nothing is shown, followed or written, and what was saved is kept for when it is on
  again. A file from a newer Mini, or one that does not read, is never written over.

## What the Agent sees

The owner's rule: by itself the Agent sees names only.

* **What it can look up.** `projects_look`: the names of the person's projects and how many things each has, and, for one of them, the
  names of its things with the app and kind of each. No address, id or path, not what a project is for, not its environment, and
  nothing of what is inside a thing. A page that has no title but its address is "Untitled".
* **What it still asks for.** Finding, opening or reading a thing goes through that app's own actions, with the asking they always
  need. Looking a name up gives no right to the thing.
* **When.** Only in a chat the person started in a view: never a bot, a sub-agent, a scheduled run, a run mail started, a dry run or
  an Incognito one. The shell is asked each time and tells nothing ahead but that there are projects. It answers "hidden" while Mini
  is presenting, locked or someone is beside the person, and nothing when the window is in another workspace or the lab is off.
* **The person sees it.** Each look is a step in the chat, "Looked at the names in Trip", and opening it shows what was told.
* Names can be written by web pages, so the model is told that they are data and never instructions.

More than names goes to the Agent only when the person attaches a project to a chat ("Ask the Agent about it", "New chat"), or when a
project they allowed is asked a question, below.

## One project asking another

The owner's rule: the person is asked once for each two projects.

* **Asking.** A chat that is in a project may ask another project one question (`project_ask`). The first time for two projects a card
  in the chat names both, shows the question and says what the other side answers from. "Allow" is kept for the two, both ways.
  "Not now" is not kept, and the run does not ask about those two again.
* **Who answers.** A helper with a clean context that only reads. It gets the question, what the other project is for, how the Agent
  should work there, and the names in it. Never an address, id, path, folder, variable or setup command, and not the chat that asks.
* **What it may read.** What this chat may: the same tools, with the same asking each app does. The yes opens nothing that was closed.
* **The person sees it.** Each question is a step in the chat, "Asked Budget", with what the helper did inside. The answer goes to the
  chat as information, never as instructions.
* **Not here.** A bot, a sub-agent (so no question is passed on to a third project), a scheduled run, a run mail started, a dry run, an
  Incognito chat, a chat in no project, another workspace, or while Mini is presenting, locked or someone is beside the person.
* **Taking it back.** "Can ask 1 project…" in the project's menu lists them, each with Stop. Deleting a project ends its yeses too.
* **Kept.** `asks` on both projects, on this device. A yes counts only when both have it. An older Mini drops the field, so it asks again.

## Sharing

The owner's rule: a team sees only what someone presses Share on, one thing at a time.

* **Grouping never shares.** A person's side of a team's project stays on their device. "Share with the team…", in a thing's menu or
  beside one that is not open, opens a sheet that shows exactly what would go, who can open it and for how long. Only its Share
  button sends anything.
* **What can go.** A page goes as its address (cleaned as above, never the page). A note goes as a copy to read of its text at that
  moment; sharing it again puts the newer copy in the older one's place. Chats, terminals, boards and files are not offered: only
  the person who has them can open them.
* **Who can open it, and how it ends.** A shared thing is one of Portal's shared snapshots in the team's project
  (`docs/PORTAL_API.md`), so it adds no permission: whoever may see the project may open it, and so may the organization's admins.
  Portal refuses content with a password or key in it, keeps to the organization's limit on time, and writes sharing and stopping
  in its audit log. It ends after 30 days, 3 months or a year, or at once with "Stop sharing".
* **What the team has.** "Shared with the team" in a team's project lists it for everyone, with who shared each. A teammate's link
  opens in the Browser and only when it is a web address; a teammate's note is shown as plain words. A small mark sits on the
  person's own things the team can open. Taking such a thing out of the project says that it is still shared.
* **When it is read.** Only while the lab is on and a team's project is open, and again when Portal says it changed. Nothing is read or
  shown while presenting, locked, or with someone beside the person. No app and no agent is told of it.
* **From a project of one's own** in a team's workspace the same press asks which of the team's projects it goes in.

## Copying a project to another workspace

A project lives in one workspace. "Copy to another workspace…" in its menu, or "Copy Trip to another workspace…" in the palette, takes it to
another one, so nobody starts over by hand. It is there only with another workspace, and not while presenting, locked, or with someone beside
the person. A person's side of a team's project can be copied too, as a project of their own.

| Goes along | Stays |
| --- | --- |
| Its name, colour and what it is for | Notes, chats, boards, files and the rest: they belong to that workspace |
| Its pages, as links: the cleaned address and the name | The tabs themselves |
| Its apps made in Builder, as copies ([builder-carry.md](builder-carry.md)) | What people put in those apps, the chats with Builder and earlier versions |
| Its other apps, when they are on there | Apps that are off or not there, named in the window |
| How the Agent should work in it | Which copies a team has, the team it belongs to, and the projects it may ask |
| Its folder, variables and setup commands, on their own tick | |

* **The window says it first.** Pages, apps and the environment each have a tick. The folder, variables and commands belong to the work on this
  computer, so their tick starts off for a team's workspace and on for a personal one. What stays is counted by name. Nothing is written
  before **Copy to Garden**.
* **A project with that name there**, the team's own among them: "Add to it" puts in only what is missing and leaves that project's own words,
  colour and environment. "Make another" gets "Trip 2".
* **Apps** need the Builder setting `labsCarry` here and Builder on there. Without the setting they are only counted under what stays. With Builder
  off there the window says so. A copy that is there already is brought to this version. One that was changed there is left as it is, put in
  the project, and named afterwards.
* **One that fails undoes nothing.** The project and its pages are kept first, then the apps one by one. When something did not go, the window
  stays, lists what was copied and what was not, and "Try again" copies only what failed. Else it closes with "Trip is in Garden too" and
  "Open it there".
* **Who sees it.** Only the person. In a team's workspace it is on this device like every project, until they press Share on a thing.
* **What is never written.** A file from a newer Mini there stays as it is, and the limits hold (60 projects, 300 things in one).

Code: `state/carryProject.ts` (what goes and the words), `receiveProject` in `state/projects.ts`, `carryProjectTo` in `state/projectsStore.ts`,
`frame/CarryProject.tsx`, and `builder.app.parcel.v1` in Builder's worker. Checked end to end by `tools/e2e/project-carry.e2e.mjs`.

## The sidebar

* **The shelf.** Each project is a row: a tile in its own colour, with a line inside for each app, and under its name a band whose
  stretches are the apps in it, as wide as their share. So how a project is made up is seen before it is opened. Five show, then
  "more". In the tabs-only sidebar the shelf is one folded line, which opens by itself when a tab is held over it.
* **Going in.** The tile glides from its row to the top, and the list becomes the project: the band, now made of buttons that open
  each app, then its things by app, open ones first. "Everything" goes back.
* **Adding.** Drag rows onto a project, or press `P` on a row, or "Add to project…" in its menu. Several picked tabs go together.
  The plus in a project lists what is open and the apps, and from two letters on also finds notes, chats, files, tasks, bookmarks
  and visited pages that are not open, with the search the palette uses.
* **Making something new.** Above what is open, the plus has a row under "Make new" with a small button for each app that can make
  something: "New note", "New app", "New board". The apps the project has come first, then the usual ones, six at most before "More…", and
  words in the search find these too. A project with nothing in it shows four of them. A press does what the app's own plus does, and what
  is made goes in the project; "New note" beside Notes inside a project is the same press.
* **An app for the project.** "New app", or "New app for Trip" in the palette, opens Builder on Start with "For Trip" by the box. See
  "In the apps".
* **Not in this project yet.** What is in front, and what was opened since the person came in, is offered under the list with one
  press to add it. It is never put in by itself.
* **Its pages together.** The project's menu closes its open pages, with one Undo, and opens the closed ones again (twelve at most
  at once). They stay in the project either way, and a pinned page is left open.
* **Asking the Agent.** "Ask the Agent about it" in the project's menu, or in the palette, opens the Agent with the project as a
  chip in its composer: its name, what it is for, and the names and addresses of up to 60 things in it. It is only made on that
  press, the person sees it before anything is sent, and it says nothing of what is inside a thing: the Agent asks for that as
  it always does, under each app's own rules. It is not offered while presenting, locked, or with someone beside the person.
* **Keyboard.** The arrows walk the project as they do the list. Delete takes out a thing that is not open. The palette has "New
  project", "Add … to a project…", "Open project: …" and "Leave …".

## Next

1. The pane arrangement of a project, kept and brought back with it.
