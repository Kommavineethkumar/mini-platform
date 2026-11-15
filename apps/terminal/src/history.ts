// Command history for the terminal: pure, in memory only.
// It is never persisted (no settings, no storage): a typed line can hold a secret that slipped past the filter,
// and a file of past commands outliving the session would be a leak. It is gone when the view closes.

export const HISTORY_LIMIT = 200;
const MAX_LINE = 2000;

const NAMES = "TOKEN|PASSWORD|PASSWD|SECRET|API_?KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIAL";
const SECRET_ASSIGN = new RegExp(`[A-Za-z0-9_.-]*(?:${NAMES})[A-Za-z0-9_.-]*\\s*=`, "i");
const SECRET_FLAG = /(?:^|\s)--(?:password|passwd|token|secret|api-?key)(?:[=\s]|$)/i;
const SECRET_HEADER = /\bauthorization\s*:|\bbearer\s/i;
const URL_CREDS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i;
const PROMPT = /\b(?:password|passphrase|passcode|pin|verification code|security code|token|secret)\b[^:\n]*:\s*$/i;

/** True when the line looks like it carries a secret (assignment, flag, auth header, URL credentials). */
export function isSecretLine(line: string): boolean {
  return SECRET_ASSIGN.test(line) || SECRET_FLAG.test(line) || SECRET_HEADER.test(line) || URL_CREDS.test(line);
}

/** True when the line looks like an echo-off prompt ("Password:", "Enter passphrase for key:"): what is typed next is not history. */
export function isSecretPrompt(line: string): boolean {
  return PROMPT.test(line.trim());
}

/** Recent commands, newest first, without secrets or duplicates. */
export class CommandHistory {
  private items: string[] = []; // oldest → newest

  add(line: string): void {
    const t = line.trim();
    if (!t || t.length > MAX_LINE || /[\r\n]/.test(t) || isSecretLine(t)) return;
    const i = this.items.indexOf(t);
    if (i >= 0) this.items.splice(i, 1);
    this.items.push(t);
    if (this.items.length > HISTORY_LIMIT) this.items.splice(0, this.items.length - HISTORY_LIMIT);
  }

  list(): string[] { return [...this.items].reverse(); }

  search(query: string): string[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return this.list().filter((l) => { const x = l.toLowerCase(); return terms.every((t) => x.includes(t)); });
  }

  clear(): void { this.items = []; }
}
