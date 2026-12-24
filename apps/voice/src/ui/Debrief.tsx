// The debrief view: Record (explicit, with a visible "Recording" banner) or paste → editable draft, which goes to any app with "Send to…"
// or, for a person with a team project, there: exact preview → share.
// Everything shown here lives in a DebriefSession, which holds it in memory only.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Banner, Button, Checkbox, Disclosure, Field, Pill, SettingRow, Spinner, TextArea, Toggle } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { AccessChange } from "@mini/types/accessChange";
import { libraryTarget, micTakenBanner } from "../accessTaken";
import { leftOut, leftOutNote, type Line, type Project } from "../core/debrief";
import { DebriefSession, type DebriefPlatform, type DebriefState } from "../session/debrief";
import { sendTo } from "./sendTo";
import "./debrief.css";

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
  return <span class="rec-time num" role="timer" aria-live="off" aria-label={`Recording time ${clock(elapsed)}`}>{clock(elapsed)}</span>;
}

/** `went`: "Send to…" already gave it to another app. */
const discarded = (went: boolean) => (went ? "Draft discarded here. What you sent is in the app you sent it to." : "Draft discarded. Nothing was kept or shared.");
function phaseSaid(st: Pick<DebriefState, "phase" | "draft" | "published">, went: boolean): string {
  switch (st.phase) {
    case "capturing": return "Recording. Only this view is recording, and only until you stop.";
    case "transcribing": return "Working on your debrief…";
    case "draft": return st.draft ? "Your draft is ready to check." : "";
    case "cancelled": return discarded(went);
    case "published": return st.published ? `Shared ${st.published.items} item${st.published.items === 1 ? "" : "s"} to ${st.published.project}.` : "";
    default: return "";
  }
}

