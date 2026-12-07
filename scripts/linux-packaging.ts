import { join } from 'node:path';

export const linuxArchitectures = {
  x64: { go: 'amd64', deb: 'amd64', linux: 'x86_64' },
  arm64: { go: 'arm64', deb: 'arm64', linux: 'aarch64' },
} as const;

export const linuxDependencies = {
  deb: [
    'libc6 (>= 2.35)',
    'libasound2t64 | libasound2 (>= 1.0.17)',
    'libatk-bridge2.0-0',
    'libatk1.0-0',
    'libatspi2.0-0',
    'libcairo2',
    'libcups2',
    'libdbus-1-3',
    'libdrm2',
    'libexpat1',
    'libgbm1',
    'libglib2.0-0',
    'libgtk-3-0',
    'libnspr4',
    'libnss3',
    'libpango-1.0-0',
    'libstdc++6 (>= 11)',
    'libgcc-s1',
    'libx11-6',
    'libxcb1',
    'libxcomposite1',
    'libxdamage1',
    'libxext6',
    'libxfixes3',
    'libxkbcommon0',
    'libxrandr2',
    'libudev1',
    'libsecret-1-0',
    'xdg-utils',
  ],
  // Soname dependencies survive Fedora package renames (for example ATK).
  rpm: [
    'libc.so.6(GLIBC_2.35)(64bit)',
    'libasound.so.2()(64bit)',
    'libatk-1.0.so.0()(64bit)',
    'libatk-bridge-2.0.so.0()(64bit)',
    'libatspi.so.0()(64bit)',
    'libcairo.so.2()(64bit)',
    'libcups.so.2()(64bit)',
    'libdbus-1.so.3()(64bit)',
    'libdrm.so.2()(64bit)',
    'libexpat.so.1()(64bit)',
    'libgbm.so.1()(64bit)',
    'libglib-2.0.so.0()(64bit)',
    'libgtk-3.so.0()(64bit)',
    'libnspr4.so()(64bit)',
    'libnss3.so()(64bit)',
    'libpango-1.0.so.0()(64bit)',
    'libstdc++.so.6()(64bit)',
    'libgcc_s.so.1()(64bit)',
    'libX11.so.6()(64bit)',
    'libxcb.so.1()(64bit)',
    'libXcomposite.so.1()(64bit)',
    'libXdamage.so.1()(64bit)',
    'libXext.so.6()(64bit)',
    'libXfixes.so.3()(64bit)',
    'libxkbcommon.so.0()(64bit)',
    'libXrandr.so.2()(64bit)',
    'libudev.so.1()(64bit)',
    'libsecret-1.so.0()(64bit)',
    'xdg-utils',
  ],
  archlinux: [
    'glibc>=2.35',
    'alsa-lib',
    'at-spi2-core',
    'cairo',
    'libcups',
    'dbus',
    'expat',
    'gtk3',
    'libdrm',
    'libx11',
    'libxcb',
    'libxcomposite',
    'libxdamage',
    'libxext',
    'libxfixes',
    'libxkbcommon',
    'libxrandr',
    'mesa',
    'nspr',
    'nss',
    'pango',
    'gcc-libs',
    'systemd-libs',
    'libsecret',
    'xdg-utils',
  ],
};

export function packageConfiguration(
  stage: string,
  version: string,
  arch: keyof typeof linuxArchitectures,
) {
  return {
    name: 'open-studio',
    arch: linuxArchitectures[arch].go,
    platform: 'linux',
    version,
    release: '1',
    section: 'sound',
    priority: 'optional',
    maintainer:
      'Open Studio contributors <219267497+Abid-speedcuber@users.noreply.github.com>',
    homepage: 'https://github.com/Abid-speedcuber/open-studio',
    license: 'MIT',
    description:
      'Self-hosted podcast recording and live production.\nRecord separate participant tracks locally and connect browser guests, with optional OBS output.',
    contents: [
      { src: join(stage, 'app'), dst: '/opt/open-studio', type: 'tree' },
      // nFPM's Arch writer expects POSIX setuid bits, not Go's os.ModeSetuid.
      // package-linux moves this helper outside the tree for that format only.
      {
        src: join(stage, 'chrome-sandbox'),
        dst: '/opt/open-studio/chrome-sandbox',
        packager: 'archlinux',
        file_info: { mode: 0o4755 },
      },
      {
        src: join(stage, 'open-studio'),
        dst: '/usr/bin/open-studio',
        file_info: { mode: 0o755 },
      },
      {
        src: join(stage, 'open-studio.desktop'),
        dst: '/usr/share/applications/open-studio.desktop',
        file_info: { mode: 0o644 },
      },
      {
        src: join(stage, 'open-studio.svg'),
        dst: '/usr/share/icons/hicolor/scalable/apps/open-studio.svg',
        file_info: { mode: 0o644 },
      },
      {
        src: join(stage, 'open-studio.png'),
        dst: '/usr/share/icons/hicolor/512x512/apps/open-studio.png',
        file_info: { mode: 0o644 },
      },
      {
        src: join(stage, 'io.github.abidspeedcuber.OpenStudio.metainfo.xml'),
        dst: '/usr/share/metainfo/io.github.abidspeedcuber.OpenStudio.metainfo.xml',
        file_info: { mode: 0o644 },
      },
    ],
    overrides: Object.fromEntries(
      Object.entries(linuxDependencies).map(([format, depends]) => [
        format,
        { depends },
      ]),
    ),
    deb: { compression: 'zstd' },
    rpm: { compression: 'gzip' },
    archlinux: { packager: 'Open Studio contributors' },
  };
}

export function linuxPackageNames(
  version: string,
  arch: keyof typeof linuxArchitectures,
) {
  const names = linuxArchitectures[arch];
  return {
    deb: `open-studio_${version}-1_${names.deb}.deb`,
    rpm: `open-studio-${version}-1.${names.linux}.rpm`,
    archlinux: `open-studio-${version}-1-${names.linux}.pkg.tar.zst`,
    appimage: `Open-Studio-${version}-${names.linux}.AppImage`,
  };
}
