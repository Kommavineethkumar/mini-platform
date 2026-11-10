// Small, pure edits to a draft: what each control in the studio does. Kept apart from the UI so they can be tested.
import { blueprint, draftOf } from "./blueprints";
import { newCapability } from "./capabilities";
import type { CapDraft, Draft, FileKey, SurfaceId } from "./types";

export const hasCapability = (d: Draft, id: string) => d.capabilities.some((c) => c.id === id);

export function toggleCapability(d: Draft, id: string, on: boolean): Draft {
  if (on) return hasCapability(d, id) ? d : { ...d, capabilities: [...d.capabilities, newCapability(id)] };
  return { ...d, capabilities: d.capabilities.filter((c) => c.id !== id) };
}

export function patchCapability(d: Draft, id: string, patch: Partial<CapDraft>): Draft {
  return { ...d, capabilities: d.capabilities.map((c) => (c.id === id ? { ...c, ...patch, id: c.id } : c)) };
}

export function toggleSurface(d: Draft, s: SurfaceId, on: boolean): Draft {
  const has = d.surfaces.includes(s);
  if (on === has) return d;
  const order: SurfaceId[] = ["main", "widget", "command", "background", "skill"];
  const next = on ? [...d.surfaces, s] : d.surfaces.filter((x) => x !== s);
  return { ...d, surfaces: order.filter((x) => next.includes(x)) };
}

export const setFile = (d: Draft, key: FileKey, text: string): Draft => ({ ...d, files: { ...d.files, [key]: text } });

/** Put one file back to the blueprint's version. */
export function resetFile(d: Draft, key: FileKey): Draft {
  return setFile(d, key, blueprint(d.blueprint).draft.files[key]);
}

export const isFileChanged = (d: Draft, key: FileKey) => d.files[key] !== blueprint(d.blueprint).draft.files[key];

/** Split `a.com, b.com` or one host per line into a clean list. */
export function parseHosts(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map((h) => h.trim().toLowerCase()).filter(Boolean))];
}

/** A draft from storage that may be old or damaged: anything missing comes from the blueprint, so the studio always opens. */
export function revive(raw: unknown, fallback: string): Draft {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Draft>;
  const base = draftOf(typeof r.blueprint === "string" ? r.blueprint : fallback);
  const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
  const files = (r.files && typeof r.files === "object" ? r.files : {}) as Partial<Draft["files"]>;
  const offered = blueprint(base.blueprint).offers;
  const surfaces = Array.isArray(r.surfaces) ? (r.surfaces.filter((s): s is SurfaceId => typeof s === "string" && offered.includes(s as SurfaceId))) : base.surfaces;
  const caps = Array.isArray(r.capabilities)
    ? r.capabilities.filter((c): c is CapDraft => !!c && typeof (c as CapDraft).id === "string").map((c) => ({ ...c, reason: str(c.reason, "") }))
    : base.capabilities;
  return {
    blueprint: base.blueprint,
    id: str(r.id, base.id), name: str(r.name, base.name), version: str(r.version, base.version), description: str(r.description, base.description),
    publisherId: str(r.publisherId, base.publisherId), publisherName: str(r.publisherName, base.publisherName),
    surfaces, capabilities: caps,
    files: { view: str(files.view, base.files.view), styles: str(files.styles, base.files.styles), worker: str(files.worker, base.files.worker), skill: str(files.skill, base.files.skill) },
  };
}
