// What each of Mini's own folders holds and how to make it smaller, for the Disk card: "Engine packs, 1.8 GB" says neither.
// Same shape and rules as core/advice.ts: words, and the page of Mini where it is done. Pure.
import type { Advice } from "./advice";

const LIBRARY: Advice["go"] = { label: "Open the Library", page: { view: "library" } };

const FOLDERS: Record<string, Advice> = {
  data: { what: "What you made and chose in Mini: your settings, chats and what your apps saved.", help: "Mini keeps all of it. To take something out, delete it in the app it belongs to." },
  browser: { what: "Your sign-ins and history, and what sites keep on this computer.", help: "You can delete your history in Settings. Passwords and bookmarks are not part of that.", go: { label: "Open Delete browsing data", page: { view: "settings", params: { section: "privacy", row: "clear-history" } } } },
  caches: { what: "Copies Mini keeps so pages open faster.", help: "Mini builds them again as you browse. When some can be cleared, Clear cache… shows here." },
  engines: { what: "Browsers you downloaded for Mini to open pages with. They are often the largest thing here.", help: "Remove one you do not use. You can download it again.", go: { label: "Open browser engines", page: { view: "settings", params: { section: "engine", row: "engines-list" } } } },
  apps: { what: "The apps in Mini.", help: "Remove an app you do not use from its page in the Library.", go: LIBRARY },
  services: { what: "What apps keep for the helpers that work in the background for them.", help: "It goes down when you remove an app you do not use.", go: LIBRARY },
  logs: { what: "Notes Mini and its helpers write about their own work. They help when something goes wrong.", help: "There is nothing you need to do." },
};

/** For one of Mini's folders, by its id; null for one this version does not know. */
export const folderAdvice = (id: string): Advice | null => (Object.hasOwn(FOLDERS, id) ? FOLDERS[id] ?? null : null);
