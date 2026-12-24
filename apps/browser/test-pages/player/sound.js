// A quiet tone of `seconds` as a WAV made in the page: two slow notes, so moving about is heard.
globalThis.toneUrl = (seconds) => {
  const rate = 8000, n = rate * seconds, buf = new ArrayBuffer(44 + n), v = new DataView(buf), b = new Uint8Array(buf);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  text(0, "RIFF"); v.setUint32(4, 36 + n, true); text(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); text(36, "data"); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) { const hz = Math.floor(i / rate / 2) % 2 ? 330 : 220; b[44 + i] = 128 + Math.round(12 * Math.sin((i * hz * 2 * Math.PI) / rate)); }
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
};
