// "Work on these" on a project's home page: the open Board tasks its notes, canvases and sessions are on, under one thin line that says
// how much of it is done. What is on it is state/homeWork.ts, the asking state/homeWorkStore.ts; frame/HomeAhead.tsx puts it beside
// "Coming up". Nothing linked: nothing is drawn.
import { useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { useMoreRows } from "../pages/common/hooks";
import { TEAMBOARD_APP } from "../state/crossSearch";
import { OPEN_SHOWN, SEGMENTS_MAX, doneWords, type Work } from "../state/homeWork";
import { HomeSection } from "./HomeSection";
import { sidebarCommand } from "./sidebar/commands";
import { EntryIcon } from "./sidebar/rows";
import "./homeWork.css";

/** A piece for each task, the finished ones first. The words beside it say the same. */
function Line({ done, total }: Pick<Work, "done" | "total">) {
  const one = total > SEGMENTS_MAX;
  return (
    <span class="hw-line" aria-hidden="true" data-one={one ? "" : undefined} style={{ "--n": one ? SEGMENTS_MAX : total, "--done": `${(done / total) * 100}%` }}>
      {one ? <i /> : Array.from({ length: total }, (_, i) => <i key={i} data-done={i < done ? "" : undefined} />)}
    </span>
  );
}

export function HomeWork({ work, open }: { work: Work; /** Opens an app in this pane. */ open: (appId: string, params: unknown) => unknown }) {
  const [all, setAll] = useState(false);
  const { rows, done, total } = work, words = doneWords(work), more = rows.length - OPEN_SHOWN;
  const list = useRef<HTMLUListElement>(null);
  useMoreRows(list, all, OPEN_SHOWN);
  if (done === total) return <HomeSection title={words} name="work" more={<Line done={done} total={total} />}>{null}</HomeSection>;
  return (
    <HomeSection title="Work on these" name="work" more={<span class="hw-mark"><Line done={done} total={total} />{words}</span>}>
      <ul ref={list} class="home-list">
        {(all ? rows : rows.slice(0, OPEN_SHOWN)).map((r) => (
          <li key={r.id}>
            {/* Board's board reads `task`; `taskId` is the name the action contract uses (`hitTarget`, crossSearch.ts). */}
            <button type="button" class="home-row" onClick={() => { if (r.live) void sidebarCommand(r.live, "activate"); else open(TEAMBOARD_APP, { task: r.id, taskId: r.id }); }}>
              <span class="home-row-icon"><EntryIcon e={r.live ?? { appId: TEAMBOARD_APP, id: r.id, kind: "task", title: r.title }} size={18} agentMark={false} /></span>
              <span class="home-row-text">
                <span class="home-row-title">{r.title}</span>
                {r.sub && <span class="home-row-sub">{r.sub}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <Button size="sm" kind="ghost" class="hw-more" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${more} more`}</Button>}
    </HomeSection>
  );
}
