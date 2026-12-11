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
      const stores = { A: [{id:'same',text:'Original A',title:'Original A',pinned:false,createdAt:1,updatedAt:1}], B: [{id:'same',text:'Original B',title:'Original B',pinned:false,createdAt:1,updatedAt:1}] };
      window.mock = { stores, writes: [], listMode: '', release: null, switchHost(w) { hostWorkspace = w; }, switch(w) { hostWorkspace = workspace = w; listeners.context?.({workspace:w}); } };
      export const mini = { get context(){return {workspace}}, settings:{}, view:{slot:'pane'}, ready:async()=>{}, on:(name,fn)=>{listeners[name]=fn; return ()=>{}}, handle:()=>()=>{}, ui:{setTitle(){},toast(){}}, typed:()=>({call:async(name,a)=>{
        const notes = stores[hostWorkspace];
        if(name==='notes.list.v1') { if(window.mock.listMode==='fail') throw Error('list failed'); if(window.mock.listMode==='hold') await new Promise(resolve => window.mock.release=resolve); return {notes:notes.map(n=>({...n}))}; }
        if(name==='notes.update.v1') { window.mock.writes.push({workspace:hostWorkspace,...a}); if(a.expectedWorkspace && a.expectedWorkspace!==hostWorkspace) throw Error('workspace changed'); const n=notes.find(n=>n.id===a.id); Object.assign(n,a,{title:a.text?.split('\\n')[0] || n.title}); return {note:{...n}}; }
        if(name==='notes.create.v1') { window.mock.writes.push({workspace:hostWorkspace,...a}); if(a.expectedWorkspace && a.expectedWorkspace!==hostWorkspace) throw Error('workspace changed'); const n={id:'new',text:a.text,title:a.text,pinned:false,createdAt:1,updatedAt:1}; notes.push(n); return {id:n.id,note:n}; }
        if(name==='notes.search.v1') return {notes:[]};
        throw Error(name);
      }})};
    ` }));
    await page.goto(process.env.TEST_BASE_URL);
    await page.getByRole('button', {name:/Original A/}).waitFor();
    await page.evaluate(() => { window.mock.listMode = 'hold'; window.mock.switch('B'); document.querySelector('.item')?.click(); });
    await page.waitForTimeout(100);
    assert.equal(await page.getByRole('textbox', {name:'Note text'}).count(), 0, 'stale click during transition must not open the old note');
    assert.equal(await page.getByRole('button', {name:/Original A/}).count(), 0, 'old workspace note must not be selectable while loading');
    await page.evaluate(() => { window.mock.listMode = ''; window.mock.release(); });
    await page.getByRole('button', {name:/Original B/}).waitFor();
    await page.evaluate(() => { window.mock.listMode = 'fail'; window.mock.switch('A'); });
    await page.getByText('list failed').waitFor();
    assert.equal(await page.getByRole('button', {name:/Original B/}).count(), 0, 'old workspace note must not be selectable after load failure');
    await page.evaluate(() => { window.mock.listMode = ''; });
    await page.getByRole('button', {name:'Retry notes'}).click();
    await page.getByRole('button', {name:/Original A/}).click();
    const editor = page.getByRole('textbox', {name:'Note text'});
    await editor.fill('Unsaved A');
    await page.evaluate(() => window.mock.switch('B'));
    await page.waitForTimeout(900);
    assert.equal(await page.evaluate(() => window.mock.stores.B[0].text), 'Original B');
    assert.equal(await editor.inputValue(), 'Unsaved A');
    await page.evaluate(() => window.mock.switch('A'));
    await page.getByRole('button', {name:'Retry'}).click();
    await page.waitForFunction(() => window.mock.stores.A[0].text === 'Unsaved A');
    assert.equal(await page.evaluate(() => window.mock.stores.B[0].text), 'Original B');
    await page.evaluate(() => window.mock.switch('B'));
    await page.getByRole('button', {name:/Original B/}).waitFor();
    await page.getByRole('button', {name:'New note', exact:true}).first().click();
    await editor.fill('New draft B');
    await page.evaluate(() => window.mock.switch('A'));
    await page.waitForTimeout(900);
    assert.equal(await editor.inputValue(), 'New draft B');
    assert.equal(await page.evaluate(() => window.mock.stores.A.length), 1);
    await page.evaluate(() => window.mock.switch('B'));
    await page.getByRole('button', {name:'Retry'}).click();
    await page.waitForFunction(() => window.mock.stores.B.some(n => n.text === 'New draft B'));
    assert.equal(await page.evaluate(() => window.mock.stores.A.length), 1);
    await editor.fill('Host switched before notification');
    await page.evaluate(() => window.mock.switchHost('A'));
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => document.querySelector('.foot')?.textContent.includes('Not saved'));
    assert.equal(await page.evaluate(() => window.mock.stores.A[0].text), 'Unsaved A');
    await page.evaluate(() => window.mock.switch('A'));
    assert.equal(await editor.inputValue(), 'Host switched before notification');
    await page.evaluate(() => window.mock.switch('B'));
    await page.getByRole('button', {name:'Retry'}).click();
    await page.waitForFunction(() => window.mock.stores.B.some(n => n.text === 'Host switched before notification'));
    console.log('workspace draft isolation and retry passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
