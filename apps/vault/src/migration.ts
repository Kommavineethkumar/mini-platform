// The export picture of an authenticator app: `otpauth-migration://offline?data=…`, a small protobuf message with several setup keys.
// Large exports come as several pictures of one batch. Read here only; what is not understood is refused, never guessed.
import type { Setup } from "./otpauth";

export interface Exported { /** Whose it is, for the list. */ issuer: string; account: string; /** What can be saved, or why it cannot. */ setup: Setup | null; why: string }
export interface ExportPart { batch: string; index: number; size: number; codes: Exported[] }
export type ReadExport = { ok: true; part: ExportPart } | { ok: false; why: string };

const MAX_CODES = 200;
export const isExport = (text: string): boolean => /^\s*otpauth-migration:/i.test(text);

interface Field { no: number; value: number | Uint8Array }
/** The fields of one message. Null when it is cut off or holds a kind of field this message never has. */
function fields(bytes: Uint8Array): Field[] | null {
  const out: Field[] = [];
  let at = 0;
  const varint = (): number | null => {
    let value = 0;
    for (let shift = 0; shift < 10; shift++) {
      const byte = bytes[at++];
      if (byte === undefined) return null;
      // Past 53 bits only a negative number is left: none that is needed here.
      if (shift < 7) value += (byte & 127) * 2 ** (7 * shift);
      if (byte < 128) return value;
    }
    return null;
  };
  while (at < bytes.length) {
    const key = varint();
    if (key === null) return null;
    const no = Math.floor(key / 8), kind = key % 8;
    if (no < 1) return null;
    if (kind === 0) { const value = varint(); if (value === null) return null; out.push({ no, value }); continue; }
    if (kind !== 2) return null;
    const length = varint();
    if (length === null || at + length > bytes.length) return null;
    out.push({ no, value: bytes.subarray(at, at + length) });
    at += length;
  }
  return out;
}
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(bytes: Uint8Array): string {
  let out = "", bits = 0, held = 0;
  for (const byte of bytes) { held = (held << 8) | byte; bits += 8; while (bits >= 5) { bits -= 5; out += LETTERS[(held >> bits) & 31]; held &= (1 << bits) - 1; } }
  return bits ? out + LETTERS[(held << (5 - bits)) & 31] : out;
}

function one(bytes: Uint8Array): Exported | null {
  const all = fields(bytes);
  if (!all) return null;
  const last = (no: number) => all.filter(f => f.no === no).at(-1)?.value;
  const text = (no: number) => { const value = last(no); return value instanceof Uint8Array ? new TextDecoder().decode(value).replace(/\p{Cc}/gu, " ").trim() : ""; };
  const number = (no: number) => { const value = last(no); return typeof value === "number" ? value : 0; };
  const name = text(2), colon = name.indexOf(":"), issuer = text(3) || (colon >= 0 ? name.slice(0, colon).trim() : ""), account = name.slice(colon + 1).trim();
  const no = (why: string): Exported => ({ issuer, account, setup: null, why });
  const key = last(1), kind = number(6), form = number(4), length = number(5);
  if (!(key instanceof Uint8Array) || !key.length) return no("it has no key");
  if (kind === 1) return no("its codes count up instead of following the clock");
  // 0 is "not said". An export that does not say whether a code follows the clock is not guessed at.
  if (kind !== 2) return no("Vault does not know this kind of code");
  const algorithm = [undefined, "SHA1", "SHA256", "SHA512"][form || 1], digits = [undefined, 6, 8][length || 1];
  if (!algorithm) return no(form === 4 ? "it uses MD5, which Vault cannot make codes with" : "Vault does not know how its codes are made");
  if (!digits) return no("its codes have a length that Vault cannot make");
  const label = encodeURIComponent(issuer ? `${issuer}:${account}` : account);
  const secret = `otpauth://totp/${label}?secret=${base32(key)}${issuer ? `&issuer=${encodeURIComponent(issuer)}` : ""}&algorithm=${algorithm}&digits=${digits}&period=30`;
  return { issuer, account, setup: { secret, issuer, account, digits, period: 30, algorithm }, why: "" };
}

export function readExport(text: string): ReadExport {
  const damaged = { ok: false as const, why: "Vault cannot read this export. Make it again in the authenticator app, and take the whole picture." };
  const data = /[?&]data=([^&#]+)/i.exec(text.trim())?.[1];
  if (!isExport(text) || !data) return damaged;
  let bytes: Uint8Array;
  try {
    // Some apps leave "+" as it is, which is no space here.
    const raw = atob(decodeURIComponent(data).replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "+"));
    bytes = Uint8Array.from(raw, char => char.charCodeAt(0));
  } catch { return damaged; }
  const all = fields(bytes);
  if (!all) return damaged;
  const number = (no: number, otherwise: number) => { const value = all.find(f => f.no === no)?.value; return typeof value === "number" ? value : otherwise; };
  const codes: Exported[] = [];
  for (const f of all) {
    if (f.no !== 1) continue;
    const code = f.value instanceof Uint8Array ? one(f.value) : null;
    if (!code) return damaged;
    codes.push(code);
  }
  const size = number(3, 1) || 1, index = number(4, 0);
  if (!codes.length || codes.length > MAX_CODES || index >= size || size > 100) return damaged;
  return { ok: true, part: { batch: String(number(5, 0)), index, size, codes } };
}

/** The codes of every picture read so far, each once, and how many pictures of a batch are still to come. */
export function gather(parts: readonly ExportPart[]): { codes: Exported[]; missing: number } {
  const seen = new Set<string>(), codes: Exported[] = [], batches = new Map<string, { size: number; have: Set<number> }>();
  for (const part of parts) {
    const batch = batches.get(part.batch) ?? { size: part.size, have: new Set<number>() };
    batch.have.add(part.index); batches.set(part.batch, batch);
    for (const code of part.codes) {
      const id = code.setup?.secret ?? `${code.issuer}\n${code.account}\n${code.why}`;
      if (!seen.has(id)) { seen.add(id); codes.push(code); }
    }
  }
  return { codes, missing: [...batches.values()].reduce((n, b) => n + Math.max(0, b.size - b.have.size), 0) };
}
