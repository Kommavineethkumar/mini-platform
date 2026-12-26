// "Between you two" on a person's sheet: what this teammate has open that the reader can see, what the two gave each other,
// and the projects both are in; giving them a task on a board both are on, and getting ready to talk with them (TalkMenu.tsx).
// The pure parts are ../personWork.ts, ../giveTask.ts and ../pairDigest.ts.
import { useEffect, useState } from "preact/hooks";
import { Button, LinkButton, Section } from "@mini/kit";
import * as api from "../portal";
import { EMPTY_GIVE, boardsFor } from "../giveTask";
import { ErrorState, LoadingRows, useResource } from "../kitx";
import { BETWEEN_LIMIT, GAVE_WORDS, betweenTasks, betweenWords, sharedProjects, sharedWords, type BetweenRow } from "../personWork";
import { isoDay } from "../projects";
import { useSession } from "../session";
import type { OrgTask, Person } from "../types";
import { bare } from "../util";
import { meOf } from "./answerParts";
import { GiveTask } from "./GiveTask";
import { useLinkOnce } from "./linkOnce";
import { TalkMenu } from "./TalkMenu";

export function BetweenYou({ person, people, onOpen }: { person: Person; /** The Portal's people, for giving work to whoever covers. */ people?: readonly Person[]; onOpen: (task: OrgTask) => void }) {
  const s = useSession();
  return <Between key={JSON.stringify([s.account, s.me.user.id, s.org.id, person.userId])} person={person} people={people} onOpen={onOpen} />;
}

function Between({ person, people, onOpen }: { person: Person; people?: readonly Person[] | undefined; onOpen: (task: OrgTask) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  // Every task this person may read, as Home and Projects ask for it, so the answer they already have is used here.
  const tasks = useResource(() => api.orgTasks(org), [org], false, ["tasks"]);
  const [all, setAll] = useState(false);
  const [giving, setGiving] = useState(false);
  const [draft, setDraft] = useState(EMPTY_GIVE);
  const boards = boardsFor({ ...meOf(s), workspaces: s.org.workspaces }, person);
  const offered = boards.both.length > 0 || boards.ask.length > 0;
  // "Give a task…" in Mini's search opens the form with the sheet. Which boards there are may come a moment later than the person;
  // once the tasks are here too, the button is enough.
  const link = useLinkOnce((p) => !!p.give && p.person === person.userId);
  const [seenTo, setSeenTo] = useState<object>();
  const asked = !!link && link !== seenTo;
  const settled = tasks.data !== undefined || !!tasks.error;
  useEffect(() => {
    if (!asked || !(offered || settled)) return;
    setSeenTo(link);
    if (offered) setGiving(true);
  }, [asked, offered, settled]);
  // Without a day the new task is last in the list, so the whole list is shown once one was given.
  const given = () => { setGiving(false); setDraft(EMPTY_GIVE); setAll(true); void tasks.reload(); };
  const rows = betweenTasks(tasks.data ?? [], s.me.user.id, person.userId, isoDay());
  const shared = sharedWords(sharedProjects(s.org.workspaces, person));
  return (
    <Section title="Between you two" sub={betweenWords(rows)}
      right={<div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        {offered && <Button size="sm" haspopup="dialog" onClick={() => setGiving(true)}>Give a task…</Button>}
        {/* Not while the tasks are still on their way: they would be called unread. */}
        {(tasks.data || tasks.error) && <TalkMenu person={person} rows={tasks.data && rows} stale={!!tasks.error} />}
      </div>}>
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
      {giving && <GiveTask person={person} people={people} boards={boards} tasks={tasks.data} draft={draft} onDraft={setDraft} onClose={() => setGiving(false)} onGiven={given} />}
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
