// The answer: how it went in words, then what came. Everything in it can be pressed and becomes a check, or a value the next
// request uses.
import { Button, Dialog, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Segmented } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { hostOf } from "../core/address";
import { type CheckResult, gotLine, offersFor, sayMs, statusCheck, statusWords, textCheck, timeCheck } from "../core/checks";
import { parseJson, plainOf, sayPlace } from "../core/json";
import type { Outcome, Trouble } from "../core/run";
import { secretName } from "../core/secrets";
import { type Answer, type Check, type Req, newId } from "../core/types";
import { validName } from "../core/values";
import { explain } from "../host";
import type { Tests } from "../model";
import { AnswerJson, type JsonMark, type JsonPick } from "./AnswerJson";
import { Mark, type Spot, sayBytes, spotOf } from "./parts";

type Shown = "body" | "text" | "headers";
const headerIn = (a: Answer, name: string): string => Object.entries(a.headers).find(([k]) => k.toLowerCase() === name)?.[1] ?? "";

export type Look = "json" | "image" | "text" | "file" | "nothing";
export function lookOf(a: Answer): Look {
  const type = headerIn(a, "content-type").toLowerCase();
  if (a.text !== undefined) {
    if (!a.text) return "nothing";
    if (type.startsWith("image/svg")) return "image";
    return /json/.test(type) || /^\s*[[{]/.test(a.text) ? (parseJson(a.text) ? "json" : "text") : "text";
  }
  return !a.base64 ? "nothing" : type.startsWith("image/") ? "image" : "file";
}

export function AnswerView({ m, req, outcome, onMade }: { m: Tests; req: Req; outcome: Outcome & { answer: Answer }; onMade: (id: string) => void }) {
  const a = outcome.answer, look = useMemo(() => lookOf(a), [a]), [shown, setShown] = useState<Shown>("body"), [pick, setPick] = useState<{ spot: Spot; title: string; offers: { label: string; check: Check }[]; json?: JsonPick; copy?: string } | null>(null);
  const [keeping, setKeeping] = useState<JsonPick | null>(null), spot = useRef<Spot>({ x: 0, y: 0 });
  const tone = a.status >= 400 ? "bad" : a.status >= 300 ? "skip" : "ok", good = outcome.checks, byId = new Map(good.map((r) => [r.id, r]));
  const make = (c: Check, edit = false) => { m.change(req.id, (r) => ({ ...r, checks: [...r.checks, c] })); if (edit) onMade(c.id); setPick(null); };
  const failed = (on: Check["on"], name?: string): CheckResult | undefined => req.checks.filter((c) => c.on === on && (name === undefined || c.name?.toLowerCase() === name)).map((c) => byId.get(c.id)).find((r) => r && !r.ok);
  const marks = useMemo(() => {
    const out: Record<string, JsonMark> = {};
    for (const c of req.checks) { const r = byId.get(c.id); if (c.on !== "body" || !c.at || !r || out[c.at]?.tone === "bad") continue; out[c.at] = r.ok ? { tone: "ok", text: "Holds" } : { tone: "bad", text: `Expected ${r.expected}` }; }
    return out;
  }, [req.checks, good]);
  const hasStatus = req.checks.some((c) => c.on === "status"), hasTime = req.checks.some((c) => c.on === "time"), badStatus = failed("status"), badTime = failed("time");
  const headers = Object.entries(a.headers).sort(([x], [y]) => x.localeCompare(y));
  const tabs: { value: Shown; label: string }[] = [{ value: "body", label: "Body" }, ...(look === "json" ? [{ value: "text" as const, label: "As text" }] : []), { value: "headers", label: `Headers ${headers.length}` }];
  const now = tabs.some((t) => t.value === shown) ? shown : "body";
  const copy = async () => { try { await m.host.copy(a.text ?? ""); m.say("Answer copied"); } catch (e) { m.say(explain(e), undefined, true); } };
  return (
    <section class="ts-answer" aria-label="Answer">
      <header class="ts-verdict">
        <button type="button" class="ts-status" data-tone={tone} disabled={hasStatus} onClick={() => make(statusCheck(a.status))} title={hasStatus ? undefined : `Check that the status stays ${a.status}`}>
          <span class="num">{a.status}</span> {statusWords(a.status)}{!hasStatus && <span class="ts-plus"><Icon name="plus" size={11} />Check</span>}
        </button>
        <button type="button" class="ts-fact num" data-bad={badTime ? "" : undefined} disabled={hasTime} onClick={() => make(timeCheck(a.ms), true)} title={hasTime ? undefined : "Check that it keeps answering this fast"}>{sayMs(a.ms)}{!hasTime && <span class="ts-plus"><Icon name="plus" size={11} />Check</span>}</button>
        <span class="ts-fact num">{sayBytes(a.size)}</span>
        {a.redirects.length > 0 && <Redirects a={a} />}
        <span class="ts-gap" />
        <Segmented<Shown> label="Parts of the answer" items={tabs} value={now} onChange={setShown} />
        {a.text ? <IconButton icon="copy" label="Copy the answer" size={15} onClick={() => void copy()} /> : null}
      </header>
      {(badStatus || badTime) && <p class="ts-check-got ts-verdict-got">{[badStatus, badTime].filter((x): x is CheckResult => !!x).map((x) => `E${gotLine(x).slice(1)}`).join(". ")}.</p>}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: nothing is pressed here; it only notes where the press inside was, for the menu that opens there */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: a key on the button inside is a click too, and passes through here */}
      <div class="ts-came" onClickCapture={(e) => { const b = (e.target as Element).closest?.("button"); if (b) spot.current = spotOf(b, 250); }}>
        {now === "headers" ? (
          <ul class="ts-heads">{headers.map(([k, v]) => {
            const secret = secretName(k), bad = failed("header", k.toLowerCase());
            return <li key={k}><button type="button" aria-label={`Check header ${k}`} onClick={() => setPick({ spot: spot.current, title: k, copy: secret ? undefined : v, offers: [...(secret ? [] : [{ label: "is exactly this", check: { id: newId("k"), on: "header" as const, op: "is" as const, name: k, value: v } }, { label: "contains…", check: { id: newId("k"), on: "header" as const, op: "contains" as const, name: k, value: v.split(";")[0]?.slice(0, 80) ?? "" } }]), { label: "is there", check: { id: newId("k"), on: "header" as const, op: "exists" as const, name: k, value: "" } }] })}><span class="k">{k}</span><span class="v">{v}</span></button>{bad && <span class="ts-json-mark" data-tone="bad"><Icon name="x" size={11} stroke={2.4} />Expected {bad.expected}</span>}</li>;
          })}</ul>
        ) : look === "nothing" ? <p class="ts-hint">{a.status === 204 ? "Nothing came with it, which is what 204 means." : "The answer has no body."}</p>
          : look === "json" && now === "body" ? <AnswerJson text={a.text ?? ""} label="The answer" pickLabel="Check or keep" marks={marks} onPick={(p) => setPick({ spot: spot.current, title: sayPlace(p.path), offers: offersFor(p.path, p.jsonPath, p.raw), json: p, copy: plainOf(p.raw) })} />
          : look === "image" ? <Picture a={a} />
          : look === "file" ? <p class="ts-hint">This answer is a file ({headerIn(a, "content-type").split(";")[0] || "of an unknown kind"}, {sayBytes(a.size)}), so there is no text to show.</p>
          : <PlainText text={a.text ?? ""} onCheck={(t) => make(textCheck(t), !t)} />}
      </div>
      {pick && (
        <Popover x={pick.spot.x} y={pick.spot.y} up={pick.spot.up} width={250} label={`Check ${pick.title}`} onClose={() => setPick(null)}>
          <p class="ts-pick-title">Check that <code>{pick.title}</code></p>
          {pick.offers.map((o) => <MenuItem key={o.label} icon="check" onClick={() => make(o.check, o.label.endsWith("…"))}>{o.label}</MenuItem>)}
          <MenuSep />
          {pick.json && (typeof pick.json.value !== "object" || pick.json.value === null) && <MenuItem icon="tag" onClick={() => { setKeeping(pick.json ?? null); setPick(null); }}>Keep this value…</MenuItem>}
          {pick.copy !== undefined && <MenuItem icon="copy" onClick={() => { const t = pick.copy ?? ""; setPick(null); void m.host.copy(t).then(() => m.say("Value copied"), (e) => m.say(explain(e), undefined, true)); }}>Copy the value</MenuItem>}
        </Popover>
      )}
      {keeping && <KeepDialog m={m} req={req} pick={keeping} onClose={() => setKeeping(null)} />}
    </section>
  );
}

function Redirects({ a }: { a: Answer }) {
  const [at, setAt] = useState<Spot | null>(null), n = a.redirects.length;
  return (
    <>
      <button type="button" class="ts-fact" aria-haspopup="dialog" aria-expanded={!!at} onClick={(e) => setAt(at ? null : spotOf(e.currentTarget, 340))}>{n} {n === 1 ? "redirect" : "redirects"}<Icon name="down" size={11} /></button>
      {at && <Popover role="dialog" x={at.x} y={at.y} up={at.up} width={340} label="Redirects" onClose={() => setAt(null)}><ol class="ts-hops">{a.redirects.map((r, i) => <li key={i}><span class="num">{r.status}</span><span>{r.url}</span></li>)}<li><span class="num">{a.status}</span><span>{a.url}</span></li></ol></Popover>}
    </>
  );
}

function Picture({ a }: { a: Answer }) {
  const [broken, setBroken] = useState(false), type = headerIn(a, "content-type").split(";")[0] || "image/png";
  const src = a.base64 !== undefined ? `data:${type};base64,${a.base64}` : `data:${type};charset=utf-8,${encodeURIComponent(a.text ?? "")}`;
  return broken ? <p class="ts-hint">This picture could not be drawn ({type}, {sayBytes(a.size)}).</p> : <div class="ts-picture"><img src={src} alt="What the server sent" onError={() => setBroken(true)} /></div>;
}

const CHUNK = 60_000;
/** Long text comes in parts, so a large answer never holds the view up. */
function PlainText({ text, onCheck }: { text: string; onCheck: (t: string) => void }) {
  const [n, setN] = useState(CHUNK), [picked, setPicked] = useState(""), box = useRef<HTMLPreElement>(null);
  useEffect(() => setN(CHUNK), [text]);
  useEffect(() => {
    const read = () => { const s = document.getSelection(), t = s && box.current && s.anchorNode && box.current.contains(s.anchorNode) ? s.toString().trim() : ""; setPicked(t.length <= 200 && !t.includes("\n") ? t : ""); };
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, []);
  return (
    <>
      <div class="ts-text-bar"><Button size="sm" icon="check" onClick={() => onCheck(picked)}>{picked ? `Check that it contains “${picked.length > 28 ? `${picked.slice(0, 28)}…` : picked}”` : "Check that it contains some text…"}</Button></div>
      <pre class="ts-text" ref={box}>{text.slice(0, n)}</pre>
      {text.length > n && <Button size="sm" onClick={() => setN(n + CHUNK * 4)}>Show more, {sayBytes(text.length - n)} left</Button>}
    </>
  );
}

const nameOf = (p: JsonPick): string => { const keys = p.path.filter((k): k is string => typeof k === "string"), last = keys[keys.length - 1] ?? "value", before = keys[keys.length - 2]; return (/^_?id$/i.test(last) && before ? `${before.replace(/s$/, "")}_id` : last).replace(/[{}\s]+/g, "_"); };
function KeepDialog({ m, req, pick, onClose }: { m: Tests; req: Req; pick: JsonPick; onClose: () => void }) {
  const [name, setName] = useState(() => nameOf(pick)), n = name.trim(), taken = req.keeps.some((k) => k.name === n && k.at !== pick.jsonPath), ok = validName(n) && !taken, hide = secretName(n) || pick.path.some((k) => typeof k === "string" && secretName(k));
  const keep = () => {
    if (!ok) return;
    m.change(req.id, (r) => ({ ...r, keeps: [...r.keeps.filter((k) => k.at !== pick.jsonPath), { id: newId("v"), name: n, path: pick.path, at: pick.jsonPath }] }));
    onClose();
    m.say(`Write {{${n}}} in the next request to use it`);
  };
  return (
    <Dialog title="Keep this value for the next requests" width={420} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={keep} disabled={!ok}>Keep value</Button></>}
      sub={<>Every time this request is sent, what comes at <code>{sayPlace(pick.path)}</code> is kept{hide ? "" : <> (now <b>{plainOf(pick.raw).slice(0, 60)}</b>)</>}.</>}>
      <Field label="Name" value={name} mono onInput={setName} onEnter={keep} error={taken ? "This request already keeps something under that name." : undefined} hint={n && !taken ? <>Use it as <code>{`{{${n}}}`}</code> in an address, a header or a body.</> : undefined} />
    </Dialog>
  );
}

const WORDS: Record<Trouble, (site: string, o: Outcome) => { title: string; hint: string }> = {
  refused: (s) => ({ title: `Nothing answered at ${s}`, hint: "Is the server running, and is the port right? Then send it again." }),
  timeout: (s) => ({ title: `${s} did not answer in time`, hint: "Send it again, or give it longer under More, Options." }),
  certificate: (s) => ({ title: `The certificate of ${s} could not be checked`, hint: "If this is a test server of your own, you can accept the certificate it made itself." }),
  unknownSite: (s) => ({ title: `There is no site called ${s}`, hint: "Look for a typing mistake in the address." }),
  notAllowed: () => ({ title: "This request was not sent", hint: "" }),
  other: (s) => ({ title: `No answer came from ${s}`, hint: "Send it again in a moment." }),
};
export function NoAnswer({ m, req, outcome }: { m: Tests; req: Req; outcome: Outcome }) {
  const e = outcome.error, kind = e?.kind ?? "other", site = hostOf(req.url.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (all, n: string) => m.look(n) ?? all)) || "that address", { title, hint } = WORDS[kind](site, outcome);
  return (
    <section class="ts-noanswer" role="alert">
      <Mark tone="bad" size={28} />
      <h2>{title}</h2>
      <p>{kind === "notAllowed" ? e?.text : hint}</p>
      {kind === "certificate" && !req.options.ownCertificate && <Button onClick={() => { m.change(req.id, (r) => ({ ...r, options: { ...r.options, ownCertificate: true } })); void m.send(req.id); }}>Accept it and send again</Button>}
      {e && kind !== "notAllowed" && <details><summary>Technical details</summary><p class="mono">{e.text}</p></details>}
    </section>
  );
}
