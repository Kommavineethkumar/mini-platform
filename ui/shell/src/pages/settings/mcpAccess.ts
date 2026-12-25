// The access a service asks for when a person signs in to it, in plain words. Services name each kind of access in their own
// short code (`issues:write`), so the words are Mini's reading of it and the code stays beside them. Pure.

const WHOLE: Record<string, string> = {
  offline_access: "Stay signed in until you sign out",
  openid: "Know which account is yours",
  profile: "See your name and picture",
  email: "See your email address",
  read: "Read what you have there",
  write: "Make changes there",
  admin: "Manage everything there",
};
const VERB: Record<string, string> = {
  read: "Read", readonly: "Read", view: "Read", list: "Read", write: "Change", edit: "Change", update: "Change", modify: "Change", readwrite: "Read and change",
  create: "Add", send: "Send", delete: "Delete", admin: "Manage", manage: "Manage",
};

/** "issues:write" → "Change issues". A code that says nothing Mini can read comes back as it is, with spaces. */
export function accessWords(code: string): string {
  const whole = WHOLE[code.toLowerCase()];
  if (whole) return whole;
  // Some are written as an address: only its end says anything.
  const parts = (code.split("/").filter(Boolean).pop() ?? code).split(/[:.]/).filter(Boolean);
  const plain = (s: string) => s.replace(/[_-]+/g, " ");
  const at = parts.length > 1 ? [parts.length - 1, 0].find((i) => VERB[parts[i]!.toLowerCase()]) : undefined;
  if (at === undefined) return plain(parts.join(" ")) || code;
  return `${VERB[parts[at]!.toLowerCase()]} ${plain(parts.filter((_, i) => i !== at).join(" "))}`;
}

/** ". Access given: Read issues, Change issues", after "Signed in at …". Empty when the service did not say. */
export const accessLine = (codes: readonly string[]): string => (codes.length ? `. Access given: ${codes.map(accessWords).join(", ")}.` : ".");

/** Places where anyone gets a name of their own, so the name before it is whose it is. Only the common ones: this decides a sentence, no access. */
const SHARED = /(^|\.)((com?|org|net|gov|edu|ac)\.[a-z]{2}|github\.io|web\.app|firebaseapp\.com|pages\.dev|workers\.dev|vercel\.app|netlify\.app|run\.app|azurewebsites\.net|herokuapp\.com)$/;
/** Whether two hosts belong to the same site as people see it: `mcp.linear.app` and `linear.app`. */
export function sameSite(a: string, b: string): boolean {
  const site = (h: string) => { const host = h.toLowerCase().replace(/:\d+$/, ""); return /^[\d.]+$|^\[/.test(host) ? host : host.split(".").slice(SHARED.test(host) ? -3 : -2).join("."); };
  return site(a) === site(b);
}
