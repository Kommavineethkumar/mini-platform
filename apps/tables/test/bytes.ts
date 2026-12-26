export const strToU8 = (s: string): Uint8Array => new TextEncoder().encode(s);
export const strFromU8 = (b: Uint8Array): string => new TextDecoder().decode(b);
