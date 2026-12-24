// What somebody new could not find in the first steps (docs/design/project-starters.md, "First steps"): one line, to whoever wrote them.
// Nothing is kept until they press, and the notice takes it back.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { STEP_MAX } from "../state/firstSteps";
import { placeName, placeWord } from "../state/starters";
import { cleanMissing } from "../state/stepsMissing";
import { closeMissing, missingSheet, tellMissing } from "../state/stepsMissingStore";
import { toast } from "../state/store";
import "./firstSteps.css";

export function MissingStepDialog() {
  const it = missingSheet.value;
  return it ? <Tell key={it.scope.key} scope={it.scope} to={it.to} /> : null;
}

function Tell({ scope, to }: { scope: CollabScope; to: string }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const clean = cleanMissing(text);
  const tell = async () => {
    if (busy || !clean) return;
    setBusy(true); setError(undefined);
    try {
      const undo = await tellMissing(scope, clean);
      if (live.current) closeMissing();
      toast(`${to} finds it on Home, and can add it for whoever comes next`, { action: "Undo", undo: true, onAction: () => { void undo(); } });
    } catch (e) {
      if (live.current) { setError((e as Error).message); setBusy(false); } else toast((e as Error).message, { icon: "warn" });
    }
  };
  return (
    <Dialog title={`What was missing in ${placeName(scope)}?`} sub={`${to} wrote the first steps, and can add it for whoever comes next.`} width={480} typed={[text]} onClose={busy ? undefined : closeMissing} footer={<>
      <Button disabled={busy} onClick={closeMissing}>Cancel</Button>
      <Button kind="primary" disabled={busy || !clean} onClick={() => void tell()}>{busy ? "Saving…" : `Tell ${to}`}</Button>
    </>}>
      <Field label="What you had to ask or look for" value={text} placeholder="Where the logo files are" hint={`Everyone in this ${placeWord(scope)} can read it, with your name.`} disabled={busy} autoFocus onInput={(v) => { setText([...v].slice(0, STEP_MAX).join("")); setError(undefined); }} onEnter={() => void tell()} />
      <ErrorNote error={error} />
    </Dialog>
  );
}
