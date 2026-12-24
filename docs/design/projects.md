# Projects

Date: 2026-12-24. Status: two stages built, a Labs switch (`labs.projects`), off by default. Decision D155 in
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
| Who else sees it? | Nobody. See Privacy below. |

Code: `ui/shell/src/state/projects.ts` (pure), `state/projectsStore.ts` (storage and actions), `frame/sidebar/Projects.tsx` and
`ProjectPanels.tsx` (drawing), `state/projectSearch.ts` (finding what is not open), `frame/projectsCommands.ts` (palette).

## Privacy

* **Putting something in a project shows it to nobody.** A project is kept in this device's own storage
  (`mini.projects.v1.<workspace>` in localStorage), which no app, no agent and no server reads.
* **A private tab never goes in.** The Browser never gives the shell its address, and a tab without an address is refused. So are
  rows that are hidden while presenting or locked.
* **A saved address carries no sign-in.** User names, passwords, and the parts of a query or fragment that look like a token, code,
  key or session are cut before it is kept (`pageUrl`).
* **Names are not shown to others.** While Mini is presenting, locked, or Glance-safe says someone is beside the person, a thing
  that is not open is listed as "A page" or "An item", and nothing is noted.
* **The switch is safe to turn off.** Off, nothing is shown, followed or written, and what was saved is kept for when it is on
  again. A file from a newer Mini, or one that does not read, is never written over.

Not built, and waiting for the owner's decision because each gives someone or something a new right to see: sharing what is in a
project with a team, and the Agent reading a project by itself.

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
* **Asking the Agent.** "Ask the Agent about it" in the project's menu, or in the palette, opens the Agent with the project as a chip in its composer: its name, what it is
  for, and the names and addresses of up to 60 things in it. It is only made on that press, the person sees it before anything is
  sent, and it says nothing of what is inside a thing: the Agent asks for that as it always does, under each app's own rules. It is
  not offered while presenting, locked, or with someone beside the person.
* **Keyboard.** The arrows walk the project as they do the list. Delete takes out a thing that is not open. The palette has "New
  project", "Add … to a project…", "Open project: …" and "Leave …".

## Next

1. The pane arrangement of a project, kept and brought back with it.
2. Each app showing the project's things first while the person is in it. An app is told only its own ids.
