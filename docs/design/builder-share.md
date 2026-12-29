# Builder: giving an app to other people

An app made in Builder was hard to give to anyone. In a team workspace Publish offered only "Add to my Mini". This page says what
was hard, the one path that replaced it, and what is enforced where. Sharing an app's *records* is `builder-team-data.md`.

## What was hard

Tried on 2026-12-24 in Mini's real window, with a workspace admin and two members:

| Side | What happened |
| --- | --- |
| Sender | Publish could share in a project only, not in a workspace |
| Sender | More › Share with my team opened a developer page about something else, and nothing left the computer |
| Sender | The way that worked: download a copy, open the Library, open its More menu, type the file's path |
| Sender | Nothing showed who has the app, or how to stop |
| Receiver | Nobody was told |
| Receiver | The app stood last of 28 in the Library, marked with the address of a server |
| Receiver | Adding it took three windows, one of them a question with one possible answer |
| Receiver | An app sent as a file could only be added by typing its path |

## The path

**Share** stands beside Publish, and once people have an earlier version the Publish panel offers "Share this version" too. One press checks the app, packs it and opens Mini's Share window:

1. **Who gets it:** everyone in the workspace (or the open project), or only people the sender chooses.
2. **What they get:** the app only, or the app and its records. These are different things, so the window always says which.
   "And its records" shares the app, then opens it on its own question (`builder-team-data.md`); the person still presses Share there.
3. **Share.** A member may share their own app in their own workspace. Where the organisation wants an admin asked first, or an
   admin said no to the app before, it says **Ask to share** or waits for that yes.

**The name is taken.** When another app here has the same name, the window says so before the press: "Priya already shares an app
called Team lunch here", with what that app is for. **Change the name** goes to Name and icon in Builder, which then offers to share it.
**See that app** opens its page in the Library. Share still works as it is, since two teams may both want a "Request desk". It is
said once: not for the next version of an app that is out there under that name, nor while a request with it waits.

The people it is for find it in the inbox, "Asha shared an app with you", and on top of the Library under **Shared with you**. From
the inbox one press adds it, for that person only, and the end offers Open and what it can do in their day (`builder-settle-in.md`). An app that asks for a permission shows its review first.

On another computer of the person who shared it, the app stands at the very top of the Library under **Yours, from another computer**
until it is added there. **Open in Builder** then goes on with that very app. Its own records follow as `builder-own-devices.md` says.

An app nobody else should see goes the same way without being shared. At the foot of the Share window, "Only for yourself?" leads to
**Put it on your other computers**: the person's own account keeps the app, only they find it, and the same window sends a newer
version later or takes it off again. A copy that was added stays. It is not offered while the app is shared in that place, since it
reaches their other computers already, nor to someone who is signed in nowhere.

| Later | What happens |
| --- | --- |
| A newer version | Share says "They have an earlier version" and offers **Send this version**. People who added the app see the update sign on it and press it. Nobody gets a second inbox row for a version. When it would hide something they have put in, Share says so first (`builder-updates.md`) |
| Other people | The same window changes who has it. Someone left out keeps the copy they added and gets no more versions |
| Stopping | **Stop sharing** says what it does before it does it: nobody new can add it, no more versions, copies stay |
| An admin is asked | They get "Ravi asks to share an app", see who would get it and what it can use, and say yes, or no with a reason. The sender hears the answer in the inbox |
| Someone outside | **Send as a file** saves the app as a file. It holds the app and never records. The other person chooses the file in Library › More › Install from file |

## Who looks after an app

A shared app has one owner, the person who shared it first. The app's page in the Library and its settings say who that is, under
**Looked after by**. The owner sends its next versions. Handing over a *draft* in Builder is something else: whoever carries on there
gets an app of their own (`builder-team-apps.md`). Here it stays the very app: the id, the versions and everybody's records are the same.

| What happens | How it goes |
| --- | --- |
| The owner moves on | **Hand over** asks one person, with a note. They find "Asha asks you to look after Team lunch" in the inbox. It changes hands when they say yes, and not before; the owner can take the question back |
| The owner has left | The admins where it is shared get a row, "Asha left, so who looks after Team lunch". An admin takes it on at once, or asks someone. The app works as before meanwhile, and its page says that nobody sends new versions |
| Someone is removed, with their work given to a teammate | The apps go to that teammate too, who is told |
| The next owner changes it | **Open in Builder** brings that very app into their Builder: the same id, version and shared records. What they send is an update for everyone who has it. When their copy is not the newest, they update first |
| The old owner opens Share | It says who looks after the app now. A version sent some other way waits for an admin, as from anybody else |
| Nobody should use it any more | **Retire** takes it out of the Library and stops new versions, with a reason and the app to use instead, when there is one. People who have it are told, and keep it with every record |
| Someone needs the records later | **Retired here**, at the foot of the Library, still has the app. Adding it opens the same shared records |
| It was a mistake | **Bring it back**, in one press, by the owner or an admin where it is shared |

