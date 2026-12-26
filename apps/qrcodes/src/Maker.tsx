// What a person fills in, beside the code it makes. The code is drawn here as they type; nothing is kept until they save it.
import { Button, encodeQr, Field, Select, TextArea, type QrCode } from "@mini/kit";
import { useMemo, useRef } from "preact/hooks";
import { explain } from "./api";
import { asKind, asLink, contentOf, type Fields, isBlank, KIND_WORDS, type Kind, KINDS, nameFor, fieldsFor, type Security } from "./core";
import { useMaker } from "./motion";
import { Picture, PictureButtons } from "./Picture";

export interface Draft { kind: Kind; fields: Fields }
interface Made { qr: QrCode | null; problem: string }

export function make({ kind, fields }: Draft): Made {
  if (isBlank(kind, fields)) return { qr: null, problem: "" };
  try { return { qr: encodeQr(contentOf(kind, fields)), problem: "" }; } catch (e) { return { qr: null, problem: explain(e) }; }
}

const SECURITY: { value: Security; label: string }[] = [{ value: "wpa", label: "WPA (nearly all)" }, { value: "wep", label: "WEP (old)" }, { value: "none", label: "No password" }];

export function Maker({ draft, of, onChange, onLinked, onKind, onSave, onLarge, onSay, onFail }: { draft: Draft; /** The saved code that is being changed, else empty. */ of: string; onChange: (d: Draft) => void; /** "Make it a link" is about to go: the keyboard goes on in the field. */ onLinked: () => void; /** The text became another kind of code: the keyboard goes to its fields. */ onKind: () => void; onSave: () => void; onLarge: () => void; onSay: (w: string) => void; onFail: (w: string) => void }) {
  const { kind, fields } = draft, { qr, problem } = useMemo(() => make(draft), [draft]);
  const box = useRef<HTMLElement>(null);
  useMaker(box, { of, kind, password: kind === "wifi" && fields.security !== "none", code: !!qr });
  const set = (part: Fields) => onChange({ kind, fields: { ...fields, ...part } });
  const field = (key: Exclude<keyof Fields, "security">, label: string, more: { placeholder?: string; type?: string; hint?: string } = {}) =>
    <Field key={key} label={label} value={fields[key] ?? ""} onInput={(v) => set({ [key]: v })} onEnter={() => { if (qr) onSave(); }} {...more} />;
  const link = kind === "text" ? asLink(fields.text ?? "") : null, other = kind === "text" && !link ? asKind(fields.text ?? "") : null;
  return (
    <section ref={box} class="qr-maker mini-home-card" aria-label="Make a code">
      <div class="qr-form">
        <Select label="What it is for" value={kind} options={KINDS.map((k) => ({ value: k, label: KIND_WORDS[k] }))} onChange={(k) => onChange({ kind: k, fields })} />
        {kind === "text" && <TextArea label="Link or text" rows={4} value={fields.text ?? ""} placeholder="https://" onInput={(text) => set({ text })} />}
        {link && <p class="qr-note">Phones show this as plain text. <Button size="sm" kind="ghost" onClick={() => { onLinked(); set({ text: link }); }}>Make it a link</Button></p>}
        {other && <p class="qr-note">Phones show this as plain text. <Button size="sm" kind="ghost" onClick={() => { onChange({ kind: other.kind, fields: { ...fields, ...other.fields } }); onKind(); }}>{other.words}</Button></p>}
        {kind === "wifi" && <>
          {field("network", "Network name", { hint: "Exactly as phones show it, capital letters too." })}
          <Select label="Security" value={fields.security ?? "wpa"} options={SECURITY} onChange={(security) => set({ security })} />
          {fields.security !== "none" && field("password", "Password", { hint: "Anyone who scans the code can join the network." })}
        </>}
        {kind === "contact" && <>{field("person", "Name")}{field("phone", "Phone", { type: "tel" })}{field("email", "Email", { type: "email" })}{field("company", "Company")}{field("website", "Website")}</>}
        {kind === "phone" && field("phone", "Phone number", { type: "tel", placeholder: "+44 20 7946 0958" })}
        {kind === "email" && <>{field("email", "Email address", { type: "email" })}{field("subject", "Subject (optional)")}<TextArea label="Message (optional)" rows={3} value={fields.message ?? ""} onInput={(message) => set({ message })} /></>}
        {kind === "sms" && <>{field("phone", "Phone number", { type: "tel", placeholder: "+44 20 7946 0958" })}<TextArea label="Message (optional)" rows={3} value={fields.message ?? ""} onInput={(message) => set({ message })} /></>}
        {kind === "upi" && <>{field("upi", "UPI ID", { placeholder: "name@bank" })}{field("payee", "Who gets the money")}{field("amount", "Amount in rupees (optional)", { hint: "Left empty, the payer types it." })}{field("note", "Note (optional)")}</>}
      </div>
      <div class="qr-out">
        {qr ? <Picture qr={qr} label="Your QR code" /> : <div class="qr-empty"><p>{problem || "Your code shows here as you type."}</p></div>}
        <p class="sr-only" role="status">{qr ? "The code is ready." : problem}</p>
        {qr && <div class="qr-acts">
          <Button kind="primary" haspopup="dialog" onClick={onSave}>Save</Button>
          <Button icon="popout" haspopup="dialog" onClick={onLarge}>Show large</Button>
          <PictureButtons qr={qr} name={nameFor(kind, fieldsFor(kind, fields))} onSay={onSay} onFail={onFail} />
        </div>}
      </div>
    </section>
  );
}
