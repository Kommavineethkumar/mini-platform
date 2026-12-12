// A shard of the state check (states.browser.mjs): the runner gives each file its own 90 s, so the packs are split six ways.
process.env.STATE_PACKS = 'poster,matte';
await import('./states.browser.mjs');
