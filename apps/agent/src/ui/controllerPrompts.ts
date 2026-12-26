// The prompt library in the view (core/promptLibrary.ts): open it, keep, change, copy and delete prompts, bring some in from a file,
// and use one. Using a prompt puts its words in the message box; one with blanks shows its form first (prompts/FillIn.tsx).
// Nothing here sends anything unless the person pressed Send in that form. docs/design/agent-prompts.md
import {
  PROMPT_LIMITS, blanksIn, byUse, draftProblem, draftTemplate, newPrompts, ownPrompts, promptsFile, readMarks, readPromptsFile, readyPrompts, titleFrom, withMark,
  type LibraryPrompt, type PromptDraft, type PromptMark, type PromptMarks,
} from "../core/promptLibrary";
import type { PromptTemplate } from "../core/types";
import type { UiState } from "./uiState";

/** How often and when each prompt was used, and which are favourites (this app's storage for the person, beside the prompts). */
export const PROMPT_MARKS_KEY = "ui:promptMarks";
const FILE_BYTES = 4_000_000;

/** The library while it is open. `edit`: the prompt being written or changed, in place of the list. */
export interface PromptLibraryState {
  /** Counted, so that asking for it again while it is open is heard. */
  n: number;
  edit?: PromptDraft & { isNew: boolean };
  /** Opened only to write one down ("Edit saved prompt"): saving or leaving closes the library. */
  only?: boolean;
}
/** The form of a prompt with blanks. `start`: what was typed after its name, for its first blank. */
export interface PromptFillState { n: number; prompt: LibraryPrompt; start?: string }

export interface PromptHost {
  readonly kv: { get<T>(key: string): Promise<T | null | undefined>; set(key: string, value: unknown): Promise<unknown> };
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  newId(): string;
  now(): number;
  /** Changes the stored list of prompts, read afresh, and shows the result (`Controller.changePrompts`). */
  change(edit: (list: PromptTemplate[]) => PromptTemplate[]): Promise<void>;
  /** Reads the prompts again: another window may have changed them. */
  reload(): Promise<void>;
  /** The names "/" gives to what is not a saved prompt. */
  takenNames(): string[];
  /** Back to the chat from one of the Agent's pages, where the message box is. */
  toChat(): void;
}

export class PromptActions {
  private loaded?: Promise<void>;
  private count = 0;
  private work: Promise<unknown> = Promise.resolve();

  constructor(private readonly host: PromptHost) {}

  /** The marks, read once. The prompts themselves come with the "/" list. */
  load(): Promise<void> {
    this.loaded ??= Promise.resolve(this.host.kv.get<unknown>(PROMPT_MARKS_KEY)).then((v) => {
      if (!this.host.isDisposed()) this.host.set({ promptMarks: readMarks(v) });
    }, () => { this.loaded = undefined; });
    return this.loaded;
  }

  own(): LibraryPrompt[] { const s = this.host.getState(); return ownPrompts(s.templates, s.promptMarks); }
  ready(): LibraryPrompt[] { return readyPrompts(this.host.getState().promptMarks); }
  find(id: string): LibraryPrompt | undefined { return this.own().find((p) => p.id === id) ?? this.ready().find((p) => p.id === id); }

  // ---------------------------------------------------------------- the window

  async open(): Promise<void> {
    this.host.set({ promptLibrary: { n: ++this.count } });
    await Promise.all([this.load(), this.host.reload().catch(() => undefined)]);
  }
  close(): void { this.host.set({ promptLibrary: undefined }); }

  private show(edit: PromptLibraryState["edit"], only?: boolean): void {
    const now = this.host.getState().promptLibrary;
    this.host.set({ promptLibrary: { n: now?.n ?? ++this.count, ...(edit ? { edit } : {}), ...((only ?? now?.only) && edit ? { only: true } : {}) } });
  }
  startNew(o: { words?: string; folder?: string } = {}): void {
    void this.load();
    this.show({ isNew: true, title: o.words ? titleFrom(o.words) : "", words: o.words ?? "", folder: o.folder ?? "", blanks: [] }, !this.host.getState().promptLibrary);
  }
  /** Change one of the person's own. One that comes with Mini is opened as a copy. */
  edit(id: string): void {
    const p = this.find(id);
    if (!p) return;
    void this.load();
    this.show({ ...(p.ready ? {} : { id: p.id, name: p.name }), isNew: !!p.ready, title: p.title, words: p.words, folder: p.folder, blanks: p.blanks, fav: p.fav }, !this.host.getState().promptLibrary);
  }
  cancelEdit(): void {
    if (this.host.getState().promptLibrary?.only) this.close(); else this.show(undefined);
  }

