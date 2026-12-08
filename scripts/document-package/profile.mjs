import { createHash } from 'node:crypto';

export const DOC_PROFILE = Object.freeze({
  profile: 'doc-local-beta', origin: 'http://127.0.0.1:4317', storage: 'indexeddb/local', auth: 'disabled',
  devIdentity: false, demoSeed: false, externalOrigins: [], allowedApi: ['/api/runtime-capabilities'],
  workerSource: 'app/lib/document-reader.worker.ts',
});
export const DOC_PROFILE_SHA = createHash('sha256').update(JSON.stringify(DOC_PROFILE)).digest('hex');
