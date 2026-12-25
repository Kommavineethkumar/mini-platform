// After a restore: the apps the backup had and this Mini does not. One press gets those that are in the Library here, and their
// permissions are asked in one review, as in setup. The restore itself installs nothing; apps from anywhere else are only named.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Spinner } from "@mini/kit";
import { api, type InstallReview, type MissingApp } from "../../api/client";
import { apps, refreshApps } from "../../state";
import { CombinedReview } from "../common/CombinedReview";
import { humanError } from "../common/errors";
import { installSource } from "../library/logic";
import { installQueue } from "../onboarding/installQueue";
import { missingLines } from "./backupModel";

export function MissingApps({ missing }: { missing: readonly MissingApp[] }) {
  const [busy, setBusy] = useState(false), [reviews, setReviews] = useState<InstallReview[]>([]), [problems, setProblems] = useState<string[]>([]);
  const live = useRef(true), wanted = useRef(missing.some((a) => a.add)).current;
  useLayoutEffect(() => () => { live.current = false; }, []);
  // One added from the Library meanwhile leaves the list too.
  useEffect(() => { void refreshApps().catch(() => {}); }, []);
  const here = new Set(apps.value.map((a) => a.id));
  const left = missing.filter((a) => !here.has(a.id)), words = missingLines(left);

  const finish = (failed: string[]) => { void refreshApps().catch(() => {}).then(() => { if (live.current) { setProblems(failed); setBusy(false); } }); };
  const add = async () => {
    if (busy) return;
    setBusy(true); setProblems([]);
    try {
      const ids = new Set(left.filter((a) => a.add).map((a) => a.id));
      const entries = (await api.catalog()).filter((e) => e.source === "local" && ids.has(e.packageId));
      if (!entries.length) { finish(["They are not in the Library now. Try again in a moment."]); return; }
      let failed: string[] = [];
      installQueue({
        explain: humanError,
        // Not as trusted apps: the person reads what each may do, as anywhere else.
        install: async (e) => { const r = await api.install(installSource(e), { kind: "user" }); return r.status === "installed" ? null : r.review; },
        onState: () => {},
        onIdle: (r) => {
          failed = r.failed.map((f) => `${f.name}: ${f.error}`);
          if (r.reviews.length && live.current) { setProblems(failed); setReviews(r.reviews); } else finish(failed);
        },
      }).add(entries);
    } catch (e) { finish([humanError(e)]); }
  };
  if (!left.length) return wanted ? <div>The apps of the backup are here.</div> : null;
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "var(--sp-2)" }}>
      {words.add && <div>{words.add}</div>}
      {words.add && <Button size="sm" disabled={busy} onClick={() => void add()}>{busy ? <><Spinner size={12} />Adding…</> : left.filter((a) => a.add).length === 1 ? "Add it" : "Add them"}</Button>}
      {words.other && <div>{words.other}</div>}
      {problems.length > 0 && <ErrorNote error={new Error(problems.join(" "))} />}
      {reviews.length > 0 && <CombinedReview reviews={reviews} onClose={() => { setReviews([]); finish(problems); }} onDone={(failed) => { setReviews([]); finish([...problems, ...failed]); }} />}
    </div>
  );
}
