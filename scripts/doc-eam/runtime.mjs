import { spawn } from 'node:child_process';

// Build/test only. This does not start a listener or load dotenv files.
export function packageEnvironment(source) {
  const os = Object.fromEntries(Object.entries(source).filter(([key]) => /^(systemroot|windir|path|pathext|comspec|temp|tmp|userprofile|localappdata|appdata)$/i.test(key)));
  return { ...os, NODE_ENV: 'production', NETTOPO_RUNTIME: 'node', NETTOPO_RUNTIME_PROFILE: 'local-beta',
    NETTOPO_AUTH_MODE: 'disabled', NETTOPO_STORAGE_MODE: 'indexeddb', NEXT_PUBLIC_TOPOLOGY_STORAGE: 'local', NEXT_PUBLIC_LOCAL_BETA: '1',
    HOST: '127.0.0.1', PORT: '4317', NETTOPO_ENABLE_DEMO_SEED: '0', NETTOPO_ENABLE_DEV_IDENTITY_HEADER: '0',
    NEXT_TELEMETRY_DISABLED: '1', VITE_TELEMETRY_DISABLED: '1', NO_UPDATE_NOTIFIER: '1', CI: 'true' };
}

export async function runNode(args, cwd, timeout = 240000) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, { cwd, env: packageEnvironment(process.env), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = []; let size = 0, timedOut = false, overflow = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeout);
    const collect = data => { size += data.length; if (size <= 20 * 1024 * 1024) chunks.push(data); else { overflow = true; child.kill(); } };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    child.on('error', () => { clearTimeout(timer); resolve({ exitCode: null, spawnFailed: true, timedOut, overflow, log: Buffer.concat(chunks) }); });
    child.on('close', exitCode => { clearTimeout(timer); resolve({ exitCode, spawnFailed: false, timedOut, overflow, log: Buffer.concat(chunks) }); });
  });
}
