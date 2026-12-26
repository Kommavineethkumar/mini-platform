// Mini's schedule and notices, as far as the reminder uses them.
export interface FakeEntry { id: string; action: string; enabled: boolean; tzOffsetMinutes: number; spec: { kind: "daily"; at: string }; label?: string }
export function fakeSchedule() {
  const entries = new Map<string, FakeEntry>(), told: { text: string; action?: string; view?: unknown; deliver?: boolean }[] = [];
  let sets = 0;
  /** Mini's Do Not Disturb. */
  const dnd = { on: false, until: null as number | null };
  return {
    entries, told, dnd, get sets() { return sets; },
    caps: {
      schedule: (op: string, a: { id: string; action: string; daily: string; tzOffsetMinutes: number; label?: string }) => {
        if (op === "list") return { schedules: [...entries.values()] };
        if (op === "remove") return { removed: entries.delete(a.id) };
        sets++;
        entries.set(a.id, { id: a.id, action: a.action, enabled: true, tzOffsetMinutes: a.tzOffsetMinutes, spec: { kind: "daily", at: a.daily }, label: a.label });
        return { schedule: entries.get(a.id) };
      },
      notify: (op: string, a: { text: string }) => { if (op === "dnd") return dnd; told.push(a); return { ok: true }; },
    },
  };
}
