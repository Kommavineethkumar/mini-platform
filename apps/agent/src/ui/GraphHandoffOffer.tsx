import { useRef, useState } from "preact/hooks";
import { Button, Field, Select, TextArea } from "@mini/kit";
import type { Mini } from "@mini/sdk";
import type { TaskGraph } from "../core/task-graph";
import type { KvStore } from "../core/types";
import { checkGraphHandoff, discardUnsentHandoff, handoffMembers, returnAfterClosedOffer, sendGraphHandoff, type OfferReceipt, type OfferText } from "./graphHandoffPortal";

export function GraphHandoffOffer({ mini, store, graph, onSaved }: {
  mini: Pick<Mini, "context" | "portal">; store: KvStore; graph: TaskGraph; onSaved: (g: TaskGraph) => void;
}) {
  const scope = graph.handoffDraft?.scope, offering = graph.handoffDraft?.offering;
  const [members, setMembers] = useState<Awaited<ReturnType<typeof handoffMembers>> | null>(null);
  const [to, setTo] = useState("");
  const [text, setText] = useState<OfferText>({ task: "", note: "", question: "" });
  const [reviewing, paintReviewing] = useState<symbol>();
  const currentReview = useRef<symbol>();
  const setReviewing = (open: boolean) => {
    currentReview.current = open ? Symbol() : undefined;
    paintReviewing(currentReview.current);
  };
  const [receipt, setReceipt] = useState<OfferReceipt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const operation = useRef(false);
  if (!scope) return null;

  async function work(fn: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true; setBusy(true); setError("");
    try { await fn(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { operation.current = false; setBusy(false); }
  }

  const member = members?.find((m) => m.userId === to);
  return (
    <section aria-label="Teammate handoff offer" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      {offering?.state === "prepared" ? (
        <>
          <p role="status">This offer was prepared locally. It hasn’t been sent.</p>
          <Button size="sm" disabled={busy} onClick={() => void work(async () => onSaved(await discardUnsentHandoff(mini, store, graph)))}>
            Discard unsent offer
          </Button>
        </>
      ) : offering ? (
        <>
          <p role="status">{receipt
            ? `Portal: ${receipt.status}. The original plan is still parked.`
            : "An offer send is recorded locally. Check Portal for its outcome. Mini won’t send it again."}</p>
          <Button size="sm" disabled={busy} onClick={() => void work(async () => {
            const found = await checkGraphHandoff(mini, graph);
            setReceipt(found);
            if (!found) setError("Portal hasn’t confirmed this offer. The plan stays parked.");
          })}>Check Portal</Button>
          {receipt && ["declined", "withdrawn", "expired"].includes(receipt.status) && (
            <Button size="sm" disabled={busy} onClick={() => void work(async () => onSaved(await returnAfterClosedOffer(mini, store, graph)))}>
              Return closed offer to local review
            </Button>
          )}
        </>
      ) : !members ? (
        <Button size="sm" disabled={busy} onClick={() => void work(async () => setMembers(await handoffMembers(mini, scope)))}>Prepare teammate offer</Button>
      ) : !members.length ? (
        <p role="status">There is no other member or manager in this project to receive the offer.</p>
      ) : reviewing && member ? (
        <>
          <p>Review for {member.name} ({member.email}). Nothing from the run is copied automatically.</p>
          <div><b>{text.task.trim()}</b></div>
          {text.note.trim() && <div style={{ whiteSpace: "pre-wrap" }}>{text.note.trim()}</div>}
          <div><b>Decision:</b> {text.question.trim()}</div>
          <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
            <Button size="sm" disabled={busy} onClick={() => setReviewing(false)}>Edit offer</Button>
            <Button kind="primary" size="sm" disabled={busy} onClick={() => void work(async () => {
              if (currentReview.current !== reviewing) return;
              setReviewing(false);
              setReceipt(await sendGraphHandoff(mini, store, graph, to, text, onSaved));
            })}>Send offer</Button>
          </div>
        </>
      ) : (
        <>
          <Select label="Project teammate" value={to} disabled={busy} onChange={setTo}
            options={[{ value: "", label: "Choose a teammate" }, ...members.map((m) => ({ value: m.userId, label: `${m.name} · ${m.email}` }))]} />
          <Field label="Title to share" value={text.task} disabled={busy} onInput={(task) => setText({ ...text, task })} />
          <TextArea label="What’s already done (optional)" value={text.note} disabled={busy} maxLength={4000} onInput={(note) => setText({ ...text, note })} />
          <TextArea label="Decision you need" value={text.question} disabled={busy} maxLength={1000} onInput={(question) => setText({ ...text, question })} />
          <Button size="sm" disabled={busy || !member || !text.task.trim() || text.task.trim().length > 200 || !text.question.trim()}
            onClick={() => { setError(""); setReviewing(true); }}>Review offer</Button>
        </>
      )}
      {error && <div role="alert">{error}</div>}
    </section>
  );
}
