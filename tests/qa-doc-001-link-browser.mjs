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
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/qa-doc-001/doc-link-r1.json', import.meta.url)));

const root = path.resolve(import.meta.dirname, '..'), source = fs.realpathSync(process.argv[2]);
assert.ok(source.startsWith(path.join(root, '.local/doc-eam-checkpoint') + path.sep));
const owned = path.join(root, '.local/doc-eam-checkpoint', 'qa-doc-link-browser-' + randomUUID()); fs.mkdirSync(owned, { recursive: true });
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const hashes = Object.fromEntries(['app/components/import/ImportPreviewModal.tsx', 'app/globals.css'].map(file => [file, hash(path.join(source, file))]));
const report = { ticket: 'QA_DOC_001/DOC-LINK-R1', status: 'RUNNING', source, hashes, cases: [], errors: [], externalRequests: [], layouts: [], cleanup: 'NOT RUN' };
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
  async function apply(page) { await acknowledge(page); await page.getByRole('button', { name: '確認寫入', exact: true }).click(); await page.getByRole('dialog', { name: '匯入拓樸', exact: true }).waitFor({ state: 'detached' }); }
  async function linksTab(page) { await page.locator('.import-preview-tabs').getByRole('button', { name: '連線', exact: true }).click(); }
  async function checkRows(page, project) {
    assert.equal(await page.locator('.link-import-row').count(), project.links.length);
    for (const [i, link] of project.links.entries()) {
      const row = page.locator('.link-import-row').nth(i), ends = row.locator('.link-import-endpoint');
      for (const [j, [id, portValue, direction]] of [[link.from, link.fromPort, '來源'], [link.to, link.toPort, '目的']].entries()) {
        const end = ends.nth(j), device = project.devices.find(d => d.id === id);
        assert.equal(await end.locator('.link-import-label').textContent(), direction + '設備');
        assert.equal(await end.locator('strong').textContent(), device?.name ?? '未解析設備');
        assert.equal(await end.locator('.link-import-id').textContent(), '預覽 ID：' + id);
        assert.equal(await end.locator('dt').textContent(), direction + '埠'); assert.equal(await end.locator('dd').textContent(), portValue || '未提供');
      }
      assert.deepEqual(await row.locator('.link-import-details dd').allTextContents(), [link.kind, link.vlan || '未提供', link.speed || '未提供']);
    }
  }
  async function layout(page, width) {
    await page.setViewportSize({ width, height: 900 });
    const result = await page.locator('.import-preview-body').evaluate(el => {
      const failures = [], body = el.getBoundingClientRect();
      if (el.scrollWidth > el.clientWidth + 1) failures.push('horizontal overflow');
      for (const node of el.querySelectorAll('.link-import-row, .link-import-endpoint, strong, .link-import-id, dt, dd')) {
        const r = node.getBoundingClientRect(), css = getComputedStyle(node);
        if (r.left < body.left - 1 || r.right > body.right + 1 || node.scrollWidth > node.clientWidth + 1) failures.push('width overflow');
        if (css.textOverflow === 'ellipsis' || css.whiteSpace === 'nowrap' || css.webkitLineClamp !== 'none') failures.push('text truncation');
        if (node.scrollHeight > node.clientHeight + 1) failures.push('height clipping');
      }
      const boxes = [...el.querySelectorAll('.link-import-row')].map(n => n.getBoundingClientRect());
      if (boxes.some((r, i) => i && r.top < boxes[i - 1].bottom - 1)) failures.push('row overlap');
      const pairs = [...el.querySelectorAll('.link-import-row')].map(row => [...row.querySelectorAll('.link-import-endpoint')].map(n => n.getBoundingClientRect()));
      const ends = pairs[0];
      if (pairs.some(([a,b]) => !(b.left >= a.right - 1 || b.top >= a.bottom - 1))) failures.push('endpoint overlap');
      return { failures, bodyWidth: body.width, firstRowHeight: boxes[0].height, stacked: ends[1].top >= ends[0].bottom - 1 };
    });
    assert.deepEqual(result.failures, []); if (width === 390) assert.equal(result.stacked, true);
    report.layouts.push({ width, ...result }); await page.screenshot({ path: path.join(owned, `links-${width}.png`), fullPage: true });
    for (const name of ['取消', '確認寫入']) { const button = page.getByRole('button', { name, exact: true }); await button.scrollIntoViewIfNeeded(); assert.equal(await button.isVisible(), true); }
  }
  const page = await context({ width: 1280, height: 900 }), project = structuredClone(fixture.project);
  const existing = structuredClone(project); existing.devices[0] = { ...existing.devices[0], name: fixture.canvasDecoy.name };
  await open(page, existing); await apply(page); const baseline = await rows(page);
  await page.evaluate(() => { globalThis.__linkWrites = 0; });
  await open(page, project); await linksTab(page); await checkRows(page, project);
  assert.equal((await page.locator('.import-preview-body').innerText()).includes(fixture.canvasDecoy.name), false);
  assert.deepEqual(await rows(page), baseline); assert.equal(await page.evaluate(() => globalThis.__linkWrites), 0);
  report.cases.push('L01 preview-only names and distinct IDs; L02 all four port combinations, 01 and details');
  assert.equal(await page.getByRole('button', { name: '確認寫入', exact: true }).isDisabled(), true);
  await acknowledge(page); assert.equal(await page.getByRole('button', { name: '確認寫入', exact: true }).isEnabled(), true);
  await layout(page, 1280); await layout(page, 390);
  await page.getByRole('button', { name: '取消', exact: true }).click(); assert.deepEqual(await rows(page), baseline); assert.equal(await page.evaluate(() => globalThis.__linkWrites), 0);
  report.cases.push('L03 desktop/390px nontruncation and accessible actions; L04 cancel zero write');
  const bad = structuredClone(project); bad.links[0].to = fixture.missingTargetId;
  await open(page, bad); await linksTab(page); await checkRows(page, bad); await acknowledge(page);
  assert.equal(await page.getByRole('button', { name: '確認寫入', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: '取消', exact: true }).click(); assert.deepEqual(await rows(page), baseline); assert.equal(await page.evaluate(() => globalThis.__linkWrites), 0);
  report.cases.push('L01 unresolved stays labelled and blocking; L04 acknowledgement cannot override');
  await open(page, project); await linksTab(page); await apply(page);
  await page.reload(); await page.locator('#topology-select').waitFor();
  const saved = (await rows(page)).find(row => row.project.devices[0]?.name === project.devices[0].name); assert.ok(saved);
  assert.deepEqual(saved.project.links, project.links);
  await page.getByRole('button', { name: '匯出', exact: true }).click(); page.once('dialog', d => d.accept());
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: '下載完整 JSON', exact: true }).click();
  const download = await pending, output = path.join(owned, 'actual-full.json'); await download.saveAs(output);
  const envelope = JSON.parse(fs.readFileSync(output)); assert.equal(envelope.sharing, 'full'); assert.deepEqual(envelope.project.links, project.links);
  const clean = await context({ width: 390, height: 900 }); await open(clean, envelope); await linksTab(clean); await checkRows(clean, envelope.project); await apply(clean);
  await clean.reload(); await clean.locator('#topology-select').waitFor();
  const restored = (await rows(clean)).find(row => row.project.links.length === 4); assert.ok(restored);
  assert.deepEqual(canonicalProjectForTransfer(restored.project), canonicalProjectForTransfer(envelope.project));
  report.cases.push('L04 actual full download, clean context restore/reload preserves endpoint IDs and each port');
  const docBefore = await rows(clean); await clean.evaluate(() => { globalThis.__linkWrites = 0; });
  async function documentPreview() {
    await clean.getByRole('button', { name: '匯入', exact: true }).click();
    await clean.getByRole('button', { name: 'Excel / 來源文件', exact: true }).click();
    await clean.getByLabel('來源文件', { exact: true }).setInputFiles({ name: 'synthetic-handover.md', mimeType: 'text/plain', buffer: Buffer.from('| id | name | type |\n| --- | --- | --- |\n| raw-west-004 | QA DOC West | switch |\n| raw-east-009 | QA DOC East | router |\n\n| from | to | kind | fromPort | toPort |\n| --- | --- | --- | --- | --- |\n| raw-west-004 | raw-east-009 | wired | 01 | 07 |\n\n| id | name | kind | color |\n| --- | --- | --- | --- |\n| qa-room | QA Room | site | #334455 |') });
    await clean.getByText('synthetic-handover.md', { exact: true }).waitFor();
    for (const [index, kind] of [[1, 'link'], [2, 'group']]) {
      const sheet = clean.locator('.document-sheet').nth(index);
      await sheet.locator(':scope > label.check-row input').check(); await sheet.getByLabel('資料種類').selectOption(kind);
    }
    await clean.getByRole('button', { name: '產生預覽', exact: true }).click();
    await clean.getByRole('combobox', { name: '匯入策略', exact: true }).waitFor(); await linksTab(clean);
  }
  await documentPreview();
  const docEnds = clean.locator('.link-import-row').first().locator('.link-import-endpoint');
  assert.deepEqual(await docEnds.locator('strong').allTextContents(), ['QA DOC West', 'QA DOC East']);
  assert.deepEqual(await docEnds.locator('dd').allTextContents(), ['01', '07']);
  const docIds = (await docEnds.locator('.link-import-id').allTextContents()).map(text => text.replace('預覽 ID：', ''));
  assert.notEqual(docIds[0], docIds[1]); assert.ok(!docIds.includes('raw-west-004') && !docIds.includes('raw-east-009')); for (const id of docIds) assert.match(id, /^doc:/);
  assert.deepEqual(await rows(clean), docBefore); assert.equal(await clean.evaluate(() => globalThis.__linkWrites), 0);
  await clean.getByRole('button', { name: '取消', exact: true }).click();
  assert.deepEqual(await rows(clean), docBefore); assert.equal(await clean.evaluate(() => globalThis.__linkWrites), 0);
  await documentPreview(); await apply(clean); await clean.reload(); await clean.locator('#topology-select').waitFor();
  const docSaved = (await rows(clean)).find(row => row.project.devices.some(d => d.name === 'QA DOC West'));
  assert.ok(docSaved); assert.deepEqual([docSaved.project.links[0].from, docSaved.project.links[0].to], docIds);
  assert.deepEqual([docSaved.project.links[0].fromPort, docSaved.project.links[0].toPort], ['01', '07']);
  await clean.getByRole('button', { name: '匯出', exact: true }).click(); clean.once('dialog', d => d.accept());
  const docPending = clean.waitForEvent('download'); await clean.getByRole('button', { name: '下載完整 JSON', exact: true }).click();
  const docDownload = await docPending, docOutput = path.join(owned, 'actual-document-full.json'); await docDownload.saveAs(docOutput);
  const docEnvelope = JSON.parse(fs.readFileSync(docOutput));
  const docClean = await context({ width: 390, height: 900 }); await open(docClean, docEnvelope); await linksTab(docClean); await checkRows(docClean, docEnvelope.project); await apply(docClean);
  await docClean.reload(); await docClean.locator('#topology-select').waitFor();
  const docRestored = (await rows(docClean)).find(row => row.project.devices.some(d => d.name === 'QA DOC West'));
  assert.deepEqual(canonicalProjectForTransfer(docRestored.project), canonicalProjectForTransfer(docEnvelope.project));
  report.cases.push('L01/L04 actual Markdown Worker preview IDs are not raw customer IDs; cancel zero-write, apply/reload/full download/clean restore');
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
