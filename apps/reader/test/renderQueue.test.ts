import { describe, it, expect } from 'vitest';
import {
  RenderQueue,
  THUMB_PRIORITY,
  MAX_CANVAS_PIXELS,
  MAX_DPR,
  LIVE_PAGES,
  outputScale,
  type RenderJob,
} from '../src/view/renderQueue';

interface Deferred {
  promise: Promise<void>;
  resolve(): void;
  reject(e: unknown): void;
}
function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const tick = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

interface Probe {
  job: RenderJob;
  d: Deferred;
  runs: number;
  cancels: number;
}
function probe(key: string, priority: number, log?: string[]): Probe {
  const d = deferred();
  const p: Probe = {
    d,
    runs: 0,
    cancels: 0,
    job: {
      key,
      priority,
      run: () => {
        p.runs++;
        log?.push(key);
        return d.promise;
      },
      cancel: () => {
        p.cancels++;
      },
    },
  };
  return p;
}

describe('constants', () => {
  it('exports the documented values', () => {
    expect(THUMB_PRIORITY).toBe(1000);
    expect(MAX_CANVAS_PIXELS).toBe(16_777_216);
    expect(MAX_DPR).toBe(3);
    expect(LIVE_PAGES).toBe(12);
  });
});

describe('RenderQueue ordering and concurrency', () => {
  it('runs the lowest priority number first', async () => {
    const log: string[] = [];
    const q = new RenderQueue(1);
    const a = probe('a', 5, log);
    const b = probe('b', 1, log);
    const c = probe('c', 3, log);
    q.request(a.job);
    q.request(b.job);
    q.request(c.job);
    await tick();
    expect(log).toEqual(['b']);
    b.d.resolve();
    await tick();
    c.d.resolve();
    await tick();
    a.d.resolve();
    await q.idle();
    expect(log).toEqual(['b', 'c', 'a']);
  });

  it('runs equal priorities in request order', async () => {
    const log: string[] = [];
    const q = new RenderQueue(1);
    const ps = ['a', 'b', 'c', 'd'].map((k) => probe(k, 2, log));
    ps.forEach((p) => q.request(p.job));
    for (const p of ps) {
      await tick();
      p.d.resolve();
    }
    await q.idle();
    expect(log).toEqual(['a', 'b', 'c', 'd']);
  });

  it('never has more than 2 active by default', async () => {
    const q = new RenderQueue();
    const ps = [1, 2, 3, 4, 5].map((n) => probe(`p${n}`, n));
    ps.forEach((p) => q.request(p.job));
    await tick();
    expect(q.active).toBe(2);
    expect(q.pending).toBe(3);
    ps[0].d.resolve();
    await tick();
    expect(q.active).toBe(2);
    expect(q.pending).toBe(2);
    ps.forEach((p) => p.d.resolve());
    await q.idle();
    expect(q.active).toBe(0);
    expect(q.pending).toBe(0);
  });

  it('treats a bad concurrency as 1', async () => {
    for (const n of [0, -3, NaN, Infinity]) {
      const q = new RenderQueue(n);
      const a = probe('a', 1);
      const b = probe('b', 2);
      q.request(a.job);
      q.request(b.job);
      await tick();
      expect(q.active).toBe(1);
      a.d.resolve();
      b.d.resolve();
      await q.idle();
    }
  });

  it('a re-request with the same key and a new priority reorders it', async () => {
    const log: string[] = [];
    const q = new RenderQueue(1);
    const blocker = probe('blocker', 0, log);
    const a = probe('a', 5, log);
    const b = probe('b', 6, log);
    q.request(blocker.job);
    await tick();
    q.request(a.job);
    q.request(b.job);
    const b2 = probe('b', 1, log);
    q.request(b2.job);
    expect(q.pending).toBe(2);
    blocker.d.resolve();
    await tick();
    b2.d.resolve();
    await tick();
    a.d.resolve();
    await q.idle();
    expect(log).toEqual(['blocker', 'b', 'a']);
    expect(b.runs).toBe(0);
  });

  it('a replaced pending job with the same priority keeps its place', async () => {
    const log: string[] = [];
    const q = new RenderQueue(1);
    const blocker = probe('blocker', 0, log);
    const a = probe('a', 2, log);
    const b = probe('b', 2, log);
    q.request(blocker.job);
    q.request(a.job);
    q.request(b.job);
    const a2 = probe('a', 2, log);
    q.request(a2.job);
    blocker.d.resolve();
    await tick();
    a2.d.resolve();
    await tick();
    b.d.resolve();
    await q.idle();
    expect(log).toEqual(['blocker', 'a', 'b']);
    expect(a.runs).toBe(0);
    expect(a2.runs).toBe(1);
  });

  it('ignores a request for a key that is running', async () => {
    const q = new RenderQueue(1);
    const a = probe('a', 1);
    const a2 = probe('a', 1);
    q.request(a.job);
    await tick();
    q.request(a2.job);
    expect(q.pending).toBe(0);
    a.d.resolve();
    await q.idle();
    expect(a2.runs).toBe(0);
  });
});

