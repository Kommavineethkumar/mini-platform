// Add-ons in the Library (Portal flow LIB-14): which app an add-on adds to, and the parts of that app it fills. Read from what the
// catalogue already carries, the add-on's manifest (`extends`, `contributes`) and, when the host app is listed or installed, the
// host's `extensionPoints[].ui.slot` (docs/design/app-kinds.md § 4.1, § 4.5). Pure: no DOM, no host call, nothing sent.

/** The UI slot types a host may declare for a point (app-kinds § 4.5, AK21), in the words the Library uses. */
export const SLOT_LABEL: Record<string, string> = {
  panel: "Panel", "toolbar-item": "Toolbar item", "statusbar-item": "Status bar item", renderer: "Renderer",
  "context-menu": "Menu item", "settings-section": "Settings section", theme: "Theme",
};

export interface HostRef { id: string; name: string; installed: boolean }
/** One part the add-on fills in its host: the point, the slot kind when the host declares one, a label and the contribution's title. */
export interface AddOnSlot { point: string; slot: string | null; label: string; title: string }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 80): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

/** The host apps named in `extends`, once each, named from the catalogue or the installed apps (else by id). */
export function addOnHosts(ext: unknown, names: (id: string) => { name: string; installed: boolean } | undefined): HostRef[] {
  const out: HostRef[] = [];
  for (const r of Array.isArray(ext) ? ext : []) {
    const id = isObj(r) ? str(r.app, 200) : undefined;
    if (!id || out.some((h) => h.id === id)) continue;
    const n = names(id);
    out.push({ id, name: n?.name ?? id, installed: n?.installed ?? false });
  }
  return out;
}

/** "Adds to Editor", "Adds to Editor and Notes": the foot of an add-on's card. Empty when it names no host. */
export function addsToLine(hosts: readonly HostRef[]): string {
  if (!hosts.length) return "";
  const names = hosts.map((h) => h.name);
  return `Adds to ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`}`;
}

/** The slot a host declares for `point` (its `extensionPoints[].ui.slot`), or null when the host is not known or declares none. */
function hostSlot(host: unknown, point: string): string | null {
  const pts = isObj(host) && Array.isArray(host.extensionPoints) ? host.extensionPoints : [];
  const p = pts.find((x): x is Obj => isObj(x) && x.id === point);
  return (p && isObj(p.ui) && str(p.ui.slot, 40)) || null;
}

/** What the add-on is given when one of `slots` is a row in the host's menu: the person decides with it, so it is said before an install. */
export function handedNote(slots: readonly AddOnSlot[], hostName: string): string {
  return slots.some((s) => s.slot === "context-menu") ? `When you pick its command, ${hostName} hands it what you are working on there. ${hostName} puts the answer in, and you can undo it.` : "";
}

/**
 * What the add-on fills in `hostId`: one entry per contribution to a point of that host (`contributes[point][]`), or, for a point
 * it extends with no contribution listed, one for the point. A contribution with its own `ui` and no slot declared by a known
 * host reads "Part of the screen"; one without `ui` works behind the scenes. At most 8, so the diagram stays small.
 */
export function addOnSlots(addOn: unknown, hostId: string, hostManifest?: unknown): AddOnSlot[] {
  if (!isObj(addOn)) return [];
  const points = (Array.isArray(addOn.extends) ? addOn.extends : []).filter((r): r is Obj => isObj(r) && r.app === hostId).map((r) => str(r.point, 64)).filter((p): p is string => !!p);
  const contributes = isObj(addOn.contributes) ? addOn.contributes : {};
  const out: AddOnSlot[] = [];
  for (const point of [...new Set(points)]) {
    const slot = hostSlot(hostManifest, point);
    const list = Array.isArray(contributes[point]) ? (contributes[point] as unknown[]).filter(isObj) : [];
    if (!list.length) { out.push({ point, slot, label: slot ? SLOT_LABEL[slot] ?? slot : "Behind the scenes", title: point }); continue; }
    for (const c of list) {
      const label = slot ? SLOT_LABEL[slot] ?? slot : isObj(c.ui) ? "Part of the screen" : "Behind the scenes";
      out.push({ point, slot, label, title: str(c.title) ?? str(c.id) ?? point });
    }
  }
  return out.slice(0, 8);
}
