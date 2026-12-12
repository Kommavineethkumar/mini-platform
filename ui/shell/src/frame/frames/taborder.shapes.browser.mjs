// A shard of the Tab walk (taborder.browser.mjs): the runner gives each file its own 90 s, so the packs are split three ways.
process.env.TAB_PACKS = 'shapes,spine,pearl,dial';
await import('./taborder.browser.mjs');
