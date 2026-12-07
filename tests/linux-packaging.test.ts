import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  linuxPackageNames,
  packageConfiguration,
} from '../scripts/linux-packaging';

it('declares distro-specific runtime dependencies and standard package architectures', () => {
  const config = packageConfiguration('/tmp/studio-stage', '0.9.1', 'x64');
  expect(config.arch).toBe('amd64');
  expect(config.overrides.deb.depends).toContain('libc6 (>= 2.35)');
  expect(config.overrides.rpm.depends).toContain('libgtk-3.so.0()(64bit)');
  expect(config.overrides.archlinux.depends).toContain('libcups');
  expect(linuxPackageNames('0.9.1', 'x64').archlinux).toBe(
    'open-studio-0.9.1-1-x86_64.pkg.tar.zst',
  );
  expect(linuxPackageNames('0.9.1', 'arm64').deb).toBe(
    'open-studio_0.9.1-1_arm64.deb',
  );
});

it('uses one stable installation location and includes desktop icons without installing user settings', () => {
  const config = packageConfiguration('/tmp/studio-stage', '0.9.1', 'x64');
  const targets = config.contents.map((row) => row.dst);
  expect(targets).toContain('/opt/open-studio');
  expect(targets).toContain('/usr/bin/open-studio');
  expect(targets).toContain(
    '/usr/share/icons/hicolor/512x512/apps/open-studio.png',
  );
  expect(targets.some((path) => /\/home\/|\/etc\//.test(path))).toBe(false);
  expect(readFileSync('assets/linux/open-studio.desktop', 'utf8')).toContain(
    'Icon=open-studio',
  );
  expect(readFileSync('assets/linux/AppRun', 'utf8')).not.toContain(
    '--no-sandbox',
  );
});
