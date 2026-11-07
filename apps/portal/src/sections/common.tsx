import { useEffect, useState } from "preact/hooks";
import * as api from "../portal";
import type { Session } from "../session";
import { bare } from "../util";

const nameCache = new Map<string, string>();
const inflight = new Map<string, Promise<void>>();

/** Resolve package ids to display names (cached; falls back to the id). */
export function usePackageNames(ids: string[]): (id: string) => string {
  const [, tick] = useState(0);
  const key = [...new Set(ids)].sort().join("|");
  useEffect(() => {
    let live = true;
    const todo = [...new Set(ids)].filter((id) => id && !nameCache.has(id));
    for (const id of todo) {
      if (!inflight.has(id)) {
        inflight.set(id, api.pkg(id).then((p) => { nameCache.set(id, p.name || id); }, () => { /* leave the id */ }).finally(() => { inflight.delete(id); }));
      }
    }
    Promise.all(todo.map((id) => inflight.get(id))).then(() => { if (live) tick((n) => n + 1); });
    return () => { live = false; };
  }, [key]);
  return (id: string) => nameCache.get(id) ?? id;
}

export function rememberPackageName(id: string, name: string) { if (name) nameCache.set(id, name); }

export function scopeLabel(s: Session, kind?: string, id?: string | null): string {
  switch (kind) {
    case "org": return "Organisation";
    case "public": return "Public";
    case "user": return "Private";
    case "workspace": { const w = s.org.workspaces.find((x) => bare(x.id) === bare(id)); return w ? `Workspace · ${w.name}` : "Workspace"; }
    case "project": {
      for (const w of s.org.workspaces) { const p = w.projects.find((x) => bare(x.id) === bare(id)); if (p) return `Project · ${p.name}`; }
      return "Project";
    }
    default: return kind ?? "";
  }
}

export const ROLE_OPTIONS = (roles: readonly string[]) => roles.map((r) => ({ value: r, label: r.charAt(0).toUpperCase() + r.slice(1) }));
