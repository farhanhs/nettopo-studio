import { validateBetaRequest, betaSecurityHeaders } from '../../app/lib/server/local-beta-request.ts';
import { DOC_PROFILE } from '../../scripts/document-package/profile.mjs';
export { betaSecurityHeaders };

const deny = (status = 404, error = 'BTA_API_DENIED') => ({ allow: false, status, error });

// Called with IncomingMessage.url before constructing a URL/Request.
export function acceptsRawWorkerTarget(rawTarget, destination, worker) {
  if (destination !== 'worker' && rawTarget !== worker.publicUrl) return true;
  return destination === 'worker' && rawTarget === worker.publicUrl;
}

export function validateDocRequest(request, runtime, rawTarget, worker) {
  if (request.headers.get('sec-fetch-dest') !== 'worker' && rawTarget !== worker.publicUrl
    && new URL(request.url).pathname !== worker.publicUrl) {
    return validateBetaRequest(request, runtime);
  }
  if (runtime.peer !== '127.0.0.1' || request.headers.get('host') !== '127.0.0.1:4317'
    || new URL(request.url).origin !== DOC_PROFILE.origin) return deny(421, 'BTA_HOST_DENIED');
  const origin = request.headers.get('origin'), site = request.headers.get('sec-fetch-site');
  if ((origin !== null && origin !== DOC_PROFILE.origin) || ['same-site', 'cross-site'].includes(site)) return deny(403, 'BTA_ORIGIN_DENIED');
  if (rawTarget !== worker.publicUrl || request.url !== DOC_PROFILE.origin + worker.publicUrl
    || !['GET', 'HEAD'].includes(request.method) || site !== 'same-origin'
    || request.headers.get('sec-fetch-dest') !== 'worker'
    || !['same-origin', 'cors'].includes(request.headers.get('sec-fetch-mode'))
    || ['x-nettopo-user-email', 'x-nettopo-dev-user-email', 'x-nettopo-beta-control'].some(name => request.headers.has(name))) return deny();
  return { allow: true, kind: 'worker' };
}

export function docWorkerResponse(method, binding) {
  return new Response(method === 'HEAD' ? null : binding.bytes, {
    status: 200, headers: { ...betaSecurityHeaders(), 'Content-Type': binding.asset.mediaType },
  });
}
