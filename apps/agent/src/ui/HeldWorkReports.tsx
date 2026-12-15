import { Button } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { HeldWorkList, HeldWorkRow } from "./heldWorkReview";

type Check = { list: HeldWorkList; row: HeldWorkRow; abort: AbortController };
type Opened = { check: Check } & ({ at: "checking" } | { at: "unavailable" } | { at: "ready"; body: string });

export function HeldWorkReports({ list, localBots, check, refresh }: {
  list: HeldWorkList;
  localBots: readonly string[];
  check: (row: HeldWorkRow, signal: AbortSignal) => Promise<string | undefined>;
  refresh: () => void;
}) {
  const [opened, setOpened] = useState<Opened>();
  const flight = useRef<Check>();
  const close = () => {
    flight.current?.abort.abort();
    flight.current = undefined;
    setOpened(undefined);
  };
  const rows = list.at === "ready" ? list.rows.filter(row => !localBots.includes(row.botId)) : [];
  const shown = opened?.check.list === list && rows.includes(opened.check.row) ? opened : undefined;
  useLayoutEffect(() => {
    if (opened && !shown) close();
  }, [opened, shown]);
  useLayoutEffect(() => () => {
    flight.current?.abort.abort();
    flight.current = undefined;
  }, []);

  const open = async (row: HeldWorkRow) => {
    if (flight.current?.list === list && flight.current.row === row) return;
    close();
    const reading = { list, row, abort: new AbortController() };
    flight.current = reading;
    setOpened({ check: reading, at: "checking" });
    let body: string | undefined;
    try { body = await check(row, reading.abort.signal); } catch { /* The detail check never reveals a raw response. */ }
    if (flight.current !== reading) return;
    flight.current = undefined;
    setOpened(body === undefined ? { check: reading, at: "unavailable" } : { check: reading, at: "ready", body });
  };

  return (
    <section class="ag-mail-bot" aria-label="Reports to review">
      <header>
        <h3>Reports to review</h3>
        <Button size="sm" disabled={list.at === "checking"} onClick={() => { close(); refresh(); }}>Check reports</Button>
      </header>
      <p class="muted">Read reports that Portal is holding for you from bots not on this device.</p>
      {list.at === "checking" && <p role="status">Checking for reports…</p>}
      {list.at === "unavailable" && <p role="status">Couldn’t check for reports. Try checking again.</p>}
      {list.at === "ready" && !rows.length && <p role="status">No held reports from bots that aren’t on this device.</p>}
      {rows.length > 0 && <ul class="ag-mail-list">{rows.map(row => (
        <li key={row.taskId}>
          <span class="ag-mail-subject">{row.title}</span>
          <Button size="sm" label={`Read report: ${row.title}`} disabled={shown?.check.row === row && shown.at === "checking"}
            onClick={() => void open(row)}>Read report</Button>
        </li>
      ))}</ul>}
      {shown && <section aria-label="Checked report">
        <header>
          <h4>{shown.check.row.title}</h4>
          <Button size="sm" onClick={close}>Close report</Button>
        </header>
        {shown.at === "checking" ? <p role="status">Checking this report…</p> : shown.at === "unavailable"
          ? <p role="status">Couldn’t confirm this report. Check reports before opening it again.</p>
          : <>
            <p class="muted">Checked when you opened it. This is not a live view.</p>
            <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{shown.body}</p>
          </>}
      </section>}
    </section>
  );
}
