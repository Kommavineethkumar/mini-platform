// Folder layouts (Labs): where layouts are kept: Files' own storage, for this workspace, on this device. A layout is one entry and each
// starter file's contents another, written and taken away together, so none is ever left without the other.
import { mini } from "@mini/sdk";
import { exampleBody, isExample } from "./examples";
import { filesOf, MOST, readBody, readLayout, type Body, type Layout } from "./model";

const LAYOUT = "files:layout:", BODY = "files:layoutfile:";
const bodyKey = (layout: string, body: string) => `${BODY}${layout}:${body}`;
/** A layout and what storage held for it, to change it only while that is still so. */
export interface Stored { layout: Layout; raw: unknown }

export async function loadLayouts(workspace: string | undefined): Promise<Stored[]> {
  const keys = await mini.kv.list(LAYOUT, workspace);
  const raws = await Promise.all(keys.slice(0, MOST.layouts * 2).map((key) => mini.kv.get(key, workspace)));
  return raws.flatMap((raw) => { const layout = readLayout(raw); return layout ? [{ layout, raw }] : []; }).sort((a, b) => b.layout.at - a.layout.at || a.layout.name.localeCompare(b.layout.name));
}

/** The contents of its starter files. Fails when one is missing, before anything is made with it. */
export async function loadBodies(layout: Layout, workspace: string | undefined): Promise<Map<string, Body>> {
  const out = new Map<string, Body>();
  await Promise.all(filesOf(layout.root).map(async ({ body }) => {
    const read = isExample(layout.id) ? exampleBody(body) : readBody(await mini.kv.get(bodyKey(layout.id, body), workspace), layout.blanks);
    if (!read) throw new Error("A starter file of this layout can no longer be read. Keep the layout again from a folder.");
    out.set(body, read);
  }));
  return out;
}

const wrap = (value: unknown) => value === undefined || value === null ? { present: false } : { present: true, value };
async function exchange(workspace: string | undefined, checks: Record<string, unknown>, entries: Record<string, unknown>, deleteKeys: string[]): Promise<void> {
  const out = await mini.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { expectedWorkspace: workspace, checks: Object.fromEntries(Object.entries(checks).map(([key, value]) => [key, wrap(value)])), entries, deleteKeys });
  mini.kv.invalidate?.();
  if (out?.swapped !== true) throw new Error("This layout was changed somewhere else, so nothing was kept. Open the list again.");
}

/** Keep a layout with all its contents. `before` is the one it takes the place of. */
export async function saveLayout(layout: Layout, bodies: ReadonlyMap<string, Body>, workspace: string | undefined, before?: Stored): Promise<Stored> {
  const key = LAYOUT + layout.id, now = new Set(filesOf(layout.root).map((file) => file.body));
  if (!before && (await mini.kv.list(LAYOUT, workspace)).length >= MOST.layouts) throw new Error(`Files keeps up to ${MOST.layouts} layouts. Delete one you no longer use first.`);
  const entries: Record<string, unknown> = { [key]: layout };
  for (const id of now) { const body = bodies.get(id); if (body) entries[bodyKey(layout.id, id)] = body; }
  const old = before ? filesOf(before.layout.root).map((file) => file.body).filter((id) => !now.has(id)) : [];
  await exchange(workspace, { [key]: before?.raw }, entries, old.map((id) => bodyKey(layout.id, id)));
  return { layout, raw: layout };
}
export async function renameLayout(stored: Stored, name: string, workspace: string | undefined): Promise<Stored> {
  const layout = { ...stored.layout, name };
  await exchange(workspace, { [LAYOUT + layout.id]: stored.raw }, { [LAYOUT + layout.id]: layout }, []);
  return { layout, raw: layout };
}
/** Delete it. Answers what brings it back, contents and all. */
export async function deleteLayout(stored: Stored, workspace: string | undefined): Promise<() => Promise<Stored>> {
  const { layout, raw } = stored, bodies = await loadBodies(layout, workspace).catch(() => undefined);
  await exchange(workspace, { [LAYOUT + layout.id]: raw }, {}, [LAYOUT + layout.id, ...filesOf(layout.root).map((file) => bodyKey(layout.id, file.body))]);
  return async () => {
    if (!bodies) throw new Error("Its starter files could not be read before it was deleted, so it cannot be put back.");
    return saveLayout(layout, bodies, workspace);
  };
}
