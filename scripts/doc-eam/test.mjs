import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { runNode } from './runtime.mjs';
const root = path.resolve(import.meta.dirname, '../..'), out = path.join(root, '.local/doc-eam-checkpoint', 'test-' + randomUUID());
fs.mkdirSync(out, { recursive: true });
const tests = ['dev-doc-001-core', 'dev-doc-001-boundaries', 'dev-doc-001-xlsx', 'dev-doc-001-handover', 'dev-eam-001-core', 'dev-eam-001-persistence', 'dev-eam-002-transfer', 'dev-eam-002-document', 'dev-eam-002-persistence', 'topology-transfer', 'topology-validation', 'dev-sec-002-secret-boundary', 'dev-bta-001-groups', 'topology-layout', 'topology-visibility'].map(name => 'tests/' + name + '.test.mjs');
const commands = [['targeted', ['--test', '--test-concurrency=1', ...tests]], ['tsc', ['node_modules/typescript/bin/tsc', '--noEmit', '--incremental', 'false', '--pretty', 'false']]];
const results = [];
for (const [name, args] of commands) {
  const result = await runNode(args, root); fs.writeFileSync(path.join(out, name + '.log'), result.log, { flag: 'wx' });
  const { log, ...status } = result; void log; results.push({ name, ...status }); console.log(JSON.stringify(results.at(-1)));
}
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ results, historicalReader: 'NOT RUN unless explicitly supplied to individual tests', node: process.version }, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ out })); if (results.some(r => r.exitCode !== 0 || r.timedOut || r.overflow)) process.exitCode = 1;
