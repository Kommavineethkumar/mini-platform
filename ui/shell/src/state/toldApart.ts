// Apps with one name, told apart. A workspace with many apps made in Builder soon has two called "Request desk", and Mini names an
// app in a hundred places: the sidebar, the launcher, a notification, a request to allow something. So the second name is given once,
// where the list of installed apps comes in (api/client.ts): "Request desk (Priya)", after who shares it, and every one of those
// places follows. Nothing is renamed: the app keeps its name for everyone, and here too once the other one is gone.
//
// Only an app made in Builder that somebody shares gets one, since the host knows who does (`sharedBy`, crates/mini-host/src/app_look.rs).
// Mini's own apps and the person's own keep the plain name. Pure.

/** What this file reads of an installed app, and what it adds: the name it goes by for everyone. */
export interface Told { ownName?: string; sharedBy?: string }
interface Titled { title?: string; preview?: { title?: string } }
interface Row extends Told { id: string; manifest: { name: string; views?: readonly Titled[]; widgets?: readonly Titled[] } }

/** Two names that read the same are the same. */
export const fold = (name: string): string => name.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

/** The name an app has for everyone: what is written for the team or into the app, and what the host's own sentences say. */
export const ownName = (a: Told & { manifest: { name: string } }): string => a.ownName ?? a.manifest.name;

const retitled = <T extends Titled>(all: readonly T[] | undefined, from: string, to: string): T[] | undefined =>
  all?.map((x) => ({ ...x, ...(x.title === from ? { title: to } : {}), ...(x.preview?.title === from ? { preview: { ...x.preview, title: to } } : {}) }));

/** `list` with a second name on each shared app whose name another app here has too. Views and widgets titled by the app's name follow it. */
export function toldApart<T extends Row>(list: T[]): T[] {
  if (!Array.isArray(list) || !list.some((a) => a?.sharedBy)) return list;
  const same = new Map<string, Set<string>>();
  for (const a of list) { const k = fold(a.manifest.name); same.set(k, (same.get(k) ?? new Set()).add(a.id)); }
  const names = new Map<string, string>(), taken = new Set(same.keys());
  // By id, so that each keeps its second name whatever order the list comes in.
  for (const a of [...list].sort((x, y) => (x.id < y.id ? -1 : 1))) {
    if (!a.sharedBy || names.has(a.id) || (same.get(fold(a.manifest.name))?.size ?? 0) < 2) continue;
    let name = `${a.manifest.name} (${a.sharedBy})`;
    for (let n = 2; taken.has(fold(name)); n++) name = `${a.manifest.name} (${a.sharedBy} ${n})`;
    taken.add(fold(name));
    names.set(a.id, name);
  }
  return !names.size ? list : list.map((a) => {
    const name = names.get(a.id);
    if (!name) return a;
    const { manifest: m } = a, views = retitled(m.views, m.name, name), widgets = retitled(m.widgets, m.name, name);
    return { ...a, ownName: m.name, manifest: { ...m, name, ...(views ? { views } : {}), ...(widgets ? { widgets } : {}) } };
  });
}
