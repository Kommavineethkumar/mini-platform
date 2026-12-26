// The permissions of several apps in one review, with one press for all of them: the last step of setup, and the apps a backup had.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { api, type InstallReview } from "../../api/client";
import { PermissionLines } from "../library/InstallFlow";
import { acceptedIds, reviewLines, type ReviewLine } from "../library/logic";
import { askCount } from "../onboarding/logic";
import { humanError } from "./errors";
import { useAction } from "./hooks";
import { AppIcon } from "./ui";

export function CombinedReview({ reviews, onClose, onDone }: { reviews: InstallReview[]; onClose: () => void; onDone: (failed: string[]) => void }) {
  const [lines, setLines] = useState<Record<string, ReviewLine[]>>(() => Object.fromEntries(reviews.map((r) => [r.reviewId, reviewLines(r)])));
  const latest = useRef(lines);
  const phase = useRef<"open" | "installing" | "closed">("open");
  useLayoutEffect(() => () => { phase.current = "closed"; }, []);
  const act = useAction();
  const n = askCount(reviews);
  const close = () => {
    if (phase.current !== "open") return;
    phase.current = "closed";
    onClose();
  };
  const confirm = () => {
    if (phase.current !== "open") return;
    phase.current = "installing";
    const approved = reviews.map(r => ({ id: r.reviewId, name: r.app.name, grants: acceptedIds(latest.current[r.reviewId] ?? []) }));
    void act.run(async () => {
      const failed: string[] = [];
      for (const r of approved) {
        if (phase.current !== "installing") return;
        try { await api.confirmInstall(r.id, r.grants); }
        catch (e) { failed.push(`${r.name}: ${humanError(e)}`); }
      }
      if (phase.current !== "installing") return;
      phase.current = "closed";
      onDone(failed);
    });
  };
  const toggle = (rid: string, id: string, on: boolean) => {
    if (phase.current !== "open") return;
    const current = latest.current;
    latest.current = { ...current, [rid]: (current[rid] ?? []).map(l => l.id === id ? { ...l, accepted: on } : l) };
    setLines(latest.current);
  };
  return (
    <Dialog title="Review permissions" sub={n ? `${n} permissions across ${reviews.length} ${reviews.length === 1 ? "app" : "apps"}. Nothing is installed until you accept.` : "These apps only use automatic permissions."} width={620} onClose={close}
      footer={<><Button onClick={close} disabled={act.busy}>Not now</Button><Button kind="primary" onClick={confirm} disabled={act.busy}>{act.busy ? "Installing…" : "Install and allow"}</Button></>}>
      {reviews.map((r) => (
        <div key={r.reviewId}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)", marginBottom: "var(--sp-05)" }}>
            <AppIcon icon={r.app.icon} appId={r.app.id} name={r.app.name} size={28} /><b style={{ fontWeight: "var(--fw-semibold)" }}>{r.app.name} {r.app.version}</b><span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{r.app.publisher}</span>
          </div>
          <PermissionLines lines={lines[r.reviewId] ?? []} onToggle={(id, on) => toggle(r.reviewId, id, on)} />
        </div>
      ))}
      <ErrorNote error={act.error} />
    </Dialog>
  );
}
