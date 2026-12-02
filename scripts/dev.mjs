import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import { resolve } from 'node:path';
import electronPath from 'electron';

const root = resolve(import.meta.dirname, '..');

const server = await createServer({
  configFile: resolve(root, 'vite.config.ts'),
  mode: 'development',
});
await server.listen();
const url = server.resolvedUrls?.local?.[0] ?? 'http://localhost:5173/';
server.printUrls();

let child;
function start() {
  const env = {
    ...process.env,
    VITE_DEV_SERVER_URL: url,
    NODE_ENV: 'development',
  };
  delete env.ELECTRON_RUN_AS_NODE;
  child = spawn(electronPath, [resolve(root, '.')], {
    stdio: 'inherit',
    env,
    windowsHide: false,
  });
  child.on('exit', async (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[electron] exited with ${code}`);
    }
    await server.close();
    process.exit(code ?? 0);
  });
}

start();

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    child?.kill();
    server.close();
    process.exit(0);
  });
}
