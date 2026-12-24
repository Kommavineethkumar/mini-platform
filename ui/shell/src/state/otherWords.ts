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