Retiring is not deleting. Nothing on anyone's computer is touched, and shared records stay in the workspace. **Stop sharing** is
smaller: it is for one place, and says nothing to the people who have the app.

| Part | Where |
| --- | --- |
| Who may do what, the inbox rows, what happens when someone leaves | `crates/mini-portal/src/service/app_keeping.rs` |
| The window, the row and the banner, the retired list | `KeepApp.tsx`, `KeepLine.tsx`, `RetiredApps.tsx`, `keepModel.ts` in `ui/shell/src/pages/library/` |
| Bringing the very app into another Builder | `ui/shell/src/frame/CustomiseApp.tsx` (`carryOn`), `same` in `apps/builder/src/core/carry.ts` |

- Only someone who can share its updates everywhere the app is shared can look after it. The list offers nobody else.
- An app that is also shared in another organisation, or with everyone, does not change hands from here: the window says why.
- What its shared records are kept under is read from the installed package by the host (`builder_team_key`). Without it the next
  version would open empty for everybody.
- A Portal that does not know this says nothing, and the window's parts are not shown (`app.keeping` in `GET /health`).

## How it works

| Part | Where |
| --- | --- |
| The Share button, and what a version means | `apps/builder/src/ui/ShareButton.tsx`, `src/core/sending.ts` |
| The Share window and what it reads | `ui/shell/src/pages/library/ShareApp.tsx`, `shareModel.ts` |
| The admin's answer | `ui/shell/src/frame/AppReview.tsx` |
| Who a listing is for, stopping, the inbox rows | `crates/mini-portal/src/service/app_sharing.rs` |

- Whether a name is taken is read from the Portal's list of apps for that place, the one the Library shows (`nameTaken` in
  `shareModel.ts`). So it speaks only of apps the person may see. When the list cannot be read, the window says nothing of it.
- Builder hands Mini the package and nothing else (`mini.builder.share`). Mini draws the window, so an app or Builder cannot choose
  who gets something, and nothing leaves the computer before the press in it.
- A shared app is a listing, as before, with one more thing: `people`. Without it, a listing is for everyone in its scope.
- The listing approved last in a scope says who the app is for, older versions included. Taking someone out holds for all of them.
- A version always means the same app. Unchanged, the app goes out again under the version it had, so the sender's own copy and the
  shared one are one version. Any change, a new name or going back to an older version gets the next number.
- One inbox row per app and person. A Mini that does not know these rows does not get them (`?apps=1`).

## What is enforced, and where

- **The Portal** checks that the sender may publish there, that everyone chosen can see the scope, and who may let an app in. It
  keeps an app for chosen people out of everyone else's catalogue, search, download and events.
- Choosing people only ever makes an audience smaller. It gives nobody a right they did not have.
- An older Portal would not read the names and would share with everyone. Mini asks the Portal first (`features` in its health
  answer) and does not offer the choice where it cannot be kept.
- Admins of the workspace see every listing, also one that is not for them, because they answer for what runs there.
- An app that was added runs on that person's computer. Stopping does not remove it.

## Limits

- Chosen people are at most 50, and in the same workspace or project. For anyone else there is the file.
- Records are shared with the whole workspace, never with chosen people only. The window says so where it matters.
- A file cannot be taken back and has no updates.
- An owner or admin decides whether an admin is asked first: **Members share their own apps**, in Settings › Accounts and
  organisations, and in the Portal app under Policies › Publishing. Both are the one key `memberShare`. Turning it off takes
  back nothing that is shared; turning it on does not let in what is already waiting for an answer.

## Other ways, and what a switch would take

| Way | For | Against | To switch later |
| --- | --- | --- | --- |
| **Listings with people; a member shares alone in their workspace** (this, D154) | No waiting, as D26 and D31 say | Apps nobody else looked at reach the whole workspace, though each person still chooses to add one | |
| An admin lets every member's app in | Someone looks first | A member waits for an admin | One switch in Settings: Members share their own apps |
| A link anyone can open | Simplest for people outside | Code from a stranger, one press away; needs signing and a public Portal first | Large |
| Updates by themselves | Nobody runs an old version | An app could change under someone's hands | Moderate; the update rules exist (`updates`) |
