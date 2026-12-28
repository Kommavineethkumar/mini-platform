# Made by your team

People make apps in Builder and share them with their workspace. This is the one page where everyone there finds them, tries one and
starts to use it. It joins what was in three places: the Library's "Shared with you", Builder's "Shown in <team>" and the app's own
question about shared records.

## What a person sees

* **The list** (`library/made`), "Made in <workspace>": the apps that are ready to add, then those still in the making. Each card says who
  made it, what it is for and one thing more at most. Its button is Add, Update or Open; one in the making says Try it and opens in Builder.
* **A page for each one** (`library/made/<package id>`): the app itself, running, so a person can press things before they add it. Beside it
  is what it may do, in the words of the install review, and whether people share its records, for somebody who has it what is new in the version offered now, then who looks after it ([builder-share.md](builder-share.md), "Who looks after an app"), for those who may change that or when it needs somebody.
* **One that was retired** leaves the list for **Retired here** at its foot. Its page stays for whoever comes by an old link: who retired it,
  what to use instead, and a plain Add for the records in it.
* **Add** is the Library's own: one review, then the app. An app whose records can be shared asks its own question when it opens.

The ways in: "See all" beside "Shared with you" and on Builder's "Shown in <team>", the Library's menu, the last step of sharing an app, and
`made.all` in the command bar. In a personal workspace there is no team, so none of them shows.

## When a team has many

Tried with thirty apps shared by eight of ten people (`tools/fixtures/thirty-made-apps.json`). Two things keep it clear:

* **Two apps with one name.** Three people can each make a "Request desk". Where another installed app has the same name, an app somebody
  shares shows who does: "Request desk (Priya)" in the sidebar, the launcher, the command bar, settings and its own window
  (`ui/shell/src/state/toldApart.ts`). It is a second name on this computer alone: nothing is renamed, what the team reads says "Request
  desk", and it goes when the other one is removed. A request to allow something says "Request desk by Priya", for every shared app. The host
  keeps who shares each one from the lists it reads anyway (`sharedBy` on `/apps`, `crates/mini-host/src/app_look.rs`).
* **Many shares in the inbox.** From four on, the apps shared with one place are one row there, one in the count: "Lena and 7 others shared 29
  apps with you". It opens this list. One new share under it reads and opens as any other (`packShares` in `inboxLogic.ts`).

Whoever shares an app under a name that is taken hears it before the press, and can change it or look at the other one
(`builder-share.md`).

## By project

A team that works in projects can keep the apps of one piece of work together. Projects are the workspace's own: nothing new is named here.

* **The list** has a section for each project with apps in it, by name, then "Not in a project". "Open project" goes there. An app that is used
  for two projects is under both. While nothing is in a project, and in a workspace without projects, the list is as it was.
* **With a project in front** its apps come first, "For <project>", together with those shared with that project alone; the others follow.
* **Group by project** ("Choose apps" with a project in front) and **Projects** on an app's page change it, for everyone in the workspace, with
  Undo. Those who only look see the sections and no button. It moves nothing: who can add an app, and what it may do, stay as they are.
* An app that is shared with one project alone is in that project already, and one shared with chosen people isn't put in one.
* A project that another workspace shares with some people here isn't offered: the grouping is for everyone in this workspace.
* The list's search finds a project by name.

The team's choice is in the workspace's own room `core/projectapps`, one entry for each app in each project (`in~<project>~<app>`, value
`{ "v": 1 }`), so two people who sort at the same time don't undo each other. An entry carries no name: the project's comes from the person's
own account, and the app's from the listing, so an entry for either that isn't there says nothing. Mini reads the room only where the
workspace has a project, once, and then hears of changes. `state/projectAppsModel.ts` has the rules and `state/projectApps.ts` the room.

## Trying an app before adding it

`POST /api/v1/packages/source` gives Mini's window the page that Builder keeps in every package it makes, from a listing the person can
already install. Nothing is installed or kept. The window draws it as Builder draws its preview: a frame with no origin, no host and no
network, and storage that ends with the page. A package with no such page says that it can't be tried here.

## Adding to a made app's page

`pages/library/made/parts.tsx` lists the parts beside the app and the lines a card can say. A feature adds one component and one row, in the
place the list keeps for it; a part with nothing to say draws nothing. The card shows the first line that has something to say.
