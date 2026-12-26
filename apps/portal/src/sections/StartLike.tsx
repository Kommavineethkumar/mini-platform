// A new project: a name, the workspace, a date, and what to bring along from a project there is. "New project" on the Projects page
// opens it with none picked, "Start another like this…" in a project's sheet with that one. What comes along, the days it moves and
// the making of it are in ../projectLike.ts. The new project is the person's own to share: nobody is added to it.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, DateField, Dialog, ErrorNote, Field, Select } from "@mini/kit";
import * as api from "../portal";
import { toPortalError } from "../host";
import { ErrorState, LoadingRows, toast, useResource } from "../kitx";
import {
  NOTHING, NotSure, begun, bringFrom, dateWords, heldWords, madeWords, makeLike, milestoneWords, nothingMade, planOf, projectsToLike, startProblem, taskWords,
  type Choice, type Plan, type Place, type Ports,
} from "../projectLike";
import type { ProjectRow } from "../projects";
import { useSession } from "../session";
import { bare } from "../util";

/** The page may not have read a project's date and description yet, or may have failed to: read here, so none is dropped without a word. */
async function detailsOf(row: ProjectRow): Promise<Pick<ProjectRow, "targetDate" | "description">> {
  try {
    const p = (await api.projects(row.workspaceId)).find((one) => bare(one.id) === row.projectId);
    return { targetDate: p?.targetDate === undefined ? row.targetDate : p.targetDate, description: p?.description === undefined ? row.description : p.description };
  } catch (e) {
    // Someone in the project alone may not list its workspace: what the page knows is all there is for them.
    if (["forbidden", "not_found"].includes(toPortalError(e).code)) return row;
    throw e;
  }
}

/**
 * `places` are the workspaces where the person may create a project, the one to start with first; there is at least one. `like` is the
 * project it was opened from; without it, one of `projects` can be picked.
 */
