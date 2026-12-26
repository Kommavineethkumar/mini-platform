// The links of a Quick links widget, one row each: what it opens, its title and icon, and where it stands. A new row asks for a
// web address first, since that is what most people paste; the title and the icon follow from it when they are left alone.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Field, IconButton, Select, useListMotion } from "@mini/kit";
import type { QuickLink } from "../core/builtins";
import { uid } from "../core/doc";
import { CORE_PAGES, linkIcon, moveLink, newLink, siteName, webAddress } from "../core/links";
import type { Store } from "../store";
import { useStore } from "./ctx";

/** The words a person sees for each link icon; the stored value stays the icon's name. */
const LINK_ICONS: Record<string, string> = {
  agent: "Agent", grid: "Apps", bell: "Bell", history: "History", map: "Map", gear: "Gear", note: "Note", globe: "Web",
  folder: "Folder", star: "Star", book: "Book", term: "Terminal", code: "Code", kanban: "Board", mail: "Mail", cal: "Calendar",
};
export const SITE = "url|";

/** An app's name from the widgets it offers, or from its id when Mini does not say ("dev.mini.agent" is Agent). */
function appName(store: Store, id: string, given?: string): string {
  if (given && given !== id) return given;
  const last = id.split(".").pop() ?? id;
  return store.decls.value.find((d) => d.appId === id)?.appName ?? last.charAt(0).toUpperCase() + last.slice(1);
}
/** What a link opens, in words. */
export const targetName = (store: Store, l: Pick<QuickLink, "app" | "view">): string =>
  l.app === "core" ? CORE_PAGES.find(([v]) => v === l.view)?.[1] ?? "Mini" : appName(store, l.app ?? "");

/** What a link may open, for the Opens menu: a website, the apps here, and Mini's own pages. */
export function useTargets(store: Store): { value: string; label: string }[] {
  const [apps, setApps] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { store.host.summary().then((s) => setApps(s.apps)).catch(() => {}); }, []);
  return [
    { value: SITE, label: "A website" },
    ...apps.filter((a) => !a.id.startsWith("core")).map((a) => ({ value: `${a.id}|main`, label: appName(store, a.id, a.name) })).sort((a, b) => a.label.localeCompare(b.label)),
    ...CORE_PAGES.map(([v, n]) => ({ value: `core|${v}`, label: `${n} (Mini page)` })),
  ];
}

const field = (id: string) => `link-address-${id}`;
export const focusAddress = (id: string) => document.querySelector<HTMLElement>(`[name="${field(id)}"]`)?.focus();

export function LinksEditor({ links, errors, onChange, onEnter }: {
  links: QuickLink[]; /** By link id, once the person tried to save. */ errors: Record<string, string>;
  onChange: (l: QuickLink[]) => void; onEnter: () => void;
}) {
  const store = useStore();
  const targets = useTargets(store);
  const box = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("");
  // A link that is added, moved or removed goes there, and another kind of target makes room for its address.
  useListMotion(box, links.map((l) => l.id), { layout: links.map((l) => (l.url !== undefined ? "site" : "app")).join() });
  // The button to be on once the list is drawn again: a moved row takes its own along, a removed one leaves it to a neighbour.
  const next = useRef<{ id: string; act: string } | null>(null);
  useEffect(() => {
    const n = next.current; next.current = null;
    if (!n || !box.current) return;
    const row = [...box.current.querySelectorAll<HTMLElement>(".lk-row")].find((r) => r.dataset.link === n.id);
    const on = (act: string) => row?.querySelector<HTMLButtonElement>(`[data-act="${act}"] button:not(:disabled)`);
    (on(n.act) ?? on(n.act === "up" ? "down" : "up") ?? box.current.querySelector<HTMLElement>(".lk-new button"))?.focus();
  }, [links]);

  const update = (id: string, patch: Partial<QuickLink>) => onChange(links.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const name = (l: QuickLink) => l.title.trim() || (l.url !== undefined ? siteName(webAddress(l.url) ?? "") : targetName(store, l)) || "new link";
  const move = (l: QuickLink, by: 1 | -1) => {
    const list = moveLink(links, l.id, by);
    next.current = { id: l.id, act: by < 0 ? "up" : "down" };
    setSaid(`${name(l)}, ${list.findIndex((x) => x.id === l.id) + 1} of ${list.length}.`);
    onChange(list);
  };
  const remove = (l: QuickLink, i: number) => {
    next.current = { id: (links[i + 1] ?? links[i - 1])?.id ?? "", act: "remove" };
    setSaid(`${name(l)} removed.`);
    onChange(links.filter((x) => x !== l));
  };
  const add = () => { const l = newLink(uid("l")); onChange([...links, l]); setTimeout(() => focusAddress(l.id), 0); };
  return (
    <div class="lk-ed" ref={box}>
      {links.map((l, i) => {
        const site = l.url !== undefined, cur = site ? SITE : `${l.app}|${l.view ?? "main"}`;
        // A target missing from the list (another view, or an app that is not installed) keeps its place in it, by name.
        const opts = targets.some((t) => t.value === cur) ? targets : [{ value: cur, label: targetName(store, l) }, ...targets];
        const icon = linkIcon(l), called = name(l);
        return (
          <fieldset class="lk-row" key={l.id} data-link={l.id} data-flip-key={l.id} aria-label={called}>
            <div class="lk-i"><Select value={icon} ariaLabel="Icon" options={Object.entries(LINK_ICONS).map(([value, label]) => ({ value, label }))} onChange={(v) => update(l.id, { icon: v })} /></div>
            <div class="lk-n"><Field value={l.title} ariaLabel="Title" placeholder={called === "new link" ? "Title" : called} onInput={(v) => update(l.id, { title: v })} onEnter={onEnter} /></div>
            <div class="lk-to"><Select value={cur} ariaLabel="Opens" options={opts} onChange={(v) => { const [a, view] = v.split("|"); update(l.id, v === SITE ? { url: "", app: undefined, view: undefined } : { app: a, view, url: undefined }); }} /></div>
            {site && <div class="lk-url"><Field name={field(l.id)} value={l.url ?? ""} ariaLabel="Web address" placeholder="example.com" error={errors[l.id]} onInput={(v) => update(l.id, { url: v })} onEnter={onEnter} /></div>}
            <div class="lk-acts">
              <span data-act="up"><IconButton icon="up" label={`Move ${called} up`} disabled={i === 0} onClick={() => move(l, -1)} /></span>
              <span data-act="down"><IconButton icon="down" label={`Move ${called} down`} disabled={i === links.length - 1} onClick={() => move(l, 1)} /></span>
              <span data-act="remove"><IconButton icon="trash" label={`Remove ${called}`} onClick={() => remove(l, i)} /></span>
            </div>
          </fieldset>
        );
      })}
      <div class="lk-new"><Button size="sm" icon="plus" onClick={add}>Add link</Button></div>
      <div class="sr" role="status">{said}</div>
    </div>
  );
}
