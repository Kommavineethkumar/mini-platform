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
`ProjectPanels.tsx` (drawing), `state/projectSearch.ts` (finding what is not open), `frame/projectsCommands.ts` (palette).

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

## Its files and terminals

A Labs switch of its own on top of Projects (`labs.projectdesk`, "A project keeps its files and terminals"), off by default. Going into a
project also changes which tabs the Editor and Terminal show; leaving brings the others back. Nothing is closed or stopped by it. The shell
tells each of the two apps the workspace's projects, which one the person is in, and only that app's own ids in each
(`frame/projectDeskFrames.ts`, `@mini/kit` `projectDesk.ts`). The project's name at the front of the tabs (`projectChip.tsx`) lists the
others with what is open there, and goes to the one picked.

### In the Editor

Each project has its own row of tabs, and so has everything outside projects. Going in or out changes which one shows: the same files in
the same order, the same one in front, at the line it was left, with unsaved edits and Undo. Nothing is closed and nothing asks. A file
open in two of them is one text. A project never opened here starts with the open files that are in it. Unsaved files that are put aside
still count when Mini asks whether the Editor may be let go, are saved by "Save automatically", and follow a rename. The project's name
stands in front of the tabs and leads to the others; a tab whose file is in another project carries that project's tile. With the switch
off, or the project deleted, its unsaved files come to the ones outside projects. Which files were open is kept on this device beside the
workspace's own list, one entry a project (`apps/editor/src/desk/`, `session.ts`).

A file is in the project it was put in by hand, else in the one whose folder holds it. Quick open lists the project's files first among
equally good matches and says the project of every file from another one; Mod+Alt+Enter, or "Open in Shop" on the row, goes to that project
with the file in front there. Find in files, its Replace and Find a name start in the project (its folder, and its files put there by hand)
and have one choice beside it, "Everywhere", kept for each project while the Editor is open (`desk/finding.ts`).

A file in one project's folder that is at the same path in another's says "Also in Trip" in the status bar. A press, the row in More, or
Trip among the Diff view's choices compares the two, and "Bring over" puts the other's lines into the file in front as one edit with Undo;
the other file is only read, and only then. A file that is in no other project can be copied to one, never over a file that is there, and
not when its name says that it may hold passwords or keys (`desk/twins.ts`, `useTwins.ts`).

### In Terminal

* **What shows.** The project's tabs with their splits, and the one that was in front there. A tab is in a project because it was opened
  there or kept there from its menu, or because one of its sessions was put there by hand in the sidebar; then it shows there as well.
  Next tab, a tab by its number, reordering, the stopped shells in More, Reopen closed tab and the Sessions list keep to what shows.
* **What a new tab gets.** It is of the project and starts in its folder, unless something else says where: a split, a profile with a folder, a
  request that names one. A folder that can't be opened is said once, and the terminal starts in the usual one. An agent that starts a
  terminal without a folder gets the workspace's, as it was told, in a tab of the project.
* **What is elsewhere.** After the tabs, "3 elsewhere, 1 running" says what the hidden ones do: what waits for the person first, then what
  failed, then what runs. Its menu lists them by project, and a pick goes there with that tab in front. So does a press on a session in
  Mini's sidebar or in an alert. An agent's call never moves the person.
* **Outside projects** every tab shows, and one of a project has its colour as a small tile and "In Shop" in its name.
* **None yet.** A project without a terminal says so, and starts none by itself.
* **What is kept.** One list of tabs, always whole. A tab carries its project's id, and each project's front tab is beside the list, so an
  older version reads it as before. A deleted project's tabs show with the others and are its own again after Undo.
* **Past commands.** Command history knows where each line ran last: the project, the folder, when, and whether it failed. In a project its
  own come first, under "In Shop", then "Everywhere else". Enter inserts one as always, and "Open where it ran" (⌘↵ or Ctrl+Enter) opens a
  tab in its project and folder with it at the prompt, not run. These facts stand beside the list of lines and are stored only when that
  is, under a key of their own (`history-places/v1`); a line that looks like a secret has none, and a folder goes nowhere else.
* **Whose folder.** A shell can go into another project's folder than its tab's. Then "In Trip's folder" stands beside how the last command
  ended, and in the tab's name and tooltip. A folder in the workspace folder is told by asking the host once, a full one by its path, and
  one in `~` once a terminal was started in such a folder. When it is not certain, nothing is said.

* **One command in several.** "Run in several projects…", in More and in Command history, asks for the command and the projects that have a
  folder, and runs it in each: four at a time, every one in a tab of its own project that opens behind what is in front. One list says how
  it went, from the exit code the shell reports; a shell that reports none stays at "Running". A press on a row goes there, and once the
  list is closed after the end, terminals close by themselves when the command worked, is one known to leave nothing running, and nobody
  had opened them. Only the person can start it.

Code: `apps/terminal/src/desk/` (`model.ts` holds the rules, `useDesk.tsx` draws; `ran.ts` and `past.ts` are the past commands, `where.ts` the
folders; `everywhere.ts`, `useEverywhere.tsx` and `RunEverywhere.tsx` run one command in several).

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

## The sidebar

* **The shelf.** Each project is a row: a tile in its own colour, with a line inside for each app, and under its name a band whose
  stretches are the apps in it, as wide as their share. So how a project is made up is seen before it is opened. Five show, then
  "more". In the tabs-only sidebar the shelf is one folded line, which opens by itself when a tab is held over it.
* **Going in.** The tile glides from its row to the top, and the list becomes the project: the band, now made of buttons that open
  each app, then its things by app, open ones first. "Everything" goes back.
* **Adding.** Drag rows onto a project, or press `P` on a row, or "Add to project…" in its menu. Several picked tabs go together.
  The plus in a project lists what is open and the apps, and from two letters on also finds notes, chats, files, tasks, bookmarks
  and visited pages that are not open, with the search the palette uses. "New note" inside a project puts the note in it.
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
