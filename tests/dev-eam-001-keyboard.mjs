import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, createConnection } from 'node:net';
import { chromium } from 'playwright';
import { packageEnvironment } from '../scripts/doc-eam/runtime.mjs';

const root = path.resolve(import.meta.dirname, '..'), source = fs.realpathSync(process.argv[2]);
assert.ok(['.local/dev-eam-002', '.local/doc-eam-checkpoint'].some(dir => source.startsWith(path.join(root, dir) + path.sep)));
const owned = path.join(root, '.local/doc-eam-checkpoint', 'keyboard-' + randomUUID()); fs.mkdirSync(owned, { recursive: true });
const inspector = path.join(source, 'app/components/EquipmentGovernanceInspector.tsx');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const report = { ticket: 'DEV_EAM_001', defect: 'EAM-QA-01', status: 'RUNNING', source, inspectorSha256: sha(inspector), cases: [], errors: [], externalRequests: [], cleanup: 'NOT RUN' };
report.runnerSha256 = sha(import.meta.filename);
fs.copyFileSync(import.meta.filename, path.join(owned, 'runner.mjs'), fs.constants.COPYFILE_EXCL);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const reserve = createServer(); reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening'); const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve)); assert.notEqual(port, 4317);
let server, browser; const logs = [];
try {
  server = spawn(process.execPath, [path.join(root, 'tests/fixtures/dev-eam-002/http.mjs'), source, owned], { cwd: source, env: { ...packageEnvironment(process.env), EAM_TEST_PORT: String(port) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', chunk => logs.push(chunk.toString())); server.stderr.on('data', chunk => logs.push(chunk.toString())); report.pid = server.pid; report.port = port;
  for (let i = 0; i < 200 && !logs.join('').includes('EAM_READY'); i++) { assert.equal(server.exitCode, null); await sleep(100); }
  assert.ok(logs.join('').includes('EAM_READY'));
  browser = await chromium.launch({ headless: true }); const context = await browser.newContext({ viewport: { width: 1280, height: 900 } }); const origin = `http://127.0.0.1:${port}`;
  await context.route('**/*', async route => { if (/^https?:/.test(route.request().url()) && new URL(route.request().url()).origin !== origin) { report.externalRequests.push('external'); await route.abort(); } else await route.continue(); });
  await context.addInitScript(() => {
    globalThis.__focusAttempts = [];
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function(...args) { if (this.closest('.equipment-governance')) globalThis.__focusAttempts.push({ tag: this.tagName, disabled: this.matches(':disabled'), connected: this.isConnected }); return focus.apply(this, args); };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, ...args) { if (globalThis.__eamFailNext && value?.project?.governance) { globalThis.__eamFailNext = false; throw new DOMException('Synthetic storage abort', 'QuotaExceededError'); } return put.call(this, value, ...args); };
  });
  const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => report.errors.push(error.message));
  await page.goto(origin); await page.locator('#topology-select').waitFor();
  const graph = { devices: [{ id: 'focus-1', name: 'Synthetic focus device', type: 'switch', x: 80, y: 100 }], links: [], groups: [] };
  await page.getByRole('button', { name: '匯入', exact: true }).click();
  await page.locator('.file-drop-zone input[type=file]').setInputFiles({ name: 'focus.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(graph)) });
  await page.locator('.import-warning-ack input').check(); await page.getByRole('button', { name: '確認寫入', exact: true }).click();
  await page.getByRole('dialog', { name: '匯入拓樸', exact: true }).waitFor({ state: 'detached' });
  await page.locator('.device-row').filter({ hasText: 'Synthetic focus device' }).click(); await page.locator('.equipment-governance summary').click();
  const gov = page.locator('.equipment-governance'), kind = gov.getByRole('combobox', { name: '記錄分類', exact: true });
  async function press(name) { const button = gov.getByRole('button', { name, exact: true }); await button.focus(); await page.keyboard.press('Enter'); }
  async function focused() { for (let i = 0; i < 40; i++) { if (await kind.evaluate(el => document.activeElement === el)) return true; await sleep(50); } return false; }
  async function rows() { return page.evaluate(async () => { const open = indexedDB.open('nettopo-studio-db'); const db = await new Promise((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); }); const req = db.transaction('topologies').objectStore('topologies').getAll(); const result = await new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); }); db.close(); return result; }); }
  await kind.selectOption('individual'); await gov.getByLabel('資產編號', { exact: true }).fill('001'); await gov.getByLabel('變更理由', { exact: true }).fill('Synthetic keyboard save');
  await press('預覽變更'); await gov.getByRole('button', { name: '確認保存治理', exact: true }).waitFor();
  await page.evaluate(() => { globalThis.__focusAttempts = []; }); await press('確認保存治理');
  await gov.getByText('已保存（本機紀錄，未認證）。', { exact: true }).waitFor();
  report.keyboardSaveFocus = await focused(); report.focusAttempts = await page.evaluate(() => globalThis.__focusAttempts);
  assert.equal(report.keyboardSaveFocus, true, 'Saved governance must return focus to record kind');
  assert.ok(report.focusAttempts.some(attempt => attempt.tag === 'SELECT' && !attempt.disabled && attempt.connected)); report.cases.push('keyboard save returns focus after enabled commit');
  await gov.getByLabel('保管單位', { exact: true }).fill('Synthetic unit'); await gov.getByLabel('變更理由', { exact: true }).fill('Synthetic cancel');
  const beforeCancel = await rows(); await press('預覽變更'); await press('取消變更');
  await gov.locator('.eam-preview').waitFor({ state: 'detached' }); assert.deepEqual(await rows(), beforeCancel); report.cases.push('keyboard cancel removes preview with zero writes');
  await gov.getByRole('combobox', { name: '生命週期', exact: true }).selectOption('inUse');
  await gov.getByLabel('變更理由', { exact: true }).fill(''); await press('預覽變更');
  assert.equal(await gov.getByLabel('變更理由', { exact: true }).evaluate(el => document.activeElement === el), true); report.cases.push('required reason error focuses field');
  await gov.getByLabel('變更理由', { exact: true }).fill('Synthetic retry'); await press('預覽變更');
  await page.evaluate(() => { globalThis.__eamFailNext = true; }); await press('確認保存治理');
  await gov.getByText('本機儲存失敗，原資料已保留，可重試同一次確認。', { exact: true }).waitFor();
  await press('確認保存治理'); await gov.getByText('已保存（本機紀錄，未認證）。', { exact: true }).waitFor();
  assert.equal(await focused(), true); report.cases.push('IO retry success returns focus');
  await page.screenshot({ path: path.join(owned, 'saved-focus.png'), fullPage: true });
  assert.equal(sha(inspector), report.inspectorSha256); assert.deepEqual(report.errors, []); assert.deepEqual(report.externalRequests, []); report.status = 'PASS';
} catch (error) { report.status = 'FAILED'; report.failure = error.message; throw error; }
finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null) { const closed = once(server, 'close'); server.kill(); await closed; }
  const closed = await new Promise(resolve => { const socket = createConnection({ host: '127.0.0.1', port }); socket.once('connect', () => { socket.destroy(); resolve(false); }); socket.once('error', () => resolve(true)); });
  report.cleanup = closed ? 'PASS: owned browser/server closed, no listener' : 'FAILED: listener remains';
  fs.writeFileSync(path.join(owned, 'server.log'), logs.join('')); fs.writeFileSync(path.join(owned, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ owned, status: report.status, cases: report.cases.length, cleanup: report.cleanup }));
}
