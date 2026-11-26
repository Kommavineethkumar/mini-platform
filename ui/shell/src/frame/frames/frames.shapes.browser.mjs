// A shard of the frames harness (frames.browser.mjs): the runner gives each file its own 90 s, so the packs are split three ways.
process.env.FRAME_PACKS = 'shapes,poster,pearl';
process.env.FRAME_SKIP_SELFTEST = '1'; // FRAME_SELFTEST's checks run once, in the night shard
await import('./frames.browser.mjs');