describe('RenderQueue cancel and reset', () => {
  it('cancel drops a pending job without running or cancelling it', async () => {
    const q = new RenderQueue(1);
    const a = probe('a', 1);
    const b = probe('b', 2);
    q.request(a.job);
    q.request(b.job);
    await tick();
    q.cancel('b');
    expect(q.pending).toBe(0);
    a.d.resolve();
    await q.idle();
    expect(b.runs).toBe(0);
  });

  it('cancel of a running job calls its cancel once', async () => {
    const q = new RenderQueue(1);
    const a = probe('a', 1);
    q.request(a.job);
    await tick();
    q.cancel('a');
    q.cancel('a');
    expect(a.cancels).toBe(1);
    expect(q.active).toBe(1);
    a.d.resolve();
    await q.idle();
    expect(a.cancels).toBe(1);
  });

  it('cancel of an unknown key is a no-op', () => {
    const q = new RenderQueue();
    expect(() => q.cancel('nope')).not.toThrow();
    expect(q.pending).toBe(0);
    expect(q.active).toBe(0);
  });

  it('a request after cancelling a running key is accepted and runs once a slot frees', async () => {
    const q = new RenderQueue(1);
    const a = probe('a', 1);
    const a2 = probe('a', 1);
    q.request(a.job);
    await tick();
    q.cancel('a');
    q.request(a2.job);
    expect(q.pending).toBe(1);
    expect(a2.runs).toBe(0);
    expect(q.active).toBe(1);
    a.d.resolve();
    await tick();
    expect(a2.runs).toBe(1);
    a2.d.resolve();
    await q.idle();
    expect(a2.cancels).toBe(0);
  });

  it('waits for a cancelled redraw to settle before starting the same page, without blocking another page', async () => {
    const q = new RenderQueue(2);
    const oldPage = probe('page', 1);
    const replacement = probe('page', 1);
    const otherPage = probe('other page', 2);
    q.request(oldPage.job);
    await tick();
    q.cancel('page');
    q.request(replacement.job);
    q.request(otherPage.job);
    await tick();
    expect(replacement.runs).toBe(0);
    expect(otherPage.runs).toBe(1);
    oldPage.d.resolve();
    await tick();
    expect(replacement.runs).toBe(1);
    replacement.d.resolve();
    otherPage.d.resolve();
    await q.idle();
  });

  it('after reset no pending job run is ever called', async () => {
    const q = new RenderQueue(1);
    const a = probe('a', 1);
    const b = probe('b', 2);
    const c = probe('c', 3);
    q.request(a.job);
    q.request(b.job);
    q.request(c.job);
    await tick();
    q.reset();
    expect(q.pending).toBe(0);
    a.d.resolve();
    await q.idle();
    await tick();
    expect(b.runs).toBe(0);
    expect(c.runs).toBe(0);
    expect(b.cancels).toBe(0);
    expect(c.cancels).toBe(0);
  });

  it('reset calls cancel on every running job', async () => {
    const q = new RenderQueue(2);
    const a = probe('a', 1);
    const b = probe('b', 2);
    q.request(a.job);
    q.request(b.job);
    await tick();
    q.reset();
    expect(a.cancels).toBe(1);
    expect(b.cancels).toBe(1);
    expect(q.active).toBe(2);
    q.reset();
    expect(a.cancels).toBe(1);
    a.d.resolve();
    b.d.resolve();
    await q.idle();
  });

  it('accepts new requests for the same keys after reset', async () => {
    const q = new RenderQueue(1);
    const a = probe('a', 1);
    q.request(a.job);
    await tick();
    q.reset();
    const a2 = probe('a', 1);
    q.request(a2.job);
    a.d.resolve();
    await tick();
    expect(a2.runs).toBe(1);
    a2.d.resolve();
    await q.idle();
  });
});

