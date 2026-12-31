// Keys that look like they hold a secret. Values under these keys are never shown or exported.
export const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|otp|totp|private[-_]?key|credential|^(?:proxy-)?authorization$|^(?:set-)?cookie$/i;

export function redactSecrets<T>(value: T, depth = 0): T {
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((x) => redactSecrets(x, depth + 1)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_KEY.test(k) && v !== null && v !== undefined && v !== "" ? "[hidden]" : redactSecrets(v, depth + 1);
  }
  return out as T;
}
