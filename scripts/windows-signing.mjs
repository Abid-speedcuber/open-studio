// marjuk06 start
import { spawnSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

const DEFAULT_TIMESTAMP_URL = 'http://timestamp.digicert.com';

async function findSigntool() {
  if (process.env.STUDIO_SIGNTOOL) {
    return process.env.STUDIO_SIGNTOOL;
  }

  const kitsBin = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  try {
    const versions = (await readdir(kitsBin, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && /^\d+\./.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .reverse();

    for (const version of versions) {
      const candidate = join(kitsBin, version, 'x64', 'signtool.exe');
      try {
        await stat(candidate);
        return candidate;
      } catch {
        // Check older Windows SDK versions.
      }
    }
  } catch {
    // Windows SDK not installed under the default Program Files path.
  }

  return 'signtool.exe';
}

export function isWindowsSigningConfigured() {
  return Boolean(
    process.env.STUDIO_SIGN_COMMAND || process.env.STUDIO_CERT_FILE,
  );
}

export async function signWindowsBinary(filePath) {
  if (process.platform !== 'win32' || !isWindowsSigningConfigured()) {
    return false;
  }

  const customCommand = process.env.STUDIO_SIGN_COMMAND?.trim();
  if (customCommand) {
    const commandLine = customCommand.includes('{file}')
      ? customCommand.replaceAll('{file}', `"${filePath}"`)
      : `${customCommand} "${filePath}"`;

    const result = spawnSync('cmd.exe', ['/d', '/s', '/c', commandLine], {
      stdio: 'inherit',
      shell: false,
      windowsHide: true,
    });

    if (result.error || result.status !== 0) {
      throw new Error(
        `Code signing failed for ${filePath}: ${result.error?.message || `exit code ${result.status}`}`,
      );
    }

    return true;
  }

  const signtool = await findSigntool();
  const timestampUrl =
    process.env.STUDIO_TIMESTAMP_URL || DEFAULT_TIMESTAMP_URL;
  const args = [
    'sign',
    '/fd',
    'SHA256',
    '/tr',
    timestampUrl,
    '/td',
    'SHA256',
    '/f',
    process.env.STUDIO_CERT_FILE,
  ];

  if (process.env.STUDIO_CERT_PASSWORD) {
    args.push('/p', process.env.STUDIO_CERT_PASSWORD);
  }

  args.push(filePath);

  const result = spawnSync(signtool, args, {
    stdio: 'inherit',
    shell: false,
    windowsHide: true,
  });

  if (result.error || result.status !== 0) {
    throw new Error(
      `signtool failed for ${filePath}: ${result.error?.message || `exit code ${result.status}`}`,
    );
  }

  return true;
}

export async function getNsisUninstFinalizeCommand() {
  if (process.platform !== 'win32' || !isWindowsSigningConfigured()) {
    return null;
  }

  const customCommand = process.env.STUDIO_SIGN_COMMAND?.trim();
  if (customCommand) {
    return customCommand.includes('{file}')
      ? customCommand.replaceAll('{file}', '"%1"')
      : `${customCommand} "%1"`;
  }

  const signtool = await findSigntool();
  const timestampUrl =
    process.env.STUDIO_TIMESTAMP_URL || DEFAULT_TIMESTAMP_URL;
  const parts = [
    `"${signtool}"`,
    'sign',
    '/fd',
    'SHA256',
    '/tr',
    timestampUrl,
    '/td',
    'SHA256',
    '/f',
    `"${process.env.STUDIO_CERT_FILE}"`,
  ];

  if (process.env.STUDIO_CERT_PASSWORD) {
    parts.push('/p', `"${process.env.STUDIO_CERT_PASSWORD}"`);
  }

  parts.push('"%1"');
  return parts.join(' ');
}
// marjuk06end
