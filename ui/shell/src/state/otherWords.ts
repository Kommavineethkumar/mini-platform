// What people call the things in Mini when they do not know its names: the row an ordinary word stands for. Only words that
// the row does not already have in its own title or keywords, and only where one thing here is plainly meant ("mail" has no
// app, so it is not listed). The row's id comes first, as `buildItems` gives it (frame/Palette.tsx).
import * as MINI from "@mini/types/appIds";

export const OTHER_WORDS: Readonly<Record<string, readonly string[]>> = {
  [`app:${MINI.browser}`]: ["web", "internet", "website", "safari", "chrome", "firefox"],
  [`app:${MINI.teamboard}`]: ["todo", "to-do", "to do", "task", "tasks", "my tasks", "kanban", "ticket", "issue", "project board", "backlog", "deadline"],
  [`app:${MINI.editor}`]: ["code", "ide", "vscode", "source"],
  [`app:${MINI.terminal}`]: ["shell", "command line", "console", "cmd", "bash", "zsh", "prompt"],
  [`app:${MINI.reader}`]: ["pdf", "book", "ebook", "paper"],
  [`app:${MINI.vault}`]: ["password", "passwords", "login", "2fa", "authenticator"],
  [`app:${MINI.focus}`]: ["timer", "pomodoro", "stopwatch", "countdown"],
  [`app:${MINI.schedule}`]: ["meeting", "calendar", "agenda", "appointment", "event"],
  [`app:${MINI.files}`]: ["folder", "finder", "explorer", "document", "docs", "photo", "photos", "picture", "pictures", "images"],
  [`app:${MINI.notes}`]: ["memo", "jot", "write"],
  [`app:${MINI.tables}`]: ["spreadsheet", "spreadsheets", "excel"],
  [`app:${MINI.spending}`]: ["budget", "expense", "expenses", "money"],
  [`app:${MINI.people}`]: ["contact", "contacts", "address book", "crm"],
  [`app:${MINI.agent}`]: ["ai", "assistant", "chat", "claude", "chatgpt"],
  [`app:${MINI.canvas}`]: ["whiteboard", "drawing", "sketch", "diagram"],
  [`app:${MINI.creative}`]: ["brainstorm", "retro", "retrospective", "workshop", "vote", "sticky notes"],
  [`app:${MINI.recipes}`]: ["automation", "workflow"],
  [`app:${MINI.sysmon}`]: ["task manager", "activity monitor", "cpu"],
  [`app:${MINI.voice}`]: ["dictation", "microphone"],
  [`app:${MINI.portal}`]: ["organisation", "admin", "channel", "announce", "announcement"],
  "page:settings": ["preferences", "options", "configuration"],
  "page:settings/appearance": ["dark mode", "light mode", "night mode", "wallpaper"],
  "page:library": ["app store", "plugins", "add-ons"],
  "command:lasso.capture": ["screenshot", "screen shot"],
  // What a team does together, as people ask for it.
  "command:openPeopleHere": ["around", "active", "available"],
  "command:goAway": ["out of office", "ooo", "on leave", "day off", "days off", "sick", "pto"],
  "command:meetTeam": ["directory", "org chart", "organisation chart", "who is who", "coworkers"],
  "command:introduceMe": ["my role", "job title"],
  "command:whoToAsk": ["knows", "need help", "stuck", "specialist"],
  "command:whoCanSee": ["who has access", "privacy"],
  "command:invitePeople": ["someone", "somebody", "colleague", "coworker", "user"],
  "command:getStarted": ["newcomer", "new hire", "starter"],
  "command:openWhatChanged": ["missed", "recent", "recently", "latest", "updates", "log"],
  "command:weekRecap": ["status report", "progress report", "this week"],
  "command:openDiscussions": ["decision log", "conversations", "replies"],
  "command:openTeamShelf": ["resources", "important", "useful", "bookmarks"],
  "command:handWork": ["transfer", "delegate"],
  "command:teamRules": ["when a task is done"],
  "command:projects.new": ["create", "start", "make"],
  "command:wrapUp": ["mark as completed"],
  // The Browser's "Add from this page…": what two of its rows were called while each was one of its own.
  "action:browser.page.use.v1": ["add dates from this page", "add a booking to trips"],
};

/** What people type for an action by another name, by how its title begins: "delete" for "Move to Trash". The more exact beginning stands first. */
const ACTION_WORDS: readonly (readonly [RegExp, readonly string[]])[] = [
  [/^(?:move to (?:the )?(?:trash|bin)|delete|erase)\b/i, ["delete", "remove", "trash", "bin", "erase"]],
  [/^remove\b/i, ["delete", "take out"]],
  [/^(?:put back|restore)\b/i, ["undelete", "recover", "restore", "bring back"]],
  [/^rename\b/i, ["change name", "retitle"]],
  [/^copy (?:its|the) (?:address|link)\b/i, ["url", "link", "share"]],
  [/^copy (?:its|the) path\b/i, ["location", "where"]],
  [/^duplicate\b/i, ["copy", "clone"]],
  [/^(?:show|reveal) in\b/i, ["reveal", "locate", "where", "finder", "explorer"]],
  [/^mark as done\b/i, ["complete", "finish", "finished", "tick", "check off"]],
  [/^mark as not done\b/i, ["reopen", "undo", "untick"]],
  [/^(?:bookmark|pin|star)\b/i, ["favourite", "bookmark", "pin", "star", "keep"]],
  [/^(?:send|share)\b/i, ["share", "send", "forward"]],
  [/^(?:edit|change)\b/i, ["edit", "change", "modify"]],
];
export const actionWords = (title: string): readonly string[] => ACTION_WORDS.find(([starts]) => starts.test(title.trim()))?.[1] ?? [];
