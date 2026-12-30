# Builder: going on with an app after it is published

An app is not finished when it is published: people use it, and then they need more from it. This page is how the person who made
an app gets back to where it is made, works on the next version while everyone goes on using the one they have, and gives it to
them without losing what they put in. Giving an app to people the first time is `builder-share.md`.

## What happened before

Tried on 2026-12-24 in Mini's real window, with three people, for an app added to one Mini, one shared in a workspace and one sent
as a file.

| | Already worked | Did not |
| --- | --- | --- |
| The way back | Builder › Apps, in the same workspace | Nothing on the app itself led to Builder, except its name and icon. From another workspace there was no way at all |
| The next version | The app people have stays as it is while the next one is made | Builder did not say which version they have, or what is new since |
| An update | The app keeps its id and its records, asks again for new access, and people it is shared with are offered it | A field that was renamed or taken away took what people had put in it out of sight, with no word before. Files kept in it were deleted a day later |
| Going back | Undo, then publish | After Undo and another change the published version was gone |

And on 2026-12-28, as five people on one shared app:

| | Already worked | Did not |
| --- | --- | --- |
| A field that got another name, or became another kind | Nothing in it was lost | The new version showed the field empty, and an earlier version put back showed the values empty that people had put in since |
| Being offered the update | A small mark beside the app's name, and Updates | Nobody at work in the app saw it. The maker's words about the version were shown only after it was taken |
| A new version while someone types in the app | A change that Mini could not save yet was waited for | Half a form was cleared |
| The Agent | It could make a new app | It could not ask for a change to one that exists |

## The way it goes

1. **Change in Builder**, in the menu of the app and in its Library settings. It opens the app where it is made, also from another
   workspace. The Builder that is on screen takes it, so there are not two on one app.
2. **The next version is apart.** The header says "Version 3, version 2 is published" while another version is on screen than the one
   people have, and the chat marks that one **Published**. Nothing changes for anyone until Publish or Share.
   What a change means for the people who have the app, and for what they put in, is said before Builder makes it (`builder-says-first.md`).
3. **Publish says what is new since then**, in the words the person asked in.
4. **What people would stop seeing is said first.** When a list or a field that people may have put something in is not in the new
   version, or becomes a kind that some of its values do not fit (words to a number), Publish and Share name it. **Show it in Mobile** puts what is
   there in the field that took its place, in one press. **Ask Builder to keep it** writes the ask in the chat box. **Update anyway** goes on.
5. **People are offered the update.** Mini asks again only for access that is new, and the times they gave its daily work, and whether it is on,
   stay as they set them. See "Getting the new version" below.
6. **What people are told.** Share asks what is new before the next version goes to people who have an earlier one. The box starts with what
   the app keeps now that it did not, or what is new on its page, and shows only to its maker what they asked for since. The words go in the
   package (`core/app/news.ts`). Someone who used an earlier version reads them once, in one line at the top of the app, until they press
   **Got it**; who missed versions reads up to three notes. A person who is new to the app is told nothing, and its maker does not learn who read
   what. Which version a person read of is kept in the app's own storage, so an app that keeps nothing tells nothing. The words are not part
   of what makes a version new: one that was only added here goes out under the same number with them. Once a version was given to someone,
   or waits for an admin who was asked, its number stands for exactly that package, and other words make a new version. What the maker wrote is
   kept until a version goes out with it. After an earlier version was put back, the notes of what was taken out are left behind.
7. **Earlier versions**, in Publish, lists the last eight that went out, with when and where. **Put back** puts one on screen as a new
   version, whatever the chat did since; Undo takes it back. It still has to be published, and goes out as the newest version, so
   everyone who has the app is offered it.

## Getting the new version

- **Over the app, once it is open** (`ui/shell/src/frame/FrameUpdate.tsx`): "A newer version of Leads is here", what its maker says is new, and
  **Update**. **Later** puts it away until a newer one comes or Mini starts again. A version that wants more access says so and offers **Review**.
  Only for apps made in Builder: people use one of those together, so two versions side by side matter more than they do for Mini's own
  apps, which offer an update beside their name. Someone who was offline sees it when they are back.
