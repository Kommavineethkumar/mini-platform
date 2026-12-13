// Round one hundred and ninety-nine, the Trust ledger for a pane's app (TRUST-SPEC.md 6.11: "With a split pane open, the
// ledger opens as a sheet filtered to the focused pane's app"). "What Notes can touch" (PaneTouchSheet.tsx) said only in one
// line what agents may do in the app without asking, and the ledger itself lived in Settings, where the person had to find
// the app's lines among every other yes. Its Open the Trust ledger now opens this sheet over the pane: the ledger itself
// (pages/settings/TrustLedger.tsx), narrowed to the lines that reach the app (pages/settings/trustForApp.ts), with the same
// search, sort, source list, Strike, Restore and menus, and Open the whole ledger for the rest. It only shows the lines; every
// strike and restore is the person's own press, through the ledger's own calls, and nothing here grants or widens anything.
// Round two hundred and two: `focusLine`, from the leash beads in the pane's header, opens the sheet at that line (shown,
// details open and focused, as a step's mark does in Settings).
// Round two hundred and forty-seven: with no line for the app, the empty list's Open the agent’s mode closes the sheet first, then
// lights Default mode in Settings when it is on screen (the keyboard on the mode picked), else opens Settings at it.
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { api } from "../api/client";
import { useLoad, useWatch } from "../pages/common/hooks";
import { useContexts } from "../pages/common/data";
import { orgName } from "../pages/common/scopes";
import { Loading } from "../pages/common/ui";
import { TrustLedger, openAgentMode } from "../pages/settings/TrustLedger";
import { WHOLE_LEDGER_BUTTON, WHOLE_LEDGER_PARAMS, paneTrustSub, paneTrustTitle, type LedgerApp } from "../pages/settings/trustForApp";
import { apps, openCore, rulesTick, toast } from "../state/store";

/** The app as the sheet reads it from the apps the shell already holds, or nothing when it is no longer installed. */
export function ledgerAppOf(appId: string, list: readonly { id: string; manifest: { name: string; actions?: LedgerApp["actions"] } }[]): LedgerApp | undefined {
  const a = list.find((x) => x.id === appId);
  return a ? { id: a.id, name: a.manifest.name, actions: a.manifest.actions ?? [] } : undefined;
}

export function PaneTrustSheet(props: { appId: string; onClose: () => void; openWhole?: () => void; openMode?: () => void; focusLine?: string }) {
  const app = ledgerAppOf(props.appId, apps.value);
  const rules = useLoad(() => api.rules(), []);
  useWatch(() => rulesTick.value, () => { void rules.reload(); });
  const tree = useContexts();
  const name = app?.name ?? "This app";
  const whole = () => {
    props.onClose();
    if (props.openWhole) props.openWhole();
    else openCore("settings", "", { ...WHOLE_LEDGER_PARAMS });
  };
  // The sheet gives the keyboard back as it closes, so the mode is found (and focused) only once it has gone.
  const mode = () => {
    props.onClose();
    const go = props.openMode ?? (() => openAgentMode());
    setTimeout(go, 0);
  };
  return (
    <Dialog title={paneTrustTitle(name)} sub={paneTrustSub(name)} width={640} onClose={props.onClose}
      footer={<>
        <Button kind="ghost" onClick={whole}>{WHOLE_LEDGER_BUTTON}</Button>
        <Button kind="primary" onClick={props.onClose}>Done</Button>
      </>}>
      <div data-testid="pane-trust">
        {!app ? <p class="muted" style={{ margin: 0 }}>{name} is no longer installed.</p>
          : rules.data ? (
            <TrustLedger rules={rules.data} orgNameOf={(id) => orgName(tree.data, id)} reload={() => { void rules.reload(); }}
              toast={(t) => { toast(t); }} forApp={app} focusLine={props.focusLine} openMode={mode} />
          )
          : rules.error ? <ErrorNote error={`Mini couldn't read the ledger. ${rules.error}`} />
          : <Loading rows={2} />}
      </div>
    </Dialog>
  );
}
