import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { runNode } from './runtime.mjs';

const root = fs.realpathSync.native(path.resolve(import.meta.dirname, '../..'));
const run = path.join(root, '.local/doc-eam-checkpoint', 'build-' + randomUUID()), source = path.join(run, 'source');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const inputs = {};
function read(file) {
  const full = path.resolve(root, file), relative = path.relative(root, full);
  assert.ok(!relative.startsWith('..') && !path.isAbsolute(relative));
  let current = root;
  for (const part of relative.split(path.sep)) { current = path.join(current, part); assert.equal(fs.lstatSync(current).isSymbolicLink(), false); }
  assert.ok(fs.statSync(full).isFile()); return fs.readFileSync(full);
}
function copy(file, target = file) {
  const bytes = read(file), dest = path.join(source, target); assert.ok(dest.startsWith(source + path.sep));
  fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, bytes, { flag: 'wx' }); inputs[target] = { origin: file, sha256: sha(bytes) };
}
function tree(dir) {
  for (const item of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    assert.equal(item.isSymbolicLink(), false); const file = dir + '/' + item.name;
    if (file.startsWith('app/api/') && !'app/api/runtime-capabilities/route.ts'.startsWith(file)) continue;
    if (item.isDirectory()) tree(file); else copy(file);
  }
}
assert.ok(fs.existsSync(path.join(root, 'node_modules/vinext/dist/cli.js')), 'Restore package-lock dependencies before building');
fs.mkdirSync(source, { recursive: true });
for (const dir of ['app', 'db', 'public']) tree(dir);
copy('examples/sean-sie-spine-leaf-demo.json');
for (const file of ['package.json', 'package-lock.json', 'next.config.ts', 'postcss.config.mjs', 'tsconfig.json']) copy(file);
copy('scripts/document-package/vite.config.ts', 'vite.config.ts'); copy('scripts/document-package/profile.mjs', 'profile.mjs');
const result = await runNode([path.join(root, 'node_modules/vinext/dist/cli.js'), 'build'], source);
fs.writeFileSync(path.join(run, 'build.log'), result.log, { flag: 'wx' });
const { log, ...status } = result; void log;
fs.writeFileSync(path.join(run, 'result.json'), JSON.stringify({ source, inputs, ...status, node: process.version, dependencyRoot: path.join(root, 'node_modules'), profile: 'doc-local-beta', limitations: ['Engineering build only; not a portable package', 'No dependency download or install; caller must restore the lock', 'No listener, dotenv, DB or historical snapshot reads'] }, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ run, source, ...status }));
assert.equal(result.exitCode, 0); assert.equal(result.timedOut, false); assert.equal(result.overflow, false);
