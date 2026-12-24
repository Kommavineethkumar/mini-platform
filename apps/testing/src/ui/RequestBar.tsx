// The top of a request: its method and address in one line with Send, and under it what else goes along. Each part opens when
// it is pressed and says what it holds while it is shut, so a plain request stays one line.
import { Banner, Button, Checkbox, Field, Icon, NumberField, Segmented, TextArea } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { readQuery, sendsBody, writeQuery } from "../core/address";
import { looksLikeCurl } from "../core/curl";
import { parseJson } from "../core/json";
import { hasBody, plainOptions } from "../core/request";
import type { Outcome } from "../core/run";
import { type Body, type BodyKind, type Collection, METHODS, type Method, type Req } from "../core/types";
import { explain } from "../host";
import { DRAFT, type Tests } from "../model";
import { Pairs } from "./Pairs";
import { SignInPanel } from "./SignInPanel";
import { Waiting } from "./parts";

export type Panel = "query" | "headers" | "body" | "sign" | "options";
const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

export function RequestBar({ m, req, set, outcome, panel, setPanel }: { m: Tests; req: Req; set: Collection; outcome?: Outcome; panel: Panel | null; setPanel: (p: Panel | null) => void }) {
  const change = (patch: Partial<Req>) => m.change(req.id, (r) => ({ ...r, ...patch })), address = useRef<HTMLInputElement>(null);
  const sending = m.state.sending[req.id], [vaultBusy, setVaultBusy] = useState(false);
  const query = readQuery(req.url), headers = req.headers.filter((h) => h.name && !h.off), body = hasBody(req), odd = !plainOptions(req.options);
  useEffect(() => { if (!req.url) address.current?.focus(); }, [req.id]);
  const toVault = async (header?: string) => { setVaultBusy(true); try { await m.toVault(req.id, header); } catch (e) { if (!header) throw e; m.say(explain(e), undefined, true); } finally { setVaultBusy(false); } };
  const send = () => void m.send(req.id);
  const parts: { id: Panel; label: string; holds: string }[] = [
    { id: "query", label: "Query", holds: query.length ? String(query.length) : "" },
    { id: "headers", label: "Headers", holds: headers.length ? String(headers.length) : "" },
    ...(sendsBody(req.method) || body || panel === "body" ? [{ id: "body" as const, label: "Body", holds: body ? (req.body.kind === "json" ? "JSON" : req.body.kind === "form" ? "Form" : "Text") : "" }] : []),
    { id: "sign", label: "Sign-in", holds: req.signIn.as === "none" ? "" : req.signIn.item ? req.signIn.item.label : req.signIn.lost ? "needs typing" : "on" },
    ...(odd || panel === "options" ? [{ id: "options" as const, label: "Options", holds: odd ? "changed" : "" }] : []),
  ];
  // For a request someone else filled in, the banner above says these.
  const notes = set.id === DRAFT ? [] : m.state.notes[req.id] ?? [];
  return (
    <section class="ts-ask" aria-label="Request">
      <form class="ts-line" onSubmit={(e) => { e.preventDefault(); if (!sending) send(); }}>
        <span class="ts-method"><select value={req.method} aria-label="Method" onChange={(e) => change({ method: e.currentTarget.value as Method })}>{METHODS.map((x) => <option key={x} value={x} selected={x === req.method}>{x}</option>)}</select><Icon name="down" size={12} /></span>
        <input ref={address} class="ts-address" value={req.url} aria-label="Address, or a curl command" placeholder="Paste an address or a curl command" spellcheck={false} autocapitalize="off" autocorrect="off" autocomplete="off"
          onFocus={() => m.hold(true)} onBlur={() => { m.tidy(req.id); m.hold(false); }}
          onPaste={(e) => { const t = e.clipboardData?.getData("text") ?? ""; if (looksLikeCurl(t)) { e.preventDefault(); m.paste(req.id, t); } }}
          onInput={(e) => { const v = e.currentTarget.value; if (looksLikeCurl(v) && /\s\S*[./:]\S*/.test(v) && v.length > 20 && (e as InputEvent).inputType !== "insertText") m.paste(req.id, v); else change({ url: v }); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && looksLikeCurl(req.url)) { e.preventDefault(); m.paste(req.id, req.url); } }} />
        {sending ? <Button onClick={() => m.cancel(req.id)}>Cancel</Button> : <Button kind="primary" type="submit" icon="send" title={`Send (${mod}Enter)`}>Send</Button>}
      </form>
      {sending !== undefined && <p class="ts-wait" role="status"><Waiting from={sending} /></p>}

      <fieldset class="ts-parts" aria-label="What goes along">
        {parts.map((p) => (
          <button key={p.id} type="button" class="ts-part" aria-expanded={panel === p.id} aria-controls={panel === p.id ? "ts-panel" : undefined} data-holds={p.holds ? "" : undefined} onClick={() => setPanel(panel === p.id ? null : p.id)}>
            {p.label}{p.holds && <span class="num">{p.holds}</span>}
          </button>
        ))}
      </fieldset>

      {panel && (
        <div class="ts-panel mini-settle-sm" id="ts-panel" key={panel}>
          {panel === "query" && <Pairs what="Query" items={query} switches={false} onChange={(q) => change({ url: writeQuery(req.url, q) })} />}
          {panel === "headers" && <Pairs what="Header" namePlaceholder="Accept" valuePlaceholder="application/json" items={req.headers} onChange={(h) => change({ headers: h })} onVault={req.signIn.item ? undefined : (id) => void toVault(id)} vaultBusy={vaultBusy} />}
          {panel === "body" && <BodyPanel body={req.body} onChange={(b) => change({ body: b })} />}
          {panel === "sign" && <SignInPanel value={req.signIn} onChange={(signIn) => change({ signIn })} keys={m.host.vaultKeys} onKeep={() => toVault()} />}
          {panel === "options" && (
            <div class="ts-options">
              <Checkbox checked={req.options.follow} label="Follow redirects" sub="Off shows the redirect itself." onChange={(follow) => change({ options: { ...req.options, follow } })} />
              <Checkbox checked={req.options.ownCertificate} label="Accept a certificate the server made itself" sub="For a test server of your own. Leave it off for any other site." onChange={(ownCertificate) => change({ options: { ...req.options, ownCertificate } })} />
              <NumberField label="Give up after (seconds)" value={Math.round(req.options.timeoutMs / 1000)} min={1} max={120} width={160} onInput={(n) => { if (n) change({ options: { ...req.options, timeoutMs: Math.max(1, Math.min(120, n)) * 1000 } }); }} />
            </div>
          )}
        </div>
      )}

      {notes.length > 0 && <Banner tone="info" title="Filled in from the command." onDismiss={() => m.hushNotes(req.id)}>{notes.length === 1 ? notes[0] : <ul class="ts-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}</Banner>}
      {outcome?.state === "blocked" && !sending && <Missing m={m} req={req} set={set} outcome={outcome} panel={panel} open={setPanel} />}
    </section>
  );
}

const KINDS: { value: BodyKind; label: string }[] = [{ value: "none", label: "None" }, { value: "json", label: "JSON" }, { value: "text", label: "Text" }, { value: "form", label: "Form" }];
function BodyPanel({ body, onChange }: { body: Body; onChange: (b: Body) => void }) {
  const { lost, ...rest } = body, t = body.text.replace(/\{\{[^{}]*\}\}/g, "0"), wrong = body.kind === "json" && t.trim() !== "" && !parseJson(t);
  return (
    <div class="ts-body">
      <Segmented<BodyKind> kind="choice" label="Kind of body" items={KINDS} value={body.kind} onChange={(kind) => onChange({ ...body, kind })} />
      {body.kind === "form" && <Pairs what="Field" items={body.fields} onChange={(fields) => onChange({ ...rest, fields })} />}
      {(body.kind === "json" || body.kind === "text") && <TextArea ariaLabel="Body" mono resizable rows={Math.max(5, Math.min(14, body.text.split("\n").length + 1))} value={body.text} placeholder={body.kind === "json" ? '{ "name": "Ada" }' : ""} onInput={(text) => onChange({ ...rest, text })} />}
      {lost && body.kind !== "none" ? <p class="ts-pair-note"><Icon name="lock" size={12} />A password or key in this body was not saved. Type it again before you send.</p> : wrong && <p class="ts-pair-note">This is not finished JSON yet. It is sent as it stands.</p>}
    </div>
  );
}

/** What has to be known before anything is sent, named, with the place to say it. */
function Missing({ m, req, set, outcome, panel, open }: { m: Tests; req: Req; set: Collection; outcome: Outcome; panel: Panel | null; open: (p: Panel) => void }) {
  const names = outcome.missing ?? [], [typed, setTyped] = useState<Record<string, string>>({}), box = useRef<HTMLFieldSetElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>("input,button")?.focus(); }, [outcome]);
  const from = (name: string) => set.requests.find((r) => r.id !== req.id && r.keeps.some((k) => k.name === name));
  if (outcome.error) return <Banner tone="warn" title="Not sent.">{outcome.error.text}</Banner>;
  if (!names.length) {
    const lost = outcome.lost ?? [], sign = req.signIn.lost || (req.signIn.as !== "none" && !req.signIn.secret && !req.signIn.item), where: Panel = sign ? "sign" : req.body.lost ? "body" : "headers";
    return <Banner tone="warn" title="Not sent." action={panel === where ? undefined : <Button size="sm" onClick={() => open(where)}>{where === "sign" ? "Open Sign-in" : where === "body" ? "Open Body" : "Open Headers"}</Button>}>This request needs {lost.join(" and ")} again. Passwords and keys are not saved.</Banner>;
  }
  const typable = names.filter((n) => !from(n)), source = names.map(from).find(Boolean);
  const go = async () => {
    for (const n of typable) if (typed[n]) m.setValue(n, typed[n] ?? "");
    if (source) await m.send(source.id);
    await m.send(req.id);
  };
  return (
    <fieldset class="ts-missing" ref={box} aria-label="Values this request needs">
      <p><Icon name="info" size={14} /><span>Not sent. {names.length === 1 ? <><code>{names[0]}</code> has no value yet.</> : "These have no value yet."}</span></p>
      {typable.map((n) => <Field key={n} label={n} value={typed[n] ?? ""} width={280} onInput={(v) => setTyped({ ...typed, [n]: v })} onEnter={() => void go()} />)}
      {source && <p class="muted">{names.filter((n) => from(n)).map((n) => <code key={n}>{n}</code>)} is kept from the answer to “{source.name || source.url}”.</p>}
      <div><Button onClick={() => void go()} disabled={typable.some((n) => !typed[n])}>{source ? "Send that first, then this" : names.length === 1 ? "Save the value and send" : "Save the values and send"}</Button></div>
    </fieldset>
  );
}
