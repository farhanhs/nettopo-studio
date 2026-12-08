import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { acceptsRawWorkerTarget, validateDocRequest, betaSecurityHeaders, docWorkerResponse } from '../../../packaging/portable/worker-gate.mjs';
import { runtimePolicySummary, validateRuntimePolicy } from '../../../app/lib/server/runtime-policy.ts';

const root = path.resolve(import.meta.dirname, '../../..');
const source = fs.realpathSync(process.argv[2]), run = path.dirname(source), owned = fs.realpathSync(process.argv[3]);
for (const target of [source, owned]) assert.ok(['.local/dev-eam-002', '.local/doc-eam-checkpoint'].some(dir => target.startsWith(path.join(root, dir) + path.sep)));
const port = Number(process.env.EAM_TEST_PORT); assert.ok(port >= 1024 && port !== 4317);
const origin = `http://127.0.0.1:${port}`, canonical = 'http://127.0.0.1:4317';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const map = JSON.parse(fs.readFileSync(path.join(run, 'doc-build-map.json')));
assert.equal(map.sourceEntry, 'app/lib/document-reader.worker.ts');
assert.equal(sha(fs.readFileSync(path.join(source, map.sourceEntry))), map.sourceSha256);
const bytes = fs.readFileSync(path.join(source, map.outputPath)); assert.equal(sha(bytes), map.sha256); assert.equal(bytes.length, map.size);
const binding = { bytes, asset: { publicUrl: map.publicUrl, packagePath: map.outputPath, mediaType: map.mediaType } };
const assets = new Map(), files = new Map(), types = { '.js': ['script', 'text/javascript'], '.css': ['style', 'text/css'], '.svg': ['image', 'image/svg+xml'], '.png': ['image', 'image/png'], '.ico': ['image', 'image/x-icon'], '.woff2': ['font', 'font/woff2'] };
function inventory(dir, base) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name); assert.equal(fs.lstatSync(file).isSymbolicLink(), false);
    if (entry.isDirectory()) inventory(file, base);
    else if (types[path.extname(file)]) { const url = '/' + path.relative(base, file).replaceAll('\\', '/'); if (url === map.publicUrl) continue; assets.set(url, types[path.extname(file)][0]); files.set(url, { file, mime: types[path.extname(file)][1] }); }
  }
}
inventory(path.join(source, 'dist/client'), path.join(source, 'dist/client'));
if (fs.existsSync(path.join(source, 'public'))) inventory(path.join(source, 'public'), path.join(source, 'public'));
const evidence = { kind: 'DEV synthetic HTTP fixture, not package startup', workerRequests: [], networkDenied: 0 };
const save = () => fs.writeFileSync(path.join(owned, 'http.json'), JSON.stringify(evidence, null, 2));
globalThis.fetch = async () => { evidence.networkDenied++; save(); throw new Error('EAM_FIXTURE_NETWORK_DENIED'); };
const worker = (await import(pathToFileURL(path.join(source, 'dist/server/index.js')).href)).default;
const policy = runtimePolicySummary(validateRuntimePolicy(process.env));
const server = createServer(async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { ...betaSecurityHeaders(), 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  try {
    if (req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== `127.0.0.1:${port}`) { send(421, { error: 'EAM_HOST_DENIED' }); return; }
    const headers = new Headers(); for (const [key, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
    if (!acceptsRawWorkerTarget(req.url, headers.get('sec-fetch-dest'), binding.asset)) { send(404, { error: 'EAM_WORKER_DENIED' }); return; }
    if (headers.get('sec-fetch-dest') === 'worker') evidence.workerRequests.push({ exact: req.url === map.publicUrl, site: headers.get('sec-fetch-site'), mode: headers.get('sec-fetch-mode') });
    // Only the isolated test origin is translated; no 4317 socket is opened or contacted.
    headers.set('host', '127.0.0.1:4317'); if (headers.get('origin') === origin) headers.set('origin', canonical);
    const request = new Request(new URL(req.url, canonical), { method: req.method, headers });
    const decision = validateDocRequest(request, { peer: '127.0.0.1', assets, controlAuthorized: false }, req.url, binding.asset);
    if (!decision.allow) { send(decision.status, { error: decision.error }); return; }
    if (decision.kind === 'capabilities') { send(200, policy); return; }
    let response;
    if (decision.kind === 'worker') response = docWorkerResponse(req.method, binding);
    else if (decision.kind === 'asset') { const asset = files.get(new URL(request.url).pathname); response = new Response(req.method === 'HEAD' ? null : fs.readFileSync(asset.file), { headers: { 'Content-Type': asset.mime } }); }
    else response = typeof worker === 'function' ? await worker(request) : await worker.fetch(request, {}, { waitUntil() {}, passThroughOnException() {} });
    res.writeHead(response.status, { ...betaSecurityHeaders(), 'Content-Type': response.headers.get('content-type') ?? 'text/html' });
    if (!response.body || req.method === 'HEAD') res.end(); else Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res);
  } catch { send(500, { error: 'EAM_FIXTURE_FAILED' }); } finally { save(); }
});
server.listen(port, '127.0.0.1', () => { save(); console.log('EAM_READY'); });