describe('RenderQueue failures', () => {
  it('a job that rejects does not stop the queue', async () => {
    const q = new RenderQueue(1);
    const a = probe('a', 1);
    const b = probe('b', 2);
    q.request(a.job);
    q.request(b.job);
    await tick();
    a.d.reject(new Error('boom'));
    await tick();
    expect(b.runs).toBe(1);
    b.d.resolve();
    await q.idle();
    expect(q.active).toBe(0);
  });

  it('a synchronous throw in run frees the slot and the queue carries on', async () => {
    const q = new RenderQueue(1);
    const b = probe('b', 2);
    q.request({
      key: 'a',
      priority: 1,
      run: () => {
        throw new Error('sync');
      },
    });
    q.request(b.job);
    await tick();
    expect(b.runs).toBe(1);
    b.d.resolve();
    await q.idle();
    expect(q.active).toBe(0);
  });
});

describe('RenderQueue thumbnails', () => {
  it('a second thumbnail waits while one runs, and a later main job goes first', async () => {
    const log: string[] = [];
    const q = new RenderQueue(2);
    const t1 = probe('t1', THUMB_PRIORITY, log);
    const t2 = probe('t2', THUMB_PRIORITY + 1, log);
    q.request(t1.job);
    await tick();
    q.request(t2.job);
    await tick();
    expect(q.active).toBe(1);
    expect(q.pending).toBe(1);
    const m = probe('m', 1, log);
    q.request(m.job);
    await tick();
    expect(log).toEqual(['t1', 'm']);
    expect(q.active).toBe(2);
    m.d.resolve();
    await tick();
    expect(t2.runs).toBe(0);
    t1.d.resolve();
    await tick();
    expect(t2.runs).toBe(1);
    t2.d.resolve();
    await q.idle();
  });

  it('a thumbnail does not start while a main job is pending', async () => {
    const log: string[] = [];
    const q = new RenderQueue(1);
    const m1 = probe('m1', 1, log);
    const m2 = probe('m2', 2, log);
    const t = probe('t', THUMB_PRIORITY, log);
    q.request(t.job);
    q.request(m1.job);
    q.request(m2.job);
    await tick();
    expect(log).toEqual(['m1']);
    m1.d.resolve();
    await tick();
    m2.d.resolve();
    await tick();
    expect(log).toEqual(['m1', 'm2', 't']);
    t.d.resolve();
    await q.idle();
  });

  it('main jobs can fill every slot', async () => {
    const q = new RenderQueue(3);
    const ms = [1, 2, 3].map((n) => probe(`m${n}`, n));
    ms.forEach((m) => q.request(m.job));
    await tick();
    expect(q.active).toBe(3);
    ms.forEach((m) => m.d.resolve());
    await q.idle();
  });
});

describe('RenderQueue idle', () => {
  it('resolves when already idle', async () => {
    const q = new RenderQueue();
    await expect(q.idle()).resolves.toBeUndefined();
  });

  it('resolves every waiter once pending and active reach 0', async () => {
    const q = new RenderQueue(1);
    const a = probe('a', 1);
    const b = probe('b', 2);
    q.request(a.job);
    q.request(b.job);
    let done = 0;
    const w1 = q.idle().then(() => done++);
    const w2 = q.idle().then(() => done++);
    await tick();
    a.d.resolve();
    await tick();
    expect(done).toBe(0);
    b.d.resolve();
    await Promise.all([w1, w2]);
    expect(done).toBe(2);
  });
});

describe('outputScale', () => {
  it('returns the dpr for a normal page', () => {
    expect(outputScale(800, 1035, 2)).toBe(2);
  });

  it('caps at MAX_DPR', () => {
    expect(outputScale(100, 100, 5)).toBe(MAX_DPR);
  });

  it('shrinks to fit the canvas pixel budget', () => {
    expect(outputScale(4000, 5176, 2)).toBeCloseTo(Math.sqrt(16777216 / 20704000), 6);
    expect(outputScale(4000, 5176, 2)).toBeCloseTo(0.9, 2);
  });

  it('returns min(dpr, MAX_DPR) for a zero or invalid area', () => {
    expect(outputScale(0, 0, 2)).toBe(2);
    expect(outputScale(0, 500, 5)).toBe(MAX_DPR);
    expect(outputScale(NaN, 500, 2)).toBe(2);
    expect(outputScale(-10, 500, 2)).toBe(2);
  });

  it('uses 1 for a zero, negative or non-finite dpr', () => {
    expect(outputScale(800, 1000, 0)).toBe(1);
    expect(outputScale(800, 1000, NaN)).toBe(1);
    expect(outputScale(800, 1000, -2)).toBe(1);
    expect(outputScale(0, 0, 0)).toBe(1);
    expect(outputScale(800, 1000, Infinity)).toBe(1);
  });
});
