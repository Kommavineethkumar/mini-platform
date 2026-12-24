// What people call the things in Mini when they do not know its names: the row an ordinary word stands for. Only words that
// the row does not already have in its own title or keywords, and only where one thing here is plainly meant ("mail" has no
// app, so it is not listed). The row's id comes first, as `buildItems` gives it (frame/Palette.tsx).
export const OTHER_WORDS: Readonly<Record<string, readonly string[]>> = {
  "app:dev.mini.browser": ["web", "internet", "website", "safari", "chrome", "firefox"],
  "app:dev.mini.teamboard": ["todo", "to-do", "to do", "kanban", "ticket", "issue", "project board"],
  "app:dev.mini.editor": ["code", "ide", "vscode", "source"],
  "app:dev.mini.terminal": ["shell", "command line", "console", "cmd", "bash", "zsh", "prompt"],
  "app:dev.mini.reader": ["pdf", "book", "ebook", "paper"],
  "app:dev.mini.vault": ["password", "passwords", "login", "2fa", "authenticator"],
  "app:dev.mini.focus": ["timer", "pomodoro", "stopwatch", "countdown"],
  "app:dev.mini.schedule": ["meeting", "calendar", "agenda", "appointment", "event"],
  "app:dev.mini.files": ["folder", "finder", "explorer", "document"],
  "app:dev.mini.notes": ["memo", "jot"],
  "app:dev.mini.agent": ["ai", "assistant", "chat", "claude", "chatgpt"],
  "app:dev.mini.canvas": ["whiteboard", "drawing", "sketch", "diagram"],
  "app:dev.mini.creative": ["brainstorm", "retro", "retrospective", "workshop", "vote", "sticky notes"],
  "app:dev.mini.recipes": ["automation", "workflow"],
  "app:dev.mini.sysmon": ["task manager", "activity monitor", "cpu"],
  "app:dev.mini.voice": ["dictation", "microphone"],
  "app:dev.mini.portal": ["organisation", "admin"],
  "page:settings": ["preferences", "options", "configuration"],
  "page:settings/appearance": ["dark mode", "light mode", "night mode", "wallpaper"],
  "page:library": ["app store", "plugins", "add-ons"],
  "command:lasso.capture": ["screenshot", "screen shot"],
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
