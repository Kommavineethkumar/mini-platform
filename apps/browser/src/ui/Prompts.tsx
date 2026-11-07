import { useState } from "preact/hooks";
import { Button, Dialog, Field, Icon } from "@mini/kit";
import { originLabel, permissionPhrase, type AuthPrompt, type PermissionPrompt } from "../core/prompts";
import { rememberAnswer, settlePrompt } from "../live";
import { wv } from "../webview";
import { mini } from "../mini";
import { useOcclusion } from "../tabActions";

const failed = (what: string) => (e: unknown) => mini.ui.toast(`${what} ${(e as Error).message ? "(" + (e as Error).message + ")" : ""}`.trim());

/** A page asks for a permission (location, camera, notifications …). Shown as a bar above the page, in the Browser's own UI. */
export function PermissionBar({ prompt, extra, privateTab }: { prompt: PermissionPrompt; extra: number; privateTab: boolean }) {
  const [remember, setRemember] = useState(true);
  const answer = async (allow: boolean) => {
    settlePrompt(prompt.requestId);
    if (remember && !privateTab) rememberAnswer(prompt.origin, prompt.permission, allow ? "allow" : "deny");
    await wv.permissionDecision(prompt.wvId, prompt.requestId, allow).catch(failed("The page didn't get your answer."));
  };
  return (
    <div class="prompt-bar" role="alertdialog" aria-label="Permission request">
      <span class="prompt-ic"><Icon name="shield" size={15} /></span>
      <span class="prompt-t"><b>{originLabel(prompt.origin)}</b> wants to {permissionPhrase(prompt.permission)}{extra > 0 && <span class="muted"> · {extra} more waiting</span>}</span>
      {!privateTab && <label class="prompt-rem"><input type="checkbox" checked={remember} onChange={(e) => setRemember((e.target as HTMLInputElement).checked)} />Remember for this site</label>}
      <Button size="sm" onClick={() => void answer(false)}>Block</Button>
      <Button size="sm" kind="primary" onClick={() => void answer(true)}>Allow</Button>
    </div>
  );
}

/** HTTP sign-in asked by a site. A dialog over the page, so the page is occluded while it is open. The password is never stored or logged. */
export function AuthDialog({ prompt }: { prompt: AuthPrompt }) {
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  useOcclusion(true, "auth");
  const send = async (cancel: boolean) => {
    settlePrompt(prompt.requestId);
    await wv.authRespond(prompt.wvId, prompt.requestId, cancel ? { cancel: true } : { username: user, password: pass }).catch(failed("The site didn't get your answer."));
  };
  return (
    <Dialog width={400} title={`Sign in to ${originLabel(prompt.host)}`} sub={prompt.realm ? `The site calls this “${prompt.realm}”.` : "The site asks for a user name and password."} onClose={() => void send(true)} label="Sign in"
      footer={<><Button onClick={() => void send(true)}>Cancel</Button><Button kind="primary" onClick={() => void send(false)} disabled={!user}>Sign in</Button></>}>
      <Field label="User name" value={user} onInput={setUser} autoFocus onEnter={() => user && void send(false)} />
      <Field label="Password" type="password" value={pass} onInput={setPass} onEnter={() => user && void send(false)} hint="Sent only to this site. The Browser doesn't keep it." />
    </Dialog>
  );
}
