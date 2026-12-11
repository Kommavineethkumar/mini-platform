// Stacks layout (direction 07): the active pile's entries on top, the other piles with tiny thumbnails and counts,
// and "N loose tabs" with a Tidy button that hands them to the Agent app.
import { Icon } from "@mini/kit";
import { useState } from "preact/hooks";
import { buildStacks, keyOf, pileSubtitle, tidyPrompt, type Pile, type SbEntry } from "../../state/sidebarModel";
import { appName, choosePile, chosenPile, now } from "../../state/sidebar";
import { liftGroups, liftRows } from "../../state/attention";
import { attendedEntries, attentionLookup } from "../../state/attentionStore";
import { appById, openView, toast } from "../../state/store";
import { EntryIcon, EntryRow, type MenuAt } from "./rows";
import { sidebarCommand } from "./commands";
import { dropOnFolder, leave, overFolder, sbDrop } from "./dnd";
import { KinLooseOffers, kinTidyHint } from "./kinLoose";

const AGENT = "dev.mini.agent";

export function PileThumbs({ p }: { p: Pile }) {
  const th = [...p.thumbs].reverse();
  return (
    <span class="sb-pile" aria-hidden="true">
      {th.map((t, i) => (
        <span key={keyOf(t.entry)} class={`sb-th${t.thumbnail ? " img" : ""}`} style={{ "--i": i, "--c": t.color }}>
          {t.thumbnail ? <img src={t.thumbnail} alt="" draggable={false} /> : <EntryIcon e={t.entry} size={8} />}
        </span>
      ))}
    </span>
  );
}

/** Tidy: hand the loose tabs to the Agent app to sort into piles (Stacks and Thread). */
export function tidyLoose(loose: readonly SbEntry[], piles: readonly Pile[]) {
  if (!appById.value.get(AGENT)?.enabled) { toast("Install the Agent app to tidy tabs into piles.", { icon: "agent" }); return; }
  // Kin (lab): the sets of loose tabs that came from one another go with the prompt, by tab id, so they stay together.
  const prompt = [tidyPrompt(loose, piles), ...kinTidyHint(loose)].join("\n");
  openView({ appId: AGENT, viewId: "panel", params: { prompt, send: true, source: "sidebar" } });
}

/** A pile backed by an app group (`g:<appId>:<groupId>`) takes dropped tabs of that app. */
export function pileDrop(p: Pile) {
  const appId = p.entries[0]?.appId;
  if (!appId || !p.id.startsWith(`g:${appId}:`)) return {};
  const groupId = p.id.slice(`g:${appId}:`.length);
  const key = `folder:${appId}:${groupId}`;
  return {
    "data-drop": sbDrop.value?.key === key ? "into" : undefined,
    onDragOver: (ev: DragEvent) => overFolder(appId, groupId, ev),
    onDragLeave: (ev: DragEvent) => leave(key, ev),
    onDrop: (ev: DragEvent) => dropOnFolder(appId, groupId, p.title, ev),
  };
}

export function StacksList({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  const [showLoose, setShowLoose] = useState(false);
  // What needs you, first (lab): the rows carry the shell's own unread mark, and rows and piles that call for the person lead.
  // With the lab off the entries are the sidebar's own and every row is idle, so both lifts hand their input back.
  const att = attentionLookup.value;
  const s = buildStacks(attendedEntries.value, now.value, chosenPile.value, appName);
  const swapIn = (p: Pile) => {
    setShowLoose(false);
    choosePile(p.id);
    const first = [...p.entries].sort((a, b) => (b.lastActiveAt ?? b.openedAt ?? 0) - (a.lastActiveAt ?? a.openedAt ?? 0))[0];
    if (first && p.id.startsWith("g:")) void sidebarCommand(first, "activate");
  };
  const tidy = () => tidyLoose(s.loose, [...(s.active ? [s.active] : []), ...s.piles]);
  const top = showLoose && s.loose.length ? null : s.active;
  const piles = liftGroups(top ? s.piles : [...(s.active ? [s.active] : []), ...s.piles], (p) => p.entries, att);
  const topEntries = liftRows(top ? top.entries : s.loose, (e) => e, att);
  return (
    <>
      {(top || s.loose.length > 0) && (
        <div class="sb-onscreen" key={top?.id ?? "loose"}>
          <div class="sb-stackh">
            <Icon name="layers" size={14} />
            <span class="nm" data-cut-tip="">{top ? top.title : "Tabs"}</span>
            <span class="sb-meta num">{topEntries.length}</span>
          </div>
          {topEntries.map((e) => <EntryRow key={keyOf(e)} node={{ entry: e, children: [] }} onMenu={onMenu} sibs={`pile:${top?.id ?? "loose"}`} />)}
        </div>
      )}
      {piles.length > 0 && (
        <>
          <div class="sb-secrow"><div class="sb-sechead static"><span class="grow">Stacks</span><span class="sb-meta num">{piles.length}</span></div></div>
          {piles.map((p) => (
            <button type="button" key={p.id} class="sb-pilerow" onClick={() => swapIn(p)} aria-label={`${p.title}, ${pileSubtitle(p)}. Show stack`}
              {...pileDrop(p)}>
              <PileThumbs p={p} />
              <span class="tx"><span class="nm" data-cut-tip="">{p.title}</span><span class="sub" data-cut-tip="">{pileSubtitle(p)}</span></span>
            </button>
          ))}
        </>
      )}
      {top && s.loose.length > 0 && (
        <div class="sb-loose">
          <span class="sb-fstack">{s.loose.slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
          <button type="button" class="t" onClick={() => setShowLoose(true)} title="Show the loose tabs">{s.loose.length} loose {s.loose.length === 1 ? "tab" : "tabs"}</button>
          <button type="button" class="sb-tidy" onClick={tidy} aria-label="Tidy: ask the agent to sort loose tabs into piles"><Icon name="wand" size={13} />Tidy</button>
        </div>
      )}
      {s.loose.length > 1 && <KinLooseOffers loose={s.loose} canShow={false} />}
      {!top && s.loose.length > 1 && (
        <div class="sb-loose">
          <span class="t">Sort these into piles by task</span>
          <button type="button" class="sb-tidy" onClick={tidy} aria-label="Tidy: ask the agent to sort loose tabs into piles"><Icon name="wand" size={13} />Tidy</button>
        </div>
      )}
      {!top && !s.loose.length && !s.piles.length && <div class="sb-empty">No piles yet. Tabs your apps group together show up here as piles.</div>}
    </>
  );
}
