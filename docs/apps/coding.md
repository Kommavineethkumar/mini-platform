# Coding in Mini

How to go from "run it" to "committed" without leaving Mini, in ten steps. Everything works on its own, so use the steps you need.

Steps marked **Coding set** need a switch. They are off until you turn them on in Settings > Advanced > Labs, where "Coding" turns all of them on or off with one press. Everything else is always there.

Keys are written for a Mac first, then for Windows and Linux. `Keyboard shortcuts` in the More menu of the Editor and of Terminal lists them all, and finds one by what it does ("rerun", "git diff", "stash").

## The ten steps

1. **Open the project.** Choose the folder in Settings › Accounts › Workspaces. In the Editor, `⌘P` or `Ctrl+P` opens a file by name, and `⌘⇧F` or `Ctrl+Shift+F` finds text in all of them.
2. **See what it can run.** In a test file, `package.json` or a Makefile, a mark stands beside each test and script. Press it to put that one in Terminal. **Coding set:** `Run…` in the Editor's status bar (`⇧F9` or `Shift+F9`) and `Run a script…` in Terminal (`⌘⇧J` or `Ctrl+Shift+J`) list everything the project can run.
3. **Look at your site.** While a server runs, Terminal's bar says `Running at localhost:5173` with `Open` beside it. In the Editor, `See your site beside` in More opens it next to the code. If a port is already in use, the bar says so and takes you to the session that has it.
4. **See what failed.** Right-click in Terminal to ask the Agent about the last command. **Coding set:** after a failure, a line at the foot of the terminal opens the errors, asks the Agent or runs it again. When a test, a build or a check worked before, it says when, and `See what changed` opens just the files that changed since in the Editor. Each stands beside how it was, and can be put back. While a server keeps running, the same line says when it printed an error, with `Go to the line`, and it goes when the server starts again or builds.
5. **Go to the line.** Press a file name in Terminal's output to open it there. For an error from somewhere else, press `Paste an error` in the Editor where no file is open. **Coding set:** the lines your last run named are marked in the Editor, and so are the ones a running server printed. `F8` goes to the next one, `Shift+F8` to the one before.
6. **Fix it.** **Coding set:** to see what a variable holds, right-click it in the Editor and choose `Show this value when it runs` (`⌥⇧V` or `Alt+Shift+V`). Run the program in Terminal, and the value stands beside the line. Select code and press Explain, Review or Fix to ask the Agent. The question waits in the Agent's box until you send it. `⌥⇧T` or `Alt+Shift+T` goes from the code to its tests and back, to the test of the function you are in. A file without tests offers to ask the Agent for some.
7. **Run it again.** `⌘⇧Y` or `Ctrl+Shift+Y` in Terminal. **Coding set:** `F9` in the Editor runs its last command again, and `Run this again when files are saved` in Terminal's More repeats a command with every save until you press Stop. To test just what you changed, pick `Tests for what you changed` in `Run…`.
8. **Review what changed.** **Coding set:** `⌥⇧G` or `Alt+Shift+G` in the Editor lists the files changed since your last commit. Tick what looks fine, and write notes for the Agent about the rest. Files shows the same words beside each file.
9. **Commit.** **Coding set:** `⌥⇧C` or `Alt+Shift+C`, or the branch in the status bar. Tick the files, write a message (or ask the Agent for one) and commit. Commits go to GitHub only when you press Send. `Set these aside…` keeps unfinished changes for later, and `Bring back` returns them. In a merge conflict, `F8` goes from one conflict to the next, and you choose what to keep at each.
10. **Pick up tomorrow.** **Coding set:** after a `git pull`, a line at the foot of Terminal says what came in, opens it in the Editor, and offers what to do before the project runs again, such as installing packages or adding new settings to `.env`. After a break, a card in the Editor says where you stopped, and `Carry on` takes you to that line. When you change branch, the Editor offers the files you had open on it.

## What Mini does not do by itself

- A command runs only when you press it. A command that another app hands to Terminal waits at the prompt for your Enter. The one exception is a command you asked to repeat on save, which stops when you press Stop or type in its terminal.
- Nothing goes to the Agent until you send it. Files that may hold passwords or keys are left out of what is handed over.
- Nothing is committed, sent to GitHub or set aside without your press.
- To tell which settings are missing, the names in your `.env` are compared on this computer. Its values are never shown, kept or sent.

## One place for each job

| You want to | Go to |
| --- | --- |
| See the errors of the last run | The Editor's status bar. In Terminal, the line at its foot; `Errors you can open` steps aside while that line is there. |
| Go from a file to its tests | `⌥⇧T` or `Alt+Shift+T` in the Editor, or `Go to its tests` in More. The same key goes back from the tests to the code. |
| Open a site you run | `Open` in Terminal's bar. `Open what just started` in Labs only adds the addresses that are not there. |
| Run another command from the Editor | `Run…` in the status bar. While it shows your last run, `Run something else…` is in that list. |
| See changed files | The branch in the Editor's status bar with `Review and commit` on, else `Changed files` in More. |
| Find what broke something that worked | `See what changed` in the line at Terminal's foot, or in the results of a run in the Editor. It knows the passes since Terminal was opened, in memory only, and only inside the workspace folder. |
| Undo a commit | `Say what you want done…` in Terminal (Labs) puts the command at the prompt. Mini has no button for it. |

## For contributors

- The words people search for are in `ui/shell/src/state/labMoreWords.ts` (features with a switch), `ui/shell/src/state/codingFinds.ts` (always there), `apps/editor/src/keys/coding.ts` and `apps/terminal/src/KeysDialog.tsx`. `ui/shell/src/frame/codingWords.ui.test.ts` holds a table of phrases that must find something: add a phrase there with a new feature.
- Say changes, changed files, your last commit, set aside, the Agent, last run and in conflict. Do not say diff, stash, HEAD or working tree on screen.
- When no file is open and the folder is a code project, the Editor offers the Coding set once (`apps/editor/src/coding/`). It turns nothing on.