export function StartProject({ like, projects = [], places: given, onClose, onChanged }: { like?: ProjectRow; projects?: readonly ProjectRow[]; places: readonly Place[]; onClose: () => void; onChanged: () => Promise<void> }) {
  const s = useSession();
  // As they were when it opened: a reload behind the dialog neither moves the choices nor takes the picked one away.
  const [places] = useState(given);
  const [sources] = useState(() => (like ? [] : projectsToLike(projects)));
  const [from, setFrom] = useState("");
  const row = like ?? sources.find((p) => p.id === from)?.row, projectId = row?.projectId ?? "";
  // Read once: what comes along does not change under the person while they choose, or while it is made.
  const read = useResource(async () => {
    if (!row) return undefined;
    // The portal's word, not what was read before a lost connection: it is written into another project.
    const [details, milestones, board] = await api.withFreshPortalReads(() => Promise.all([detailsOf(row), api.orMissing(api.milestones(projectId)), api.projectBoard(projectId)]));
    return { of: projectId, bring: bringFrom({ ...details, milestones: milestones ?? [], ...board }) };
  }, [s.account, projectId], !row, [], true);
  // The project picked before stays in `read` until the next one is there: never brought along under the new one's name.
  const bring = !row ? NOTHING : read.data?.of === projectId ? read.data.bring : undefined;
  const [draft, setDraft] = useState<Choice>({ name: "", workspace: "", targetDate: "", milestones: true, tasks: true, columns: true, description: true });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  const running = useRef(false), live = useRef(true);
  const made = useRef(nothingMade()), plan = useRef<Plan | null>(null);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  // Once some of it is made, closing loses nothing: the words are in the project.
  const opened = useRef([draft, from]).current;
  const stopped = !busy && begun(made.current), locked = busy || stopped;
  const edit = (part: Partial<Choice>) => { if (!running.current && !begun(made.current)) { setProblem(""); setDraft((d) => ({ ...d, ...part })); } };
  const pick = (id: string) => { edit({}); if (!running.current && !begun(made.current)) setFrom(id); };
  // Until they choose one, the picked project's own workspace, where the same people can see it already.
  const place = places.find((p) => p.id === draft.workspace) ?? places.find((p) => p.id === row?.workspaceId) ?? places[0];
  const close = () => { if (!running.current) onClose(); };

  const start = async () => {
    if (running.current || !bring) return;
    const why = startProblem(draft);
    if (why) { setProblem(why); return; }
    // Once something is there, going on means the same plan.
    const going = begun(made.current) && plan.current ? plan.current : planOf(bring, { ...draft, workspace: place?.id ?? "" });
    plan.current = going;
    running.current = true; setBusy(true); setProblem("");
    // Another account may come to the front while this runs: nothing is made there.
    const here = <T,>(call: () => Promise<T>): Promise<T> => (api.getAccount() === s.account ? call() : Promise.reject(toPortalError({ code: "forbidden", status: 403, message: "You switched to another account." })));
    const fresh = <T,>(call: () => Promise<T>) => here(() => api.withFreshPortalReads(call));
    const ports: Ports = {
      projects: () => fresh(() => api.projects(going.workspace)),
      createProject: (body) => here(() => api.createProject(going.workspace, body)),
      putColumns: (project, names) => here(() => api.putProjectColumns(project, names)),
      milestones: (project) => fresh(() => api.milestones(project)),
      createMilestone: (project, body) => here(() => api.createMilestone(project, body)),
      tasks: (project) => fresh(async () => (await api.projectBoard(project)).tasks),
      createTask: (project, body) => here(() => api.createTask({ workspace: going.workspace, project }, body)),
    };
    try {
      const project = await makeLike(going, made.current, ports, s.me.user.id, () => { if (live.current) setCount(made.current.milestones.size + made.current.tasks.size); });
      // The list has it before "Open" can be pressed.
      await onChanged().catch(() => {});
      toast(`Started ${going.project.name}`, "ok", { label: "Open", run: () => s.go("projects", { project }) });
      running.current = false;
      if (live.current) onClose();
    } catch (e) {
      const reason = e instanceof NotSure ? "The connection was lost, so Mini cannot tell yet what was made. Go on looks first, so nothing is made twice." : toPortalError(e).message || "Try again.";
      const words = `${begun(made.current) ? "Stopped before it was finished." : "Not started."} ${reason} ${madeWords(going, made.current)}`.trim();
      if (live.current) setProblem(words); else toast(words, "error");
      if (made.current.project) void onChanged().catch(() => {});
    } finally { running.current = false; if (live.current) setBusy(false); }
  };

  const total = (plan.current?.milestones.length ?? 0) + (plan.current?.tasks.length ?? 0);
  const elsewhere = !!place && !!row && place.id !== row.workspaceId;
  const seen = place && !row ? `Everyone in ${place.name} can open it.` : undefined;
  const held = bring ? heldWords(bring, draft) : "";
  const parts = bring ? [
    ...(bring.milestones.length ? [{ key: "milestones" as const, label: milestoneWords(bring) }] : []),
    ...(bring.tasks.length ? [{ key: "tasks" as const, label: taskWords(bring), sub: "Finished ones too, all as open tasks in the first column." }] : []),
    ...(bring.columns.length ? [{ key: "columns" as const, label: "The board's columns", sub: bring.columns.join(", ") }] : []),
    ...(bring.description ? [{ key: "description" as const, label: "The description" }] : []),
  ] : [];
  const brings = parts.some((p) => draft[p.key]);
  return (
    <Dialog title={like ? `Start another like ${like.name}` : "New project"} width={460} onClose={close} typed={stopped ? opened : [draft, from]}
      footer={<><Button disabled={busy} onClick={close}>{stopped ? "Close" : "Cancel"}</Button>
        <Button kind="primary" disabled={busy || !bring} busy={busy} onClick={() => void start()}>{busy ? (total ? `Making… ${count} of ${total}` : "Making…") : stopped ? "Go on" : "Start project"}</Button></>}>
      <Field label="Name" value={draft.name} onInput={(name) => edit({ name })} onEnter={() => void start()} disabled={locked} autoFocus placeholder="Autumn launch" />
      {places.length > 1
        ? <Select label="Workspace" value={place?.id ?? ""} options={places.map((p) => ({ value: p.id, label: p.name }))} onChange={(workspace) => edit({ workspace })} disabled={locked} hint={seen} />
        : <div><span class="lbl">Workspace</span><div style={{ overflowWrap: "anywhere" }}>{place?.name}</div>{seen && <div class="hint">{seen}</div>}</div>}
      <DateField label="Target date (optional)" value={draft.targetDate} onInput={(targetDate) => edit({ targetDate })} disabled={locked} hint={(bring && row && dateWords(bring, draft, row.name)) || undefined} />
      {sources.length > 0 && <Select label="Start from" value={from} options={[{ value: "", label: "Nothing" }, ...sources.map((p) => ({ value: p.id, label: p.label }))]} onChange={pick} disabled={locked} />}
      {row && (!bring ? (read.error ? <ErrorState error={read.error} onRetry={() => void read.reload()} read /> : <LoadingRows rows={2} />) : <>
        {parts.length > 0 ? <div role="group" aria-label="Bring along">
          {/* Not a fieldset: WebKit first draws one here a line too tall, and "Start project" moved away as it was pressed. */}
          <span class="lbl" aria-hidden="true">Bring along</span>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", overflowWrap: "anywhere" }}>
            {parts.map((p) => <Checkbox key={p.key} checked={draft[p.key]} disabled={locked} onChange={(on) => edit({ [p.key]: on })} label={p.label} sub={p.sub} />)}
          </div>
        </div> : <p class="muted" style={{ margin: 0 }}>{row.name} has nothing to bring along yet.</p>}
        <div class="hint">People, comments and shared items stay behind.{held && ` ${held}`}</div>
        {elsewhere && brings && <p style={{ margin: 0 }} data-tells>Everyone in {place.name} can see what you bring along.</p>}
      </>)}
      <ErrorNote error={problem} />
    </Dialog>
  );
}
