import { classifyActionRisk } from "./permissions";
import type { ActionInfo } from "./types";

/** JSON with object keys sorted: the host stores JSON without key order (serde_json), so compare values with this. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function hash(value: unknown): string {
  const text = stableStringify(value);
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) h = BigInt.asUintN(64, (h ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
  return h.toString(16);
}

export interface StallOptions {
  windowSize?: number;
  repetitions?: number;
}

/** Pure, bounded detector for successful calls that repeat without an observed state change. */
export class StallDetector {
  private window: { call: string; result: string; fingerprint: string }[] = [];
  /** Last result per call, kept across `clearRepeats`, so a changed result after a warning still counts as progress. */
  private lastResult = new Map<string, string>();
  private latestRead?: string;
  private consecutive = 0;
  private inheritedPoll?: "pending" | "warned";
  private readonly windowSize: number;
  private readonly repetitions: number;
  /** How many times a write or a changed result cleared the window: real progress since some earlier point. */
  stateChanges = 0;

  constructor(options: StallOptions = {}) {
    this.repetitions = Math.max(2, Math.floor(options.repetitions ?? 3));
    this.windowSize = Math.max(this.repetitions * 3, Math.floor(options.windowSize ?? 12));
  }

  noteToolCall(action: string, input: unknown, result: unknown, info?: Pick<ActionInfo, "sideEffect">): boolean {
    const name = action.trim().replace(/__/g, ".").toLowerCase();
    if (classifyActionRisk(name, info, input) !== "read") {
      this.stateChanges++;
      this.reset();
      return false;
    }
    const call = `${name}\u0000${stableStringify(input)}`;
    const resultHash = hash(result);
    const previous = this.lastResult.get(call);
    const read = `${call}\u0000${resultHash}`;
    if ((previous !== undefined && previous !== resultHash) || (this.inheritedPoll && this.latestRead !== read)) {
      this.stateChanges++;
      this.reset();
    }
    this.consecutive = this.latestRead === read ? this.consecutive + 1 : 1;
    this.latestRead = read;
    this.lastResult.set(call, resultHash);
    if (this.lastResult.size > this.windowSize * 4) this.lastResult.delete(this.lastResult.keys().next().value!);
    this.window.push({ call, result: resultHash, fingerprint: read });
    if (this.window.length > this.windowSize) this.window.shift();
    return this.isStalled();
  }

  /** A child already warned about an exact repeat can return this opaque action/result pair. */
  get repeatedRead(): string | undefined {
    return this.consecutive >= this.repetitions ? hash(this.latestRead) : undefined;
  }

  /** Both runs have repeatedly seen the same state. Warn the caller before its next poll. */
  inheritPoll(read: string): boolean {
    if (this.consecutive < 2 || hash(this.latestRead) !== read) return false;
    this.inheritedPoll = "pending";
    return true;
  }

  isStalled(): boolean {
    if (this.inheritedPoll) return this.inheritedPoll === "pending" || this.window.length > 0;
    const counts = new Map<string, number>();
    for (const { fingerprint } of this.window) {
      const count = (counts.get(fingerprint) ?? 0) + 1;
      if (count >= this.repetitions) return true;
      counts.set(fingerprint, count);
    }
    for (const period of [2, 3]) {
      const tail = this.window.slice(-period * 3);
      if (tail.length === period * 3 && tail.every((entry, i) => entry.fingerprint === tail[i % period].fingerprint)) return true;
    }
    return false;
  }

  /** Forget the repeats seen so far (after a warning), keeping what each call last returned. */
  clearRepeats(): void {
    if (this.inheritedPoll) this.inheritedPoll = "warned";
    this.window = [];
  }

  reset(): void {
    this.window = [];
    this.lastResult.clear();
    this.latestRead = undefined;
    this.consecutive = 0;
    this.inheritedPoll = undefined;
  }
}
