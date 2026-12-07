// A shard of the frames harness (frames.browser.mjs): the runner gives each file its own 90 s, so the packs are split three ways.
process.env.FRAME_PACKS = 'night,spine,pencil';
await import('./frames.browser.mjs');
