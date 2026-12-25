// "Open at a set time": when a group's pages should open by themselves, asked in one step. The time fields are the snooze picker's
// (kit WhenFields). For a set there is already, the same dialog changes it, leaves out its next time, opens it now or stops it.
import { useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, WhenFields, checkDraft, draftOf, type SnoozeDraft } from "@mini/kit";
import { WEEKDAYS } from "@mini/types/reminderDays";
import { dayOf } from "@mini/types/snoozeRepeat";
import { MAX_GROUP_NAME } from "../core/groupName";
import { SETS_MAX, SET_PAGES_MAX, nextSaid, opensAt, pagesToPick, setColor, setName } from "../core/pageSets";
import type { PageSet } from "../core/types";
import { displayHost, pageTitle } from "../core/url";
import { pageSetAsk } from "../pageSetAsk";
import { openPageSetNow, savePageSet, skipPageSet, stopPageSet } from "../pageSets";
import { tabs, uid } from "../state";
import { useOcclusion } from "../tabActions";
import { useFocusBack } from "./focusFell";
import "./PageSetDialog.css";

const FAILED = "That was not saved. Try again.";

export function PageSetDialog() {
  const ask = pageSetAsk.value;
  return ask && <Ask key={ask.id ?? "new"} id={ask.id} />;
}

function Ask({ id }: { id?: string }) {
  useOcclusion(true, "page-set");
  // As it was when the dialog opened: a page that loads or a tab that closes meanwhile does not change what is read here.
  const [was] = useState(() => {
    const s = tabs.peek(), set = s.sets?.find((x) => x.id === id), group = s.groups.find((g) => g.id === id);
    const pages = pagesToPick(s, group ? group.id : set ? set.id : null, set);
    // A group is meant as a whole. Of tabs that stand by themselves, only the one in front is.
    const picked = set ? set.pages.map((p) => p.id) : group ? pages.slice(0, SET_PAGES_MAX).map((p) => p.id) : pages.filter((p) => p.id === s.activeId).map((p) => p.id);
    return { set, group, pages, picked: new Set(picked), full: !set && (s.sets?.length ?? 0) >= SETS_MAX };
  });
  const { set, group, pages } = was;
  const [now] = useState(() => Date.now());
  const [first] = useState<SnoozeDraft>(() => draftOf(now, set ? { until: opensAt(set), repeat: set.when } : { repeat: { at: "09:00", days: [...WEEKDAYS] } }));
  const [draft, setDraft] = useState(first);
  const [name, setNameTo] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(was.picked);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState(was.full ? `You have ${SETS_MAX} sets of pages already. Stop one, then add this one.` : "");
  const [busy, setBusy] = useState(false);
  const pressed = useRef(false);
  useFocusBack(busy);
  const close = () => { if (!pressed.current) pageSetAsk.value = null; };
  const chosen = pages.filter((p) => picked.has(p.id));
  const run = async (work: () => Promise<unknown>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const ok = await work().then((v) => v !== false, () => false);
    pressed.current = false;
    if (ok) pageSetAsk.value = null; else { setBusy(false); setError(FAILED); }
  };
  const save = () => {
    const check = checkDraft(draft, Date.now()), rule = check.ok ? check.repeat : null;
    if (!check.ok || !rule || !chosen.length) { setTried(true); return; }
    const next: PageSet = {
      id: set?.id ?? group?.id ?? uid("g"), name: set?.name ?? group?.name ?? name.trim(), color: set?.color ?? group?.color ?? setColor(tabs.peek().sets?.length ?? 0),
      pages: chosen, when: rule, day: dayOf(check.until), ...(set?.opened ? { opened: set.opened } : {}),
    };
    void run(() => savePageSet(next, set));
  };
  const tick = (page: string, on: boolean) => setPicked((old) => { const next = new Set(old); if (on) next.add(page); else next.delete(page); return next; });
  const full = chosen.length >= SET_PAGES_MAX;
  // Until something about the time is changed, the next time above is what there is to say of it.
  const same = !!set && draft === first;
  const title = set ? `When “${setName(set)}” opens` : group?.name ? `Open “${group.name}” at a set time` : "Open pages at a set time";
  return (
    <Dialog title={title} sub={set ? undefined : "They open together, as a tab group."} width={440} typed={[name, draft, [...picked].sort()]} onClose={close} first={set ? ".snz-fields input" : undefined}
      footer={<>
        {set && <Button kind="danger" disabled={busy} onClick={() => void run(() => stopPageSet(set))}>Stop opening these</Button>}
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={busy || !chosen.length || was.full} onClick={save}>{set ? "Save changes" : "Set time"}</Button>
      </>}>
      <form class="ps-ask" noValidate onSubmit={(ev) => { ev.preventDefault(); if (!busy && !was.full) save(); }}>
        {set && (
          <div class="ps-next">
            <span>Next: <strong>{nextSaid(set, now)}</strong></span>
            <Button size="sm" disabled={busy} onClick={() => void run(() => skipPageSet(set))}>Skip this time</Button>
            <Button size="sm" disabled={busy} onClick={() => void run(() => openPageSetNow(set.id))}>Open now</Button>
          </div>
        )}
        {!set && !group && <Field label="Name" value={name} onInput={(v) => setNameTo(v.slice(0, MAX_GROUP_NAME))} disabled={busy} placeholder="Your pages" />}
        <WhenFields draft={draft} onChange={(d) => { setDraft((old) => ({ ...old, ...d })); setTried(false); }} now={now} tried={tried} always still={same} />
        <fieldset class="ps-pick" aria-label="Pages to open">
          {pages.map((p) => (
            <Checkbox key={p.id} checked={picked.has(p.id)} disabled={busy || (full && !picked.has(p.id))} onChange={(on) => tick(p.id, on)}
              label={<span class="ps-ti" dir="auto">{pageTitle(p)}</span>} sub={pageTitle(p) !== displayHost(p.url) && <span class="ps-ho" title={p.url}>{displayHost(p.url)}</span>} />
          ))}
        </fieldset>
        {!pages.length && <p class="muted ps-note">Open the web pages you want first, then come back here.</p>}
        {full && pages.length > SET_PAGES_MAX && <p class="muted ps-note">Up to {SET_PAGES_MAX} pages can open together.</p>}
        {error && <ErrorNote error={error} />}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
