// "Recently deleted" (../recentlyDeleted.ts), from More in the header: every recipe and routine that can still be put back, who
// deleted it and when, each with Put back. It reads the list when it opens and again after each one.
import { Button, Dialog, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { appInfo, deviceTzOffset } from "../core";
import { type DeletedItem, pastWhen } from "../recentlyDeleted";
import { KEPT_DAYS } from "../undo";
import { api, explain } from "./api";
import { useFocusBack } from "./focus";

const byWhom = (by: string) => (by === "agent" ? " by the agent" : by.startsWith("app:") ? ` by ${appInfo(by.slice(4)).name}` : "");

/** What was put back, in a sentence. */
export const putBackLine = (d: DeletedItem, resumed: number) =>
  `Put back “${d.title}”${resumed ? `. ${resumed === 1 ? "Its routine runs" : `Its ${resumed} routines run`} again` : ""}`;

export function RecentlyDeleted({ onClose, onPutBack }: { onClose: () => void; onPutBack: () => void }) {
  const [items, setItems] = useState<DeletedItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useFocusBack(busy !== null); // it could not be put back: the row is still there
  const working = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  const read = async () => {
    try { const list = await api.deleted(); if (live.current) setItems(list); }
    catch (e) { if (live.current) setError(`Mini could not read what was deleted. ${explain(e)}`); }
  };
  useEffect(() => { void read(); return () => { live.current = false; }; }, []);

  // The row that was put back leaves with its button: focus goes to the one now in its place, else to Done.
  const box = useRef<HTMLDivElement>(null);
  const backAt = useRef<number>();
  useLayoutEffect(() => {
    if (backAt.current === undefined || working.current) return;
    const rows = box.current?.querySelectorAll<HTMLElement>("li button") ?? [];
    (rows[Math.min(backAt.current, rows.length - 1)] ?? box.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(".df .btn"))?.focus();
    backAt.current = undefined;
  }, [items, busy]);

  const putBack = async (d: DeletedItem, at: number) => {
    if (working.current) return;
    working.current = true;
    setBusy(d.kind + d.id); setError(null);
    try {
      const resumed = await api.putBack(d);
      mini.ui.toast(putBackLine(d, resumed));
      onPutBack();
      await read();
      backAt.current = at;
    } catch (e) { if (live.current) setError(explain(e)); }
    working.current = false;
    if (live.current) setBusy(null);
  };

  const now = Date.now(), tz = deviceTzOffset();
  return (
    <Dialog title="Recently deleted" width={460} onClose={onClose} sub={`Recipes and routines stay here for ${KEPT_DAYS} days after they are deleted.`}
      footer={<Button onClick={onClose}>Done</Button>}>
      <div ref={box}>
        {items?.length === 0 && <div class="rc-sub" role="status">Nothing left to put back.</div>}
        {!!items?.length && (
          <ul class="rd">
            {items.map((d, i) => (
              <li key={d.kind + d.id}>
                <span class="rd-ic"><Icon name={d.kind === "recipe" ? "wand" : "clock"} size={14} /></span>
                <span class="rd-main">
                  <span class="rd-t">{d.title}</span>
                  <span class="rc-sub">{d.kind === "recipe" ? "Recipe" : `Routine${d.when ? `, ${d.when}` : ""}`}</span>
                  <span class="rc-sub">Deleted {pastWhen(d.keptAt, tz, now)}{byWhom(d.by)}</span>
                </span>
                <Button size="sm" label={`Put back ${d.title}`} disabled={busy !== null} onClick={() => void putBack(d, i)}>{busy === d.kind + d.id ? "Putting back…" : "Put back"}</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <div class="rc-err" role="alert">{error}</div>}
    </Dialog>
  );
}
