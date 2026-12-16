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
        if(name==='notes.list.v1') { if(window.mock.listMode==='fail') throw Error('list failed'); if(window.mock.listMode==='hold') await new Promise(resolve => window.mock.release=resolve); return {notes:notes.map(n=>({...n}))}; }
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
    await page.evaluate(() => { window.mock.listMode='hold'; window.mock.listeners['sidebar-activate']({id:'same'}); });
    await page.waitForFunction(() => !!window.mock.release);
    await editor.fill('Typing during navigation');
    await page.evaluate(() => {window.mock.listMode=''; window.mock.release();});
    await page.waitForTimeout(1000);
    console.log('draft:', await editor.inputValue(), 'stored:', await page.evaluate(() => window.mock.stores.A[0].text));
    assert.equal(await editor.inputValue(), 'Typing during navigation');
    assert.equal(await page.evaluate(() => window.mock.stores.A[0].text), 'Typing during navigation');
    for (const action of ['select', 'new', 'back']) {
      await editor.fill('Before ' + action);
      await page.evaluate(action => {
        window.mock.holdUpdate = true;
        window.mock.releaseUpdate = null;
        if (action === 'select') [...document.querySelectorAll('.item')].find(el => el.textContent.includes('Other')).click();
        if (action === 'new') window.mock.listeners['notes.new.v1']();
        if (action === 'back') window.mock.listeners['notes.search.open.v1']();
      }, action);
      await page.waitForFunction(() => !!window.mock.releaseUpdate);
      await editor.fill('During ' + action);
      await page.evaluate(() => { window.mock.holdUpdate = false; window.mock.releaseUpdate(); });
      await page.waitForFunction(text => window.mock.stores.A[0].text === text, 'During ' + action);
      assert.equal(await editor.inputValue(), 'During ' + action, action + ' must not discard edits during flush');
    }
    await page.evaluate(() => { window.mock.listMode='hold'; window.mock.release=null; window.mock.listeners['sidebar-activate']({id:'other'}); });
    await page.waitForFunction(() => !!window.mock.release);
    await page.evaluate(() => window.mock.listeners['notes.new.v1']());
    await page.waitForFunction(() => document.querySelector('textarea')?.value === '');
    await page.evaluate(() => { window.mock.listMode=''; window.mock.release(); });
    await page.waitForTimeout(100);
    assert.equal(await editor.inputValue(), '', 'older navigation must not replace the newer selection');
    await page.getByRole('button', {name:/During back/}).click();
    await page.evaluate(() => { window.mock.failDelete = true; });
    await page.getByRole('button', {name:'More', exact:true}).click();
    await page.getByRole('menuitem', {name:'Delete note'}).click();
    await page.getByRole('button', {name:'Delete', exact:true}).click();
    await page.getByText('delete failed').waitFor();
    assert.equal(await editor.inputValue(), 'During back');
    assert.equal(await editor.isEnabled(), true, 'failed deletion restores editing');
    await page.evaluate(() => { window.mock.failDelete = false; });
    await page.getByRole('button', {name:'More', exact:true}).click();
    await page.getByRole('menuitem', {name:'Delete note'}).click();
    await page.evaluate(() => { window.mock.holdDelete = true; });
    await page.getByRole('button', {name:'Delete', exact:true}).click();
    await page.waitForFunction(() => !!window.mock.releaseDelete);
    assert.equal(await editor.isDisabled(), true, 'the note being deleted must not accept new edits');
    assert.equal(await page.evaluate(() => window.mock.listeners['sidebar-activate']({id:'same'}).then(r => r.opened)), false);
    await page.getByRole('button', {name:/Other/}).click();
    await page.getByRole('button', {name:/During back/}).click();
    assert.equal(await editor.inputValue(), 'Other', 'cannot navigate back to a note being deleted');
    await editor.fill('Other draft survives delete');
    await page.evaluate(() => window.mock.releaseDelete());
    await page.waitForFunction(() => !window.mock.stores.A.some(n => n.id === 'same'));
    await page.waitForFunction(() => window.mock.stores.A.some(n => n.id === 'other' && n.text === 'Other draft survives delete'));
    assert.equal(await editor.inputValue(), 'Other draft survives delete');
    console.log('navigation preserves typing and delayed deletion preserves another note');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
