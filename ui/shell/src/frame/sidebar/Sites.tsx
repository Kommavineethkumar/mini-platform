// The Sites layout (TAB-25): the open tabs grouped by site, the chosen site first (the tiles above pick it), every site a group
// that folds to its heading and count, by click or keyboard (Enter or Space toggles, Left folds, Right unfolds). The fold is
// remembered per site in the sidebar's fold store (`site:<host>`). Rows that have no site stay under "Everything else".
import { Icon } from "@mini/kit";
import { sidebarLayoutEntries as entries, now, chosenSite, chooseSite, folded, toggleFold } from "../../state/sidebar";
import { buildSites, keyOf, type SbEntry } from "../../state/sidebarModel";
import { EntryIcon, EntryRow, type MenuAt } from "./rows";
import "./inbox-sites.css";

/** The fold store's key for one site. */
export const siteFoldKey = (host: string) => `site:${host}`;
const groupId = (host: string) => `sb-site-${host.replace(/[^a-z0-9-]/gi, "_")}`;
const tabs = (n: number) => `${n} ${n === 1 ? "tab" : "tabs"}`;

function SiteGroup({ host, list, onMenu }: { host: string; list: SbEntry[]; onMenu: (m: MenuAt) => void }) {
  const key = siteFoldKey(host);
  const collapsed = folded.value.has(key);
  const id = groupId(host);
  return <section class="sb-site-group" data-site={host}>
    <button type="button" class="sb-sites-heading" aria-expanded={!collapsed} aria-controls={collapsed ? undefined : id}
      aria-label={`${host}, ${tabs(list.length)}`} aria-keyshortcuts="ArrowLeft ArrowRight"
      onClick={() => toggleFold(key)}
      onKeyDown={(ev) => {
        if ((ev.key === "ArrowLeft" && !collapsed) || (ev.key === "ArrowRight" && collapsed)) { ev.preventDefault(); toggleFold(key); }
      }}>
      <span class="sb-disc in"><Icon name="right" size={10} stroke={2} style={{ transform: collapsed ? undefined : "rotate(90deg)" }} /></span><span class="sb-site-host">{host}</span> <span>{tabs(list.length)}</span>
    </button>
    {!collapsed && <div id={id} class="sb-site-rows">
      {list.map((e) => <EntryRow key={keyOf(e)} node={{ entry: e, children: [] }} onMenu={onMenu} />)}
    </div>}
  </section>;
}

export function SitesList({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  const model = buildSites(entries.value, now.value);
  const selected = model.sites.find((s) => s.host === chosenSite.value) ?? model.sites.find((s) => s.entries.some((e) => e.state?.active)) ?? model.sites[0];
  const ordered = selected ? [selected, ...model.sites.filter((s) => s !== selected)] : model.sites;
  return <>
    <div class="sb-sites-grid" role="group" aria-label="Sites">
      {model.sites.map((site) => <button type="button" key={site.host} class="sb-site" aria-pressed={site.host === selected?.host} onClick={() => chooseSite(site.host)}>
        <span class="sb-site-icon"><EntryIcon e={site.entries[0]!} size={22} /></span><span>{site.host}</span>
      </button>)}
    </div>
    {ordered.map((site) => <SiteGroup key={site.host} host={site.host} list={site.entries} onMenu={onMenu} />)}
    {model.other.length > 0 && <><div class="sb-sites-heading">Everything else <span>{model.other.length}</span></div>
      {model.other.map((e) => <EntryRow key={keyOf(e)} node={{ entry: e, children: [] }} onMenu={onMenu} />)}</>}
    {!model.sites.length && !model.other.length && <div class="sb-empty">No open items.</div>}
  </>;
}
