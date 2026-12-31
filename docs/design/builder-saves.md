# Builder: when a built app cannot save

People keep real things in the apps they make. This page is what an app made in Builder does when Mini cannot keep a change: the
person is told in the app, what they typed stays on screen, and it is saved as soon as it can be.

## What happened before

Tried on 2026-12-24 in Mini's real window, and read in the code. In each of these the change was gone after the app was opened again,
and nothing said so.

| Where a change was lost | Why |
| --- | --- |
| Mini did not answer for a moment (`localStorage`) | The list of changes was emptied before it was sent, and one failed call dropped it |
| One value was refused | The whole call was dropped, with every other change in it |
| Mini did not answer for longer (records, kept files) | Six tries, then no more |
| What was saved could not be read at the start | The app started empty and then saved nothing at all |
| The app was closed right after typing | The page did not hear Mini close it, and the last change had not gone out |
| The app was updated under an open pane | The old page's calls are refused, and it did not know |
| A text over the limit of its field | It was cut, with no word |
| A record that does not fit, in code without a `catch` | Nothing showed |
| `localStorage.name = value` | It was ignored |
| Mini took more than 5 seconds to answer the page's first message | The page took itself for one outside Mini, for good |

The page did post `app-storage-error` to the shell, which did not know that message.

## What the person sees

One line at the bottom of the app, over its content, drawn by Mini's script in the page and not by the app's code. Nothing shows while saving works,
or for a call that works at the second try.

| When | What it says | What it offers |
| --- | --- | --- |
| Mini does not answer | "Your latest change isn't saved. Mini isn't answering. Keep this open: it saves it by itself when Mini is back." | Try again, Copy it, Hide |
| Too large (one value holds 1 MB). `setItem` throws a `QuotaExceededError` at once, so the app can say it too, and what was saved before stays | "It is more than Mini can keep in one place. Shorten it or remove something, and it is saved by itself." | Copy it, Hide |
| Mini says no | "Mini says: …" with Mini's own reason | Try again, Copy it, Hide |
| The page lost its connection, such as after an update | "Copy what you need, then close the app and open it again." | The same |
| What was saved is not here yet | "Nothing is lost: it opens by itself when Mini is back." The app waits, so nothing typed can go over it | Try again |
| A record does not fit | The sentence that says why, such as "The notes can have up to 20,000 characters. This has 20,001." | Got it |
| The app is open outside Mini | "What you add here isn't kept" | Copy it |

**Hide** leaves a small "Not saved" in the corner until it is saved. **Copy it** copies the words that are not saved, as plain text.

**Closing the app.** While something in it is not saved, the app stays open out of sight when it is closed, and the shell says "Site
visits is still open, because your latest changes in it aren't saved." with **Open** and **Close anyway**. It goes by itself once the
change is saved. Its frame is not dropped to save memory, and an update of the app waits.

**What would end the page asks first**, only while something in it is not saved, and Cancel leaves everything as it is:

| | Asks |
| --- | --- |
| **Close and stop the app** | "Stop Site visits?" Stopping ends the app's access, so the change could not be saved after it |
| Closing a window of its own, from its menu, its shortcut or the window's own close button | "Close this window?" |
| Quitting Mini, or closing the main window when that quits | "Quit Mini?", one window after the other |
| Moving the app to another window, where its page would start again | Nothing to press: it stays, and Mini says why |

## How it works

- **One queue for the page** (`core/app/saving.ts`), for `localStorage`, records, kept files and the switch of scheduled work. A change leaves it
  only when Mini said it has it. One call at a time, so an older value cannot land on a newer one; the newest value of a key wins.
- **It tries as long as the page is open**, one second after the first failure and at most thirty seconds apart, and at once when the computer is
  back online or the page is shown. A refused call is sent again in halves, so that one bad value holds nothing else up.
- **Many at once.** An import, its undo and a copy put back (`builder-app-import.md`) are a `batch` of the same queue. The person waits
  for its answer in the Records window, so it ends at the first part that does not arrive and is not tried again.
- **Leaving.** When Mini closes the view, or the page goes away, what is left goes out in calls that outlive the page. A browser
  takes 64 KB for those.
- **A lot at once.** More than 200 changes on their way (an import) count as unsaved for the shell and for closing the window, without a line
  in the app, until they are stored.
- **Opening.** When what was saved takes longer than 0.7 s to read, the app says "Opening what you saved…" until its script runs.
  A button pressed before that is pressed for the person once the script runs: the last one, if it is still there and no more than 10 s ago.
- **The shell** hears `unsaved {on}` from the page (`docs/CONTRACT.md` § 5) and keeps the view (`ui/shell/src/state/unsaved.ts`).
- **The desktop** is told by the shell which windows hold such a page (`{"type":"window","op":"unsaved","value":true}`). The close button of
  such a window, and Quit, go to the shell first (`crates/mini-desktop/src/unsaved.rs`). Every other window closes as it always did. A second press
  of the close button, after the time of a double click, closes the window, so a page that does not answer cannot hold it.
- The script goes into the app's page as text when the app is made into a package, so its functions name nothing outside
  themselves.

## Apps published before Builder 1.8.0

The script is part of the app, so an older app keeps the old one until it is published again: **Publish**, then **Add again**, or **Share** for those
who have it from a workspace. No change to the app is needed, and records stay.

Until then Mini's window helps with what it can see: it hears the old `app-storage-error`, and shows "Your latest change in Site
visits may not be saved. Keep it open, copy what you need, then make the change again." or, when the saved data could not be read,
that it did not open, with **Reload**. It cannot try again or copy for such an app, and it is not told of records that failed. An app from Builder 1.7.0 tries again and says so
itself; it is missing the rest of this page, such as staying open when it is closed. Neither kind says `unsaved`, so nothing asks for them.

## Not done

- Turning an app off or removing it in Library, and shutting down the computer, do not ask.
- Two panes on one app: an app that keeps records or has scheduled jobs is told when a `localStorage` value changed in the other pane; any other
  app's panes each hold their own, and the later one to save wins. Of a record, only the fields changed here go over what is stored
  by then (`saving.ts` `merged`).
- A crash in the app's own code that is not about saving is told by Mini's window (`app.error`), not here.
