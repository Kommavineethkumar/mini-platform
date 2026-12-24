// "Find a person" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): the contacts as
// rows, each opening the person's page or copying a way to reach them. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem } from "@mini/types/launcher";
import { nameOf, oneLine } from "./core/named";
import type { Contact, Detail } from "./types";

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
