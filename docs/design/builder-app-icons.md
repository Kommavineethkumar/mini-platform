# An app's name and icon

People who built apps said: "They are not getting any icons. There is no control over changing the name."

## What was wrong

Seen by making an app from a sentence and using it in Mini's own window, light and dark.

| Where | What happened |
| --- | --- |
| Sidebar, All apps, search, the pane's title, the installed notice | A thin black outline (a box, a note) beside Mini's own coloured icons, so it read as one of Mini's buttons. In dark mode it could not be seen. |
| Mini's sidebar, under Builder | Every app had Builder's icon. |
| Adding an app | The review showed a grey stand-in, since the app was not installed yet. |
| Changing the icon | There was no way, by hand or by asking. |
| Renaming | It worked in Builder and nowhere else: the installed app, and the heading inside the app, kept the old name, while Publish said "This version is in your Mini". |

An app's icon is drawn as an image, and an image has no text colour to follow, so an outline in `currentColor` is always black.
Builder shipped exactly that.

## The icon

Mini draws an icon for each new app, in layers and colours like those of its own apps, while the app is written
(`builder-drawing.md`). Under it there is always a second one, ready without a model: a rounded tile in one colour with a symbol, or
the app's initials, in white (`apps/builder/src/core/appIcon.ts`). Whichever the app has is the package's `icon.svg`, so Mini shows it
everywhere it shows the app, and it is what Builder shows on Start, in Publish, in About this app and in Mini's sidebar.

What it is made of, first match wins:

1. What the person chose (`Draft.icon`): a symbol or initials, and a colour. Either can be left to the app.
2. The icon Mini drew for the app (`builder-drawing.md`), which has no tile. An app is without one, and so shows
   its tile, when no drawing came out well, when no AI model is connected (an app from a template), when the model has a small memory,
   or when it was made before Mini drew icons.
3. The symbol the model named for the app, in the app's own accent colour.
4. The app's initials, on a colour that stays the same for that app.

The symbols are the kit's, and 56 more for what tools at work and at home are about (a cart, a truck, a receipt), drawn from the
same set by the same generator (`tools/icons/app-glyphs.json`). They live in Builder, so no other app loads them.

**Apps already installed** have the old outline in their package. The host puts such an icon on a tile when it serves it
(`crates/mini-host/src/icon_tile.rs`), for any app that is not Mini's own, so they look right without being added again. The
package on disk is not changed. The next time the app is added from Builder it brings its own tile, in its own colour.

**A changed icon shows at once.** The address of an app's icon is the same for every version, and a page keeps the picture it has.
The shell ends the address with the package's mark once the package changed while the window was open (`state/iconFresh.ts`). Other
apps read the marked address from `GET /api/v1/apps`, and are told by `apps.changed`.

## The name, and changing both

One dialog, **Name and icon** (`apps/builder/src/ui/NameIcon.tsx`): the name, a colour, and the icon Mini drew, a symbol or the app's initials, with
the icon as it will be beside them. It opens from

- the app's icon and name at the top of the working screen, its card on Start (More › Name and icon), About this app and Publish;
- Mini itself: right-click the app in the sidebar, or its page in Library. Both open Builder on that app (`{ nameApp: id }`), which
  says so when it no longer keeps the app. They show only for an app Builder made.

Asking in the chat works too. A change sends only edits, never the app's header, so a reply names what changes in a line of its
own: `@@NAME New name`, `@@ICON truck`, or `@@DRAW icon: a delivery van` for a new drawing. `@@ABOUT What it is for`
changes the one-sentence description the same way (it goes with the version, so Undo takes it back). The model is told the name and icon the person sees. A reply without those lines never
changes either.

**Inside the app.** The page's title and the first heading that says exactly the old name change with it. Anything else that holds
the name (a tab, a record, a line of code) may mean something else and is left for the person to ask about.

**It is one step.** It shows in the chat, and Undo and Redo carry the name and the icon (`Turn.naming`). While a change runs, a new
name waits and is made after it.

**What never changes.** The app's id is made when it is first added and does not follow the name. What the app keeps, its
permissions, its schedules, its shared records and the actions other apps call all go by the id, so a rename touches none of them.

**An app that is in Mini** is sent there again, in the version Mini has now with only the new name and icon
(`installedCopy`): changes the person has not published stay unpublished. If that version is no longer kept, nothing is sent and
Builder says to publish. Publish also says when the name or icon has changed since the app was added.

**Mini still asks.** A package is reviewed as before when the app uses something that needs a yes; skipping that for a rename would let
a package through unseen. What is different for an app that is already here: the review says "Rename … to …" or "Update …" in place of
"Add …", and starts from what the person decided before. It used to start with everything on, so adding an app again could turn a
refused permission back on. A package that asks for anything more is never called a rename. The "Mini
can't check who made this file" warning still shows the first time an app is added, and no longer each time Builder sends that same app again.

## For the whole team

A team has one app, and talks about it by one name. Its maker's Mini has a new name at once; everyone else has their own copy, which
stays as it is until they press Update. So for as long as that took, one person's Leads was another person's Customers.

- **The maker shares it.** After a new name or icon for an app other people have, Builder says that they still see the old one, with
  **Share it now**. Nothing goes out by itself: sharing is the maker's step, as for any version (`builder-share.md`).
- **The name and icon come first, the version when each person takes it.** Once the list an app came from holds a newer version under
  another name or icon, the installed copy goes by those (`crates/mini-host/src/app_look.rs`). Its code, what it asks for and its
  version stay until Update. An app that is open is not reloaded. A view, widget or search whose title is exactly the app's name takes
  the new one too; words with the name in them, and the app's own page, are the version's and come with it.
- **Everything follows, since nothing keeps a second name.** The name is written on the install, so the sidebar, tabs, search, links,
  requests, notices, cards and widgets have it. Where an app has only another app's id, it asks Mini for the name
  (`noteAppNames` in `sdk/types/appNames.ts`, `followAppNames` in the SDK) in place of making one from the id, which holds the first name for good.
- **Old links open it.** A link holds the id. The old name still finds the app in search until the new version is taken, and the notice
  that offers that version says what it was called.
- **A name is not a way to pass for something else.** A name of one of Mini's own apps, an empty or very long one, or one with hidden or
  turning characters is not taken before the version is. Only an app Builder made and a Portal lists follows at all.

What a person wrote themselves (a note that says "Leads", a tile they gave a title) is theirs and stays.

## What was considered

- **Updating everyone at once.** The shortest way to one name, and an app would change under people's hands, or ask for more without them.
- **A list of names beside the installs.** Every place that reads a name would have to ask it, and the first one forgotten shows the old name.

- **A symbol for every app, never a drawing.** This was the first choice, because pictures from a language model are uneven and a bad
  icon is worse than a plain one. Since then a drawing is measured, looked at as a picture and corrected, and one that does not come
  out leaves the symbol on its tile. The cost is two to four more questions to the person's model for each new app.
- **Tiles in the shell only.** The Agent, Notes, the Dashboard and a phone read the same address and would still show the outline.
- **An id that follows the name.** It would look tidier and lose the app's data and every link to it.
- **Uploading a picture.** Useful for a company's mark; left for later, since a picture needs its own size and content checks.
