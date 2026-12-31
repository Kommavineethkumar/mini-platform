// What a person fills in, beside the code it makes. The code is drawn here as they type; nothing is kept until they save it.
import { Button, Checkbox, Disclosure, Field, Icon, Select, TextArea } from "@mini/kit";
import { useMemo, useRef } from "preact/hooks";
import { explain } from "./api";
import { asKind, asLink, contentOf, type Fields, isBlank, KIND_WORDS, type Kind, KINDS, nameFor, fieldsFor, type Security, type TextField } from "./core";
import { type Design, mended, readingOf, styledQr } from "./design";
import { zoneHere } from "./event";
import { Look } from "./Look";
import { useMaker } from "./motion";
import { Picture, PictureButtons, type Shown } from "./Picture";

export interface Draft { kind: Kind; fields: Fields; design?: Design }
interface Made { code: Shown | null; problem: string }

export function make({ kind, fields, design }: Draft): Made {
  if (isBlank(kind, fields)) return { code: null, problem: "" };
  try { return { code: { ...styledQr(contentOf(kind, fields), design), design }, problem: "" }; } catch (e) { return { code: null, problem: explain(e) }; }
}

const SECURITY: { value: Security; label: string }[] = [{ value: "wpa", label: "WPA (nearly all)" }, { value: "wep", label: "WEP (old)" }, { value: "none", label: "No password" }];

export function Maker({ draft, of, onChange, onLinked, onKind, onSave, onLarge, onSay, onFail }: { draft: Draft; /** The saved code that is being changed, else empty. */ of: string; onChange: (d: Draft) => void; /** "Make it a link" is about to go: the keyboard goes on in the field. */ onLinked: () => void; /** The text became another kind of code: the keyboard goes to its fields. */ onKind: () => void; onSave: () => void; onLarge: () => void; onSay: (w: string) => void; onFail: (w: string) => void }) {
  const { kind, fields, design } = draft, { code, problem } = useMemo(() => make(draft), [draft]), reading = readingOf(design);
  const box = useRef<HTMLElement>(null);
  useMaker(box, { of, kind, password: kind === "wifi" && fields.security !== "none", allDay: kind === "event" && !!fields.allDay, code: !!code });
  const set = (part: Fields) => onChange({ ...draft, fields: { ...fields, ...part } });
  const field = (key: TextField, label: string, more: { placeholder?: string; type?: string; hint?: string } = {}) =>
    <Field key={key} label={label} value={fields[key] ?? ""} onInput={(v) => set({ [key]: v })} onEnter={() => { if (code) onSave(); }} {...more} />;
  const link = kind === "text" ? asLink(fields.text ?? "") : null, other = kind === "text" && !link ? asKind(fields.text ?? "") : null;
  return (
    <section ref={box} class="qr-maker mini-home-card" aria-label="Make a code">
      <div class="qr-form">
        <Select label="What it is for" value={kind} options={KINDS.map((k) => ({ value: k, label: KIND_WORDS[k] }))} onChange={(k) => onChange({ ...draft, kind: k })} />
        {kind === "text" && <TextArea label="Link or text" rows={4} value={fields.text ?? ""} placeholder="https://" onInput={(text) => set({ text })} />}
        {link && <p class="qr-note">Phones show this as plain text. <Button size="sm" kind="ghost" onClick={() => { onLinked(); set({ text: link }); }}>Make it a link</Button></p>}
        {other && <p class="qr-note">Phones show this as plain text. <Button size="sm" kind="ghost" onClick={() => { onChange({ ...draft, kind: other.kind, fields: { ...fields, ...other.fields } }); onKind(); }}>{other.words}</Button></p>}
        {kind === "wifi" && <>
          {field("network", "Network name", { hint: "Exactly as phones show it, capital letters too." })}
          <Select label="Security" value={fields.security ?? "wpa"} options={SECURITY} onChange={(security) => set({ security })} />
          {fields.security !== "none" && field("password", "Password", { hint: "Anyone who scans the code can join the network." })}
          <Disclosure key={`${of}wifi`} title="More" defaultOpen={!!fields.hidden}><Checkbox label="The network is hidden" checked={!!fields.hidden} onChange={(hidden) => set({ hidden })} /></Disclosure>
        </>}
        {kind === "contact" && <>{field("person", "Name")}{field("phone", "Phone", { type: "tel" })}{field("email", "Email", { type: "email" })}{field("company", "Company")}{field("website", "Website")}
          <Disclosure key={`${of}card`} title="More" defaultOpen={!!(fields.job || fields.address)}><div class="qr-form">{field("job", "Job title")}{field("address", "Address")}</div></Disclosure></>}
        {kind === "phone" && field("phone", "Phone number", { type: "tel", placeholder: "+44 20 7946 0958" })}
        {kind === "email" && <>{field("email", "Email address", { type: "email" })}{field("subject", "Subject (optional)")}<TextArea label="Message (optional)" rows={3} value={fields.message ?? ""} onInput={(message) => set({ message })} /></>}
        {kind === "sms" && <>{field("phone", "Phone number", { type: "tel", placeholder: "+44 20 7946 0958" })}<TextArea label="Message (optional)" rows={3} value={fields.message ?? ""} onInput={(message) => set({ message })} /></>}
        {kind === "event" && <>
          {field("title", "What it is called")}{field("day", "Day", { type: "date" })}
          <Checkbox label="All day" checked={!!fields.allDay} onChange={(allDay) => set({ allDay })} />
          {fields.allDay ? field("lastDay", "Last day (optional)", { type: "date" }) : <>
            <div class="qr-times">{field("starts", "Starts", { type: "time" })}{field("ends", "Ends (optional)", { type: "time" })}</div>
            <p class="qr-note">{fields.starts && fields.ends && fields.ends < fields.starts ? "It ends on the next day. " : ""}The times are in {(fields.zone || zoneHere()).replace(/_/g, " ")}. A phone elsewhere shows its own.</p>
          </>}
          {field("place", "Place (optional)")}
        </>}
        {kind === "upi" && <>{field("upi", "UPI ID", { placeholder: "name@bank" })}{field("payee", "Who gets the money")}{field("amount", "Amount in rupees (optional)", { hint: "Left empty, the payer types it." })}{field("note", "Note (optional)")}</>}
        <Look key={of} design={design} code={code} onChange={(look) => onChange({ ...draft, design: look })} onFail={onFail} />
      </div>
      <div class="qr-out">
        {code ? <Picture code={code} label="Your QR code" /> : <div class="qr-empty"><p>{problem || "Your code shows here as you type."}</p></div>}
        <p class="sr-only" role="status">{code ? "The code is ready." : problem}</p>
        {code && design && <div class={`reading ${reading.state}`} role="status"><Icon name={reading.state === "good" ? "check" : "warn"} size={14} /><p>{reading.says}</p>{reading.state !== "good" && <Button size="sm" onClick={() => onChange({ ...draft, design: mended(design) })}>Make it easy to read</Button>}</div>}
        {code && <div class="qr-acts">
          <Button kind="primary" haspopup="dialog" onClick={onSave}>Save in Mini</Button>
          <Button icon="popout" haspopup="dialog" onClick={onLarge}>Show large</Button>
          <PictureButtons code={code} name={nameFor(kind, fieldsFor(kind, fields))} onSay={onSay} onFail={onFail} />
        </div>}
      </div>
    </section>
  );
}
