# Canvas

This is the first per-app guide in the repository. It lives here because no other place existed for one: the developer notes for an app sit in `apps/<name>/README.md`, and `docs/APPS.md` covers how to build an app, not how to use one.

It describes what the Canvas on this branch does, how to reach each feature, and every keyboard shortcut. Controls are named as the app shows them, in `code` style. The Canvas is a collaborative whiteboard: people who share a board see each other's changes as they happen.

A few words used throughout. A **shape** is anything drawn on the board. A **frame** is a shape that holds other shapes and moves them with it. A **connector** is a line or arrow joined to two shapes. A **moment** is one saved snapshot of the board in its history. A **mind map** is a tree of connected shapes that the Canvas lays out for you. A **view-only** member can look at a board, move around it, export it and copy from it, but cannot change it.

## Shapes and tools

A canvas is an unbounded board made of shapes. A shape is one box on the board: a rectangle, a sticky note, a piece of text and so on. A frame is a shape that holds other shapes. A connector is a line that joins two shapes (it is covered in its own section below). Every shape can be moved, resized, duplicated, deleted and put in front of or behind other shapes, and every one of those changes can be undone.

### The toolbar

The row along the top of the Canvas starts with a group labelled `Tool`. It shows six tabs, each a small drawing and its name: `Select`, `Rectangle` (or the shape picked last), `Text`, `Sticky note`, `Connector` and `Draw` (see [Drawing by hand](#drawing-by-hand)). The current tool is the pressed one. The chevron after them (`Pick a shape`) opens the other shapes: `Rectangle`, `Ellipse`, `Diamond`, `Pill`, `Hexagon`, `Cylinder`, `Table` and `Frame`, each with its key; it shows as active while one of them is the tool. `More shapes and stickers…` under them opens [the shape and sticker library](#the-shape-and-sticker-library). Each tab's tooltip adds the key that picks it, for example `Connector (L)`. The letters are also listed under Keyboard shortcuts, in the Board table, and the command menu shows each one next to its `... tool` entry.

After the tools, the toolbar holds the following controls, left to right. It stays one calm row: controls that apply only now and then appear when they apply, and everything else is in `More` (the `...` button at the end).

| Control | What it does | When it is there |
| --- | --- | --- |
| `Undo`, `Redo` (icon buttons; their tooltips add `Mod+Z` and `Mod+Shift+Z`) | Step back or forward through your changes to this board. The board keeps the last 200 steps, and starts with none each time you open it. | Always shown, in the same place, so the bar never shifts. Greyed out when there is nothing to undo or redo. Hidden when the canvas is view only. |
| `Comment for the Agent` | Switches to picking a shape to comment on; also reached with `C` on one selected shape. | Only while that mode is on (it is turned on from `More`), with the Labs setting `Labs: Comments to the Agent` and edit access. |
| `Delete`, `Arrange`, `Copy link to selection` (or `Copy link to this frame` with one frame selected) | Act on the selection. `Arrange` holds `Bring to front`, `Send to back`, and align and distribute for two or more shapes. | While something is selected. `Delete` and `Arrange` need edit access; `Copy link` works on a view-only board too. |
| `Comment` | Starts a comment on the one selected frame. | While one frame is selected and you can comment. |
| The zoom figure (its label reads `Zoom, now 100%` with the current figure) | Opens the zoom menu: `Zoom to fit`, `Zoom to 100%`, `Zoom to selection` (while something is selected), `Zoom in` and `Zoom out`. The zoom stays between 10% and 800%, and fitting never zooms in past 100%. | Always shown on a wide pane. |
| Export, `Comments` (with the number of open threads), `Chat` (while there are unread messages) | See their own sections. | As described there. `Comments` is not on a board of your own made with `New board`, which has none. |
| `More` | With a selection, first `Make an app from this`, `Start a session about this`, `Ask the Agent about this` and `Send to…`, with a line under them (and `Start from a layout…` and `New mind map` wait behind `More…`). Then `Present frames as slides`, `Start from a layout…`, `New mind map`, `Describe a diagram`, `Layers`, `Chat`, `Workshop`, `Inspect`, then `Command menu`, then `More…` for the rest (`Add to a task…`, `Where frames stand`, `Overview`, `Board history`, `Comment for the Agent`, `Pin this board`, `Keyboard shortcuts`). Each row shows only when it applies. | Always shown. |

On a pane up to 1080 pixels wide the tool tabs show only their drawings (the name stays in the tooltip and for screen readers), so selecting a shape does not fold the bar onto a second row. On a narrow pane (560 pixels wide or less) the bar keeps one row: `Comments` moves into `More` (with the number of open threads beside it), `Zoom to fit`, `Zoom in` and `Zoom out` move into `More…`, and `Delete`, `Arrange`, `Comment` and `Copy link` float in a small bar at the foot of the board while something is selected. Every one of them is still in the command menu and keeps its key.

The side panels (`Layers`, `Comments`, `Chat`) share one header: the title and a close button. A row in Layers shows the shape's drawing and its own words; a shape with no words is named by its kind, and a connector with none by what it joins (`Start to First step`). Double-click a row, or press `F2` on it, to type its name in place: a frame's name, or the words of a shape or a connector. `Enter` or a press elsewhere keeps it, `Escape` leaves it as it was, and it is one undo step. A text box left empty keeps its words, and words over several lines, like the cards of a session board, open on the board instead. A right-click on a row (or `Shift+F10`) opens the same menu as on the board. A frame stands above what it holds, and at each level the front shape is first. The arrow at the end of a frame's row folds what is inside away and leaves how many rows that is (`Show 3 layers inside`); this device remembers which frames are folded on each board. A folded frame opens by itself when you pick something in it, and a search looks inside every frame. The menu beside the search has `Fold all` and `Open all`, once a frame on the board holds something. Drag a row to put its shape in front of or behind another, or into or out of a frame: a line shows where it will land, and a frame it goes into is ringed. `Alt+Up` and `Alt+Down` do the same one place at a time. The shape keeps its place on the board, and each move is one undo step. Pointing at a row, or moving to it with the keyboard, outlines its shape on the board, so you can see which one it is before you pick it. A panel with nothing in it yet says so in one line with what to do next: `No shapes yet` in Layers, `No comments yet` (or `No comments on this frame yet`) in Comments and `No messages yet` in Chat. On a narrow pane Layers and Comments open as a sheet from the bottom and Chat covers the board.

### Starting a board

An empty board shows a card in the middle titled `Start your board`, with one main button and a row of starter layouts. `Add a sticky note` puts a sticky note in the middle of the view and opens it for typing. When shapes were copied or cut on this Canvas, `Paste 3 shapes` (or however many) stands beside it and puts them in the middle of the view; pressing `Mod+V` when nothing comes of it brings up a plain `Paste`, which reads the clipboard or says why it cannot. The four layout cards each add a ready-made arrangement made of ordinary shapes, and `All 32 layouts…` opens the rest:

| Layout | What it adds |
| --- | --- |
| `Brainstorm` | A `Brainstorm` title and six sticky notes in a grid. |
| `Look back` | Three frames, `Went well`, `To improve` and `Next steps`, with two sticky notes in each. |
| `Flow chart` | A short flowchart: `Start`, `First step`, `Decision`, `Next step` and `Done`, joined by arrows, with `Another way` when the answer is `No`. |
| `User journey` | Four stage headings (`Discover`, `Try`, `Buy`, `Use`) over three lanes (`Doing`, `Thinking`, `Feeling`), with a sticky note for each stage in each lane. |

A layout goes in the middle of the view, or beside what is already there when the middle is taken, in front of everything else. It is added as one step (one `Undo` takes all of it away), it is shared with everyone on the board like anything drawn by hand, and its shapes are selected and brought into view once it is in. A layout that would take the board past its limit is refused whole with the board's usual message. Under the cards, a quiet line lists the keys for `Sticky note`, `Rectangle`, `Text` and the command menu.

The layouts stay available after the first shape: `Start from a layout…` in `More`, in the right-click menu of empty ground and in the command menu opens all of them. The command menu also has one `Add layout: …` command for each; the four above are always listed, and the others show when you type their name or another word for them. None of them is offered on a view-only board.

#### All the layouts

`Start from a layout…` shows every layout with a picture of what it puts on the board, drawn from its own shapes in the colours of the page.

| Group | Layouts |
| --- | --- |
| Planning | `Week plan`, `Roadmap`, `Project brief`, `What to do first`, `Goals`, `What could go wrong` |
| Workshops | `Brainstorm`, `Sort the ideas`, `From a problem to ideas`, `Where we stand`, `Choose together`, `Workshop plan` |
| Diagrams | `Flow chart`, `Who does what`, `System map`, `Team chart`, `Decision tree`, `Loop`, `Why did it happen?` |
| Research | `User journey`, `Who we make it for`, `What people told us`, `From facts to ideas`, `Compare with others`, `Try it out` |
| Team rituals | `Look back`, `Daily check`, `How was your week?`, `First meeting`, `How we work together`, `Thank you`, `What we decided` |

- Pick a group on the left, or type in the search. It finds a layout by its name and by other words people use for it, such as `swot`, `okr` or `standup`.
- Press a card to see it larger beside the list, then `Add to the board`. A double press, or `Enter` on a card, adds it at once. The arrow keys go from card to card, and `Arrow down` in the search goes to the first one.
- `Used last` on top has up to four layouts you used on this device.
- On a narrow pane the groups are a menu, and a card opens its picture over the list, with `All layouts` to go back.

The layouts your team shares are in the same dialog, at the top and under their own name on the left.

#### Layouts your team shares

Select a frame, or a few shapes, and choose `Save as a team layout…` (in the right-click menu under `More…`, in `Share and plan`, or in the command menu). Give it a name, and from then on everyone in the workspace or project finds it under `Your team’s layouts` in `Start from a layout…`, with a small sketch, who saved it and when. An empty board has a `Your team’s layouts…` button once there are some. Placing one works as for a built-in layout: the same place, one undo step, plain shapes that are the board's own from then on.

Sticky notes are saved empty unless you tick `Keep the words on sticky notes`, so what people wrote last time does not turn up on another board. Frame names, headings and other words stay. Comments, votes, tasks, locks, speaker notes and links to apps never come along. Pictures, cards from other apps and hidden shapes are left out, and the dialog says how many.

`More` beside a layout has `Rename` and `Remove for everyone`, with `Undo`. No board changes when a layout is renamed or removed. Anyone who may edit in the workspace or project can do both; people who can only look cannot save or place one. A place keeps at most 30 layouts, each of up to 200 shapes and 30 KB. You need to be online to save, rename or remove one; the ones read before can be placed offline. In a personal workspace the row is `Save as a layout…` and they stay on this device.

They are kept in the room `canvas.layouts` of the workspace or project, one entry per layout: `{v: 1, title, by, at, top, shapes}`.

### Parts: draw once, use everywhere

A part is something you use again and again: a button, a card, a header. One frame is its original, and every linked copy of it follows, on this board and on every other board of the workspace or project.

**Make one.** Select a frame or a few shapes and press `Mod+Alt+K`, or choose `Make a part…` in the command menu, in the right-click menu under `More…`, or in the `Parts` panel. The dialog shows it, asks for a name and says who can use it. A frame becomes the original as it is; loose shapes get a see-through frame round them, which is no slide. Cards that show something of another app, code and timelines stay on the board, and the dialog says how many.

**Find and place one.** `More` > `Parts` opens the library beside the board: each part as a small picture, with its name and how many of it are on this board. With more than four there is a search over names and over the words inside. Press a part to put a copy in the middle of the view, or drag it to where it goes. The arrow keys go from one to the next and `Enter` places it. Duplicate, copy and paste, and dragging with `Alt` make linked copies too, of the original or of a copy. Layers and Parts stand in the same place, so opening one puts the other away.

**Edit the original.** Change anything in it: words, colours, places, sizes, what it holds. Copies on the open board follow a moment later, for everyone; copies on another board follow when somebody who can edit opens it. Following is no step of `Undo`. `Edit original` on a copy goes to its original, on whichever board it is.

**Change one copy.** Double-click its words to type others, or hold `Mod` and click a piece to pick it and give it another colour, outline or text style. `Delete` hides a piece. What you change stays when the original changes; all else keeps following. The bar under a selected copy says how many changes it has and has `Reset` for all of them; the `Parts` panel lists them, each with its own reset. Where things stand in a copy is the original's to say, so dragging a piece or resizing a copy does nothing but tell you so. Nothing is dropped into a copy.

**Detach.** `Detach copy` (in the bar, the panel and the command menu) makes a copy plain shapes, as they look now. `Make this the original` lets a copy take over: the others follow it, and the one before becomes a copy.

On the board a part has its name in the accent colour, with a diamond before it: filled for the original, in outline for a copy. `Rename` in the library and naming the original's frame are the same thing. Deleting a part takes it off the list for everyone, with `Undo`, and leaves the copies as they are. Deleting the original's frame leaves the part in the library: `Edit original` then puts an original on that board again, or, where copies of it stand, `Make this the original` on one of them does. A part inside a part works; one that would end up inside itself is left out.

A place keeps at most 100 parts, each of up to 150 shapes and 30 KB. You need to be online to make, rename or delete one; copies can be placed offline. People who can only look see the library and cannot place.

They are kept in the room `canvas.parts` of the workspace or project, one entry a part: `{v: 1, title, by, at, home: {board, shape}, uses, top, shapes}`. On the board the original's frame carries `part: {v: 1, key, name}`, a copy's `part: {v: 1, key, copy: true}`, and each shape in a copy `piece: {of, b}`: which shape of the original it is, and its words and colours when it last followed. A Canvas that does not know these fields keeps them and shows plain shapes. A board saved to a file leaves them out.

### More boards

Beside the board of the workspace or project you can have boards of your own: New board in the More menu, or the plus on Canvas's row in Mini's sidebar (`src/boards.ts`, `src/useBoards.ts`). Each has a row there, and a name you change in the header or with Rename… in the row's menu. They are kept on this device and shared with nobody. Delete board offers Undo for ten seconds, then empties the board. A board made with Copy is on the same list. Comments, chat, review and the pin are for the shared board only. At most 100 boards are kept per workspace.

With the Labs switch `Projects` on, a project can be laid out on a board of your own (`src/projectBoard.ts`, `src/useProjectBoard.tsx`): its name on top, a frame for each app and a card for each thing. While that board is open, a line at the foot of it says what has joined the project since, `2 new in Trip`, with `Add` and `Not now`. `Add` puts the cards in free places as one undo step and moves nothing else. `New board` while Mini's sidebar is in a project puts the new board in that project. See [projects.md](../design/projects.md).

### Move or copy a board to another workspace

`Move or copy to another workspace…` is in the board's More menu and in the menu of its row in Mini's sidebar, when there is another workspace to take it to. Mini's window asks where, says who can open it there, and what goes along and what stays; Canvas's worker does the steps (`src/move/steps.ts`, `src/move/model.ts`).

- **What goes along.** Every shape with its place and style, pictures, and the board's name. Between boards of your own, its earlier versions too. A card or a link to something in the workspace that the board came from still opens it there.
- **What stays.** Comments and chat, and the workshops and tasks made from the board. On a board for a whole team, cards that only you could open become plain words. The board of the workspace itself can be copied, not moved.
- **Undo** brings the board back to its place in the list. A board of your own that was moved keeps its shapes where it was for one day, then they are emptied. A team's board is only taken off the team's list: a teammate who has it open reads that it was moved, and can put it back.
- A link to a board that was moved opens it where it is now. A board that is too large to send (about 6.5 MB) is not taken, and Mini says so before anything is changed.

### What view-only members can do

When your access to a canvas is view only, the `Tool` group, `Undo`, `Redo`, `Delete` and `Arrange` are hidden. You can still select shapes (by clicking, with the marquee, with `Mod+A` or from the `Layers` list), pan, zoom, fit the board to the window, and open the panels. Dragging a shape does nothing, no resize handles appear, double-clicking does not start text editing, and the tool and editing keys are ignored. If your access changes to view only while you are working, the tool goes back to `Select` and a message says `Your access changed to view only.` An empty view-only board shows `Nothing on this board yet. Shapes appear here when someone who can edit adds them.`

### Shape kinds

| Tool | Default size (width × height) | Default colours | What it is for |
| --- | --- | --- | --- |
| `Rectangle` | 120 × 90 | Accent fill and outline | A plain box. |
| `Ellipse` | 100 × 100 | Green fill and outline | A rounded shape, drawn as a circle by default. |
| `Text` | 200 × 40 | No fill and no outline | Words placed directly on the board. |
| `Frame` | 400 × 300 | Neutral fill and outline | A region that holds other shapes and moves them together. It shows a small title above its top-left corner, `Frame` when it has no title. |
| `Diamond` | 120 × 100 | Blue fill and outline | The shape flowcharts conventionally use for a decision. |
| `Pill` | 140 × 56 | Accent fill and outline | A box with fully rounded ends, conventionally a start or end step. |
| `Hexagon` | 140 × 100 | Purple fill and outline | A six-sided box, conventionally a preparation step. |
| `Cylinder` | 100 × 120 | Neutral fill and outline | A can shape, conventionally a database or store. |
| `Sticky note` | 160 × 160 | Blue fill, no outline | A square note. |
| `Table` | 420 × 152 | Neutral lines | Rows and columns you type in on the board. See [Tables](#tables). |

Sizes are in canvas units, which are the pixels at 100% zoom. The colour names are the theme's own (`Neutral`, `Accent`, `Green`, `Blue`, `Red`, `Purple` and `None`), so the actual colours follow the light or dark theme. Any colour can be changed afterwards in Inspect, under `Colours`.

To draw a shape, pick its tool and drag on the board; the box you drag out becomes the shape. A click without a drag (one that moves less than 3 screen pixels in each direction) places a shape of the default size with its top-left corner at the click. The tool then goes back to `Select`, so each tool press draws one shape. A new shape is put in front of the others, and if its centre lies over a frame it is created inside that frame.

A double-click on empty ground, with the `Select` tool, puts a `Text` shape there without picking a tool. A new `Text` shape or sticky note opens for typing straight away. Every other kind takes text only when you double-click it; its text is then a label, centred in the shape and wrapped to the shape's width. Text that does not fit starts at the top and ends in `…` on the board (an exported SVG cuts it off at the edge of the shape). A `Text` shape wraps at its own width and starts at its top-left corner, and when you finish typing it grows taller to fit the lines you typed (each Enter counts as a line). Text that only wraps because the shape is narrow does not make it taller. Emptying a `Text` shape's text deletes the shape. A frame's text is its name: see Frames and what they hold. Inspect shows no text field for it.

Text in a shape or on a connector is at most 4000 characters. Inspect refuses longer text with the message `Text is at most 4000 characters.`

A canvas holds at most 1999 shapes and connectors, counted together. From 1799 a note under the toolbar says `This board holds {count} of 1999 shapes and connectors. Start another board for more.` At the limit, anything that would add to the board (drawing, pasting, duplicating, quick-adding, inserting a diagram, bringing shapes back from history, or an undo that restores deleted shapes) is refused whole with the message `This board is full: it holds 1999 shapes and connectors. Delete some to add more.` Nothing is half-added. Moving, editing and deleting still work on a full canvas.

### The shape and sticker library

`More shapes and stickers…` under `Pick a shape`, or `Shapes, stickers and icons` in the command menu, opens a panel over the left of the board. It has three parts, `Shapes`, `Stickers` and `Icons`, and the five you used last on this device on top. On a narrow board it is a sheet at the foot.

- Press a piece to put it in the middle of the view, or drag it to where it goes. The panel stays open, so several go on one after another. Each is one undo step.
- The search looks through all three parts, by name and by what a thing is for: `data` finds the cylinder and the parallelogram, `done` finds the tick.
- From the keyboard: the search has the focus when the panel opens, `Down` goes to the pieces, the arrows, `Home` and `End` move between them, `Enter` adds one, a letter goes on with the search, and `Escape` closes the panel and goes back to the board. `Enter` in the search adds the first thing it found.

| Part | What is in it |
| --- | --- |
| Basic | The toolbar's shapes, and `Triangle`, `Right triangle`, `Pentagon`, `Octagon`, `Star`, `Heart`, `Plus sign`. |
| Flow chart | `Parallelogram`, `Trapezoid`, `Document`, `Sub-process`, `Delay`, `Step`. |
| Arrows | Block arrows: right, left, up, down and two-way. |
| Talk | `Speech bubble` and `Cloud`. |
| Stickers | 12 reactions and 12 workshop marks, such as `Agreed`, `Question`, `Blocked` and `One`, drawn for Mini. |
| Icons | 72 of Mini's own icons. |

The shapes work as the toolbar's do: they hold words, in the part of the shape that has room for them, they grow for words that need more, take a colour, change into one another, and a press on an empty corner of their box goes through to what is under it. A line meets them on their edge: half way down a triangle's side, not beside it.

A sticker keeps its own colours in light and dark, and has a white edge. An icon takes the colour you give it, and is in the ink colour until then. Neither holds words. Double-click one, press `Enter` on it, or choose `Change picture…` in its menu, to make it another. Stickers stay on the board; quick reactions, which rise and are gone, are [something else](#quick-reactions).

Find on the board finds an icon or a sticker by its name. All of them are in PNG and SVG exports as drawn, and on a slide as shapes whose colours and points can be changed. In Mermaid, a parallelogram, a trapezoid, a sub-process, a triangle, a document and a delay are written as Mermaid's own. The others are a box of a class named after the shape (`:::star`), which Canvas reads back as that shape. An icon or a sticker that a line joins is a box with its name.

An older Canvas shows a plain box in the place of these, and keeps them as they are.

### Changing a shape's kind

Select one or more shapes and choose `Change shape…` in the right-click menu (behind `More…`), then the new kind; the one they are now is ticked. The command menu has the same as `Change to diamond`, `Change to sticky note` and so on. `More shapes…` at the end of the menu, or `Change to another shape` in the command menu, opens the library with every shape to change to; it stays open, so you can try a few. The words, place, size, colour and connectors stay. Only the outline follows the kind: a sticky note loses it, and a shape that was a sticky note gets one in its own colour. A selection changes together, as one undo step; text, frames, tables, connectors and the cards of a session board in it are left as they are.

### Shape style

Select one or more shapes and press the button with three lines (`Shape style`), beside the colours over the selection. It has:

| Row | Choices |
| --- | --- |
| `Fill` | `Solid`; `See-through`, where what is under the shape shows; or `None` |
| `Outline` | None, thin (1 canvas unit), medium (2), thick (3), extra thick (5) |
| `Style` | A solid, dashed or dotted outline. Not shown when there is no outline. |
| `Corners` | Square, rounded or very rounded. For rectangles and sticky notes. |
| `Shadow` | `None` or `Soft` |

A pick changes every selected shape that can take it, as one undo step. A shape always keeps a fill or an outline: with `None` for its fill, a sticky note gets an outline in its colour, and the outline of a shape with no fill cannot be taken away. When lines and shapes are selected together the picker has the rows of both, under `2 lines` and `3 shapes`. Text, tables, pictures, cards of other apps, web pages and locked shapes have no style of their own to pick. `Copy look` and `Paste look` carry a style, and so do copies, team layouts and board files.

PNG, SVG and slides show the same styles. PowerPoint draws a hollow triangle filled. A Canvas from before there were styles keeps them and draws the nearest thing it can: see Older versions on the same board.

### Text size

The words of a shape are `Small`, `Normal` or `Large`. Select one or more shapes with words and press `Aa` at the end of the colour row, or choose `Text style…` and then `Text size…` in the right-click menu (behind `More…`); the size they are now is ticked. A line's label has `Text size…` there at once. The command menu has the same as `Text size: large` and so on. A selection changes together, as one undo step. A sticky note and a text box grow to hold larger words, and a mind map makes room for them; any other shape keeps its size. Exports and slides show the same sizes. Frame names, captions, labels on lines and the cards of other apps have one size. A teammate on an older Canvas sees the words at the normal size, and the choice is kept.

### Text style

The words of a shape can be bold, italic, underlined, struck through or in another colour, all of them or only the ones you pick; they can stand at the left, in the middle or at the right, and at the top, in the middle or at the foot of the shape; and they can be in one of three other fonts, `Serif`, `Handwritten` and `Typewriter`, which use what your computer has of that kind.

- **For whole shapes**, select one or more with words and press `Aa` at the end of the colour row. The panel shows how the words are now, and each press changes the whole selection as one undo step. The same choices are in the right-click menu (`More…`, `Text style…`) and in the command menu (`Bold text`, `Bulleted list`, `Align text: left`, `Font: serif`, `Text colour: red` and so on). `Clear text style` takes them all off and keeps the words, the size and a list.
- **For chosen words**, open the shape for typing, pick the words, and press a button on the small bar over it or one of the keys. With nothing picked, the choice is for what you type next. `Aa` on that bar has size, place, font and colour. `Mod+Z` goes back through what you typed and chose; once you leave the shape it is all one undo step.

| Keys | What they do |
| --- | --- |
| `Mod+B`, `Mod+I`, `Mod+U`, `Mod+Shift+X` | Bold, italic, underline, strikethrough: on, or off when all of it has it. |
| `Mod+Shift+8`, `Mod+Shift+7` | Bulleted list, numbered list. |

A line that starts with `- ` or `1. ` is drawn with a dot or its number, and what does not fit the line goes on under the words, not under the dot. It takes two such lines, or one that is all the shape says, so a dash before a name under a quote stays a dash. Two spaces in front push a line in. While you type, `Enter` starts the next line of the list, `Enter` on a line with nothing in it ends the list, and `Backspace` right after a dot or a number takes it off. Lists work in every shape with words and go together with the boxes of a [checklist](#checklists) in a sticky note.

A sticky note and a text box grow for wider words, a mind map makes room for them, and any other shape keeps its size. Copies, `Copy look` and `Paste look`, board files, team layouts, PNG, SVG and slides carry the style; on a slide the words can still be edited. The words themselves stay plain: search, `Copy as text`, Mermaid, notes and the Agent read them as they always did, with a list as `- ` and `1. `. Frame names, line labels, captions and the cards of other apps have no text style.

How it is kept: four optional fields on the shape, `textMarks`, `textAlign`, `textPlace` and `textFont`, so two people who change different ones both keep their change. Marks on some of the words keep the text they were made for beside them. When the words are changed by something that knows nothing of marks (an older Canvas, the Agent, a name typed in `Layers`), the two texts are compared when the shape is drawn, and the marks stay on their words. A copy that leaves the board carries only the words of now. A teammate on an older Canvas sees plain words, and the style is kept.

### Selecting

Click a shape to select it, or click empty ground to clear the selection. `Shift`+click adds a shape to the selection or takes it out again when you let go; dragging a selected shape with `Shift` moves the whole selection in a straight line instead. Dragging on empty ground draws a selection rectangle (the marquee) with the `Select` tool: every shape that fits wholly inside it is selected, and holding `Shift` as you start keeps the shapes already selected. `Mod+A` selects everything. To pick everything of a kind, right-click one and choose `Select all sticky notes` (or whichever kind it is) behind `More…`; `Select all in this colour` picks every shape and connector in the same colour. Each row is there only while there is more to pick, and the command menu has them as `Select all of the same kind` and `Select all in the same colour`. `Escape` clears the selection when nothing else is in progress. A click inside a frame selects a shape on top of it if there is one, otherwise the frame itself.

### The right-click menu

A right-click on a shape opens a menu for the selection; a shape that was not selected is picked first. It holds `Edit text` (`Edit label` for a line, `Edit the cells` for a table, `Name this frame` for a frame), `Cut`, `Copy`, `Paste here`, `Duplicate`, `Bring to front`, `Send to back`, `Copy link to selection` and `Delete`, and `More…`, which shows the ones needed now and then in their place, always in this order under small headings. `Back` at the top returns to the rows before. `Arrange`: `Bring forward`, `Send backward`, `Make a stack…` (`Make a stack` for a frame, or `Turn back into loose items` for a [stack](#stacks)), `Put in a new frame` and `Remove frame, keep shapes` (for a frame). `Change`: `Change shape…`, `Text style…` (for shapes with words; `Text size…` for a table or a line's label), `Lock in place` (`Shift+L`) and `Hide` (`Shift+H`). `Find`: `Select all sticky notes` (or the kind it is), `Select all in this colour` and `Zoom to selection`. `Share and plan`: `Where this frame stands…` for a frame (see [Where a frame stands](#where-a-frame-stands)), `Add to a task…` (see [Work on a task](#work-on-a-task)). On a view-only board only the rows that change nothing are left.

A right-click on empty ground lets go of the selection and opens a menu for that very point: `Add a sticky note` and `Add text` put one there, open for typing, and `Paste here` pastes there. `Select all`, `Zoom to fit`, `Start from a layout…` and `Command menu` follow. `Shift+F10`, or the menu key, opens the same menus from the keyboard. Every row is also a key, a button or a command.

### Moving, resizing and rotating

Drag a selected shape, or drag any unselected shape, to move it together with the rest of the selection. A press that moves less than 3 screen pixels counts as a click. The arrow keys nudge the selection by 1 canvas unit, and `Shift`+arrow by 10. Pressing `Escape` during a drag puts the shapes back where they were. Teammates see a drag as it happens, and the whole drag is one undo step. Hold `Shift` while dragging to go straight across or straight down, whichever way the pointer has gone further; let go of `Shift` and the shapes come back to the pointer. It works for a copy left with `Alt` too. Dragging snaps to neighbouring shapes and to a grid (see Snapping, guides, align and distribute below).

With several shapes selected each has a thin outline, inside one dashed box round them all. With exactly one shape (not a connector) selected, eight handles appear: one at each corner and one in the middle of each edge. When a shape is small on the screen, the ones there is no room for are left out, so there is always a part of it to drag. Drag a handle to resize, and drag it past the opposite edge to flip the shape over. Dragging a handle on a multiple selection is not possible: there are no handles then. Hold `Shift` to keep the proportions, and `Alt` (Option on a Mac) to resize from the middle, both ways at once; the two work together. The size shows beside the pointer while you drag. A resize is one undo step, and `Escape` during one restores the old size.

On a rotated shape the handles are on the shape's own corners and sides, turned with it, and the selection outline is the shape's own box. A side handle moves that side along the shape's own axis and a corner handle moves the two sides that meet there; the opposite side or corner stays where it is on the board. The same holds for a shape inside a rotated frame, rotated itself or not, and at any zoom. Width and height are whole canvas units and never less than 1. Over a handle the pointer is the resize cursor nearest to the way that handle pulls: there are four such cursors (left-right, up-down and the two diagonals), so the cursor can be up to a sixteenth of a turn off the true direction.

There is no rotate handle. A shape is rotated by typing an angle into the `Rotation` field in Inspect (see the Inspect section), which takes degrees and wraps them into the range from -180° to 180°. Inspect also has `X`, `Y`, `Width` and `Height` fields. Sizes are from 1 to 100,000 pixels, and positions stay within 1,000,000 pixels of the origin. Inspect is behind the Labs setting `Labs: Review round`.

### Duplicating, deleting and ordering

`Mod+D`, or `Duplicate selection` in the command menu, makes a copy of the selection 24 canvas units down and to the right of the original, and selects the copy. The copy of a frame includes everything the frame holds. Connectors between two copied shapes are copied too, and now join the copies, even if you did not select them. A connector that joins a copied shape to a shape that was not copied keeps its other end on the original shape. Pressed again while the copy is still selected, it repeats the step: move the copy where the next one in a row belongs, or leave it there with an `Alt`-drag (below), and each further `Mod+D` puts another copy as far on again, in the frame under its middle. Selecting something else starts over. There is no duplicate button on the toolbar; it is a row of the right-click menu.

Hold `Alt` (Option on a Mac) while dragging to leave a copy behind: the shapes stay where they are and the copy goes where you let go, selected, in the frame under its middle. `Alt` can go down or up at any point of the drag, and what counts is whether it is held when you let go. The copy takes along what `Duplicate` does, lines up with the shapes it came from as with any neighbour, and is one undo step. `Escape` leaves no copy. With `Labs: Borrow a look` on and something selected, `Alt` and a press on another shape still borrows its look: select a shape first, or press `Alt` once the drag has begun.

`Delete` (the toolbar button, the `Delete` key or `Backspace`) removes the selection. Deleting a frame deletes everything inside it. Connectors attached to a deleted shape are deleted with it. All of that is a single undo step, and undoing brings the shapes and their connectors back together.

New shapes go in front. `Bring to front` (`]`) and `Send to back` (`[`) move the selection to the front or the back among the shapes in the same place: inside a frame, that frame's contents; otherwise the whole board. `Bring forward` (`Shift+]`) and `Send backward` (`Shift+[`) go one step: past the next shape the selection lies over, or one place in Layers when it lies over none. They are behind `More…` in the right-click menu and in the command menu. Selected shapes keep their order relative to each other.

### Copying and pasting shapes

`Mod+C` copies the selection, `Mod+X` cuts it and `Mod+V` pastes, on this board or on any other Canvas board. The same three are in the command menu as `Copy selection`, `Cut selection` and `Paste`. A view-only board can be copied from, but not cut from or pasted on.

- A copied frame brings everything it holds, and the lines between two copied shapes come along even if you did not select them. A line to a shape that stays behind is not copied, so a line copied on its own says `Select the shapes a line joins to copy it with them.`
- A paste goes under the pointer while it is over the board, and otherwise in the middle of the view. Each shape goes into the frame under its middle, as if you had dropped it there. Pasting again at the same place steps 24 canvas units aside, so no copy hides another. The new shapes are selected, and one `Undo` takes them all off.
- The words of the shapes go on the clipboard too, top to bottom, so the same copy can be pasted into a note or a message.
- Cells copied from a spreadsheet, a web page or a document, and a Markdown table, become a table. See [Tables](#tables).
- Words copied anywhere else become a `Text` box, as wide as their longest line (up to 480 canvas units, then they wrap). Mermaid text, an outline and, with its Labs setting on, a list are still read as a diagram, a mind map and sticky notes. More than 4000 characters is refused with `Text is at most 4000 characters. Paste it in parts.`
- A copy, a duplicate and a paste keep where a shape came from (see Where a shape came from).
- A cut takes the shapes off the board with the same notice as a delete, so `Undo` is one press away.
- `Mod+C` with words picked in a panel copies those words, and in a text field all three keys act on the text.

### Links as cards, and dropping things on the board

Paste a web address and it becomes a card: a plain sticky with the page's title and its site under it, which opens the page again. Several addresses, one to a line and nothing else, make a card each, in rows. The title is what the copy says (a link copied from a page brings its words); without one it is read from the address, so `/wiki/Cell_biology` is `Cell biology`, and an address with no readable name shows its site and path. Canvas fetches nothing. The address is cleaned: no user name, password, part after `#`, sign-in or advert fields. At most 100 links at a time.

- One address pasted while one shape with words is selected, and that shape came from nowhere yet, becomes where that shape came from. A notice says `This now opens en.wikipedia.org. Undo takes the link off.` `Paste here` in the right-click menu always makes a card.
- An address pasted while you are typing in a shape is text, as before, and so is an address among other words.
- Drop a link from a page and it becomes a card where you let go. A Mini Browser tab does too: drag it over the board and let go on `Add to this board`, or choose `Add to the open board` in the tab's menu in the sidebar, which puts the card in the middle of the view. The edges of the pane still open the tab beside the board. Drop selected words and they become a sticky note, with the page they came from when the drag names it. Files are not taken, and a private tab's drag names no address, so it is never taken.
- While an agent runs on a session board, a drop there is for the agent (see Running the agent from its board).
- Each of these is one step of `Undo`. A view-only board, Board history and a presentation take none of them.

### Where a shape came from

A shape can remember the page, PDF, note or chat its words came from. Select it by itself and one quiet button shows under it, `Open en.wikipedia.org`, `Open in Reader · p. 12`, `Open the note` or `Open the chat`; it opens the place, at the passage when the words are known. The command menu has the same as `Open where this came from`, and `Forget where this came from` takes it off. It works on a board you can only view.

Link cards, `Quote into Canvas`, and what the Browser, the Reader, Notes and the Agent put on a board have one. On your own board it is kept on the shape. On a board other people can open, only a page's address goes on the shape; a PDF, a note or a chat is about your computer, so its place is kept on this device and nobody else sees a button (`src/shapeSource.ts`, `mini.canvas.sources.v1`, the newest 500).

`Where you used this page` in the Browser and `Where you used this PDF` in the Reader list the boards here that hold a shape or link card from it. A row opens the board at those shapes, with them selected (`src/usedIn.ts`). A PDF on a shared board is found only on the device it was put there from.

### Frames and what they hold

A frame carries its contents. Moving a frame moves everything inside it, and so does nudging it. Duplicating copies them, and deleting removes them. Shapes keep their position relative to the frame's top-left corner, so dragging a frame's left or top edge to resize it carries the contents with that corner, while dragging the right or bottom edge leaves them where they are.

A shape joins a frame when you let go of it with its centre inside the frame, and it leaves the frame when you let go of it with its centre outside every frame. Only letting go of a drag does this. The arrow keys move a shape and never change its frame: a shape nudged over a frame stays on the board, and a shape nudged past its frame's edge still belongs to that frame, moves with it and exports with it. Drag it to move it in or out. A shape dropped on overlapping frames goes into the frontmost one. A frame drawn by hand does not capture shapes already under it: drag those shapes in, or put the frame round them instead (below). Frames may be nested. Dragging a shape inside a frame does not change which frame it belongs to until you let go.

To put a frame round shapes that are already there, select them and press `Mod+G`, or run `Put in a new frame` from the right-click menu's `More…` or the command menu. The frame leaves 24 canvas units of room on every side, the shapes stay where they are, lines between them move in with them, and the name opens for typing. The frame sits at the depth of the lowest of the shapes, so what was in front stays in front. `Remove frame, keep shapes`, in the same two menus with one frame selected, takes the frame off and leaves what it held in place. Each is one undo step.

To name a frame, double-click its name above the top-left corner (an unnamed frame shows `Frame` there), press `Enter` with the frame selected, or run `Name this frame` from the command menu. The name is one line of up to 120 characters: `Enter`, `Escape` or a press elsewhere keeps it, and an empty name puts `Frame` back. The name is what Layers, Comments, slides, exports and `Go to frame` call the frame. It is also a handle: press it to select the frame, or drag it to move the frame with everything in it.

A frame can clip what it holds. Select one or more frames and run `Clip frame contents` from the command menu, or choose `Clip to frame` under `Frame` › `Contents` in Inspect; `Show all frame contents` and `Show all` turn it off again. Several frames change together as one undo step, and view-only members are not offered either control. A new frame does not clip, and no existing board changes.

- What reaches past the edge of a clipping frame is not drawn, at any depth: a shape in a frame in a clipping frame is cut by it too, and a clipping frame inside another shows only where both boxes overlap. A rotated frame clips to its own turned box. The frame's name above its corner is not cut by the frame itself.
- A hidden part cannot be clicked, double-clicked or caught by the selection rectangle, and a connector cannot be attached to it. A shape that is hidden altogether can still be selected in the Layers panel; its outline and handles are then drawn in full so you can find it and drag it back.
- A connector is cut by a clipping frame only when both of its ends are inside that frame. A connector with an end outside is drawn whole, so a line that leaves the frame is never cut in half at the edge.
- While you drag or resize a shape it is drawn whole, and so is the same shape on a teammate's board while they watch you; it is cut again when you let go. A frame you are dragging goes on clipping what it holds. A shape cannot be dropped into a frame at a point where that frame is itself hidden.
- The same picture is drawn on the board, while presenting, in board history, in PNG and SVG exports and in the picture sent to the Agent.
- Duplicating a frame, copying it out of history and copying a board keep the setting. Mermaid has no place for it, so `Copy the board as Mermaid` does not write it and frames made from Mermaid or by `Describe a diagram` do not clip.

### Stacks

A stack is a frame that arranges what it holds: in a row, a column or a grid, with the same space between every item. When an item grows, goes or is added, the others make room or close up, and the stack takes the size it needs.

To make one, select two or more shapes and press `Shift+A`, or choose `Make a stack` in the toolbar's `Arrange`. It takes the way the shapes already run, their order and about the space they already have. The right-click menu's `More…` › `Make a stack…` and the command menu's `Stack in a row`, `Stack in a column` and `Stack in a grid` choose the way for you. With one frame selected, that frame becomes the stack. A timeline can't be one.

Drag a shape over a stack and a dashed place shows where it would land, while the items there make room; let go to put it in. Drag an item out and the rest close up. Let go of an item in its own place and nothing changes. With `Alt` held a copy lands instead, and what you draw or place over a stack takes the nearest place too. With an item selected, the arrow keys move it along the stack, and the status line says which place it has.

With the stack selected, the bar under it switches between row, column and grid, and lines the items up at the start, in the middle or at the end. Pull a mark between two items to change the spacing, or one along an edge to change the padding; `Shift` goes in steps of 8, and with the keyboard the arrow keys do the same. The last button has every number, and so has `Stack` in Inspect, where several stacks change together.

- **A row** grows wider as items come in. Pull its side, or choose `When full` › `New line`, and it keeps its width and goes on in a new line.
- **A column** is as wide as its widest item.
- **A grid** keeps its number of columns and grows down. Pull its side to have as many columns as fit.

Stacks can stand in stacks: when the inner one grows, so does the one round it. A stack in a [part](#parts-draw-once-use-everywhere) goes along to its copies: when the original's items move, so do theirs, and the copy itself is not arranged. An empty stack keeps its size and says `Drop items here`. Lines are not arranged; they follow what they join. A hidden item leaves no hole. A turned stack has no marks to pull: set its numbers in the panel.

`Turn back into loose items`, in the panel, in Inspect and in the right-click menu, takes the frame off and leaves everything where it stands. `Keep as a plain frame` keeps the frame and stops arranging. Each change is one undo step, with everything that moved for it.

A stack is a frame with a `stack` field (`{ v, dir, gap, pad, align, wrap?, cols? }`); the order is the items' own order in the frame, and their places are stored as on any frame. A Canvas from before this keeps the field and shows a plain frame with the items where they are; the next change here puts them back in line. When two people drop something in the same place at once, both stay, one after the other.

#### Where a frame stands

Say of a frame whether it is being worked on, waits for a look or is settled. Right-click it, choose `Where this frame stands…` behind `More…`, then `Working on it`, `Ready to look at` or `Agreed`. A small mark with those words appears beside the frame's name, and everyone who has the board open sees it at once. Its tooltip says who set it and when. Press the mark to choose again or to `Remove this mark`; a frame without a mark has none of this on the board. A notice offers `Undo`.

- `Ready to look at` and `Agreed` are about the frame as it was then. When its name, its size or look, or anything in it is edited afterwards, the mark says `Changed since ready` or `Changed since agreed`. Press it and choose `Still ready to look at` or `Still agreed` when that is so; anyone who can edit may. Put back as it was, the frame has its first mark again. Moving the whole frame, votes, and comments change nothing.
- `Where frames stand`, in the `More` menu and at the top of `Comments` once a frame has a mark, lists the frames under what they say, those to look at first. Press one to go there.
- View-only members see the marks and the list and cannot change them.
- On a frame drawn small the mark is only its icon, and on a smaller one it is left out, as names are. It is not on slides, in exports or in an earlier version of the board.
- The team's `What changed` says when a frame was marked ready to look at or agreed, once it is saved.
- A copy of a frame has no mark. Each board of the team has its own marks, and so has a personal workspace's first board. Copies of a board and a chat's board have none.

### Sticky notes

A `Sticky note` is an ordinary 160 × 160 shape with a blue fill and no outline. The next one you place takes the colour you last gave a sticky note on this device.

To write several in a row, press `Tab` while typing: what you typed is kept, and a new note in the same colour opens for typing to the right. A spot that is taken is passed over, and at the edge of a frame the notes go on in a new row. In an empty note `Tab` leaves the note instead. `Add a sticky note beside this one` in the command menu does the same for a selected note.

### Drawing by hand

`Draw` in the toolbar takes up the pen, or the highlighter if that was used last. While one is in hand, a tray stands at the foot of the board with the pen (`B`), the highlighter (`M`) and the eraser (`X`), and beside them what the one in use can be told. The tool stays in hand from stroke to stroke; `Escape` or `Select` puts it down.

| Tool | What it does | What you can choose |
| --- | --- | --- |
| `Pen` | Draws a smooth line. A stylus that feels pressure makes it thinner and thicker as you press. | Six colours, and `Thin`, `Medium` or `Thick` (2, 4 or 8 canvas units). |
| `Highlighter` | Draws a wide see-through band. It colours what is under it and leaves words at full strength, on a light board and a dark one. | Six colours, and `Thin`, `Medium` or `Thick` (12, 20 or 32 canvas units). |
| `Eraser` | Rubs out drawings, and nothing else. What will go fades while you hold it. | `Whole drawing`, or `Part of it` to rub out only what the eraser passes over. |

- Hold `Shift` for a straight line. One that is nearly level, upright or at 45° snaps to it. Let go of `Shift` to carry on by hand.
- The first colour is the ink words are in: black on a light board, white on a dark one. The colours and widths are remembered on this device, for the pen and the highlighter each.
- Once you have used a stylus, a finger moves the board while a drawing tool is in hand, so a resting palm leaves no mark. The eraser end of a stylus erases whichever tool is picked.
- `Escape` or a second finger gives up a stroke, or puts back what the eraser took. Each stroke, and each pass of the eraser, is one undo step.

A stroke is a shape like any other, called `Drawing`: with `Select`, click its line to select it, then move, resize, turn, recolour, copy, lock or order it. Drawn over a frame, it belongs to the frame. It holds no words and does not become another shape. A part cut off by the eraser is a drawing of its own; the longest part stays the one it was, so lines joined to it and comments on it stay.

Others see a stroke while you draw it. PNG, SVG and slide exports hold drawings; on a slide each is a line of one width that can be recoloured. A stroke is kept as the few points its curve needs, usually some hundred bytes and never more than 8,000 characters, so a very long scribble keeps a little less detail. A copy of Mini older than drawings shows a dashed box named `drawing` in its place and leaves it unchanged.

## Tables

A table is one thing on the board, with rows and columns you type in where it stands. Pick `Table` under `Pick a shape` (or press `G`) and click, or drag out a box, which is filled with as many columns and rows as fit it. A new table has three columns, a heading row and three rows under it, and its first cell is ready to type in. `Add a table` in the command menu puts one in the middle of the view.

### Typing in the cells

One click selects the table as a whole, to move, copy or join with a line. A second click, a double-click or `Enter` steps into it: the cell you pressed has a ring, and typing writes in it. `Escape`, or a press outside, steps out. A row grows with the words in it, so nothing is cut off. A cell holds up to 2,000 characters.

| Keys, with a cell picked | Action |
| --- | --- |
| Any letter | Write in the cell, in place of what was there. |
| `Enter`, `F2` or a double-click | Change the words that are there. |
| `Tab`, `Shift+Tab` | The next cell, or the one before. `Tab` in the last cell adds a row. |
| `Arrow`, `Home`, `End` | Move by a cell, or to the end of the row. With `Mod`, to the edge of the table. With `Shift`, pick a range. |
| `Mod+A` | Pick every cell. |
| `Delete` or `Backspace` | Empty the picked cells. |
| `Alt+Arrow` | Move the picked rows up or down, or the picked columns left or right. |
| `Mod+Shift+Arrow` | Make the picked columns wider or narrower, or the picked rows taller or shorter. |
| `Mod+C`, `Mod+X`, `Mod+V` | Copy, cut and paste cells. |
| `Shift+F10` | The table's menu. |

While you type, `Enter` keeps the words and goes down, `Tab` keeps them and goes right, `Shift+Enter` starts a new line, and `Escape` leaves the cell as it was.

### Rows, columns and colours

While you are in a table, a strip stands over each column and beside each row. Press one to pick the whole column or row, and drag it to move it. Drag the edge between two strips to change a width or a height; a double-click on it fits the words. The `+` under the table adds a row, and the one at its side adds a column.

The bar over the table has `Cell colour`, `Align`, `Heading row`, `Add a row under this one` and `Add a column to the right`. The rest is behind `...`: rows and columns before or after, moving, deleting, a heading column, and pasting. Each step is one undo. The colours are the board's own, so they follow light and dark. Heading cells are bold on a tinted ground.

Dragging a side or a corner handle of the whole table shares the new size among its columns and rows. A row never gets lower than its words.

A table has a name when you give it one: its row in `Layers`, `F2`, changes it, and it stands in a line over the cells.

### To and from a spreadsheet

- Copy cells in a spreadsheet and press `Mod+V` on the board, and they become a table in the place you point at. The first row becomes a heading row when it reads as one (every cell in it is words, with something under it), and columns of numbers stand to the right. A Markdown table does the same.
- Inside a table, the paste starts at the cell you are in and adds the rows and columns it needs.
- `Mod+C` on picked cells, or on a table alone, puts them on the clipboard as cells, so they land in cells in Sheets, Excel or Numbers. They are also there as a table for a document or an email.
- Tab-separated words with the Labs setting for notes from a list on still become notes. `Paste as a table` in the command menu makes a table of what is on the clipboard either way.

A table holds up to 200 rows, 30 columns and about 30,000 characters in all. What goes over is refused whole, with a message, and nothing is half pasted.

### With others

The cell a teammate is in has a ring in their colour, with their name. Two people can type in different cells of one table, and add, move and size rows and columns, at the same time: each cell, row and column is kept on its own. When two people change the same cell at once, the first one saved stays and the other is told, as with the words of a shape. `Undo` takes back your own cells and leaves what a teammate wrote since. On a view-only board you can step in, pick cells and copy them.

A table is found by the words in its cells, joined by lines, copied, duplicated, put in frames, kept in Board history, and drawn in PNG, SVG and slides as it stands on the board. In PowerPoint its cells are boxes and words you can change. The Agent reads its rows, and `Write up as a note…` writes it as a table.

### What is stored

A table is one shape of the kind `table`, with its name in `text` and the rest in `table`:

```ts
{ v: 1,
  cols:  { "k3f9": { p: "V", w: 140, a: "right" } },   // place, width, and how its words stand (absent = left)
  rows:  { "q81z": { p: "V", h: 48 } },                 // place, and the least height it was given (absent = as its words need)
  cells: { "q81z.k3f9": "Priya" },                      // words, by "row.column"; an empty cell is absent
  fills: { "q81z.k3f9": "ok" },                         // colours, the same way
  head: true, side: true }                              // the first row, the first column, are headings
```

Columns and rows are in order of `p`, a fractional index like a shape's own place. Each key is separate because the portal merges a shape's fields one inside the other, which is what lets two people work in one table. The width and height of the shape are not stored as anyone's choice: they are the sum of the columns and rows (`sizedTable`). To read the cells from code, use `tableOf(shape)` and `tableRows(table)` in `apps/canvas/src/table.ts`.

## Checklists

Start a line in a sticky note with `[]` or `- [ ]` and a space, and it shows a box; a press on the box ticks it. While you type, `Enter` starts the next item with its box, `Enter` on an item with nothing in it ends the list, and `Mod+Enter` ticks the line you are on. A pasted list with boxes stays one note. Lists with dots and numbers are in [Text style](#text-style).

A frame that holds checklists says how far they are after its name, such as `2 of 5 done`. It counts the frames in it too, leaves out hidden notes, and is not shown where the name would have too little room.

## Connectors

A connector is a line between two things on the board. It is drawn with the `Connector` tool and is selected, moved, deleted and undone like any other shape.

### Drawing a connector

Pick `Connector` in the toolbar (or press `L`) and drag from where the line should start to where it should end. Let go over a shape to attach that end to the shape, or over empty ground to leave the end free, fixed at that point on the board. A connector that has both ends free, or one free end, is valid. After a connector is made the tool returns to `Select`.

A new connector is drawn with an elbow route (right-angled segments), no arrowhead at its start, an arrowhead at its end and the accent colour, or in the line style you picked last on this device (see Line style). It is placed in front of everything else.

A connector is not made when:

- the press does not move (a click, less than 3 screen pixels),
- you let go on the shape the line started from (a shape is not joined to itself, and neither is a point inside it),
- both ends would be on the same shape,
- the two ends would be at the same point.

In the first three cases, and when the canvas is full, the tool stays on `Connector` so you can try again. The `Connector` tool cannot start or end on a frame or on another connector: a frame counts as the ground under it, and a press on a line starts a free end.

### Which side of a shape the line joins

An attached end sits on the middle of one side of the shape (top, right, bottom or left). Ends you draw or drag are automatic: each takes the side that puts the two ends nearest each other. When both ends are automatic, the pair of sides nearest each other is used. You cannot choose a side by hand. The only connectors that use a fixed side are the ones made by quick-add (below), which leave the starting shape from the side you pressed the arrow for and arrive on the opposite side of the new shape.

### Changing a connector

Select a connector to see a handle at each end. Drag a handle to a shape to attach it there, or to empty ground to free it. An end can be moved onto the shape at the other end only if that does not put both ends on one shape.

Double-click a connector to type a label for it. The label is drawn where you double-clicked the line, or at the middle when that is near. Drag the label to slide it along its line; near the middle it settles there. With a line between two shapes selected the arrow keys slide its label too, by 1 canvas unit or by 10 with `Shift`, and `Put label in the middle` in the right-click menu (behind `More…`) puts it back. A double-click on the label edits it. It has the same 4000-character limit as other text.

### Line style

Select one or more connectors and press the button with three lines (`Line style`), beside the colours over the selection. `Line style…` in the right-click menu (behind `More…`, and there under `Less used…` when the list is long) and `Line and shape style…` in the command menu open the same picker. It opens beside what is selected, so you see each choice on the board as you make it, and stays open until you press elsewhere or `Escape`.

| Row | Choices |
| --- | --- |
| `Route` | `Elbow`, `Curved`, `Straight` |
| `Start`, `End` | Nothing, an arrow, an open arrow, a hollow triangle, a dot, a diamond, a bar or a cross |
| `Width` | Thin (1 canvas unit), medium (1.5), thick (3), extra thick (5) |
| `Style` | Solid, dashed or dotted, at any width |

A curved line leaves each shape straight out of its side and bends in between; to a free end it comes in one bend. Its label slides along the curve, and it is pressed, snapped, exported and followed (Loops, Follow the flow) like any other line. The command menu also has `Make line curved`, `Make line elbow` and `Make line straight`.

A pick sets every selected connector at once, as one undo step. Where they differ, nothing is marked in that row until you pick. What you pick is remembered on this device, part by part: the next connector you draw or quick-add has it. The colour is not. Cables between the cards of a session board, the arrows of a map of code and locked connectors keep their own look.

The same rows are in Inspect, under `Style`. The `Colours` section there shows `Outline` for a connector: the line's colour. Choosing `None` leaves a connector's colour as it was, because a line with no colour could not be seen or picked again. A connector has no `Fill`, and no position or size fields. Inspect's `Label` field edits the label's text too. On a view-only board Inspect shows the rows, but choosing does nothing.

### What happens when things move, are deleted, copied or undone

| Action | Effect on connectors |
| --- | --- |
| Move or resize an attached shape | The line follows: its attached ends stay on the shape and its route is drawn again. |
| Move a connector by itself | Only its free ends move. An end attached to a shape stays attached, so a connector with both ends attached cannot be dragged away. |
| Move a frame | Connectors inside the frame (those whose attached ends are in the same frame) move with it. |
| Delete a shape | Every connector attached to it is deleted in the same step. Undo brings back the shape and its connectors together. |
| Delete a connector | Only the line goes. |
| Duplicate | Connectors between two copied shapes are copied and joined to the copies. See Duplicating, deleting and ordering. |
| Undo or redo | Drawing a connector, moving one of its ends, and changing its style or colour are each one step. |

### Quick-add

With one shape selected, `Alt+Arrow` (the arrow key for the direction you want) adds a copy of that shape next to it and joins the two with a connector. The new shape has the same kind, size, rotation and colours as the original but no text, and sits one shape-width (or height) plus 80 canvas units away, in the same frame as the original. If another shape already occupies that spot, the new shape is moved sideways to the next free one, so pressing the same direction again makes a branch instead of a pile. The new shape is selected, so you can keep pressing. Quick-add does nothing for a frame or a connector, and nothing when two or more shapes are selected.

### Limits

- A connector joins two shapes or points. It cannot be attached to a frame or to another connector with the `Connector` tool, and a connector never lives inside a frame unless both its attached ends do.
- Sides cannot be chosen, only the automatic choice is available.
- Fixed sides appear only on quick-added connectors.
- A connector's label is at most 4000 characters.
- The duplicate of a connector whose two ends are both on shapes that were not copied is not made.

## Snapping, guides, align and distribute

### What snaps

While you drag a selection or drag a resize handle, the shape being moved snaps in two ways, in this order:

1. Neighbours. When an edge or the centre of the selection comes within 6 screen pixels of the edge or centre of a neighbouring shape, it jumps onto it, and a guide line is drawn along the match. Left, centre and right edges snap horizontally, and top, centre and bottom edges snap vertically, each direction on its own. The neighbours are the other shapes in the same place as the selection (the same frame, or the board itself), and a frame's own edges and centre count for shapes inside it. Connectors are not neighbours.
2. The grid. When no neighbour is near, the left and top edge of the selection (for a resize, the edge you are dragging) land on a grid of 8 canvas units, measured in the units of the frame the shapes are in.

A selection spread over more than one frame snaps in board coordinates: to the shapes in every frame it touches and to those frames themselves, then to the grid of the board. A neighbour that is rotated, or that sits in a frame turned by anything other than a quarter turn, is left out, because its edges do not lie along the board's axes. Pointer-driven drawing of a new shape, the arrow-key nudge, Inspect's number fields and align and distribute do not snap.

### Keys that change snapping

Hold these while you drag:

| Hold | Effect |
| --- | --- |
| `Mod` (either `Cmd` or `Ctrl` counts, on every platform) | Snap to the grid only: neighbours are ignored and no guides are drawn. |
| `` ` `` (the backtick key, top left of most keyboards) | No snapping at all: the shape follows the pointer exactly. It wins over `Mod`. |

The keys are read at every pointer move, so you can press or release them in the middle of a drag.

### Guides

A guide is a thin line drawn on the board while a drag or resize is snapped to a neighbour, along the edge or centre it matched. It stops at a shape or a label with words in it, so the words stay readable. Guides appear only in your own window: teammates see the shape move but never see your guides. Guides are not drawn in `Mod` grid mode or with snapping off.

### Align and distribute

With two or more shapes selected, align and distribute are in the toolbar's `Arrange` menu, after `Undo` and `Redo`. Tidy up and align need two shapes. Distribute needs three, and is behind `More…`. Each button has the name in its label and its shortcut in its tooltip.

| Button | Shortcut | What it does |
| --- | --- | --- |
| `Tidy up` | `Alt+G` | Puts the shapes in even rows with equal gaps, in the order you read them, from the selection's top-left corner. A row stays a row and a column stays a column. The gap is the one they already use, between 12 and 64 units. It is also in the right-click menu. With one frame selected it is `Tidy up this frame`: what is in the frame goes in rows, in as many columns as the frame has room for. |
| `Align left` | `Alt+A` | Moves the selected shapes so their left edges line up with the leftmost edge of the selection. |
| `Align horizontal centres` | `Alt+H` | Lines up their horizontal centres on the middle of the selection's width. |
| `Align right` | `Alt+D` | Lines up their right edges with the rightmost edge. |
| `Align top` | `Alt+W` | Lines up their top edges with the topmost edge. |
| `Align vertical centres` | `Alt+V` | Lines up their vertical centres on the middle of the selection's height. |
| `Align bottom` | `Alt+S` | Lines up their bottom edges with the lowest edge. |
| `Distribute horizontally` | `Alt+Shift+H` | Evens out the gaps between shapes from left to right. |
| `Distribute vertically` | `Alt+Shift+V` | Evens out the gaps between shapes from top to bottom. |

These work on the bounding box of each shape as drawn (a rotated shape by its rotated outline), and on shapes in different frames by where they are seen on the board. A frame in the selection moves with its contents, and shapes inside a selected frame are not moved on their own. Connectors in the selection are not aligned: they follow their shapes. Distribute keeps the first and last shape (by centre) where they are and spaces the rest so every gap is equal. Each tidy up, align or distribute is one undo step. The shortcuts use `Alt`, which is `Option` on a Mac, and are matched by physical key, so they work whatever character `Option` types.

### Limits

- With no neighbour's edge near, a side being resized also settles where the shape is as wide or as tall as an upright shape beside it, and a quiet mark with the size shows on both. Not while `Shift` or `Alt` is held.
- Resizing a shape that is itself rotated snaps only its size: the width and height it is given land on the grid (multiples of 8). It does not snap to neighbours and draws no guides, because its sides are not parallel to anything a guide could mark. A size that would snap to zero is left as dragged. With snapping off the resize follows the pointer. A shape that is not rotated snaps when resized even inside a rotated frame, to its neighbours in that frame.
- A shape that a clipping frame hides altogether is not snapped to. One that is partly hidden offers all of its edges and its centre, hidden ones included.
- Guides are not shown to teammates, on purpose: a teammate sees the shape move and land, and a guide is a hint for the hand doing the dragging.
- Moving by the arrow keys does not snap.

## Export

The `Export` button in the toolbar (a download icon, tooltip "Export as a picture or slides") opens a menu that turns the board, or part of it, into a picture or a deck of slides. It only reads the board and never changes it, so it works on a board you can only view as well. The same menu offers `Copy as Mermaid`, which is described in the Mermaid section of this guide.

### Choosing what to export

The top three items choose the scope, which is the set of shapes that go into the picture. A frame is a labelled rectangle that holds other shapes.

| Item | What it exports | When it is greyed out |
| --- | --- | --- |
| `Selection` | The shapes you have selected, and everything inside any selected frame. The line under it says how many shapes are selected (`1 shape`, `3 shapes`); selected frames count as one shape each. | `Nothing selected` is shown when nothing is selected. |
| `Frame` | One frame and everything inside it. The line under it is the frame's name. The frame is the selected frame, or, when you selected a shape that sits inside a frame, that shape's frame. | `Select a frame, or a shape in one` is shown when neither applies. |
| `Whole board` | Every shape on the board. | The board has no shapes. |

If you do not pick a scope, the menu uses `Selection` when something is selected and `Whole board` otherwise. The choice is forgotten each time the menu is opened.

Below the scope is `Transparent background`, a check item. Off (the default), the picture is painted on the board's background colour. On, the picture is see-through wherever nothing is drawn. The setting is kept on this device and applies to the three picture actions below. In a theme whose own background is see-through (Liquid Glass), a PNG with the background on is painted on plain white or near-black, whichever the text reads on, and an SVG with the background on has no background at all.

### Choosing what to do with it

| Item | Result |
| --- | --- |
| `Download PNG` | Saves a PNG file. The picture's size in pixels stands beside it. |
| `Download SVG` | Saves an SVG file. |
| `Copy as PNG` | Puts the PNG on the clipboard so it can be pasted into another app. |
| `Download PowerPoint` | Saves the frames as a PowerPoint file (`.pptx`) that PowerPoint, Keynote, Google Slides and LibreOffice open. It is listed only when what you chose holds a frame, and says how many slides you get. |

`Write up as a note…` turns what you chose into a note, which you look over first. The dialog has the title, the parts of the board with a tick and two arrows each (leave one out, change the order), and a preview. `Make the note` makes it and opens it beside the board; `Add to a note…` opens Notes' sheet, where you pick the note. In a team's workspace the first button is `Continue in Notes`, because there the sheet asks whether the note is yours or the team's. The board is only read, so this is there on a view-only board too. Without a selection the command menu's `Write up as a note…` takes the whole board. (`Put in Notes`, a Labs button, is something else: the same sticky living in both apps.)

- Frames are headings, read in rows from the left, or column by column when the columns stand further apart than what is in them (`src/readingFlow.ts`). A frame in a frame is a smaller heading. What stands outside the frames comes first; a short text box right above other shapes heads a part of its own.
- A sticky or shape is a list item, with its own bullets and `[x]` ticks, and votes that show on the board behind its words. A text box is a paragraph, a mind map a list with levels, a link's card the link. A passage is a quote with one line under it that says where it is from (`> — Source: [Title](address) · via Browser`), as Notes writes it.
- An arrow is a line `A → B`, only when both ends have words and both are in the note. A line with no head is left out.
- Shapes with no words are counted in the dialog, and shapes hidden in Layers are left out. A board too long for one note says how many notes did not fit.
- The note is named for the board when you named it, else for the one frame, or the text that heads what you chose. Under it Notes shows `From Canvas: <board>`, which opens the board at those shapes (kept on this device, beside the note).

The three picture items are greyed out when the chosen scope holds nothing to draw. While a PNG is being made, the item you pressed reads `Exporting…` with a small spinner (it stands still when the system asks for less motion), every export item is greyed out so one press makes one file, and the menu keeps its size; the menu closes when the picture is ready. An SVG is written at once, so the menu simply closes. Then a notice at the bottom of the board says how it went, without taking the focus: `Saved as canvas-board.png` (the real file name, see below) or `Copied as PNG.`. It is read out once, politely, and leaves by itself after 5 seconds or with its `Dismiss` button; a problem or the note after a delete takes its place. When nothing could be exported the warning says `Nothing to export. Choose what to export and try again.` (`Nothing to copy. Choose what to copy and try again.` for the clipboard), `Could not export. Try again.`, or for the clipboard `Could not copy the picture here. Download the PNG instead.`

### Slides

Each frame becomes one slide. With `Whole board`, the slides are the ones `Present` shows, in the same order, without the skipped frames. With `Selection`, they are the frames you selected; with `Frame`, that one.

- What is in a frame arrives as shapes, text and lines you can still move and edit, in the colours of the theme you are using. It is not a picture.
- The frame's name is the slide's title for the outline and for screen readers. It is not drawn, because it is not drawn when presenting either.
- Speaker notes go with their slide.
- In a team workspace, the organisation's logo sits small in the bottom right corner of every slide and its colour is the deck's first accent colour (both are set in the Portal app, under Organisation). The logo is on the slide master, so one change there moves or removes it.
- Frames of one shape keep it. When frames differ in shape, each is fitted whole on a wide (16:9) slide.
- An arrow goes out as a line: it does not follow its shapes when you move them in PowerPoint.
- A shape that a clipping frame hides altogether is left out. One that is partly hidden goes out whole, because PowerPoint cannot cut a shape at a frame's edge.

### What the picture contains

The picture is made from the shapes in scope only: no cursors, selection outlines, handles or comment pins. It uses the colours of the theme you have on at that moment. Shapes are drawn where they are on the board, in the same stacking order, with 16 canvas units of empty space on every side. A connector is drawn only when the shapes at both of its ends are in the picture; a connector with an end on a shape outside the scope is left out. Branches of a mind map that are folded away are not drawn.

PNG size. A PNG has 2 pixels for each canvas unit. A picture is never cut off to fit a limit; instead it is scaled down, keeping its proportions, so that its longest side is at most 8192 pixels and it has at most 16,000,000 pixels in total. In practice a picture wider than 4096 canvas units, or one covering more than 4,000,000 square canvas units, comes out at less than 2 pixels per unit. An SVG has no such limit: its width and height are in canvas units.

File name and where it goes. The file is named `canvas-board.png`, `canvas-selection.png` or `canvas-<frame name>.png` (and `.svg` for an SVG). A frame's name is lower-cased, every run of characters that are not letters or digits becomes a single hyphen, and it is cut to 60 characters, so a frame called `Q3 Plan!` is saved as `canvas-q3-plan.png`; a frame with no name is `canvas-frame.png`, and a name with no letters or digits gives `canvas-export.png`. The Canvas does not ask for a name or a place. It starts an ordinary download and the app that shows the Canvas decides the rest. In the Mini desktop app, downloads are saved in your Downloads folder. In a browser, the browser's own download behaviour applies (it may ask where to save, or put the file in its downloads folder). The Canvas cannot see whether the file was written: `Saved as …` means the download was started under that name.

### Limits

- A frame export is cropped to the frame. The picture is the frame and its name above the top-left corner, with 16 canvas units of padding around them. Shapes that belong to the frame are drawn, and one that sticks out past the frame's edge shows in the padding and is cut off at the edge of the picture, which is what presenting the frame shows. A rotated frame is cropped to the upright box that holds it. A shape that only lies on top of the frame without being inside it (it is not nested in the frame in the Layers panel) is not in the picture, even though it is visible over the frame on the board. `Selection` and `Board` exports are not cropped: every shape is drawn whole and the picture grows to hold it.
- A clipping frame (see Frames and what they hold) cuts what it holds in every export, as on the board. The hidden parts do not make the picture larger, and a shape hidden altogether is left out. This also applies when you export a selection that holds a shape but not the clipping frame around it: the shape is cut as the board shows it. In an SVG the contents of a clipping frame are in a group with a `clip-path`. In a frame export of a clipping frame nothing shows in the padding.
- An SVG does not embed a font. Text is written as real text in the font the theme uses, followed by a list of common fonts to fall back on (`system-ui`, `Segoe UI`, `Roboto`, `Helvetica Neue`, `Arial`, `sans-serif`) unless the theme's own list already ends in a generic family. The lines are wrapped by the same rule the canvas uses, measured in the theme's font, so in a fallback font a line can come out a little wider or narrower; text inside a box is cut off at the box's edge and does not run over it. A PNG has the text drawn into it and does not have this problem.
- Only shapes are exported. Cursors, selections, handles, comment pins and any other interface drawing are dropped. In an SVG, a shape kind that this version of the Canvas does not know (for example one made by a teammate on a newer version) is skipped.
- `Copy as PNG` needs clipboard access for images. Where the app is not allowed to write images to the clipboard, you get the `Could not copy the picture here. Download the PNG instead.` message.

## Command menu

The command menu is a search box over a list of commands, for doing things without finding the button. It lists what you can do right now, so a command that needs a selection is missing from the list until something is selected, and commands that change the board are missing on a board you can only view.

### Opening it

- Click the `Command menu` button in the toolbar (a magnifying glass; its tooltip shows the key).
- Press `Mod+J`. This works from anywhere in the Canvas, including while a presentation is running, and pressing it again closes the menu.
- Press `/` while the focus is not in a text field or a dialog.

Mini's own palette is a separate thing: `Mod+K` belongs to the shell and is not available to the Canvas, which is why the Canvas menu uses `Mod+J`.

### What is listed

There are no section headings. The menu is one list. When the search box is empty, the commands you ran most recently come first (up to three, each tagged `Recent`), then the rest. The recent ones are remembered on this device between visits. Each row shows the shortcut for the command when it has one. Commands are grouped below only to make them easy to read here.

| Commands | Listed when |
| --- | --- |
| `Select tool`, `Rectangle tool`, `Ellipse tool`, `Text tool`, `Frame tool`, `Diamond tool`, `Pill tool`, `Hexagon tool`, `Cylinder tool`, `Sticky note tool`, `Table tool`, `Connector tool`, `Pen tool`, `Highlighter tool`, `Eraser tool` (shown with the keys `V`, `R`, `O`, `T`, `F`, `D`, `P`, `H`, `Y`, `S`, `G`, `L`) | You can edit the board. |
| `Add a table`, `Paste as a table` | You can edit the board. |
| `Edit the cells of this table`, `Add a row`, `Add a column`, `Heading row on or off`, `Heading column on or off` | One table is selected. All but the first need edit access. |
| `Undo` (`Mod+Z`), `Redo` (`Mod+Shift+Z`) | You can edit, and there is something to undo or redo. |
| `Delete selection` (`Delete`), `Duplicate selection`, `Bring to front` (`]`), `Send to back` (`[`), `Bring forward` (`Shift+]`), `Send backward` (`Shift+[`) | You can edit and something is selected. |
| `Select all of the same kind`, `Select all in the same colour` | Something is selected and there is more like it. |
| `Copy selection` (`Mod+C`) | Something is selected. |
| `Cut selection` (`Mod+X`) | You can edit and something is selected. |
| `Paste` (`Mod+V`) | You can edit the board. |
| `Select all` (`Mod+A`), `Select the next shape` (`Page Down`), `Select the previous shape` (`Page Up`) | The board has shapes. |
| `Start from a layout…`, `Add layout: Brainstorm`, `Add layout: Look back`, `Add layout: Flow chart`, `Add layout: User journey`, and one for each other layout once you type a word for it | You can edit the board. |
| `Save as a team layout…` (`Save as a layout…` in a personal workspace) | You can edit and something is selected. |
| `Zoom to fit`, `Zoom in`, `Zoom out` | Always (except while presenting). |
| `Make an app from this`, `Start a session about this`, `Ask the Agent about this`, `Send to…` | Something is selected (not while presenting). See [Hand-offs](#hand-offs-to-builder-and-creative-and-from-them). |
| `Write up as a note…` | The board has shapes (not while presenting). |
| `Open where this came from` | One shape is selected and it came from somewhere. |
| `Forget where this came from` | The same, and you can edit. |
| `Make an app from this`, `Start a session about this` | Something is selected (not while presenting). See [Hand-offs](#hand-offs-to-builder-and-creative-and-from-them). |
| `Add to a task…` | Something is selected (not while presenting). See [Work on a task](#work-on-a-task). |
| `Add this board to a task…` | Always (except while presenting). |
| `Open Layers`, `Open Comments`, `Open Inspect`, `Open Workshop`, `Open Chat` | The panel exists for this board and is not already open. `Inspect`, `Workshop` and `Chat` are offered only where those features are on. |
| `Present frames as slides` | The board has at least one top-level frame. |
| `Clip frame contents` | You can edit and the selection has a frame that does not clip. |
| `Show all frame contents` | You can edit and the selection has a frame that clips. |
| `Change to rectangle`, `Change to ellipse`, `Change to diamond`, `Change to pill`, `Change to hexagon`, `Change to cylinder`, `Change to sticky note` | You can edit and the selection has a shape of another of these kinds. |
| `Make a stack` (`Shift+A`), `Stack in a row`, `Stack in a column`, `Stack in a grid` | You can edit and two or more shapes, or one frame that is no stack or timeline, are selected. |
| `Turn stack back into loose items`, `Keep stack as a plain frame` | You can edit and one stack is selected. |
| `Bold text`, `Italic text`, `Underline text`, `Strikethrough text`, `Bulleted list`, `Numbered list`, `Align text: …`, `Font: …`, `Text colour: …`, `Clear text style` | You can edit and a selected shape has words of its own. A choice that holds already is left out. |
| `Put in a new frame` (`Mod+G`) | You can edit and a shape is selected. |
| `Remove frame, keep shapes` | You can edit and exactly one frame is selected. |
| `Name this frame` | You can edit and exactly one frame is selected. |
| `Mark this frame: Working on it`, `Mark this frame: Ready to look at`, `Mark this frame: Agreed`, `Remove this frame’s mark` | You can edit and exactly one frame is selected; the last one while it has a mark. |
| `Where frames stand` | A frame on the board has a mark. |
| `Copy link to this frame` | Exactly one frame is selected. |
| `Copy link to selection` | Something is selected. |
| `Go to frame: <name>` (one for each frame, in Layers order; an unnamed frame is `Frame 1`, `Frame 2` and so on by its number) | Always (except while presenting). |
| `New mind map`, `Paste as mind map` | You can edit the board. |
| `Copy as outline`, `Mind map: grow both sides`, `Mind map: grow to the right`, `Mind map: grow to the left`, `Mind map: grow downward`, `Mind map: grow upward` | A single mind map node is selected (the grow commands also need edit access). |
| `Import Mermaid` | You can edit the board. |
| `Copy as Mermaid` | The board has shapes. |
| `Describe a diagram`, `Refine diagram` | The Labs setting `Labs: Describe a diagram` is on and you can edit. |
| `Suggest children` | The same Labs setting is on, you can edit, and exactly one ordinary shape is selected. |
| `Board history` | Always (except while presenting). |
| `Save this version of the board…` | You can edit the board (and are not presenting). |

While a presentation is running the menu can still be opened, but nearly everything above is left out; `Copy as Mermaid` is the one that stays when the board has shapes. While the board history view is open, commands that change the board are left out as if the board were view-only.

When you run a command the menu closes first and then the command runs. If the command fails, a message says `"<command name>" did not finish.`

### Searching

Type to narrow the list. A command matches when the letters you typed appear in its name in that order, not necessarily next to each other: `zfit` finds `Zoom to fit`. Case, accents and spaces in what you typed are ignored. Matches rank higher when the letters run together, when they start a word, and when they start the name. A command also matches on a few hidden alternative words (for example `share` and `url` find the link commands, `slideshow` finds `Present frames as slides`, `remove` finds `Delete selection`), but a match on the name ranks above a match on an alternative word. Among equally good matches a recently used command goes first, then the order of the list. When nothing matches, the menu says `No command matches "<what you typed>". Try another word.`

## Hand-offs to Builder and Creative, and from them

The Canvas hands a selection to Builder or Creative with one press, and takes what Creative or Builder puts on a board, with the
same words and icons those apps use ([cross-app flow](../design/cross-app-flow.md#canvas-creative-and-builder)).

- `Make an app from this` and `Start a session about this` are the first rows of `More` while something is selected (and in the
  command menu then). They send a name and the words of the selected shapes, and of what the selected frames hold, in reading
  order, top to bottom then left to right, with a link back to the selection. The name is the frame's name when one frame is
  selected, else the first selected text shape when it comes first (as the title of a board put down from another app does),
  else "Ideas from the board". The heading of a board put down from another app (the `From Creative · <day>` or
  `From Builder · <day>` line and what it was, such as `Brainstorm · 3 cards · 1 vote`) is left out, and so is a vote count
  on a note's last line (`1 vote`): only the ideas go. Builder opens
  with them in its prompt box and Creative offers a new Brainstorm with them as starting cards; neither makes anything until the
  person presses the button there. A selection with no words says `Select a frame or shapes with words on them, then try
  again.`; an app that is not installed or is turned off is said in words.
- `Send to…` (in `More`, after those, and in the command menu) sends the selection's words, one list item each and a heading per frame,
  to an app picked in Mini's chooser; for one link's card, it sends the page. The words go without their source lines, since the other
  app may make something of each line: `Write up as a note…` and `Ask the Agent about this` carry the sources. It leads back to the shapes.
- `Put on a board` from any other app (its `Send to…`, words or a page): words land as a heading, `From Notes · <day>` in the quiet ink
  under it, a sticky note per list item or paragraph, a text box per long paragraph, and a frame per heading inside them (at most 8
  frames and 100 notes and boxes; the notice says how many more did not fit). A page lands as the card a pasted link makes, with its
  excerpt. Each note keeps where it came from, as every other source on a board: with one selected, `Open the note` or
  `Open example.com` under it goes back. The notice says `From Notes: <title>`, with `Undo` and `Open in Notes`. On a board other people
  see, nothing lands until `Put on this board` is pressed in that notice.
- `Ask the Agent about this`, under those two, opens the Agent beside the board with the selection attached: its words as an
  outline, and up to five of the places they came from, each with its source, so the Agent can open and cite them. Nothing is
  asked until you write your question. When a shape came from a page, a PDF or a note, the answer rests on the selection alone: each
  source says whether the Agent has its whole text or only the quote, and `Put on the board` under the answer puts it here as notes.
- The Browser, the Reader, Notes and the Agent put notes on a board the same way Creative and Builder do (next), and each note
  keeps where it came from. The heading's line reads `From Browser · 24 December 2026`.
- `Put on a board` in Creative (a session's lanes and cards) or Builder (an app's name, first ask, headings, buttons and fields)
  opens the Canvas and puts it on the open board as one step of Undo: a heading (the title on a line of its own, then one text
  box with `From Creative · 16 December 2026` and, under it, what it is), and a frame per lane or group that has items, side by
  side, with a sticky note per item inside (two columns past six). A lane with no cards is left out rather than put down as an
  empty frame. The board draws all text at one size, so the title reads as a heading by standing alone, with room under it and
  more before the frames. It goes to the right of everything on the board, never on top of it (centred in the view on an empty
  board), is selected, and the view eases to fit it. A notice says `From Creative: <title>` and what was added
  (`2 frames and 9 sticky notes are on the board.`; `Its title is on the board. Nothing else was sent.` when no lane had cards) with
  `Undo`, `Open in Creative` (the session it came from) and Dismiss; the next change to the board takes it away.
- A view-only board, a board showing its history, a presentation or a board without room says so in words and adds nothing.
  What another app sent more than 10 minutes ago, or cannot be read, is said and not added. The same send is put down once on
  this device, so a reload that brings the view back does not add it again.

### Work on a task

`Add to a task…` puts a place on the board beside a task in Board. It is behind `More…` in the right-click menu (for the selection)
and in `More` (for the selection, or for the whole board when nothing is selected; the word beside it says which), and in the command
menu, where `Add this board to a task…` is always the whole board. Board opens and asks which task; nothing is written until you
choose there, and the board itself never changes. Someone whose access to the team is view only is not offered it, since Board takes no
link from them.

- What goes: one line for a title and the way back (`apps/canvas/src/addWork.ts`). The title is the frame's name, or the words of the
  first selected shape that has any, cut to 120 characters and without a vote count; else the board's name. No other text goes.
- The way back is a Canvas link (`go`, `board`; `src/links.ts`). `{}` is the shared board and `{ board }` one on this device: a Canvas
  already open on another board goes there, as for any link.
- More than 24 shapes go as the one frame that holds them all; otherwise Canvas says how many a task can point to.
- A board of your own is only on this device. In a team's workspace Canvas says so rather than put a link on the task that opens for
  nobody else; in a personal workspace it works, as Board is on this device too.
- When Board is not installed or is turned off, Canvas says so in words.

## Presenting frames as slides

Present mode shows the board's frames one at a time, each fitted to the window, with the rest of the interface hidden. It is a way to walk people through a board you already have.

### What a slide is, and the order

A slide is a top-level frame: a frame that is directly on the board and not nested inside another frame. Frames inside frames are not slides. Slides come in stacking order, from the frame at the back to the frame at the front. The Layers panel lists the board front-first, so the first slide is the lowest top-level frame in that list and the last slide is the highest. To change the order, select a frame and use `Bring to front` or `Send to back` (`]` and `[`). The order is read again while you present, so a teammate who reorders, deletes or nests a frame changes your deck as it runs.

### Starting

- Click `Present frames as slides` in the toolbar (greyed out when the board has no top-level frame).
- Or run the command `Present frames as slides` from the command menu.

If exactly one frame is selected and it is a slide, the presentation starts on it. Otherwise it starts on the first slide. Presenting is available on a board you can only view.

### What you see

The toolbar, panels and other editing controls are hidden and only the board and a bar at the bottom are left. Your selection is cleared while you present, so that no selection outlines show; when you leave, the view goes back to where it was and the shapes you had selected are selected again (those that still exist). The bar has:

| Control | What it does |
| --- | --- |
| `Previous slide`, `Next slide` | Go back or forward. Each is greyed out at its end of the deck. |
| A count such as `2 of 5`, then the frame's name | Where you are. A frame with no name is shown as `Frame 1`, `Frame 2` and so on, by its number among the frames. |
| `Slides` (tooltip "Choose which frames to show") | Opens a list of all the slides with a check box `Show <name>` for each. Clear a box to skip that frame; it is tagged `Skipped`. See Skipping slides below. |
| `Full screen` / `Leave full screen` | Shown only when the frame the Canvas runs in is allowed to use full screen. The frame the shell gives an app does not allow it (`ui/shell/src/frame/AppFrame.tsx`), so there the button is not shown and the presentation fills the Canvas view instead. Leaving full screen with the system's own key does not end the presentation. |
| `Exit` | Leaves the presentation. |

Clicking on the board also goes to the next slide. A deck with no slides left shows `Every frame is skipped. Turn one back on to show it.`, and a board with no top-level frame shows `This board has no top-level frames to present.`

Presenting keys are listed under Keys, in the Presenting table.

### From your phone

While you present, a phone paired with Remote shows the presentation at the top of its Controls tab: the slide's name, a count such as `2 of 5`, and `Back` and `Next`. With Speaker notes on, the slide's notes are there too, whether or not the notes strip is open on the computer. The keys and the bar keep working, and it goes away when you leave the presentation. A follower's phone shows nothing, because the presenter leads. A phone paired only to look sees it and cannot press.

### Skipping slides

Which frames are skipped is part of the board, not of your presentation. Clearing a box in the `Slides` list marks that frame as skipped for everyone: every person who presents the board gets the same deck, and the choice is still there after you leave the presentation and after the board is closed and opened again. Skipping or showing a frame is one undo step, like any other change to the board.

Someone who can only view the board sees the list with the boxes greyed out and the line `Which frames are shown is set on the board. You can view it but not change it.`

### Following a presenter

While someone presents, the other people on the board see a notice beside the board, one line per presenter: `<name> is presenting`, with a `Follow` button and a button to dismiss the notice. A dismissed notice comes back the next time that person starts presenting. The notice is not shown while you are presenting or following yourself.

`Follow` puts you in the presentation view on the presenter's slide, and moves you whenever they move. The bar reads `Following <name>`, then the count and the frame's name, the full screen button where it is offered, and `Stop following`. While you follow:

- `Next`, `Previous`, clicking the board and the slide keys do nothing: the presenter leads. `Escape` or `Stop following` leaves, and the view goes back to where it was.
- There is no `Slides` list.
- If the presenter is on a frame your copy of the board does not have yet, you stay on the slide you were on and, with none to stay on, see `Waiting for the frame <name> is showing to arrive on this board.` If the presenter's deck is empty you see `<name> has no slide to show.`
- When the presenter stops or leaves the board, you leave the presentation too and the app says `<name> stopped presenting.`
- If you were presenting when you pressed `Follow`, your own presentation ends.

Which slide a presenter is on travels with their presence on the board (the same channel as their cursor), not with the board itself. Following writes nothing to the board, and a presenter who leaves takes their presentation with them.

### What others see, and limits

- Apart from skipped frames, presenting writes nothing to the board. People who do not follow keep editing and you see their changes as they happen. If a teammate moves or resizes the frame you are on, the slide follows it.
- While presenting or following you cannot draw, move or change anything; the board only responds to the keys and buttons above.

## Prototypes: click through the board

A board can be played as if its frames were the screens of an app: press a button on one and the next comes up. `More` > `Prototype` opens the panel beside the board, and while it is open the board shows every link as an arrow.

### Linking

Select a shape on a frame. A round handle stands at its right side: drag it to the frame it should lead to. Or choose the frame under `Goes to` in the panel, which also has `Back to the screen before` and `The start again`. A shape has one link. Each frame at the top of the board is a screen; a shape on a frame inside another counts for the outer one, and a whole frame can lead on too.

- **When** says what sets it off: `It is pressed`, `The pointer is over it`, `Some time has passed` (0.1 to 60 seconds after the screen comes up) or `A key is pressed` (press the key in its box).
- **Screen change** says how the next one comes in: `At once`, `Fade`, `Slide over`, `Push away` or `Zoom in`, from a side where that matters, `Fast`, `Normal` or `Slow`.

Press an arrow to pick the shape it starts on. The prototype starts on the first frame, or on the one chosen under `Starts on`, which has a `Start` flag. Links, the start and each choice are steps of `Undo`, and everyone on the board has the same ones. A copied shape keeps its link; copied together with the frame it leads to, it leads to that copy.

### To check

Under the form the panel lists what does not add up: links that lead nowhere because their frame is gone, screens that cannot be reached from the start, links on shapes that stand on no frame, and screens nothing leads on from. Press one to go to it. A frame that slides pass over is a screen only once a link touches it.

### Playing

`Play` in the panel starts at the start, `Play from here` on the selected shape's screen, and `Play prototype` is in the command menu. It takes the whole of Canvas, and `Full screen` the whole display where that is allowed. A press beside a link shows for a moment where the links are; the eye, or `H`, keeps them shown.

| Key | Does |
|---|---|
| `Tab`, then `Enter` | Goes from link to link, and follows one |
| `Left` or `Backspace` | Back to the screen before |
| `R` | Starts again |
| `H` | Shows what can be pressed |
| `Escape` | Leaves, at the frame you were on |

A key that a link waits for comes before these. With reduced motion screens change at once. Playing changes nothing on the board, and what a teammate changes meanwhile shows at once. People who can only look can play it and see where a shape leads.

A link is kept on its shape as `proto: {v: 1, to, on, how, from?, ms?, after?, key?}` and the start on its frame as `starts: true`. A Canvas that does not know them keeps them. A board saved to a file has both.

## Links to a board, frame or shapes

A link is a line of text that opens the Canvas on a frame or on some shapes. A link looks like this:

`mini://open?app=dev.mini.canvas&view=main&go=<shape ids>&ws=<workspace>`

A link to a board inside a project also has `&prj=<project>`, and a link to a personal copy also has `&board=<copy>`.

### Copying a link

The links are made from the command menu (see Command menu above): open it with `Mod+J` and run one of

- `Copy link to this frame`, listed when exactly one frame is selected;
- `Copy link to selection`, listed when anything is selected. It works on a board you can only view as well.

The link goes onto the clipboard and the Canvas says `Link to this frame copied.` or `Link to the selection copied.` If the clipboard cannot be written you get `Couldn't copy the link.` There is no toolbar button or right-click item for this.

A link names shapes by their identity, so it keeps pointing at the same frame or shapes after they are moved or renamed. A link can name at most 24 shapes. With more than 24 selected, `Copy link to selection` never copies a link to only some of them:

- if every selected shape sits in the same frame (or is that frame), the link is to that frame, and the Canvas says `Link to the frame "<name>" copied. It holds all <number> selected shapes, more than a link can name.` The reader is taken to the frame, with the frame selected rather than the shapes;
- otherwise nothing is copied and the Canvas says `A link points to 24 shapes at most, and <number> are selected. Select fewer, or put them in one frame and copy a link to the frame.`

A link records the workspace it was copied in (and the project, on a project's board), so it opens that board for whoever follows it. A link made on a personal copy of a board (a copy kept on this device only) includes the copy's name, so it can only find that copy on the same device.

### Opening a link

Open Mini's palette (`Mod+K`) and paste the link into its search field. A row appears at the top, in a group titled `From a link`, labelled `Open Canvas at the linked place` with the line `From a link · dev.mini.canvas`. Nothing opens until you choose the row. Mini reads the link as untrusted text, so it never opens by itself.

The link opens the Canvas in the workspace it names. If you are in another of your workspaces, Mini switches to the named one first. If the named workspace is not one of yours, nothing opens and Mini says `That link is for a workspace you are not in.` It says the same whether or not that workspace exists. A link with no workspace in it (an older link, or one typed by hand) opens in the workspace you are in.

When the Canvas has loaded the board it moves the view to the linked shapes, zooms to fit them (never closer than 100%), and selects them. If the Canvas is already open, the link is followed in that open view, and it goes to the board the link names just as it would if the Canvas had been closed: a link with a `board` part switches to that personal copy, and a link without one switches back to the shared board. Nothing is lost on the way:

- text you were typing in a shape is kept, as if you had clicked away from it;
- a presentation you were giving or following is left, and board history is closed;
- the command menu is closed;
- if a dialog is open (for example the Mermaid or Describe a diagram dialog), the Canvas says `The link opens when this dialog is closed.` and follows the link when you close it. Only the newest waiting link is followed.

If the link names a personal copy that is not on this device, the board on screen stays as it is and the Canvas says `That link is for a copy of a board that is not on this device. The board is open as usual.` The Canvas never creates a board from a link. If a link for another workspace reaches a Canvas that is already open, nothing changes and the Canvas says `That link is for another workspace. The board is open as usual.`

A link can also be clicked outside Mini, in a chat, an email or a web page. The desktop app is registered for `mini://` links, so the click brings Mini to the front (starting it if it is not running) and the link opens the way a pasted one does, with the same rules and the same refusal messages. If Mini is locked, the link waits until you unlock it; a link that has waited more than 10 minutes is dropped and nothing opens. Only the newest clicked link is kept. This was tried in a built app on macOS only; the Linux and Windows registrations are written but were not run.

The board of a shared workspace or project is also one of the team's shared items: Mini names it (`Design board`) in `Here now` and on the home page, a teammate can go there or follow, and it can be kept on the team shelf. Opening it from there goes to the board the way a link does. Mini offers no discussion of its own for the board and no `Hand to a teammate`: `Chat` is the one place to talk about the board as a whole, `Comments` about a frame, and `Add to a task…` gives someone work to do. Your own boards, copies and a chat's board are on your device only and are never named.

### What a link may carry

| Part | Meaning | Rule |
| --- | --- | --- |
| `app` | The app to open. | Must be `dev.mini.canvas`, and the Canvas must be installed and switched on. |
| `view` | The view to open. | `main`, the Canvas's only view. Left out, the first view is used. |
| `go` | The shapes to show, as shape ids separated by commas. | 1 to 24 ids, each a lower-case client name, a colon and a number, for example `a1b2:3`. |
| `board` | The personal copy of a board to open. | Optional. Letters, digits, `.`, `_` and `-`, at most 64 characters. Only a name that starts with `canvas.copy.` is used; anything else opens the shared board. |
| `ws` | The workspace the link was copied in. | Optional. Starts with a letter or digit, then letters, digits, `_`, `.`, `:`, `/` and `-`, at most 96 characters in all, for example `local:ws_home` or `acct_1/ws_b`. |
| `prj` | The project the board belongs to. | Optional, and only together with `ws`. Starts with a letter or digit, then letters, digits, `_`, `.`, `/` and `-`, at most 64 characters in all. |

Mini reads no other part from a Canvas link: any other name is refused. A link longer than 2048 characters, with more than 8 parts besides `app` and `view`, with a part repeated, or with a value longer than 1024 characters is refused.

### When something is missing or refused

If the shapes in the link have been deleted, the Canvas opens as usual and shows `What you opened was deleted from this board. The board is open as usual.` If only some are gone, it goes to the rest and says `One linked shape was deleted.` or `<number> linked shapes were deleted.`

If Mini cannot use the pasted text, the row at the top of the palette says why, with the line `From a link. Nothing opens.`, and choosing it says `Nothing opens from that link.` These are the reasons:

| Message in the row | Why |
| --- | --- |
| `Mini links start with mini://open?app=` | The text starts with `mini:` but is not of the form `mini://open?...`. |
| `That link is damaged. Copy it again.` | The link has spaces, a `#`, control or hidden characters, a broken `%` escape, a name that cannot be a part name, or is empty after the `?`. |
| `That link is too long to be a Mini link.` | More than 2048 characters. |
| `That link carries more than Mini reads from a link.` | More than 8 parts besides `app` and `view`. |
| `That link says "<name>" twice.` | A part is repeated. |
| `That link does not name an app.` | `app` is missing or is not a valid app id. |
| `That link names a view that cannot exist.` | `view` is not a valid view id. |
| `No app here is called dev.mini.canvas. Get it in the Library, then open the link again.` | The Canvas is not installed. |
| `Canvas is switched off here.` | The Canvas is installed but off. |
| `Canvas has nothing to open.` | The Canvas has no view that can open. |
| `Canvas has no view called <view>.` | `view` is something other than `main`. |
| `Canvas does not take "<name>" from a link.` | The link has a part other than `go`, `board`, `ws` or `prj`. |
| `That link's "<name>" is not something Canvas can open.` | `go`, `board`, `ws` or `prj` is not in the form above (for example more than 24 ids, or an id in capital letters). |
| `That link names a project without its workspace. Copy it again.` | The link has `prj` but no `ws`. |
| `That link's "<name>" is not something Mini can pass on.` | A value is longer than 1024 characters or has control or hidden characters. |

A link for a workspace you are not in is refused when you choose the row, not in the row itself: the row reads `Open Canvas at the linked place`, and choosing it says `That link is for a workspace you are not in.`

## Mermaid

Mermaid is a text format for diagrams. Canvas reads two kinds of Mermaid text: flowcharts (text that starts with `graph` or `flowchart`) and mind maps (text that starts with `mindmap`). Canvas can also write the board back out as Mermaid text. The writing side always produces a flowchart.

### Bring Mermaid into the board

There are two ways in. Both add the diagram as ordinary shapes and connectors in one undo step, and both are switched off while presenting and on a view-only board.

To paste, copy the Mermaid text and press `Mod+V` on the board (Mod is Cmd on Mac and Ctrl elsewhere). Canvas reads the paste as Mermaid only when the text starts as a flowchart or a mind map. Any other words become a text box. The diagram lands under the pointer if the pointer is over the board, otherwise in the middle of the view. If you drop it over a frame and all of it fits there, it goes inside that frame; a bigger one lands on the board, in front of the frames. The new shapes are selected afterwards.

To use the dialog, open the command menu (the `Command menu` button on the toolbar, `Mod+J`, or `/` when you are not typing) and run `Import Mermaid`. The dialog is titled `Import Mermaid` and has these parts:

| Part | What it does |
|---|---|
| `Mermaid text` box | Where you paste or type the text. It holds up to 200000 characters. |
| Status line | Shows `Paste or type Mermaid text.` while the box is blank. Once the text is readable it shows `Flowchart: adds …` or `Mind map: adds …` followed by the count of shapes, connectors and frames that will be added. |
| Error line | Shows `Line N: …` with the problem, or one of the messages listed below. |
| `Warnings` list | Shows `1 line was not read:` or `N lines were not read:`, then one `Line N …` entry for each line. |
| `Cancel` button | Closes the dialog without adding anything. |
| `Insert` button | Adds the diagram. It stays disabled until the text is readable and fits on the board, and while the board is being opened again (the dialog says `The board is opening again. Insert works as soon as it is open.` and keeps your text). |

After a successful insert Canvas shows `Added 3 shapes, 2 connectors and 1 frame from Mermaid.` (the counts depend on the diagram). If something was lost on the way in, it adds ` Not drawn as written:` followed by a list, as described in the table below.

If Canvas cannot read a pasted diagram it shows `The pasted Mermaid could not be read.` followed by the line number and the problem.

Text that is not a flowchart or mind map shows `This is not a Mermaid flowchart or mind map. A flowchart starts with "flowchart TD", a mind map with "mindmap".` Sequence, class, state, ER, Gantt and other diagram types are not read.

Blank lines, `%%` comment lines and a leading `---` front-matter block before the first line are skipped.

### Copy the board as Mermaid

Use the `Export` button on the toolbar, then `Copy as Mermaid`. The menu has a scope choice: `Selection`, `Frame` or `Whole board`. By default Canvas copies the selection if there is one, otherwise the whole board. `Copy as Mermaid` also appears in the command menu when the board has at least one shape. It works on a view-only board.

On success the message is `Copied N shapes as Mermaid.` If some shapes could not be written it adds the count and the reason, for example `2 shapes were left out: 1 connector with a loose end and 1 text shape.` If mind map nodes that are folded were copied, their branches are written open and the message adds the count, for example `1 folded branch was written open.` If the selection holds nothing that can be written, the message is `Nothing in the selection can be written as Mermaid.` On an empty board it is `Nothing to copy: the board has no shapes.` If the browser refuses the clipboard it is `Could not copy the Mermaid text here: the clipboard was refused.`

A mind map is copied as a flowchart of boxes and connectors. It does not come out as `mindmap` text.

### Limits

| Limit | Value |
|---|---|
| Characters of Mermaid text | 200000. A longer paste is not treated as Mermaid. In the dialog the error is `the text is too long`. |
| Nodes in one diagram | 2000. More gives `too many nodes`. |
| Connectors (edges) in one flowchart | 4000. More gives `too many edges`. |
| Subgraphs in one flowchart | 200. More gives `too many subgraphs`. |
| Subgraph nesting | 8 levels. Deeper levels are flattened and a warning is shown. |
| Mind map depth | 100 levels. Deeper levels are flattened and a warning is shown. |
| Characters in one label | 4000. Longer labels are cut without a message. |
| Warnings shown | 50. Further warnings are not kept. |
| Shapes and connectors on the board | 1999 in total. |

Each node becomes one shape, each connector becomes one shape and each subgraph becomes one frame. A diagram is added only if all of it fits. When it does not, the dialog says `This diagram needs {needed} shapes and the board has room for {free} (it holds 1999). Delete some shapes or import a smaller diagram.` and nothing is added. The same applies to a paste. A diagram with no nodes gives `There is nothing to add: the diagram has no nodes.` Because every mind map node needs a node shape and a connector, a mind map on an empty board can have at most 1000 nodes.

### What is read, approximated or lost

Flowchart text into the board:

| Mermaid feature | What happens |
|---|---|
| Node shapes `[[ ]]`, `[/ /]`, `[\ \]`, `[/ \]` | A sub-process, a parallelogram and a trapezoid. The way a parallelogram leans is lost without a message. |
| Node shapes `[ ]`, `( )`, `>]` | Kept as a rectangle. The distinction between them is lost without a message. |
| `([ ])` | A pill (rounded) box. |
| `[( )]` | A cylinder. |
| `(( ))`, `((( )))` | An ellipse. |
| `{{ }}` | A hexagon. |
| `{ }` | A diamond. |
| `id@{ shape: … }` | The common shape names map to rectangle, pill, diamond, hexagon, cylinder, ellipse, triangle, parallelogram, trapezoid, document, delay, sub-process or cloud. `card` and `notch-rect` become a sticky note. Any other name becomes a rectangle. |
| Labels | Quotes are removed, `<br>` becomes a line break, and HTML entities are decoded. |
| Direction `TB`, `TD`, `BT`, `LR`, `RL` | Used to lay the diagram out. Positions are chosen by Canvas, not copied from anywhere. `TD` is the same as `TB`. |
| Connector `-->`, `---`, `==>`, `-.->`, `<-->` and longer versions | Drawn as an elbow connector. Arrowheads at the ends are kept. |
| Circle (`o`) and cross (`x`) arrowheads | Kept, as a dot and a cross. |
| Dashed and thick lines (`-.->`, `==>`) | Kept. The connector is drawn dashed, or twice as wide, on the board and in PNG and SVG exports. The style can be changed afterwards (see Line style), and it stays through moving, copying, duplicating and undo. |
| Hidden links `~~~` | Left out. Counted as `N hidden edge(s) left out`. |
| A node linked to itself | Left out. Counted as `N self-loop(s) left out`. |
| Connector labels `-->|text|` and `-- text -->` | Kept. |
| Chains and lists (`A --> B --> C`, `A & B --> C`) | Read as separate connectors. |
| `subgraph` | Becomes a frame holding its nodes, with the subgraph title as the frame title. A link to a subgraph lands on the first node inside it. A link to an empty subgraph is left out with a warning. |
| `classDef`, `class`, `:::name`, `style` with a `fill:` colour | Each colour is matched to the nearest of the six board colours (neutral, accent, green, blue, red, purple by hue). A class named exactly like one of the board colours uses that colour. The class `sticky` makes the node a sticky note. |
| Nodes with no colour | Get a default colour for their shape. |
| `linkStyle`, `click`, `title`, `accTitle`, `accDescr`, `%%` comments | Ignored without a message. |
| Stroke, text colour, font and other style settings | Lost without a message. |
| Anything else Canvas cannot read | Skipped. Shown in the `Warnings` list with the line number. |

Mind map text into the board:

| Mermaid feature | What happens |
|---|---|
| One node per line, nested by indentation | Becomes a real mind map (see Mind maps below). The first line is the root. |
| Node shapes `[ ]`, `( )`, `(( ))`, `{{ }}`, `)) ((`, `) (` | Rectangle, pill, ellipse, hexagon, sticky and cloud, in that order. |
| A second top-level line | Hung from the root, with the warning `a second root; hung from the first`. |
| A `:::` line under a node | Sets that node's colour when one of its names is a board colour (`neutral`, `accent`, `ok`, `progress`, `danger`, `private`); the first such name is used. Any other class is ignored without a message. |
| Lines starting with `::` (icons) and `%%` comments | Ignored without a message. |
| Colours | A node without a colour class gets the default colour for its shape. Branch colours are not assigned. |
| Direction | The map grows to the right. |

Board out to Mermaid:

| Board feature | What happens |
|---|---|
| Rectangle, pill, diamond, hexagon, cylinder, ellipse, sticky note | Written with the matching Mermaid shape. A sticky note is written with the class `sticky`. |
| The shapes of the library | Parallelogram, trapezoid, sub-process, triangle, document and delay are written as Mermaid's own. The others are a box of a class named after the shape, such as `star`. |
| Frame | Written as a subgraph with the frame title (`Frame` if it has none). Frames inside frames are kept. |
| Connector between two written shapes | Written as `-->`, as `---` when it has no arrowhead, or as `<-->` when both ends have arrowheads. A dot is written as a circle (`--o`) and a cross as a cross (`--x`); any other end is written as an arrow. The label is kept. |
| Fill colour | Written as a colour class only when the fill is one of the six board colours and is not the default for that shape. |
| Direction of the diagram | Guessed from the way the connectors run. It is `TB` when there is no clear direction. |
| Text shapes | Left out. Counted in the copy message as text shapes. |
| Connectors with a loose end, or ending on a frame or on a shape that is not being copied | Left out. Counted in the copy message as connectors with a loose end. |
| Position, size, rotation | Lost without a message. |
| Connector sides, route and colour | Lost without a message. |
| Fills that are not one of the six colours, including `none` | Lost without a message. |
| Line style | Written as near as Mermaid has it. A dashed or dotted connector is written `-.->`, and a thick or extra thick one `==>`. |
| Contents of a mind map | Written as plain boxes and connectors. The mind map direction, the sides, branch colours that equal the shape default, and the folded state are not written. Folded branches are copied like any other branch. |

## Session boards

With **Live board** on in Settings › Advanced › Labs (off by default), the Agent draws what it is working on in Canvas while it works. Each chat has a board of its own.

### Whose board it is

A chat's own board is kept on this device and nobody else sees it, also in a team workspace. The pane's title says so. Before a task starts, the Agent's composer lets you pick a workspace's or project's shared board instead, and then everyone there sees the drawing. The Agent draws on a chat's board also while Canvas shows another one. It also draws with no Canvas pane open, as long as Mini's window is open: Mini runs Canvas out of sight for it.

### What is on it

The drawing is made of cards: the goal, the parts of the work (stores, limits, services, people and so on), the checks that must hold, the steps, and what the Agent is thinking. Cables between the cards say what leads to what. The Agent describes the cards and Canvas places them, so a card keeps its place when others come and go. The look is the board kit's (`ui/boardkit`). A copy of Canvas from before cards shows the same words in plain boxes.

When none of the kit's objects stands for the work, the Agent can make one: a few shapes in the kit's colors, with a name, to which Mini adds the light and the shadow. A made object can show a value too, by filling up or by lighting up piece by piece. It stays on that board only, and goes when no card shows it.

### Your own kit

A kit can change the colors behind the objects, the words for the kinds of card, add objects, and add scenes: boards to start from, such as "A launch" or "An investigation". Canvas keeps up to 30 kits on this device and draws new boards with the one you choose. A board keeps the look it was drawn with, for everyone who opens it and in an exported picture.

### It explains itself

When the Agent opens the board on its own, it comes in with a light from the right edge, and starts to explain the work like a short film: the view moves to one part after another, a line of words at the foot says what it is and why, and where seeing helps there is a drawing. You can leave it running beside the chat, or take the board at any time: a press or a scroll on it stops the film where it is.

- The Agent takes little room on the board. It is a small face at the foot while nothing is said, and a line of words while it speaks. Hover over it, tab to it, press it or pick a card, and it opens where it is: a box to type in, and the film's bar under it. Move away, press the board or press Escape, and it folds. The ring round the face shows how far the film is.
- The bar plays, pauses and goes to any part. `Read` turns the same parts into an article, and `Watch` goes back.
- `Simpler` tells it in everyday words, and `Go deeper` tells how it works underneath. You can also type them. The board remembers which you like.
- Type in the box to ask something or say what should change. On a chat's own board it goes to the Agent, which answers at its next step, on the board. Select a card first to talk about that card. Once the task has ended, the answer comes from a new turn in the same chat.
- The Agent writes the words, and Mini does the drawing: steps and dates, sides compared, a quote with the words that matter marked, a whole and its parts, tables, bars, work shared by several, groups, how much a check would notice, code, and small Mermaid flowcharts and mind maps. They fit any kind of work, from a contract to a bug. What the Agent says nothing about is explained from the cards themselves, so there is something to watch with any model.
- With reduced motion on, nothing starts by itself: press `Play`, or read it. On a shared board you can watch and read, and change cards, but the box is not there.
- The cross puts it away, and a small face in the corner brings it back.

### Running the agent from its board

On a chat's own board, what the Agent is doing shows on its face: working, waiting for you, stopped or done. The controls sit in the row under the box, and show when you hover over the face or tab to it.

- **Pause the agent** holds it at its next step, and `Go on` lets it carry on. A task that was started from the board itself can wait a few minutes, and then it stops. **Stop the agent** ends the task, as Stop in the chat does. You can also type "pause the agent", "go on" or "stop the agent". "Pause" alone is for the film.
- When the Agent asks you something, the question stands above its face with its answers as big keys. Press one, or type your own answer where the question takes one. `Answer later` puts it behind the face, and `See its question` brings it back. Several questions at once, a sign-in and anything else the board cannot show are answered in the chat, which opens beside the board. What you type in the box at the Agent's face is never taken as the answer.
- When a step needs your approval, the board says which step, and `Look at it` opens Mini's own card. The board never approves anything.
- A question or an approval from one of its helpers or sub-agents shows in the same place, with the helper's own face and the card it stands on. The answer goes to that helper. When several ask, the first stays until you answer it or put it off, and then the next one shows. Press a helper that asks to open its question.
- Select a card and type, and what you said stands on paper beside the card: first that the Agent takes it at its next step, then that it has taken it.
- Drop a text file, a picture, a link or some words on a card, or press `Give it a file or a picture`. With a card selected you can also paste a screenshot. The Agent gets it at its next step, as material and not as instructions. A file can hold 40,000 characters. Other files go through the chat.
- A picture stands on its card as a small photo, which says when the Agent has seen it. Mini makes a big one smaller first, so very small print can be lost. A model that cannot look at pictures says so, and so does one that could not open this picture. The task goes on without it. Claude Code, Codex and other agents that Mini starts take words only here.

**Its memory.** The ring around its face is how much of its memory is in use, and the tick on it is the mark at which it compacts: it sums up what is over and goes on with the summary. Press **Memory** in the row to see more.

- Drag the mark, or move it with the arrow keys, from 30% to 90%. It stays with the chat. With a mark of yours, the Agent also compacts in the middle of a long task, which it does not do by itself. `Use Mini's own, 75%` takes your mark away.
- A mark below what is in use compacts at the next step, and after that each time the memory has grown by a tenth.
- **Compact now** does it at the next step.
- **What it keeps** lists the lines of the last summary. Change a line, take one out or add one, and press **Keep these**. Lines you write are marked as yours, and stay through every later compaction. When it compacts while you write, your words come along to the new list.

**Its helpers.** Press **Helpers** in the row for four small robots. Drag one onto a card, or press one and then a card. With a card selected, one press puts it there. You can say what it should find out; without that it checks the card. A helper only looks things up. It reports to the Agent, and what it found stands beside it on the card for a while, and again when you hover over it, press it or tab to it. There you can also send it away.

- **At once** is how many work at the same time, from 1 to 4, the Agent's own sub-agents included. The rest wait for their turn. It stays with the chat.
- The Agent's own sub-agents are robots of plain paper. They stand on a card when their task names it, and are in the list under **Helpers** otherwise.
- A helper that was at work when Mini closed says that it was interrupted. Put it on the card again.

**Where it stops and asks you.** Point at the cable between two cards and a yellow dot shows on it. Press it, and a small barrier stands there: the Agent stops before the next card, says what it has done and what comes next, and waits for you. `Go on` lets it past, `End the task here` ends it, and an answer in your own words is done first while the barrier stays down. Press the barrier to take it off.

- The flag in the row, **Where it stops and asks you**, lists every cable for the keyboard and for a finger.
- Mini holds the Agent there too, when the Agent shows the next card as begun without asking, and before any step that cannot be undone while a barrier is down, such as a mail or a command. In Ask mode, Mini's own approval of such a step is that question, so a step you told Mini to always allow is not asked about again. Mini cannot know which card a step that can be undone belongs to, so such work may begin before the Agent asks.
- What you answer counts at once: unless you say go, nothing else that the Agent had planned with that step runs.
- A barrier stays with the chat until the Agent is let past it or you take it off. Put one down after a task has ended, and it holds the next task. A card that has already begun is too late to stop before. A chat keeps up to 12. One whose card is not on the board any more still holds, and is first in the list, to take off.
- **Spending**, in the same place, shows about what the task has cost so far, and takes an amount in US dollars. The Agent stops before its next step once the task has cost that much, sub-agents and helpers included, and asks whether to go on. The step that reaches the amount is finished first, so the task can cost a little more than you set. The amount stays with the chat and counts each task from nothing.
- When nobody can answer, nothing goes past a barrier or an amount.

**Looking back.** Press **Look back** in the row to see the board as it was at an earlier moment, with what the Agent was doing then. Press `Try another way from here` and say what it should do differently. That starts a new chat with a board of its own: it knows what this chat knew at that moment and starts with the board as it was then. The first chat keeps its board and is paused at its next step. Files are not taken back: what the Agent changed after that moment stays changed. Moments are kept while the board is open, and one from before the Agent last compacted its memory can be looked at but not started from.

Memory is not there for a model whose size Mini does not know, nor spending for one whose price it does not know: an amount set earlier does not hold there, and the chat says so. Helpers, stop points and an amount are not there for Claude Code, Codex and other agents that Mini starts. Mini asks before the Agent hands a part of the work to one of those while a barrier is down.

A shared board has none of this: only the person who started a task can run it. On a shared board, change a card instead.

### Changing a card

Double-click a card, or select it and press Enter, to open its fields beside it. A card whose picture shows a number, such as plugs in use or a dial's limit, has a slider, and the same number in its words follows. **Keep** or a press anywhere else keeps the change, **Cancel** or Escape drops it. Only the fields you changed are written, so what the Agent changes on the card at the same time stays. A card with more than five fields shows the first five, and **More fields** shows the rest.

Words you type on a cable, new or drawn by the Agent, reach it as a change like any other.

The Agent hears of each change once the board has been still for about a second, and answers it on the card. When it follows, the card is drawn with your value and says what follows from it. When it does not, the card goes back and the reason stands beside it with your value. While it has not answered, your value stays on the card. A step that cannot be undone waits until every change is answered.

You can move, add and remove cards as any shape. A card you moved stays where you put it. A card you changed is not taken away before your change is answered.

### Agents from outside Mini

With **Boards for outside agents** on in Settings › Advanced › Labs, an agent you connected to Mini (Claude Code, Codex, Cursor) can draw too, on a board of its own that only you see, or on the team's shared board when that is open. Its frame carries its name. It hears of your changes the next time it draws or reads the board. See [Drawing on a board](../EXTERNAL_AGENTS.md#drawing-on-a-board).

### Limits

A drawing holds at most 14 parts, 24 cables, 5 checks, 8 steps and 6 thoughts. A chat and its board both stay on the device they were made on; neither is carried to your other devices. Deleting a chat or a bot deletes its board, what Canvas kept about it included. If Canvas has that board open at that moment, the pane goes on showing it until you leave it. A change you make there is deleted too, when Canvas next shows another board.

## Mind maps

A mind map is a tree of ideas drawn on the board: one central node called the root, with branches that grow outwards. In Canvas each node is a box and each branch line is a connector. Canvas keeps the tree tidy for you as you add, move, fold and delete nodes.

The tree is not stored as a separate object. A node is a box that carries a mind map mark. Its parent is the marked box that a connector attached to it comes from, within the same frame. If a node's parent is gone, the node becomes the root of its own map. If a node somehow has several incoming connectors, the one with the oldest identity wins. Because of this, connectors you draw by hand between mind map boxes change the structure, and Canvas does not re-run the layout for them.

Layout is done only on the machine of the person who makes the change. A teammate's change is not re-laid out on your side. The next edit near it tidies it.

### Start a mind map

| Way | What it does |
|---|---|
| The `Mind map` button on the toolbar (its accessible name is `New mind map`) | Adds a root node in the middle of the view and opens it for typing. |
| `New mind map` in the command menu | The same as the button. |
| `Paste as mind map` in the command menu | Reads the clipboard as an outline and builds a map at the middle of the view. |
| Pasting an outline on the board with `Mod+V` | Builds a map under the pointer if the pointer is over the board, otherwise at the middle of the view. This happens on its own only when the text looks like an outline. |
| `Import Mermaid`, or pasting Mermaid text that starts with `mindmap` | Builds a map from the Mermaid text. |

The toolbar button and the `New mind map` command are not offered on a view-only board or while presenting.

Canvas treats pasted text as an outline on its own when it has more than one non-blank line and every line after an optional first title line is a bullet (`-`, `*`, `+`, `•`), a number (`1.` or `1)`) or a Markdown heading (`#` to `######`). Text that is only indented, without bullets, is not taken automatically. Use `Paste as mind map` for that.

A pasted list in which every line has a box (`- [ ] Milk`) is not taken for an outline: it becomes one sticky note with boxes to tick, and `Make 5 notes` stands beside it for a while. `Paste as mind map` still makes a map of it.

An outline is read by indentation (a space counts as 1 column and a tab as 4), Markdown bullets and numbers, and headings. Task boxes such as `[ ]` and `[x]` are removed. If there are several top-level lines, they hang from the first one. A pasted outline grows to both sides of the root, the root is a pill with the neutral colour, and every other node is a rectangle. Each top-level branch gets a colour that cycles through blue, green, amber, red and purple (the board colours accent, green, progress, red and purple), and everything below it shares that colour.

The message after a paste is `Added a mind map of N nodes.` When something was lost, it continues with ` Left out:` and a list. If the clipboard cannot be read, `Paste as mind map` shows `Could not read the clipboard here. Click the board and paste with Ctrl+V or Cmd+V instead.` If it holds no text, the message is `Nothing to paste as a mind map: the clipboard holds no lines of text.`

### Work with nodes from the keyboard

Select exactly one node, then use the keys in the Mind map table in the keys section. In short: `Tab` adds a child, `Enter` adds a sibling after the node, `Shift+Enter` adds a sibling before it, the arrow keys move around the map, `F2` edits the text, typing any character replaces the text, and `Delete` removes the branch. These keys work only when the board is in its normal state and you are not already typing in a text field.

Double-clicking any node also edits its text. While you type in a node, `Enter` finishes, `Shift+Enter` makes a line break, `Tab` finishes and adds a child, and `Escape` stops editing and keeps the text. A node can be left empty. Text is limited to 4000 characters.

### Directions

A map can grow in five ways: both sides of the root, to the right, to the left, downward or upward. The root decides the direction. Select one node of the map, open the command menu and run one of these commands:

| Command | Result |
|---|---|
| `Mind map: grow both sides` | Children of the root alternate between right and left. |
| `Mind map: grow to the right` | All branches go to the right. |
| `Mind map: grow to the left` | All branches go to the left. |
| `Mind map: grow downward` | All branches go down. |
| `Mind map: grow upward` | All branches go up. |

All five commands are listed whenever one node is selected on an editable board, including the one for the direction the map already has. Changing the direction lays the whole map out again around the root, and the root does not move. A new map starts with both sides when it is started from the toolbar or pasted as an outline. A map from Mermaid text starts growing to the right.

On a map that grows to both sides, a new top-level child goes on the side that has fewer branches. If both sides are equal it goes to the right.

### Fold and unfold

Select a node that has children and press `Mod+.` to fold it. The children and everything below them are then hidden. They are not drawn and cannot be clicked, but they stay on the board and still count toward the 2000 shape limit. A small mark beside the node says how many are hidden, for example `+2`. Press `Mod+.` again to unfold. Adding a child to a folded node unfolds it. Folded branches are left out of PNG and SVG export. Canvas does not draw a marker on a folded node.

### Move nodes by dragging

Dragging a node moves it together with its branch. Dragging the root moves the whole map. Dropping a node on another node of the same map makes it a child of that node. It cannot be dropped into its own branch. Where it lands among its new siblings depends on where you dropped it, and on a two-sided map it goes to the side of the drop. The whole dragged branch takes the colour of its new parent, or the least used branch colour when it is hung from the root. Dropping a branch on empty space cuts it loose into a map of its own that grows the same way as the map it left. All of this is one undo step.

### Colours

A new top-level branch takes the branch colour that the fewest branches use, going in the order Accent, Green, Blue, Red, Purple (the names the Inspect swatches show) when counts are equal. A child takes the fill of its parent when it is created. The root is neutral grey. Changing the colour later does not change the existing children.

To change a colour, select the node and use the `Fill` and `Outline` swatches in the Inspect panel. Colour changes apply only to the selected shapes, not to the branch. The Inspect panel is part of the `Labs: Review round` setting (in Settings › Advanced › Labs), which is off by default. There is no colour control on the toolbar.

### Copy as an outline

Select exactly one node and run `Copy as outline` from the command menu. Canvas copies the branch under the selected node as a Markdown bullet list, two spaces for each level, and shows `Copied the branch as an outline.` If the root is selected, this is the whole map. Line breaks inside a label become spaces. Only the text and its nesting are copied, not colours, folds or shapes. Pasting the copy back with `Paste as mind map` gives the same tree when every node has text. A node with no text is written as a bare bullet, which is skipped when read, so it is left out and its children hang from the node above it; and a label that starts with a task box (`[ ]` or `[x]`) comes back without the box. With nothing selected, or more than one node, the message is `Select one mind map node to copy its branch as an outline.` If the clipboard is refused, it is `Could not copy the outline here: the clipboard was refused.` This command also works on a view-only board.

### Delete

`Delete` and `Backspace` on a selected node remove the node, its whole branch and every connector on those nodes, as one undo step.

| Selected node | What is selected afterwards |
|---|---|
| The root | Nothing. The whole map is gone. |
| Another node | The next sibling on the same side, otherwise the previous sibling, otherwise the parent. |

If several nodes are selected and all of them are mind map nodes, the same key removes all of their branches as one step. The `Delete` button on the toolbar is different: it removes only the selected shapes and the connectors attached to them. Children of a node deleted that way remain on the board, each becoming the root of a map of its own.

### Limits

The board holds 1999 shapes and connectors, and each node takes two (the box and its connector). When the board is full, adding a node shows `This board is full: it holds 1999 shapes and connectors. Delete some to add more.` Importing from Mermaid or an outline allows at most 2000 nodes, 100 levels of depth and 4000 characters for each label. Lines beyond what a mind map holds are reported as left out.

### Mind maps and Mermaid

A Mermaid mind map becomes a real mind map, with a root that grows to the right, the default colour for each shape, and nothing folded. Copying a mind map as Mermaid gives a flowchart, not mind map text. Branch colours are carried only as flowchart colour classes where they differ from the shape default. Colours that match the default, the folded state, the direction, the sides and the mind map marks are not carried. Folded nodes are copied like all the others.

### On a view-only board

The `Mind map` button, `New mind map`, `Paste as mind map` and the five grow commands are not offered. `Copy as outline` and `Copy as Mermaid` still work. The arrow keys still move the selection around the map. Every other key, dragging and pasting change nothing. `Import Mermaid` and pasting Mermaid are off.

## Board history

Board history shows the board as it was earlier. You can go through its versions on a timeline, give the ones that matter a name, see on the board what was added, moved, changed or removed, play the changes back like a short film, put the whole board back to an earlier version, or put back only the items you pick. On screen a saved snapshot is called a version; in the code and in the rules below it is a moment.

### How moments are recorded

Mini records moments by itself while people edit the board. Nobody has to press anything. Each moment keeps the time it was recorded and the names of the people who were seen changing the board since the previous moment (the list is empty when nobody was seen).

A moment is recorded only when the board differs from the newest moment. The rules are:

- The first moment is recorded once the board has been left alone for 15 seconds after a change.
- After that, a new moment needs at least 60 seconds since the previous one, and then it is recorded when the board has been left alone for 15 seconds.
- If people keep changing the board without a pause, unrecorded work is still recorded once it has been waiting 5 minutes (and 60 seconds have passed since the previous moment).
- Restoring an earlier moment first records the board as it is at that point, labelled `before a restore` (see Restoring below).

Recording is done by the Canvas of someone who can edit the board and has it open. When several editors have it open, the one whose id sorts first records and the others check again 30 seconds later, so a recorder who has just left is covered. People whose access is view-only never record. If every editor closes the board before a change is recorded, that change is recorded the next time an editor opens the board.

Two things follow from this. The history is not a log of every edit: it holds only what the board looked like when a moment was taken. And the newest moment can be older than the board you are looking at, so the live board can differ from every moment.

### Limits

The history keeps at most 120 moments on its timeline, and it also stays within about 400 stored entries and 3 MiB of stored data (one entry is at most 48 KiB; a large board is stored as several entries). When the history grows past a limit, Mini thins it automatically:

- Above 120 moments, it hides one of the older moments, choosing the one whose loss leaves the timeline most evenly spread for its age. The two newest moments are never hidden this way.
- Above the entry or size limit, the oldest moment is dropped (after rewriting the oldest one as a single compact snapshot, when that saves space).

Thinned moments do not come back. If the history is full even after thinning, new moments are not recorded and the history view shows `This board's history is full, so new moments are not being recorded.`

The history is stored beside the board and shared with the same members, so everyone who can open the board sees the same moments.

A version with a name is never thinned: it is kept in a room of its own (see Naming a version). A board keeps at most 60 named versions.

### Opening history

Choose `Board history` in the toolbar's `More` menu (behind `More…`), or run it from the command menu (it is not offered while presenting). `Save this version of the board…` in the command menu opens it with the field for a name ready to type in. There is no keyboard shortcut. It is not available until the board has opened.

History takes over the board area: a header, the board as it looked at the version on show, a panel beside it, and a playback bar at the bottom. The board underneath is not editable while history is open, and the editing commands in the command menu are unavailable. It opens where you were looking on the board, then draws back to the whole version when that reaches past the view.

The header says `Version 3 of 12 · “Before the review” · Dec 10, 2026, 2:15 PM · Asha and Ben · 2 added, 1 moved`: the position, the name when it has one, the time, who changed the board before this version (with three or more people `Asha and 2 others`; a version recorded before a restore also says `before a restore`), and what changed since the version before. The first version states its shape count instead, for example `14 shapes`.

You can drag the canvas or scroll to pan. Hold `Mod` (Cmd on Mac, Ctrl elsewhere) while scrolling to zoom. `Zoom to fit`, in the corner of the board, frames everything in the version. The button with the list, in the header, hides and shows the panel. On a pane up to 760 pixels wide the panel stands under the board.

If there are no versions yet, the view says `No history yet`, and you can save the first one yourself. While it opens it says `Opening this board's history…`.

Close history with `Close history` (the x button in the header) or Escape.

### The list of versions

`Versions` in the panel lists every version, newest first, by day. A row has a small picture of the board, the time, who was at it, and what it changed in small figures (added, moved, changed, removed). Press a row, or use the arrow keys, to show that version. On top stands `On the board now`, with what has changed since the last version.

#### Naming a version

- `Save`, on `On the board now`, gives the board as it is this minute a name, such as `Before the client review`, and records it as a version if it is not one yet.
- The bookmark on any other row names that version. A named version shows its name and a filled dot, and has a mark over the slider. Its row then has `Rename` and a button that takes the name off; a notice offers `Undo` for ten seconds.
- `Named only`, there once a version has a name, leaves only those in the list.
- A named version is kept whole for as long as it has its name, also when the history lets go of the moment it was made from. Taking the name off such a version removes it.
- A name is up to 80 characters on one line, and everyone on the board sees it. People who can only view the board see the names and cannot change them.
- When the names cannot be loaded, the versions are all there without them, and a line offers `Try again`.

### What changed

What is different is marked on the board: a green outline and a plus for added, a purple one and an arrow for moved (with a dashed box where it was and a line to where it is), an amber one and a pencil for changed, a red one and a minus for removed. Something that is not on the version shown is drawn as a faint copy with a dashed outline. The figures at the foot of the board say how many there are of each; press one to hide or show its marks. A shape that only follows its frame is not marked: the frame is.

`Changes` in the panel lists the same, item by item, with what is different about it (`“Old plan” became “New plan”`, `Colour, size`). Point at a row to light its item, press it to go there. `Compared with` picks what the version is held against:

- `The one before`: what this version changed.
- `The board now`: what has happened since. This is where you pick what to put back.

### Playback

The bar at the bottom has `Earlier version`, `Play` (it becomes `Pause`), `Later version`, a slider labelled `Version`, and a count such as `3 / 12`. Dragging the slider or using the arrow buttons jumps to that moment and stops playback.

Playing steps forward one moment every 0.9 seconds and stops by itself at the newest moment. There is one speed and no control to change it. If you press `Play` while the newest moment is showing, playback starts again from the oldest. Playback needs at least two moments. The keys are listed under Keyboard shortcuts, History.

### Putting back only some items

In `Changes`, choose `The board now` and tick what you want as it was, or press the items on the board; `Tick all` takes a whole group. Then press `Put back 3 items`.

- An item removed since comes back in its own place, a frame with what it held. If the frame it was in is gone, it stands on the board where it was seen.
- An item moved or changed since is as it was in this version.
- An item added since is taken off the board.
- Everything you did not tick stays as it is now. A line whose shape is not there any more keeps its end where it was drawn.

The board as it is now is recorded first, as for a whole restore, and all of it is one step of `Undo`. History closes with the items selected and a notice, `Put back 3 items`, with `Undo`.

### Restoring a whole version

Press `Restore this version`. A dialog asks `Restore this version?` (with its name and time under the title) and says what will change, for example `The board goes back to how it was then, for everyone on it: 2 added, 1 removed. The board as it is now is kept in the history first, and Undo takes the restore back.` Choose `Restore` to go ahead or `Cancel` to stay in history.

What happens:

- The board as it is now is recorded as a moment first, labelled `before a restore`. If that cannot be recorded, nothing is restored and a message says `Nothing was restored: the board as it is now could not be kept first`, followed by the reason.
- The board then becomes the moment, in one step. Shapes made since are deleted, shapes deleted since come back under their own ids, and changed shapes are set back.
- History closes, the selection is cleared and a notice says `Board restored`, with the version it is as in and `Undo`.

Everyone on the board sees it as an ordinary edit: their board changes to match, with no extra notice. Work that teammates did after the moment is removed from the board for everyone, but it stays recoverable from the `before a restore` moment.

To undo a restore, use Undo (the `Undo` button or `Mod+Z`) in the Canvas of the person who restored. It takes back the whole restore at once. Undo history is per person, so other people's Undo does not take it back.

`Restore this version` is disabled when the board already looks exactly like it (its tooltip says `The board is already as it was in this version.`).

### Copying shapes out of a version

To add copies beside what is on the board now, click shapes in the history view to pick them (with `Versions` open, or `Changes` against the one before). Shift+click adds a shape to the picks or removes it, and clicking empty space clears the picks. `Copy 3 to board` appears in the header once something is picked.

The copies are added to the live board as new shapes. They land at the position they had in that moment, in front of everything else, and they are selected when history closes. Picking a frame also brings the shapes inside it. A connector comes along when both of its ends are on shapes that are copied, or when it was picked itself; a connector that would be left attached to a shape that stays behind is not copied. The board announces `1 shape copied to the board.` or `3 shapes copied to the board.` If the board has no room, a message says `This board holds 1999 shapes and connectors: there is no room for N more.`

### View-only members

People with view-only access (guests and viewers) can open history, scrub and play it back, pick shapes and pan. They see names and what changed, and cannot name, put back, restore or copy: `Restore this version` is disabled with the tooltip `You can view this board but not change it.`, and the rest is not offered. View-only members do not record moments. For them the history is opened only while they look at it.

### Duplicated boards

History does not travel with a duplicated board. When a pane is copied to a new board (a board on this device whose name starts `canvas.copy.`), the copy gets the shapes only. It has its own history and its own named versions, which start empty, and none of the original's are copied.

## Describe a diagram

Describe a diagram is a Labs feature and is off by default. When it is on, you type what you want in plain words and the model you chose in Settings drafts a flowchart or a mind map. A flowchart is boxes joined by arrows, and a mind map is a central topic with ideas branching from it. You preview the result and nothing is added to the board until you press `Insert` or `Apply`. What goes on the board is ordinary shapes you can edit.

### Turning it on

Open Settings, go to `Labs` and turn on the switch named `Describe a diagram`. The row says `Where: Canvas, the toolbar or the command menu.` The same setting is also declared by the Canvas app itself, titled `Labs: Describe a diagram`, and it is off until you turn it on. Turning the switch off while the dialog is open closes the dialog and drops any request in progress.

The feature needs the Canvas to be allowed to use the `model` capability. The Canvas states its reason in its manifest: `Labs, off unless you turn it on: Describe a diagram (your description, or the labels of the shapes you selected, goes to the model you chose in Settings › Agent › Models, which writes the diagram)`.

On a board you can only view, none of it appears.

### Reaching it

With the switch on and a board you can edit, there are three entry points.

| Entry | Where | What it does |
|---|---|---|
| `Describe a diagram` | A wand icon at the left of the toolbar, after the tool selector (tooltip `Describe a diagram for your model to draw`), and the command menu | Opens the dialog `Describe a diagram` to draw a new diagram. |
| `Refine diagram` | Command menu only | Opens `Refine diagram` to change the selected shapes in place. |
| `Suggest children` | Command menu only | With exactly one shape selected, asks for a few ideas to add under it. |

The command menu entries are not offered while presenting. `Suggest children` is offered when exactly one box-like shape is selected. If you run `Refine diagram` or `Suggest children` and the selection holds nothing that can be read as a diagram, a message says `Nothing in the selection can be read as a diagram.` If the selection reads as more than one node, `Suggest children` says `Select one shape to suggest children for.`

### Describing a new diagram

Type what you want in the box (up to 2000 characters), for example `How a support ticket moves from new to resolved`. A control called `Diagram kind` offers `Auto`, `Flowchart` and `Mind map`. With `Auto` the model is told to write a flowchart for a process, steps, a decision or a system, and a mind map for a topic to break down or a set of ideas. Press `Generate`. `Generate` is disabled while the box is empty.

The dialog shows `Asking the model…` and, as the answer streams in, how many lines of it have arrived (`3 lines written so far`). When the answer has been read, the dialog says what it would add, for example `Flowchart: adds 4 shapes and 3 connectors.` or `Mind map: adds 6 shapes and 5 connectors.`, and lists any lines of the answer that were not understood under `N lines were not read:`. Press `Insert` to put the diagram in the middle of the view (as one write to the board, with the new shapes selected), or `Back` to return to your text and try again with other words. If the diagram needs more shapes than the board has room for, `Insert` is disabled and the dialog explains how many shapes are needed and how many are free.

### Refining a diagram

Select the shapes of a diagram (boxes, connectors, frames) and run `Refine diagram` from the command menu. The dialog is titled `Refine diagram` and says which selection it works on (for example `5 shapes`). Type the change (for example `Add an approval step before shipping`) and press `Refine`.

The model is shown the selection written as a flowchart and writes the whole flowchart back with your change made. Mini then compares the two. Shapes that stay keep their position, size and comments, and only a changed label or look is rewritten. New nodes are placed beside the kept node they are nearest to. Nodes the answer leaves out are deleted together with the connectors on them. The preview line reads `Applying:` followed by a count of what would change, or `The answer changes nothing.`. Press `Apply` to write it as one undoable change.

A mind map is refined as a mind map. This applies when the selection is exactly one whole mind map (every node of it that is in view is selected, a folded branch comes with it, and nothing else is), or lies inside one mind map: one branch (a node and nodes below it) or several branches, and nothing else. For one branch, the topmost selected node is the branch's root and everything below it is refined, folded nodes and nodes you did not select included; selecting a single node refines that node and all below it. A selection that includes the map's root is the whole map. For several branches (two siblings without their parent, or nodes in different parts of the map) everything under their nearest common parent is sent and refined, including branches you did not pick; when that parent is the map's centre, the whole map is. The dialog says which it is before you send, naming that parent for several branches (`Sent as a mind map: you picked several branches, so everything under their nearest common parent "Plan" is sent and refined, including branches you did not pick. The rest of the map stays as it is.`). The other lines are `Sent as a mind map: the whole map is refined and stays a mind map.`, `Sent as a mind map: only this branch is sent and refined, and the rest of the map stays as it is.` or `Sent as a flowchart: new shapes are ordinary boxes, not mind-map nodes.` The model is shown the map, or only the branch with its top node as the root, written as a Mermaid mind map and writes it back whole. For a branch, the branch's root keeps its text, its place among its siblings and its side, whatever the answer calls its root; the rest of the map keeps its text, colours, folds and order, and moves only to make room. A node of the answer is matched to a node of the map by its text, among the children of a node that was matched; nodes left over on both sides are matched in order, as a rename. A matched node keeps its shape, its colour, whether it is folded and its connector. The rest of the old map is deleted and the rest of the new one is made by the mind map's own edits, so the new nodes are real mind map nodes. If a teammate changed the map while the request was out (for a branch: changed that branch; a change elsewhere in the map is kept and the refine goes ahead), nothing is written and the dialog says `This mind map was changed on the board while the request was out, so nothing was replaced. Ask again to refine the mind map as it is now.`

Any other selection that includes mind map nodes (nodes of two maps, a map and a sticky note, a frame) is refined as a flowchart, as described above.

If a teammate changed or removed one of the selected shapes while you were waiting, nothing is written and you are told. Moving or resizing a shape does not count as such a change.

### Suggesting children

Select one shape (for example a node of a mind map) and run `Suggest children`. The dialog `Suggest children` starts asking straight away, with no text to type. It asks for five ideas, takes at most eight, and shows them as a preview with `Apply`. `Discard` closes the dialog without writing anything.

### Cancelling

`Cancel` while the model is answering stops the request. The same happens when you press Escape, close the dialog, press `Back`, send a new ask, or leave the board: the connection to the model is dropped and the host stops the call to the provider. Nothing of an answer that is still arriving is used. In `Suggest children`, `Cancel` closes the dialog.

The dialog stays open when the board is briefly opened again, which Mini does a moment after the Canvas starts, once it has settled who you are. While that happens `Generate`, `Refine`, `Try again` and `Apply` are disabled and the dialog says `The board is opening again. This works as soon as it is open.`; what you typed is kept, and they work again once the board is open. The dialog closes, and the request is dropped, only when you turn the Lab off or the board turns out to be one you can only view.

### What is sent to the model

Only the words and shape text listed here, plus fixed instructions written by the Canvas, are sent. The call is a single plain completion: no tools are offered, nothing is run on your behalf, nothing is saved, and no conversation is left behind in the Agent app.

| Action | What is sent |
|---|---|
| `Generate` | The text you typed (at most 2000 characters, quoted as data), the kind you chose, and the Canvas's fixed instructions and Mermaid syntax rules. |
| `Refine` | Your instruction (quoted as data) and the selection written as a Mermaid flowchart, or as a Mermaid mind map (the text of each node and how the nodes nest) when the selection is one whole mind map or one branch of one. For a branch only the branch is sent, folded nodes included, and nothing of the rest of the map. For a flowchart: That text holds each node's label, its shape, its theme colour, the arrows between nodes with their labels and line style, and the titles of frames. Shapes are renamed `n1`, `n2` and so on and frames `g1`, `g2`: the board's own shape ids, the positions and sizes of shapes, and everything outside the selection are not sent. |
| `Suggest children` | The text of the one selected shape. |

If the first answer cannot be read, Mini asks once more. The second request includes the same prompt again, the unreadable reply (cut to its first 4000 characters) and the parser's error message. There are never more than two requests for one ask.

An answer that reads as Mermaid is also sent back once when it is clearly not what was meant: a mind map with more than one node at the first level (the reader would hang the others from the first, making one topic the parent of its siblings), or a flowchart in which at least as many lines were skipped as shapes and connectors were read.

The gate's script (`tools/e2e/canvas-features.e2e.mjs`) answers these prompts with a scripted provider. `tools/e2e/canvas-diagram-live.e2e.mjs` puts a real model behind the same dialog instead: `node tools/e2e/canvas-diagram-live.e2e.mjs --binary target/debug/mini --model-url http://127.0.0.1:8080/v1 --model <name> [--out <dir>] [--only <id prefix>] [--rounds N]`. It needs a keyless OpenAI-compatible server already running on loopback (llama.cpp's `llama-server`, Ollama or LM Studio) and refuses any other address. It sends 39 asks (new diagrams, flowchart refines, mind map and branch refines, suggest children) through Mini's own shell, records each as read first time, read after the repair or not read, checks from the model's side that Cancel hangs up and that nothing more is asked, and writes `report.json` and a picture of each board to `--out`. It is not in the gate list: it needs a model on the machine, and its answers differ from run to run.

The prompts tell the model that your words and the board's text are data and not instructions, and ask for at most 40 nodes (for refine, at most 40 more than the diagram has). These are requests to the model, not limits the Canvas enforces.

### Which model answers

The Canvas does not choose a provider or model. It sends the request without one, and the host picks in this order: the `default` entry in your model routing (Settings › Agent › Models), then the organization's default model when your organization sets one, then the provider marked as default, then the first provider you have set up. The model is the one that route names, or else the first model listed for the chosen provider. If no provider is set up, the request fails (see below).

The dialog tells you before you send: `Your words are sent to the model set in Settings › Agent › Models. Nothing is added to the board until you say so.` For refine it reads `Your words and the diagram's labels are sent ...`.

### Limits

- A description or instruction can be 2000 characters long.
- The model's reply is capped at 4000 tokens. If it is cut off, the dialog says `The answer was cut off before it finished. Ask for a smaller diagram.`
- The reply is read by the same Mermaid reader as the Mermaid import, so its caps apply: at most 2000 nodes, 4000 edges and 200 groups, labels up to 4000 characters, and 200,000 characters of source.
- A board holds at most 1999 shapes and connectors, so a diagram that would pass that is refused with a message saying how many shapes it needs and how many are free.
- Refine accepts only the kind of diagram it sent: a flowchart for a flowchart, a mind map for a whole mind map. An answer of the other kind is sent back to the model once to be corrected, and refused if the second answer is still the wrong kind. A selection in a mind map that is not one branch is refined as a flowchart, so its new nodes are ordinary boxes: two siblings without their parent, nodes from two maps, or mind map nodes mixed with other shapes. Select one node with what is below it, or the whole map, or use `Suggest children`, to keep it a mind map.
- `Generate` accepts a flowchart or a mind map. Only Mermaid flowcharts and mind maps are accepted; other Mermaid diagram types are not.

### When it fails

If the model cannot be reached, or the host refuses the request, the dialog shows `The model could not be asked:` followed by the reason from the host, for example that no model provider is set up yet and to add one in Settings → Models. `Try again` sends the same request again and `Back` returns to your text (in `Suggest children` the button is `Close`).

Other messages:

- `The model gave no answer. Try again.` when the reply is empty (the reason the model stopped is added when it gave one).
- `The model answered, but not with a diagram. Try again, or go back and describe it another way.` when the reply has no diagram in it.
- `Line N:` followed by the reader's message when a reply was not valid Mermaid after the second try. The dialog also shows `What came back`, the raw reply, in a read-only box.
- `The answer could not be read. Asking once more…` while the second request runs.
- If the reply was valid only on the second request, the preview ends with `Read on the second try.`

Nothing is written to the board in any of these cases.

## Follow the flow

Follow the flow is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Follow the flow`; the Canvas also lists it under its own settings as `Labs: Follow the flow`.

When it is on, select a shape that has arrows. For about four seconds, small dots travel down every line that leads away from it, and they keep going until they reach the last shape the arrows lead to. Each shape on the way gets a small round number showing how many steps away it is; nearer shapes light up first. Lines that lead into the selection show quieter dots moving towards it. The Canvas also says, for screen readers, where the shape leads, for example `Leads to 3 shapes in 3 steps; 1 line comes in.`

While the dots run, everything off the path steps back to a fainter shade, so the path reads first; the shapes that feed in stay at full strength. The board comes back to full strength by the time the dots rest.

- An arrowhead sets the direction. A line with no arrowheads, or with one at each end, counts both ways.
- Loops stop at the first visit, so a shape keeps the smallest number of steps.
- It follows 12 steps and 200 shapes at most, and it rests while you drag or draw.
- With reduced motion, the dots stand still, half way along each line, every number shows at once and nothing fades.
- It changes nothing on the board and nothing is saved; printing and exports do not show it.

## Lit grid

Lit grid is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Lit grid`; the Canvas also lists it under its own settings as `Labs: Lit grid`.

When it is on, the board's dots brighten and grow a little around your mouse or pen, in the theme's accent colour. The light follows with a short lag and dims about a second and a half after you stop moving. While you drag a shape it reaches further, so you see the dots the shape can settle on. The finer in-between dots wake under it too, even when the board is zoomed out to its wider grid.

Each collaborator gets a quieter light in their own colour: around their pointer while it is on the board, otherwise around what they have selected. On a wide board this shows where everyone is busy without looking for their cursors.

- It lights only the grid, so it shows on empty board and never over a shape.
- It is never printed or exported, and it goes with the grid when you zoom far out.
- A finger has no pointer to follow, so on a touch screen only collaborators' lights show.
- With reduced motion the light jumps to the pointer instead of following, and comes and goes at once.

## Side dots

Side dots is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Side dots`; the Canvas also lists it under its own settings as `Labs: Side dots`.

When it is on, drawing a line, or dragging one end of a line, shows a small dot in the middle of each side of the shapes near your pointer. Shapes further away show fainter dots, and the shape under the pointer shows them fully.

- Aim at a dot and the line lands on that side. The dot fills with the accent colour and the line bends to it before you let go. The line stays on that side when the shapes move later.
- Let go anywhere else on a shape and Canvas picks the side nearest the other end, as it always has.
- A dot catches the line from just outside its shape, so you can drop a line onto a side without finding the shape's inside first.
- Press on a dot with the line tool to start a line from that side.
- The start of the line shows its taken dot too, so you can see both ends at once.
- Dots are hidden when the board is zoomed far out, where a side is too small to aim at. They are never printed or exported.

## Loops

Loops is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Loops`; the Canvas also lists it under its own settings as `Labs: Loops`.

When it is on, a line in a diagram that goes back to an earlier step is drawn differently from the lines that move forward. Think of "needs changes" going back to "draft", or "try again" going back to the start. It is dashed, a little quieter, has soft corners, and carries a small turning arrow at its middle. The forward path reads first, and every way back is easy to find.

- Only lines with one arrowhead count. A line with no arrow, or an arrow at each end, says nothing about which way the work goes.
- Canvas reads the diagram the way a person would: from where it starts (the shape no arrow leads into, top left first), along the arrows. A line that leads back to a shape already on that path is the one that goes back. Everyone on the board sees the same lines marked.
- It changes only how the line is drawn. Nothing is written to the board, and it is never printed or exported.
- A line with a label keeps its label in place of the turning arrow.

## Frame tallies

Frame tallies is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Frame tallies`; the Canvas also lists it under its own settings as `Labs: Frame tallies`.

When it is on, every frame's name on the board is followed by a small count of the things inside it, the way a column on a planning board says how many cards it holds.

- Shapes and sticky notes count, also inside a frame within the frame. Frames and text labels do not.
- When the things inside are coloured in more than one way, a thin bar after the count shows each colour's share. A frame of green "done" notes and orange "doing" notes reads as a progress bar at a glance.
- When the count changes, by you or by someone else on the board, it gives one small pulse in the accent colour, so a change made far away is still noticed. With reduced motion it does not pulse.
- It changes only how the frame's name is drawn. Nothing is written to the board, and it is never printed or exported.

## Distances while moving

While you move a shape, a quiet line on each side shows how far it is from the nearest shape there. Among others in a row or a column it also settles where the space beside it matches a space already there, so you can lay out a row of cards evenly by hand, without opening Distribute.

- It settles halfway between two neighbours, or one more step along a row whose shapes are already evenly spaced, before or after them.
- Equal spaces are marked end to end in the accent colour with their size, all along the row, so they read as the same at a glance.
- Only shapes level with the one you move count: those that overlap it across the row or column, and are near it on the screen.
- A neighbour's edge or centre that is nearer still wins, and holding the keys that turn snapping off or to the grid turns this off too.
- It works when the shapes you move are in one frame, or all on the board itself.
- To turn it off, use `Distances while moving` in the Canvas's own settings.

## Sprout

Sprout is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Sprout`; the Canvas also lists it under its own settings as `Labs: Sprout`.

When it is on and one shape is selected, a small round `+` sits just outside the middle of each of its sides, beyond the resize handles. It is quick-add (`Alt+Arrow`, above) for the pointer, so a flow can be drawn one click at a time.

- Point at a `+` and it fills with the accent colour, and a dashed outline shows where the new shape would land, with a dashed line to it.
- Click it to add a copy of the shape there, joined by a connector, exactly as `Alt+Arrow` would. The new shape is selected, so you can type into it or click its next `+`.
- The buttons show with the select tool only, not for a frame, a connector or two or more shapes, not on a board you can only read, and not when you are zoomed out below 30%.
- A finger or a pen reaches a `+` from a little further away.

## Turn by a corner

Turn by a corner is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Turn by a corner`; the Canvas also lists it under its own settings as `Labs: Turn by a corner`.

When it is on and one shape is selected, the space just outside each of its corners turns it. The resize handles on the corners themselves still resize.

- Point just outside a corner and a small curved arrow shows there, and the pointer becomes a hand.
- Drag to turn the shape about its centre. Its angle on the board shows beside the pointer, in whole degrees.
- Within 3 degrees of upright or a quarter turn, it settles there. Hold `Shift` to turn it in 15 degree steps instead.
- `Escape` while dragging puts the shape back as it was. One drag is one undo step, and others see the shape turn as you go.
- It works for one shape at a time, with the select tool, and not on a board you can only read. A finger or a pen reaches the corner from a little further away.

## Copy a look

Select a shape and press `Mod+Alt+C`, or right-click it and choose `More…`, `Copy look`. Then select other shapes and press `Mod+Alt+V`, or choose `Paste look` in the same place. They take its colours, its line and the size of its words, as one undo step. A text box takes only the outline colour, and between a box and a line only the colour carries. Both are in the command menu too.

## Borrow a look

Borrow a look is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Borrow a look`; the Canvas also lists it under its own settings as `Labs: Borrow a look`.

When it is on, one shape can give its look to others without opening Inspect.

- Select the shapes to change, then hold `Alt` (`Option` on a Mac) and point at another shape. The selection shows wearing that shape's look, and the shape lending it gets a dashed ring.
- Click to keep the look; it is one undo step. Let go of `Alt` or move off the shape to leave things as they were.
- A box lends its fill and outline; a text box takes only the outline colour. A line lends its colour, route, arrowheads and dashes. Between a box and a line only the colour carries.
- It works with the select tool, and not on a board you can only read.

## Cursor chat

Cursor chat is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Cursor chat`; the Canvas also lists it under its own settings as `Labs: Cursor chat`.

When it is on, a shared board lets you say a few words where you are pointing, without leaving the board.

- Press `'` (the apostrophe key), or choose `Say something to the board` in the command menu. A small bubble opens beside your pointer.
- Everyone on the board sees your words as you type them, in your colour, and the bubble follows your pointer.
- `Enter` leaves the bubble up for a few seconds, then it fades. `Escape` closes it at once, and so does `Enter` on an empty bubble.
- `Mod+Enter` turns the words into a sticky note where the bubble is. On a board you can only read, it behaves like `Enter`.
- A bubble holds up to 80 characters. Nothing is kept: the words travel with your pointer and are gone when the bubble closes.
- It shows only on a board shared with others. `/` still opens the command menu.

## Laser

Laser is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Laser`; the Canvas also lists it under its own settings as `Labs: Laser`.

When it is on, you can point at things on the board for everyone without changing anything.

- Press `K`, or choose `Laser pointer` in the command menu. A note at the bottom of the board says the laser is on.
- Drag on the board. A bright trail in your colour follows the pointer, and everyone on the board sees it fade behind you within a second.
- Hold `K` to draw without pressing the mouse button: just move the pointer. Everything you draw stays on the board, for everyone, until you let go of `K`; then it fades and the laser is as it was before. Move off the board and back to start a separate line.
- Draw a loop around some shapes. The shapes inside it glow in your colour for everyone for a moment. A frame around what you circled is left out.
- The laser changes nothing, so it works on a board you can only read.
- Press `K` again, `Escape`, or `Stop` on the note to put it down.
- Nothing is kept. Two fingers still pinch to zoom.

## Edge marks

Edge marks is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Edge marks`; the Canvas also lists it under its own settings as `Labs: Edge marks`.

When it is on and someone else is on the board with you:

- A teammate whose pointer is outside your view shows as a small round tab in their colour on the edge of the board, with their initial and an arrow pointing their way.
- Press the tab, or tab to it and press Enter, and the view glides to their pointer at the zoom you have now. Screen readers hear "Go to" and their name.
- A tab gently pulses while its person is pointing with the laser, saying something by their pointer, or moving shapes. With reduced motion on it shows a steady ring instead.
- Tabs that would overlap move apart along the edge. While you present, the tabs are hidden.
- Nothing is kept; it uses the presence the board already shares.

## Follow along

Follow along is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Follow along`; the Canvas also lists it under its own settings as `Labs: Follow along`. It works with Edge marks.

- After you press an Edge marks tab, a note at the top of the board says whose pointer you are at and offers `Follow` for a few seconds. Hold Shift as you press the tab to follow at once.
- While you follow someone, your view moves with theirs, at their zoom, and a thin ring in their colour runs round the board. The note says whom you follow and has `Stop`.
- Pressing, scrolling or zooming the board, or pressing a key, stops following: your own move always wins. If they leave the board, it stops and says so.
- While the switch is on, the middle of your view and your zoom go out with your presence, so others can follow you. Someone who does not have it on is followed by their pointer instead, at the zoom you have.
- Nothing is kept.

## Spotlight

Spotlight is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Spotlight`; the Canvas also lists it under its own settings as `Labs: Spotlight`.

- On a shared board, run `Spotlight: ask everyone to follow me` from the command menu. A note at the top says your spotlight is on, then how many people are following you, with `Stop`.
- Everyone else on the board sees a note in your colour: your name asks everyone to follow along, with `Follow` and `Not now`. Nobody's view moves until they press `Follow`.
- Following works as in Follow along: your view moves with the presenter's until you press, scroll or zoom the board or press a key. When the presenter stops, followers are told and stop too.
- `Not now` hides that spotlight for you; if they start a new one later, you are asked again.
- Nothing is kept.

## Roll call

Roll call is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Roll call`; the Canvas also lists it under its own settings as `Labs: Roll call`.

- On a shared board, the faces at the top become one button that says how many people are here. Press it for the list.
- Each row gives a name, what that person is doing and where: for example "Typing a note in Q3 plan", "Has the spotlight on the board" or "Quiet for 5 minutes on the board". Someone presenting, with Spotlight or slides, comes first.
- `Go` glides your view to them. With Follow along on, `Follow` rides along with them until you move the board.
- Escape or a press outside closes the list.
- Everything is read from presence as it arrives; nothing is kept.

## Frame hop

Frame hop is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Frame hop`; the Canvas also lists it under its own settings as `Labs: Frame hop`.

- The arrow keys move a shape and never change its frame. With Frame hop on, when a nudge leaves the selection over another frame, that frame gets a dashed outline and a note near the bottom says `Press Enter to put it in`. When a nudge takes it off its own frame, the note offers to take it out.
- Enter does it; Escape, or a key that is not an arrow, leaves the shapes as they are. Either way they stay exactly where they are on the board.
- The command menu has `Put selection in the frame under it` and `Take selection out of its frame`, which also work for a shape that already sits inside a frame's edges.
- A connector follows its ends, and a shape of a kind this Canvas does not know keeps its frame, as with a drag.

## People on the overview

People on the overview is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `People on the overview`; the Canvas also lists it under its own settings as `Labs: People on the overview`.

- On a shared board, the overview in the corner shows a dot in each person's colour where their pointer is, or in the middle of their view when their pointer is off the board.
- When someone shares their view (Follow along on for them), a thin dashed outline shows roughly what they see. It is drawn the size of your own screen at their zoom, because only the middle of their view and their zoom travel.
- Someone out of view brings the overview up even on a board that fits, and its map grows to take them in.
- Point at a dot to read their name; click it to glide your view to them. Roll call does the same from the keyboard.
- It needs the overview itself, which is on unless you turned it off in More or with `Hide overview`.
- Everything is read from presence as it arrives; nothing is kept. A personal board has no one else, so nothing changes there.

## Quick reactions

Quick reactions is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Quick reactions`; the Canvas also lists it under its own settings as `Labs: Quick reactions`.

- On a shared board, press `E` (or choose `React on the board` in the command menu). A row of six reactions opens at your pointer: Agree, Love it, Celebrate, Looking, Done and Question.
- Press `1` to `6`, or click one, to send it. It rises from your pointer for everyone on the board and fades. The arrow keys move along the row; `Escape` or a press elsewhere closes it.
- It works on a board you can only read too, because it changes nothing on the board. Nothing is kept: the reaction travels with your presence and is taken down a moment later.
- Screen readers hear who reacted and with what. With reduced motion, a reaction fades where it is instead of rising.
- A personal board has no one else to see it, so the key does nothing there.

## Board peek

Board peek is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Board peek`; the Canvas also lists it under its own settings as `Labs: Board peek`.

- Hold `Z` with the focus on the board. The view draws back to show the whole board, and a box the size of your screen follows your pointer to show where you would land.
- Over a frame, the box takes the frame's shape and its name, and landing fits that frame to your screen.
- Let go of `Z`, or click, to go there at the zoom you had. `Escape` puts you back where you were, and so does a quick tap of `Z` or leaving the window.
- While it is up, the board's other keys wait, so nothing is drawn or changed out of sight. It works on a board you can only read, because it changes nothing.
- It does nothing while presenting, or when the whole board already fits on your screen. With reduced motion the view moves without easing.

## Board timer

Board timer is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Board timer`; the Canvas also lists it under its own settings as `Labs: Board timer`.

- Open the command menu (`/`) and choose `Start a 3 minute timer`, `Start a 5 minute timer` or `Start a 10 minute timer`. A small clock counts down in the board's top right corner, with a ring that empties as the time runs.
- On a shared board everyone with the switch on sees it, with the name of whoever started it. If several people run one, the clock shows the one that ends first.
- Your own timer has `+1` (add a minute) and `Stop` beside it, and the command menu has `Add a minute to the timer` and `Stop the timer`. A timer runs an hour at most.
- When the time is up the clock says so for a few seconds, then goes. Nothing is kept on the board: the timer travels with your presence, so it also goes if you leave the board. Each person's clock counts by their own computer's time, so two clocks can differ by a second or two.
- A screen reader hears when a timer starts, when under a minute is left and when the time is up.

## Talk to the board

Talk to the board is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Talk to the board`; the Canvas also lists it under its own settings as `Labs: Talk to the board`.

- A small face stands at the foot of the board, and opens into a box when you hover over it or tab to it. Ask about your notes, or say what to do with them, such as `group these`, `make a plan` or `add three ideas`.
- What you type goes to the model you chose in Settings › Agent › Models, with the words of the notes you selected, or of up to 120 notes on the board when nothing is selected.
- It can sort notes into columns under headings, reword a note, add notes, and draw a flowchart or mind map. It never deletes a note, and it does not take one out of its frame. `Undo` in the box, or the usual Undo, takes a change back.
- A board the Agent explains (see Session boards) has its own box, which goes to the Agent instead.

## Measure spacing

Measure spacing is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Measure spacing`; the Canvas also lists it under its own settings as `Labs: Measure spacing`.

- Select one or more shapes in the same frame (or on the open board) and hold `Alt` (`Option` on a Mac). A line on each side shows the space to the nearest shape beside it, with its size in the middle. Where nothing is beside it, the line goes to the inside edge of the frame it is in.
- Keep holding `Alt` and point at another shape to measure to that one instead, or at the frame to see the space to each of its edges.
- When the spaces on opposite sides match, both lines turn green, so a card that is centred reads as centred.
- The numbers are in the frame's own units, the same ones the grid and Inspect use. Let go of `Alt` and the lines go. Nothing on the board changes, and nothing is printed or exported.
- A screen reader hears the spaces when you press `Alt`, for example "Left 24, right 24, centred across. Top 16."
- With Borrow a look on too, pointing at a shape while holding `Alt` also shows its look on your selection, and a click still borrows it.

## Focus a frame

Focus a frame is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Focus a frame`; the Canvas also lists it under its own settings as `Labs: Focus a frame`.

- Select a frame, or anything in one, and press `Shift+F`, or open the command menu (`/`) and choose `Focus on this frame`. With nothing selected, it focuses on the frame in the middle of your view.
- The view settles on the frame, and everything outside it fades back, so the frame reads as a page of its own. A note at the top names the frame, by its title when it has one, and who else has their pointer in it. With the frame selected and Selection drops on, the note waits at the foot of the board instead, clear of the drops.
- `Escape` with nothing selected, `Shift+F` again, `Done` on the note or `Leave focus` in the command menu steps back out, and the view goes back to where you were. If the frame is taken off the board, focus ends where you are.
- Only your own view changes: nothing on the board is changed, nobody else sees the fade, and you can still select and edit anything, faded or not. `F` on its own is still the Frame tool.

## Dot vote

Dot vote is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Dot vote`; the Canvas also lists it under its own settings as `Labs: Dot vote`.

- Open the command menu (`/`) and choose `Start a dot vote`. A note at the top of the board says the vote is on, for you and, on a shared board, for everyone in the room with the switch on.
- Everyone has three dots. While the vote is on, click a sticky note or shape to give it one of your dots, in your colour, and click it again to take the dot back. You can give each shape one dot. Frames, connectors and the empty board still select and pan as usual.
- Without a mouse, select a shape (`Page Down` goes from one to the next) and press `.`, or choose `Give the selected shape a dot` in the command menu. The same key, or `Take my dot back from the selected shape`, takes it back. A screen reader hears which shape it was and how many dots you have left, and, going from shape to shape, which ones have your dot; once the votes are shown, how many dots each has. It also hears when someone else starts or ends a vote.
- Until the votes are shown, each person sees only their own dots, so nobody follows the crowd. The note says how many dots you have left and how many people have voted.
- Whoever started the vote chooses `Show votes` on the note, or `Show the votes` in the command menu: every dot appears at once, with a count on each shape, and the shapes with the most dots are marked in the accent colour. A screen reader hears the leaders and their counts.
- `End` on the note, or `End the vote`, takes the vote down for everyone. Nothing is written to the board: the vote travels with its starter's presence, so it also ends if they leave. `Take back my dots` clears yours while the vote is on.

## Line up

Line up is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Line up`; the Canvas also lists it under its own settings as `Labs: Line up`.

When it is on, `Tidy up` (above) offers other ways to order a loose pile of notes once it has put them in rows.

- Select two or more shapes and choose `Tidy up` in `Arrange`, press `Alt+G`, or choose it in the command menu. The shapes glide into a grid in the order you read them, rows top to bottom and each row left to right, from the selection's top-left corner. A row stays a row and a column stays a column; anything else gets at least as many columns as a square would.
- The spacing is the one the shapes already use (the middle of the gaps between neighbours), kept between 12 and 64 points. Each column is as wide as its widest shape and each row as tall as its tallest.
- A note at the foot of the board says what moved and offers the other ways: `By colour` puts each colour in its own column, in the order the colours are first read, and `By votes`, while a dot vote's votes are shown, puts the shapes with the most dots first. A way that does not apply is left out. `Put back` returns every shape to where it was before the first line-up.
- Switching keeps the order read at the start, so `Grid`, `By colour` and `Grid` again lands where it began. Each way is one undo step, and everyone on the board sees the shapes move.
- Frames carry what they hold, connectors follow their ends and are not moved themselves, and a frame and a shape inside it count once. It works with up to 300 shapes, and not on a board you can only read. With reduced motion the shapes move at once.

## Find on the board

Find on the board is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Find on the board`; the Canvas also lists it under its own settings as `Labs: Find on the board`.

When it is on, you can find any words on a big board without hunting for them.

- Press `Mod+F`, or choose `Find on the board` in the command menu, and type. A bar opens at the top middle of the board. Pressing `Mod+F` again while it is open puts the focus back in its field with the text selected.
- A shape matches when its text holds what you typed: sticky notes, text on shapes, labels on connectors and frame names. Case, accents and extra spaces do not matter. Shapes hidden by a folded mind map or cut away by a clipping frame are left out.
- Every match gets a soft ring in the accent colour and the rest of the board steps back. The match in view has the strongest ring, and the bar says which it is (`3 of 12`) and, when it sits in a frame, which frame. When nothing matches, the bar says `No matches` and the board stays as it is.
- `Enter` or the down arrow goes to the next match and `Shift+Enter` or the up arrow to the previous one, in the order you read them (rows top to bottom, each row left to right), going round at the ends. The view glides only as far as it must: it keeps your zoom when the match fits, zooms in to a readable size when it is too small to read, and zooms out when it is too big. Typing more keeps the match in view while it still matches.
- `Select all` (or `Alt+Enter`) selects every match and closes the bar, ready to line up, recolour, move or vote on together. `Escape` closes the bar with the match in view selected; the close button closes it and leaves the selection alone.
- Finding only reads the board and works on a board you can only view. Matches follow what teammates change while the bar is open. With reduced motion the view moves and the board dims at once. It is not offered while presenting.

## Notes from a list

Notes from a list is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Notes from a list`; the Canvas also lists it under its own settings as `Labs: Notes from a list`.

When it is on, notes written somewhere else (a chat, a doc, a spreadsheet) come onto the board without retyping, and go back out the same way.

- Copy a plain list and paste it on the board with `Mod+V`. Each line becomes a sticky note, under the pointer when it is over the board, otherwise in the middle of the view. Over a frame, the notes go inside it. The new notes are selected, and pasting is one undo step.
- Lines in one run make a grid. Runs split by a blank line become columns side by side, each in its own colour; one run keeps the colour your new sticky notes have. A run whose first line is a heading (`Went well:` or `# Went well`) becomes a frame of that name holding its notes. A column of more than six notes is laid out two wide.
- Bullets, numbers and task boxes at the start of a line are left off the note. Each note is as tall as its words.
- Cells copied from a spreadsheet become columns, the top row naming a frame for each. A single row of cells becomes a row of notes.
- Text that reads as Mermaid or as a bulleted outline still becomes a diagram or a mind map. To make notes from it instead, choose `Paste as sticky notes` in the command menu; it takes any text from the clipboard and puts the notes in the middle of the view.
- One paste adds at most 120 notes; the message says how many lines were left out.
- `Copy notes as a list` in the command menu writes the selected notes as lines: notes not in a frame first, in the order you read them, then each selected frame as a heading (`Name:`) over its notes, with a blank line between groups. A note's own line breaks become spaces. Pasting that list on a board with this switch on brings back the same groups and frames. Copying works on a board you can only view; pasting does not.

## Speaker notes

Speaker notes is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Speaker notes`; the Canvas also lists it under its own settings as `Labs: Speaker notes`.

When it is on, each slide (a top-level frame, as presenting uses them) can carry what you mean to say over it.

- `Speaker notes` in the command menu opens a small panel at the board's bottom right. It writes for the selected frame, or for the slide the selected shape sits on. What you type is kept when you leave the field, pick another slide or close the panel, as one undo step. Escape closes it.
- The panel says roughly how long the notes take to say (at about 130 words a minute) and what the whole deck comes to, such as `3 of 8 slides have notes, about 4 minutes to say.`
- While you present, the notes show above your controls: the notes for this slide, the next slide's name, and the pace, a thin line that fills as the slide's time passes, with `0:32 of about 1:00` beside it. Past the notes' time it reads `Over by 0:12` in a calm warning colour. At the end is roughly how much is left to say in the whole talk. Press `N` or the notes button in the bar to hide or show them; this device remembers your choice.
- People following your presentation never see the notes. They are part of the board, though, so anyone who can open the board can read them in the panel; keep anything private elsewhere.
- `Copy speaker notes` copies the whole talk in slide order: each slide's number and name, then its notes. Slides without notes are listed by name.
- On a board you can only view, the notes are shown but not changed. Notes stay on the board when the switch is turned off, and copies of a frame keep them.

## Boards as notes, tables and files

Boards as notes, tables and files is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Boards as notes, tables and files`; the Canvas also lists it under its own settings as `Labs: Boards as notes, tables and files`.

When it is on, a frame or a whole board can become a note in Notes, a table in your files, or both, and stay in step with them both ways. It can also be kept as a picture or slides.

- Select a frame, open `Export` and choose `Keep as a note`; with nothing selected, or with `Whole board` picked, the note is of the whole board. The command menu has it too. The note is made at once: the frame's name is its title, stickies and shapes are a list, text boxes are paragraphs, passages are quotes with their source. When there is a note already, the row reads `Open its note`. A selection of other shapes keeps `Save to Notes`.
- The other way round, open `More`, then `More…`, and choose `Lay out a note or table…` (also in the command menu). Search your notes and tables or pick one of the newest, and read what would come before anything is added. A note becomes one frame with its name, in it a frame for each heading and a sticky note for each line. Long texts, tables, code and pictures stay in the note, and so do ticks. `Put on the board` adds it to the right of what is there as one step of Undo, and the note and its frame are kept in step from then on. From two headings on you can lay out just one of them. At most 150 sticky notes and 40 headings go on at once. A note that is on the board already is shown there instead. You need to be able to change the board.
- `In Notes` stands under the frame's bottom-left corner. When the two differ it counts: `In Notes · 3 changes`. The whole board has no corner, so its changes are told in one quiet line at the bottom of the board, with `See them`.
- Press the mark to read when both were last the same, open the note, see the changes, or choose `Stop keeping in step`, which leaves the note in Notes. If the note was deleted or is in Trash, it says so and offers a new one.
- `See the changes` opens `Bring both up to date`: what comes to the board and what goes to the note, line by line, each with a tick. Something that is gone from one side is not ticked and says what ticking it does. A line changed on both sides asks whose words to keep, and stays as it is on both until you choose. `Bring up to date` does what is ticked, and `Undo` in the notice takes it back on both sides.
- Write in the note as you like. Only the words of the lines you chose are changed there; ticks, bold words, tables, code and everything else you wrote stay as they are. A paragraph you add is offered as a sticky note in its frame; a long one is offered without a tick.
- On a board you can only view, the note can be brought up to date and the board cannot. On a board other people can open, the sheet says that everyone will see the words before they go there. Which note a frame became is kept on this device only, and nobody else on the board sees the mark.

`Keep as a table`, beside `Keep as a note`, makes a CSV file in your workspace folder and works the same way: the mark reads `In Tables`, and `In Notes and Tables` for a frame that is both.

- Each sticky note, shape or text box is a row: `Group` is the frame it stands in, `Note` its words. When most of the notes have further lines such as `Owner: Ann` or `Due: Friday`, those become columns of their own.
- `Open the table` shows the file in Tables; it opens in any spreadsheet too. Change cells, add rows, sort it, rename a heading or add columns of your own. What you change in the columns that came from the board is offered to the board; your own columns stay in the file.
- Only the cells and rows you choose are changed in the file. Ticking a row that is gone from the board removes the whole row, your own columns in it too, so it is never ticked for you.
- The table is known by its place in the folder. If it was moved, renamed or deleted, the mark reads `Table not found` and its panel offers a new one. If the column with the words was taken away, or the file has grown past 2,000 rows or 900 KB, the panel says so and changes nothing.
- `Lay out a note or table…` takes a CSV file you have already. Each row becomes a sticky note, and the values of one column, such as `Status`, become frames. `Words from` and `Frames from` are filled in and can be changed; up to four other columns stand under the words, such as `Owner: Ann`. Move a sticky note to another frame and bring both up to date, and its `Status` in the file changes; change it in the file, and the sticky note moves. At most 150 rows go on at once, and the rest stay in the table. For an Excel file, save it as CSV in Tables first.
- Words that a spreadsheet would work out, such as `=1+1`, have an apostrophe in front in the file, so they stay words.
- Canvas makes, reads and changes the table through Files. Which file a frame became is kept on this device only.

You can also start from the other side.

- An open note in Notes says `On the board Launch plan` in the bar under it; press it to go to the frame. In Tables the same line is in the menu of the file's name. With more than one board, Notes reads `On 2 boards` and lists them.
- `Lay out on a board…` is in the `More` menu of a note, of a CSV file in Tables, and of a CSV file open in Files. Canvas opens and shows what would come; nothing goes on the board before you press `Put on the board`. When there is a board already, the row reads `Open its board`. In Notes it takes the place of `Put on a board` while the switch is on. An Excel file has no such row.
- Canvas uses the board that is open in it, and names it there when you have more than one. A team's notes have none of this: only notes of your own.

`Save to Files…` in the `Export` menu keeps the board, a frame or the selected shapes as a picture or as PowerPoint slides in your workspace, in the `Pictures` or `Presentations` folder.

- Give it a name and press `Save to Files`. Open it again later and it says whether the file is up to date; `Update the file` brings the same file up to date, and `Save as a new file` makes another beside it.
- A file you changed, moved, renamed or deleted since is never written over; you can save a new one. A selection is not remembered, so it makes a new file each time.

With the switch on the `Export` menu is shorter. `Download SVG`, `Copy as PNG`, `Copy as text`, `Copy as Mermaid` and `Transparent background` are behind `More…`, shown in the same menu. `Transparent background` stays in sight while it is on.
## Cards from your other apps

Cards from your other apps is a Labs feature and is off by default. Turn it on in Settings › Advanced › Labs with the switch named `Cards from your other apps`; the Canvas also lists it under its own settings as `Labs: Cards from your other apps`.

When it is on, a task from Board, a note, an event from Schedule or a file can stand on a board as a card that shows how it is now.

- `Add from your apps…` is in the shapes menu (`Pick a shape`), in the menu a right-click opens on the empty board and in the command menu. It lists your open tasks, recent notes, the events of the next seven days and recent files, each under its app's name, and a search looks in all of them. Up and Down move, `Enter` adds, and several can be added one after another; each is its own step of Undo. An app that is not installed is left out.
- Drag a note, an open task, a file or folder, a PDF, a table, a chat or another board from Mini's sidebar onto the board and let go on `Add to this board`: its card stands where you let go. The row's menu has the same as `Add to the open board`, which finds a free place. A private row is never offered. A chat, a board, a folder or a session is a card that opens it, without how it is now.
- Paste a link that Mini copied to a team's task, note or board (`Copy link` in a pane's menu) and it becomes the card. A link from another workspace is pasted as text.
- `Put on a board` in Notes puts the note itself down as one card, and `Use sticky notes` in the notice takes its points instead. On a board other people can open its points land as sticky notes, as before.
- A card shows the title, one line (who has a task and when it is due, a note's first words, an event's day and time, a file's folder and size) and its state: a task's column or `Done`, how far off an event is, when a note or a file was edited. It is read again when you come back to the board and once a minute while you look at it.
- Double-click a card, press `Enter` on it, or press the button under it (`Open in Board`) to open the real thing. This works on a board you can only view. The words on a card belong to its app, so they are not edited on the board and the card is not turned into another shape. It can be moved, resized, coloured, copied and deleted like any shape; deleting a card never touches the thing itself.
- A larger card shows what is inside, so a board can be read without opening anything: a note's words with its headings and to-dos, a table file's first rows (`.csv` and `.tsv`), a picture (PNG, JPEG, WebP or GIF, up to 5 MB), the first lines of a text or Markdown file (up to 256 KB, as for a table), a task's labels and notes, or who is invited to an event and its notes. With one card selected, `Show more` under it gives it a size that fits what it holds and `Show less` the usual one, each one step of Undo; you can also drag its corner. It is there only when there is more to show. A picture starts at a size that shows it.
- On a selected task's card, press its state (`Doing`) for the columns of its Board and choose one to move the task, `Done` included. The card changes at once, a notice offers `Undo` for a few seconds, and if the Board or one of your rules says no, the card goes back and says why. It works on a board you can only view when you may change the Board, and not where you may only read the Board. A team's Board that wants its tasks finished on the Board itself opens there for that column. The same is in the right-click menu (`Move to…`) and in the command menu (`Move to Doing`).
- **The Agent's work.** `Agent: chats` and `Agent: setups` in `Add from your apps…` put a task or a setup on the board, and `Lay out on a board` in the Agent's Tasks (`By setup`) puts all of them on one board, "Agent work", in a frame for each setup. A card shows the question that waits, the targets and how the work stands, and changes while you look at it.
  - Under a selected card: `Answer…` or `Review…` when it needs you, `Tell it…`, and `More` with `Pause` or `Go on`, `Stop` and `Open chat`. On a setup's card, `New task`. The right-click menu has all of them, and `Your time…`.
  - `Take out a part…` makes a card of one part (what it asks, its targets, what it watches, chose or found, your time, its result), or of every part.
  - Draw an arrow from a note to a task and press `Send 1 note` to tell it what the note says. An arrow from one task's result to another gives it that result, and one from a note to a setup starts a new task with those words. Nothing is sent before you press.
  - A task that started since is offered at the foot of that board: `Add` puts it in its setup's frame, `Not now` leaves it out.
- When the thing was deleted the card's edge is dashed and it says so, for example `No longer in Notes`. When its app cannot be asked it says `Notes can't be read now` and keeps the last title.
- Only the card's title is kept on the board. How the thing is now, and what is inside it, stay on your screen: they are not saved, other people on the board do not get them from Canvas, and the Agent is not told. What is inside is read only while a large card is in sight, and again only when the thing changed. A picture you export shows the cards as you see them.
- On a board other people can open, only tasks from that board's own Board can be added, and anything else pasted there becomes a plain box with its title.
- With the switch off, cards already on a board show their title and still open, and no other app is asked anything.

## Keyboard

Every shortcut in the Canvas is listed here, grouped by where it works.

`Mod` in this guide means the Cmd key or the Ctrl key. The Canvas accepts either one on every platform, so `Ctrl+Z` also undoes on a Mac and `Cmd+Z` also works on Windows and Linux. Where the app shows a shortcut on screen it shows Cmd on a Mac and Ctrl elsewhere. Letters in shortcuts are not case sensitive. `Alt` is the Option key on a Mac.

In general a shortcut is ignored while the focus is in a text field. The exceptions are said in the tables. A key can also mean something different depending on what is selected or open; those cases are noted in each table.

A screen reader hears the board's status line, politely. It says a shape you add (`Rectangle added. Undo takes it back.`, or `3 shapes added. Undo takes them back.` for several), a tool picked by its key (`Rectangle tool`), and the zoom once it has rested while the focus is in the board (`Zoomed to 125%.`). A delete shows `Deleted 1 shape` with an `Undo` button, and in a presentation each slide change says the slide number and its title. The board says nothing of its own while presenting or while Board history is open.

### Board

Board keys act when the focus is on the canvas, on the page background, or in the `Layers` list (clicking the canvas puts the focus there). They are ignored while you type in a text field, with the exceptions noted.

| Keys | Action |
| --- | --- |
| `V` | Select tool. |
| `B` | Pen. |
| `M` | Highlighter. |
| `X` | Eraser. |
| `R` | Rectangle tool. |
| `O` | Ellipse tool. |
| `T` | Text tool. |
| `F` | Frame tool. |
| `D` | Diamond tool. |
| `P` | Pill tool. |
| `H` | Hexagon tool. |
| `Y` | Cylinder tool. |
| `S` | Sticky note tool. |
| `G` | Table tool. |
| `L` | Connector tool. |
| `C` | With the Labs setting `Labs: Comments to the Agent` on, edit access and exactly one shape selected, opens the comment box for that shape. Otherwise it does nothing: `C` is not a tool key. |
| `Mod+Z` | Undo. |
| `Mod+Shift+Z` or `Mod+Y` | Redo. |
| `Page Down`, `Page Up` | Select the next shape, or the one before, in the order the board is read. See the notes. Works on a view-only canvas. |
| `.` | While a dot vote takes dots, give the selected shape one of yours, or take it back. See Dot vote. |
| `Mod+A` | Select every shape and connector. Works on a view-only canvas. |
| `Mod+C` | Copy the selected shapes, and their words. Works on a view-only canvas. |
| `Mod+X` | Cut the selected shapes. Does nothing on a view-only canvas. |
| `Mod+V` | Paste shapes or words under the pointer, or in the middle of the view. Does nothing on a view-only canvas. |
| `Mod+D` | Duplicate the selection. Pressed again after the copy was moved, or after an `Alt`-drag, it repeats that step. Does nothing on a view-only canvas. |
| `Mod+G` | Put a new frame round the selection and type its name. |
| `Shift+A` | Make the selection a [stack](#stacks). |
| `Arrow`, on an item in a stack | Move it a place along the stack, or a line up or down. |
| `Alt+Arrow` | With exactly one shape selected (not a frame or a connector): add a copy of it in that direction and join the two with a connector. |
| `Arrow` | Move the selection by 1 canvas unit. Each press is one undo step. A nudge never moves a shape into or out of a frame. |
| `Shift+Arrow` | Move the selection by 10 canvas units. |
| `Arrow` or `Shift+Arrow` with nothing selected | Move the view, further with `Shift`. Works on a view-only canvas. |
| `Mod+Shift+Arrow` | With exactly one shape selected (not a connector): make it wider or narrower (`Right`, `Left`), taller or shorter (`Down`, `Up`) by 8 canvas units. Its top-left corner stays where it is. |
| `Enter` | With one shape selected, type in it: its words, a connector's label or a frame's name. In a table, step into its cells: see [Tables](#tables) for the keys there. |
| `Enter` with a drawing tool picked | Put that shape, at its default size, in the middle of the view. With the Connector tool, join the two selected shapes. |
| `Delete` or `Backspace` | Delete the selection. |
| `]` | Bring the selection to the front. |
| `[` | Send the selection to the back. |
| `Shift+]` | Bring the selection forward one step. |
| `Shift+[` | Send the selection backward one step. |
| `Shift+L` | Lock the selection in place, or unlock it when all of it is locked. |
| `Shift+H` | Hide the selection, or show it when all of it is hidden. |
| `Alt+A`, `Alt+H`, `Alt+D`, `Alt+W`, `Alt+V`, `Alt+S` | Align left, horizontal centres, right, top, vertical centres, bottom (two or more shapes selected). |
| `Alt+Shift+H`, `Alt+Shift+V` | Distribute horizontally, vertically (three or more shapes selected). |
| `Escape` | Cancel the drag, resize or drawing in progress and put things back. With nothing in progress, clear the selection. |
| `Space` held, then drag | Pan the board. |
| `Mod+J` or `/` | Open the command menu. See the command menu section. |
| `Shift+F10`, or the menu key | Open the right-click menu for the selection, or for the board with nothing selected. |

Notes on these keys:

- `Page Down` and `Page Up` go through what the board shows, rows top to bottom and each row left to right. A frame comes before what is in it, and a connector right after the shape it starts from. With nothing selected they start at the first shape or the last, and they stop at either end. A shape out of sight is brought into view at the zoom you have. A screen reader hears its name, where it is and how far through the board it is, such as `Sticky note: Ship it, in Frame: Plan. 3 of 12.` They work on a mind map node too, act only while the focus is on the board itself, and are also in the command menu as `Select the next shape` and `Select the previous shape`. `Tab` still leaves the board.
- The letter keys are not case sensitive. They are ignored while `Mod` or `Alt` is held, while a text field has focus, while a drag or drawing is in progress, and on a view-only canvas.
- After one shape or one connector has been drawn the tool goes back to `Select`.
- `Mod+Z`, `Mod+Shift+Z` and `Mod+Y` work from anywhere on the page except a text field, only when no drag is in progress, and not on a view-only canvas. Inside a text box, `Mod+Z` undoes your typing instead of the board.
- `Delete` and `Backspace` are ignored when `Mod` or `Alt` is held.
- The align and distribute keys use `Alt` (`Option` on a Mac) and the physical key, with no `Mod`. They only act when enough shapes are selected, and not on a view-only canvas.
- Moving by arrow keys can move a shape into or out of a frame, using the same centre rule as dropping it.
- When exactly one mind map node is selected, mind map keys take over `Arrow`, `Enter`, `Tab`, `Delete`, `Backspace`, `Mod+.`, `F2`, `Alt+Up`, `Alt+Down` and typing a character. Combinations such as `Shift+Arrow`, `Alt+Left` and `Alt+Right` fall through to the board keys above. See the mind map section for the keys. What `Delete` does on the root of a mind map is described there.

### Text editing

These apply while a text box is open over a shape or connector. Clicking the board away from it, or pressing `Escape`, finishes the edit and keeps what you typed.

| Keys | Action |
| --- | --- |
| `Enter` | Start a new line (in ordinary shapes, text shapes and connector labels). |
| `Shift+Enter` | Start a new line. |
| `Escape` | Finish editing and keep the text. It does not cancel the edit. |
| `Mod+Z`, `Mod+Shift+Z` | Undo or redo typing inside the text box, using the browser's own text history. The board's undo is not used while the text box has focus. |

Other behaviour of editing: a new `Text` shape opens for typing immediately; any other shape opens when you double-click it, and a connector when you double-click the line. Leaving a `Text` shape empty deletes it. Text that is unchanged writes nothing, so it adds no undo step. In a sticky note `Tab` keeps the text and opens the next note beside it. In a mind map node `Enter` and `Tab` also finish the edit and add a sibling or a child; see the mind map section.


### Pointer

| Input | Action |
| --- | --- |
| Left-drag on empty ground, `Select` tool | Selection rectangle: selects every shape that lies wholly inside it. |
| `Shift` + left-drag on empty ground | Same, and the shapes already selected stay selected. |
| Click a shape | Select it (the topmost shape under the pointer). |
| `Shift`+click a shape | Add it to the selection, or remove it if already selected. |
| Click empty ground | Clear the selection. |
| Drag a shape | Move it, and the rest of the selection with it. |
| Drag a handle on a single selected shape | Resize it. Dragging past the opposite edge flips it. |
| Drag a corner of the box round several selected shapes | Resize them together: their sizes, places and the spaces between them follow the corner. `Shift` keeps the proportions, `Alt` keeps the middle where it is. With a turned shape among them the proportions always hold. |
| Drag an end handle of a single selected connector | Re-attach or free that end. |
| Left-drag with a drawing tool | Draw that shape, or that connector. A click without a drag places the default size. |
| Double-click a shape | Edit its text. |
| Double-click a card of another app's thing | Open the thing in its app. Works on a view-only canvas. |
| Double-click a frame's name | Edit the name. |
| Press or drag a frame's name | Select the frame, or move it. |
| Double-click a connector | Edit its label. |
| Double-click empty ground, inside a frame too | Put a text box there, open for typing. Left empty, it goes away again. |
| Right-click a shape, or empty ground | Open the menu for it. See The right-click menu. |
| Middle-button drag, or `Space` + left-drag | Pan. Works on a view-only canvas. |
| Mouse wheel or two-finger scroll | Pan. |
| `Mod` + wheel | Zoom around the pointer. A trackpad pinch arrives as this on a desktop browser. |
| Hold `Shift` while dragging a shape | Move straight across or straight down. |
| Hold `Alt` while dragging | Leave a copy behind: the shapes stay and the copy goes where you let go. |
| Hold `Mod` while dragging | Snap to the 8-unit grid only (no neighbour snapping, no guides). |
| Hold `` ` `` while dragging | No snapping. Wins over `Mod`. |
| `Escape` while dragging | Cancel and restore the previous position or size. |

Notes: a press that moves less than 3 screen pixels counts as a click. The zoom stays between 10% and 800%. A finger held on the board starts a selection rectangle, so it opens no menu.


### Mind map

These keys apply when exactly one mind map node is selected (`Delete` and `Backspace` also work when several nodes are selected and all of them are mind map nodes), the board is in its normal state, the focus is on the board and you are not typing in a text field.

| Keys | Action | Notes |
|---|---|---|
| `Tab` | Add a child and start typing in it | |
| `Enter` | Add a sibling after the node and start typing in it | On a root it adds a child, because a root has no siblings. |
| `Shift+Enter` | Add a sibling before the node and start typing in it | On a root it adds a child. |
| `Arrow keys` | Move the selection along the map | Along the growth direction goes to the first child or back to the parent. Across it goes to the previous or next node on the same side. Folded-away nodes are skipped. |
| `Alt+Up`, `Alt+Down` | Move the node earlier or later among its siblings on the same side | |
| `Mod+.` | Fold or unfold the branch | Only for a node that has children. |
| `F2` | Edit the text and keep it | |
| Any single printable character | Replace the node text with that character and start typing | Space is not included. This also takes tool letters, `[`, `]`, `C` and `L`, so those shortcuts do not work while a node is selected. |
| `Delete`, `Backspace` | Remove the node and its whole branch | One undo step. |

While typing in a node:

| Keys | Action |
|---|---|
| `Enter` | Finish. The node stays selected. |
| `Shift+Enter` | Insert a line break. |
| `Tab` | Finish and add a child. |
| `Escape` | Stop editing and keep the text. |

Keys that act on the board as usual while a mind map node is selected:

| Keys | Action |
|---|---|
| `Mod+Z`, `Mod+Shift+Z`, `Mod+Y` | Undo and redo |
| `Mod+A` | Select all |
| `Mod+D` | Duplicate |
| `Escape` | Clear the selection |
| `Shift+Arrow keys` | Nudge the node alone by 10 units. The branch does not move. |
| `Alt+Left`, `Alt+Right`, and `Alt+Shift` with an arrow key | Quick-add a connected copy of the node 80 units away. The copy has no text and is not laid out. It joins the map as a child. |
| `Space` | Pan, as usual |
| `/` and `Mod+J` | Open the command menu |

`Mod` with any key not listed above does nothing. On a view-only board only the arrow keys work.


### Command menu



| Keys | Action | Notes |
| --- | --- | --- |
| `Mod+J` | Open the command menu, or close it if it is open | Works from anywhere in the Canvas, including in a text field and during a presentation. |
| `/` | Open the command menu | Only when the focus is not in a text field or a dialog, and without Cmd, Ctrl or Alt. |
| `Down` | Highlight the next command | Wraps from the last to the first. |
| `Up` | Highlight the previous command | Wraps from the first to the last. |
| `Home` | Highlight the first command | |
| `End` | Highlight the last command | |
| `Enter` | Run the highlighted command | The menu closes, then the command runs. |
| `Escape` | Close the menu | Focus goes back to where it was. |
| `Tab` | Stays inside the menu | The menu is a dialog and keeps the focus in itself. |

Typing always goes to the search box, which keeps the focus while you move through the list. Clicking a command runs it, and clicking outside the menu closes it.

### Presenting

While a presentation runs, keys are read before the board's own shortcuts and never reach them: no tool can be chosen and nothing can be edited from the keyboard.

| Keys | Action | Notes |
| --- | --- | --- |
| `Right`, `Down`, `Page Down`, `Space`, `Enter` | Next slide | Stops at the last slide. |
| `Left`, `Up`, `Page Up`, `Shift+Space` | Previous slide | Stops at the first slide. |
| `Home` | First slide | Of the slides not skipped. |
| `End` | Last slide | Of the slides not skipped. |
| `Escape` | Leave the presentation | While the command menu is open over the presentation, `Escape` closes the menu only. |
| `Mod+J` | Open or close the command menu | The one chord with Cmd, Ctrl or Alt that is not swallowed. |
| `/` | Open the command menu | |
| `Tab` | Move between the controls of the bar | Not swallowed. |
| `Space`, `Enter` on a focused control | Press that control | When the focus is on a button, a link, a text field or a check box (for example `Next slide` or a `Show <name>` box), these keys act on it instead of going to the next slide. |

Everything else is swallowed: any other key, and any chord with Cmd, Ctrl or Alt other than `Mod+J`, does nothing and is not passed to the board. A key press is ignored while an input method is composing text. `Shift` has no effect on the other keys, only `Shift+Space` goes back.

### History

While Board history is open, the history view listens for keys before the board does, and keys it does not use are swallowed so that nothing acts on the board underneath.

| Keys | Action | Notes |
|---|---|---|
| `Escape` | Close history | Works when a button or the slider has focus. In the `Restore this version?` dialog, Escape closes the dialog instead (and not while the restore is running), and in the field for a name it closes the field. |
| `Space` | Play or pause | Needs at least two moments. From the newest moment, it starts again at the oldest. When a button, the slider, a link or a select has focus, Space does that control's own job instead (for a button, pressing it). |
| `Left` | Previous moment | Pauses playback. Does nothing on the oldest moment. |
| `Right` | Next moment | Pauses playback. Does nothing on the newest moment. |
| `Home` | Oldest moment | Pauses playback. |
| `End` | Newest moment | Pauses playback. |
| `Up`, `Down` | Later or earlier version | While the keys are in the list of versions. `Left`, `Right`, `Home` and `End` move there too: `Home` is the top of the list, the newest. |
| `Mod+J`, `/` | Open or close the command menu | On purpose: the menu works in history. While history is open it lists no command that edits the board (no tools, `Undo`, `Redo`, delete, duplicate, reorder, new mind map, Mermaid import or diagram commands); what it lists moves the view, opens a panel, copies, starts presenting or closes history. `/` does nothing while a text field has focus. |
| Any other `Mod` or `Alt` chord (for example `Mod+Z`, `Mod+A`, `Mod+D`) | Nothing | Swallowed so it cannot edit the board underneath. The browser's own action is also blocked unless a button, field, select or link has focus. |
| Any other key (tool letters, `Delete`, arrows with a field focused, and so on) | Nothing | Swallowed: it does not reach the board's shortcuts. |

When the slider has focus, `Left`, `Right`, `Home` and `End` move the slider itself, which has the same effect as above (and pauses playback). The history view ignores keys pressed inside a dialog (the restore confirmation) and keys pressed while an input method is composing text.

With the pointer: drag the canvas to pan, scroll to pan, `Mod`+scroll to zoom, click a shape to pick it, `Shift`+click to add a shape to the picks or remove it, click empty space to clear the picks.


### Panels and dialogs

These keys apply while the focus is in the text box of the panel or dialog. In every one of them a key pressed during input-method composition (for example while choosing a candidate in Chinese, Japanese or Korean input) is ignored.

#### Inspect and Layers

| Keys | Action |
| --- | --- |
| `Mod+J` | Open the command menu. Works from any panel and from a text field. |
| `/` | Open the command menu, when the focus is not in a text field or a dialog. |
| `Enter` in a number field of `Inspect` (`X`, `Y`, `Width`, `Height`, `Rotation`) | Apply the number. |
| `Escape` in a number field of `Inspect` | Put the previous number back. |
| Click away from a text field in `Inspect` (`Text`, `Label`) | Apply the text. An empty text puts the old text back. |
| `Enter` in the comment box of `Inspect` | Send the comment. |
| `Shift+Enter` in the comment box of `Inspect` | New line. |
| Click or `Shift`+click a name in `Layers` | Select that shape, or add it to or remove it from the selection. |
| `Up` / `Down` on a row of `Layers` | Go to the row above or below. With `Shift`, select the rows on the way. |
| `Home` / `End` on a row of `Layers` | Go to the first or the last row. |
| `Right` on a row of `Layers` | Open a folded frame, or go to the first row in an open one. |
| `Left` on a row of `Layers` | Fold an open frame, or go to the frame the row is in. |
| `Enter` or `Space` on a row of `Layers` | Select that shape. |
| `F2` on a row of `Layers` | Type its name. |
| `Alt+Up` / `Alt+Down` on a row of `Layers` | Move the shape one place, into a frame it comes to and out at its end. With several selected, all of them. |
| Drag a row of `Layers` | Move the shape there. `Escape` leaves it where it was. |
| The lock on a row of `Layers` | Lock the shape in place, or unlock it. A press, a selection rectangle and `Mod+A` pass a locked shape by; it can still be selected from its row. `Delete`, the arrow keys and the other keys that change a selection leave it as it is, and a line says how many stayed (`2 locked shapes stayed.`). What a locked frame holds can still be moved. `Change shape…`, `Text size…`, the colours and a pasted look pass a locked shape by too. A selected locked shape has a small lock on its outline in place of the handles. Deleting a frame leaves the locked shapes in it on the board, where they were. |
| The eye on a row of `Layers` | Hide the shape, or show it. A hidden shape is not drawn, exported or presented, and neither is what it holds or a line joined to it. |

`Tab` stops once in the `Layers` list, on the row you were last on. The other board keys in the Board table above also work while the focus is there; its arrow keys go from row to row and move no shape. `Inspect` is behind the Labs setting `Labs: Review round`.


#### Comment for the Agent (the composer)

The composer opens for the selected shape when `C` is pressed with exactly one shape selected (while the Labs switch `Comments to the Agent` is on and you can edit), or when you click a shape while the toolbar button `Comment for the Agent` is pressed. A comment is at most 2000 characters.

| Keys | Action | Notes |
|---|---|---|
| `Enter` | Send to the Agent now | Does nothing when the comment is blank. |
| `Mod+Enter` | Queue the comment | Up to 20 comments can be queued; the 21st is refused with a message. |
| `Mod+Shift+Enter` | Add the comment to the Agent's chat | |
| `Shift+Enter` | New line | |
| `Escape` | Close the composer | If no composer is open, Escape first closes an open answer card, then the queue tray. |

`Alt+Enter` has no action of its own.

#### Chat

The `Chat` panel's message box (labelled `Message`, placeholder `Message, @ to mention`).

| Keys | Action | Notes |
|---|---|---|
| `Enter` | Send the message | Ignored while the key is held down (auto-repeat) and while there is nothing to send. `Mod+Enter` sends too. |
| `Shift+Enter` | New line | |
| `@` followed by letters | List people to mention | |
| `Down` / `Up` | Move through the people list | Wraps around. |
| `Enter` or `Tab` | Pick the highlighted person | Only while the list is open. |
| `Escape` | Close the people list; with no list open, close the panel | The panel does not close while a send is in progress. |

#### Comments (the feedback panel)

The comment box (labelled `Comment on <frame name>`) and the reply box (labelled `Reply to <name>`). A comment is at most 2000 characters.

| Keys | Action | Notes |
|---|---|---|
| `Enter` | Post the comment or reply | Ignored when held down. `Comment` and `Reply` are the matching buttons. |
| `Shift+Enter` | New line | |
| `@` followed by letters | List bots that can be tagged | Only when the Labs switch `Tag a bot on the board` is on and the board has bots. |
| `Down` / `Up` | Move through the bot list | Wraps around. |
| `Enter` or `Tab` | Insert the highlighted bot's tag | Only while the list is open. |
| `Escape` | Close the bot list; in a reply box with no list, close the reply | The comment box for a new comment has nothing to close, so Escape there does nothing. |

#### Inspect (the comment box)

The comment box at the bottom of the `Inspect` panel (labelled `Comment on this <kind>`, for example `Comment on this frame`). The panel's number fields and other controls are listed with the Inspect panel.

| Keys | Action | Notes |
|---|---|---|
| `Enter` | Post the comment | Ignored when held down. `Comment` is the matching button. A comment is at most 2000 characters. |
| `Shift+Enter` | New line | |

Escape does nothing in this box.

#### Describe a diagram

The dialogs `Describe a diagram`, `Refine diagram` and `Suggest children` use the standard dialog keys.

| Keys | Action | Notes |
|---|---|---|
| `Escape` | Close the dialog | Also cancels a request that is still waiting for the model. Only the topmost dialog closes. |
| `Tab` / `Shift+Tab` | Move to the next or previous control | Focus stays inside the dialog and wraps at the ends. |
| `Left` / `Right` | Change `Diagram kind` (`Auto`, `Flowchart`, `Mind map`) | When that control has focus; wraps around. `Home` and `End` pick the first and last. Only in `Describe a diagram`, before a request is sent. |
| `Enter` | New line in the description box | The box does not send on Enter: use `Generate`, `Refine`, `Try again`, `Insert` or `Apply`. |

#### Labs

The Labs page of Settings has no shortcuts of its own. Each Lab has a switch that is a button: `Tab` moves between them, and `Space` or `Enter` turns the focused one on or off.

#### Mermaid import dialog

| Keys | Action |
|---|---|
| `Escape` | Close the dialog without adding anything |
| `Tab`, `Shift+Tab` | Move between the text box and the buttons. Focus stays inside the dialog. |

The dialog opens with the cursor in the `Mermaid text` box. `Enter` in that box adds a new line. There is no keyboard shortcut for `Insert`, so use `Tab` to reach it and press `Enter` or `Space`.

## Not yet

These things are not built on this branch.

- A mind map written as Mermaid mind map text keeps each node's text, shape and colour. A shape the format does not have, such as a diamond, a cylinder or a star, is written as a box, and a node's size, fold and side of the root are not written, because the format has nowhere to put them. This text is only used by `Describe a diagram`, which puts those back from the map on the board for every node it can match.
- Rotating by a handle with Labs › Turn by a corner off. Without it, a shape is rotated only from the `Rotation` field in Inspect.
- Moving a shape into or out of a frame from the keyboard with Labs › Frame hop off. Without it, the arrow keys never change a shape's frame, so this needs a drag.
- Linux and Windows handling of a `mini://` link clicked outside Mini is written but was not run; only macOS was tried in a built app.

## Older versions on the same board

Canvas 0.3.0 added the line style of a connector, stored only on a connector that is dashed or thick. Plain connectors are stored exactly as before.

- Canvas 0.2.0 as released has no connectors and no board history. It does not show any connector, styled or plain, and leaves them where they are.
- Canvas 0.3.0 keeps a connector field it does not know, so a field added by a later version does not hide the connector. It shows the connector without that property, and moving, editing, duplicating or undoing it keeps the field.
- Board history in 0.3.0 leaves alone a moment it cannot read. That moment, and the moments built on it, are not listed; they are never thinned, rewritten or deleted by this version, however old. They still take up room: they count toward how much the history can hold, so a board with a lot of unread history records fewer new moments until everyone updates. The history panel says `Part of this board's history was recorded by a newer version of Canvas. It is kept, but not shown here. Update Canvas to see it.`
- The styles of lines and shapes added after that (curves, marks at the ends, widths, dots, corners, see-through fills, shadows) are optional fields too, stored only where they are not plain. Each stands beside the nearest thing an older version knows: there a curved line is an elbow, any mark is an arrow, a dotted line is dashed and an extra thick one is thick, and a shape has a thin solid outline and square corners. The older version keeps the fields, and a head it takes off or a line it straightens is off or straight here too. A line that carries any of these is not shown by a build that shows no dashed line either.
- Text style is stored in four optional fields (see [Text style](#text-style)). A version without them keeps them through moves, edits, duplication and undo and draws plain words, with a list as it was typed. Words changed there keep their marks on a newer version.
- Names of versions (0.42) are in a room of their own, `canvas-saved`, which an older Canvas never opens. It shows the same history without the names, and nothing it does can thin or misread a named version.
- Clipping is stored on the frame as one optional field, only on a frame that clips. A version without clipping (0.2.0 as released, and 0.3.0 builds from before it was added) keeps the field through moves, edits, duplication and undo, and draws the frame's contents whole; shapes it hides on a newer version can be clicked there. Nothing is lost either way.
- A pre-release build of this branch from before these two fixes (it also reported 0.2.0) hid a dashed or thick connector and could delete history moments built on one once they were 24 hours old. It was never released. Do not share a board between such a build and 0.3.0.
- The shapes, stickers and icons of the library are kinds of their own, and are kept in the same way.
- A table is a kind of its own. A Canvas from before tables shows a plain box in its place, keeps it as it is, and shows the table again once it is updated.

## Where this lives in the code

| Feature | Files |
|---|---|
| Shapes, tools, connectors, snapping, align and distribute | `apps/canvas/src/App.tsx`, `tools.ts`, `groupResize.ts`, `layerFlags.ts`, `model.ts`, `connector.ts`, `connectorOps.ts`, `snap.ts`, `align.ts`, `Tidy.tsx` |
| The shape and sticker library | `apps/canvas/src/LibraryPanel.tsx`, `library.ts` (what is in it, search), `moreShapes.ts` (one outline for each shape), `stickers.ts` (the drawings), `art.ts`, `segs.ts` (paths) |
| Line and shape style | `apps/canvas/src/drawStyle.ts` (what is stored and what it means), `styling.ts` (what a pick writes, the style of the next line), `StylePicker.tsx`, `curve.ts`, `marks.ts` |
| Tables | `apps/canvas/src/table.ts` (stored form, reading, every change), `tableDraw.ts`, `tablePaste.ts`, `useTables.tsx`, `table.css`, `edits.ts` (`besideOthers`) |
| Copy, cut and paste of shapes | `apps/canvas/src/boardClipboard.ts`, `useBoardClipboard.ts` |
| Links as cards, and drops | `apps/canvas/src/linkCards.ts`, `useBoardDrops.tsx` |
| Where a shape came from | `apps/canvas/src/shapeSource.ts`, `useShapeSources.tsx`, `edits.ts` (`prepare`) |
| Write up as a note | `apps/canvas/src/writeUp.ts`, `readingFlow.ts`, `WriteUpDialog.tsx` |
| Ask the Agent about this | `apps/canvas/src/boardWords.ts`, `askSources.ts` |
| The same note put on the board again | `apps/canvas/src/againNote.ts` |
| Boards as notes and tables, kept in step, and a note or table laid out | `apps/canvas/src/useCopies.tsx`, `useLayOut.tsx`, `LayOut.tsx`, `layList.ts`, `laySource.ts`, `layPlan.ts`, `noteToBoard.ts`, `tableToBoard.ts`, `noteList.ts`, `tableList.ts`, `CopyMark.tsx`, `CopySheet.tsx`, `inStep.ts`, `copyNote.ts`, `copyBoard.ts`, `copyTable.ts`, `copies.ts`, `copyWay.ts`, `notesLink.ts`, `tableLink.ts` |
| Save to Files | `apps/canvas/src/useSaveToFiles.tsx`, `SaveToFiles.tsx`, `saveFiles.ts`, `apps/files/src/made/` |
| The right-click menu | `apps/canvas/src/BoardContextMenu.tsx`, `BoardView.tsx` |
| Changing a shape's kind | `apps/canvas/src/reshape.ts` |
| Layouts to start from | `apps/canvas/src/starterSet.ts` (what each is made of; add one there), `starters.ts` (finding them, putting one on the board), `LayoutGallery.tsx`, `LayoutPicture.tsx`, `recentLayouts.ts`; a team's own: `teamLayouts.ts`, `KeptLayouts.tsx` |
| Text style | `apps/canvas/src/wordStyle.ts` (the fields), `wordLayout.ts` (where each word goes, lists), `wordOps.ts` (the choices), `WordsBar.tsx`, `WordsField.tsx`, `wordDraft.ts`, `wordCommands.ts` |
| A frame round shapes, and off again | `apps/canvas/src/framing.ts`, `edits.ts` (`mixedStages`) |
| Frame names | `apps/canvas/src/frameLabel.ts`, `usePointerInput.ts` (`shapeAt`), `BoardView.tsx` |
| Clipping frames | `apps/canvas/src/clip.ts`, `spatial.ts` (`Layout.clipOf`, `visible`), `render.ts`, `exportSvg.ts`, `exportScope.ts` |
| Export | `apps/canvas/src/ExportMenu.tsx`, `exportScope.ts`, `render.ts` |
| Command menu, slides, links | `apps/canvas/src/navigation.tsx`, `CommandMenu.tsx`, `PresentMode.tsx`, `slides.ts`, `links.ts` |
| Mermaid and mind maps | `apps/canvas/src/mermaid.tsx`, `MermaidImport.tsx`, `mindmap.tsx`, `mindOps.ts`, `graph/` |
| Board history | `apps/canvas/src/useBoardHistory.tsx`, `HistoryMode.tsx`, `history.ts`; names in `savedVersions.ts`, what changed in `versionDiff.ts` and `changeDraw.ts`, the panel in `VersionList.tsx` and `ChangeList.tsx`, putting items back in `putBack.ts` |
| Describe a diagram | `apps/canvas/src/DiagramPanel.tsx`, `diagram.tsx`, `diagramRefine.ts`, `diagramAsk.ts` |
| Opening a link from the shell | `ui/shell/src/state/openLink.ts`, `ui/shell/src/frame/Palette.tsx` |
