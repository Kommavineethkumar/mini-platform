// Makes the export link of an authenticator app for tests: the protobuf message, written by hand.
const varint = (n: number): number[] => { const out: number[] = []; let left = n; do { const byte = left % 128; left = Math.floor(left / 128); out.push(left ? byte | 128 : byte); } while (left); return out; };
const number = (no: number, value: number) => [...varint(no * 8), ...varint(value)];
const bytes = (no: number, value: number[]) => [...varint(no * 8 + 2), ...varint(value.length), ...value];
const text = (no: number, value: string) => bytes(no, [...new TextEncoder().encode(value)]);

export const code = ({ name = "Mail:ava", issuer = name.includes(":") ? name.slice(0, name.indexOf(":")) : "", key = [72, 101, 108, 108, 111, 33, 222, 173, 190, 239], algorithm = 1, digits = 1, type = 2 }: { name?: string; issuer?: string; key?: number[]; algorithm?: number; digits?: number; type?: number }): number[] =>
  [...bytes(1, key), ...text(2, name), ...text(3, issuer), ...number(4, algorithm), ...number(5, digits), ...number(6, type)];
export const exported = (codes: number[][], { size = 1, index = 0, batch = 5 } = {}): string =>
  `otpauth-migration://offline?data=${encodeURIComponent(btoa(String.fromCharCode(...codes.flatMap(c => bytes(1, c)), ...number(2, 1), ...number(3, size), ...number(4, index), ...number(5, batch))))}`;
