// Quick look and details (Labs): how long a sound or a video is, and how large its picture, from the few places in the file that say
// so. Nothing is played and most of the file is never read. The bytes may be anything: a place that makes no sense ends the look. Pure.

export type Range = (offset: number, length: number) => Promise<Uint8Array>;
export interface Media { seconds?: number; w?: number; h?: number; rate?: number; channels?: number }

const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const word = (b: Uint8Array, at: number, n = 4) => at >= 0 && at + n <= b.length ? String.fromCharCode(...b.subarray(at, at + n)) : "";
const sane = (m: Media): Media => {
  const { seconds, w, h } = m, out = { ...m };
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0 || seconds > 1e7) delete out.seconds;
  if (!w || !h || w > 1e5 || h > 1e5) { delete out.w; delete out.h; }
  return out;
};

interface Box { type: string; at: number; end: number }
function boxesIn(b: Uint8Array, from: number, to: number): Box[] {
  const v = viewOf(b), out: Box[] = [];
  for (let at = from; at + 8 <= to && out.length < 500;) {
    let size = v.getUint32(at), head = 8;
    if (size === 1 && at + 16 <= to) { size = Number(v.getBigUint64(at + 8)); head = 16; } else if (size === 0) size = to - at;
    if (size < head) break;
    out.push({ type: word(b, at + 4), at: at + head, end: Math.min(to, at + size) });
    at += size;
  }
  return out;
}
/** MP4, M4A and QuickTime: the part that describes the rest may stand at the start or at the end. */
async function mp4(read: Range, size: number): Promise<Media> {
  for (let at = 0, steps = 0; at + 8 < size && steps < 200; steps++) {
    const head = await read(at, 16);
    if (head.length < 8) return {};
    const v = viewOf(head), type = word(head, 4);
    let length = v.getUint32(0);
    if (length === 1 && head.length >= 16) length = Number(v.getBigUint64(8)); else if (length === 0) length = size - at;
    if (length < 8) return {};
    if (type === "moov") {
      const b = await read(at, Math.min(length, 16 * 1024 * 1024)), m: Media = {}, d = viewOf(b);
      for (const box of boxesIn(b, 8, b.length)) {
        if (box.type === "mvhd" && box.end - box.at >= 20) {
          const long = b[box.at] === 1, scale = d.getUint32(box.at + (long ? 20 : 12)), n = long ? (box.end - box.at >= 32 ? Number(d.getBigUint64(box.at + 24)) : 0) : d.getUint32(box.at + 16);
          if (scale) m.seconds = n / scale;
        } else if (box.type === "trak" && !m.w) {
          for (const inner of boxesIn(b, box.at, box.end)) if (inner.type === "tkhd" && inner.end - inner.at >= 84) {
            const w = d.getUint32(inner.end - 8) >>> 16, h = d.getUint32(inner.end - 4) >>> 16;
            // Held upright, the picture is written lying down with a quarter turn beside it.
            const turned = d.getInt32(inner.end - 44) === 0 && d.getInt32(inner.end - 40) !== 0;
            if (w && h) Object.assign(m, turned ? { w: h, h: w } : { w, h });
          }
        }
      }
      return m;
    }
    at += length;
  }
  return {};
}

function wav(b: Uint8Array, size: number): Media {
  const v = viewOf(b), m: Media = {};
  let perSecond = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const type = word(b, at), length = v.getUint32(at + 4, true);
    if (type === "fmt " && at + 20 <= b.length) { m.channels = v.getUint16(at + 10, true); m.rate = v.getUint32(at + 12, true); perSecond = v.getUint32(at + 16, true); }
    // A recorder that was cut off leaves this length at none, or at the most there is.
    if (type === "data") { if (perSecond) m.seconds = Math.min(length && length !== 0xffffffff ? length : size, size - at - 8) / perSecond; break; }
    at += 8 + length + (length & 1);
  }
  return m;
}
function flac(b: Uint8Array): Media {
  if (b.length < 26) return {};
  const rate = (b[18]! << 12) | (b[19]! << 4) | (b[20]! >> 4), total = (b[21]! & 15) * 0x100000000 + viewOf(b).getUint32(22);
  return rate ? { rate, channels: ((b[20]! >> 1) & 7) + 1, ...(total ? { seconds: total / rate } : {}) } : {};
}

