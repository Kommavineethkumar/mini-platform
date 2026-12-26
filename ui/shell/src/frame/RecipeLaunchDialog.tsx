// Launching a workspace recipe: ask for the input (a name, optionally an address and a command), then show exactly what
// will happen and wait for the person to confirm. The dialog is the confirm gate `launchRecipe` asks for; nothing is
// created, opened or run before "Launch". A command is never run, only shown to copy.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field } from "@mini/kit";
import { appById, toast } from "../state/store";
import { focusFrontView, focusOrigin, returnFocus } from "./focusReturn";
import { launchRecipe, planSavedRecipe, recipeLaunchId, savedLayouts, type RecipePlan } from "../state/savedLayouts";

const appName = (id: string) => appById.value.get(id)?.manifest.name ?? id;

export function RecipeLaunchDialog({ id }: { id: string }) {
  const recipe = savedLayouts.value.find((s) => s.id === id);
  const [workspace, setWorkspace] = useState("");
  const [url, setUrl] = useState("");
  const [command, setCommand] = useState("");
  const [err, setErr] = useState("");
  const [plan, setPlan] = useState<RecipePlan | null>(null);
  const [busy, setBusy] = useState(false);
  const decide = useRef<((go: boolean) => void) | null>(null);
  // What had focus when the dialog opened (the palette has already put it back by then) gets it again when the dialog
  // is cancelled from either step. Each step's Dialog restores only to what it saw, and the review step saw the form's
  // field, which is gone. A launch moves focus into the new workspace instead.
  const launched = useRef(false);
  useLayoutEffect(() => {
    const origin = focusOrigin();
    return () => { if (!launched.current) returnFocus(origin); };
  }, []);
  const close = () => { decide.current?.(false); decide.current = null; recipeLaunchId.value = null; };
  if (!recipe) return null;

  const input = () => ({ workspace, url, command });
  const review = () => {
    const p = planSavedRecipe(id, input());
    if (!p) { setErr("That template no longer exists."); return; }
    if (p.problems.length) { setErr(p.problems.join(" ")); return; }
    setErr(""); setBusy(true);
    // The gate: launchRecipe waits here until the person presses Launch (true) or goes back / cancels (false).
    void launchRecipe(id, input(), (planned) => new Promise<boolean>((resolve) => { decide.current = resolve; setPlan(planned); setBusy(false); }))
      .then((r) => { if (r.ok) { launched.current = true; decide.current = null; recipeLaunchId.value = null; focusFrontView(); } else setBusy(false); });
  };
  const back = () => { decide.current?.(false); decide.current = null; setPlan(null); };
  const launch = () => { setBusy(true); decide.current?.(true); decide.current = null; };
  const copy = (text: string) => { void navigator.clipboard?.writeText(text).then(() => toast("Command copied.", { icon: "check" }), () => {}); };

  // Each step is its own Dialog (`key`), so focus moves into the step on screen: the review's Copy when there is a
  // command, else Launch (never Back, see the kit's OVERLAY_FIRST), or the form's name field after Back. One Dialog for both would leave focus on the removed field, outside the dialog.
  if (plan) {
    return (
      <Dialog key="review" title={`Start from “${recipe.name}”?`} sub="Check what will happen. Nothing runs on its own." width={460} onClose={close}
        footer={<><Button kind="ghost" onClick={back} disabled={busy}>Back</Button><Button kind="primary" disabled={busy} onClick={launch}>Launch</Button></>}>
        <div class="recipe-review" style={{ fontSize: "var(--fs-body)", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "var(--sp-2)", overflowWrap: "anywhere" }}>
          <div>Creates the workspace <b>{plan.workspace}</b> and switches to it. The workspace open now is not changed.</div>
          <div>Opens: {plan.apps.map(appName).join(", ")}</div>
          {plan.skipped.length > 0 && <div role="note">Not installed, left out: {plan.skipped.map(appName).join(", ")}</div>}
          {plan.url && <div>The Browser opens <code>{plan.url}</code></div>}
          {plan.command && (
            <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>Command to run yourself (it is not run): <code>{plan.command}</code></div>
              <Button kind="ghost" onClick={() => copy(plan.command!)}>Copy</Button>
            </div>
          )}
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog key="form" title={`New workspace from “${recipe.name}”`} sub="The template brings the apps and their arrangement, never their content." width={460} onClose={close}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={busy} onClick={review}>Review</Button></>}>
      <Field label="Workspace name" value={workspace} onInput={setWorkspace} placeholder="Review PR 1234" autoFocus onEnter={review} />
      <Field label="Address to open (optional)" value={url} onInput={setUrl} placeholder="https://github.com/org/repo/pull/1234" mono hint="Opens in the template's Browser." onEnter={review} />
      <Field label="Command (optional)" value={command} onInput={setCommand} placeholder="gh pr checkout 1234" mono hint="Shown for you to copy. Never run for you." onEnter={review} />
      <ErrorNote error={err} />
    </Dialog>
  );
}
