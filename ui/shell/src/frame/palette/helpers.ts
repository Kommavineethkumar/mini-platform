// People of the organisation by what they say they can help with, and the languages they speak ("pricing" finds Sam Lee), as rows under
// People in the launcher. They write it in the Portal (docs/PORTAL_API.md, "Profiles"), which gives a guest nobody's but their own.
//
// What is typed never leaves this computer for it: everybody's few words are read once an opening, at the first words typed, and looked
// through here. They are held in memory while the launcher is open and let go with the rest of what usePeople.ts knows.
import { useEffect, useMemo, useState } from "preact/hooks";
import { api } from "../../api/client";
import { titleMatch, type PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { PEOPLE_GROUP_KEY } from "./people";

export interface Helper { id: string; name: string; help: readonly string[]; languages: readonly string[] }
export interface HelperRow { helper: Helper; why: string; /** How well the words name what they help with (titleMatch). */ n: number }
const PREFIX = "helper:", SHOWN = 4, PAGES = 10;
export const helperOf = (it: PaletteItem | undefined): HelperRow | null => (it?.id.startsWith(PREFIX) ? (it.data as HelperRow) : null);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((t): t is string => typeof t === "string" && !!t.trim()).slice(0, 20) : []);

/** The people of one page of profiles who help with something or say what they speak. */
export function helpersOf(raw: unknown, me: string): Helper[] {
  const rows = isObj(raw) && Array.isArray(raw.profiles) ? raw.profiles : [];
  return rows.filter(isObj).flatMap((p) => {
    const help = words(p.help), languages = words(p.languages);
    return typeof p.userId === "string" && p.userId !== me && typeof p.name === "string" && p.name.trim() && (help.length || languages.length) ? [{ id: p.userId, name: p.name.trim(), help, languages }] : [];
  });
}

const ASKED = /^(?:who (?:can |could )?(?:helps? (?:me )?with|knows?(?: about)?|speaks?|does)|(?:get )?help with|(?:an? )?expert (?:in|on)|ask (?:someone )?about) (.+?)\??$/i;
/** What to look for among what people help with, whether that is what was asked, and whether only a language will do. Null for too little to go by. */
export function readHelp(typed: string): { what: string; asked: boolean; speaks: boolean } | null {
  const q = typed.trim().replace(/\s+/g, " "), m = ASKED.exec(q), what = m?.[1] ?? q;
  return q.length <= 80 && [...what].length >= (m ? 2 : 3) ? { what, asked: !!m, speaks: /^who speaks? /i.test(q) } : null;
}

/** Who can help with it, the nearest first. A word somewhere inside another names nobody, so "ring" does not find "Hiring". */
export function findHelpers(all: readonly Helper[], typed: string): HelperRow[] {
  const ask = readHelp(typed);
  if (!ask) return [];
  const best = (tags: readonly string[]) => tags.map((tag) => ({ tag, n: titleMatch(ask.what, tag) })).sort((a, b) => b.n - a.n)[0];
  return all.flatMap((helper): HelperRow[] => {
    const h = ask.speaks ? undefined : best(helper.help), l = best(helper.languages);
    if (h && h.n >= 2) return [{ helper, why: `Can help with ${h.tag}`, n: h.n }];
    return l && l.n >= 2 ? [{ helper, why: `Speaks ${l.tag}`, n: l.n }] : [];
  }).sort((a, b) => b.n - a.n || a.helper.name.localeCompare(b.helper.name)).slice(0, SHOWN);
}
export const helperItem = (r: HelperRow): PaletteItem => ({ id: `${PREFIX}${r.helper.id}`, kind: "view", title: r.helper.name, sub: r.why, icon: "user", data: r });

const LAST: ReadonlySet<string> = new Set(["verb", "agent", "web"]);
/** With the people the words name, after them. Alone, under whatever is called what was typed; a question for help leads. Somebody whose own name was typed is there once. */
export function placeHelpers(groups: PaletteGroup[], rows: readonly HelperRow[], typed: string, keep = 0, named: ReadonlySet<string> = new Set()): PaletteGroup[] {
  const items = rows.filter((r) => !named.has(r.helper.id)).map(helperItem);
  if (!items.length) return groups;
  const at = groups.findIndex((g) => g.key === PEOPLE_GROUP_KEY);
  if (at >= 0) return groups.map((g, i) => (i === at ? { ...g, items: [...g.items, ...items] } : g));
  const n = rows[0]?.n ?? 0, lead = readHelp(typed)?.asked;
  let to = Math.min(keep, groups.length);
  groups.forEach((g, i) => { if (i >= keep && !lead && !LAST.has(g.kind) && g.items.some((x) => titleMatch(typed, x.title) >= n)) to = i + 1; });
  return [...groups.slice(0, to), { kind: "view", key: PEOPLE_GROUP_KEY, title: "People", items }, ...groups.slice(to)];
}

export function useHelpers({ on, q, account, org, me, session, before }: { on: boolean; q: string; account?: string; org?: string; me: string; session: number; before: () => void }): HelperRow[] {
  const at = on && account && org ? `${account}\n${org}\n${session}` : "";
  const [read, setRead] = useState<{ at: string; all: Helper[] }>({ at: "", all: [] });
  const wanted = !!at && read.at !== at && !!readHelp(q);
  useEffect(() => {
    if (!wanted || !account || !org) return;
    let live = true;
    void (async () => {
      const all: Helper[] = [];
      try {
        let cursor = "";
        for (let page = 0; live && page < PAGES; page++) {
          const r = await api.portal<unknown>(account, "GET", `orgs/${encodeURIComponent(org)}/profiles${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
          all.push(...helpersOf(r, me));
          cursor = isObj(r) && typeof r.nextCursor === "string" ? r.nextCursor : "";
          if (!cursor) break;
        }
      } catch { /* an older Portal, or none within reach: the search goes on without */ }
      if (live) { if (all.length) before(); setRead({ at, all }); }
    })();
    return () => { live = false; };
  }, [wanted, at]);
  // Let go when the launcher closes, the organisation changes or Mini locks.
  useEffect(() => { if (!at) setRead({ at: "", all: [] }); }, [at]);
  return useMemo(() => (at && read.at === at ? findHelpers(read.all, q) : []), [at, read, q]);
}
