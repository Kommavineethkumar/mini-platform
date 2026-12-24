// Text that reads as a secret (a key, a token, "password: …"). A leaf, so the first screen's lines (askWords.ts) can leave such a
// title out without loading the approval card's model (trustModel.ts), which uses the same rule.
const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:pass(?:word|code)?|pin|otp|2fa|secret|token|api[ _-]?key)\b\s*[:=]/i;
export const looksLikeSecret = (text: string): boolean => SECRET_RE.test(text);
