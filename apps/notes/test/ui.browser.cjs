// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed).
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
(async () => {
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const page=await browser.newPage({viewport:{width:900,height:700}});
  if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET') return route.continue();
    return route.abort();
  });
  await page.routeWebSocket('**/*', ws => ws.close());
 const errors=[]; page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/sdk/js/src/index.ts',r=>r.fulfill({contentType:'text/javascript',body:`
 let notes=[{id:'n_a',text:'Alpha\\nFirst',title:'Alpha',pinned:false,createdAt:1,updatedAt:1},{id:'n_b',text:'Beta\\nSecond',title:'Beta',pinned:false,createdAt:1,updatedAt:2}];
 window.mock={fail:false,notes};
 export const mini={settings:{},view:{slot:'pane'},ready:async()=>{},on:()=>()=>{},handle:()=>()=>{},ui:{setTitle(){},toast(){}},typed:()=>({call:async(name,a)=>{if(name==='notes.list.v1')return {notes:[...notes]}; if(name==='notes.search.v1')return {notes:notes.filter(n=>n.text.toLowerCase().includes(a.query.toLowerCase())).map(n=>({...n,snippet:n.text}))}; if(name==='notes.update.v1'){if(window.mock.fail)throw Error('disk offline');let n=notes.find(n=>n.id===a.id);Object.assign(n,a,{title:(a.text||n.text).split('\\n')[0]});return {note:{...n}}} if(name==='notes.create.v1'){if(window.mock.fail)throw Error('disk offline');let n={id:'n_new',text:a.text,title:a.text.split('\\n')[0],pinned:false,createdAt:3,updatedAt:3};notes.push(n);return {id:n.id,note:n}} if(name==='notes.delete.v1'){notes=notes.filter(n=>n.id!==a.id);return {deleted:true}}}})};
 `}));
 await page.goto(`${process.env.TEST_BASE_URL}/`); await page.getByRole('button',{name:/Alpha/}).click();
 await page.evaluate(()=>window.mock.fail=true); await page.getByRole('textbox',{name:'Note text'}).fill('Unsaved change');
 await page.getByRole('button',{name:/Beta/}).click(); await page.waitForTimeout(150);
 assert.equal(await page.getByRole('textbox',{name:'Note text'}).inputValue(), 'Unsaved change');
 assert.match(await page.locator('.foot').innerText(), /Not saved: disk offline/);
 await page.evaluate(()=>window.mock.fail=false); await page.getByRole('button',{name:'Retry'}).click(); await page.waitForFunction(() => document.querySelector('.foot')?.textContent.includes('Saved'));
 await page.getByRole('button',{name:/Beta/}).click(); assert.equal(await page.getByRole('textbox',{name:'Note text'}).inputValue(), 'Beta\nSecond');
 await page.getByRole('textbox',{name:'Note text'}).fill('Beta [bracket]'); await page.waitForFunction(() => document.querySelector('.foot')?.textContent.includes('Saved'));
 await page.getByPlaceholder('Search notes').fill('['); await page.waitForTimeout(400);
 assert.equal(await page.locator('.item mark').first().innerText(), '[');
 await page.setViewportSize({width:400,height:700}); await page.getByRole('button',{name:'Back to notes'}).click();
 assert.equal(await page.locator('.list').isVisible(), true);
 const colors=[]; for(const dark of [false,true]) { await page.evaluate(d=>document.documentElement.classList.toggle('dark',d),dark); colors.push(await page.locator('.list').evaluate(e=>getComputedStyle(e).backgroundColor)); }
 assert.notEqual(colors[0],colors[1]); console.log('light/dark list:',...colors);
 await page.setViewportSize({width:375,height:700});
 await page.getByRole('button',{name:/Beta/}).click();
 const positions=await page.locator('.editor .bar').first().locator('button').evaluateAll(bs=>bs.map(b=>({label:b.getAttribute('aria-label')||b.textContent.trim(),top:b.getBoundingClientRect().top})));
 assert.ok(positions.every(b=>Math.abs(b.top-positions[0].top)<3),`compact editor actions should fit on one row: ${JSON.stringify(positions)}`);
 const cdp=await page.context().newCDPSession(page);
 await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true});
 assert.equal(await page.evaluate(()=>matchMedia('(pointer: coarse)').matches),true);
 for(const width of [320,375]) {
   await page.setViewportSize({width,height:700});
   const actions=await page.locator('.editor-actions button').evaluateAll(bs=>bs.map(b=>{const r=b.getBoundingClientRect();return {label:b.getAttribute('aria-label'),x:r.x,right:r.right,top:r.top,width:r.width,height:r.height}}));
   assert.ok(actions.length>=3 && actions.every(b=>b.width>=44 && b.height>=44 && b.x>=0 && b.right<=width),`usable touch targets: ${JSON.stringify(actions)}`);
   assert.ok(actions.every(b=>Math.abs(b.top-actions[0].top)<3),`touch actions stay together: ${JSON.stringify(actions)}`);
 }
 await cdp.detach();
 assert.deepEqual(errors,[]); console.log('UI mock checks passed');
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
