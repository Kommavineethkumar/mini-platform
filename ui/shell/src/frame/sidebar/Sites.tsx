import { Icon } from "@mini/kit";
import { entries, now, chosenSite, chooseSite, folded, toggleFold } from "../../state/sidebar";
import { buildSites, keyOf } from "../../state/sidebarModel";
import { EntryIcon, EntryRow, type MenuAt } from "./rows";
import "./inbox-sites.css";

export function SitesList({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  const model = buildSites(entries.value, now.value);
  const selected = model.sites.find((s) => s.host === chosenSite.value) ?? model.sites.find((s) => s.entries.some((e) => e.state?.active)) ?? model.sites[0];
  const foldKey = `site:${selected?.host ?? ""}`;
  const collapsed = folded.value.has(foldKey);
  const other = [...model.sites.filter((s) => s !== selected).flatMap((s) => s.entries), ...model.other];
  return <>
    <div class="sb-sites-grid" role="group" aria-label="Sites">
      {model.sites.map((site) => <button type="button" key={site.host} class="sb-site" aria-pressed={site.host === selected?.host} onClick={() => chooseSite(site.host)}>
        <span class="sb-site-icon"><EntryIcon e={site.entries[0]!} size={22} /></span><span>{site.host}</span>
      </button>)}
    </div>
    {selected && <><button type="button" class="sb-sites-heading" aria-expanded={!collapsed} onClick={() => toggleFold(foldKey)}>
      <span class="sb-disc in"><Icon name="right" size={10} stroke={2} style={{ transform: collapsed ? undefined : "rotate(90deg)" }} /></span>{selected.host} <span>{selected.entries.length} {selected.entries.length === 1 ? "tab" : "tabs"}</span></button>
      {!collapsed && selected.entries.map((e) => <EntryRow key={keyOf(e)} node={{ entry: e, children: [] }} onMenu={onMenu} />)}</>}
    {other.length > 0 && <><div class="sb-sites-heading">Everything else <span>{other.length}</span></div>
      {other.map((e) => <EntryRow key={keyOf(e)} node={{ entry: e, children: [] }} onMenu={onMenu} />)}</>}
    {!model.sites.length && !model.other.length && <div class="sb-empty">No open items.</div>}
  </>;
}
