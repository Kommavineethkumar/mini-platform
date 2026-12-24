// What the person brought to "Bring your things", as the page lists it (pages/bring). Kept in memory for this window, so the list is
// still there after the page gave way to the app that took a file. Only the files themselves and what kind they are are held; what is
// in them is read here once to tell the kind and again by the app that takes them.
import { batch, signal } from "@preact/signals";
import type { BroughtFile } from "@mini/bring/drop";
import { APPS, type Taker } from "@mini/bring/kinds";
import { type LeftOut, lookAt, type Thing } from "@mini/bring/look";
import { refusalWords } from "@mini/bring/text";
import { handFiles } from "./bringHand";
import { broughtBackup } from "./broughtBackup";
import { appById, openCore, toast } from "./store";

export interface Brought extends Thing {
  id: string;
  /** Where it was opened, or why it was not. */
  state: "new" | "opening" | "opened" | "failed";
  /** The app it went to last. */
  at?: Taker;
  said?: string;
}

export const bringing = signal<{ things: Brought[]; left: LeftOut[] }>({ things: [], left: [] });
/** How many files were looked at so far, while Mini is looking. */
export const looking = signal<number | null>(null);
/** The page is on screen. Without it, a word says that there is more to bring. */
export const onPage = signal(false);

let turn = 0, count = 0;

/** Looks at the files and adds them to the list. The same file brought again takes the place of its line. */
export async function bring(files: readonly BroughtFile[]): Promise<void> {
  if (!files.length) return;
  const mine = ++turn;
  looking.value = 0;
  try {
    const found = await lookAt(files, { onProgress: (n) => { if (mine === turn) looking.value = n; }, stopped: () => mine !== turn });
    if (mine !== turn) return;
    const keys = new Set(found.things.map((t) => t.key));
    batch(() => {
      bringing.value = {
        things: [...bringing.peek().things.filter((t) => !keys.has(t.key)), ...found.things.map((t): Brought => ({ ...t, id: `b${++count}`, state: "new" }))],
        left: found.left,
      };
      looking.value = null;
    });
  } catch (e) {
    if (mine === turn) { bringing.value = { ...bringing.peek(), left: [{ name: "Your files", why: refusalWords(e) }] }; looking.value = null; }
  }
}

export function clearBrought(): void {
  turn++;
  batch(() => { bringing.value = { things: [], left: [] }; looking.value = null; });
}
export function dropBrought(id: string): void {
  bringing.value = { ...bringing.peek(), things: bringing.peek().things.filter((t) => t.id !== id) };
}
const update = (id: string, change: Partial<Brought>): void => {
  bringing.value = { ...bringing.peek(), things: bringing.peek().things.map((t) => (t.id === id ? { ...t, ...change } : t)) };
};

export type Place = "here" | "off" | "missing";
/** Whether the app can be opened now. Settings is always there. */
export const placeOf = (to: Taker, apps: ReadonlyMap<string, { enabled: boolean }> = appById.value): Place => {
  const app = to === "restore" ? { enabled: true } : apps.get(APPS[to]);
  return !app ? "missing" : app.enabled ? "here" : "off";
};
const NAMES: Record<Taker, string> = {
  notes: "Notes", board: "Board", vault: "Vault", schedule: "Schedule", spending: "Spending", people: "Keep in touch", browser: "Browser", flashcards: "Flashcards", cookbook: "Cookbook", belongings: "Belongings",
  bills: "Bills", trips: "Trips", sharedcosts: "Shared costs", habits: "Habits", chores: "Chores", reader: "Reader", files: "Files", restore: "Settings",
};
/** The app's own name where it is installed, as the person may know it by another one here. */
export const nameOf = (to: Taker): string => (to === "restore" ? undefined : appById.value.get(APPS[to])?.manifest.name) ?? NAMES[to];

/** Opens the app with these files in its import window. The person's press only. */
export async function openIn(id: string, to: Taker): Promise<void> {
  const thing = bringing.peek().things.find((t) => t.id === id);
  if (!thing || thing.state === "opening" || placeOf(to, appById.peek()) !== "here") return;
  update(id, { state: "opening", at: to, said: undefined });
  try {
    const files = await thing.files(to);
    if (to === "restore") {
      broughtBackup.value = files[0]?.file ?? null;
      update(id, { state: "opened" });
      openCore("settings", "privacy");
      return;
    }
    const answer = await handFiles(APPS[to], files);
    update(id, answer.ok ? { state: "opened" } : { state: "failed", said: answer.reason });
    if (!answer.ok && !onPage.peek()) toast(answer.reason, { icon: "warn" });
  } catch (e) { update(id, { state: "failed", said: refusalWords(e) }); }
  const more = bringing.peek().things.filter((t) => t.state === "new" && t.kind.to.length).length;
  // In a narrow window the app takes the list's place, so the way back is said.
  if (more && !onPage.peek()) toast(more === 1 ? "1 more thing to bring." : `${more} more things to bring.`, { action: "Back to the list", onAction: () => openCore("bring") });
}
