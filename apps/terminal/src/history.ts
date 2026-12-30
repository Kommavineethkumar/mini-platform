// Command history for the terminal: pure.
// By default it lives in memory only and is gone when the view closes: a typed line can hold a secret that slipped past the
// filter, and a file of past commands outliving the session would be a leak. With the `persistHistory` setting (off unless the
// person turns it on) the same filtered list is kept in this app's own storage (storage.kv) and restored on the next start;
// lines that look like secrets are never added, and `restore` filters again so a stricter filter also cleans old entries.
// Lines come from two places (`HistoryFeed`): what was typed at a prompt, and, with shell integration, the commands the
// shell itself reports finished (the host's `pty.command`). A line typed with a leading space is never kept (the shells'
// own habit), nor is one the shell's history left out.

import { knownKeys } from "./secretCover";

export const HISTORY_LIMIT = 200;
const MAX_LINE = 2000;

const NAMES = "TOKEN|PASSWORD|PASSWD|SECRET|API_?KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIAL";
// Nothing before the name: a run of name characters there says nothing more, and made a line of such words take seconds to read.
const SECRET_ASSIGN = new RegExp(`(?:${NAMES})[A-Za-z0-9_.-]*\\s*=`, "i");
const SECRET_FLAG = /(?:^|\s)--(?:password|passwd|token|secret|api-?key)(?:[=\s]|$)/i;
const SECRET_HEADER = /\bauthorization\s*:|\bbearer\s/i;
const URL_CREDS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i;
/** A whole private key in one line: `echo '-----BEGIN … PRIVATE KEY-----…' > key.pem`. */
const PRIVATE_KEY = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY/;
const PROMPT = /\b(?:password|passphrase|passcode|pin|verification code|security code|token|secret)\b[^:\n]*:\s*$/i;
/** The same as sudo, ssh and passwd ask it in the language of the computer. */
const PROMPT_ELSEWHERE = /(?:passwort|kennwort|passphrase|mot de passe|phrase secrète|contraseña|contrasenya|frase de contraseña|senha|palavra-passe|parola|wachtwoord|lösenord|løsenord|passord|adgangskode|salasana|hasło|heslo|jelszó|пароль|κωδικ|şifre|סיסמ|كلمة (?:ال)?(?:سر|مرور)|पासवर्ड|รหัสผ่าน|mật khẩu|kata sandi|密码|密碼|口令|パスワード|パスフレーズ|암호|비밀번호)[^:：\n]*[:：]\s*$/i;
/** A password these take without a name for it. One that a variable holds is not in the line. */
const OF_COMMAND = /\bcurl\b.*?\s(?:-u|--user)[\s=]\s?["']?[^\s:"'$]{1,200}:(?!["']?\$)[^\s"']|\b(?:mysql|mysqldump|mysqladmin|mariadb)\b.*?\s-p["']?[^\s"'$]|\bsshpass\s+-p\s?["']?[^\s"'$]|\b(?:docker|podman|nerdctl|buildah|skopeo|helm|oc|az)\b.*?\slogin\s(?:.*?\s)?-p[\s=]?["']?[^\s"'$]|\bredis-cli\b.*?\s-a\s?["']?[^\s"'$]|(?:^|\s)--?pass(?:phrase)?(?:=|\s+)(?!["']?\$)[^\s-]/;

/** fish says it without an equals sign, and so does setx: `set -gx API_KEY …`. */
const SECRET_SET = new RegExp(`(?:^|[\\s;])setx?\\s+(?:-\\S+\\s+)*\\w*(?:${NAMES})\\w*\\s+["']?[^\\s"'$(=]`, "i");

/** Cookie: and X-Api-Key:, given to curl and its like. */
const SECRET_NAMED_HEADER = /\s(?:-H|--header)[\s=]{0,3}["']?[\w-]{0,60}(?:cookie|token|secret|password|api-?key)[\w-]{0,60}\s?:\s?(?!\$)[^\s"']/i;

/** The line says itself that it carries a secret (assignment, flag, auth header, URL credentials). Such a command is not in the terminal's own list either. */
export const saysSecret = (line: string): boolean => SECRET_ASSIGN.test(line) || SECRET_FLAG.test(line) || SECRET_HEADER.test(line) || URL_CREDS.test(line);

/** True when the line looks like it carries a secret: it says so, or it holds a password that a command takes bare, or a key known by its first letters. Never kept on disk, or handed on. */
export function isSecretLine(line: string): boolean {
  return saysSecret(line) || SECRET_NAMED_HEADER.test(line) || OF_COMMAND.test(line) || SECRET_SET.test(line) || PRIVATE_KEY.test(line) || knownKeys(line).length > 0;
}

/** True when the line looks like an echo-off prompt ("Password:", "Enter passphrase for key:"): what is typed next is not history. */
export function isSecretPrompt(line: string): boolean {
  const asked = line.trim();
  return PROMPT.test(asked) || PROMPT_ELSEWHERE.test(asked);
}

/** Recent commands, newest first, without secrets or duplicates. */
export class CommandHistory {
  private items: string[] = []; // oldest → newest
  /** Taken out by the person: what is stored may still have them, from before or from another Terminal. */
  private readonly out = new Set<string>();
  /** Run since the list was stored last, in order. */
  private added = new Set<string>();

  /** Keep a line (trimmed); false when it was left out (empty, too long, several lines, looks like a secret). */
  add(line: string): boolean {
    const t = line.trim();
    if (!t || t.length > MAX_LINE || /[\r\n]/.test(t) || isSecretLine(t)) return false;
    const i = this.items.indexOf(t);
    if (i >= 0) this.items.splice(i, 1);
    this.items.push(t);
    if (this.items.length > HISTORY_LIMIT) this.items.splice(0, this.items.length - HISTORY_LIMIT);
    this.out.delete(t);
    this.added.delete(t); this.added.add(t);
    return true;
  }

  /** Take a line out. The shell's own history is not touched. */
  remove(line: string): boolean {
    const i = this.items.indexOf(line);
    if (i >= 0) { this.items.splice(i, 1); this.out.add(line); this.added.delete(line); }
    return i >= 0;
  }

  list(): string[] { return [...this.items].reverse(); }
  /** The line is kept: what is noted beside it (desk/ran.ts) goes when it goes. */
  has(line: string): boolean { return this.items.includes(line); }

  search(query: string): string[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return this.list().filter((l) => { const x = l.toLowerCase(); return terms.every((t) => x.includes(t)); });
  }

  clear(): void { this.items = []; this.added.clear(); }

  /**
   * The stored list as it is now, with what was run here since on top. A line that was stored and is no more was taken out in another
   * Terminal, or is too old.
   */
  merge(stored: unknown): void {
    const mine = this.items.filter((l) => this.added.has(l));
    this.items = [];
    if (Array.isArray(stored)) for (const l of stored.slice(-HISTORY_LIMIT)) if (typeof l === "string" && !this.out.has(l.trim())) this.add(l);
    for (const l of mine) this.add(l);
    this.added = new Set(mine);
  }
  /** The list to store; from here on it counts as stored, until `back` says that it was not. */
  store(): { lines: string[]; back(): void } {
    const had = this.added;
    this.added = new Set();
    return { lines: this.toJSON(), back: () => { this.added = new Set([...had, ...this.added]); } };
  }
  /** Nothing of it is stored any more. */
  unstored(): void { this.added = new Set(this.items); }

  /** Oldest first, for storage. */
  toJSON(): string[] { return [...this.items]; }

  /** Merge stored lines (oldest first) under what is already here; each goes through `add`'s filters again. */
  restore(stored: unknown): void {
    if (!Array.isArray(stored)) return;
    const now = this.items;
    this.items = [];
    for (const l of stored.slice(-HISTORY_LIMIT)) if (typeof l === "string" && !this.out.has(l.trim())) this.add(l);
    for (const l of now) this.add(l);
  }
}

/** The storage.kv key of the kept history. */
export const HISTORY_KEY = "history/v1";

/**
 * Where the history's lines come from. A session whose shell reports its commands (shell integration, `pty.command`) is
 * trusted for what is run at its prompt: the shell knows the line after Tab completion or arrow-key edits, and says when
 * its own history left a line out. Lines typed at that prompt are then not taken from the keystrokes too; lines typed
 * inside a program it runs (ssh, a REPL) still are, as in a session without integration.
 */
export class HistoryFeed {
  private readonly reporting = new Set<string>();
  constructor(private readonly history: CommandHistory) {}

  /** A line typed and submitted in session `id`; `atPrompt` when that session's shell was at its prompt (not running a command). */
  typed(line: string, id: string, atPrompt: boolean): boolean {
    if (atPrompt && this.reporting.has(id)) return false;
    if (/^\s/.test(line)) return false; // a leading space: the person asked for it not to be kept
    return this.history.add(line);
  }

  /** The host's `pty.command {id, command}`: a finished command, `command` null when the shell's history left it out. */
  finished(id: string, command: unknown): boolean {
    this.reporting.add(id);
    return typeof command === "string" && this.history.add(command);
  }

  /** The session is gone from this view. */
  forget(id: string): void { this.reporting.delete(id); }
}
