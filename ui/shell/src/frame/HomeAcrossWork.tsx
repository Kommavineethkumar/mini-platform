// The list under the line of hours in "Your work across workspaces" (labs.acrossDay): what waits on the person, their tasks and the dates of
// the apps they made, a row each with the workspace it is in. What is on it and in which order is state/acrossWork.ts.
import { useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Button } from "@mini/kit";
import { api } from "../api/client";
import { useMoreRows } from "../pages/common/hooks";
import { WORK_SHOWN, moreWork, rowWords, type WorkRow } from "../state/acrossWork";
import { openWork } from "../state/acrossDayStore";
import { useHomeRows } from "./homeMoves";
import { WorkspaceMosaic } from "./sidebar/WorkspaceMosaic";

function RowIcon({ row }: { row: WorkRow }) {
  if (row.kind === "ask") return <Avatar name={row.who} size={20} />;
  return <AppIcon src={api.iconUrl(row.appId)} size={18} fallback={row.kind === "task" ? "check" : "cal"} />;
}

export function AcrossWork({ rows, more, note, open }: { rows: readonly WorkRow[]; more: number; note: string; open: (appId: string, params?: unknown, view?: string) => unknown }) {
  const [all, setAll] = useState(false), list = useRef<HTMLUListElement>(null), rest = rows.length - WORK_SHOWN;
  useHomeRows("across", rows.map((r) => r.key));
  useMoreRows(list, all, WORK_SHOWN, "[data-flip-key]");
  return (
    <>
      {rows.length > 0 && (
        <ul ref={list} class="home-list ha-work" aria-label="What is yours to do">
          {(all ? rows : rows.slice(0, WORK_SHOWN)).map((r) => (
            <li key={r.key} data-flip-key={r.key}>
              <button type="button" class="home-row" aria-label={rowWords(r)} onClick={() => openWork(r, open)}>
                <span class="home-row-icon"><RowIcon row={r} /></span>
                <span class="home-row-text">
                  <span class="home-row-title">{r.lead && <><span class="ha-lead">{r.lead}</span>{" "}</>}{r.title}</span>
                  <span class="home-row-sub ha-in"><WorkspaceMosaic seed={r.place.seed} /><span>{r.place.name}{r.from && ` · ${r.from}`}</span></span>
                </span>
                {r.when && <span class="ha-due" data-late={r.late ? "" : undefined}>{r.when}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {rest > 0 && <Button size="sm" kind="ghost" class="ha-more" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${rest} more`}</Button>}
      {more > 0 && (all || rest <= 0) && <p class="ha-none">{moreWork(more)}</p>}
      {note && <p class="ha-none">{note}</p>}
    </>
  );
}
