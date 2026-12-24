# The home page

What Mini shows in the first empty pane: when nothing is open, or in the first free column of a split. It answers three
questions in the order a person asks them: what do I want to do, what needs me, and where was I.

## What is on it

| Part | Shows | Comes from | Not shown when |
| --- | --- | --- | --- |
| Greeting | "Good morning", with the account's name, and the date | This device's clock and the signed-in account | Never. Without an account there is no name |
| The question | Asks the Agent, as many lines as it takes (Shift+Enter for a new one), sent as the command bar sends it, in this pane | The Agent app | No Agent is installed |
| Right now | Requests waiting for an answer, rows that wait on the person, runs that stopped early, chats and sessions that finished and were not looked at since, then what is at work, with the step it is on. Four, then "Show more" | `pendingRequests` and the sidebar's rows | Nothing is going on |
| Today | The day's list, only with The desk at this hour on | See `docs/design/mini-vision/SHELL-IDEAS-BUILT.md` | The lab is off, or the day is clear |
| Pick up where you left off | Up to six tabs, chats, notes and sessions, most recent first, then views closed lately | The sidebar's rows and `recents` | There is nothing to go back to |
| Apps | The first eight apps and Library, opened in this pane | The installed apps | Never |

The cards other labs put on the start page (Seasons, Mise en place, The next thing) sit under the question. A suggestion (Mise en
place, The next thing) lies along the page, words on the left and answers on the right, so the apps stay in sight below it.

## Rules

* **Nothing is made up and nothing is fetched for it.** Every row is something Mini already lists; a section with nothing in it
  is not drawn, so first use is the greeting, the question and the apps.
* **One thing, one row.** A request stands for its run, a run for its chat, and what is in Right now is not in Pick up. One app
  takes at most three places in Pick up while another has something to show.
* **One primary action:** asking. Everything else is a quiet row or tile.
* **Private stays private.** Private and hidden rows are never read; while Mini is locked or the person is presenting, the page
  keeps the greeting, the question and the apps only.
* **The page measures its pane** (a container query), so a third of a split reads as well as a full window. The other empty panes
  of a split keep to "Open something here" and the apps.
* **A wide pane shows both lists side by side** (880 px and up), so a busy day is in sight without scrolling. The page's width does
  not follow the work, and with a list on it the page starts at one height, so a row that comes or goes never moves the question.
* **The page does not repeat itself.** A request the page shows has no toast on top of it, as on the Requests page
  (`state/homeShown.ts`); a screen reader hears "1 waiting on you" instead.
* **The keyboard and the pointer get the same.** The arrow keys go between the question, the rows and the tiles by where they are.
  With nothing focused, typing starts the question. A row's right-click or menu key opens the menu it has in the sidebar.
* **There is always a way to it.** "Home" in the command bar puts the panes out of sight, as when another app opens over them, so
  everything stays open; the focus goes to the question, and Undo layout change brings the panes back.
* **A question is asked once.** The words travel with the open (`openView` hands them to an Agent that is already running) and leave
  the layout once the Agent has them (`state/agentHandoff.ts`), so a restart or a press on Pick up never sends them again.
* **Tokens only,** so every theme, material and contrast setting carries it. The one ornament, the light of the hour, is the lab's.

## Why it looks like this

Before, the page was one muted line and two centred clusters of small buttons that named some apps twice, and with The desk at
this hour on, a drawn room filled the window around them. References looked at for the redesign: the galleries on vibrant.design
(its bento and dark interface collections, for grouped rows on one quiet surface with a hairline between them, and an icon, a
title and one muted line per row), Notion's Home (a greeting, recent pages, the day's events) and Raycast's (what you use most,
one press away). The ideas are theirs to share; the layout, drawing and words are Mini's own.

## Code

`ui/shell/src/state/home.ts` (what is on it, pure), `frame/Home.tsx`, `frame/HomeSection.tsx`, `frame/home.css`; the pane itself is
`EmptySlot` in `frame/Panes.tsx`. Tests: `state/home.test.ts`, `frame/home.ui.test.ts`, `frame/firstRunPane.ui.test.ts`.
