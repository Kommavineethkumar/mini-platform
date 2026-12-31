// "Find a page": the escape hatch when the nav folds things away. It looks through the nav items a person may open, the
// sections (tabs) inside them and a few plain words people use for a page ("invite", "budget"), and says where each
// match lives. Pure and small, so the nav can call it on every keystroke.
import type { NavItem } from "./nav";
import type { SectionId } from "./perms";

/** Plain words people use for a page, besides its own name. Lowercase. */
export const SECTION_KEYWORDS: Partial<Record<SectionId, readonly string[]>> = {
  members: ["invite", "team", "role", "remove", "people", "users", "access review", "review"],
  people: ["profile", "skills", "help", "languages", "time zone", "working hours", "time away", "away", "vacation", "holiday", "absence", "cover"],
  thanks: ["kudos", "praise", "recognition", "appreciation", "thank"],
  gateway: ["budget", "ai", "models", "spend", "cost"],
  devices: ["laptop", "phone", "computer"],
  catalog: ["apps", "templates", "publish", "install"],
  audit: ["activity", "log", "history", "events"],
  server: ["host", "version", "health"],
  releases: ["release", "ship"],
  organisation: ["name", "logo", "settings", "single sign-on", "sso", "sign-in", "directory", "groups", "webhooks", "joining", "domains"],
  policies: ["rules", "allow", "block"],
  approvals: ["approve", "waiting", "decide"],
  shared: ["files", "documents", "snapshots"],
  announcements: ["news", "notice", "announce", "broadcast"],
  knowledge: ["notes", "wiki"],
  controlroom: ["agents", "runs"],
  requests: ["ask", "my requests"],
};

export interface FindHit {
  nav: NavItem["id"];
  section: SectionId;
  /** What the row says: the section's name. */
  label: string;
  /** The nav item's icon. */
  icon: string;
  /** Where it lives, as a muted line: "People and access", "Admin · People and access". */
  where: string;
}

/** At most this many rows, so the list stays one glance long. */
export const FIND_LIMIT = 8;

/** Pages matching `query` among `items` (already only what the person may open), best first: an exact name, then a name
 *  that starts with the query, then a name containing it, then a plain word for the page (`SECTION_KEYWORDS`). Empty query: no rows. */
export function findPages(items: readonly NavItem[], query: string, groupLabel: (g: NavItem["group"]) => string = () => ""): FindHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const nameRank = (name: string) => { const n = name.toLowerCase(); return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : -1; };
  const scored: { hit: FindHit; rank: number; order: number }[] = [];
  const add = (hit: FindHit, rank: number) => { if (rank >= 0) scored.push({ hit, rank, order: scored.length }); };
  for (const item of items) {
    const group = groupLabel(item.group);
    const words = (ids: readonly SectionId[]) => ids.some((id) => (SECTION_KEYWORDS[id] ?? []).some((k) => k.startsWith(q)));
    if (item.sections.length === 1) {
      // A one-section item is one page, found by its own name, its section's name or a plain word.
      const s = item.sections[0];
      const best = [nameRank(item.label), nameRank(s.label)].filter((r) => r >= 0);
      add({ nav: item.id, section: s.id, label: item.label, icon: item.icon, where: group }, best.length ? Math.min(...best) : words([s.id]) ? 3 : -1);
      continue;
    }
    // A bigger item is found by its own name (opening its first tab), and each tab by its name or a plain word.
    add({ nav: item.id, section: item.sections[0].id, label: item.label, icon: item.icon, where: group }, nameRank(item.label));
    const where = [group, item.label].filter(Boolean).join(" · ");
    for (const s of item.sections) {
      const r = nameRank(s.label);
      add({ nav: item.id, section: s.id, label: s.label, icon: item.icon, where }, r >= 0 ? r : words([s.id]) ? 3 : -1);
    }
  }
  scored.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return scored.slice(0, FIND_LIMIT).map((x) => x.hit);
}
