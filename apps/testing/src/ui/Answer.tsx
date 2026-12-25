// The answer: how it went in words, then what came. Everything in it can be pressed and becomes a check, or a value the next
// request uses.
import { Button, Dialog, Field, Icon, IconButton, type JsonMark, type JsonPick, JsonView, MenuItem, MenuSep, parseJsonPath, Popover, Segmented, useKeepFocus } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type CheckResult, gotLine, offersFor, sayMs, statusCheck, statusWords, subjectFor, textCheck, timeCheck } from "../core/checks";
import { getAt, placeOf, plainOf, sayPlace } from "../core/json";
import type { Outcome } from "../core/run";
import { secretName } from "../core/secrets";
import { type Answer, type Check, type Path, type Req, newId } from "../core/types";
import { validName } from "../core/values";
import { explain } from "../host";
import type { Tests } from "../model";
import { type Spot, sayBytes, spotOf } from "./parts";

type Shown = "body" | "text" | "headers";
const headerIn = (a: Answer, name: string): string => Object.entries(a.headers).find(([k]) => k.toLowerCase() === name)?.[1] ?? "";

export type Look = "json" | "image" | "text" | "file" | "nothing";
export function lookOf(a: Answer): Look {
  const type = headerIn(a, "content-type").toLowerCase();
  if (a.text !== undefined) {
    if (!a.text) return "nothing";
    if (type.startsWith("image/svg")) return "image";
    return /json/.test(type) || /^\s*[[{]/.test(a.text) ? (subjectFor(a).json ? "json" : "text") : "text";
  }
  return !a.base64 ? "nothing" : type.startsWith("image/") ? "image" : "file";
}

/** A value someone pressed: what the kit's JsonView says of it, with its place as a path. */
interface Picked extends Pick<JsonPick, "jsonPath" | "raw" | "kind"> { path: Path }
const pickedOf = (p: JsonPick): Picked => ({ jsonPath: p.jsonPath, raw: p.raw, kind: p.kind, path: parseJsonPath(p.jsonPath) ?? [] });

/** What the JSON view says beside its rows: whether a check on that place holds. A place the answer does not have is said at the
 *  nearest one it has, or a failed check would show nowhere in the answer. */
export function marksFor(req: Req, results: ReadonlyMap<string, CheckResult>, a: Answer): Record<string, JsonMark> {
  const out: Record<string, JsonMark> = {}, json = subjectFor(a).json;
  if (!json) return out;
  for (const c of req.checks) {
    const res = results.get(c.id), path = c.path ?? [];
    if (c.on !== "body" || !res) continue;
    let there = path;
    while (there.length && getAt(json.value, there) === undefined) there = there.slice(0, -1);
    const gone = there.length < path.length, at = placeOf(there);
    if (out[at]?.tone === "bad" || (gone && res.ok)) continue;
    out[at] = res.ok ? { tone: "ok", text: "Holds" } : { tone: "bad", text: gone ? `No ${sayPlace(path.slice(there.length))} here` : `Expected ${res.expected}` };
  }
  return out;
}

/** The answer, its verdict across the top and `side` (the checks) beside or above what came. */
export function AnswerView({ m, req, outcome, onMade, side }: { m: Tests; req: Req; outcome: Outcome & { answer: Answer }; onMade: (id: string) => void; side: ComponentChildren }) {
  const a = outcome.answer, look = useMemo(() => lookOf(a), [a]), [shown, setShown] = useState<Shown>("body"), [pick, setPick] = useState<{ spot: Spot; title: string; offers: { label: string; check: Check }[]; json?: Picked; copy?: string } | null>(null);
  const [keeping, setKeeping] = useState<Picked | null>(null), pressed = useRef<Element | null>(null), came = useRef<HTMLDivElement>(null), place = useRef<unknown>(null), verdict = useRef<HTMLElement>(null);
  // "Check" turns itself off once its check is there.
  useKeepFocus(verdict);
  const tone = a.status >= 400 ? "bad" : a.status >= 300 ? "skip" : "ok", good = outcome.checks, byId = new Map(good.map((r) => [r.id, r]));
  const make = (c: Check, edit = false) => { m.change(req.id, (r) => ({ ...r, checks: [...r.checks, c] })); if (edit) onMade(c.id); setPick(null); };
  const failed = (on: Check["on"], name?: string): CheckResult | undefined => req.checks.filter((c) => c.on === on && (name === undefined || c.name?.toLowerCase() === name)).map((c) => byId.get(c.id)).find((r) => r && !r.ok);
  const marks = useMemo(() => marksFor(req, byId, a), [req.checks, good, a]);
  // The menu opens at what was pressed; asked for from the keyboard, at the row the person is on.
  const here = () => { const el = pressed.current ?? came.current?.querySelector('.jv-row[aria-selected="true"]') ?? came.current; return el ? spotOf(el, 250) : { x: 8, y: 8 }; };
  const hasStatus = req.checks.some((c) => c.on === "status"), hasTime = req.checks.some((c) => c.on === "time"), badStatus = failed("status"), badTime = failed("time");
  const headers = Object.entries(a.headers).sort(([x], [y]) => x.localeCompare(y));
  const tabs: { value: Shown; label: string }[] = [{ value: "body", label: "Body" }, ...(look === "json" ? [{ value: "text" as const, label: "As text" }] : []), { value: "headers", label: `Headers ${headers.length}` }];
  const now = tabs.some((t) => t.value === shown) ? shown : "body";
  const copy = async () => { try { await m.host.copy(a.text ?? ""); m.say("Answer copied"); } catch (e) { m.say(explain(e), undefined, true); } };
  return (
    <section class="ts-sheet" aria-label="Answer">
      <header ref={verdict} class="ts-verdict">
        <button type="button" class="ts-status" data-tone={tone} disabled={hasStatus} onClick={() => make(statusCheck(a.status))} title={hasStatus ? undefined : `Check that the status stays ${a.status}`}>
          <span class="num">{a.status}</span> {statusWords(a.status)}{!hasStatus && <span class="ts-plus"><Icon name="plus" size={12} />Check</span>}
        </button>
        <button type="button" class="ts-fact num" data-bad={badTime ? "" : undefined} disabled={hasTime} onClick={() => make(timeCheck(a.ms), true)} title={hasTime ? undefined : "Check that it keeps answering this fast"}>{sayMs(a.ms)}{!hasTime && <span class="ts-plus"><Icon name="plus" size={12} />Check</span>}</button>
        <span class="ts-fact num">{sayBytes(a.size)}</span>
        {a.redirects.length > 0 && <Redirects a={a} />}
        <span class="ts-gap" />
        <Segmented<Shown> label="Parts of the answer" items={tabs} value={now} onChange={setShown} />
        {a.text ? <IconButton icon="copy" label="Copy the answer" size={14} onClick={() => void copy()} /> : null}
        {(badStatus || badTime) && <p class="ts-check-got ts-verdict-got">{[badStatus, badTime].filter((x): x is CheckResult => !!x).map((x) => `E${gotLine(x).slice(1)}`).join(". ")}.</p>}
      </header>
      {side}
      <div class="ts-came" ref={came} onClickCapture={(e) => { pressed.current = (e.target as Element).closest?.("button") ?? null; setTimeout(() => { pressed.current = null; }); }}>
        {now === "headers" ? (
          <ul class="ts-heads">{headers.map(([k, v]) => {
            const secret = secretName(k), bad = failed("header", k.toLowerCase());
            return <li key={k}><button type="button" aria-label={`Check header ${k}`} onClick={() => setPick({ spot: here(), title: k, copy: secret ? undefined : v, offers: [...(secret ? [] : [{ label: "is exactly this", check: { id: newId("k"), on: "header" as const, op: "is" as const, name: k, value: v } }, { label: "contains…", check: { id: newId("k"), on: "header" as const, op: "contains" as const, name: k, value: v.split(";")[0]?.slice(0, 80) ?? "" } }]), { label: "is there", check: { id: newId("k"), on: "header" as const, op: "exists" as const, name: k, value: "" } }] })}><span class="k">{k}</span><span class="v">{v}</span></button>{bad && <span class="ts-head-bad"><Icon name="x" size={12} />Expected {bad.expected}</span>}</li>;
          })}</ul>
        ) : look === "nothing" ? <p class="ts-hint">{a.status === 204 ? "Nothing came with it, which is what 204 means." : "The answer has no body."}</p>
          : look === "json" && now === "body" ? <JsonView text={a.text ?? ""} label="The answer" pickLabel="Check or keep" marks={marks} keep={place} onPick={(x) => { const p = pickedOf(x); setPick({ spot: here(), title: sayPlace(p.path), offers: offersFor(p.path, p.jsonPath, p.raw), json: p, copy: plainOf(p.raw) }); }} />
          : look === "image" ? <Picture a={a} />
          : look === "file" ? <p class="ts-hint">This answer is a file ({headerIn(a, "content-type").split(";")[0] || "of an unknown kind"}, {sayBytes(a.size)}), so there is no text to show.</p>
          : <PlainText text={a.text ?? ""} onCheck={(t) => make(textCheck(t), !t)} />}
      </div>
      {pick && (
        <Popover x={pick.spot.x} y={pick.spot.y} up={pick.spot.up} width={250} label={`Check ${pick.title}`} onClose={() => setPick(null)}>
          <p class="ts-pick-title">Check that <code>{pick.title}</code></p>
          {pick.offers.map((o) => <MenuItem key={o.label} icon="check" onClick={() => make(o.check, o.label.endsWith("…"))}>{o.label}</MenuItem>)}
          <MenuSep />
          {pick.json && pick.json.kind !== "object" && pick.json.kind !== "array" && <MenuItem icon="tag" onClick={() => { setKeeping(pick.json ?? null); setPick(null); }}>Keep this value…</MenuItem>}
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
      <button type="button" class="ts-fact" aria-haspopup="dialog" aria-expanded={!!at} onClick={(e) => setAt(at ? null : spotOf(e.currentTarget, 340))}>{n} {n === 1 ? "redirect" : "redirects"}<Icon name="down" size={12} /></button>
      {at && <Popover role="dialog" x={at.x} y={at.y} up={at.up} width={340} label="Redirects" onClose={() => setAt(null)}><ol class="ts-hops">{a.redirects.map((r, i) => <li key={i}><span class="num">{r.status}</span><span>sent on to <b>{r.url}</b></span></li>)}</ol></Popover>}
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

const nameOf = (p: Picked): string => { const keys = p.path.filter((k): k is string => typeof k === "string"), last = keys[keys.length - 1] ?? "value", before = keys[keys.length - 2]; return (/^_?id$/i.test(last) && before ? `${before.replace(/s$/, "")}_id` : last).replace(/[{}\s]+/g, "_"); };
function KeepDialog({ m, req, pick, onClose }: { m: Tests; req: Req; pick: Picked; onClose: () => void }) {
  const [name, setName] = useState(() => nameOf(pick)), n = name.trim(), taken = req.keeps.some((k) => k.name === n && k.at !== pick.jsonPath), ok = validName(n) && !taken, hide = secretName(n) || pick.path.some((k) => typeof k === "string" && secretName(k));
  const keep = () => {
    if (!ok) return;
    m.change(req.id, (r) => ({ ...r, keeps: [...r.keeps.filter((k) => k.at !== pick.jsonPath), { id: newId("v"), name: n, path: pick.path, at: pick.jsonPath }] }));
    onClose();
    m.say(`Write {{${n}}} in the next request to use it`);
  };
  return (
    <Dialog title="Keep this value for the next requests" width={420} typed={[name]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={keep} disabled={!ok}>Keep value</Button></>}
      sub={<>Every time this request is sent, what comes at <code>{sayPlace(pick.path)}</code> is kept{hide ? "" : <> (now <b>{plainOf(pick.raw).slice(0, 60)}</b>)</>}.</>}>
      <Field label="Name" value={name} mono onInput={setName} onEnter={keep} error={taken ? "This request already keeps something under that name." : undefined} hint={n && !taken ? <>Use it as <code>{`{{${n}}}`}</code> in an address, a header or a body.</> : undefined} />
    </Dialog>
  );
}
