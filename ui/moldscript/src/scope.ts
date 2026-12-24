interface Binding { v: unknown; isConst: boolean }

export class Scope {
  readonly vars = new Map<string, Binding>();
  constructor(readonly parent: Scope | null, readonly isFn = false) {}
  find(name: string): Binding | undefined {
    for (let s: Scope | null = this; s; s = s.parent) { const b = s.vars.get(name); if (b) return b; }
    return undefined;
  }
  declare(name: string, v: unknown, isConst = false): void { this.vars.set(name, { v, isConst }); }
  fnScope(): Scope { let s: Scope = this; while (!s.isFn && s.parent) s = s.parent; return s; }
}