- **The maker's words travel in `listing/listing.json`** of the package too (`core/package.ts`), so Mini can show them before the update is taken. A
  version nobody wrote words for has no such file. The Portal passes the words on with the catalogue entry (`listing`, PORTAL_API.md); from a
  Portal that doesn't yet, the notice comes without them, and the app itself says them once after the update, as before.
- **Someone who is typing is not interrupted.** The page tells Mini when a form or a dialog holds something that was not there before, or when
  words are being typed outside of one, and when that is over (`core/app/saving.ts`, the `typing` message, CONTRACT § 5). A new version
  that arrives meanwhile, by their own press or by itself, waits: "It opens when you finish what you are writing." **Open it now** goes on without
  the words. Before the page goes it saves once more. A search box does not count, and nothing of what is typed leaves the page.
- **Two versions at once** work on the same records. Each shows what it knows and leaves the rest of a record as it is.

## When a field changes

A version says what a field was before, beside its fields: `"moved": {"mobile": "phone: text"}`, new name, then the old name and its kind. Builder is
told to when it renames one, and **Show it in …** writes it (`core/app/moved.ts`). Nothing in the records is rewritten when the app updates.

- **Read:** the new field shows the old one's value as long as nobody put anything in the new one. A value that does not fit the new kind is
  not made up and not lost: a choice shows the word that was said, a number field stays empty and the words stay in the record.
- **Write:** a value put in the new field is written to the old one too, as the old kind, so people on the earlier version, and an earlier
  version put back, see it.
- **What was put in later wins.** Someone on the earlier version changes the phone after the new one set the mobile: the new version shows
  the change. The record keeps, beside the old field, what the new version last wrote there (`~name`), which is how the two are told apart.
- **Another kind under the same name** goes the same way: what does not fit is kept aside, and shows again when the field is that kind again.
- A list (table) that is renamed is not carried over; Publish names it as something people would stop seeing.
- `carryMoved` keeps a line about a move in the versions after it, also when the page is written anew and leaves it out.

## What is kept, and where

- **Records are never changed by an update.** A field a version does not know stays in the record, and shows again in a version that has
  it. That is why the words are "hidden, not deleted", and why an earlier version put back shows everything. The clean-up of files no
  record names (`core/app/files.ts`) reads all of a record, also what the app no longer declares, and waits while there are records
  of a list it does not know.
- **What went out is in the draft** (`Draft.sent`, `core/published.ts`): the version, the change it was made from, and where it went (this
  Mini, shared, a file). Never to whom: Builder is told where by Mini and nothing more. The pages of those versions are dropped last when the
  draft gets big, and the newest never is.
- **Which workspace an app was made in** is noted by Mini on this device (`ui/shell/src/state/builderHook.ts`), when Builder hands the
  app over. An app published before this has no note, and is looked for in the open workspace.
- **Two Builder views on one app:** a view that was out of sight reads the app again when it is shown, so it does not go on from an old copy.
  When the other view, or Mini's Agent, changed the app all the same since this one read it, saving keeps what both did
  (`core/bothSides.ts`): versions made on the other side are in History. A change the Agent was still making when the person made a
  version waits in the box.

## What an agent can do

`builder.apps.list.v1` lists the apps made here with the version on screen and whether it is the published one. `builder.app.change.v1`
leaves the words of a change for one of them. The person finds them in the chat box, reads them and sends them. An agent never
builds, publishes or shares by this, as D31 says.

## Not done

- Nobody is told how many records lack a new field that must be filled in. Each says it when it is opened (`builder-app-forms.md`).
- An app opened on another computer: its chat and versions stay on the one it was made on. A copy of it is not a way to go on with it.
  What the person keeps in the app can be on both (`builder-own-devices.md`).
