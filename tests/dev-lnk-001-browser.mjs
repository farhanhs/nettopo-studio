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


const root = path.resolve(import.meta.dirname, '..'), source = fs.realpathSync(process.argv[2]);
assert.ok(source.startsWith(path.join(root, '.local/doc-eam-checkpoint') + path.sep));
const owned = path.join(root, '.local/doc-eam-checkpoint', 'dev-lnk-browser-' + randomUUID()); fs.mkdirSync(owned, { recursive: true });
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const hashes = Object.fromEntries(['app/components/topology/LinkEndpointFields.tsx', 'app/page.tsx', 'app/lib/link-endpoints.ts', 'app/globals.css'].map(file => [file, hash(path.join(source, file))]));
const report = { ticket: 'DEV_LNK_001', status: 'RUNNING', source, hashes, cases: [], errors: [], externalRequests: [], layouts: [], cleanup: 'NOT RUN' };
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
  async function apply(page) { await acknowledge(page); await page.getByRole('button', { name: '確認寫入', exact: true }).click(); await page.getByRole('dialog').waitFor({ state: 'detached' }); }
  const page = await context({width:1280,height:900});
  const fixture = JSON.parse(fs.readFileSync(new URL('../docs/開發計畫/2026-12-15-doc-link-sample.json', import.meta.url)));
  fixture.project.links[0].speed = '800 Mbps';
  await open(page, fixture); await apply(page);
  const before = await rows(page);
  const button = name => page.getByRole('button', {name,exact:true});
  const field = name => page.locator('.endpoint-fields [name=' + name + ']');
  await button('連線').click();
  await page.locator('.link-row').first().click();
  await button('交換兩端設備與介面').click();
  assert.equal(await field('from').inputValue(),'sw-a');
  assert.equal(await field('fromPort').inputValue(),'Uplink-A');
  await field('from').selectOption('sw-b');
  assert.equal(await field('fromPort').inputValue(),'');
  assert.equal(await field('toPort').inputValue(),'01');
  await button('放棄連線修改').click();
  assert.deepEqual(await rows(page),before);
  assert.equal(await field('from').inputValue(),'core');
  const picker = page.locator('.port-picker').first();
  await picker.locator('summary').click();
  await picker.getByRole('button').click();
  const pick = picker.getByLabel('選用來源介面');
  await pick.waitFor();
  assert.deepEqual(await pick.locator('option').evaluateAll(opts=>opts.slice(1,3).map(o=>[o.value,o.disabled,o.textContent])),[['01',false,'01'],['02',true,'02（已占用）']]);
  await picker.getByLabel('前綴').fill('Gi1/0/');
  await picker.getByRole('button').click();
  await pick.selectOption('Gi1/0/03');
  assert.equal(await field('fromPort').inputValue(),'Gi1/0/03');
  await page.screenshot({path:path.join(owned,'editor.png')});
  await field('vlan').fill('0042');
  await button('儲存連線').click();
  await page.getByText('連線資料已更新',{exact:true}).waitFor();
  await page.reload(); await page.locator('#topology-select').waitFor();
  const saved=(await rows(page)).find(r=>r.project.links.some(l=>l.id==='both')).project;
  assert.deepEqual(saved.links[0],{...fixture.project.links[0],fromPort:'Gi1/0/03',vlan:'0042'});
  assert.deepEqual(saved.governance,fixture.project.governance);
  report.cases.push('P01/P02 numbering, occupied ports, swap, reset, edit and reload');
  await button('匯出').click(); page.once('dialog', d=>d.accept());
  const pending=page.waitForEvent('download'); await button('下載完整 JSON').click();
  const download=await pending, output=path.join(owned,'actual-full.json'); await download.saveAs(output);
  const clean=await context({width:390,height:844});
  await open(clean, JSON.parse(fs.readFileSync(output))); await apply(clean);
  const restored=(await rows(clean)).find(r=>r.project.links.some(l=>l.id==='both')).project;
  assert.deepEqual(canonicalProjectForTransfer(restored),canonicalProjectForTransfer(saved));
  report.cases.push('P04 JSON v2 clean context restore');
  await clean.getByTestId('sidebar').getByRole('button',{name:'連線',exact:true}).click();
  await clean.locator('.link-row').first().click();
  const mobile = clean.locator('.inspector-form:has(.endpoint-fields)');
  await mobile.getByText('來源介面編號',{exact:true}).click();
  await mobile.locator('.port-picker').first().getByLabel('數量',{exact:true}).press('Enter');
  await mobile.getByLabel('選用來源介面').waitFor();
  assert.equal(await mobile.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  await clean.screenshot({path:path.join(owned,'mobile.png')});
  await mobile.getByText('關閉連線編輯').click();
  await clean.getByRole('button',{name:'+ 建立連線',exact:true}).click();
  const dialog = clean.getByRole('dialog');
  await dialog.locator('[name="from"]').selectOption('lab-nas');
  await dialog.locator('[name="to"]').selectOption('core');
  await dialog.locator('[name="fromPort"]').fill('LAN-02');
  await dialog.locator('[name="toPort"]').fill('Gi1/0/03');
  await dialog.getByText('確認新增').click();
  assert.deepEqual(await rows(clean).then(all=>all.find(r=>r.project.links.length===4).project),restored);
  await dialog.locator('[name="toPort"]').fill('Gi1/0/04');
  await dialog.getByText('確認新增').click();
  await dialog.waitFor({state:'detached'});
  await clean.reload(); await clean.locator('#topology-select').waitFor();
  const extra=(await rows(clean)).find(r=>r.project.links.length===5).project.links.at(-1);
  assert.deepEqual([extra.from,extra.to,extra.fromPort,extra.toPort],['lab-nas','core','LAN-02','Gi1/0/04']);
  report.cases.push('P03/P05 narrow keyboard generation, conflict blocked, valid new link saved');
  assert.deepEqual(report.errors, []); assert.deepEqual(report.externalRequests, []);
  for (const [file, before] of Object.entries(hashes)) assert.equal(hash(path.join(source, file)), before);
  report.status = 'PASS';
} catch (error) { report.status = 'FAILED'; report.failure = error.message; throw error; }
finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null) { const closed = once(server, 'close'); server.kill(); await closed; }
  const closed = await new Promise(resolve => { const socket = createConnection({ host: '127.0.0.1', port }); socket.once('connect', () => { socket.destroy(); resolve(false); }); socket.once('error', () => resolve(true)); });
  report.cleanup = closed ? 'PASS: owned browser/server closed, no listener' : 'FAILED: listener remains';
  fs.writeFileSync(path.join(owned, 'server.log'), logs.join('')); fs.writeFileSync(path.join(owned, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ owned, status: report.status, cleanup: report.cleanup, cases: report.cases.length }));
}
