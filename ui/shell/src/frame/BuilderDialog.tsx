// Launch visual Builder or review a package it prepared.
import { Button, Dialog, KV } from "@mini/kit";
import { InstallFlow } from "../pages/library/InstallFlow";
import { ShareApp } from "../pages/library/ShareApp";
import { CarryApp } from "./CarryApp";
import { CustomiseApp } from "./CustomiseApp";
import { builderCarryRequest, builderCustomiseRequest, builderInstallRequest, builderSettleRequest, builderShareRequest } from "../state/builderHook";
import { SettleDialog } from "../pages/library/SettleIn";
import { agentInstalled, builderCommand, builderRequest, builderInstalled, builderLaunch, closeBuilder, closeBuilderLaunch, launchBuilder, openAgentToBuild, openBuilder } from "../state/builderHook";
import { joinInstalled } from "../state/projectsStore";
import { contexts, openView } from "../state/store";
import { shellToast } from "../pages/common/shell";

/** An app to build, when the Builder could not be opened: the sentence to start from, to copy or to try again with. */
function AppToBuild({ sentence, retry }: { sentence: string; retry: () => void }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(sentence); shellToast("Sentence copied"); } catch { shellToast("Select the sentence and copy it.", undefined, "error"); }
  };
  return (
    <Dialog title="Build a small app" sub="Start in the Builder from this sentence." width={520} onClose={closeBuilder}
      footer={<><Button kind="ghost" onClick={closeBuilder}>Close</Button>{agentInstalled() && <Button onClick={() => { if (openAgentToBuild()) closeBuilder(); }}>Build with the Agent</Button>}<Button onClick={() => void copy()}>Copy sentence</Button><Button kind="primary" onClick={() => {if(builderInstalled())retry();else{closeBuilder();openView({appId:"core",viewId:"library",params:{q:"Builder"}});}}}>{builderInstalled()?"Open Builder":"Find Builder in Library"}</Button></>}>
      <div data-testid="builder-sentence">
        <p style={{ margin: 0, userSelect: "all" }}>{sentence}</p>
        <p class="muted" style={{ margin: "var(--sp-25) 0 0", fontSize: "var(--fs-sm)" }}>It names actions and their apps, nothing of yours. Paste it where the Builder asks you to describe the app.</p>
      </div>
    </Dialog>
  );
}

export function BuilderDialog() {
  if (builderLaunch.value) {
    return (
      <Dialog title="Open the Builder" width={420} onClose={closeBuilderLaunch}
        footer={<><Button kind="ghost" onClick={closeBuilderLaunch}>Cancel</Button><Button kind="primary" onClick={() => { if (!launchBuilder()) shellToast("The Builder could not be opened.", undefined, "error"); }}>Open</Button></>}>
        <p data-testid="builder-launch" style={{ margin: 0 }}>Launch the Builder in a new pane.</p>
      </Dialog>
    );
  }
  const install = builderInstallRequest.value;
  if (install) return <InstallFlow key={install.base64.length+install.name} target={{name:install.name,source:{kind:"bytes",base64:install.base64},local:true,...(install.naming?{naming:true}:{})}} tree={undefined} toast={shellToast} onClose={()=>{builderInstallRequest.value=null;}} onDone={(app)=>{builderInstallRequest.value=null;if(install.row&&app?.id)joinInstalled(install.row,app.id);}}/>;
  const share = builderShareRequest.value;
  if (share) return <ShareApp key={`${share.appId}@${share.version}`} pkg={share} tree={contexts.value} toast={(t) => shellToast(t)} onClose={()=>{builderShareRequest.value=null;}} />;
  const settle = builderSettleRequest.value;
  if (settle) return <SettleDialog key={settle.appId} appId={settle.appId} onClose={() => { builderSettleRequest.value = null; }} />;
  const carry = builderCarryRequest.value;
  if (carry) return <CarryApp key={`${carry.parcel.project}@${carry.parcel.version}`} request={carry} />;
  const customise = builderCustomiseRequest.value;
  if (customise) return <CustomiseApp key={customise.appId} request={customise} />;
  const r = builderRequest.value;
  if (!r) return null;
  if (r.sentence !== undefined) return <AppToBuild sentence={r.sentence} retry={() => openBuilder(r)} />;
  const cmd = builderCommand(r);
  const copy = async () => {
    try { await navigator.clipboard.writeText(cmd); shellToast("Command copied"); } catch { shellToast("Select the command and copy it.", undefined, "error"); }
  };
  return (
    <Dialog title="Build a widget" sub="Create a visual widget with your app and action already connected." width={520} onClose={closeBuilder}
      footer={<><Button kind="ghost" onClick={closeBuilder}>Close</Button><Button onClick={() => void copy()}>Copy scaffold command</Button><Button kind="primary" onClick={() => {if(builderInstalled())openBuilder(r);else{closeBuilder();openView({appId:"core",viewId:"library",params:{q:"Builder"}});}}}>{builderInstalled()?"Open Builder":"Find Builder in Library"}</Button></>}>
      <div data-testid="builder-prefill">
        <KV keyWidth={96} rows={[["App", r.appName], ["Action", r.action ? (r.actionTitle ? `${r.actionTitle} (${r.action})` : r.action) : "Choose one in the Builder"]]} />
        <p class="muted" style={{ margin: "var(--sp-3) 0 var(--sp-15)", fontSize: "var(--fs-sm)" }}>Run this in a terminal:</p>
        <pre class="code" tabIndex={0} aria-label="Command" style={{ margin: 0, padding: "var(--sp-2) var(--sp-25)", borderRadius: "var(--r-md)", overflowX: "auto", userSelect: "all", fontSize: "var(--fs-sm)" }}>{cmd}</pre>
        <p class="muted" style={{ margin: "var(--sp-25) 0 0", fontSize: "var(--fs-sm)" }}>It creates a small app with a widget. Point the widget at {r.action ? "that action" : `an action of ${r.appName} that only reads`}, then install it from Library.</p>
      </div>
    </Dialog>
  );
}
