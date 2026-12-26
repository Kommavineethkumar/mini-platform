// What the actions of other apps are called, for the permission lines that list them ("Bills can use Spending: add an entry"
// in place of "spending.add.v1"). The host names the actions of Mini's own apps on the lines it sends (`actionNames`), whether
// or not they are installed, and its word is taken first; then the installed apps' own titles; then what the catalogue lists.
// An action none of them names is still read as words (sdk/types/capabilities.ts). Names only: nothing here allows anything.
import type { ActionName } from "@mini/types";

const named = new Map<string, ActionName>();
let listed: readonly unknown[] = [];
let installed: () => Iterable<unknown> = () => [];

/** Keep the names the host sent with a permission line or an app's page. Anything malformed is left out. */
export function noteActionNames(raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  for (const [id, n] of Object.entries(raw as Record<string, Partial<ActionName> | null>)) {
    if (typeof n?.app === "string" && typeof n.title === "string" && n.app && n.title) named.set(id, { app: n.app, title: n.title });
  }
}

/** Where the installed apps are read from: the store says, so that this file, and the pure ones that use it, need no window. */
export function namesFromApps(read: () => Iterable<unknown>): void { installed = read; }

/** The catalogue as it was last read: looked through only when an action is not named otherwise. */
export function noteCatalog(entries: readonly unknown[] | undefined): void { if (entries?.length) listed = entries; }

type Titled = { name?: string; manifest?: { name?: string; actions?: { id?: string; title?: string }[] } } | null;
function titleIn(app: Titled | undefined, id: string): ActionName | undefined {
  const title = Array.isArray(app?.manifest?.actions) ? app.manifest.actions.find((x) => x?.id === id)?.title : undefined;
  const name = app?.manifest?.name || app?.name;
  return title && name ? { app: name, title } : undefined;
}

/** The names known for these action ids. */
export function namesFor(ids: readonly string[]): Record<string, ActionName> {
  const out: Record<string, ActionName> = {};
  for (const id of ids) {
    let n = named.get(id);
    if (!n) for (const a of installed()) { n = titleIn(a as Titled, id); if (n) break; }
    if (!n) for (const e of listed) { n = titleIn(e as Titled, id); if (n) break; }
    if (n) out[id] = n;
  }
  return out;
}

/** Tests only: forget every name. */
export function resetActionNamesForTest(): void { named.clear(); listed = []; }
