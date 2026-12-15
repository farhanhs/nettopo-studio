import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, createConnection } from 'node:net';
import { chromium } from 'playwright';
import { packageEnvironment } from '../scripts/doc-eam/runtime.mjs';
import { canonicalProjectForTransfer } from '../app/lib/topology-transfer.ts';
const project = JSON.parse(fs.readFileSync(new URL('./fixtures/qa-lnk-001/project.json', import.meta.url)));

const root = path.resolve(import.meta.dirname, '..'), source = fs.realpathSync(process.argv[2]);
assert.ok(source.startsWith(path.join(root, '.local/doc-eam-checkpoint') + path.sep));
const manifest = fs.readFileSync(process.argv[3]);
assert.match(process.argv[4] ?? '', /^[a-f0-9]{64}$/);
assert.equal(createHash('sha256').update(manifest).digest('hex'), process.argv[4]);
assert.match(JSON.parse(manifest).status, /READY_FOR_QA/);
assert.ok(JSON.parse(manifest).writerStop);
assert.equal(source, fs.realpathSync(JSON.parse(manifest).build.source));
const owned = path.join(root, '.local/doc-eam-checkpoint', 'qa-lnk-browser-' + randomUUID()); fs.mkdirSync(owned, { recursive: true });
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const hashes = Object.fromEntries(['app/components/import/ImportPreviewModal.tsx', 'app/globals.css'].map(file => [file, hash(path.join(source, file))]));
const report = { ticket: 'QA_LNK_001/LNK-R1', status: 'RUNNING', source, hashes, cases: [], errors: [], externalRequests: [], layouts: [], cleanup: 'NOT RUN' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const reserve = createServer(); reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening'); const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve)); assert.notEqual(port, 4317);
let server, browser; const logs = [];
try {
  server = spawn(process.execPath, [path.join(root, 'tests/fixtures/dev-eam-002/http.mjs'), source, owned], { cwd: source, env: { ...packageEnvironment(process.env), EAM_TEST_PORT: String(port) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', c => logs.push(c.toString())); server.stderr.on('data', c => logs.push(c.toString())); report.pid = server.pid; report.port = port;
  for (let i = 0; i < 200 && !logs.join('').includes('EAM_READY'); i++) { assert.equal(server.exitCode, null); await sleep(100); }
  assert.ok(logs.join('').includes('EAM_READY'));
  browser = await chromium.launch({ headless: true }); const origin = `http://127.0.0.1:${port}`;
  async function context(viewport) {
    const ctx = await browser.newContext({ viewport });
    await ctx.route('**/*', async route => { if (/^https?:/.test(route.request().url()) && new URL(route.request().url()).origin !== origin) { report.externalRequests.push('external'); await route.abort(); } else await route.continue(); });
    await ctx.addInitScript(() => {
      globalThis.__linkWrites = 0;
      for (const key of ['put', 'add', 'delete', 'clear']) {
        const original = IDBObjectStore.prototype[key];
        IDBObjectStore.prototype[key] = function(...args) { if (['customers', 'topologies'].includes(this.name)) globalThis.__linkWrites++; return original.apply(this, args); };
      }
    });
    const page = await ctx.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', e => report.errors.push(e.message));
    await page.goto(origin); await page.locator('#topology-select').waitFor(); return page;
  }
  async function rows(page) {
    return page.evaluate(async () => {
      const request = indexedDB.open('nettopo-studio-db'); const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const get = db.transaction('topologies').objectStore('topologies').getAll();
      const result = await new Promise((resolve, reject) => { get.onsuccess = () => resolve(get.result); get.onerror = () => reject(get.error); }); db.close(); return result;
    });
  }
  async function open(page, project) {
    await page.getByRole('button', { name: '匯入', exact: true }).click();
    await page.locator('.file-drop-zone input[type=file]').setInputFiles({ name: 'synthetic-links.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
    await page.getByRole('combobox', { name: '匯入策略', exact: true }).waitFor();
  }
  async function acknowledge(page) { const ack = page.locator('.import-warning-ack input'); if (await ack.count()) await ack.check(); }
  async function apply(page) { await acknowledge(page); await page.getByRole('button', { name: '確認寫入', exact: true }).click(); await page.getByRole('dialog', { name: '匯入拓樸資料', exact: true }).waitFor({ state: 'detached' }); }
  async function linksTab(page) { await page.locator('.import-preview-tabs').getByRole('button', { name: '連線', exact: true }).click(); }

  const page = await context({width:1280,height:900});
  await open(page,project);
  const beforeImport=await rows(page);
  await linksTab(page);
  const shown=page.locator('.link-import-row');
  assert.equal(await shown.count(),3);
  assert.deepEqual(await shown.nth(0).locator('.link-import-id').allTextContents(),['預覽 ID：qa-a','預覽 ID：qa-b']);
  assert.deepEqual(await shown.nth(1).locator('.link-import-endpoint dd').allTextContents(),['xe-0/0/9','未提供']);
  assert.deepEqual(await rows(page),beforeImport);
  await apply(page);
  const selected=await page.locator('#topology-select').inputValue();
  const active=async()=> (await rows(page)).find(r=>r.id===selected).project;
  await page.getByRole('button',{name:'連線',exact:true}).click();
  const selectLink=async i=>page.locator('.link-row').nth(i).click();
  const form=page.locator('.endpoint-fields');
  const field=name=>form.locator('[name="'+name+'"]');
  const save=()=>page.getByRole('button',{name:'儲存連線',exact:true}).click();
  const equivalent=(a,b)=>assert.deepEqual(canonicalProjectForTransfer(a),canonicalProjectForTransfer(b));
  await selectLink(0);
  for(const [name,value] of Object.entries({from:'qa-a',to:'qa-b',fromPort:'01',toPort:'Gi1/0/01',vlan:'0042',speed:'7 Gbps'})) assert.equal(await field(name).inputValue(),value);
  assert.match(await field('from').locator('option[value="qa-a"]').textContent(),/QA 同名交換器.*qa-a/);
  assert.match(await field('from').locator('option[value="qa-b"]').textContent(),/QA 同名交換器.*qa-b/);
  const original=await active();
  const allBeforeDiscard=await rows(page);
  const writesBeforeDiscard=await page.evaluate(()=>globalThis.__linkWrites);
  await field('fromPort').fill('QA-UNSAVED-PORT');
  await field('vlan').fill('0999');
  await page.getByRole('button',{name:'放棄連線修改',exact:true}).click();
  assert.deepEqual(await Promise.all(['from','fromPort','to','toPort','speed','vlan'].map(n=>field(n).inputValue())),['qa-a','01','qa-b','Gi1/0/01','7 Gbps','0042']);
  assert.deepEqual(await rows(page),allBeforeDiscard);
  assert.equal(await page.evaluate(()=>globalThis.__linkWrites),writesBeforeDiscard);
  report.cases.push('P02 explicit discard restores original inputs and performs zero IndexedDB writes');
  await field('to').selectOption('qa-a'); await field('toPort').fill('09'); await save();
  assert.match(await page.locator('body').innerText(),/請選擇兩台不同設備/);
  equivalent(await active(),original);
  await field('to').selectOption('qa-b'); await field('toPort').fill('Gi1/0/01');
  await field('from').selectOption('qa-c');
  assert.equal(await field('fromPort').inputValue(),'');
  assert.equal(await field('toPort').inputValue(),'Gi1/0/01');
  const picker=form.locator('.endpoint-side').first().locator('.port-picker');
  await picker.locator('summary').press('Enter');
  await picker.getByLabel('前綴',{exact:true}).fill('Gi2/0/');
  await picker.getByLabel('數量',{exact:true}).fill('513');
  await picker.getByRole('button',{name:'產生編號',exact:true}).click();
  await picker.getByRole('alert').waitFor();
  await picker.getByLabel('前綴',{exact:true}).fill('xe-0/0/');
  await picker.getByLabel('起號',{exact:true}).fill('9');
  await picker.getByLabel('數量',{exact:true}).fill('1');
  await picker.getByRole('combobox',{name:'位數',exact:true}).selectOption('1');
  await picker.getByRole('button',{name:'產生編號',exact:true}).click();
  await picker.locator('option[value="xe-0/0/9"]').waitFor({state:'attached'});
  assert.equal(await picker.locator('option[value="xe-0/0/9"]').evaluate(el=>el.disabled),true);
  await picker.getByLabel('前綴',{exact:true}).fill('Gi2/0/');
  await picker.getByRole('combobox',{name:'位數',exact:true}).selectOption('2');
  await picker.getByLabel('起號',{exact:true}).fill('7');
  await picker.getByLabel('數量',{exact:true}).fill('2');
  await picker.getByRole('button',{name:'產生編號',exact:true}).click();
  await picker.getByRole('combobox',{name:'選用來源介面'}).selectOption('Gi2/0/07');
  assert.equal(await field('fromPort').inputValue(),'Gi2/0/07');
  equivalent(await active(),original);
  const exchange=form.getByRole('button',{name:'交換兩端設備與介面',exact:true});
  await exchange.press('Enter');
  assert.deepEqual(await Promise.all(['from','fromPort','to','toPort','speed','vlan'].map(n=>field(n).inputValue())),['qa-b','Gi1/0/01','qa-c','Gi2/0/07','7 Gbps','0042']);
  await save();
  await page.waitForFunction(()=>document.querySelector('.link-row')?.textContent?.includes('QA 對端路由器'));
  const after=await active();
  assert.deepEqual(after.links.find(l=>l.id==='qa-primary'),{...project.links[0],from:'qa-b',to:'qa-c',fromPort:'Gi1/0/01',toPort:'Gi2/0/07'});
  assert.ok(!JSON.stringify(after).includes('Gi2/0/08'));
  report.cases.push('P01/P02 local numbering, limit, endpoint clear, keyboard swap and saved raw graph');
  await selectLink(1);
  await field('toPort').fill('1'); await save();
  await page.reload(); await page.locator('#topology-select').waitFor();
  const filled=await active();
  assert.equal(filled.links.find(l=>l.id==='qa-late-port').toPort,'1');
  assert.equal(filled.links.find(l=>l.id==='qa-wireless').fromPort,undefined);
  await page.getByTestId('sidebar').getByRole('button',{name:'設備',exact:true}).click();
  await page.locator('.device-row').filter({hasText:'QA 對端路由器'}).click();
  const portList=page.locator('.connected-ports');
  assert.match(await portList.innerText(),/Gi2\/0\/07.*qa-b.*Gi1\/0\/01/);
  assert.match(await portList.innerText(),/xe-0\/0\/9.*qa-a.*1/);
  report.cases.push('P03 imported missing wired port filled, wireless remains valid without ports');
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:900});
    const close=page.getByText('關閉連線編輯',{exact:true});
    if(await close.isVisible()) await close.click();
    await page.getByTestId('sidebar').getByRole('button',{name:'連線',exact:true}).click();
    await selectLink(0);
    assert.ok(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.getByRole('button',{name:'儲存連線',exact:true}).scrollIntoViewIfNeeded();
    assert.ok(await page.getByRole('button',{name:'儲存連線',exact:true}).isVisible());
    await page.screenshot({path:path.join(owned,'links-'+width+'.png')});
    if(await close.isVisible()){
      const beforeDiscard=await active();
      await field('fromPort').fill('QA-UNSAVED');
      await close.click();
      equivalent(await active(),beforeDiscard);
    }
  }
  await page.getByRole('button',{name:'匯出',exact:true}).click();
  page.once('dialog',d=>d.accept());
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'下載完整 JSON',exact:true}).click();
  const file=path.join(owned,'actual-full.json');await (await pending).saveAs(file);
  const envelope=JSON.parse(fs.readFileSync(file));
  equivalent(envelope.project,filled);
  const clean=await context({width:390,height:900});
  await open(clean,envelope); await linksTab(clean); assert.equal(await clean.locator('.link-import-row').count(),3);
  await apply(clean); await clean.reload(); await clean.locator('#topology-select').waitFor();
  const restored=(await rows(clean)).find(r=>r.project.links.length===3);
  assert.ok(restored); equivalent(restored.project,filled);
  await clean.getByTestId('sidebar').getByRole('button',{name:'連線',exact:true}).click();
  await clean.getByRole('button',{name:'+ 建立連線',exact:true}).click();
  const add=clean.getByRole('dialog');
  await add.locator('[name=from]').selectOption('qa-w');
  await add.locator('[name=to]').selectOption('qa-c');
  await add.locator('[name=fromPort]').fill('Gi4/0/01');
  await add.locator('[name=toPort]').fill(' gi2/0/07 ');
  const beforeConflict=await rows(clean);
  await add.getByRole('button',{name:'確認新增',exact:true}).click();
  assert.deepEqual(await rows(clean),beforeConflict);
  await add.locator('[name=toPort]').fill('Gi2/0/08');
  await add.getByRole('button',{name:'確認新增',exact:true}).click();
  await add.waitFor({state:'detached'});
  await clean.reload(); await clean.locator('#topology-select').waitFor();
  const extra=(await rows(clean)).find(r=>r.id===restored.id).project.links.at(-1);
  assert.deepEqual([extra.from,extra.to,extra.fromPort,extra.toPort],['qa-w','qa-c','Gi4/0/01','Gi2/0/08']);
  report.cases.push('P03 narrow add rejects normalized occupied destination without writing, then valid link reloads');
  report.cases.push('P04 actual full download and clean restore; P05 preview and two widths');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.externalRequests,[]);
  for(const [file,before] of Object.entries(hashes))assert.equal(hash(path.join(source,file)),before);
  report.status='PASS';
} catch (error) { report.status = 'FAILED'; report.failure = error.message; throw error; }
finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null) { const closed = once(server, 'close'); server.kill(); await closed; }
  const closed = await new Promise(resolve => { const socket = createConnection({ host: '127.0.0.1', port }); socket.once('connect', () => { socket.destroy(); resolve(false); }); socket.once('error', () => resolve(true)); });
  report.cleanup = closed ? 'PASS: owned browser/server closed, no listener' : 'FAILED: listener remains';
  fs.writeFileSync(path.join(owned, 'server.log'), logs.join('')); fs.writeFileSync(path.join(owned, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ owned, status: report.status, cleanup: report.cleanup, cases: report.cases.length }));
}
