// The longer words of a lab: what turning it on does, and where to look once it is on. Only the pages of Settings show them, so they
// are kept apart from the list itself (state/labs.ts), which Mini reads as its window opens. Read them through `labTold`.
// Keyed by lab id, in order. A lab can also say both in its own entry, and one with no line in state/labShort.ts does.
import { formatShortcut, isApplePlatform, keyClick, keyWord, platformKind, dockName } from "@mini/kit";
import type { Lab, LabId } from "./labs";
import { hyperKeys, osOf } from "./shortcutsModel";

export interface LabTold {
  /** What turning it on does. */
  readonly sentence: string;
  /** Where to look once it is on. */
  readonly where: string;
}

const TOLD: Partial<Record<LabId, LabTold>> = {
  a11ypreview: {
    sentence: "Text size, motion, transparency, contrast, bigger targets, greyscale and colour-blind checks first redraw the real Mini, with the numbers that changed beside them; Apply keeps a choice, and one step puts it back.",
    where: "Settings › Appearance › Accessibility",
  },
  acrossday: {
    sentence: "The home page shows today's events in all your workspaces on one line of hours, and under it what waits on you, your open tasks and the dates from apps you or your team made, each with its workspace. Mini reads them as you while that page is in front, and keeps nothing.",
    where: "The home page, when you have two or more workspaces, or the command bar: \"Show my work in every workspace\"",
  },
  addonperf: {
    sentence: "When three or more add-ons are open at once in one app, its settings and its Library page say so, with a link to System Monitor and a Turn off button for each. Nothing is measured anew, sent or blocked.",
    where: "Library: an app's detail sheet and its settings, under Add-ons",
  },
  afterfail: {
    sentence: "One line at the foot of the terminal has the buttons. Run the command again and it says how many errors are left, or that it passes now. When it worked before, it says which files changed since. Nothing runs or is sent until you press it, and it is kept in memory only.",
    where: "Terminal, the foot of the pane after a command fails",
  },
  afterpull: {
    sentence: "After a git pull, a merge or a change of branch, one line at the foot of the terminal says how many files came in and shows them in the Editor. Its buttons put the next step at the prompt, such as installing packages. Nothing runs until you press Enter.",
    where: "Terminal, the foot of the pane after git pull, git merge or git switch",
  },
  afterwards: {
    sentence: "Once a meeting is over, send what came of it to Notes or another app you pick. You can also plan a follow-up of one time of a repeating meeting.",
    where: "Schedule, in an event that is over: \"Send what came of it\"",
  },
  agentids: {
    sentence: "Each agent signs in to an MCP server with its own short-lived ID that Mini signs, instead of one shared key, so the server can see which agent is calling and grant it only what it needs.",
    where: "Settings › Agent › Tools for the agent",
  },
  annotate: {
    sentence: "Send one comment now, queue several, or add them to the Agent's chat. A picture of that part of the board goes with it, and the answer comes back to the shape. Queued comments and answers stay on this device.",
    where: "Canvas, More menu: Comment for the Agent; or C on a selected shape",
  },
  another: {
    sentence: "In Builder, make a copy of your app from any version to try a different direction, like calmer or bolder. The app you started from stays as it was.",
    where: "Builder: under the current change, and in What changed",
  },
  appdates: {
    sentence: "Trips, bills, chores, birthdays, countdowns and planned dinners show beside your events, from the apps you pick, and when you ask the command bar about a day. An event says when it falls on a trip, and one note in the morning can name the day's dates. Press a date to open it in its app. Only you see them.",
    where: "Schedule, More menu: Dates from your apps…; the command bar: \"friday\", \"next week\"",
  },
  appnotes: {
    sentence: "In Builder, keep a few notes with an app, like who it is for or colours to avoid, and every change keeps them in mind. When you ask for something from now on, Builder offers to keep it as a note.",
    where: "Builder: above the box you type changes in",
  },
  appopens: {
    sentence: "In Builder, ask for an app that shows your notes, tasks, events or files. Press one, and it opens in Notes, Board, Schedule or Files, beside the app. Nothing opens until you press it. An app that can do this keeps it when you turn this off.",
    where: "Builder: ask for it, like \"press a note to open it\"",
  },
  apppics: {
    sentence: "In Builder, Your apps on the Start screen shows a small picture of each app's own first screen, so you find an app by how it looks.",
    where: "Builder: Start, under Your apps",
  },
  apprealpreview: {
    sentence: "In Builder, an app you make that reads your notes, tasks or files can show the real ones before you add it to Mini. Press Use my data under the app, and Back to sample data to stop. The preview is closed off while it shows them: nothing in it is saved or sent. Only for apps you made from the start in Builder, not for a teammate's app or one made in a session.",
    where: "Builder: under an app that reads your other apps",
  },
  appsends: {
    sentence: "In Builder, ask for an app whose buttons add a task to Board or save a note in Notes. Each time you press one, Mini shows what is sent and which app takes it, and nothing is added until you confirm. An event opens in Schedule, filled in, for you to save. An app that has such a button keeps it when you turn this off.",
    where: "Builder: ask for it, like \"a button that adds this to my tasks\"",
  },
  appsources: {
    sentence: "An app you made in Builder that reads your other apps gets a panel at its foot, \"From your other apps\". There you choose what it gets: only pinned notes, one folder, one column of the board, or nothing at all. Its timed jobs keep to the same choice. Your choices stay when you turn this off.",
    where: "Builder: publish an app that reads your notes, tasks, files or events, then look at the foot of the app",
  },
  askabout: {
    sentence: "In Builder, press Ask instead of Send to ask about your app, like \"why is the total wrong?\". You get a short answer and nothing in the app changes; a change that would help is one press from the box.",
    where: "Builder: beside Send in the chat",
  },
  askfolder: {
    sentence: "Ask a question and Files shows where your text files talk about it, on this device. Then the Agent can answer from those passages alone, with a number for each source that opens the file at its place.",
    where: "Files: the folder's More, \"Ask this folder…\"",
  },
  asknotes: {
    sentence: "Ask a question in the search box and get an answer made only from your notes, each sentence beside the line it came from. When they don't say, it says so. Your question and the lines that may answer it go to the model you chose in Settings › Agent › Models, only when you ask.",
    get where() { return `Notes list: type in the search box, then "Ask your notes" or ${formatShortcut("Mod+Enter")}`; },
  },
  askwhere: {
    sentence: "When a site asks for a permission, answer under its address: allow once, allow for this task, or don't allow.",
    where: "Browser permission prompts",
  },
  attention: {
    sentence: "Waiting on you comes first, then finished or replied but not seen, then still working. The order never changes while your pointer is on the list. Nothing is sent and no model is asked.",
    where: "Sidebar: the Tabs and Groups lists",
  },
  awayrecap: {
    sentence: "A card says where the run stands now and names the steps it took meanwhile. It counts the checklist items done, the files written and the money spent.",
    where: "Agent: a run's details, near the top",
  },
  backdrop: {
    sentence: "Fine particles move slowly behind setup, in the colours of the look you pick, and step away from your pointer. Each theme has its own background, and you can change it.",
    where: "Setup, and Settings › Appearance › Theme pack › Background",
  },
  bar: {
    sentence: "The command bar opens over the pane you are working in and lists that app's own commands first.",
    get where() { return `Command bar (${formatShortcut("Mod+K")})`; },
  },
  baranswers: {
    sentence: "Keep eligible answers under the app's commands for half an hour, in memory only, so you can copy them or ask again. Browser commands still show their immediate result but aren't saved here.",
    where: "The bar over a focused pane (needs \"App commands first in the command bar\")",
  },
  baton: {
    sentence: "When you stop, take the edits that still fit one at a time or all at once. Where you changed the same words, you see both versions. They wait with the note on this device, and its History keeps all the Agent wrote.",
    where: "Notes: the line under a note's toolbar",
  },
  besthours: {
    sentence: "Focus adds up your finished blocks from the last 60 days by hour and by weekday, and says in one plain sentence when most of them ran.",
    where: "Focus, below Recent focus, once you have 8 finished blocks on 4 days",
  },
  blockersstay: {
    sentence: "Gathers the blockers from each person's latest check-in in one list, with who wrote each, since when, and for how many check-ins in a row.",
    where: "Check-ins, above Recent check-ins",
  },
  blockplan: {
    sentence: "Line up two to five focus blocks with short breaks and see when each would start and end. Each next one is offered when a block ends; nothing starts by itself.",
    where: "Focus, Plan a few blocks under the Start button",
  },
  boardpages: {
    sentence: "Put web pages on a board and move between them like a map: pictures from far away, and the page itself once you are close. Double-click one to step into it, press Escape to step back. Hundreds stay light, the pictures stay on this device, and nobody you share a board with sees your pages.",
    where: "Canvas, paste web addresses or drag a tab onto a board",
  },
  boardtalk: {
    sentence: "Ask about your notes, or say what to do with them. The words of the notes you picked, or up to 120 notes, go to the model you chose in Settings › Agent › Models. It never deletes, and each change is one Undo.",
    where: "Canvas, the board",
  },
  boardthings: {
    sentence: "Put a task, a note, an event or a file on a board as a card that shows how it is now, more of it when you make it larger, and opens the real thing. The Agent's chats show how their work stands, and you can answer and steer them there. On a board other people can open, only tasks from its own Board can be added.",
    where: "Canvas, the shapes menu; drag a row from the sidebar onto a board; or the Agent's Tasks, By setup: Lay out on a board",
  },
  boardtime: {
    sentence: "Set time aside on your Schedule for a sticky note, a shape or a frame, and see under it when that is. On a team's board, make an event for everyone the same way. From an event in Schedule, open a board for that meeting. Add a timeline, where a note is on the day it stands on.",
    where: "Canvas, right-click a sticky note: Plan time, or command menu: Add a timeline; Schedule, in an event: Open its board",
  },
  boardtimer: {
    sentence: "Start a short timer from the command menu; a clock counts down in the board's corner for everyone.",
    where: "Canvas, the board",
  },
  borrow: {
    sentence: "Hold Alt over another shape to see your selection wearing its colours and line style; click to keep it.",
    where: "Canvas, selected shapes",
  },
  bothviews: {
    sentence: "Markdown files gain Both next to Edit and Preview: your text on the left, the laid-out page on the right. The page follows as you type, the two scroll together, and ticking a task on the page ticks it in the text.",
    where: "Editor, a Markdown file in a wide pane: \"Both\"",
  },
  branchwork: {
    sentence: "When you change branch, the Editor offers the files you had open on it. Files with unsaved changes stay open. The branch in the status bar lists the others: choose one and the command waits in Terminal for you to start.",
    where: "Editor, when the branch of your folder changes, and the branch in the status bar",
  },
  bring: {
    sentence: "Put notes, files, pages and apps on an event and open them all with one press when it starts. Only you see the list, also on a team's event. For a repeating event, a thing can come every time.",
    where: "Schedule, in an event: \"Have ready\"",
  },
  bringback: {
    sentence: "Say when you want to see a note again: tomorrow, next week or any day. It waits out of the way and stands at the top of your notes that day, with why you kept it, until you say done or later.",
    where: "Open note: More, \"Bring back…\"",
  },
  cables: {
    sentence: "Drag a line from one pane to another. What you select, or Schedule's next event, then goes to Notes as a new line or to the Agent as a draft it never sends. Only you can connect panes, and nothing leaves this device.",
    where: "The dots and rings in a pane's header when two or more panes are open; the number on the line opens its list",
  },
  cairn: {
    sentence: "When you leave a pane, Mini drafts a two line note of where you were and what you were about to do. It stays on this computer, and reopening it puts you back.",
    where: "Command bar: \"Pane notes\", and Settings › Devices and remote access › Hand-off",
  },
  calmboard: {
    sentence: "Adds an Only what changed button that softens widgets saying the same as when you last looked today and marks the others with the word Changed.",
    where: "The Dashboard's bar, beside Refresh",
  },
  capitalwords: {
    sentence: "Tap a number to see where it comes from, or Show rows to see every row behind a sentence. Show sentences, numbers or both. It only reads and gives no advice, and is worked out on this computer.",
    where: "Capital, 7-day patterns",
  },
  catchUp: {
    sentence: "What came of your meetings in the last two weeks, as one list to read: what was decided and who does what next. It marks what is new since you last looked, and the meetings you could not come to.",
    where: "A shared schedule, More, \"Catch up on meetings…\"",
  },
  catchmeup: {
    sentence: "It says who started, what was added and decided, and where everyone is now, also after you look away for a few minutes. Replay plays the missed minutes again. Worked out on this device; nobody else sees you were away.",
    where: "Creative, the top of a session's board",
  },
  catchup: {
    sentence: "Opening a Creative session you have been in before says in one line what other people added since you were last here, and from whom, marks those cards, and walks you through them one at a time with Show me.",
    where: "Creative, the top of a session's board",
  },
  chaptertime: {
    sentence: "See how long the chapter you are reading still takes, and how long each chapter takes in Contents.",
    where: "Reader, the reading progress at the bottom right, and Contents",
  },
  cheer: {
    sentence: "Press E on a shared board and pick a reaction; it rises from your pointer for everyone and fades.",
    where: "Canvas, the board",
  },
  chromeond: {
    sentence: "Choose 8 seconds, 20 seconds or a minute for each pane; every pane starts at Never. The bar comes back when you move to the top edge, press F6 or something there needs you. Screen readers always get the whole bar.",
    where: "A pane's View options › Hide the top bar (under More… when the menu is long); the command bar: \"Hide the top bar in this pane\"",
  },
  circleit: {
    sentence: "Circle a paragraph, strike it through or draw an arrow to another pane. Mini asks first, like \"Cut this paragraph?\", and acts when you press Do it, with Undo. Asking the Agent only fills its message box, unsent.",
    where: "Notes, the Editor and the lines between panes, with a pen; the command bar: \"Pick the paragraph at the cursor\", \"Cut the paragraph at the cursor\", \"Undo the last pen command\"",
  },
  cleanpapers: {
    sentence: "Turns photos of a contract, a form or receipts into one PDF, on this device. Each paper is found, straightened and cleaned of shadows. You set the order and the name, and the photos stay.",
    where: "Files: a photo's or a folder's More, \"Make a PDF from photos…\", or \"Make a PDF…\" with photos picked",
  },
  clearcopies: {
    sentence: "Finds files kept more than once and pictures that look alike. It marks the one to keep and says why, like a note that links to it. One button moves the rest to Trash, with one Undo.",
    where: "Files: the folder's More, \"Find copies…\"",
  },
  closedtabs: {
    get sentence() { return `Tabs reopen the way ${formatShortcut("Mod+Shift+T")} does, and a closed group comes back whole. Private and agent tabs are never listed. While this is on, a device you connected to Mini can also read the titles and addresses of the tabs you closed.`; },
    where: "Sidebar: Earlier today and the time ribbon",
  },
  cmdlist: {
    sentence: "Copy what a command printed, put it at the prompt again, or save several as a snippet. Kept in memory only, and lines that look like secrets are left out.",
    get where() { return `Terminal, More › Commands in this session, or ${formatShortcut("Mod+Shift+O")}`; },
  },
  codeguides: {
    sentence: "Faint lines show each step of indentation. In a long function, its name stays at the top, and a press takes you there. Stray spaces and mixed tabs are marked only on lines you are on or have changed.",
    where: "Editor: behind the code, and at its top as you scroll",
  },
  codehelp: {
    sentence: "TypeScript, JavaScript, Rust, Python and Go files show mistakes as you type, in plain words with repairs. Rest on a name to see what it is, press F12 to go to where it is defined, or F2 to rename it in every file. It asks before it starts a language program you have installed.",
    where: "Editor, a code file: the question above the text, then \"Code help\" in the status bar",
  },
  codeleftoff: {
    sentence: "After a few hours away or on a new day, a small card says where you stopped: the line you edited last, files not committed or not saved, and your pins. Carry on takes you to that line, and one button prepares a question for the Agent to catch you up. At most once a day.",
    where: "Editor, when you come back to it after a break",
  },
  codemap: {
    sentence: "Draw a file with what it uses and what uses it, or a whole folder, on a canvas: a card for each file and an arrow to each file it uses. You see the drawing before it goes, and a card opens its file again. Selected lines can go on a canvas too.",
    where: "Editor: More, or a file or folder in the file list, “Draw this on a canvas”; with lines selected, More, “Put on a canvas”",
  },
  codenotes: {
    sentence: "Select some lines in the Editor and choose Save to Notes. In the note they stay connected to the file: the note says when the code has changed, shows you how, and can take the new version. Open in Editor goes back to the lines, also after they moved.",
    where: "Editor: select some lines, then \"Save to Notes\" in More or over the text",
  },
  codetodos: {
    sentence: "A comment that begins with TODO can become a task on your Board, and its line then says where the task stands. One list shows every to-do in the folder. When the comment is gone, the Editor asks once whether the task is done.",
    get where() { return `Editor: a line with TODO in a comment; More, "To-dos in the code" (${formatShortcut("Shift+Alt+D")})`; },
  },
  columnroom: {
    sentence: "Say how many cards a column should hold at once, and its header says when it holds more. Nothing is blocked, and the number is yours alone on this device.",
    where: "On the board, press the number beside a column's name",
  },
  comesround: {
    sentence: "Set a task to come round every week, two weeks, month or few days; when its day has come, one line at the top of the board offers a new copy to add, skip or stop.",
    where: "On a board you can change: open a task, More, then Comes round…",
  },
  commitfiles: {
    sentence: "In a git repository, the status bar shows the branch and how many files changed. Press it to read each change, tick what goes in, write a message and commit. You can put a file back as it was, with Undo. Commits go to GitHub only when you press Send.",
    where: "Editor status bar: \"main, 3 changed\"",
  },
  commons: {
    get sentence() { return `Press ${formatShortcut("Mod+Shift+H")} and turn with the arrow keys or a drag. Commands act on the card you face, which is live. The same key puts every pane back. The layout is kept for each room on this device.`; },
    get where() { return `Command bar: "Panes standing around you", or ${formatShortcut("Mod+Shift+H")}`; },
  },
  compare: {
    sentence: "In Builder, see what your last change did: the version before it lies over your app, split by a line you drag, before on the left and now on the right.",
    where: "Builder: \"Compare\"",
  },
  comparefiles: {
    sentence: "Puts two files side by side: which one is newer, which words changed, which rows of a table differ, or two pictures together. Nothing is changed.",
    where: "Files: a file's More, \"Compare with…\", or \"Compare\" with two picked",
  },
  comparepages: {
    sentence: "Tick 2 to 6 open tabs and see what they say side by side: price, weight, check-in, with what differs first. Press a value to see its place on the page. A price that changes while you look says what it was. Pages are read on this device, with no model, and never from a private tab or an Agent's tab.",
    where: "Browser menu: \"Compare pages…\"; a tab group's menu, or several picked tabs, in the sidebar; the command bar",
  },
  comparesources: {
    sentence: "Attach 2 to 6 pages, PDFs or notes to a message in the Agent and press Compare these. You get a table with a column for each source, showing its own words. Mini looks for those words in the source on this device, and says so when they are not there.",
    where: "Agent: the message box, beside two or more attachments",
  },
  cookienotices: {
    sentence: "When a site opens with a box that asks to allow cookies, Mini presses the site's own \"Reject all\" or \"Only necessary\" for you, or switches the optional choices off and saves. It never says yes: a box with no way to say no stays for you. A hand at the top shows where it did, and Site information brings the notice back or leaves that site alone. Works in private tabs too, with nothing about them kept, and never in the Agent's tabs.",
    where: "Browser: as a page opens; the hand at the top, and Site information",
  },
  copilot: {
    sentence: "Suggestions come from your own command history or a short built-in list, with a line saying what the command does. Right arrow fills it in. Nothing runs until you press Enter, and nothing leaves this computer.",
    where: "Terminal, at the prompt",
  },
  copyacross: {
    sentence: "Copy a file or a folder to another workspace of yours. You choose which, and Mini says what goes along and what stays. The original does not change, and one Undo takes the copies back.",
    where: "Files: a file's or folder's menu, or picked files, \"Copy to another workspace…\"",
  },
  copycall: {
    get sentence() { return `${isApplePlatform() ? "Hold Option in the command bar or over an app's top-bar actions, or press" : "Press"} Show commands in the command bar's footer${isApplePlatform() ? "" : ` (${formatShortcut("Mod+Shift+.")})`} to see the command line behind each one, ready to copy.`; },
    get where() { return `Command bar (${formatShortcut("Mod+K")}) and top-bar actions, ${isApplePlatform() ? "holding Option or with" : "with"} Show commands`; },
  },
  copytable: {
    sentence: "Look over the cells of a table in a PDF, then copy them into a spreadsheet or save them as a CSV file. It says so when it had to guess the columns.",
    where: "Reader, point at a table, and More › Tables in this PDF",
  },
  costsplit: {
    sentence: "A small chart in a run's details splits the cost of each call into reading, reading from the cache, writing and helpers. A sentence says how it added up and what the cache saved.",
    where: "Agent: a run's details, above the trace",
  },
  coverpdf: {
    sentence: "Cover names, account numbers, addresses or a part of a page, and save a copy they are really gone from. Mini finds what people usually cover, and looks through the copy before it is saved.",
    where: "Reader, with a PDF open: More, \"Cover details…\"",
  },
  coversecrets: {
    sentence: "When you share your screen, values in the terminal that look like keys, tokens or passwords are covered until you press them. It is a help and can miss some, and copying still copies the real text.",
    where: "The terminal itself, and More › Secrets covered",
  },
  crew: {
    sentence: "When the Agent splits a task across sub-agents, you see its plan, a live card for each sub-agent and the merged summary with the time running them at once saved, and you choose how many run at once.",
    where: "Agent, when a reply runs sub-agents side by side",
  },
  cuesheet: {
    get sentence() { return `Each step sets out your panes, with a brief for the Agent. ${formatShortcut("Mod+Shift+G")} opens the list, then moves on, with Undo. The Agent sees a step, or drafts minutes, only when you press. Kept on this device, shared with no one.`; },
    get where() { return `Sidebar: the Meeting plan chip while you are in a Room, ${formatShortcut("Mod+Shift+G")}, or the command bar: "Open the meeting plan"`; },
  },
  cursorchat: {
    get sentence() { return `Press ' on a shared board to type a short bubble beside your pointer that everyone sees as you type; ${formatShortcut("Mod+Enter")} keeps it as a sticky note.`; },
    where: "Canvas, shared boards",
  },
  customs: {
    sentence: "What the Agent remembers in one room stays in that room, so a run in another room cannot read it.",
    where: "Agent memory, in Rooms",
  },
  cutout: {
    sentence: "Cut a chart, a table or a picture out of a PDF page: press the one it found, or drag around it. The piece lands as a paper slip with its caption and page, ready for Notes, to copy, or to save as a picture.",
    where: "Reader, with a PDF open in the page view: X, or More › Cut out a figure",
  },
  darkpages: {
    sentence: "While Mini is dark, websites with no dark look of their own are shown dark too. Brand colours stay, and photos and videos are not changed. A site that looks better as it was made can stay that way: untick Dark page in the menu, and Mini remembers it for that site. Private tabs, the Agent's tabs and printed pages stay as the site made them, and everything happens on this device.",
    where: "Browser menu: \"Dark page\", and Site information, while Mini is dark",
  },
  dashwrite: {
    sentence: "It looks at the apps, rooms and tabs you open and at your Schedule. Why? lists what it noticed, and you can switch any of it off. Nothing changes until you press Add. Worked out on this device, with no model.",
    where: "Dashboard, the \"Written for you\" row above your widgets",
  },
  database: {
    sentence: "SQLite files open as their tables. Find and sort rows, and press a value to open the row it points to. Press Start, use your program, press Stop, and every row it added, changed or removed is listed. It only reads the file, and agents can't use it.",
    where: "Editor, a .db or .sqlite file: the tables, and \"What changed\"",
  },
  datedone: {
    sentence: "Press a chore, a bill you pay yourself or a day to say hello in Schedule and mark it done there. Its own app records it, and you can undo it. Needs Dates from your apps.",
    where: "Schedule: press a date from another app",
  },
  datetime: {
    sentence: "Press a trip, a bill or a chore in Schedule to set aside an hour before it. When the date moves in its app, Schedule offers to move your time too. A trip also lists your events on its days, and fills in an Away event for the others here. Needs Dates from your apps. Only you see the times you set aside.",
    where: "Schedule: press a date from another app; Trips, Bills and Chores: \"Set aside time\"",
  },
  dayload: {
    sentence: "In the Week view, each weekday shows a slim bar and a few words for how much of its working hours your events cover.",
    where: "Schedule, Week view, under each day's name",
  },
  dayparts: {
    sentence: "Lets you mark widgets to show only in the morning, the daytime or the evening, so the Dashboard is shorter and fits the moment.",
    where: "Dashboard: Edit, then a widget's Edit widget menu",
  },
  daysaway: {
    sentence: "Mark whole days of yours with “I'm away then” and see what falls in them: meetings, tasks due and your own time. Say you can't come, change a date or move your time, each with one press and an Undo.",
    where: "Schedule, a whole-day event of yours: \"I'm away then\"",
  },
  designpick: {
    sentence: "The Agent gets your note with the HTML, styles, nearby text and a picture of up to five parts, as a draft you can read before sending. Private tabs are never read, and what you typed into the page is left out.",
    where: "Browser menu: \"Point out part of the page to the agent…\"",
  },
  deskhour: {
    sentence: "It lists your next event, the pane waiting on you, a break when one is due and notes you left, each opened with one press. The light follows this device's clock. Nothing runs by itself or is loaded from the network.",
    where: "The home page (the first empty pane)",
  },
  desktab: {
    sentence: "Do the same thing twice, like opening the next page of a list, and press Tab to do one more or Esc to ignore it. It never sends, deletes, posts or approves anything, and forgets everything when the window closes.",
    where: "A ghost over the pane it would land in; the command bar: \"Finish the repeated move\", and \"Undo the repeated move\" right after",
  },
  desktop: {
    sentence: "Apps you allow can read a window of another program and press its buttons, asking you each time.",
    where: "App requests",
  },
  diagram: {
    sentence: "Describe a flowchart or mind map and the model you chose in Settings › Agent › Models drafts it; you preview it, then insert it as ordinary shapes. Select a diagram to refine it in place, or one shape to suggest ideas under it.",
    where: "Canvas, More menu or the command menu",
  },
  door: {
    sentence: "It shows who invited you, your role, and what the organisation can manage, can see and never sees, from the invite and Portal's rules. It also says what Mini cannot know. Nothing changes until you press Accept.",
    where: "Settings › Accounts › Join an organisation › I have an invite, and the Join step of setup",
  },
  doorway: {
    sentence: "Each person steps in or out with a ring in their colour. Someone whose connection dropped shows as coming back, and when you look again the board tells you what changed while you were away.",
    where: "Canvas, the people at the top of a shared board",
  },
  doorwaycreative: {
    sentence: "People joining and leaving a session unfold into the people list, step in a beat apart, stay a moment as \"left\" before the list closes up, and move to their new place when a hand goes up or the host changes.",
    where: "Creative, the people at the top of a session and the People list",
  },
  dotvote: {
    sentence: "Start a dot vote and everyone clicks notes to give them dots, hidden until the starter shows them all at once.",
    where: "Canvas, the board",
  },
  drift: {
    sentence: "A room moves up when it has an approval, a reply, something due or a run waiting on you, or when you often go back to it, and it says why. Rooms you placed stay put. No model is asked and nothing is sent.",
    where: "Sidebar, Rooms layout: Order by Recency or Pull above the rooms",
  },
  droplet: {
    sentence: "The bar names what you picked, then shows its colour, the commands you use most for that kind of selection, More and Done. It gathers into one drop while the board moves.",
    where: "Canvas, above the selected shapes",
  },
  dueahead: {
    sentence: "A slim strip shows how many open tasks are due on each of the next 14 days, tasks past their date first. Press a day to see only its tasks.",
    where: "Board, above the columns",
  },
  during: {
    sentence: "While one of your meetings is on, its card in Up next says which point you are at, about how long each open one has, and what comes next. Tick it off, write down what came of it or add a next step right there. Near the end it says what is still open.",
    where: "A shared schedule, on the card of the meeting that is on, in Up next",
  },
  earliertimes: {
    sentence: "A repeating meeting, or a follow-up, keeps its thread: what was decided at earlier times, what was to happen next and what nobody got to. One press talks about something again this time.",
    where: "A shared schedule, in a repeating event or a follow-up: \"Earlier\"",
  },
  edgemarks: {
    sentence: "A teammate out of your view shows as a tab in their colour on the edge of the board; press it to glide to them.",
    where: "Canvas, the board",
  },
  editpicture: {
    sentence: "Crop, turn or resize a picture, or save it as another kind, and see how big the new file will be. It is saved as a copy beside the first one, without the place where a photo was taken.",
    where: "Files: pick a picture, then \"Edit picture…\"",
  },
  edittogether: {
    sentence: "Let teammates open the text file you have in front and type in it with you, each with a named cursor. They get its name and all of its text until you stop. Only you save the file.",
    where: "Editor, in a team workspace: More, \"Edit together…\"",
  },
  editwords: {
    sentence: "On a page you are building on this computer, right-click words and type others where they stand. The file that has them is changed, with Undo. When it is not clear which file that is, nothing is written and Mini shows you the code.",
    where: "Browser, right-click on your page or its menu",
  },
  elsewhere: {
    sentence: "One press under Creative's list of sessions looks at the sessions in your other projects and workspaces, and shows what is on now, what comes next and when the last one was. Opening one takes you to its project. They are read only when you press, and nothing is kept or changed.",
    where: "Creative, under the list of sessions",
  },
  endearly: {
    sentence: "A new event whose length you have not chosen starts out a little shorter (an hour becomes 50 minutes), with one press for the full length.",
    where: "Schedule, in the New event form, under the times",
  },
  enginesites: {
    sentence: "Remove sends a site back to your default engine, and its open tabs follow at once. To show the list, Settings reads the Browser's saved rules on this device; nothing is sent.",
    where: "Settings › Advanced › Browser engine, under Engine per site",
  },
  eventtasks: {
    sentence: "Add an event to a task on the Board. The task lists the meeting with when it is next, and says so when it comes after the due date; the event says which tasks it is on. An Only me event in a team stays off the Board.",
    where: "Schedule, an open event: \"Add to a task…\"",
  },
  everyonesday: {
    sentence: "In Day, shows one narrow column for each person named on this schedule, yours first, and marks where nobody shown is busy. Press an open time to start an event with them.",
    where: "Schedule, Day view, More menu: Everyone's day",
  },
  fanout: {
    sentence: "Each app runs in the preview. Make one bigger, star the ones you like or change one line's words, then keep them as projects or make one app of them all. Nothing is kept until you say.",
    where: "Builder: \"Fan out\"",
  },
  fanoutcreative: {
    sentence: "In a build session, choose More, then Fan out in Builder. The cards move to Building, and Builder makes the apps side by side. Builder's own Fan out switch has to be on too.",
    where: "Creative build sessions, the More menu",
  },
  fifteen: {
    sentence: "Say what you use Mini for, what the agent may do before asking, and when your day starts. Undo any choice before it is kept. The agent never gets more freedom than Mini's default, and nothing leaves this device.",
    where: "Setup's first screen: \"Or say it in one sentence\"",
  },
  filechanges: {
    sentence: "Thin marks in the editor's margin show lines you added, changed or removed since you opened the file, even after you save. Press a mark to see what was there before, put it back or copy it.",
    where: "Editor: marks in the margin, and \"3 changes\" in the status bar",
  },
  filecollections: {
    sentence: "Keep files from different folders together, like everything for one trip, while each stays where it is. Drag them in, add notes and put them in order. A collection can also fill itself by kind, folder, words, date or size.",
    where: "Files: the folder's More, \"Collections\"",
  },
  filedrag: {
    sentence: "Drag files out of Files onto an app open beside it. A note shows the picture or a link, a message to the Agent gets the file attached and waits for you to send it, and Editor, Tables and Reader open it. Without a mouse, use Add to an open app… in the file's More menu. A note shared with others never gets the file.",
    where: "Files: drag a file from the list onto a note, a chat or an editor beside it",
  },
  filefinder: {
    sentence: "Say what you still know: the kind of file, when it changed, how big it was, or a word inside it. Files looks through every folder and shows what fits, newest first. Keep a search to run it again.",
    where: "Files: the folder's More, \"Find a file…\"",
  },
  fileflags: {
    sentence: "Mark a file with a colour and a few words on what it waits for, like \"to sign by Friday\". Marked files stand together in one list with their days, wherever they are kept. The file itself never changes.",
    where: "Files: a file's More, \"Mark…\"",
  },
  filehistory: {
    sentence: "See what was moved, renamed, copied, made, changed or put in Trash through Files, by day, and whether you, the Agent or another app did it. Take back any of it, not only the last, as long as the file was not changed since.",
    where: "Files: the folder's More, \"History\", or a file's own menu",
  },
  filelines: {
    sentence: "Sort lines, number them, join them, change capitals, or remove repeated lines, empty lines and stray spaces. You see how the lines will read before you choose, and one Undo takes it back.",
    where: "Editor: More, \"Sort and tidy lines\"",
  },
  filemake: {
    sentence: "Start a note, a task or an event from a file or a folder. It takes the file's name and a link that opens the file again, also after you rename or move it in Files. The link works on this computer only and does not say where the file is kept.",
    where: "Files: a file's or folder's menu, \"Make from this…\"",
  },
  filenames: {
    sentence: "New names come from a file's heading, first line, email subject or the date a photo was taken, read on this device. You check every one first, and one Undo puts the old names back.",
    where: "Files: More in a folder with such names, \"Suggest better names…\", or Rename with several picked",
  },
  fileovertime: {
    sentence: "See how much room your files take over time, all together and by kind, and which folders and files grew since a day you choose. Files keeps one small count a day, only on this device, and you can clear it.",
    where: "Files: \"Over time\" on the start page, \"What takes up space\", and the folder's More",
  },
  filepreviews: {
    sentence: "A folder that holds pictures can show them as a grid, so you find one by how it looks. Press a picture to see it larger. Nothing in your files changes.",
    where: "Files: \"Pictures\" above the list, in a folder with pictures",
  },
  fileproblems: {
    sentence: "When JSON, a table or a settings block has a mistake, the status bar says so. Press it to go to the place and read what is wrong in plain words, with a repair button where there is only one right answer.",
    where: "Editor status bar: \"1 problem\"",
  },
  filerules: {
    sentence: "Say what a file is like, and Files moves, copies, renames or marks each one that comes into the folder. You see which files fit before a rule is on, nothing is replaced or deleted, and each run can be undone.",
    where: "Files: the folder's More, then Sort this folder by rules",
  },
  filesgit: {
    sentence: "For a folder kept in git: the list says which files are new or changed and how many a folder holds. \"Changed\" shows them together, deleted ones too, each opened at what changed, and a file's history is one press away. It only reads git.",
    where: "Files: the word at the end of a row, and \"Changed\" over the list",
  },
  filespace: {
    sentence: "Adds \"What takes up space\" to the More menu in Files: the folder on screen by size, its biggest files, and files kept more than once, each to open or move to Trash.",
    where: "Files, More: \"What takes up space\"",
  },
  filestable: {
    sentence: "Reads a folder of invoices, receipts, letters or orders on this device and makes a table with a row for each file. Press a cell to see the place it came from. What Mini is not certain of, it asks.",
    where: "Files: a folder's More, \"Make a table from these files…\", or with files picked, their More",
  },
  filestart: {
    sentence: "Files opens on one page with your last files, your bookmarks, what changed lately and how much each kind of file takes. Go back and forward between folders, and type part of a path to go to a folder. You choose which parts show.",
    where: "Files: the house button in the bar",
  },
  filestory: {
    sentence: "Says where a file came from and what uses it: the page it was saved from, the notes, tasks and files that point to it, its copies. When you rename or move a linked file, one press updates the link.",
    where: "Files: a file's More, \"About this file\"",
  },
  filetables: {
    sentence: "A CSV or TSV file opens as a table you can work with: press a heading to sort, type to keep only the rows you want, and read the total, average, lowest and highest of each number column under it. The file never changes.",
    where: "Files: pick a CSV or TSV file",
  },
  filetree: {
    sentence: "Shows folders with an arrow that opens them in place, so files deep down are one look away. Arrow keys walk it, and Mini remembers which folders you left open.",
    where: "Files: the folder's More, \"Show as a tree\"",
  },
  fileviews: {
    sentence: "Look at a folder as a list, as icons with the pictures themselves, or in columns where each folder opens in the next one. Group it by kind, by when files changed or by size, and fold a group away. Each folder keeps its own view.",
    where: "Files: the three buttons at the top, and the one beside them",
  },
  filldetails: {
    sentence: "Keep your name, address, phone and email once, as one set or a few, like Home and Work. When a form asks for them, see exactly what goes where, untick what you don't want to give, and fill it in with one press. Undo puts back what was there. They stay on this device, sealed: no Agent or other app can read them there. Card numbers, birth dates, ID numbers and passwords are never kept or filled.",
    where: "Browser, beside the address while a form asks for them; Browser menu: \"Fill in your details…\"",
  },
  fillhours: {
    sentence: "A quiet line on Capital's Today says which hours are not here yet, from your meetings, Focus blocks and finished tasks. Tick, change or leave out, then add them with one press and one Undo. Private events come without their name and stay out unless you tick them. Nothing is added without your press.",
    where: "Capital, Today: Fill them in",
  },
  fillsign: {
    sentence: "Fill in a form or a contract on its own pages: type in its boxes or on its lines, tick, put today's date and your signature, then save a filled copy beside the original.",
    where: "Reader, with a PDF open: More, \"Fill in and sign\", or the line it shows on a form",
  },
  findSaid: {
    sentence: "Searching your schedule also finds what was written down in its meetings: decisions, next steps and what there was to talk about. Each line says which meeting it is from, and a press opens it.",
    where: "A shared schedule, type in the search at the top",
  },
  findnames: {
    get sentence() { return `Press F12, or ${keyClick("Mod")} a name, to go to where it is defined; Back in the status bar returns you. You can also give a name a new one, and find any function or heading in the folder. Code help turns this on too, and makes its answers exact.`; },
    get where() { return `Editor: F12 on a name; Quick open (${formatShortcut("Mod+P")}), then "@" and a name`; },
  },
  findnote: {
    get sentence() { return `Press ${formatShortcut("Mod+F")} in an open note for a bar that marks and counts every match. Enter goes to the next one, and Replace changes one or all of them, each with one Undo.`; },
    get where() { return `Open note: ${formatShortcut("Mod+F")}, or More, "Find in this note"`; },
  },
  findtime: {
    sentence: "When an event has people on it, the form offers the next working hours when nobody on it is busy on this schedule, and says who is busy at the time you chose.",
    where: "Schedule, in the event form, once you add people",
  },
  firstlook: {
    sentence: "Apps your organisation publishes can introduce themselves with a short note the first time you open each new version, and Builder lets you write one.",
    where: "Opening a new app; Builder › Ship and Workshop",
  },
  fittasks: {
    sentence: "Tick your open Board tasks, and to-dos with a date in your notes, and get a time for each, in working hours, around your events and before it is due. Quick to-dos share a block. Move a time or leave one out, then add them all as Only me blocks, with one Undo.",
    where: "Schedule, Week and Day, More menu: Fit my tasks",
  },
  fledge: {
    get sentence() { return `Open as an app: a pane becomes an app of its own, with its own window and its own icon in ${dockName()}, and comes back with Back to Mini. Only in the Mini desktop app.`; },
    where: "View options of a pane: \"Open as an app\"",
  },
  floor: {
    sentence: "It shows waiting requests, agent runs and teams over their AI budget, but only what your role can already see. Admins can test a draft agent rule on a team; it is never saved or applied. Nothing is changed or sent.",
    where: "Portal › Overview for admins and approvers; Portal › Home for everyone else",
  },
  flow: {
    sentence: "Select a shape in a diagram to see where it leads: dots travel down its arrows for a few seconds, each shape it reaches shows how many steps away it is, and the lines that lead in show quieter dots.",
    where: "Canvas, select a shape that has arrows",
  },
  focusdim: {
    sentence: "This happens when you start a focus block. Notices wait until it ends and then come as one summary. Mentions and approvals show only as a soft dot. Nothing is answered for you, and nobody is told.",
    where: "Top bar: Controls › Focus block, the command bar, or starting a block in the Focus app",
  },
  focusframe: {
    sentence: "Press Shift+F on a frame to settle the view on it and fade the rest of the board; Escape steps back out.",
    where: "Canvas, the board",
  },
  focusgoal: {
    sentence: "Set how many hours you want to focus this week, and hours for up to three things. One quiet line under the timer says how much is done and what it takes from here, and pressing it opens the week by day.",
    where: "Focus, one line under the Start button",
  },
  focustasks: {
    sentence: "Before a block starts, Focus lists your own open tasks from Board, due soon first. Press one to use it as the intention, and open it again when the block completes.",
    where: "Focus, under the Start button",
  },
  foldercheckpoint: {
    sentence: "Keep a copy of a whole folder, pictures and subfolders too. Later see which files changed, are gone or are new, and put back the ones you tick. What they replace goes to Trash, and one Undo takes it all back.",
    where: "Files: More, \"Keep or put back this folder…\"",
  },
  foldernote: {
    sentence: "Open a folder and its README is laid out beside the list until you choose a file. A folder with none offers to add one, so the next person knows what is where.",
    where: "Files: the preview, before you choose a file",
  },
  foldersetup: {
    sentence: "Keep the layout of a folder, its subfolders and the files you always start with. Next time, make a new one in a press, with the name, date and client filled in where you want them.",
    where: "Files: the folder's More or the + button, \"New from a layout…\"",
  },
  follow: {
    sentence: "After Edge marks takes you to a teammate, follow them: your view moves with theirs until you move the board.",
    where: "Canvas, the board",
  },
  followup: {
    sentence: "It uses the note's own lines: what was decided, who does what and what is still open. Edit it, choose the lines, then copy it or save it as a note. Nothing is sent, and no model is asked.",
    where: "Open note: More, \"Write a follow-up…\"",
  },
  fork: {
    sentence: "Rewind the desk gets \"Open as a new room\". Pages reopen at their address and documents as they are saved now, private panes stay empty, and nothing the Agent did is run again. The new room is yours to keep or close.",
    where: "Command bar: \"Rewind the desk\", then \"Open as a new room\"; the copy in the Rooms sidebar",
  },
  formblanks: {
    sentence: "List the fields of a PDF form that are still empty, the required ones first, and go to each with one press. With Fill in and sign on too, one press goes on to fill them in.",
    where: "Reader, open a PDF form, More › Blanks in this form",
  },
  framehop: {
    sentence: "Put a shape in or out of a frame from the keyboard: nudge it over the frame and press Enter.",
    where: "Canvas, the board",
  },
  genui: {
    sentence: "The Agent can show a small form, choices or a short table in the chat, and what you press or fill in goes back to it. It is made only from Mini's own parts, so nothing in it can load or run anything.",
    where: "Agent chat",
  },
  getready: {
    sentence: "From half an hour before a meeting, its card in Up next says who is coming, what there is to talk about and what last time left. With \"Have things ready for a meeting\" on, what you put on it opens from there too.",
    where: "Schedule, in Up next",
  },
  gitchanges: {
    sentence: "For a folder kept in git: lists the files that changed since your last commit, each opened at its first change. Tick what looks fine, write notes for the Agent, or send it all the changes to review. You can also put back text from an older commit. It only reads git.",
    get where() { return `Editor: ${formatShortcut("Shift+Alt+G")}, or More: "Changed files"`; },
  },
  glance: {
    sentence: "Say who may be looking: just you, someone beside you, sharing, or away. Mini sees by itself when it is locked, Presenting or unused, but not that another app shares your screen. Nothing leaves this device.",
    where: "The chip at the top of the window, the command bar (\"Who's looking\") and Settings › Privacy and security › Privacy and data",
  },
  glide: {
    get sentence() { return `Hold ${keyWord("Ctrl")} and tap Tab to pull back from the app you are in: your open views stand on one canvas, the camera glides to the next on a spring, and letting go of ${keyWord("Ctrl")} lands you there.`; },
    get where() { return `${isApplePlatform() ? "Control-Tab (Ctrl+Tab off a Mac)" : "Ctrl+Tab"}, or the command bar: "Glide between apps"`; },
  },
  gothrough: {
    sentence: "Go through a note's list one step at a time, and say done, skip or what is wrong. Leave and go on later at the same step. The result is written with the date, and the list is ready for next time, when a step that went wrong says so.",
    where: "Open note with three or more to-dos: More, \"Go through this list…\"",
  },
  gravity: {
    sentence: "The Tabs list can put the tabs you use most first.",
    where: "Sidebar, Tabs list",
  },
  grid: {
    sentence: "Opens .csv and .tsv files as a table: edit cells, add rows and columns, copy to and from a spreadsheet, and sort or filter without changing the file's order. Edit still shows the text.",
    where: "Editor, a .csv or .tsv file: \"Table\"",
  },
  grow: {
    sentence: "Tiles grow with how often and how long you use an app, and fade when you stop. After six weeks one may ask \"Uninstall it?\", but only you can uninstall it. What Mini notes about your use stays on this device and is never sent.",
    where: "Library › Installed (Garden), and the sidebar's app buttons",
  },
  hands: {
    sentence: "Press the Agent's cursor in the Browser to pause it, and see a short trail of where it just pointed.",
    where: "Browser, while the Agent works a page",
  },
  healthweeks: {
    sentence: "Shows the health your check-ins gave in each of the last 8 weeks, with one plain sentence about it. Press a week to see only its check-ins.",
    where: "Check-ins, under Recent check-ins, once two weeks have a check-in",
  },
  helper: {
    sentence: "It can group cards that say the same thing, sum up the session, question a card or offer a prompt when the room goes quiet. It is marked as a bot, uses no model and sends nothing: it works from the cards on your device.",
    where: "Creative, in a session's More menu",
  },
  helperstory: {
    sentence: "Press a figure in a helper's answer to see the line it was read from, or that the helper read it nowhere. When it suggests steps, leave some out and send the rest to the chat as your message.",
    where: "Agent: a helper opened in the Agents list, and the row of helpers over the message box",
  },
  herealready: {
    sentence: "While you type a new task's title, up to three tasks on this board whose titles mean nearly the same show under the box, to open with one press or to ignore.",
    where: "On a board you can change: New task, or Add task under a column",
  },
  hideparts: {
    sentence: "Press a bar, a chat bubble or a box on a page, and it stays away on that site. A mark by the address shows it again. Password and payment forms, and parts that ask you to subscribe or sign in always stay. Kept on this device; in a private tab only until it closes.",
    where: "Browser menu: \"Hide parts of this page…\"; the mark by the address, and Site information",
  },
  holdfocus: {
    sentence: "One line says how many open stretches of 90 minutes or more are left in the week, and a press holds one as an Only me event on this device, with an undo.",
    where: "Schedule, above the hours in Week and Day",
  },
  holdmove: {
    sentence: "Rest a finger on a card until it lifts, then drop it in another lane, or on a card to stack them when Card stacks is on. With one lane showing, hold it over another lane's name to open that lane.",
    where: "Creative, holding a card in a session on a touch screen",
  },
  hourtargets: {
    sentence: "Set roughly how many hours a week you want for what you care about. Capital's 7-day patterns then shows this week beside it: what went, what is planned, what you wanted, and what would get there, in words. When you plan, the category that is furthest from it is offered first. Nothing is planned by itself.",
    where: "Capital, 7-day patterns: Set your hours",
  },
  hyper: {
    get sentence() { return `A layer of Hyper shortcuts (${hyperKeys(osOf(platformKind()))} held together, or Caps Lock), and a map of the window that lights every Hyper shortcut while you hold it.`; },
    where: "Settings › General › Shortcuts",
  },
  ideas: {
    sentence: "After each change in Builder, get up to three improvements that fit your app, each with why. One press makes it, and one you turn down stays away.",
    where: "Builder: under the latest change",
  },
  inboxbrief: {
    sentence: "Open a conversation to see what is still asked, the dates in it and what was agreed, and answer one question beside it. You can put one aside until a day, and undo what you just sent.",
    where: "Board: Inbox",
  },
  intenttile: {
    sentence: "Type \"compare these two flights\", see the reason for each choice, then press Arrange. One Undo puts it back. Simple rules on this device read your words and open views: no model, and nothing is sent, closed or run.",
    where: "Arrange in the top bar: \"Describe what you're about to do\"; the command bar: \"Arrange for\"",
  },
  invite: {
    sentence: "The link names only the session and its workspace, and opens only for people already in that workspace. You can show the code large for a room. With Knock first, people who arrive later wait until you let them in.",
    where: "Creative, the Invite button at the top of a shared session",
  },
  islandcc: {
    sentence: "It has the microphone, Do Not Disturb, Presenting and Pause all, which pauses every working Agent run. Resume all brings back only the runs you paused there. Nothing is ever approved. A click still opens the usual card.",
    where: "The island at the top of the window; the command bar: \"Open the island controls\"",
  },
  journal: {
    sentence: "Mini drafts a short diary of your day from rooms, titles and times, on this device only. Each line can put that moment back, and drafts are deleted at midnight unless you keep them.",
    where: "Sidebar menu: Journal layout",
  },
  jsonview: {
    sentence: "JSON files gain Outline next to Edit. Rows fold and say what is inside, you can find any name or value, copy its path, and read a list of similar items as a table. It only shows the file; Go to line leads back to the text.",
    where: "Editor, a .json file: \"Outline\"",
  },
  keepdates: {
    sentence: "Circle a day in a contract or a policy, as on a wall calendar, and it stays with you: on its page, in Schedule if you pick Reader there, and on Reader's start screen in its last week. A duty can become a task on your board.",
    where: "Reader, More › Dates, amounts and duties: press the day beside a date, or \"Make it a task\" under a duty",
  },
  keepwidget: {
    sentence: "Its card stays over whatever app you open, with its ticks and buttons working. Drag it by its top, or make it a small pill. Two at most. It is hidden while Mini is locked, and shows no private details while you are presenting.",
    where: "Sidebar: a widget's menu, \"Keep on screen\". Or an app's own menu beside its name, under More",
  },
  keptlists: {
    sentence: "Press Keep this list when the notes list shows what you often look for, such as #work with to-dos. It stays in the list of sources with a count, always up to date. A list can ask for several tags, and a new note made in it gets them.",
    where: "Notes list: \"Keep this list\", while a search or filter is on",
  },
  keptonhome: {
    sentence: "Keep the pages, notes, chats and tasks you are working from on the home page, from any app and any of your workspaces, in your order and with a line of your own, and up to three widgets in each workspace. The list stays on this computer, and only you see it.",
    where: "The menu of a row or a widget in the sidebar: \"Keep on Home\", or drag the row onto the home page",
  },
  keyfacts: {
    sentence: "See the dates and deadlines, amounts, duties and contacts in a PDF as short lists, each one press from its sentence. Copy a list into a spreadsheet or save it to Notes. Found by rules on this device, so it can miss some.",
    where: "Reader, More › Dates, amounts and duties",
  },
  kin: {
    sentence: "Tabs remember the tab that opened them, so you can pull the thread, see where a page came from and open a relative beside it.",
    where: "Sidebar, Rooms layout",
  },
  kind: {
    sentence: "It says what happened, what is still safe and the one thing to do. The button does what Mini can do itself: try again, reload the window or open the right settings. The error code is under Details.",
    where: "Error notices and error cards across Mini",
  },
  lanelife: {
    sentence: "Each hidden lane's tab shows the faces of people on a card there, and how many cards others added since you last opened it, like +2. Opening the lane clears the count.",
    where: "Creative, the lane tabs of a session in a narrow window",
  },
  lanes: {
    sentence: "Make columns like Reading, Doing and Waiting, and drag things between them. Open one to put its items side by side. Only the room's arrangement changes. It is kept on this device, and every change has an Undo.",
    where: "Sidebar, Rooms layout: Lanes beside the room's name; Show its lanes in another room's menu",
  },
  lantern: {
    sentence: "The board's dots brighten softly around your pointer, and in each collaborator's colour around where they are pointing or what they have selected, so you can see where everyone is working.",
    where: "Canvas, the board",
  },
  laser: {
    sentence: "Press K and drag to point with a fading trail everyone on the board sees, even on a board they can only read; draw a loop to make shapes glow.",
    where: "Canvas, the board",
  },
  learnwords: {
    sentence: "Make a Flashcards deck of the words a PDF defines. Each word then has a dotted line on the page that gets shorter as you learn it, and is gone once you know it. Rest on a word at any time to see its meaning.",
    where: "Reader, with a PDF of your workspace open: More › Terms in this PDF, or point at a term",
  },
  leash: {
    sentence: "Mini may suggest giving a yes more room after it has run cleanly. Nothing widens unless you accept.",
    where: "Settings › Agent › Access, under What you've allowed, and Requests",
  },
  leftoff: {
    sentence: "The Up next and Blockers lines of your own last check-in wait above the form, so you can mark each one done, still going or dropped as you write the new one.",
    where: "Check-ins, above the form",
  },
  libblocked: {
    sentence: "The app's card says whether your copy keeps working, cannot be installed again or will be moved by an update. It shows what the Library reports; nothing is stopped, removed or sent.",
    where: "Library › Apps: the card and detail sheet of a blocked or yanked app",
  },
  librollback: {
    sentence: "For 24 hours after an update, the app's note in Library › Installed has Roll back. It puts back the earlier version with the access it had, and Mini won't install the new one again unless you ask. Nothing is sent.",
    where: "Library › Installed: the note \"Updated, trying it out\"",
  },
  lightup: {
    sentence: "The card with the most votes is brightest, with the faces of the people who voted on its edge. Dim cards without votes, in the session's More menu, changes your own screen only.",
    where: "Creative, the cards of a session and its More menu",
  },
  linecomments: {
    sentence: "Leave your team a comment on a line of a file, or suggest a change they can put into their own copy. Or ask teammates to look at a change you made: they comment on its lines and say if it looks good. Only the lines you are shown are sent, not the file. Teammates see a commented file's name and that you have it open.",
    where: "Editor, in a team workspace: More, \"Comment on this line\"",
  },
  linestory: {
    sentence: "Ask any line of code why it is here. A small card says which commit wrote it, who and when, its task, the notes that keep it and, for your own commits, the meeting before it. Go back through what the line was before each change. Nothing is asked until you press, and nothing is kept.",
    get where() { return `Editor: More, "Why is this line here?" (${formatShortcut("Shift+Alt+W")})`; },
  },
  lineup: {
    sentence: "In Builder, keep typing while a change is being made: press Enter and the next change waits under it, then starts by itself. Each one is its own step you can undo. If one does not work, the rest wait until you say Go on.",
    where: "Builder: the chat, while a change is being made",
  },
  listnotes: {
    sentence: "Paste a list or spreadsheet cells onto the board and each line becomes a sticky note, grouped the way you wrote them.",
    where: "Canvas, the board",
  },
  liveahead: {
    sentence: "Say I'm in, Maybe or Can't make it, and see who else is going. You get a quiet reminder five minutes before, and Starting now takes you straight in.",
    where: "Creative, the top of the list of sessions",
  },
  liveboard: {
    sentence: "Only you see a chat's board, unless you pick a shared one. The Agent reads what you change there. A chat opens its board when you press Canvas; a setting can start one for longer tasks, or for every task. If Mini asks before it draws, Allow for this task covers all of that task's drawing.",
    where: "Agent chats, with Canvas installed",
  },
  livecards: {
    sentence: "When an answer is about your tasks, calendar, lists or spending, Show it live puts the app's own card under it, with its ticks and its box. The chat keeps which card it is, never what it shows, and the model is not sent any of it.",
    where: "Agent: under the latest answer in a chat",
  },
  livedraw: {
    sentence: "When the Agent answers with a form, choices or a table, you see it drawn while it is written, and you can start filling it in before it is finished. Its buttons work only once all of it is there and checked.",
    where: "Agent chat",
  },
  livemarks: {
    sentence: "While you write, headings stand out, bold looks bold, ticked to-dos fade and the marks around them step back. The note stays plain text, and it looks the same width and place as before, so nothing jumps.",
    where: "Open note: Write",
  },
  localsite: {
    sentence: "When a running command prints a web address on this computer, such as localhost:5173, a button opens it in Mini's Browser. Nothing opens until you press it, and the button goes when the command ends.",
    where: "Terminal, the button beside the status pill while a server runs",
  },
  logview: {
    sentence: "Log files open at their newest lines, however large they are. A strip shows when errors and warnings came: drag across it to see only that stretch. Problems gathers like errors into one row each, with how often and since when. New lines come in as they are written. It only reads the file.",
    where: "Editor, a .log file: \"Lines\" and \"Problems\"",
  },
  look: {
    sentence: "In Builder, try another accent colour or typeface on your app and see it at once. Keep it, and it is saved as a step you can undo.",
    where: "Builder: \"Style\"",
  },
  lookcloser: {
    sentence: "Widgets that hold more than fits get a Look closer button that opens them large, with every row, a bigger chart and its values, Refresh and a way to their app.",
    where: "On a Dashboard widget, the magnifier beside Refresh",
  },
  lookphotos: {
    sentence: "Shows a folder of photos in rows, day by day, and helps you pick the good ones: keep, leave or not sure, one key each, with shots of the same moment side by side. No file changes until you finish.",
    where: "Files: a folder of photos, its More, \"Look through photos\", also under the list from 12 photos on",
  },
  loops: {
    sentence: "In a diagram, a line that goes back to an earlier step is drawn dashed and quieter with a small turning arrow, so the forward path reads first.",
    where: "Canvas, diagrams",
  },
  makeapp: {
    sentence: "A note, a table, a task, an event, a file or a web page can become an app. Builder opens with what is in it, and makes nothing until you press. A table or a board comes with its rows and needs no AI model. For the rest, what the card shows goes to the model you connected. The app keeps a way back.",
    where: "More menu of a note, table, task, event, file or page: Make an app from this…",
  },
  mapfaces: {
    sentence: "See where everyone is on the board's small map, and click a person to glide there.",
    where: "Canvas, the board",
  },
  marks: {
    sentence: "Each session has a small pattern in its own colour, and one part of it lights up for each card. An empty session is an outline, a busy one glows, a live one twinkles and one still to come is faint.",
    where: "Creative, on the list of sessions and beside a session's title",
  },
  materials: {
    sentence: "Press Paper, Slate or Linen, or drag it onto the window, with Undo. Apps keep their own colours. You can also take colours from a photo: it is read on this device and never uploaded, and text stays easy to read.",
    get where() { return `Quick Style (${isApplePlatform() ? "⌘⇧L, Ctrl+Shift+L elsewhere" : formatShortcut("Mod+Shift+L")}) › Material, or Settings › Appearance › Material`; },
  },
  measure: {
    sentence: "Hold Alt with shapes selected to see the space to their neighbours and frame; matching sides turn green.",
    where: "Canvas, the board",
  },
  messagesbrief: {
    sentence: "Portal's Messages read the way Board's Inbox does: whose turn it is, what is still asked, and an answer beside its question. Put one aside until later, and undo what you just sent.",
    where: "Portal: Messages",
  },
  mise: {
    sentence: "Before a meeting on your Schedule, or at an hour you usually open a room, an empty pane offers the desk for it with the reason. Set it up arranges panes in one step and one undo puts them back; nothing is sent or run.",
    where: "An empty pane, and the command bar: \"Get panes ready for\"",
  },
  moldtalk: {
    sentence: "Say \"put overdue rows in red\" or \"group by owner\" about a saved table, list or chart. You see each change before and after, accept it or not, and can undo it. Worked out on this computer, with no network and no model.",
    where: "Moldable › Tools, under a view's preview: \"Say what to change\"",
  },
  molt: {
    sentence: "The app's panes are told to save, then the new version opens where the old one was, while your other panes keep running. A short note says what changed. Installing a new Mini and restarting works the same way.",
    where: "Updating an app you have open (its update icon, or Library); Install and restart in Settings › About",
  },
  morekinds: {
    sentence: "Word documents, Excel sheets and PowerPoint slides show their words in the preview, and sound and video play there. Files are only read, on this device, so you can check one before you open it elsewhere.",
    where: "Files: pick a Word, Excel, PowerPoint, sound or video file",
  },
  movewords: {
    sentence: "Choose some lines and send them to another note, under the heading you pick or at its end. Find the note by typing. The words leave here and arrive there in one step, and one Undo puts both back.",
    where: "Open note: choose lines, then More, \"Move to another note…\"",
  },
  moving: {
    sentence: "Move in from another browser as labelled boxes you choose one by one. Bookmarks from an exported file move today, with an undo; history, passwords and cookies wait for Mini's desktop app to read other browsers.",
    where: "Settings › General: \"Move in from another browser\"",
  },
  newhere: {
    sentence: "See what was added, changed or went away in a folder since you last looked. New files carry a small dot, and one page lists them by day. Look back over a day, a week or since a day you choose.",
    where: "Files: the folder's More, \"What is new here…\"",
  },
  newsshort: {
    sentence: "Puts each new post in one line, by site, with posts about the same thing from several sites in one line. Press a line to read the post. Your model writes the lines when you press, one post at a time, and can miss things; without a model you see each post's own first sentence.",
    where: "Articles, New: \"The short version\", when three or more posts are new",
  },
  nextSteps: {
    sentence: "One list of what you said you would do, over all of your meetings: what is due first, then the rest. Tick a step off there or in the event, make it a task, or open the meeting it came from. What others took on in your meetings is below it.",
    where: "A shared schedule, More, \"Your next steps…\"",
  },
  nextstep: {
    sentence: "When a focus block ends, one optional line asks what comes next, and that step is offered the next time you open Focus or set up the same thing.",
    where: "Focus, under a block that has just ended",
  },
  nextthing: {
    sentence: "It may be a meeting about to start, a draft you left or the room you open at this hour, with a line saying why. It only opens and arranges; nothing is sent or run, and Not now is remembered on this device.",
    where: "An empty pane, and the command bar: \"The next thing\"",
  },
  nexttotasks: {
    sentence: "After you post a check-in, one quiet line offers to put its Up next lines that match no open task on the board. Choose which, give any a due date, and each is added once, assigned to you.",
    where: "Check-ins, under the form, after you post",
  },
  nightcrew: {
    sentence: "Helpers only read what you already let the Agent read, and each stops at its share of your budget. Nothing runs until you press Run the night, and nothing is sent. What needs your yes waits for you in the morning.",
    where: "Agent, the command menu: \"Open overnight tasks\"",
  },
  nocode: {
    sentence: "Make an app by describing it, with the chat beside the live app, and change it by hand: select a part, edit its text or try another style.",
    where: "Builder: Start, and No-code in the studio",
  },
  notebook: {
    sentence: "Each line says whether you said it or the Agent worked it out, from which chat and when. A line that came from a web page, a file or another tool, or that reads like an instruction, is not used until you keep it.",
    where: "Agent › Memory, the Notebook tab",
  },
  notecards: {
    sentence: "Lay your notes out as cards in three sizes, with the cover, first lines and open to-dos of each. Sort them, group them by day, month, tag or kind, or see a board with a group for each tag and drag a note from one to another. A timeline lays them out day by day, under a strip that shows when you wrote most. Press one to open it, and go back to where you were.",
    where: "Notes list: the button beside the sort button, \"Show as cards\"",
  },
  notecomments: {
    sentence: "Choose words in a team's shared note and leave a comment on them. Teammates see the words softly marked and the comments beside the note, where they reply, name each other with @, and resolve. Or suggest a change: write other words, and a teammate accepts them into the note or declines. A teammate you name is told in their inbox, and so are you when somebody decides on your suggestion. A comment stays with its words as the text changes, and is kept when they are removed.",
    where: "Open note of a team: choose words and press \"Comment\" or \"Suggest a change\", or More, \"Comments on the text\"",
  },
  noteconnections: {
    sentence: "Shows one note with the notes that link to it and the notes it links to, each with the sentence the link is in. Rest on a link to read the note it leads to in a small card, without leaving yours. Map lays out all your notes with the links between them, coloured by tag. To tidy lists links that lead nowhere and notes with the same title, each fixed in one press with Undo. After a title changes, it offers to update the links to it.",
    get where() { return `Notes list: "Connections"; open note: More, "Show connections"; a link in Preview: rest on it or press Space, and ${formatShortcut("Alt+Enter")} on one while writing`; },
  },
  noteformat: {
    sentence: "Choose some words in a note and a small bar offers bold, italic, a link, a list, a to-do or a heading. The usual keys work too. Press again to take it off, and Undo works as always.",
    where: "Open note: choose some words",
  },
  notelook: {
    sentence: "Give a note an emoji and a cover: a colour, a gradient, a pattern or one of its own pictures. They show on top of the note, in the list and on cards. The words of the note stay as they are.",
    where: "Open note: More, \"Icon and cover…\"; also in the menu of a note in the list",
  },
  noteparts: {
    sentence: "A note with headings can be put in order by its parts. Move a part up or down, fold the ones you are not reading, or make a part its own note and leave a link where it was. One Undo takes back each step.",
    where: "Open note with headings: More, \"Arrange the parts…\"",
  },
  notepictures: {
    sentence: "The picture is saved in your Pictures folder, and the note stays plain text with a line that names it. Importing notes from another app brings their pictures too. Pictures on the web stay links.",
    where: "Open note: paste or drop a picture; it shows in Preview and in a row under the text",
  },
  notereads: {
    sentence: "Ask teammates to read a team's shared note, by a day if you like. They get one message in their inbox, a small mark in the Notes list and one quiet line over the note, where they press \"I've read it\". Everyone on the note sees who has read it. If the text really changes afterwards, they show as having read an earlier version, and nobody is reminded.",
    where: "Open note of a team: More, \"Ask people to read this…\"; then \"3 of 5 have read it\" under the note",
  },
  notesteps: {
    sentence: "Open a note that has commands in it as steps beside the terminal. Press a step to put its command at the prompt, press Enter yourself, and how it ended and how long it took shows beside it. At the end you can save the results to the note. Nothing runs until you press Enter.",
    where: "Terminal, More › Work through a note…, and Notes, a note's More menu when it has commands",
  },
  notetables: {
    sentence: "With the caret in a table, a small bar adds a row or a column, lines the columns up, or deletes one. Tab moves from cell to cell and makes a new row at the end. Each step has one Undo.",
    where: "Open note: a small bar when the caret is in a table",
  },
  notetemplates: {
    sentence: "Make a template out of a note you already have. Mini marks what changes each time by comparing it with your other notes like it, fills in today's date, and Tab goes from blank to blank. Your templates stay on this device until you share one with your team, who then find it in the same menu.",
    where: "Open note: More, \"Make a template…\", then \"Start from\" in a new note",
  },
  notetodos: {
    sentence: "An open checkbox in a note that names a date, like \"Send the photos 12 Jan\", shows on that day beside your events. Press it to open the note at that line. Only you see it, and Notes is only read.",
    where: "Schedule, the all-day row; More menu: To-dos from Notes",
  },
  occasions: {
    sentence: "At the end of the year, the new year, the longest night and day, and the start of spring and autumn, a string of lights hangs over a Creative board, one for each person there. The board also marks a few shared moments.",
    where: "Creative, at the top of a session's board",
  },
  openerrors: {
    sentence: "When a command fails, a button says how many errors it named. Press it for a list of the files and lines, and press one to open it in the Editor at that line.",
    where: "Terminal, the button beside the status pill after a command fails",
  },
  openlinks: {
    sentence: "Open all the links of a note or a meeting at once, as one tab group named after it: the first page in front, the others asleep until you visit them. The group offers the way back to where its links came from. Open the same links again and that group comes forward, with only the links it does not have yet.",
    where: "Notes: the More menu of a note with two links or more; Schedule: an event with links in its notes; the Browser: the group's menu and the page menu",
  },
  otherschedules: {
    sentence: "Schedule shows your own events from your other workspaces and projects beside this one's, says where each one lives, and tells you when two of them clash. Only you see them, only on this device, and nothing is copied: people in this workspace don't see them, and the Agent is not told. They step out of sight while you present or someone is beside you.",
    where: "Schedule: Week, Day, Month and Agenda",
  },
  otherways: {
    sentence: "In Builder, the copies you make with Try another way sit under the app they came from in Your apps, so the list shows each idea once. Press \"2 other ways\" to see them.",
    where: "Builder: Start, under Your apps",
  },
  outandback: {
    sentence: "Keep a frame or a whole board as a note, a table, a picture or slides, and bring either side up to date later without losing what you changed.",
    where: "Canvas, the board",
  },
  outline: {
    sentence: "A note with three or more headings gets an outline beside its text, or behind one button in a narrow pane. It marks where you are, shows to-dos done under each heading, and takes you to the one you press.",
    where: "Notes, a note with three or more headings: \"Outline\"",
  },
  outputfilter: {
    sentence: "Read a long output through a filter, without running the command again. The lines that match are listed as you type, and pressing one goes to it in the terminal.",
    where: "Terminal, More › Filter the last output…",
  },
  pageafter: {
    sentence: "When the Agent changed files, its chat shows the page you are building before and now, and how many errors it has. Only for a page from this computer that is open in the Browser. The pictures are for you: no model gets them.",
    where: "Agent, under an answer that changed files",
  },
  pagebeside: {
    sentence: "Keep one page of a PDF in view, such as definitions or a price table, while you read on. Swap goes to the kept page and keeps the one you were on.",
    where: "Reader, More › Keep this page beside",
  },
  pagechecks: {
    sentence: "Record what you do on a page, like signing up, and run it again: each run says pass or fail, with a picture. See the calls a page makes, the failed and slow ones first. Passwords, cards and codes are never recorded, and no model is used.",
    where: "Browser menu, For developers",
  },
  pageguide: {
    sentence: "Do something on a website once, and Mini writes the guide: a sentence and a picture for each step, with a ring around what to press. What you type is never kept, and personal details are covered. Save it to Notes, or as a page to send. Turn on Pictures in notes too, to see the pictures in the note.",
    where: "Browser: the page menu, \"Make a how-to guide…\"",
  },
  pagelinks: {
    sentence: "On a web page, the Browser's bar shows how many of your notes, tasks, events, boards and other things in Mini link to it, and opens each one. Words from their titles also find the page in the address field, History and Bookmarks. Mini compares on this computer, so neither the page nor any app is told what you are looking at.",
    where: "Browser, beside the address",
  },
  pagelook: {
    sentence: "On a page you are building on this computer, right-click a part and change its colours, text size, room or corners. The page shows it as you press, and Keep writes it into your style sheet, or your Tailwind classes, with Undo.",
    where: "Browser, right-click on your page or its menu",
  },
  pageoffers: {
    sentence: "\"Add from this page\" finds dates and bookings. With this on it also finds events, people, places, recipes, bills and tables. The app that keeps it opens filled in, and you save it there. The page is read on this device, only when you ask. In a private tab you can only copy, and an Agent's tab is never read.",
    where: "Browser menu, a page's right-click menu and the command bar: \"Add from this page…\"",
  },
  pagesacross: {
    sentence: "Move tabs, or a whole group, from this workspace to another one of yours, with Undo. When the command bar does not find a page here, it can look through your other workspaces too, only when you ask it to. Private tabs never move, and a page from a project's own profile only moves where that profile is too.",
    where: "A tab's menu in the sidebar, a tab group's menu, and the command bar",
  },
  pagewatch: {
    sentence: "Make “Watch a web page” a routine: it opens the page at the times you choose and tells you what changed. Browser has to be open. Not yet seen in Mini's own window.",
    where: "Recipes, Watch a web page: Make it a routine",
  },
  pagewords: {
    sentence: "Search History for a phrase and open the page that said it. The words of pages you read stay on this device, sealed, and go with their history or when you turn this off. Never from private tabs, the Agent's tabs, sign-in, mail, bank or health pages. No Agent or other app can read them.",
    where: "Browser: History's search, and Site information",
  },
  pair: {
    sentence: "Drag an app's icon onto another app's icon, or a tab onto another tab, to open the two side by side; tap the one in front to give it the whole window.",
    where: "Sidebar: drag an icon onto another icon",
  },
  paper: {
    sentence: "Lend, give or copy a pane to someone, see what crossed, and end a lend at any time.",
    where: "A pane's View options: \"Lend or copy this pane\" (under More… when the menu is long)",
  },
  papertag: {
    sentence: "When you open a bill, a receipt, a booking or a recipe as a PDF, a small tag hangs at the top of its first page. Press it to look over what it read, then add it to Bills, Spending, Belongings, Trips or Cookbook.",
    where: "Reader, open a bill, a receipt, a booking or a recipe: the tag at the top of page 1",
  },
  parkthought: {
    sentence: "While a block runs, a small field under the timer puts a line aside so you can carry on. When the block ends, make each one a task or a note, copy it or clear it.",
    where: "Focus, under the timer while a block runs",
  },
  partcode: {
    sentence: "On a page you are building, served from this computer, press the code button beside the address and then any part of the page. The Editor opens beside it at the lines that draw that part, and a small card says where it is styled and where its words come from. Nothing is sent anywhere, and what you typed into the page is not read.",
    where: "Browser, the code button beside the address on a page from this computer",
  },
  parts: {
    get sentence() { return `Adds a list of the open file's headings, functions, selectors, keys or columns. Press ${formatShortcut("Mod+Shift+O")}, type to filter, and see each place as you move through the list.`; },
    get where() { return `Editor: ${formatShortcut("Mod+Shift+O")}, or More: "Go to a part"`; },
  },
  passon: {
    sentence: "Select words in a PDF and add them to Board, Schedule or Flashcards. The page keeps a pen mark round them, and a note in the margin says where the task or event stands now.",
    where: "Reader, with a PDF of your workspace open: select some words",
  },
  pdfchanges: {
    sentence: "Compare the PDF you have open with another version of it and read what changed as a list: what was reworded, added or taken out. Press a change to go to its place on the page. Both files stay on this device.",
    where: "Reader, More › Compare with another version…",
  },
  pdfechoes: {
    sentence: "When you open a PDF you saved words from, a faint pencil bracket stands beside each passage your notes quote. Rest on it to read what you wrote, and open the note from there.",
    where: "Reader, with a PDF of your workspace open that a note quotes: the bracket left of the words, and More",
  },
  pdfpages: {
    sentence: "Puts several PDFs and pictures into one, takes pages out, turns them, changes their order or splits a PDF up, on this device. It always makes a new file, and the text in it can still be searched.",
    where: "Files: a PDF's More, \"Arrange pages…\", or with PDFs picked, their More: \"Put into one PDF…\"",
  },
  pdfreferences: {
    sentence: "Rest on a reference in a PDF, such as Table 3, Section 4.2 or [12], to see what it points to, then go there and come back.",
    where: "Reader, point at a reference, or press an underlined one in the reading view",
  },
  pdfreviewmarks: {
    sentence: "With a review open, the passages people wrote about are underlined on the page, with a numbered marker in the margin. Press one to open its comment. You can also ask teammates to look, see who says it looks good or needs changes, make a task of a comment, resolve it, and go through those still open.",
    where: "Reader, with a review open: a marker in the margin, or a comment in the panel, and \"Ask teammates to look…\" at its top; what waits for you is on Reader's start screen in a project",
  },
  peek: {
    sentence: "Hold Z to see the whole board, point where to go, and let go to land there.",
    where: "Canvas, the board",
  },
  phonepresent: {
    sentence: "While you present a PDF, your paired phone turns the pages and shows your own notes for the one on screen. It can also turn the screen black.",
    where: "Reader, More › More… › Present, with a phone paired in Remote",
  },
  phoneshell: {
    sentence: "For a window under 520 pixels wide. Open a room to see its panes one at a time, and swipe between them. A round button holds the pane's commands. One that sends data out or deletes asks again before it runs.",
    where: "Any window under 520 px wide: the rooms' cards when it opens, the pane strip at the top and the commands button at the bottom corner",
  },
  phonetoday: {
    sentence: "Remote on your paired phone starts with your day: the next event with Join, and what is due, with a box that ticks it here too. For this your computer sends the phone the names, times and call links of today's events and the names of what is due, in the workspace in front. In a team workspace, an event only you can see goes without its name. A phone paired for approvals or some apps gets none of it, and nothing goes while Mini is locked.",
    where: "Remote on your paired phone: the top of Controls",
  },
  picknotes: {
    sentence: "Pick several notes in the list, then pin them, add or take off a tag, join them into one, save them as files or move them to Trash together. One Undo takes the whole job back.",
    where: "Notes list: the tick box on a row",
  },
  pickseveral: {
    sentence: "Pick several files and folders at once, then move, copy, rename or move them all to Trash. It shows how far it is, can be stopped, and one Undo takes the whole job back.",
    get where() { return `Files list: the tick box on a row, or ${keyClick("Mod")}`; },
  },
  picturesready: {
    sentence: "Makes copies of your photos that are small enough for a message or a form, and takes out what they say about you, like where they were taken. You see each copy beside the original, which stays as it is.",
    where: "Files: a picture's More, \"Get ready to send…\", and the folder's More for all of its pictures",
  },
  pieces: {
    sentence: "Choose Use part of this page… in the Browser's More menu and pick a part, like a search bar. It keeps working and stays signed in, in a small window, in the sidebar, or at the edge of another website. That website can't see what you type in it. Results open in a new tab.",
    where: "Browser menu: \"Use part of this page…\"",
  },
  pins: {
    sentence: "Pin it on a card or a spot in a lane, and everyone in the session sees it. Reply, mention someone with @, and resolve it when it is done. The Comment button lists them all.",
    where: "Creative, on a session's board (press C or Comment)",
  },
  planactual: {
    sentence: "In a run's details, items added after the first plan are marked. One line says how many steps the plan had, how many were added and which one took longest.",
    where: "Agent: a run's details, the checklist",
  },
  plandayhours: {
    sentence: "Pick from your Board tasks, your backlog, yesterday or the same day last week. Capital gives each one an hour between 8 AM and 6 PM. Shift the hours, then plan them all with one press and one Undo.",
    where: "Capital, Today: Plan the day",
  },
  plannednext: {
    sentence: "Before a block starts, one card shows what is planned for now or next, from Schedule or the tasks you picked for today. Start uses its title and length, and ends the block before anything else on your schedule.",
    where: "Focus, one card under the Start button",
  },
  plansmove: {
    sentence: "When the working day is ending and time you set aside did not happen, one line offers to move it to the next working day, with one Undo. Only your own blocks move, never a meeting.",
    where: "Schedule, above Week and Day, in your last working hour",
  },
  plansteps: {
    sentence: "In Builder, each new app or change is planned into its own short steps, named for what is being made, and they print out one by one as Builder really writes them, with the app's name as soon as it has one.",
    where: "Builder: while an app or a change is being made",
  },
  plantoday: {
    sentence: "Pick the few tasks you mean to do today, in order, and see whether they fit in the time you have left. Tasks that slipped are added or given a new date in one press, and on your own board dated to-dos from your notes can be picked too. What you pick stays on this device.",
    where: "Board, More menu: Plan today, or press T",
  },
  play: {
    sentence: "Everyone in the session sees your reactions rise from the card you are on, and any short line you say there. You can wave at the room, and the board celebrates when everyone has added a card or voted.",
    where: "Creative, in a live session (More › Wave at everyone, Say something, Play sounds)",
  },
  player: {
    sentence: "When something plays in a tab you are not looking at, the top bar shows what it is, in any app: pause it, skip, change its speed, mute it, or go to its tab. A private tab shows no title, no page is named while you present or share your screen, and nothing is stored or sent.",
    where: "Top bar, while a tab plays sound and is not in front",
  },
  pocket: {
    sentence: "It offers commands for the app Remote follows, your pinned ones first, then the ones you use most. While a run is live, Pause and Stop come first. What you use is counted on this phone only. It can sit on the left.",
    where: "Remote on a phone",
  },
  point: {
    sentence: "Point at a part of Mini to see and change the settings that style it.",
    where: "Command bar: \"Change it by pointing\"",
  },
  pointSets: {
    sentence: "Start from… under what to talk about in an event offers a short agenda for that kind of meeting, and the sets of points you kept from other ones. What you pick goes into the box, for you to change before you add it. Your sets stay on this device.",
    where: "A shared schedule, in an event, under what to talk about",
  },
  pointat: {
    sentence: "Choose a button, a list or a heading in the preview and say what to change; hold Shift to add more. Each part comes with a few one-press changes, and clicks while you point never press your app's own buttons.",
    where: "Builder: \"Point\"",
  },
  pointertail: {
    sentence: "It shows an Agent run, a download, a timer or voice, and rests at the edge of the pane when you stop moving. Press and hold it, or press Shift+Esc, to stop or steer a run. It approves nothing itself.",
    where: "Everywhere in the window; the command bar: \"Show running work beside the pointer\"",
  },
  pointlive: {
    sentence: "Point at a part inside an app, or at the top bar, and a plain on/off or list setting changes in the panel, with Undo. The Agent's own settings never change here; they only open their page.",
    where: "The pointing panel on a part inside an app (needs \"Change it by pointing\")",
  },
  policyread: {
    sentence: "Each line says what a rule changes for you, where it comes from and who enforces it. Admins see the same lines change as they edit, marked where a draft is stricter or looser. It only reads: nothing is saved or sent.",
    where: "Portal › Home, and Portal › Policies for admins",
  },
  pond: {
    sentence: "Each part of Mini is a creature: its size is its memory and its ripples are its processor use. One that uses more than expected turns warm, and a sentence says why. List shows the same as text.",
    where: "System Monitor › Diagnostics",
  },
  porthole: {
    sentence: "The live preview in the chat follows an Agent run through every app it opens, keeps the places it has been, and stays a while after the run ends.",
    where: "Agent, in the chat with the run",
  },
  ports: {
    sentence: "While you draw a line, the shapes near your pointer show a dot on each side; aim at one and the line lands on that side and stays there.",
    where: "Canvas, drawing lines",
  },
  pour: {
    sentence: "Move near the button to open it. Its sheet holds the shapes you add most, and a new one lands in the middle of the view. Drag shapes onto the button to keep them there for later.",
    where: "Canvas, the top of the board (or Alt+A)",
  },
  pourbuilder: {
    sentence: "Its sheet holds the blocks that fit what you are making, and a new one lands on the page. Drag blocks onto the button to keep them there for later.",
    where: "Builder, the top of the visual studio (or Alt+A)",
  },
  pourcreative: {
    sentence: "A small Add pill rests at the top of a session's board. Pick a lane and its Add box pours out of the pill, ready to type; cards dragged onto the pill are kept in its pocket to pour back as new cards.",
    where: "Creative, the top of a session's board (or Alt+A)",
  },
  practice: {
    sentence: "Make an action like creating a ticket, say how the site might answer, then save it as a recipe. Nothing you do on the copy reaches the site. Private tabs are never read, and what you typed is left out.",
    where: "Browser menu: \"Practice copy of this page…\"",
  },
  premended: {
    sentence: "When something goes wrong, Mini says what happened, what is still safe, and the one thing to do next.",
    where: "Error messages across Mini",
  },
  printnote: {
    sentence: "Print the open note, or save it as a PDF from the print window. Headings, to-dos, tables and pictures come out in black on white, with a page number and none of Mini around them.",
    get where() { return `Notes: a note's More, "Print or save as PDF", or ${formatShortcut("Mod+P")}`; },
  },
  projectdesk: {
    sentence: "Go into a project and its open files and terminals come back, with the cursor where it was; leave, and your other tabs are back. Nothing is closed, and commands keep running. Find, compare, copy setup files and run a command across your projects too. Names stay on this device, and the Agent is told nothing new.",
    where: "The front of the tabs in Editor and Terminal, once you have a project",
  },
  projectevents: {
    sentence: "Put events of your schedule in the projects of your sidebar, and see there when each one is next. In Schedule, one press shows only the project's events. It stays on this device: nobody else sees which events you put in, and the Agent is not told of them. It needs Projects to be on.",
    where: "Schedule: open an event, More, Add to project…",
  },
  projects: {
    sentence: "Group pages, notes and chats into projects, and turn the sidebar into the one you are working on. Deleting a project deletes nothing in it. It stays on this device: your team sees only a thing you press Share on, and by itself the Agent, with the AI model you chose, sees only names. Private tabs never go in.",
    where: "Sidebar: Projects, above the list",
  },
  pulledaway: {
    sentence: "When you pause a focus block, a row of small buttons asks what it was. One press keeps it with the block, and Where your time went says what pulled you away most in the week.",
    where: "Focus, under the timer while a block is paused",
  },
  quickinsert: {
    sentence: "Type / in a note for a small menu that adds a heading, to-do, list, table, date and more, or [[ to link another note. Pasted spreadsheet cells become a table, and an address pasted over words makes a link.",
    where: "Notes, in a note's text: type \"/\" or \"[[\"",
  },
  quicklook: {
    sentence: "Press Space on a file to see it large over the list, and the arrow keys for the next one. Pictures zoom, documents scroll, sound and video play. A details panel gives a file's size, date and more, what a folder holds in all, and the totals of picked files.",
    where: "Files: Space on a file, or the eye and the panel beside an open file's name",
  },
  quiet: {
    sentence: "For a set time Mini holds back notices, missed notices and agent requests that can wait, and when it ends tells you exactly what it held, from whom, and what it let through and why. Nothing is answered for you.",
    where: "Top bar: Controls › Quiet hour, or the command bar",
  },
  quietcards: {
    sentence: "A started card that nobody has edited or moved for a while says so, such as No change in 9 days, and Filters gets a Gone quiet chip while there is one. You choose 3, 5, 7 or 14 days.",
    where: "Board, on the cards and under Filters",
  },
  quietdial: {
    sentence: "While a focus block runs, choose what the dial and the window title show: the full clock, minutes only, or just the ring. The exact time shows when you point at the dial or press it.",
    where: "Focus, the small menu under the dial while a block runs",
  },
  rapid: {
    sentence: "Write one sentence in Builder and see several versions side by side, each running. Builder makes them itself, with no model, so they appear at once. Pick one as your draft, or ask for more like it.",
    where: "Builder: \"Rapid\"",
  },
  reactions: {
    sentence: "There are five reactions, counted under the card, and everyone can see who gave them. While votes are hidden, you see only your own reactions.",
    where: "Creative, under each card's text",
  },
  readaloud: {
    sentence: "Listen to a PDF from the page you are on, with the sentence being read marked, using only a voice on this computer.",
    where: "Reader, open a PDF, More › Read aloud",
  },
  readingtable: {
    sentence: "A note with a row for each PDF or page and a column for each question. Words you select while reading go in a cell with one press, and their number there opens them where you found them. No model is asked.",
    where: "Reader's start screen, a Browser collection's More, or a note's Sources: \"Compare in a table\"",
  },
  readinside: {
    sentence: "A recipe can read a PDF, Word, Excel or PowerPoint file and find the date, the sender and the total on an invoice, with no AI. Ready-made ones file each invoice by who it is from, keep a list of your bills, or have the Agent summarise each document that arrives. Turn on “Start a recipe from a file, an event or a download” too, so that they start by themselves. An agent can’t read documents this way.",
    where: "Recipes, Routines: Start from a ready-made one",
  },
  readto: {
    sentence: "Pull a ribbon down to where you will stop in a long PDF, by chapters and minutes. Then start, or set a time aside for it on your Schedule. The ribbon shows what is left, and a line on the page marks your stop.",
    where: "Reader, with a PDF of five pages or more open: the ribbon at the top right, or More › Read to here…",
  },
  recall: {
    sentence: "Mini keeps a dated record of your pane layouts on this device, so you can find a setup you half remember.",
    where: "Search: \"Layouts I had\"",
  },
  recdo: {
    sentence: "Press Record, do the task, then Stop. It records app actions with what you type in them, the apps you open and pages in Browser, never private tabs, passwords, card numbers or codes. Nothing is sent. It runs only when you say, and asks again before a step that sends or deletes.",
    where: "Command bar: \"Record a recipe\" (needs the Recipes app and the classic top bar)",
  },
  receipt: {
    sentence: "A plain receipt of what Mini keeps on this device today, each line with how many, where, for how long and a Forget button.",
    where: "Settings › Privacy and security › Privacy and data, and the command bar: \"See what Mini keeps on this device\"",
  },
  recipeideas: {
    sentence: "Recipes notices the actions you do again and again, and offers them as a recipe to look over. It reads only which actions you used, on this device, and nothing is saved until you press Save.",
    where: "Recipes, a fold above the recipes when something repeats",
  },
  recipeshere: {
    sentence: "Open the command bar over an app and pick from the recipes that use it, yours and ready-made.",
    where: "Command bar over an app such as Browser or Notes, Recipes for Browser",
  },
  recipewhen: {
    sentence: "Besides what happens in an app, a routine can start when a file arrives in a folder, before an event on your Schedule or when a download finishes. Try it first to see what would have started it. Every run says why it started, and it works while Mini is open.",
    where: "Recipes, a routine: When",
  },
  reel: {
    get sentence() { return `Roll the first word to Tabs, Notes, Files, Chats and more, and get what it finds as cards that name their app. Roll it to Themes to try each one on; ${keyWord("Enter")} keeps one.`; },
    get where() { return `Command bar (${formatShortcut("Mod+K")}): ${formatShortcut("Alt+ArrowUp")} or ${formatShortcut("Alt+ArrowDown")}, or roll the word`; },
  },
  rehearse: {
    sentence: "Point at a step and Mini plays it on your screen: a drawn hand goes to the real button and shows where the result will land. Nothing is changed. Steps tick themselves as you do them, and a company theme can choose them.",
    where: "Foot of the sidebar, or the command bar: \"Getting started\"",
  },
  relatednotes: {
    sentence: "Up to three notes that are not linked yet show under the open one, each with the words or tags they share. Press Link to add one, with Undo. Worked out on this device, with no model.",
    where: "Open note: \"Related notes\" under the text",
  },
  remotehand: {
    sentence: "Drag to point and tap to click, inside Mini only and not while it is locked. It can press Don't allow, but never Allow, Approve or anything that sends, pays, deletes or signs. Unpairing the phone stops it at once.",
    where: "Remote on your paired phone: the Trackpad tab; on your computer, the blue cursor labelled with your phone",
  },
  repeatrun: {
    sentence: "Have a command run again each time you save in the Editor or a file changes in its folder. It runs that one command in that one session until you press Stop or type there. Commands that delete, publish or reach other computers are not offered.",
    where: "Terminal, More › Run this again when files are saved, and a right-click in the terminal",
  },
  repeatweek: {
    sentence: "Repeat a week lists the single events of a week that you host or are on, and makes the ones you tick again in another week at the same times, with one undo.",
    where: "Schedule, More menu: Repeat a week…",
  },
  replacefiles: {
    sentence: "Find in files gains Replace. Leave out the matches you don't want, and one button changes the rest. Files that changed meanwhile are left alone and named, and Undo puts everything back.",
    get where() { return `Editor: Find in files (${formatShortcut("Mod+Shift+F")}), "Replace"`; },
  },
  replay: {
    sentence: "Rewind an Agent conversation to an earlier message, taking back the file changes made after it, with an undo.",
    where: "Agent chat: a message's \"Rewind to here\"",
  },
  restofday: {
    sentence: "When a block takes longer than planned, see where the rest of today would go, then move it in one press. Only time you set aside moves; meetings stay.",
    where: "Schedule, More menu: Running late…",
  },
  review: {
    sentence: "Review a board together like a live prototype: edit any shape right on the canvas, and pin comments to the exact shape they are about.",
    where: "Canvas, More menu: Inspect",
  },
  reviewthrough: {
    sentence: "A comment of a review can become a task on the project's board, and then says how that task stands, who has it and when it is due. The top of the review says how many comments are settled. Go over the open ones together in a new event in Schedule.",
    where: "Reader, with a review of the project in front open: under a comment, at the top of the review, and its More button",
  },
  reword: {
    sentence: "Choose some words in a note and have your model fix the spelling, make them shorter, clearer or friendlier, or change them the way you say. You see what goes and what comes, word by word, and nothing changes until you take it. Only the words you chose are sent.",
    where: "Open note: choose some words, then \"Reword\"",
  },
  rim: {
    sentence: "A thin line in the pane's header: orange means the pane is working, blue that it waits on you, green that it listens, each with its own small mark. It goes out while you are Presenting, sharing or away.",
    where: "Pane headers, or the top bar when one view fills the window; the command bar: \"Light on busy panes\"",
  },
  river: {
    sentence: "Schedule draws the day as one line of events, and free time between them says how long it is. Drop a Board task into free time to plan it, with an Undo. That block stays on this device, and in a shared schedule only you see what it is.",
    where: "Schedule, the At a glance view",
  },
  rollcall: {
    sentence: "Press the faces on a shared board to see who is here, what each is doing and where, and go to them.",
    where: "Canvas, the top of the board",
  },
  round: {
    sentence: "Whoever runs the session starts it for everyone. Other people's new cards wait face down in their lane and turn over when the time is up. This is a courtesy, not a lock: anyone with this switch off still sees the cards.",
    where: "Creative, in a session's More menu",
  },
  roundup: {
    sentence: "Adds a Round-up button that gathers one week's check-ins from everyone into a single page, by person or by section, to read or copy.",
    where: "Check-ins, beside Recent check-ins",
  },
  routineweek: {
    sentence: "See the next seven days of routines at a glance, with what ran today and how it ended, and which ones start together.",
    where: "Recipes, Routines: Week",
  },
  runandfix: {
    sentence: "The errors are listed under your text and marked on their lines, and you can hand any of them to the Agent. Tests, also one alone from the mark beside its line number, and other commands run in a Terminal tab you can open, and nothing runs until you press it.",
    get where() { return `Editor status bar: "Run…" (${formatShortcut("Shift+F9")}); the margin beside a test (${formatShortcut("Mod+F9")})`; },
  },
  runcard: {
    sentence: "The card on your paired phone shows titles and progress, never page or file content. Stop takes two presses, and edits so far stay on your computer. You can also skip a step or slow it down; it cannot approve anything.",
    where: "Remote on your paired phone: the top of Controls",
  },
  rundetail: {
    sentence: "Open one of a routine's runs to see what each step returned, and what is new, gone or different since the last run that worked.",
    where: "Recipes, Routines: open a routine and press a run",
  },
  runerrors: {
    sentence: "When a command in Terminal fails and names lines in your files, those lines are marked in the Editor and the status bar counts them. Go from one to the next with a key, also across files, and see what is left after the next run. It never runs a command by itself.",
    get where() { return `Editor status bar: "Last run: 2 errors", or ${formatShortcut("F8")}`; },
  },
  runtime: {
    sentence: "While a command runs that has run before, its status says about how much time is left. You can also put a command on your Schedule at an open time: open that event and Terminal puts the command at the prompt, in its folder. Nothing runs until you press Enter.",
    where: "Terminal, the status in the tab bar, and More › Plan the last command…",
  },
  saidanddone: {
    sentence: "One line above the check-in form says which of your last Up next lines are done, under way, blocked or not started. Press a line to open its task, or carry the rest into this check-in.",
    where: "Check-ins, above the form",
  },
  sametab: {
    sentence: "When a web link you press in another Mini app opens in Mini's Browser and that page is already open, you get that tab, not one more. One press opens a second copy, or the other part of the page the link points to. What you typed on the page stays. A link for your computer's own browser still goes there.",
    where: "Browser, when you press a link in another Mini app",
  },
  sayedit: {
    get sentence() { return `Select lines, or put the caret in a function, press ${formatShortcut("Mod+Shift+I")} and say what should change. The model you chose answers with new lines, shown next to the old ones, and nothing in the file changes until you press Keep. On an empty line it writes something new. Before the first time you see what is sent.`; },
    get where() { return `Editor: ${formatShortcut("Mod+Shift+I")} in the text, or Change… in the bar over selected lines`; },
  },
  sayitshort: {
    sentence: "Shows each check-in as short lists of what is completed, up next and blocking, with counts, and folds long lists until you press Show all.",
    where: "Check-ins, under Recent check-ins",
  },
  sayland: {
    sentence: "Say or type it in Remote. It lands as a line in that room's Notes, or as a draft the Agent never sends. To match it, your computer shares your Room names and a few words from their recent items with your paired phone. Speech is used only where the phone recognises it itself.",
    where: "Remote on your paired phone: the Capture tab; on your computer, the Room's Notes",
  },
  scripts: {
    sentence: "See what your project can run (package.json scripts, make targets, just recipes, cargo commands and others) and run one with a press. Every row shows the exact command, and how it ended the last time. The files are read only when you open the list, and nothing leaves this computer.",
    get where() { return `Terminal, More › Run a script…, or ${formatShortcut("Mod+Shift+J")}`; },
  },
  seams: {
    sentence: "When you move something from one pane to another, Mini remembers the link between them for the session.",
    where: "Between panes",
  },
  seasons: {
    sentence: "Each part of the week has its own room, rooms at the top of the list, start page and Do Not Disturb. Mini changes on your schedule or when you say, tells you which is on and why, and offers Go back. Stays on this device.",
    where: "The season chip in the top bar, and Settings › General: \"Seasons\"",
  },
  secondclock: {
    sentence: "Shows one more city's time beside each hour in Week and Day, and under an event's start and end, with the day when it is another one there.",
    where: "Schedule, Week or Day: the clock button above the hours",
  },
  seevalue: {
    sentence: "Put the cursor on a variable and the Editor adds one line of code that prints it. Run your program in Terminal and the value stands beside that line, with how often it ran. Take the lines out one by one, or all of them in one press.",
    get where() { return `Editor: right-click a variable, or ${formatShortcut("Shift+Alt+V")}`; },
  },
  sendplace: {
    sentence: "The Send to… window can also send a text, a link or an event to an app in another of your projects or workspaces.",
    where: "Any app's Send to… window",
  },
  sentenceapp: {
    sentence: "Each phrase lights the part of the app it made, and Builder says what it could not make. One page shows what the app can touch and who gets it. Nothing is written or sent until you press Submit, and only you get it.",
    where: "Builder: \"From a sentence\"",
  },
  sessionnote: {
    sentence: "Choose the commands to keep from a terminal session, see the exact text with values that look like secrets taken out, and open it in Notes to save.",
    where: "Terminal, More › Save this session as a note…",
  },
  setuptalk: {
    sentence: "Start a new app in Builder with a short conversation: it asks one thing at a time, a card beside it fills in as you answer and every field stays yours to change, and nothing changes until you press Create app.",
    where: "Builder: \"Set up by talking\"",
  },
  severaltasks: {
    sentence: "Select more than one task, then move them, hand them to someone or change their due date in one go. Tasks that need a review or wait for unfinished work are left alone and named.",
    where: "Board, point at a card and tick its box, or More, then Select tasks",
  },
  shades: {
    sentence: "The Agent's message box changes with the run: a live line of what it is doing and how it ended, a request or short question waiting for you docked on top, dictation, and your tools as chips.",
    where: "Agent, the message box",
  },
  sharedfiles: {
    sentence: "Put a copy of a file where your team can look at it, comment and save their own copy. Nothing is shared until you press Share, and you can stop at any time. Files can go in groups, everyone sees who opened one and what an update changed, and you can ask for a file. Send to… in other apps puts words there too.",
    where: "Files, in a team workspace: a file's More, \"Share with …\"; the folder's More, \"Shared files\", with \"Ask for a file…\" in it; and \"Share with …\" under the list with several files picked",
  },
  sharefree: {
    sentence: "Copy my free times lists your open times in working hours over the next 3, 5 or 10 working days. Leave some out, then copy a short text with days and times only.",
    where: "Schedule, More menu: Copy my free times",
  },
  sinceyou: {
    sentence: "When you come back to a board after half an hour or more, one line says what changed since this device last had it open, and Show them keeps only those cards on screen.",
    where: "At the top of a board you come back to",
  },
  sitecards: {
    sentence: "A card can show unread mail, a pull request's checks or a price. To make your own, choose Make a live card from parts of this page… in the Browser's More menu. It reads only a tab that is awake, never a private one, and what it reads stays on this device.",
    where: "Sidebar: website tabs and pinned icons",
  },
  siteswait: {
    sentence: "Choose sites in Focus. While a block runs, a page on one of them is kept for later: a calm card stands in its place, with a way back and a way to open it anyway for 5 minutes. When the block ends, Focus lists what it kept. Everything stays on this device.",
    where: "Focus, under the Start button, and the Browser, in place of the page",
  },
  smallpdf: {
    sentence: "Makes a small copy of a heavy PDF on this device: for a screen, or under the size a form allows. It says what makes the file heavy, and you can compare each page with its copy.",
    where: "Files: a PDF's More, \"Make it smaller…\", or with PDFs picked, their More: \"Make PDFs smaller…\"",
  },
  speakernotes: {
    sentence: "Write what to say over each slide, and read it while you present, with the next slide and your pace beside it.",
    where: "Canvas, presenting",
  },
  spendpace: {
    sentence: "A sentence and a thin bar say about how much you will have spent by midnight, or when you reach your daily limit, at the pace so far. It waits until an hour into the day.",
    where: "Agent: Issues, under today's background AI spend, and the Background AI settings page",
  },
  spotlight: {
    sentence: "Ask everyone on a board to follow you; each person chooses Follow or Not now.",
    where: "Canvas, the command menu",
  },
  sprout: {
    sentence: "One selected shape shows a + on each side; point at one to see the next shape, click to add it joined by an arrow.",
    where: "Canvas, selected shape",
  },
  stacks: {
    sentence: "Similar Creative cards can sit in a pile under one card, so a crowded lane reads as a few themes. Drag a card onto another, or use Stack onto in its menu; the top card counts what is under it and opens to show the pile.",
    where: "Creative, on each lane's cards",
  },
  stain: {
    sentence: "Text the Agent read on a web page keeps a mark, and a request that would send that text somewhere says so before you answer it.",
    where: "Agent requests",
  },
  stepfails: {
    sentence: "Choose for each step of a recipe whether a run stops, tries again or carries on without it. Only steps that just read are tried again, so nothing is done twice.",
    where: "Recipes, edit a recipe: under each step",
  },
  stepnarrate: {
    sentence: "Choose Each step under How much to say. Voice says short step titles, never what a step saw or wrote. The titles go to the voice you speak with, so a speech provider you picked receives them as text.",
    where: "Voice settings and Settings › Voice: How much to say",
  },
  stickycmd: {
    sentence: "While you scroll back through long output, one line at the top says which command printed it and how it ended. Press it to go to where that command starts.",
    where: "Terminal, scroll back inside long output",
  },
  stream: {
    sentence: "Everything you jot down in Notes shows as one timeline with your #tags as lists; read-only companions reply under an entry and link back to what you wrote before, and any entry can come back to you later.",
    where: "Agent › Stream",
  },
  street: {
    sentence: "Your organisation's apps come first, with who approved them, and blocked versions are boarded up. Press a shop to see what the app can touch. Adding one opens the usual review. Plain list is one press away.",
    where: "Library › Apps: Walk the street or Plain list",
  },
  study: {
    sentence: "Select words on a PDF's page to keep them. Each passage stays lit on the page and gets a card for your own words. Map the cards in Canvas, search them across PDFs, or send them to Notes or the Agent. Kept on this device.",
    where: "Reader, the Excerpt button beside selected words, and More › Study this PDF",
  },
  studyreview: {
    sentence: "Each passage is covered where you read it. Recall it from your own words, then say how well you did, which sets when it comes back. Needs Study to be on. Kept on this device.",
    where: "Reader, Review in the Study panel",
  },
  surface: {
    sentence: "It is one note, not a copy. Deleting it in one place leaves the others. Only notes and boards on this device are linked, never a team's board. Turning this off forgets the links and keeps every note, sticky and card.",
    where: "Notes: \"Put on a canvas\", \"Put on a board\", \"Also on\" above a note and the \"Also on…\" menu; Canvas: \"Also on\" and \"Put in Notes\" on a selected sticky; Board: \"Also on\" on a card, in the Table and Timeline views and in its sheet, with \"Put in Notes\"",
  },
  tabcards: {
    sentence: "Rest the pointer on a tab in the sidebar for half a second, or move to it with the keyboard, and a small card opens beside the row.",
    where: "Sidebar: tab rows",
  },
  tableask: {
    sentence: "In Preview, press a table's heading to sort it, read what its number columns add up to, and ask it something in plain words. The answer opens under the table, and one press keeps it in the note. Looking never changes the note, and no model is called.",
    where: "Open note: Preview, under a table",
  },
  tablemath: {
    sentence: "Rest on a column of figures in a PDF and its total is pencilled under it, with a tick when the PDF's own total adds up. Drag over part of the column to add up only those cells, or open the whole table in Tables.",
    where: "Reader, point at a column of figures, and More › Tables in this PDF",
  },
  tabletrooms: {
    sentence: "The Rooms button opens your rooms as cards, and a swipe along the bottom edge moves to the next one. Two panes stand side by side and a third slides in from the right. A wide window with a mouse stays as it is.",
    where: "The Rooms button in the top bar at tablet sizes; the command bar: \"Show rooms as cards\"",
  },
  tagbots: {
    sentence: "Add your own bots to a canvas and tag one with @ in a frame comment: it reads the thread and what is in the frame, and answers there, for everyone on the board to read. Only comments you write start your bots.",
    where: "Canvas › Comments",
  },
  take: {
    sentence: "Take the cards you choose, or only a session's shape, to another of your projects, or bring cards from a session there into the one you are in. You see everything before it is added, and nothing changes where the cards came from. A team's cards stay in its organisation.",
    where: "Creative, in a session's More menu and on the bar over chosen cards",
  },
  talkpoint: {
    sentence: "While you talk to Mini, click to pin things and draw around them, and the Agent gets your words with the marks.",
    where: "Voice, while it listens",
  },
  tallies: {
    sentence: "Each frame's name shows how many things it holds, with a thin bar of their colours, so a column of done and doing notes reads as progress at a glance.",
    where: "Canvas, frames",
  },
  tape: {
    sentence: "Mini keeps a film of your desk on this device for 30 days: which panes stood where and each page's address, never what was in them. Rewind the desk and put it back like it was.",
    where: "Command bar: \"Rewind the desk\", and the desk history at the foot of the sidebar",
  },
  taskcode: {
    sentence: "Say which task of your Board you are working on, and the Editor remembers the lines you change for it. One press lists them, here or on the task. With Review and commit on, a commit names its task, for anyone who can read it. The rest is kept on this device.",
    get where() { return `Editor: More, "Work on a task…" (${formatShortcut("Shift+Alt+J")}); a task on the Board: "Code"`; },
  },
  taskline: {
    sentence: "Type “Write the launch post, 2 hours tomorrow at 3, due Friday @Asha” as a new task, with #label or !high for a label or a priority. Chips show what was read; Enter sets the date and person and puts the time on your Schedule, where only you see it. One Undo takes it all back.",
    where: "On a board you can change: New task, or Add task under a column",
  },
  taskseverywhere: {
    sentence: "My tasks shows your open tasks from every workspace you have in one list, by day: each organisation's on every account, and your personal boards'. Press one to open it on its own board.",
    where: "Board: My tasks in the sidebar, Everywhere",
  },
  tasksfromlist: {
    sentence: "Paste or type several lines, check them as tasks, and add up to 50 at a time to a column you choose, with @name and due Fri at the end of a line read as who and when.",
    where: "On a board you can change: More, then Add from a list",
  },
  teammarks: {
    sentence: "Share the passages you highlight in a PDF, and your notes, with teammates who have the same file. You see each other's on the page and in the reading view, and can reply.",
    where: "Reader, with a PDF open in a team workspace: More, \"Share highlights with …\"",
  },
  teamnote: {
    sentence: "Adds Today to a team's notes: everyone who presses it lands in the same note, titled with the date. Write my line puts your name at the end, ready to type, and arrows walk between the days.",
    where: "Notes in a team workspace or project, top of the list: \"Today\"",
  },
  termatwork: {
    sentence: "Each terminal is called by what runs in it, such as Vite, localhost:5173 or Tests: 2 failed, and grouped by project and branch, what needs you first. One press shows all of them as small pictures: find words in what they printed, run a command again, or close several. Only the short names are kept.",
    get where() { return `Terminal: the tabs and the Sessions list, and ${formatShortcut("Mod+Shift+R")} for all sessions at once`; },
  },
  termcard: {
    sentence: "Press the status pill for a small card about the last command: how long it took, when it ended and where. When the output holds a table, such as docker ps, a CSV file or JSON, open it in Tables or copy it into any spreadsheet. Save the run to Notes, run it again, or ask the Agent when it failed. Nothing is saved or sent until you press.",
    where: "Terminal, the status pill beside the tabs, or More › About the last command…",
  },
  termdrop: {
    sentence: "The paths go in at the prompt, quoted for your shell, and nothing runs until you press Enter. The files are never read or sent. Dropped text is pasted, and Mini asks first when it has several lines.",
    where: "Terminal, drop a file on the prompt",
  },
  termsay: {
    sentence: "Your own commands and common failures need no model. For the rest, when you press, your model gets your words with your system, shell and folder name, or the failed command and the end of what it printed. Mini takes out what looks like secrets but can miss some. Nothing runs until you press Enter.",
    get where() { return `Terminal, More › Say what you want done…, or ${formatShortcut("Mod+Shift+I")}, and the button beside the status pill after a command fails`; },
  },
  termsetups: {
    sentence: "Save the tabs, splits and folders you have open under a name, and open them all again in one press. A saved command is put at the prompt and never run.",
    where: "Terminal, More › Save these tabs as a set-up… and Open a set-up…",
  },
  termsexplained: {
    sentence: "Rest on a term a PDF defines, or a short form such as SLA, to see the PDF's own words for it, the page they are on and the way back.",
    where: "Reader, point at a term, and More › Terms in this PDF",
  },
  testagent: {
    sentence: "Ask Mini's Agent in a chat to run a collection from Tests. Mini asks you before every single run and shows what is sent and to which servers. The Agent hears what passed and what did not, never the answers. Assistants outside Mini, other apps and runs with nobody there cannot ask.",
    where: "A chat with the Agent: \"Run my Orders tests\"",
  },
  testcompare: {
    sentence: "Send the same collection in Tests to two servers, such as the test one and the live one, and see which answers differ, each in a sentence. What changes on every call is left out. Only requests that read are sent, unless you say yes to the others.",
    where: "Tests: a collection's More, \"Runs and ways to run\", then \"Compare two servers\"",
  },
  testpretend: {
    sentence: "A collection in Tests answers your own program in place of the real server, with answers you kept. Make it slow, failing or down on purpose, and see each call. Only this computer can reach it, only while Tests is open, and only you can start it.",
    where: "Tests: a collection's More, \"Runs and ways to run\", then \"Pretend to be this server\"",
  },
  testrows: {
    sentence: "Give a collection in Tests a table of values, pasted from a spreadsheet or a .csv file. Run all goes through it once for each row, up to 200, and shows what passed. When failed rows share a value, it says so. Passwords and keys in the table are not saved.",
    where: "Tests: a collection's More, \"Runs and ways to run\", then \"Once for each row\"",
  },
  testwatch: {
    sentence: "A collection in Tests runs from every 15 minutes to once a day while Mini is open. You are told when it starts failing and when it works again. A request that changes data, or that Mini would ask you about, is never sent by itself. No agent and no model is used.",
    where: "Tests: a collection's More, \"Runs and ways to run\", then \"Run by itself\"",
  },
  thumbreach: {
    sentence: "When one lane shows at a time, a small bar at the bottom has the lane before and after, Add a card and, once the live session has started, Raise hand.",
    where: "Creative, the foot of a session in a narrow window",
  },
  tide: {
    sentence: "Notices pause while you point at or focus them, show how long they will stay, and keep their undo open a little longer.",
    where: "Notices",
  },
  tideline: {
    sentence: "Notices that run out while you are away collect in a thin line at the bottom of the window, so you can catch up on them.",
    where: "Bottom edge of the window",
  },
  tidesnooze: {
    sentence: "A request that needs your OK can't be swiped or closed away: you answer it or snooze it for 10 minutes, and it says how long it has waited. Snoozing never answers it.",
    where: "Request notices (needs \"Notices that wait while you read\")",
  },
  tidytags: {
    sentence: "See every tag you use and how often. Rename one everywhere, join two that mean the same, or take one off all its notes. Notes points out tags that differ by a letter. One Undo puts a change back.",
    where: "Notes list: \"Tags\"",
  },
  tidyup: {
    sentence: "After Tidy up, a small note offers colour columns or most votes first, or puts everything back.",
    where: "Canvas, Arrange",
  },
  tilt: {
    sentence: "Pinned app tiles in All apps lean a little toward the pointer as it moves over them, catch a soft light where it is, and spring back when it leaves. Touch, dragging and reduced motion keep them still.",
    where: "All apps, the Pinned group",
  },
  timesplit: {
    sentence: "A strip above each run shows its time from start to end, and a sentence says how long each part took. While a run waits on your answer, it counts how long it has waited.",
    where: "Agent: a run's details, above the trace",
  },
  todaynote: {
    sentence: "Today opens a note titled with today's date, made the first time you press it. To-dos left open in your last daily note come over in one press, with Undo, and arrows walk between the days. Journal shows your days on a calendar, with moods, questions to start from and a look back. For notes on this device.",
    where: "Notes list: \"Today\" and \"Journal\"",
  },
  todos: {
    sentence: "Every open checkbox from all your notes on one page, grouped by the date in the line. Tick one there and it is ticked in its note, with Undo for a few seconds; press its words to open the note at that line.",
    where: "Notes list: \"To-dos\"",
  },
  todowho: {
    sentence: "Type @ in a to-do of a team's shared note and pick who does it. They are told once in their inbox when the note is saved, and it leads them to the to-do. Preview shows a small face by the name, and a line over the note says how many are yours. The name stays plain text in the note.",
    where: "Open note of a team: type @ in a to-do; then \"2 to-dos here are yours\" over the note",
  },
  together: {
    sentence: "The person steering sends a card or their own words, then the turn passes on. Nothing builds until the person whose Builder it is presses Build it. Builder's own Build together from Creative switch must be on.",
    where: "Creative build sessions, above the lanes (More › Build an app together)",
  },
  togetherbuilder: {
    sentence: "It builds only after you press Build it in the Creative session. The group sees the planned steps, the part being changed and a sketch of the app's screen, and who made it: never the app's code or your other apps.",
    where: "Builder, when a Creative session sends a build",
  },
  touch: {
    sentence: "Before you install an app, see a map of what it can reach, with anything sensitive lit in amber. Settings › Privacy and security › Privacy and data shows the same map for every app you have, with Revoke where it can be undone.",
    where: "Installing an app, and Settings › Privacy and security › Privacy and data",
  },
  trailbuilder: {
    sentence: "An app made from a board or a session shows the whole path the work took, under its name, each stop opening it there again, and Send to… carries the path on. The path is kept with the app on this device.",
    where: "Builder, under the name of an app made from another app",
  },
  trailcanvas: {
    sentence: "A line of chips shows each stop, and pressing one opens it again. Make an app from this and Start a session about this carry the path on. The path is kept on this device.",
    where: "Canvas, the notice after something arrives on a board",
  },
  trailcreative: {
    sentence: "The path shows under the session's title, and pressing a stop opens it again. Put on a board and Make an app from this carry the path on. It is kept with the session on this device.",
    where: "Creative, under the title of a session started from another app",
  },
  translate: {
    sentence: "Press Translate page and the page's own words change into your language where they are. Its text goes to the AI model you connected, only when you press, and never from a private tab. Hold Control over a passage to see its original words, or bring the whole page back in one press.",
    where: "Browser menu: \"Translate page\", and the command bar",
  },
  turn: {
    sentence: "Drag just outside a corner of a selected shape to turn it, with the angle shown as you go; Shift turns it in 15 degree steps.",
    where: "Canvas, selected shape",
  },
  twofiles: {
    sentence: "Puts one file beside the file you write in, to read while you work. It follows edits to it as they happen, and Swap trades the two places. The second file is read only.",
    where: "Editor: More, \"Keep this file beside\"",
  },
  typedfields: {
    sentence: "A number shows its range, like 2 to 60, and structured text (JSON) says what is wrong with it. Only settings whose app asks for such checks change. Nothing is sent.",
    where: "Library › an app › Settings",
  },
  typedkept: {
    sentence: "A long reply isn't lost when a page reloads or a tab closes: Mini offers your words back. Text in larger boxes is kept on this device, sealed, for 14 days. Never passwords, cards, codes, ID numbers, sign-in or payment forms, private tabs or the Agent's tabs. Turning this off deletes what was kept.",
    where: "Browser, beside the address when you come back to a page; Browser menu: \"Things you typed…\"; Site information, for one site",
  },
  typeevent: {
    sentence: "New event first shows one line that turns plain English, such as “Design review Tue 3pm 45 min with Asha” or “Dentist Friday all day”, into a filled event form to look at before you save.",
    where: "Schedule, press New event",
  },
  typeset: {
    sentence: "Footnotes move to the margin and an article can be read as pages. Pinch it to shorten it, or press Rewrite for me. Shortening and rewriting send the article to your AI model; a private tab asks first or is left out.",
    where: "Browser, in Reader",
  },
  unfold: {
    get sentence() { return `Any key or click ends the opening. ${isApplePlatform() ? "The menu bar icon moves" : "On Windows the tray icon moves"} too: it turns while Mini works, hops when something needs you and closes its eyes while paused. With reduced motion it stays still.`; },
    get where() { return `Each time Mini starts, and at its ${isApplePlatform() ? "menu bar" : "tray"} icon; turning it on here plays the opening once now`; },
  },
  versions: {
    sentence: "In Builder, a row of small pictures above the chat shows every version of your app. Press one to go back to it; the later ones stay, faded, until you make a new change, and after that they are in History.",
    where: "Builder: above the chat",
  },
  videonotes: {
    sentence: "Write notes beside a long video while it plays. Each keeps its time, and a press takes the video there. Set the speed, repeat a part, keep a picture, or put it all in Notes. Notes stay on this device; a private tab keeps nothing, and the Agent's tabs are never read.",
    where: "Browser, beside the address while a page has a video longer than three minutes; Browser menu: \"Notes on this video\"",
  },
  voice: {
    sentence: "A screen reader hears what other people do in a Creative session, new cards, moves, votes and reactions, in short lines that never talk over each other: a burst becomes one line, news waits while you type, and Recently said lists everything said, with how much you want to hear.",
    where: "Creative, in a session (Alt+Shift+H, or More › Recently said)",
  },
  wakelater: {
    sentence: "A bot can set its own next run, with a note to itself, to follow up on something that is not ready yet. It runs under the same rules and limits as its schedules.",
    where: "Agent bots",
  },
  walkboard: {
    sentence: "Runs a stand-up from the board, one person at a time: what is in progress, blocked or overdue, done recently and next, with a quiet clock and a summary to copy. It changes no task and tells nobody.",
    where: "Board: More, Walk the board",
  },
  walkcheckin: {
    sentence: "The summary at the end of Walk the board also opens a small check-in form filled in from the walk: what is done, next and blocked, with who has it. You edit it, choose how it is going, and post it to the project's check-ins; nothing is sent before you press Post.",
    where: "Board: More, Walk the board, at the end under Summary",
  },
  watchwork: {
    sentence: "Soft dots and Builder's pointer show the part being changed, with a line that says how. Press Leave it on a part to keep it as it is. When the new version shows, each part says Changed or Kept.",
    where: "Builder: your app, while a change is written",
  },
  weekahead: {
    sentence: "Your week in one look: how full each day is, which Board tasks are due and what does not fit. From Thursday noon it shows the coming week. Press a day or a task to open it, or hide the card until next week.",
    where: "The top of the Dashboard",
  },
  weekboard: {
    sentence: "See the board's tasks by the day they are due, and drag a card to a day to give it that date. Tasks that slipped can be spread over the week: you see where each would go before anything changes, and one undo takes it back.",
    where: "Board, the view named Week",
  },
  weekreview: {
    sentence: "Looks back on your week from Friday noon: tasks you finished, what your meetings decided, time by what it was for and what is still open. Untick what to leave out, then make one note of it in Notes to edit and send, or copy it.",
    where: "The top of the Dashboard",
  },
  weekwent: {
    sentence: "Where the week went says how many hours of the week shown were in events you host or are on, how that compares with the week before, the longest open stretch, and what took the most time.",
    where: "Schedule, Week view, More menu: Where the week went…",
  },
  wentto: {
    sentence: "When you send a note, a task or an event to another app, Mini remembers on this device which app it went to, so you can open what was made from it. It keeps the apps and which item it was, never a title or any text. Nothing is remembered from a private tab or while you present, and turning this off forgets it all.",
    where: "Under an open note, task or check-in, and in the command bar: Actions on something you found",
  },
  whatholds: {
    sentence: "Under the readiness counts of a milestone, a list names the blocked, overdue and unapproved high-risk tasks and the open sign-offs behind them. Press a task to open it on the Board.",
    where: "Check-ins, Milestones, under the readiness counts",
  },
  wherechanged: {
    sentence: "Builder's pointer goes to each new or changed part and rings it for a moment. Move your own pointer and it steps aside. A line says how many places changed, and Show me plays it again.",
    where: "Builder: your app, after a change",
  },
  whohasroom: {
    sentence: "Shows each person's open tasks, on this board and the others you can open, beside their next two weeks: days away, hours busy and what is due. Hand a task to someone there, with an undo, and see who is away wherever a task is given to somebody. Nobody is ranked.",
    where: "An organisation's Board: More, Who has room, or the command bar",
  },
  whosin: {
    sentence: "In a shared project, a quiet line says how many people have checked in today or this week and who has not yet.",
    where: "Check-ins in a shared project, under Recent check-ins",
  },
  widgetglance: {
    get sentence() { return `Press ${formatShortcut("Mod+Shift+'")} to see all the widgets from your sidebar and top bar as one sheet of cards over what you are doing, with their buttons working. Press Escape and everything is as it was.`; },
    get where() { return `${formatShortcut("Mod+Shift+'")}, or the command bar: "Widgets at a glance"`; },
  },
  winpicture: {
    sentence: "The small window of Mini's tray icon can add a picture of a window, a part of the screen or the whole screen to your message. It is taken only when you ask, and you see it before you send it. Only on Windows.",
    where: "Mini's tray icon, Chat, the + under the box",
  },
  wipe: {
    sentence: "A line sweeps across the window and brings in the new theme. Hold both Shift keys to go back to the theme you used before, and let go before the line lands to stay as you are.",
    where: "Settings › Appearance, the Themes gallery, the Look panel, or both Shift keys held",
  },
  words: {
    sentence: "In Builder, click any text in your app and type over it. It changes at once, with no wait for the AI, and Undo still works.",
    where: "Builder: \"Edit text\"",
  },
  workhours: {
    sentence: "Set the hours you work, your days off and a time for lunch, once. Schedule, Board, Capital, Focus, the Dashboard and the command bar then offer you time inside them. Only you see them, and they stay on this device.",
    where: "Schedule, More menu: My working hours…",
  },
  workspacehistory: {
    sentence: "History in the Browser opens on the pages of the workspace you are in, and \"All workspaces\" shows the rest, each with the workspace it was opened in. From then on Mini notes the workspace of each page you visit, on this computer. No Agent or other app can read which workspace a page was opened in.",
    where: "Browser: History, over the list",
  },
  worktreeseed: {
    sentence: "Works for a new worktree thread when the project has a .mini/worktree.json file. You see it all first, and its setup script runs only if you tick the box. A change in a linked folder also changes the original.",
    where: "Agent: New chat with its own branch and folder",
  },
  wrapup: {
    sentence: "From 4 PM until midnight, a card lists what got done today, to read or copy. Tasks for today that are still open go to the next working day in one press, or next week, or stay, or are marked done, with Undo; on a team's board your team sees the new due dates. It shows what is first on Schedule tomorrow and takes one line for the next day, and in the morning one line says what came along. A task whose time today has passed can be planned again, and a check-in started.",
    where: "The top of the Dashboard, from 4 PM",
  },
  xray: {
    get sentence() { return `Site information counts the requests to each other site and what they fetched, and can outline what each one put on the page. Hold ${keyWord("Alt")} on a page to see the outlines. Only sites and counts are kept, in memory, until the page closes.`; },
    get where() { return `Browser, in Site information, or hold ${keyWord("Alt")} on a page`; },
  },
  yourpage: {
    sentence: "Keep the page you are building open in Browser. When it has an error, the Editor marks the line it comes from, also when the page is built from many files, and after each save it says whether the page took it in without errors. A plain page is loaded again by itself. Nothing is sent anywhere.",
    get where() { return `Editor status bar: "1 error on your page", or ${formatShortcut("F8")}`; },
  },
  zipfiles: {
    sentence: "Press a .zip to see what it holds and look at a file in it without unpacking. Files says what you already have from it, unpacks only what is new if you like, and makes zips too.",
    where: "Files: press a .zip file; \"Make a zip\" in a file's or folder's menu",
  },
  zoom: {
    sentence: "Pinch the Agent's chat and its long replies shorten in place with your model while the steps fold away; pinch again for one line each, spread to read it all. Code stays word for word, and nothing in the chat is changed.",
    where: "Agent, pinch the chat or the length switch at its top",
  },
  zoomout: {
    sentence: "Drag a pane from one room to another, with one Undo, or zoom into any room. Pages show as pictures taken when you zoom out, kept in memory only until Mini quits. Private panes are never pictured.",
    get where() { return `Command bar: "Zoom out to the desk", or ${isApplePlatform() ? "⌘⇧D (Ctrl+Shift+D)" : formatShortcut("Mod+Shift+D")}`; },
  },
};

const NOTHING: LabTold = { sentence: "", where: "" };
const saysItself = (lab: Lab): lab is Lab & LabTold => lab.sentence !== undefined && lab.where !== undefined;
/** The longer words of a lab, from its own entry or from here. */
export const labTold = (lab: Lab): LabTold => (saysItself(lab) ? lab : TOLD[lab.id] ?? NOTHING);
/** The labs whose words are here. */
export const TOLD_LABS = Object.keys(TOLD) as readonly LabId[];
