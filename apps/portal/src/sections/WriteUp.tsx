// "Write it up…" on a project's Home: an agenda in the person's own notes, or a question to the Agent with the same lists
// (../projectDigest.ts). The page has read all of it but the milestones, which are asked for when one is chosen.
// "Write up these projects…" on the Projects page offers the same two for all the projects it shows (../portfolioDigest.ts).
import { useState } from "preact/hooks";
import { BusyButton, MenuItem, Popover } from "@mini/kit";
import * as api from "../portal";
import { agendaNote, catchUpAsk, type DigestInput } from "../projectDigest";
import { countWords, statusNote, summaryAsk, toWrite, type PortfolioInput } from "../portfolioDigest";
import type { ProjectRow } from "../projects";
import { useSession } from "../session";
import type { OrgTask } from "../types";
import { useSendOut } from "./sendOut";
import { projectTalk } from "./TeamItems";

const WIDTH = 260;
type At = { x: number; y: number };
/** Where the menu goes: under what opens it, ending where that ends. */
const under = (el: Element): At => { const r = el.getBoundingClientRect(); return { x: r.right - WIDTH, y: r.bottom + 4 }; };

interface Choice { label: string; sub: string; pick: () => Promise<void> }
/** The two places a write-up can go. What sends it lives in the parent, since a press closes this. */
function WriteUpMenu({ at, label, note, agent, onClose }: { at: At; label: string; note: Choice; agent: Choice; onClose: () => void }) {
  const row = (icon: string, c: Choice) => <MenuItem icon={icon} sub={c.sub} onClick={() => { onClose(); void c.pick(); }}>{c.label}</MenuItem>;
  return <Popover x={Math.max(8, at.x)} y={at.y} width={WIDTH} label={label} onClose={onClose}>{row("note", note)}{row("agent", agent)}</Popover>;
}

export function WriteUp({ row, projectId, tasks, today }: { row: ProjectRow; projectId: string; tasks: OrgTask[] | undefined; today: string }) {
  const s = useSession(), send = useSendOut();
  const [at, setAt] = useState<At | null>(null);
  const [reading, setReading] = useState(false);
  const known = async (): Promise<DigestInput> => {
    setReading(true);
    try {
      const [milestones, talk] = await Promise.all([
        // A portal that keeps no milestones has none to name; that is no failure.
        api.orMissing(api.milestones(projectId)).then((m) => m ?? [], () => null),
        projectTalk(s, row, projectId),
      ]);
      return { project: row, tasks: tasks ?? null, milestones, talk, today, now: Date.now() };
    } finally { setReading(false); }
  };
  return <>
    <BusyButton size="sm" kind="ghost" haspopup="menu" expanded={at !== null} busy={reading} onClick={(e) => setAt(at ? null : under(e.currentTarget as HTMLElement))}>Write it up…</BusyButton>
    {at && <WriteUpMenu at={at} label="Write it up" onClose={() => setAt(null)}
      note={{ label: "Agenda in Notes", sub: "What is late, next and open", pick: () => send("note", async () => agendaNote(await known())) }}
      agent={{ label: "Catch me up with the Agent", sub: "You send the question yourself", pick: () => send("agent", async () => catchUpAsk(await known(), s.me.user.id)) }} />}
  </>;
}

/** The same for every project the page shows. It stays in the page while closed (`from` is null), so that a press is carried through. */
export function WriteUpProjects({ from, input, onClose }: { from: Element | null; input: PortfolioInput; onClose: () => void }) {
  const send = useSendOut(), count = countWords(toWrite(input.rows, input.filter.q));
  return from && <WriteUpMenu at={under(from)} label={`Write up ${count}`} onClose={onClose}
    note={{ label: "Status note in Notes", sub: `How things stand in ${count}`, pick: () => send("note", () => statusNote(input)) }}
    agent={{ label: "Ask the Agent for a summary", sub: "You send the question yourself", pick: () => send("agent", () => summaryAsk(input)) }} />;
}
