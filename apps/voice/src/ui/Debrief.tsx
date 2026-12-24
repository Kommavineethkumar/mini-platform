// The debrief view: Record (explicit, with a visible "Recording" banner) or paste → editable draft → exact preview → share.
// Everything shown here lives in a DebriefSession, which holds it in memory only.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Banner, Button, Disclosure, Pill, Spinner, Toggle } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { AccessChange } from "@mini/types/accessChange";
import { libraryTarget, micTakenBanner } from "../accessTaken";
import type { Project } from "../core/debrief";
import { DebriefSession, type DebriefPlatform, type DebriefState } from "../session/debrief";

function useSession(platform: DebriefPlatform): [DebriefSession, DebriefState] {
  const session = useMemo(() => new DebriefSession(platform), [platform]);
  const [state, setState] = useState<DebriefState>(session.state);
  useEffect(() => { setState(session.state); const off = session.subscribe(() => setState(session.state)); return () => { off(); session.dispose(); }; }, [session]);
  // What it can touch (Labs): the shell says, only with that switch on, when the person took the microphone away on the map
  // or put it back (accessTaken.ts).
  useEffect(() => mini.on("access", (c: AccessChange) => session.access(c)), [session]);
  return [session, state];
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function ElapsedTime({ since }: { since: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (since === null) return;
    setNow(Date.now());
    // The timer is display only (the recording itself runs elsewhere), so a frame the shell has parked ticks nothing.
    return mini.activeInterval(() => setNow(Date.now()), 500, { resume: "always" });
  }, [since]);
  const elapsed = since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
  return <span class="rec-time" role="timer" aria-live="off" aria-label={`Recording time ${clock(elapsed)}`}>{clock(elapsed)}</span>;
}

function phaseSaid(st: Pick<ReturnType<typeof useSession>[1], "phase" | "draft" | "published">): string {
  switch (st.phase) {
    case "capturing": return "Recording. Only this view is recording, and only until you stop.";
    case "transcribing": return "Working on your debrief…";
    case "draft": return st.draft ? "Your draft is ready to check." : "";
    case "cancelled": return "Draft discarded. Nothing was kept or shared.";
    case "published": return st.published ? `Shared ${st.published.items} item${st.published.items === 1 ? "" : "s"} to ${st.published.project}.` : "";
    default: return "";
  }
}

