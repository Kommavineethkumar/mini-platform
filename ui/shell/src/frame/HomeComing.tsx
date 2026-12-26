// "Coming up" on a project's home page: the next events made from its notes, canvases, sessions, files and chats, each with its day as a
// leaf of a calendar. What is on it is state/homeComing.ts, the asking state/homeWorkStore.ts.
import { useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { useMoreRows } from "../pages/common/hooks";
import { SCHEDULE_APP, dayKey } from "../state/dayGlance";
import { COMING_SHOWN, markDate, markDay, type ComingRow } from "../state/homeComing";
import { now } from "../state/sidebar";
import { HomeSection } from "./HomeSection";
import "./homeComing.css";

export function HomeComing({ rows, open }: { rows: readonly ComingRow[]; /** Opens an app in this pane. */ open: (appId: string, params: unknown) => unknown }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  useMoreRows(list, all, COMING_SHOWN);
  const more = rows.length - COMING_SHOWN, today = dayKey(now.value);
  return (
    <HomeSection title="Coming up" name="coming">
      <ul ref={list} class="home-list">
        {(all ? rows : rows.slice(0, COMING_SHOWN)).map((r) => (
          <li key={r.id}>
            <button type="button" class="home-row" onClick={() => open(SCHEDULE_APP, { eventId: r.id, day: dayKey(r.start) })}>
              {/* The second line says the day as well. */}
              <span class="hc-day" aria-hidden="true" data-today={dayKey(r.day) === today ? "" : undefined}><span>{markDay(r.day)}</span><b>{markDate(r.day)}</b></span>
              <span class="home-row-text">
                <span class="home-row-title">{r.title}</span>
                <span class="home-row-sub">{r.sub}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <Button size="sm" kind="ghost" class="hc-more" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${more} more`}</Button>}
    </HomeSection>
  );
}
