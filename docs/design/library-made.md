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

## Trying an app before adding it

`POST /api/v1/packages/source` gives Mini's window the page that Builder keeps in every package it makes, from a listing the person can
already install. Nothing is installed or kept. The window draws it as Builder draws its preview: a frame with no origin, no host and no
network, and storage that ends with the page. A package with no such page says that it can't be tried here.

## Adding to a made app's page

`pages/library/made/parts.tsx` lists the parts beside the app and the lines a card can say. A feature adds one component and one row, in the
place the list keeps for it; a part with nothing to say draws nothing. The card shows the first line that has something to say.
