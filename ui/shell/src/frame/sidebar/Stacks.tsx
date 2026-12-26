// Stacks layout (direction 07): the active pile's entries on top, the other piles with tiny thumbnails and counts,
// and "N loose tabs" with a Tidy button that proposes stacks for them on a review card (TidyReview.tsx, flow TAB-07).
import { Icon, RollingTally } from "@mini/kit";
import { useState } from "preact/hooks";
import { buildStacks, foldPile, keyOf, pileSubtitle, type Pile, type SbEntry } from "../../state/sidebarModel";
import { GroupMenuHost } from "./GroupMenu";
import { appName, choosePile, chosenPile, folded, now, toggleFold } from "../../state/sidebar";
import { liftGroups, liftRows } from "../../state/attention";
import { attendedEntries, attentionLookup } from "../../state/attentionStore";
import { AllRow, EarlierFold, EntryIcon, EntryRow, foldKey, type MenuAt } from "./rows";
import { sidebarCommand } from "./commands";
import { dropOnFolder, leave, overFolder, sbDrop } from "./dnd";
import { KinLooseOffers } from "./kinLoose";
import { openTidy } from "./tidyApply";
import { TidyOffer, tidyOfferTabs } from "./TidyOffer";
import { TidyReview } from "./TidyReview";

/** The Tidy button's words for a screen reader. */
export const TIDY_LABEL = "Tidy: review groups for the ungrouped tabs";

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
  const tidyPiles = [...(s.active ? [s.active] : []), ...s.piles];
  const tidy = () => openTidy(s.loose, tidyPiles);
  // While the quiet offer line is up it holds the one Tidy button.
  const offered = s.loose.length > 0 && tidyOfferTabs(s.loose) !== null;
  const top = showLoose && s.loose.length ? null : s.active;
  const piles = liftGroups(top ? s.piles : [...(s.active ? [s.active] : []), ...s.piles], (p) => p.entries, att);
  const topEntries = liftRows(top ? top.entries : s.loose, (e) => e, att);
  // The group on top folds as the same group does in the other layouts, and the choice is shared with them.
  const fold = top ? foldPile({ ...top, entries: topEntries }, now.value) : { fresh: topEntries, earlier: [], label: "", noun: "" };
  const foldId = top ? `open:${foldKey(top, fold.noun)}` : "";
  const row = (e: SbEntry, dim?: boolean) => <EntryRow key={keyOf(e)} node={{ entry: e, children: [] }} onMenu={onMenu} dim={dim} sibs={`pile:${top?.id ?? "loose"}`} />;
  return (
    <>
      {(top || s.loose.length > 0) && (
        <div class="sb-onscreen" key={top?.id ?? "loose"}>
          <div class="sb-stackh">
            <Icon name="layers" size={14} />
            <span class="nm" data-cut-tip="">{top ? top.title : "Tabs"}</span>
            <RollingTally class="sb-meta num" value={topEntries.length} />
          </div>
          {fold.fresh.map((e) => row(e))}
          {fold.earlier.length > 0 && <EarlierFold label={fold.label} count={fold.earlier.length} noun={fold.noun} open={folded.value.has(foldId)} onToggle={() => toggleFold(foldId)}>{fold.earlier.map((e) => row(e, true))}</EarlierFold>}
          {top?.all && <AllRow e={top.all} />}
        </div>
      )}
      {piles.length > 0 && (
        <>
          <div class="sb-secrow"><div class="sb-sechead static"><span class="grow">Groups</span><RollingTally class="sb-meta num" value={piles.length} /></div></div>
          {piles.map((p) => (
            <GroupMenuHost key={p.id} rows={p.entries}>{(menu) => (
              <button type="button" class="sb-pilerow" onClick={() => swapIn(p)} aria-label={`${p.title}, ${pileSubtitle(p)}. Show group`}
                {...menu} {...pileDrop(p)}>
                <PileThumbs p={p} />
                <span class="tx"><span class="nm" data-cut-tip="">{p.title}</span><span class="sub" data-cut-tip="">{pileSubtitle(p)}</span></span>
              </button>
            )}</GroupMenuHost>
          ))}
        </>
      )}
      {s.loose.length > 0 && <TidyOffer loose={s.loose} piles={tidyPiles} />}
      {top && s.loose.length > 0 && (
        <div class="sb-loose">
          <span class="sb-fstack">{s.loose.slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
          <button type="button" class="t" onClick={() => setShowLoose(true)} title="Show the ungrouped tabs">{s.loose.length} ungrouped {s.loose.length === 1 ? "tab" : "tabs"}</button>
          {s.loose.length > 1 && !offered && <button type="button" class="sb-tidy" onClick={tidy} aria-label={TIDY_LABEL}><Icon name="wand" size={13} />Tidy</button>}
        </div>
      )}
      {s.loose.length > 1 && <KinLooseOffers loose={s.loose} canShow={false} />}
      {!top && s.loose.length > 1 && !offered && (
        <div class="sb-loose">
          <span class="t">Sort these into groups by task</span>
          <button type="button" class="sb-tidy" onClick={tidy} aria-label={TIDY_LABEL}><Icon name="wand" size={13} />Tidy</button>
        </div>
      )}
      {s.loose.length > 0 && <TidyReview />}
      {!top && !s.loose.length && !s.piles.length && <div class="sb-empty">No groups yet. Tabs your apps group together show up here.</div>}
    </>
  );
}
