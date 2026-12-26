// "Find a person" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): the contacts as
// rows, each opening the person's page or copying a way to reach them. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem } from "@mini/types/launcher";
import { nameOf, oneLine } from "./core/named";
import { findPeople } from "./core/find";
import { emailKey } from "./core/keys";
import type { Contact, Detail, PeopleActions } from "./types";

/** People on the screen: the best are first, and one more word finds the rest. */
export const LAUNCHER_PEOPLE = 40;
/** Numbers, and addresses, that a row offers to copy. The rest are on the person's page. */
const COPIES = 2;

function copies(what: "phone" | "email", details: readonly Detail[]): LauncherAction[] {
  return details.filter((d) => d.value.trim()).slice(0, COPIES).map((d) => {
    const label = oneLine(d.label ?? "", 30);
    return { do: "copy", title: label ? `Copy ${what} (${label})` : `Copy ${what}`, icon: what === "phone" ? "phone" : "mail", text: d.value.trim() };
  });
}

export function personItem(p: Contact): LauncherItem {
  const nickname = oneLine(p.nickname ?? "", 60);
  const name = nameOf(p);
  const reach = p.phones[0]?.value ?? p.emails[0]?.value ?? "";
  const subtitle = [[p.role, p.company].filter(Boolean).join(", "), reach].map((s) => oneLine(s, 120)).filter((s) => s && s !== name).join(" · ");
  return {
    id: p.id,
    title: nickname && nickname !== name ? `${name} (${nickname})` : name,
    ...(subtitle ? { subtitle } : {}),
    icon: p.starred ? "star" : "user",
    actions: [
      { do: "open", title: "Open their page", icon: "user", view: "main", params: { person: p.id } },
      ...copies("phone", p.phones),
      ...copies("email", p.emails),
    ],
  };
}

/** Contacts in one answer for the launcher's own list, which shows three, and the addresses it may ask about. */
const NAMES = 20, ASKED = 50;
const kept = (details: readonly Detail[]): string | undefined => details.find((d) => d.value.trim())?.value.trim();
/**
 * People for the launcher's own list, beside teammates and Keep in touch: found by their name alone, so a word about someone never
 * brings them up there, and told by the name and which ways to reach them are kept. An address is said back only when it was asked about.
 */
export function namesFor(all: readonly Contact[], query: string, emails: readonly unknown[], me?: string): PeopleActions["people.launcher.names.v1"]["output"] {
  const cards = new Map(all.filter((c) => c.id !== me && c.name.trim()).map((c) => [c.id, c]));
  const asked = new Set(emails.slice(0, ASKED).flatMap((e) => (typeof e === "string" && e.includes("@") ? [emailKey(e)] : [])));
  const isOf = (c: Contact) => c.emails.map((d) => emailKey(d.value)).find((e) => asked.has(e));
  const bare = (c: Contact): Contact => ({ id: c.id, name: c.name, emails: [], phones: [], links: [], addresses: [], tags: [], dates: [], createdAt: c.createdAt, updatedAt: c.updatedAt }) as Contact;
  const named = query.trim() ? findPeople([...cards.values()].map(bare), query).flatMap((c) => cards.get(c.id) ?? []) : [];
  // Someone asked about by address comes too, whatever they are called on the card.
  const found = [...new Set([...[...cards.values()].filter(isOf), ...named])].slice(0, NAMES);
  return {
    people: found.map((c) => {
      const is = isOf(c);
      return { id: c.id, name: nameOf(c), has: [...(kept(c.phones) ? ["phone" as const] : []), ...(kept(c.emails) ? ["email" as const] : [])], ...(is ? { is } : {}) };
    }),
  };
}
export const reachOf = (c: Contact, what: unknown): string | null => (what === "phone" ? kept(c.phones) : what === "email" ? kept(c.emails) : undefined) ?? null;

/** `people`: best first, as `findPeople` gives them. `any`: there are contacts at all. */
export function findScreen(people: readonly Contact[], any: boolean): LauncherAnswer {
  return {
    screen: "list", placeholder: "Find a person", search: "app", items: people.slice(0, LAUNCHER_PEOPLE).map(personItem),
    empty: any ? { title: "Nobody matches", text: "Try fewer words." } : { title: "No contacts yet", text: "Add someone in People." },
  };
}

/** "Choose from People" in another app: Mini draws the list (ui/shell/src/frame/ContactPick.tsx), and only the pressed name leaves it. */
export function pickRows(people: readonly Contact[], any: boolean): { any: boolean; people: { id: string; name: string; under?: string }[] } {
  return { any, people: people.slice(0, LAUNCHER_PEOPLE).map((p) => {
    const under = oneLine([p.role, p.company].filter(Boolean).join(", ") || p.emails[0]?.value || p.phones[0]?.value || "", 120);
    return { id: p.id, name: nameOf(p), ...(under ? { under } : {}) };
  }) };
}