  // ---------------------------------------------------------------- the list

  private names(except?: string): string[] {
    return [...this.host.takenNames(), ...this.host.getState().templates.filter((t) => t.id !== except).map((t) => t.name)];
  }
  /** What stops this draft from being kept, if anything. */
  problem(d: PromptDraft) { return draftProblem(d, this.names(d.id)); }

  /** Keep a draft. Resolves to its id. Refuses in a sentence for the person. */
  async save(d: PromptDraft): Promise<string> {
    const wrong = this.problem(d);
    if (wrong) throw new Error(wrong.text);
    const now = this.host.now(), made = draftTemplate(d, this.names(d.id), now), id = d.id ?? this.host.newId();
    await this.change((list) => {
      const was = list.find((t) => t.id === id);
      if (was) return list.map((t) => (t === was ? { ...withoutLibrary(was), ...made } : t));
      if (list.length >= PROMPT_LIMITS.count) throw new Error(`You can keep ${PROMPT_LIMITS.count} prompts. Delete one first.`);
      return [{ ...made, id, createdAt: now }, ...list];
    });
    if (d.fav !== undefined) await this.favourite(id, d.fav);
    return id;
  }

  /** A copy right after the one it was made from, the person's own also when that one comes with Mini. Resolves to its id. */
  async copy(id: string): Promise<string> {
    const p = this.find(id);
    if (!p) throw new Error("That prompt is no longer here.");
    const newId = this.host.newId(), now = this.host.now();
    const title = p.ready ? p.title : `${p.title.slice(0, PROMPT_LIMITS.title - 5)} copy`;
    const made = { ...draftTemplate({ title, words: p.words, folder: p.folder, blanks: p.blanks }, this.names(), now), id: newId, createdAt: now };
    await this.change((list) => {
      if (list.length >= PROMPT_LIMITS.count) throw new Error(`You can keep ${PROMPT_LIMITS.count} prompts. Delete one first.`);
      const at = list.findIndex((t) => t.id === id);
      return at < 0 ? [made, ...list] : [...list.slice(0, at + 1), made, ...list.slice(at + 1)];
    });
    return newId;
  }

  /** Delete some. Resolves to what puts them back as they were, each in its place. */
  async remove(ids: readonly string[]): Promise<() => Promise<void>> {
    let was: PromptTemplate[] = [];
    await this.change((list) => { was = list; return list.filter((t) => !ids.includes(t.id)); });
    const gone = was.filter((t) => ids.includes(t.id));
    return () => this.change((list) => {
      const next = [...list];
      for (const t of gone) {
        if (next.some((x) => x.id === t.id)) continue;
        const name = next.some((x) => x.name === t.name) ? `${t.name.slice(0, 34)}-back` : t.name;
        // Before the first of those that came after it and are still here; else last.
        const after = was.slice(was.indexOf(t) + 1).find((x) => next.some((y) => y.id === x.id)), at = after ? next.findIndex((x) => x.id === after.id) : next.length;
        next.splice(at, 0, { ...t, name });
      }
      return next;
    });
  }

