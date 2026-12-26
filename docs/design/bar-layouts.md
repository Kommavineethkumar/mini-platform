# How the sidebar and the top bar sit

How a person decides how much room the two bars take, and gets it back in one press.

## The problem

The sidebar could already be full, a strip of icons or hidden, with a width to drag. The top bar could not: it was always 48 px, unless the "Hide the top bar" lab was on and the person had worked for a while in one pane. "Fill the window" gave one view the whole window and hid the one beside it, so two apps side by side always had both bars. And each of these was its own setting: going from writing to reading took three changes, and a window moved from a wide screen to a laptop kept the arrangement of the wide one.

## What there is

**The top bar has three forms.** Full is what there was. Slim is two thirds as high and drops the words beside the app's name. Hidden leaves a thin line with a grip. The pointer resting at the top edge, a press on the grip or F6 brings a hidden bar **over** the page, so no app is resized for a look at it, and it goes again when the pointer or the keyboard leaves it, or with Escape. It stays while one of its menus is open. A question that waits for the person, a live microphone, a recording and the layout editor bring it back in its place until they are done; work that goes on by itself does not.

**"Sidebar and top bar"** (`frame/bars/BarsPicker.tsx`) shows five arrangements as pictures of the window as it is: its panes at their widths with their apps' icons, and the sidebar at its width. A press applies one and the picker stays open, so the window behind it is the real preview, and "Put back" returns to how it was. Two rows below set each bar by itself. Up to twelve can be kept under a name, renamed, changed to what is on screen, and deleted with Undo. It opens from the layout menu, a right press on the top bar, the command bar and its key.

**The calm view** is only the panes, edge to edge, with the line between them still there to drag. It is a skin beside "Fill the window" (`stageModeModel.ts`, kind `panes`), so the way out is the same: its key, or the pointer at the top edge. It is never kept over a restart.

**Each size of window has its own.** Below 1100 px, from there to 1680, and above. A window that is dragged has to rest at a size for a moment before it changes. What a size had last is back when the window has that size again, and when Mini opens in it. In a narrow window the sidebar can be icons or hidden, and below 800 px it is always hidden, as before.

| Considered | Why not |
| --- | --- |
| The hidden bar pushes the page down when it comes | Every app would be laid out again, twice, for a look at the clock. |
| Using the "Hide the top bar" lab for this | It decides by itself, for one pane, while somebody works. This is a choice that stays. They share the line, the grip and the ways back (`frame/ChromeSeam.tsx`). |
| Kept arrangements as saved layouts | A saved layout is about panes and syncs. How much room the bars take belongs to this screen. |
| The system's full screen for the calm view | It moves the window to a space of its own on a Mac. F11 and the green button are there, and go together with the calm view. |

## Keys

| Key | Mac | What it does |
| --- | --- | --- |
| Alt+B | ⌃⌘B | Sidebar and top bar… |
| Alt+Shift+B | ⌃⇧⌘B | The calm view, and out of it |
| F6 | F6 | A hidden top bar, with the keyboard in it |

Each of Mini's five arrangements is a command of its own, so a key can be given to it in Settings › Shortcuts. The Terminal keeps Alt keys for its program.

## Limits

* Everything is kept on this device (`mini.bars.v1`).
* The looks that draw their own bars instead of Mini's keep them as they are.
* On a Mac a slim bar is 40 px, not 34: the system draws the window's buttons at the height of the full one.
