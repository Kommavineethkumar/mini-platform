// Unit tests for assets/automation/page-share.js against hand-made fakes of MediaDevices and MediaStreamTrack.
//   node --test assets/automation/test/
// The tracker reports `{sharing: bool}` while a screen-share video track is live, and only when that changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(here, '..', 'page-share.js'), 'utf8');
const install = new Function(`return (${SRC.trim().replace(/;\s*$/, '')})`)();

class Track {
  constructor(kind = 'video') {
    this.kind = kind;
    this.readyState = 'live';
    this.listeners = new Map();
  }
  addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) || []), fn]); }
  stop() { this.readyState = 'ended'; }
  clone() { return new Track(this.kind); }
  /** What the platform does when the user presses "Stop sharing": no `stop` call, an `ended` event. */
  end() {
    this.readyState = 'ended';
    for (const fn of this.listeners.get('ended') || []) fn({ type: 'ended' });
  }
}
class Stream {
  constructor(tracks) { this.tracks = tracks; }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === 'video'); }
  clone() { return new Stream(this.tracks.map((t) => t.clone())); }
}

/** A window-like object with fake timers; `tick(ms)` runs the intervals that fall due. */
function page({ outcome = () => Promise.resolve(new Stream([new Track()])), noGetDisplayMedia = false } = {}) {
  const calls = [];
  const intervals = new Map();
  let nextTimer = 1;
  class MediaDevices {}
  if (!noGetDisplayMedia) MediaDevices.prototype.getDisplayMedia = function (...args) { calls.push({ self: this, args }); return outcome(); };
  const g = {
    MediaDevices,
    MediaStream: Stream,
    MediaStreamTrack: Track,
    setInterval(fn, ms) { const id = nextTimer++; intervals.set(id, { fn, ms }); return id; },
    clearInterval(id) { intervals.delete(id); },
  };
  const sent = [];
  install(g, (p) => sent.push(p));
  return {
    g, sent, calls, intervals,
    share: (...a) => new MediaDevices().getDisplayMedia(...a),
    tick() { for (const { fn } of [...intervals.values()]) fn(); },
  };
}
const flush = () => new Promise((r) => setImmediate(r));

test('passes a display stream through unchanged and reports sharing once', async () => {
  const stream = new Stream([new Track()]);
  const p = page({ outcome: () => Promise.resolve(stream) });
  const out = await p.share({ video: true });
  assert.equal(out, stream);
  assert.deepEqual(p.sent, [{ sharing: true }]);
});

test('calls the real function with the same this and arguments', async () => {
  const p = page();
  const dm = new p.g.MediaDevices();
  const opts = { video: true };
  await dm.getDisplayMedia(opts);
  assert.equal(p.calls[0].self, dm);
  assert.equal(p.calls[0].args[0], opts);
});

test('a rejected request reports nothing and rethrows the same error', async () => {
  const err = new Error('NotAllowedError');
  const p = page({ outcome: () => Promise.reject(err) });
  await assert.rejects(p.share({ video: true }), (e) => e === err);
  assert.deepEqual(p.sent, []);
  assert.equal(p.intervals.size, 0);
});

test('a stream with no video track reports nothing', async () => {
  const p = page({ outcome: () => Promise.resolve(new Stream([new Track('audio')])) });
  await p.share({ audio: true });
  assert.deepEqual(p.sent, []);
});

test('the end of the last live video track reports not sharing', async () => {
  const track = new Track();
  const p = page({ outcome: () => Promise.resolve(new Stream([track])) });
  await p.share({ video: true });
  track.end();
  assert.deepEqual(p.sent, [{ sharing: true }, { sharing: false }]);
  assert.equal(p.intervals.size, 0);
});

test('a script calling track.stop() with no ended event reports not sharing', async () => {
  const track = new Track();
  const p = page({ outcome: () => Promise.resolve(new Stream([track])) });
  await p.share({ video: true });
  track.stop();
  assert.deepEqual(p.sent, [{ sharing: true }, { sharing: false }]);
});

test('a clone keeps the share alive after the original stops', async () => {
  const track = new Track();
  const p = page({ outcome: () => Promise.resolve(new Stream([track])) });
  await p.share({ video: true });
  const copy = track.clone();
  track.stop();
  assert.deepEqual(p.sent, [{ sharing: true }]);
  copy.stop();
  assert.deepEqual(p.sent, [{ sharing: true }, { sharing: false }]);
});

test('a cloned stream keeps the share alive too', async () => {
  const track = new Track();
  const stream = new Stream([track]);
  const p = page({ outcome: () => Promise.resolve(stream) });
  await p.share({ video: true });
  const copy = stream.clone();
  track.stop();
  assert.deepEqual(p.sent, [{ sharing: true }]);
  copy.tracks[0].stop();
  assert.deepEqual(p.sent, [{ sharing: true }, { sharing: false }]);
});

test('two streams report not sharing only after both end', async () => {
  const a = new Track();
  const b = new Track();
  const queue = [new Stream([a]), new Stream([b])];
  const p = page({ outcome: () => Promise.resolve(queue.shift()) });
  await p.share({ video: true });
  await p.share({ video: true });
  assert.deepEqual(p.sent, [{ sharing: true }]);
  a.end();
  assert.deepEqual(p.sent, [{ sharing: true }]);
  b.end();
  assert.deepEqual(p.sent, [{ sharing: true }, { sharing: false }]);
});

test('a track that ended without an event is found by the one second check', async () => {
  const track = new Track();
  const p = page({ outcome: () => Promise.resolve(new Stream([track])) });
  await p.share({ video: true });
  assert.equal([...p.intervals.values()][0].ms, 1000);
  track.readyState = 'ended';
  p.tick();
  assert.deepEqual(p.sent, [{ sharing: true }, { sharing: false }]);
  assert.equal(p.intervals.size, 0);
});

test('nothing runs for a page that never shares', async () => {
  const p = page();
  await flush();
  assert.equal(p.intervals.size, 0);
  assert.deepEqual(p.sent, []);
});

test('a send that throws never reaches the page', async () => {
  class MD { getDisplayMedia() { return Promise.resolve(new Stream([new Track()])); } }
  const g = { MediaDevices: MD, MediaStream: Stream, MediaStreamTrack: Track, setInterval() { return 1; }, clearInterval() {} };
  install(g, () => { throw new Error('binding closed'); });
  await assert.doesNotReject(new MD().getDisplayMedia({ video: true }));
});

test('does nothing when getDisplayMedia is missing', () => {
  const p = page({ noGetDisplayMedia: true });
  assert.equal(p.g.MediaDevices.prototype.getDisplayMedia, undefined);
  const bare = {};
  assert.doesNotThrow(() => install(bare, () => {}));
});

test('exposes nothing on the window', () => {
  const p = page();
  assert.deepEqual(Object.keys(p.g).sort(), ['MediaDevices', 'MediaStream', 'MediaStreamTrack', 'clearInterval', 'setInterval']);
});