  /** Bring in the prompts of some files. The ones that are here already are left out. Resolves to how it went, with the way back. */
  async bring(files: readonly File[]): Promise<{ added: number; known: number; undo: () => Promise<void> }> {
    const found = [];
    for (const f of files) {
      if (f.size > FILE_BYTES) throw new Error(`${f.name} is too large to be a file of prompts.`);
      found.push(...readPromptsFile(f.name, await f.text()));
    }
    const { fresh, known } = newPrompts(found, this.own());
    const names = this.names(), now = this.host.now(), made: PromptTemplate[] = [], favourites: string[] = [];
    for (const p of fresh) {
      const free = p.name && !names.some((n) => n.toLowerCase() === p.name) ? { name: p.name } : {};
      const t = { ...draftTemplate({ title: p.title, words: p.words, folder: p.folder, blanks: p.blanks, ...free }, names, now), id: this.host.newId(), createdAt: now };
      names.push(t.name);
      made.push(t);
      if (p.fav) favourites.push(t.id);
    }
    if (made.length) {
      await this.change((list) => {
        const room = PROMPT_LIMITS.count - list.length;
        if (made.length > room) throw new Error(room > 0 ? `There is room for ${room} more prompts, and this has ${made.length}. Delete some first.` : `You can keep ${PROMPT_LIMITS.count} prompts. Delete some first.`);
        return [...made, ...list];
      });
      if (favourites.length) await this.marks((m) => favourites.reduce((all, id) => withMark(all, id, (x) => ({ ...x, fav: true })), m));
    }
    return { added: made.length, known, undo: async () => { await this.remove(made.map((t) => t.id)); } };
  }

  /** All of the person's prompts, or one, as a file's text. */
  file(id?: string): string { return promptsFile(id === undefined ? this.own() : [this.find(id)].filter((p): p is LibraryPrompt => !!p)); }

  favourite(id: string, on: boolean): Promise<void> {
    return this.marks((m) => withMark(m, id, ({ fav: _was, ...rest }) => (on ? { ...rest, fav: true } : rest)));
  }

  // ---------------------------------------------------------------- using one

  /** Use a prompt: its form when it has blanks, its words in the message box when it has none. `args`: what was typed after its name. */
  use(p: LibraryPrompt, args = ""): void {
    this.host.toChat();
    if (p.blanks.length) { this.host.set({ promptLibrary: undefined, promptFill: { n: ++this.count, prompt: p, ...(args ? { start: args } : {}) } }); return; }
    this.put(p, args ? `${p.words}\n\n${args}` : p.words);
  }
  closeFill(): void { this.host.set({ promptFill: undefined }); }

  /** The words of a prompt into the message box, after what is there. `go`: they are sent at once if the box holds nothing else. */
  put(p: LibraryPrompt, words: string, go = false): void {
    this.host.set({ promptLibrary: undefined, promptFill: undefined, prefill: { text: words, n: (this.host.getState().prefill?.n ?? 0) + 1, ...(go ? { go: true } : {}) } });
    this.used(p.id);
  }
  /** Count a use, so that it leads the "/" list. Not worth a word when it can't be written. */
  used(id: string): void {
    void this.marks((m) => withMark(m, id, (x: PromptMark) => ({ ...x, at: this.host.now(), n: (x.n ?? 0) + 1 }))).catch(() => undefined);
  }

  /** The prompts for the message box: the person's own, the one used last first. */
  inUse(): LibraryPrompt[] { return byUse(this.own()); }

  // ---------------------------------------------------------------- one change at a time

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.work.catch(() => undefined).then(work);
    this.work = next;
    return next;
  }
  private change(edit: (list: PromptTemplate[]) => PromptTemplate[]): Promise<void> {
    return this.inTurn(() => this.host.change((list) => {
      const next = edit(list);
      if (next.length > list.length && JSON.stringify(next).length > PROMPT_LIMITS.bytes) throw new Error("Your prompts take all the room there is. Delete some long ones first.");
      return next;
    }));
  }
  private marks(edit: (m: PromptMarks) => PromptMarks): Promise<void> {
    return this.inTurn(async () => {
      const next = edit(readMarks(await this.host.kv.get<unknown>(PROMPT_MARKS_KEY)));
      await this.host.kv.set(PROMPT_MARKS_KEY, next);
      if (!this.host.isDisposed()) this.host.set({ promptMarks: next });
    });
  }
}

/** A stored prompt without what the editor writes anew, so that a folder or a name that was taken out is gone. */
function withoutLibrary({ folder: _f, blanks: _b, title: _t, ...rest }: PromptTemplate): PromptTemplate { return rest; }

/** Whether words still hold a blank. */
export const hasBlanks = (words: string): boolean => blanksIn(words).length > 0;
