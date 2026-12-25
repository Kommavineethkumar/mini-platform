// Asking teammates to look: who, by which day, and, before anything is sent, who will see it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, LinkButton } from "@mini/kit";
import { didReview } from "../live/useSharedReview";
import type { ReviewClient, ReviewView } from "../review";
import { askOp, type Choice, choicesOf, factsOf, LIMITS, type Members, type Round } from "./model";
import { loadMembers, type LooksRoom, why } from "./useLooks";

const MANY = 8;

export function AskDialog(p: { room: LooksRoom; client: ReviewClient; view: ReviewView; round: Round | undefined; today: string; onClose(): void }) {
  const { room, view } = p, { review } = view;
  const [members, setMembers] = useState<Members | "loading">("loading");
  const [turn, setTurn] = useState(0);
  // What the round was when this opened: a teammate's change does not alter what the person is choosing.
  const [was] = useState(p.round);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(was?.people.map((x) => x.id)));
  const [day, setDay] = useState(was?.closed ? "" : was?.day ?? "");
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [half, setHalf] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => {
    let current = true;
    setMembers("loading");
    void loadMembers(p.client, { project: review.projectId, workspace: review.workspaceId, org: review.orgId }).then((m) => { if (current) setMembers(m); });
    return () => { current = false; };
  }, [turn]);

  // The people arrive after the dialog opened on the only field there was. Nothing was typed in it yet: start with them.
  useEffect(() => {
    const at = box.current?.querySelector('input[type="date"]');
    if (members !== "loading" && at && document.activeElement === at && !(at as HTMLInputElement).value) box.current?.querySelector<HTMLElement>(".look-who input")?.focus();
  }, [members]);

  const loaded = members === "loading" ? null : members, failed = !!loaded && !loaded.project && !loaded.workspace;
  const seen = [...factsOf(view).names ?? []].map(([id, name]) => ({ id, name }));
  // Someone who was asked stays in the list, so that they can be taken off it.
  const people = new Map<string, Choice>(choicesOf(loaded, seen, room.me.id).map((c) => [c.id, c]));
  for (const x of was?.people ?? []) if (!people.has(x.id)) people.set(x.id, { id: x.id, name: x.name });
  const names = new Map<string, number>();
  for (const c of people.values()) names.set(c.name, (names.get(c.name) ?? 0) + 1);
  const all = [...people.values()], n = all.filter((c) => picked.has(c.id)).length;
  const q = find.trim().toLowerCase(), shown = q ? all.filter((c) => `${c.name} ${c.email ?? ""}`.toLowerCase().includes(q)) : all;
  const past = !!day && day < p.today && day !== was?.day;
  const changing = !!was && !was.closed;
  const send = async () => {
    if (busy || !n || past) return;
    // A day typed halfway reads as no day at all: ask, rather than send without it.
    if (box.current?.querySelector<HTMLInputElement>('input[type="date"]')?.validity?.badInput) { setHalf(true); return; }
    setBusy(true);
    setError("");
    try {
      await room.send(() => askOp(room.me, review.id, all.filter((c) => picked.has(c.id)), day || undefined));
      if (!live.current) return;
      didReview(changing ? "changed who is asked to look" : "asked teammates to look");
      p.onClose();
    } catch (e) { if (live.current) { setError(why(e)); setBusy(false); } }
  };
  return (
    // The panel's own Escape closes the panel; in here it closes this.
    <div role="none" style={{ display: "contents" }} onKeyDown={(e) => e.stopPropagation()}>
      <Dialog title={changing ? "Change who is asked" : "Ask teammates to look"} width={440} onClose={p.onClose} footer={<>
        <Button kind="ghost" onClick={p.onClose}>Cancel</Button>
        <Button kind="primary" busy={busy} disabled={!n || past || !room.canWrite} onClick={() => void send()}>{changing ? "Save who is asked" : n > 1 ? `Ask ${n} teammates` : "Ask teammate"}</Button>
      </>}>
        <div class="look-ask" ref={box}>
          <p class="look-first">They say whether revision {review.latestRevision} of “{review.title}” looks good or needs changes. A new revision asks them again.</p>
          <fieldset class="look-who">
            <legend class="look-legend">Who should look</legend>
            {all.length > MANY && <Field ariaLabel="Find a person" placeholder="Find a person" value={find} onInput={setFind} />}
            {shown.map((c) => <Checkbox key={c.id} checked={picked.has(c.id)} disabled={busy || (!picked.has(c.id) && n >= LIMITS.people)} label={c.name} sub={(names.get(c.name) ?? 0) > 1 ? c.email : undefined}
              onChange={(on) => setPicked((s) => { const next = new Set(s); if (on) next.add(c.id); else next.delete(c.id); return next; })} />)}
            {members === "loading" && <p class="note-status" role="status">Checking who is in {room.where}…</p>}
            {q && !shown.length && <p class="note-status" role="status">Nobody here has that name.</p>}
            {!q && loaded && !failed && !all.length && <p class="note-status">Reader knows nobody else in {room.where} yet. People show here once they are members, or have commented on this review.</p>}
            {failed && <p class="note-status"><span role="status">Reader could not load who is in {room.where}.{all.length ? " These people are in this review." : ""}</span> <LinkButton size="inline" onClick={() => setTurn((x) => x + 1)}>Try again</LinkButton></p>}
            {/* There before it has words, so it is said when the last tick turns the other boxes off. */}
            <div role="status" style={{ display: "contents" }}>{n >= LIMITS.people && <p class="note-status">{LIMITS.people} people is the most for one round.</p>}</div>
          </fieldset>
          <Field label="By (optional)" type="date" value={day} onInput={(d) => { setHalf(false); setDay(d); }} error={half ? "That day is not finished. Type all of it, or clear it." : past ? "That day has passed. Choose another, or leave it empty." : undefined} />
          <p class="note-status">Everyone in {room.where} can see who is asked, the day and each answer. Nobody gets a message: it shows in Reader, in this review and on the start screen, for teammates with Review notes on the page turned on in Settings › Advanced › Labs.</p>
          {error && <p class="err-line" role="alert">{error}</p>}
        </div>
      </Dialog>
    </div>
  );
}