/** `onHold`: whether there is work here that leaving this page would lose, so the page is kept while the person looks elsewhere in Voice. */
export function Debrief({ platform, onHold, back }: { platform: DebriefPlatform; onHold?: (hold: boolean) => void; /** Opened to see the draft with this id again, from the app it was sent to. */ back?: string }) {
  const [s, st] = useSession(platform);
  const [pasted, setPasted] = useState("");
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [rename, setRename] = useState({ from: "", to: "" });
  const [more, setMore] = useState(false);
  const d = st.draft;
  const none = projects?.length === 0;
  /** A team project is the main way only for somebody who has one. "Send to…" always works. */
  const team = !!projects?.length;
  const hold = pasted.trim() !== "" || ["draft", "previewing", "publishing", "publish_failed"].includes(st.phase);
  useEffect(() => { onHold?.(hold); }, [hold]);
  const [sending, setSending] = useState(false), [sent, setSent] = useState(""), [went, setWent] = useState(false);
  useEffect(() => { if (d) setWent(false); }, [d?.id]);
  useEffect(() => setSent(""), [d]);
  const send = async () => {
    const out = s.forSending();
    if (!out || !d || sending) return;
    setSending(true);
    const ok = await sendTo(out.title, out.text, { view: "main", params: { debrief: d.id } }).finally(() => setSending(false));
    if (ok) setWent(true);
    if (ok) setSent("Sent. The draft stays here until you discard it.");
  };
  // Read for each draft, and again when the person comes back to a draft that had no project to go to (they may have just made one in Board).
  useEffect(() => {
    if (!d) return;
    const read = () => void s.listProjects().then(setProjects).catch(() => setProjects((was) => was ?? []));
    read();
    if (!none) return;
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [d?.id, none]);
  // The draft's rarer parts are folded; the fold opens by itself when something sensitive is about to be shared.
  useEffect(() => { if (d?.keepTranscript || d?.excerpts.some((x) => x.flagged && !x.removed)) setMore(true); }, [d?.keepTranscript, d?.excerpts]);
  const taken = micTakenBanner(st.taken, d ? "draft" : pasted.trim() ? "typed" : null);
  const openLibrary = () => { try { mini.ui.openView(libraryTarget()); } catch { /* not hosted */ } };

  const canRecord = platform.canRecord();
  // Without speech-to-text on this device a recording ends in typing it out, so the text box is the main way and says why.
  const textFirst = !st.canTranscribeHere;
  const row = (group: "summary" | "questions" | "tasks", l: Line) => (
    <LineRow key={l.id} text={l.text} included={l.included && !(d && leftOut(d, l))} note={d && leftOut(d, l) ? leftOutNote(d, l) : null}
      onText={(t) => s.editLine(group, l.id, { text: t })}
      onInclude={(v) => { if (v && d && leftOut(d, l) && l.from) s.setExcerptRemoved(l.from, false); s.editLine(group, l.id, { included: v }); }} />
  );

  return (
    <div class="vbody debrief" data-phase={st.phase}>
      {/* One sentence per step, said here only; the clock beside "Recording" is never read out as it ticks. */}
      <div class="sr-only" role="status">{phaseSaid(st, went)}</div>
      {taken && (
        <Banner class="access-taken" tone="warn" role="status" icon="lock" title={`${taken.title}.`}
          attrs={{ "data-access-taken": "microphone" }} action={<Button size="sm" onClick={openLibrary}>Open in Library</Button>}>
          {taken.held ? <>{taken.held} {taken.body}</> : taken.body}
        </Banner>
      )}

      {st.phase === "capturing" && (
        <section class="vcard live">
          <div class="state-row"><Pill kind="danger" dot>Recording</Pill><ElapsedTime since={st.recordingSince} /></div>
          <p class="muted">Only this view is recording, and only until you stop. Nothing is sent anywhere.</p>
          <div class="btns"><Button kind="primary" icon="stop" onClick={() => void s.stop()}>Stop and make a draft</Button><Button kind="ghost" onClick={() => s.cancel()}>Cancel</Button></div>
        </section>
      )}

      {st.phase === "transcribing" && <section class="vcard"><div class="state-row"><Spinner size={14} /><span>Working on your debrief…</span></div></section>}

      {st.error && st.error.kind !== "taken" && (
        <Banner tone={st.error.kind === "unsupported" ? "warn" : "danger"} role="alert"
          action={st.phase === "transcribe_failed" && st.canTranscribeHere ? <Button size="sm" onClick={() => void s.retryTranscription()}>Try again</Button> : undefined}>
          {st.error.message}
        </Banner>
      )}

      {["idle", "cancelled", "failed", "published", "transcribe_failed"].includes(st.phase) && (
        <>
          {st.phase === "published" && st.published && <Banner tone="ok" role="note">Shared {st.published.items} item{st.published.items === 1 ? "" : "s"} to {st.published.project}. The recording and draft are gone.</Banner>}
          {st.phase === "cancelled" && <p class="deb-said muted">{discarded(went)}</p>}
          {back && st.phase === "idle" && !pasted && <p class="deb-said muted" role="note">That draft is no longer here. What you sent is in the app you sent it to.</p>}
          <section class="vcard">
            <div>
              <h2 class="title">Write a debrief</h2>
              <p class="sub">Say or type what happened. Voice sorts it into a summary, open questions and tasks. You check every line, then send it to another app or a team project.</p>
            </div>
            <TextArea ariaLabel="Debrief text" rows={6} resizable value={pasted} onInput={setPasted} placeholder="For example: We finished the export and it is on staging. Who owns the rota over the holidays? Priya will write the runbook." />
            <div class="btns">
              <Button kind={textFirst || pasted.trim() ? "primary" : ""} disabled={!pasted.trim()} onClick={() => { s.submitTranscript(pasted); setPasted(""); }}>Make a draft from this text</Button>
              <Button kind={textFirst || pasted.trim() ? "" : "primary"} icon="mic" disabled={!canRecord} onClick={() => void s.start()}>Record a debrief</Button>
            </div>
            {textFirst && canRecord && st.phase !== "transcribe_failed" && <p class="sub deb-hint">This device cannot turn a debrief recording into text yet, so you would type it out afterwards.</p>}
          </section>
        </>
      )}

      {d && st.phase === "draft" && (
        <section class="vcard deb-draft" aria-label="Draft debrief">
          <h2 class="sr-only">Draft debrief</h2>
          <Field label="Title" value={d.title} onInput={(v) => s.setTitle(v)} />

          <Group title="Summary" none={d.summary.length === 0 && "No summary lines."}>{d.summary.map((l) => row("summary", l))}</Group>
          <Group title="Open questions" none={d.questions.length === 0 && "No open questions."}>{d.questions.map((l) => row("questions", l))}</Group>
          <Group title="Proposed tasks" none={d.tasks.length === 0 && "No tasks."}>
            {d.tasks.map((t) => (
              <div key={t.id} class="task-row">
                {row("tasks", t)}
                {t.included && !leftOut(d, t) && (d.project || (team && t.assignee.heard)) && (
                  <div class="task-who">
                    {d.project && <select class="inp" aria-label={`Assignee for ${t.text}`} disabled={st.projectPending} value={t.assignee.member?.id ?? ""} onChange={(e) => s.setAssignee(t.id, (e.target as HTMLSelectElement).value || null)}>
                      <option value="">Unassigned</option>
                      {d.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>}
                    {t.assignee.heard && !t.assignee.member && <p class="sub task-note" role="note">{t.assignee.note ?? `Heard "${t.assignee.heard}". Pick who it is, or leave it unassigned.`}</p>}
                  </div>
                )}
              </div>
            ))}
          </Group>

          <Disclosure class="deb-fold" title="More options" sub="Transcript lines, name fixes, full transcript" open={more} onToggle={setMore}>
            <div class="deb-more">
              {d.excerpts.length > 0 && (
                <Group title="Transcript excerpts" sub="Uncheck anything you don't want to send. Lines that look like secrets or contact details start unchecked.">
                  {d.excerpts.map((x) => (
                    <div key={x.id} class={`excerpt ${x.removed ? "removed" : ""}`}>
                      <Checkbox checked={!x.removed} onChange={(v) => s.setExcerptRemoved(x.id, !v)} label={<>{x.flagged && <><Pill kind="warn">Looks sensitive</Pill> </>}{x.text}</>} />
                    </div>
                  ))}
                </Group>
              )}

              <Group title="Fix a name">
                <form class="deb-fix" onSubmit={(e) => { e.preventDefault(); if (rename.from.trim() && rename.to.trim()) { s.renameTerm(rename.from, rename.to); setRename({ from: "", to: "" }); } }}>
                  <input class="inp" aria-label="Heard as" placeholder="Heard as" value={rename.from} onInput={(e) => setRename({ ...rename, from: (e.target as HTMLInputElement).value })} />
                  <input class="inp" aria-label="Should be" placeholder="Should be" value={rename.to} onInput={(e) => setRename({ ...rename, to: (e.target as HTMLInputElement).value })} />
                  <Button type="submit" disabled={!rename.from.trim() || !rename.to.trim()}>Replace everywhere</Button>
                </form>
              </Group>

              <SettingRow title="Include the transcript" sub="Adds the checked lines above to what is sent, word for word." control={<Toggle label="Include the transcript in what is sent" on={d.keepTranscript} onChange={(v: boolean) => s.setKeepTranscript(v)} />} />
            </div>
          </Disclosure>

          {team && (
            <label class="deb-field"><span class="deb-h">Team project</span>
              <select class="inp" aria-label="Project" value={d.project?.id ?? ""} onChange={(e) => { const p = projects?.find((x) => x.id === (e.target as HTMLSelectElement).value) ?? null; void s.chooseProject(p); }}>
                <option value="">Choose a project…</option>
                {(projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}

          {st.projectPending && <p class="sub" role="status">Loading project members…</p>}
          <div class="btns">
            {team && <Button kind="primary" disabled={!d.project || st.projectPending} onClick={() => s.showPreview()}>Preview what will be shared</Button>}
            <Button kind={team ? "" : "primary"} icon="send" disabled={sending} onClick={() => void send()}>Send to…</Button>
            <Button kind="ghost" onClick={() => s.cancel()}>Discard draft</Button>
          </div>
          <p class="sub" role="status">{sent || (none ? "The ticked lines go to an app you pick. To hand them to a team, add a project in Board." : "")}</p>
        </section>
      )}

      {st.preview && ["previewing", "publishing", "publish_failed"].includes(st.phase) && (
        <section class="vcard" aria-label="Preview">
          <div>
            <h2 class="title">Exactly what {st.preview.project.name} will receive</h2>
            <p class="sub">{st.preview.transcriptIncluded ? "The transcript text is included." : "The transcript is not included."} The recording is never shared.</p>
          </div>
          <ol class="deb-items">{st.preview.items.map((i) => (
            <li key={i.key}>
              <div class="deb-item-h"><Pill kind={i.kind === "handoff" ? "progress" : "neutral"}>{i.kind === "handoff" ? "Handoff" : "Task"}</Pill><strong>{i.title}</strong>{i.assignee && <span class="muted">for {i.assignee.name}</span>}</div>
              {i.notes && <div class="deb-notes">{i.notes}</div>}
            </li>
          ))}</ol>
          <div class="btns">
            <Button kind="primary" busy={st.phase === "publishing"} disabled={st.phase === "publishing"} onClick={() => void s.publish()}>{st.phase === "publishing" ? "Sharing…" : "Share"}</Button>
            <Button kind="ghost" disabled={st.phase === "publishing"} onClick={() => s.backToDraft()}>Back to the draft</Button>
          </div>
        </section>
      )}
    </div>
  );
}

function Group({ title, sub, none, children }: { title: string; sub?: string; none?: string | false; children: ComponentChildren }) {
  return <div class="deb-group"><h3 class="deb-h">{title}</h3>{sub && <p class="sub">{sub}</p>}{none ? <p class="sub">{none}</p> : children}</div>;
}

/** One line of the draft: a tick to share it and its words, in a box that grows so a long line is read whole. */
function LineRow({ text, included, note, onText, onInclude }: { text: string; included: boolean; note: string | null; onText: (t: string) => void; onInclude: (v: boolean) => void }) {
  return (
    <div class="line-row" data-out={included ? undefined : ""}>
      <Checkbox checked={included} onChange={onInclude} label={<span class="sr-only">Include “{text}”</span>} />
      <div class="line-body">
        <div class="line-grow" data-text={`${text} `}>
          <textarea class="inp" rows={1} aria-label="Line text" value={text} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) e.preventDefault(); }}
            onInput={(e) => onText((e.target as HTMLTextAreaElement).value.replace(/\n+/g, " "))} />
        </div>
        {note && <p class="sub">{note}</p>}
      </div>
    </div>
  );
}
