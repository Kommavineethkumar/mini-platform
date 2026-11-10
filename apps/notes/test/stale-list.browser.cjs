const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => new URL(route.request().url()).origin === process.env.TEST_BASE_URL && route.request().method() === 'GET' ? route.continue() : route.abort());
    await page.routeWebSocket('**/*', ws => ws.close());
    await page.route('**/sdk/js/src/index.ts', r => r.fulfill({ contentType: 'text/javascript', body: `
      let workspace = 'A', hostWorkspace = 'A'; const listeners = {};
      const stores = { A: [{id:'same',text:'Original A',title:'Original A',pinned:false,createdAt:1,updatedAt:1}, {id:'other',text:'Other',title:'Other',pinned:false,createdAt:1,updatedAt:1}] };
      window.mock = { listeners, stores, writes: [], listMode: '', release: null, holdUpdate: false, releaseUpdate: null, holdDelete: false, releaseDelete: null };
      export const mini = { get context(){return {workspace}}, settings:{}, sidebar:{on:(name,fn)=>{listeners['sidebar-'+name]=fn; return ()=>{}}}, view:{slot:'pane'}, ready:async()=>{}, on:(name,fn)=>{listeners[name]=fn; return ()=>{}}, handle:(name,fn)=>{listeners[name]=fn; return ()=>{}}, ui:{setTitle(){},toast(){}}, typed:()=>({call:async(name,a)=>{
        const notes = stores[hostWorkspace];
        if(name==='notes.list.v1') { const snapshot=notes.map(n=>({...n})); if(window.mock.listMode==='fail') throw Error('list failed'); if(window.mock.listMode==='hold') await new Promise(resolve => window.mock.release=resolve); return {notes:snapshot}; }
        if(name==='notes.update.v1') { window.mock.writes.push({workspace:hostWorkspace,...a}); if(window.mock.holdUpdate) await new Promise(resolve => window.mock.releaseUpdate=resolve); if(a.expectedWorkspace && a.expectedWorkspace!==hostWorkspace) throw Error('workspace changed'); const n=notes.find(n=>n.id===a.id); Object.assign(n,a,{title:a.text?.split('\\n')[0] || n.title}); return {note:{...n}}; }
        if(name==='notes.create.v1') { window.mock.writes.push({workspace:hostWorkspace,...a}); if(a.expectedWorkspace && a.expectedWorkspace!==hostWorkspace) throw Error('workspace changed'); const n={id:'new',text:a.text,title:a.text,pinned:false,createdAt:1,updatedAt:1}; notes.push(n); return {id:n.id,note:n}; }
        if(name==='notes.delete.v1') { if(window.mock.holdDelete) await new Promise(resolve => window.mock.releaseDelete=resolve); if(window.mock.failDelete) throw Error('delete failed'); const i=notes.findIndex(n=>n.id===a.id); if(i>=0) notes.splice(i,1); return {deleted:i>=0}; }
        if(name==='notes.search.v1') return {notes:[]};
        throw Error(name);
      }})};
    ` }));
    await page.goto(process.env.TEST_BASE_URL);
    await page.getByRole('button', {name:/Original A/}).waitFor();
    await page.getByRole('button', {name:/Original A/}).click();
    const editor = page.getByRole('textbox', {name:'Note text'});
    await page.evaluate(() => { window.mock.listMode='hold'; window.dispatchEvent(new Event('focus')); });
    await page.waitForFunction(() => !!window.mock.release);
    await editor.fill('New persisted content');
    await page.waitForFunction(() => window.mock.stores.A[0].text === 'New persisted content');
    await page.evaluate(() => {window.mock.listMode=''; window.mock.release();});
    await page.waitForTimeout(150);
    assert.equal(await page.getByRole('button', {name:/Original A/}).count(), 0, 'late list must not replace saved content');
    await page.getByRole('button', {name:/Other/}).click();
    await page.getByRole('button', {name:/New persisted content/}).click();
    assert.equal(await editor.inputValue(), 'New persisted content');
    await editor.fill('New persisted content plus edit');
    await page.waitForFunction(() => window.mock.stores.A[0].text === 'New persisted content plus edit');
    console.log('stale list cannot overwrite saved note');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