export function Debrief({ platform }: { platform: DebriefPlatform }) {
  const [s, st] = useSession(platform);
  const [pasted, setPasted] = useState("");
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [rename, setRename] = useState({ from: "", to: "" });
  const [more, setMore] = useState(false);
  useEffect(() => { if (st.phase === "draft" && !projects) void s.listProjects().then(setProjects).catch(() => setProjects([])); }, [st.phase]);
  const d = st.draft;
  // The draft's rarer parts are folded; the fold opens by itself when something sensitive is about to be shared.
  useEffect(() => { if (d?.keepTranscript || d?.excerpts.some((x) => x.flagged && !x.removed)) setMore(true); }, [d?.keepTranscript, d?.excerpts]);
  const taken = micTakenBanner(st.taken, d ? "draft" : pasted.trim() ? "typed" : null);
  const openLibrary = () => { try { mini.ui.openView(libraryTarget()); } catch { /* not hosted */ } };

  return (
    <div class="debrief" data-phase={st.phase}>
      {/* One sentence per step; the clock beside "Recording" is never read out as it ticks. */}
      <div class="sr-only" role="status">{phaseSaid(st)}</div>
      {taken && (
        <Banner class="access-taken" tone="warn" role="status" icon="lock" title={`${taken.title}.`}
          attrs={{ "data-access-taken": "microphone" }} action={<Button size="sm" onClick={openLibrary}>Open in Library</Button>}>
          {taken.held ? <>{taken.held} {taken.body}</> : taken.body}
        </Banner>
      )}

      {st.phase === "capturing" && (
        <section class="vcard live">
          <Pill kind="danger" dot>Recording</Pill> <ElapsedTime since={st.recordingSince} />
          <p class="muted">Only this view is recording, and only until you stop. Nothing is sent anywhere.</p>
          <Button kind="primary" onClick={() => void s.stop()}>Stop and make a draft</Button> <Button kind="ghost" onClick={() => s.cancel()}>Cancel</Button>
        </section>
      )}

      {st.phase === "transcribing" && <section class="vcard"><Spinner /> Working on your debrief…</section>}

      {st.error && st.error.kind !== "taken" && (
        <section class="vcard err" role="alert">
          <p>{st.error.message}</p>
          {st.phase === "transcribe_failed" && st.canTranscribeHere && <Button kind="primary" onClick={() => void s.retryTranscription()}>Try again</Button>}
        </section>
      )}

      {["idle", "cancelled", "failed", "published", "transcribe_failed"].includes(st.phase) && (
        <section class="vcard">
          {st.phase === "published" && st.published && <p>Shared {st.published.items} item{st.published.items === 1 ? "" : "s"} to {st.published.project}. The recording and draft are gone.</p>}
          {st.phase === "cancelled" && <p>Draft discarded. Nothing was kept or shared.</p>}
          <Button kind={st.phase === "transcribe_failed" && st.canTranscribeHere ? "" : "primary"} disabled={!platform.canRecord()} onClick={() => void s.start()}>Record a debrief</Button>
          <p class="muted">Or type or paste what you want to hand off:</p>
          <textarea aria-label="Debrief text" rows={5} value={pasted} onInput={(e) => setPasted((e.target as HTMLTextAreaElement).value)} />
          <Button kind="ghost" disabled={!pasted.trim()} onClick={() => { s.submitTranscript(pasted); setPasted(""); }}>Make a draft from this text</Button>
        </section>
      )}

      {d && st.phase === "draft" && (
        <section class="vcard" aria-label="Draft debrief">
          <h2 class="sr-only">Draft debrief</h2>
          <label>Title <input value={d.title} onInput={(e) => s.setTitle((e.target as HTMLInputElement).value)} /></label>

          <h3>Summary</h3>
          {d.summary.length === 0 && <p class="muted">No summary lines.</p>}
          {d.summary.map((l) => <LineRow key={l.id} text={l.text} included={l.included} onText={(t) => s.editLine("summary", l.id, { text: t })} onInclude={(v) => s.editLine("summary", l.id, { included: v })} />)}

          <h3>Open questions</h3>
          {d.questions.length === 0 && <p class="muted">No open questions.</p>}
          {d.questions.map((l) => <LineRow key={l.id} text={l.text} included={l.included} onText={(t) => s.editLine("questions", l.id, { text: t })} onInclude={(v) => s.editLine("questions", l.id, { included: v })} />)}

          <h3>Proposed tasks</h3>
          {d.tasks.length === 0 && <p class="muted">No tasks.</p>}
          {d.tasks.map((t) => (
            <div key={t.id} class="task-row">
              <LineRow text={t.text} included={t.included} onText={(x) => s.editLine("tasks", t.id, { text: x })} onInclude={(v) => s.editLine("tasks", t.id, { included: v })} />
              {t.assignee.heard && !t.assignee.member && <p class="muted" role="note">{t.assignee.note ?? `Heard "${t.assignee.heard}". Pick who it is, or leave it unassigned.`}</p>}
              <select class="inp" aria-label={`Assignee for ${t.text}`} disabled={st.projectPending} value={t.assignee.member?.id ?? ""} onChange={(e) => s.setAssignee(t.id, (e.target as HTMLSelectElement).value || null)}>
                <option value="">Unassigned</option>
                {d.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </div>
          ))}

          <Disclosure title="More options" sub="Transcript lines, name fixes, full transcript" open={more} onToggle={setMore}>
            {d.excerpts.length > 0 && (
              <>
                <h3>Transcript excerpts</h3>
                <p class="muted">Uncheck anything you don't want to reach the project. Lines that look like secrets or contact details start unchecked.</p>
                {d.excerpts.map((x) => (
                  <label key={x.id} class={`excerpt ${x.removed ? "removed" : ""}`}>
                    <input type="checkbox" checked={!x.removed} onChange={(e) => s.setExcerptRemoved(x.id, !(e.target as HTMLInputElement).checked)} />
                    <span> {x.flagged && <Pill kind="warn">Looks sensitive</Pill>} {x.text}</span>
                  </label>
                ))}
              </>
            )}

            <h3>Fix a name</h3>
            <form onSubmit={(e) => { e.preventDefault(); if (rename.from.trim() && rename.to.trim()) { s.renameTerm(rename.from, rename.to); setRename({ from: "", to: "" }); } }}>
              <input aria-label="Heard as" placeholder="Heard as" value={rename.from} onInput={(e) => setRename({ ...rename, from: (e.target as HTMLInputElement).value })} />
              <input aria-label="Should be" placeholder="Should be" value={rename.to} onInput={(e) => setRename({ ...rename, to: (e.target as HTMLInputElement).value })} />
              <Button type="submit" kind="ghost">Replace everywhere</Button>
            </form>

            <Toggle label="Include the transcript in what is shared" on={d.keepTranscript} onChange={(v: boolean) => s.setKeepTranscript(v)} />
          </Disclosure>

          <label>Share to project
            <select class="inp" aria-label="Project" value={d.project?.id ?? ""} onChange={(e) => { const p = projects?.find((x) => x.id === (e.target as HTMLSelectElement).value) ?? null; void s.chooseProject(p); }}>
              <option value="">Choose a project…</option>
              {(projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>

          {st.projectPending && <p class="muted" role="status">Loading project members…</p>}
          <Button kind="primary" disabled={!d.project || st.projectPending} onClick={() => s.showPreview()}>Preview what will be shared</Button> <Button kind="ghost" onClick={() => s.cancel()}>Discard draft</Button>
        </section>
      )}

      {st.preview && ["previewing", "publishing", "publish_failed"].includes(st.phase) && (
        <section class="vcard" aria-label="Preview">
          <h3>Exactly what {st.preview.project.name} will receive</h3>
          <ol>{st.preview.items.map((i) => (
            <li key={i.key}><strong>{i.kind === "handoff" ? "Handoff" : "Task"}: {i.title}</strong>{i.assignee ? ` → ${i.assignee.name}` : ""}<pre>{i.notes}</pre></li>
          ))}</ol>
          <p class="muted">{st.preview.transcriptIncluded ? "The transcript text is included." : "The transcript is not included."} The recording is never shared.</p>
          <Button kind="primary" disabled={st.phase === "publishing"} onClick={() => void s.publish()}>{st.phase === "publishing" ? "Sharing…" : "Share"}</Button>{" "}
          <Button kind="ghost" disabled={st.phase === "publishing"} onClick={() => s.backToDraft()}>Back to the draft</Button>
        </section>
      )}
    </div>
  );
}

function LineRow({ text, included, onText, onInclude }: { text: string; included: boolean; onText: (t: string) => void; onInclude: (v: boolean) => void }) {
  return (
    <div class="line-row">
      <input type="checkbox" aria-label="Include" checked={included} onChange={(e) => onInclude((e.target as HTMLInputElement).checked)} />
      <input aria-label="Line text" value={text} onInput={(e) => onText((e.target as HTMLInputElement).value)} />
    </div>
  );
}
