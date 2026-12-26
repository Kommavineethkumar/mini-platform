// Who can create an account on this portal, and the address people reach it at: the same two settings as the portal's own
// page at /setup (docs/PORTAL_API.md § Portal settings). What was given where the server is started is shown, not changed.
import { useRef, useState } from "preact/hooks";
import { Button, Field, Select } from "@mini/kit";
import * as api from "../portal";
import { run, useBusy, useResource } from "../kitx";
import { Reveal } from "../moves";

const AT_START = "Set where this server is started, so it is changed there.";

/** What is wrong with an address typed for the portal, or "". Empty is allowed: invitations are then codes. */
export function addressProblem(text: string): string {
  const t = text.trim().replace(/\/+$/, "");
  if (!t) return "";
  try {
    const u = new URL(t);
    if (/^https?:$/.test(u.protocol) && u.origin === t.toLowerCase()) return "";
  } catch { /* not an address */ }
  return "Enter the address people open, such as https://portal.example.com, with nothing after the name.";
}

/** Draws nothing until the settings are read, and nothing on a portal too old to have them. */
export function PortalSettings({ account }: { account: string }) {
  const saved = useResource(() => api.adminSettings(account), [account]);
  const [draft, setDraft] = useState<{ url?: string; signUp?: api.SignUp }>({});
  const [busy, wrap] = useBusy();
  const sending = useRef(false);
  const s = saved.data;
  if (!s) return null;
  const url = draft.url ?? s.publicUrl.value ?? "", signUp = draft.signUp ?? s.signUp.value;
  const problem = addressProblem(url);
  const clean = url.trim().replace(/\/+$/, "") || null;
  const changes: api.PortalSettingsPatch = {
    ...(!s.publicUrl.fixed && clean !== s.publicUrl.value ? { publicUrl: clean } : {}),
    ...(!s.signUp.fixed && signUp !== s.signUp.value ? { signUp } : {}),
  };
  const dirty = Object.keys(changes).length > 0;
  const save = async () => {
    if (sending.current || !dirty || problem) return;
    sending.current = true;
    try {
      await wrap(() => run({ done: "Portal settings saved" }, () => api.adminSaveSettings(account, changes), async () => { await saved.reload(); setDraft({}); }));
    } finally { sending.current = false; }
  };
  return <section aria-label="Portal settings" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", maxWidth: 560 }}>
    <h3 style={{ margin: 0 }}>Portal settings</h3>
    <Select<api.SignUp> label="Who can create an account" value={signUp} disabled={busy || s.signUp.fixed} onChange={(v) => setDraft((d) => ({ ...d, signUp: v }))}
      options={[{ value: "invite", label: "People with an invitation" }, { value: "open", label: "Anyone who opens this portal" }]}
      hint={s.signUp.fixed ? AT_START : signUp === "open" ? "They can also start organisations of their own." : "Only you can start organisations."} />
    <Field label="Address people use" value={url} disabled={busy || s.publicUrl.fixed} onInput={(v) => setDraft((d) => ({ ...d, url: v }))} placeholder="https://portal.example.com" mono
      error={problem || undefined} hint={s.publicUrl.fixed ? AT_START : "Used in invitation links. Without one, invitations are codes that people type in Mini."} onEnter={() => void save()} />
    <Reveal shows={dirty ? "save" : ""}>{dirty && <div><Button kind="primary" disabled={busy || !!problem} onClick={() => void save()}>Save settings</Button></div>}</Reveal>
  </section>;
}
