// "Between you two" on a person's sheet: what this teammate has open that the reader can see, what the two gave each other,
// and the projects both are in. The pure part is ../personWork.ts.
import { useState } from "preact/hooks";
import { LinkButton, Section } from "@mini/kit";
import * as api from "../portal";
import { ErrorState, LoadingRows, useResource } from "../kitx";
import { BETWEEN_LIMIT, GAVE_WORDS, betweenTasks, betweenWords, sharedProjects, sharedWords, type BetweenRow } from "../personWork";
import { isoDay } from "../projects";
import { useSession } from "../session";
import type { OrgTask, Person } from "../types";
import { bare } from "../util";

export function BetweenYou({ person, onOpen }: { person: Person; onOpen: (task: OrgTask) => void }) {
  const s = useSession();
  return <Between key={JSON.stringify([s.account, s.me.user.id, s.org.id, person.userId])} person={person} onOpen={onOpen} />;
}

function Between({ person, onOpen }: { person: Person; onOpen: (task: OrgTask) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  // Every task this person may read, as Home and Projects ask for it, so the answer they already have is used here.
  const tasks = useResource(() => api.orgTasks(org), [org], false, ["tasks"]);
  const [all, setAll] = useState(false);
  const rows = betweenTasks(tasks.data ?? [], s.me.user.id, person.userId, isoDay());
  const shared = sharedWords(sharedProjects(s.org.workspaces, person));
  return (
    <Section title="Between you two" sub={betweenWords(rows)}>
      {tasks.error && <ErrorState error="Could not read tasks" onRetry={tasks.reload} read />}
      {tasks.data === undefined ? !tasks.error && <LoadingRows rows={2} />
        : rows.length === 0 ? !tasks.error && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>No open tasks you can see.</div> : (
          <div class="pt-gave">
            <div>
              <h4 class="muted">Open tasks you can both see</h4>
              <ul class="portal-list" aria-label="Open tasks you can both see">
                {(all ? rows : rows.slice(0, BETWEEN_LIMIT)).map((r) => <Row key={r.task.id} row={r} onOpen={() => onOpen(r.task)} />)}
              </ul>
              {rows.length > BETWEEN_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
            </div>
          </div>
        )}
      {shared && <div class="muted" style={{ fontSize: "var(--fs-sm)", overflowWrap: "anywhere" }}>{shared}</div>}
    </Section>
  );
}

function Row({ row, onOpen }: { row: BetweenRow; onOpen: () => void }) {
  const facts = [row.place, row.gave && GAVE_WORDS[row.gave]].filter(Boolean);
  return (
    <li class="portal-row">
      <button type="button" class="portal-rowbtn" onClick={onOpen} aria-label={`${[row.title, ...facts, row.due].filter(Boolean).join(". ")}. Open on the board`}>
        <span class="pt-gave-main">
          <span class="ell">{row.title}</span>
          {facts.length > 0 && <span class="muted portal-parts">{facts.map((f, i) => <span key={i}>{f}{i < facts.length - 1 ? " · " : ""}</span>)}</span>}
        </span>
        {row.due && <span class={`num pt-gave-due${row.late ? " late" : ""}`}>{row.due}</span>}
      </button>
    </li>
  );
}
