// The dot on a setting that is not how Mini came, and Put back in its "?" (SettingsUi `ChangedRows`). It reads and writes through
// changedModel.ts, as Changed from default does, so only a setting whose default that list knows is marked.
import * as MINI from "@mini/types/appIds";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { eventTaps } from "../../state/store";
import type { PageProps } from "../common/shell";
import { ORDER, changedSettings, loadChangedFacts, putSetting, type AppFacts, type ChangedSetting } from "./changedModel";
import { ChangedRows, controlOf, focusSettingSoon, settingEl, type RowChange } from "./SettingsUi";

/** Sections that read what the host keeps once, when they open: after a row is put back they are drawn anew, so they show it. */
const READS_ONCE: ReadonlySet<string> = new Set(["general", "voice"]);

/** `children` is given a number that goes up when the section has to read its settings again: its key. */
export function RowChanges({ section, toast, children }: { section: string; toast: PageProps["toast"]; children: (turn: number) => ComponentChildren }) {
  const known = ORDER.includes(section);
  const [facts, setFacts] = useState<AppFacts>();
  const [busy, setBusy] = useState<string>();
  const [turn, setTurn] = useState(0);
  const live = useRef(true);
  const read = useRef(async () => { const f = await loadChangedFacts(section); if (live.current) setFacts(f); });
  useEffect(() => {
    live.current = true;
    if (!known) return;
    void read.current();
    // A change made in a row, in another window or by the agent: the host says so.
    const tap = (ev: { type?: string; appId?: unknown }) => {
      if (ev.type === "settings.changed") { void read.current(); return; }
      if (ev.type === "app.settings") {
        if (section !== "tabs" && section !== "voice") return;
        const appId = typeof ev.appId === "string" ? ev.appId : "";
        if (appId && ((section === "tabs" && appId !== MINI.browser) || (section === "voice" && appId !== MINI.voice))) return;
        void read.current();
      }
    };
    eventTaps.add(tap);
    return () => { live.current = false; eventTaps.delete(tap); };
  }, [known]);
  const now = known && facts ? changedSettings(facts).filter((c) => c.section === section) : [];
  // While one is being put back the rows stay as they were: its setter shows the new value at once, and the bubble would go before it is kept.
  const held = useRef(now);
  if (busy === undefined) held.current = now;
  const list = held.current;
  // What was changed before the page was read is simply marked; what a person changes here shows its mark coming.
  const before = useRef<ReadonlySet<string>>();
  if (facts && !before.current) before.current = new Set(list.map((c) => c.id));
  const goTo = useRef<{ row: string; /** The section is being drawn anew: the row may not be there yet. */ anew: boolean }>();
  const put = async (c: ChangedSetting, to: "back" | "value") => {
    setBusy(c.id);
    const ok = await putSetting(c.id, c[to], facts ?? {}).catch(() => false);
    if (live.current) await read.current();
    if (!live.current) return;
    if (ok && to === "back") goTo.current = { row: c.row, anew: READS_ONCE.has(section) };
    setBusy(undefined);
    if (!ok) return; // its own setter has said why
    if (READS_ONCE.has(section)) setTurn((n) => n + 1);
    if (to === "back") toast(`${c.title} is back to ${c.dflt}.`, { label: "Undo", run: () => void put(c, "value") });
  };
  // The bubble has gone with its button, so the keyboard goes on to the row's own control.
  useLayoutEffect(() => {
    const to = goTo.current;
    if (!to || busy !== undefined) return;
    goTo.current = undefined;
    if (to.anew) { focusSettingSoon(to.row, document, { focus: true }); return; }
    const row = settingEl(to.row);
    if (row) controlOf(row)?.focus({ preventScroll: true });
  });
  // Put back and changed again: it is new again.
  useEffect(() => { const ids = new Set(list.map((c) => c.id)); if (before.current) before.current = new Set([...before.current].filter((id) => ids.has(id))); }, [list.length]);
  const key = list.map((c) => `${c.id}=${c.value}`).join("\n");
  // `key` stands for the list, so the rows are drawn again only when it differs
  const rows = useMemo(() => new Map<string, RowChange>(list.map((c) => [c.row, { dflt: c.dflt, busy: busy !== undefined, back: () => void put(c, "back"), now: before.current?.has(c.id) === false }])), [key, busy, facts]);
  return <ChangedRows.Provider value={rows}>{children(turn)}</ChangedRows.Provider>;
}
