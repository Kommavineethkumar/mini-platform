// "Write it up…" on a project's Home: an agenda in the person's own notes, or a question to the Agent with the same lists
// (../projectDigest.ts). The page has read all of it but the milestones, which are asked for when one is chosen.
import { useState } from "preact/hooks";
import { BusyButton, MenuItem, Popover } from "@mini/kit";
import * as api from "../portal";
import { agendaNote, catchUpAsk, type DigestInput } from "../projectDigest";
import type { ProjectRow } from "../projects";
import { useSession } from "../session";
import type { OrgTask } from "../types";
import { useSendOut } from "./sendOut";
import { projectTalk } from "./TeamItems";

const WIDTH = 260;

export function WriteUp({ row, projectId, tasks, today }: { row: ProjectRow; projectId: string; tasks: OrgTask[] | undefined; today: string }) {
  const s = useSession(), send = useSendOut();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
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
  const pick = (act: () => Promise<void>) => () => { setAt(null); void act(); };
  return <>
    <BusyButton size="sm" kind="ghost" haspopup="menu" expanded={at !== null} busy={reading} onClick={(e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setAt(at ? null : { x: r.right - WIDTH, y: r.bottom + 4 });
    }}>Write it up…</BusyButton>
    {at && <Popover x={Math.max(8, at.x)} y={at.y} width={WIDTH} label="Write it up" onClose={() => setAt(null)}>
      <MenuItem icon="note" sub="What is late, next and open" onClick={pick(() => send("note", async () => agendaNote(await known())))}>Agenda in Notes</MenuItem>
      <MenuItem icon="agent" sub="You send the question yourself" onClick={pick(() => send("agent", async () => catchUpAsk(await known(), s.me.user.id)))}>Catch me up with the Agent</MenuItem>
    </Popover>}
  </>;
}
