// "Bring something in" in the command bar: the one entry for every file a person already has.
import { openBringIn } from "./store";

export const BRING_COMMANDS: Record<string, () => void> = {
  // After the palette has closed and given focus back, so closing the sheet returns focus there.
  "bringIn.open": () => { requestAnimationFrame(() => openBringIn()); },
};

export const BRING_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: "bringIn.open", title: "Bring something in…", sub: "Files you have, or a whole export from another app: Mini says what each is and where it goes", icon: "download", available: () => true,
    keywords: ["import", "bring my things", "zip", "folder", "export", "takeout", "chatgpt", "claude", "chats", "trello", "notion", "evernote", "obsidian", "tasks", "contacts", "backup", "bring in", "open a file", "open file", "upload", "my files", "file", "add a file", "pdf", "calendar", "ics", "passwords", "bookmarks", "csv", "spreadsheet", "table", "markdown", "notes", "picture", "photo", "from another app", "from my computer", "move in"] },
];