const RATES = [44100, 48000, 32000], LAYER3 = [[0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]];
/** The first frame says the rate; a count of frames after it, where the maker wrote one, says the length. Else it is worked out from the size. */
async function mp3(read: Range, size: number, first: Uint8Array): Promise<Media> {
  let start = 0;
  if (word(first, 0, 3) === "ID3" && first.length >= 10) start = 10 + ((first[6]! & 127) << 21) + ((first[7]! & 127) << 14) + ((first[8]! & 127) << 7) + (first[9]! & 127);
  const b = start ? await read(start, 8192) : first, v = viewOf(b);
  for (let at = 0; at + 4 < b.length; at++) {
    if (b[at] !== 0xff || (b[at + 1]! & 0xe0) !== 0xe0) continue;
    const version = (b[at + 1]! >> 3) & 3, layer = (b[at + 1]! >> 1) & 3, kbps = LAYER3[version === 3 ? 0 : 1]![b[at + 2]! >> 4], base = RATES[(b[at + 2]! >> 2) & 3];
    if (version === 1 || layer !== 1 || !kbps || !base) continue;
    const rate = base / (version === 3 ? 1 : version === 2 ? 2 : 4), mono = b[at + 3]! >> 6 === 3, each = version === 3 ? 1152 : 576;
    const m: Media = { rate, channels: mono ? 1 : 2 }, note = at + 4 + (version === 3 ? (mono ? 17 : 32) : mono ? 9 : 17);
    if (/^(Xing|Info)$/.test(word(b, note)) && note + 12 <= b.length && v.getUint32(note + 4) & 1) return { ...m, seconds: (v.getUint32(note + 8) * each) / rate };
    if (word(b, at + 36) === "VBRI" && at + 54 <= b.length) return { ...m, seconds: (v.getUint32(at + 50) * each) / rate };
    return { ...m, seconds: (size - start - at) / (kbps * 125) };
  }
  return {};
}
async function ogg(read: Range, size: number, b: Uint8Array): Promise<Media> {
  const v = viewOf(b), body = 27 + (b[26] ?? 0), opus = word(b, body, 8) === "OpusHead", vorbis = word(b, body + 1, 6) === "vorbis";
  if ((!opus && !vorbis) || body + 16 > b.length) return {};
  const rate = opus ? 48000 : v.getUint32(body + 12, true), channels = opus ? b[body + 9] : b[body + 11], skip = opus ? v.getUint16(body + 10, true) : 0;
  const from = Math.max(0, size - 65_536), tail = await read(from, size - from), t = viewOf(tail);
  for (let at = tail.length - 14; at >= 0; at--) if (tail[at] === 0x4f && word(tail, at) === "OggS") return { rate, channels, seconds: (Number(t.getBigInt64(at + 6, true)) - skip) / rate };
  return { rate, channels };
}
/** WebM: parts inside parts, each with its number and its length in as many bytes as they need. */
function webm(b: Uint8Array): Media {
  const v = viewOf(b), m: Media = {};
  let scale = 1e6, length = 0;
  const number = (at: number, keep: boolean): [value: number, next: number] => {
    const lead = b[at] ?? 0, n = lead ? Math.clz32(lead) - 23 : 9;
    if (n > 8 || at + n > b.length) return [-1, b.length];
    let value = keep ? lead : lead & (0xff >> n), all = value === 0xff >> n && !keep;
    for (let i = 1; i < n; i++) { value = value * 256 + b[at + i]!; all &&= b[at + i] === 0xff; }
    return [all ? Number.POSITIVE_INFINITY : value, at + n];
  };
  const uint = (at: number, n: number) => { let out = 0; for (let i = 0; i < n; i++) out = out * 256 + (b[at + i] ?? 0); return out; };
  const go = (from: number, to: number, depth: number) => {
    for (let at = from, steps = 0; at < to && steps < 2000; steps++) {
      const [id, sizeAt] = number(at, true), [size, body] = number(sizeAt, false);
      if (id < 0 || size < 0) return;
      const end = Math.min(to, body + size), n = end - body;
      if ([0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0xe0].includes(id) && depth < 6) go(body, end, depth + 1);
      else if (id === 0x2ad7b1) scale = uint(body, n);
      else if (id === 0x4489) length = n === 8 ? v.getFloat64(body) : n === 4 ? v.getFloat32(body) : 0;
      else if (id === 0xb0) m.w = uint(body, n); else if (id === 0xba) m.h = uint(body, n);
      else if (id === 0x1f43b675) return; // where the pictures themselves begin
      at = end;
    }
  };
  go(0, b.length, 0);
  if (length) m.seconds = (length * scale) / 1e9;
  return m;
}

export async function mediaOf(read: Range, size: number): Promise<Media> {
  const b = await read(0, 65_536);
  if (b.length < 12) return {};
  if (word(b, 4) === "ftyp" || /^(moov|mdat|wide|free|skip)$/.test(word(b, 4))) return sane(await mp4(read, size));
  if (word(b, 0) === "RIFF" && word(b, 8) === "WAVE") return sane(wav(b, size));
  if (word(b, 0) === "fLaC") return sane(flac(b));
  if (word(b, 0) === "OggS") return sane(await ogg(read, size, b));
  if (viewOf(b).getUint32(0) === 0x1a45dfa3) return sane(webm(b));
  return sane(await mp3(read, size, b));
}
