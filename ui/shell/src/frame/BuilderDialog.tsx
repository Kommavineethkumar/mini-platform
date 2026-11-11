// The stand-in for the Mini App Builder (AK15, not built yet): "Build one" on a widget suggestion lands here. It says what Mini would
// build, names the app and the action, and shows the command that scaffolds it today. State/builderHook.ts is the one place the Builder
// will replace; this dialog goes away then.
import { Button, Dialog, KV } from "@mini/kit";
import { builderCommand, builderRequest, closeBuilder } from "../state/builderHook";
import { shellToast } from "../pages/common/shell";

export function BuilderDialog() {
  const r = builderRequest.value;
  if (!r) return null;
  const cmd = builderCommand(r);
  const copy = async () => {
    try { await navigator.clipboard.writeText(cmd); shellToast("Command copied"); } catch { shellToast("Select the command and copy it."); }
  };
  return (
    <Dialog title="Build a widget" sub="The Mini App Builder is coming soon. Until then, one command makes the widget." width={520} onClose={closeBuilder}
      footer={<><Button kind="ghost" onClick={closeBuilder}>Close</Button><Button kind="primary" onClick={() => void copy()}>Copy command</Button></>}>
      <div data-testid="builder-prefill">
        <KV keyWidth={96} rows={[["App", r.appName], ["Action", r.action ? (r.actionTitle ? `${r.actionTitle} (${r.action})` : r.action) : "Choose one in the Builder"]]} />
        <p class="muted" style={{ margin: "12px 0 6px", fontSize: "var(--fs-sm)" }}>Run this in a terminal:</p>
        <pre class="code" tabIndex={0} aria-label="Command" style={{ margin: 0, padding: "8px 10px", borderRadius: 8, overflowX: "auto", userSelect: "all", fontSize: "var(--fs-sm)" }}>{cmd}</pre>
        <p class="muted" style={{ margin: "10px 0 0", fontSize: "var(--fs-sm)" }}>It creates a small app with a widget. Point the widget at {r.action ? "that action" : `an action of ${r.appName} that only reads`}, then install it from Library.</p>
      </div>
    </Dialog>
  );
}
