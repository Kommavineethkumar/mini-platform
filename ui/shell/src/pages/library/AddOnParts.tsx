// LIB-14 in the Library: the "Adds to <host app>" foot on an add-on's card and, in its details, a small diagram of the host app
// with the parts the add-on fills (panel, toolbar item, renderer…). Drawn from the catalogue and the installed apps only.
import { appById } from "../../state";
import { addOnHosts, addOnSlots, addsToLine, handedNote, type HostRef } from "./addOnSlots";
import { kindOf, type RichEntry } from "./logic";

type Named = { name: string; installed: boolean };

/** Names for host ids: an installed app's own name first, then the catalogue's. */
export function hostNamer(all: readonly RichEntry[]): (id: string) => Named | undefined {
  return (id) => {
    const a = appById.value.get(id);
    if (a) return { name: a.manifest.name, installed: true };
    const e = all.find((x) => x.packageId === id);
    return e ? { name: e.name, installed: e.installed === true } : undefined;
  };
}

/** The host apps of an add-on entry (none for any other kind). */
export function entryHosts(e: RichEntry, all: readonly RichEntry[]): HostRef[] {
  if (kindOf(e) !== "plugin") return [];
  const ext = e.extends ?? (e as { manifest?: { extends?: unknown } }).manifest?.extends;
  return addOnHosts(ext, hostNamer(all));
}

/** The card's foot: "Adds to Editor". Nothing for an entry that is not an add-on or names no host. */
export function AddsToFoot({ entry, all }: { entry: RichEntry; all: readonly RichEntry[] }) {
  const line = addsToLine(entryHosts(entry, all));
  return line ? <div class="lib-adds" data-testid="adds-to">{line}</div> : null;
}

/** The details' diagram: per host app, a box with the parts this add-on fills, and a line when the host is not installed. */
export function AddOnDiagram({ entry, all }: { entry: RichEntry; all: readonly RichEntry[] }) {
  const hosts = entryHosts(entry, all);
  if (!hosts.length) return null;
  const manifest = (entry as { manifest?: unknown }).manifest ?? { extends: entry.extends };
  return (
    <div data-testid="addon-diagram" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      {hosts.map((h) => {
        const hostManifest = appById.value.get(h.id)?.manifest ?? (all.find((x) => x.packageId === h.id) as { manifest?: unknown } | undefined)?.manifest;
        const slots = addOnSlots(manifest, h.id, hostManifest);
        const handed = handedNote(slots, h.name);
        return (
          <figure class="lib-host" aria-label={`${entry.name} adds to ${h.name}`} key={h.id}>
            <figcaption class="lib-host-h">{entry.name} adds to <b>{h.name}</b>{!h.installed && <span class="muted"> · {h.name} is not installed</span>}</figcaption>
            <div class="lib-host-box">
              <ul class="lib-host-slots">
                {slots.map((s) => <li class="lib-slot" data-slot={s.slot ?? ""} title={s.point}><b>{s.label}</b><span class="muted"> · {s.title}</span></li>)}
              </ul>
              <div class="lib-host-body muted" aria-hidden="true">{h.name}</div>
            </div>
            {handed && <p class="muted" data-testid="addon-handed">{handed}</p>}
          </figure>
        );
      })}
    </div>
  );
}
