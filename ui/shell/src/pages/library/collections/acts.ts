// What a person does with a collection, with the words that say it and the way back. The forms are opened from many places (a card, an
// app's details, Installed, a collection's page), so which one is up is one signal, drawn once by the Library (CollectionForms.tsx).
import { signal } from "@preact/signals";
import { allCollections, changeCollections, heldWords, myCollections, newCollectionId, roomForMore, type Collection } from "../../../state/collections";
import { COLLECTION_APPS_MAX, COLLECTIONS_MAX, adding, collectionText, freeName, movingApp, moving, removing, withApps, withoutApp, type MyCollection } from "../../../state/collectionsModel";
import { toast } from "../../../state/store";
import { appsWord } from "./members";

export type Form = { kind: "new"; apps: readonly string[]; /** Go to its page once it is made. */ open: boolean } | { kind: "edit"; id: string } | { kind: "paste" } | { kind: "apps"; id: string };
export const collectionForm = signal<Form | null>(null);

/** Why another can't be made now, in words. */
export const noRoom = (): string | undefined => heldWords.peek() ?? (roomForMore.peek() ? undefined : `You have ${COLLECTIONS_MAX} collections, which is as many as Mini keeps. Delete one first.`);
export function openNew(apps: readonly string[] = [], open = false): void {
  const why = noRoom();
  if (why) toast(why, { icon: "warn" }); else collectionForm.value = { kind: "new", apps, open };
}
export function openPaste(): void {
  const why = noRoom();
  if (why) toast(why, { icon: "warn" }); else collectionForm.value = { kind: "paste" };
}

export async function make(c: Omit<MyCollection, "id">): Promise<string | null> {
  const id = newCollectionId();
  return (await changeCollections((list) => adding({ ...c, id, name: freeName(c.name, list) })(list))) ? id : null;
}
/** A name for one Mini names by itself: no other has it, the ones that come with Mini included. */
export const unusedName = (name: string): string => freeName(name, allCollections.peek());
/** The person's own copy of a ready-made one, to change as they like. */
export const copyOf = (c: Collection): Promise<string | null> => make({ name: unusedName(c.name), icon: c.icon, tone: c.tone, apps: [...c.apps] });

export function putApps(c: Pick<Collection, "id" | "name" | "apps">, ids: readonly string[], nameOf: (id: string) => string): void {
  const fresh = ids.filter((id) => !c.apps.includes(id)), room = COLLECTION_APPS_MAX - c.apps.length;
  const what = (n: readonly string[]) => (n.length === 1 ? nameOf(n[0] as string) : appsWord(n.length));
  if (!fresh.length) { toast(ids.length === 1 ? `${nameOf(ids[0] as string)} is in “${c.name}” already` : `They are all in “${c.name}” already`); return; }
  if (room <= 0) { toast(`“${c.name}” is full. It holds ${COLLECTION_APPS_MAX} apps.`, { icon: "warn" }); return; }
  const now = fresh.slice(0, room), left = fresh.length - now.length;
  void changeCollections(withApps(c.id, now)).then((done) => {
    if (done) toast(`Added ${what(now)} to “${c.name}”${left ? `. ${left} did not fit` : ""}`, { icon: "check", action: "Undo", undo: true, onAction: () => { void changeCollections((list) => now.reduce<MyCollection[] | null>((at, id) => withoutApp(c.id, id)(at ?? list) ?? at, null)); } });
  });
}
export function takeApp(c: Pick<Collection, "id" | "name" | "apps">, id: string, name: string): void {
  const at = c.apps.indexOf(id);
  void changeCollections(withoutApp(c.id, id)).then((done) => {
    if (done) toast(`${name} is out of “${c.name}”`, { action: "Undo", undo: true, onAction: () => { void changeCollections(withApps(c.id, [id], at)); } });
  });
}
export const moveApp = (id: string, app: string, by: -1 | 1): void => { void changeCollections(movingApp(id, app, by)); };
export const moveCollection = (id: string, by: -1 | 1): void => { void changeCollections(moving(id, by)); };
export function deleteCollection(id: string): void {
  const at = myCollections.peek().findIndex((c) => c.id === id), c = myCollections.peek()[at];
  if (!c) return;
  void changeCollections(removing(id)).then((done) => {
    if (done) toast(`Deleted “${c.name}”. Its apps stay.`, { icon: "trash", action: "Undo", undo: true, onAction: () => { void changeCollections(adding(c, at)); } });
  });
}
export async function copyAsText(c: Collection, nameOf: (id: string) => string | undefined): Promise<void> {
  try { await navigator.clipboard.writeText(collectionText(c, nameOf)); toast(`Copied “${c.name}” as text`, { icon: "copy" }); }
  catch { toast("Mini could not copy it. Your browser may not allow copying here.", { icon: "warn" }); }
}
