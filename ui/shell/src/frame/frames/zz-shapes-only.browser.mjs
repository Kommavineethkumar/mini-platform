process.env.FRAME_PACKS = 'shapes';
process.env.FRAME_SKIP_SELFTEST = '1';
await import('./frames.browser.mjs');
