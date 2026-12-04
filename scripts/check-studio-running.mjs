import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform === 'linux') {
  for (const entry of await readdir('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    let args;
    try {
      args = (await readFile(join('/proc', entry, 'cmdline'), 'utf8'))
        .split('\0')
        .filter(Boolean);
    } catch {
      continue;
    }
    const executable = args[0] || '';
    const studio =
      executable.startsWith(join(root, 'release') + '/') &&
      executable.endsWith('/open-studio');
    const development =
      executable === join(root, 'node_modules/electron/dist/electron');
    if (
      (studio || development) &&
      !args.some((arg) => arg.startsWith('--type='))
    ) {
      console.error(
        `Open Studio is already running (PID ${entry}):\n${executable}\n\nStop any recording and close that window, then run ./run.sh again.\nThe launcher will rebuild and run the current workspace. No process was stopped.`,
      );
      process.exit(1);
    }
  }
}
