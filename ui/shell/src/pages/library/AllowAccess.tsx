// "Allow" on an app's page: an access its installed version asks for that the person declined in a review, or revoked. It shows
// the same line the install review shows (what it is, why the app wants it, and whether it asks each time) and one press
// allows it. The host takes only the name (`POST /apps/{id}/grants`) and gives what the app's manifest declares.
import type { CapabilityRequest } from "@mini/types";
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { api } from "../../api/client";
import { tellAccess, withTold } from "../../frame/touchTold";
import { capabilityInfo, constraintsOf } from "../common/capabilities";
import { useAction } from "../common/hooks";
import { tileName } from "../common/touchMap";
import { PermissionLines } from "./InstallFlow";

export const allowTitle = (appName: string, id: string): string => `Allow ${tileName(id)} for ${appName}?`;
export const allowedText = (appName: string, id: string): string => `${appName} can reach ${tileName(id)} now`;

export function AllowAccess(props: {
  appId: string; appName: string; id: string; asked?: CapabilityRequest; toast: (t: string) => void; onAllowed: () => void; onClose: () => void;
}) {
  const act = useAction();
  const { appId, appName, id, asked } = props;
  const allow = async () => {
    const done = await act.run(() => api.allowGrant(appId, id));
    if (done === undefined) return;
    props.onAllowed();
    props.onClose();
    // The app's open views hear it at once, as they do when an access is taken back or put back.
    const told = tellAccess(appId, [], [id]);
    props.toast(withTold(allowedText(appName, id), appName, told ? await told : false));
  };
  return (
    <Dialog title={allowTitle(appName, id)} sub="It counts at once. You can take it back on this page any time." width={460} onClose={props.onClose}
      footer={<>
        <Button onClick={props.onClose} disabled={act.busy}>Not now</Button>
        <Button kind="primary" onClick={() => { void allow(); }} disabled={act.busy}>{act.busy ? "Allowing…" : "Allow"}</Button>
      </>}>
      <div data-testid="allow-access">
        <PermissionLines plain lines={[{ id, reason: asked?.reason, constraints: asked ? constraintsOf(asked) : undefined, autoGranted: false, isNew: false, accepted: true, perUse: id === "vault" }]} />
      </div>
      <ErrorNote error={act.error} />
    </Dialog>
  );
}

/** The name a row's button says aloud: "Allow Schedule", "Revoke Schedule". */
export const accessLabel = (verb: "Allow" | "Revoke", id: string): string => `${verb} ${capabilityInfo(id).title}`;
