// A shard of the frames harness (frames.browser.mjs): the runner gives each file its own 90 s, so the packs are split five ways.
process.env.FRAME_PACKS = 'night,spine';
await import('./frames.browser.mjs');
