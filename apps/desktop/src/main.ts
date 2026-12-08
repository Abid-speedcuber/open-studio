import { product } from '../../../packages/platform/src/product.ts';
import {
  app,
  BrowserWindow,
  protocol,
  ipcMain,
  dialog,
  shell,
  session,
  desktopCapturer,
  safeStorage,
  net,
  Menu,
  powerSaveBlocker,
} from 'electron';
import { readFile, writeFile, realpath, mkdir, access } from 'node:fs/promises';
import { join, extname, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ObsServer } from '../../../native/obs/server.ts';
import { EmbeddedServer } from '../../../native/server/embedded.ts';
import {
  validateSettings,
  recordingQuotaBytes,
  effectiveIceServers,
  probeEndpoint,
} from '../../../native/server/connectivity.ts';
import { PreferencesStore } from '../../../native/settings/preferences.ts';
import { NgrokTunnel } from '../../../native/tools/ngrok.ts';
import { ManagedAgent } from '../../../native/tools/managed.ts';
import {
  writeRecordingLauncher,
  addMissingRecordingLaunchers,
} from '../../../native/export/launcher.ts';
import { LiveRecordingCompiler } from '../../../native/export/live.ts';
import { RecordingCompiler } from '../../../native/export/compiler.ts';
import { RecordingStore } from '../../../native/storage/store.ts';
import type {
  CaptureParticipant,
  Segment,
} from '../../../native/storage/store.ts';
app.setName(product.name);
const tunnel = new NgrokTunnel();
const compiler = new RecordingCompiler();
let preferences: PreferencesStore;
let managedAgent: ManagedAgent;
const APP_ORIGIN = 'studio://app';
const userData = app.commandLine.getSwitchValue('user-data-dir');
if (userData) app.setPath('userData', resolve(userData));
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'studio',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);
const root = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../',
);
const assets = join(root, 'dist');
async function bundledFfmpeg() {
  const executable = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  for (const candidate of [
    join(root, 'vendor', 'ffmpeg', executable),
    join(
      root,
      'build',
      'tools',
      'ffmpeg',
      `${process.platform}-${process.arch}`,
      executable,
    ),
  ]) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      /* Next owned location. */
    }
  }
  return '';
}
async function ffmpegPath() {
  const path = preferences.toolOverride('ffmpeg') || (await bundledFfmpeg());
  if (!path)
    throw new Error(
      'Bundled FFmpeg is missing. Rebuild the app or select a custom copy in Advanced settings.',
    );
  return path;
}
async function launcherOptions() {
  return {
    appExecutable: process.execPath,
    ffmpeg: await ffmpegPath().catch(() => ''),
    format: preferences.get().videoExport || ('webm' as const),
    bitrateMbps: preferences.get().video?.bitrateMbps || 2,
  };
}
async function backfillLaunchers(directory: string) {
  try {
    await addMissingRecordingLaunchers(directory, await launcherOptions());
  } catch (error) {
    console.warn('Could not add recording compiler scripts:', String(error));
  }
}
let window: BrowserWindow;
let server: EmbeddedServer | undefined;
let store: RecordingStore | undefined;
let liveCompiler: LiveRecordingCompiler | undefined;
async function persistSegment(segment: Segment) {
  if (!store) throw new Error('No recording destination');
  const result = await store.write(segment);
  try {
    liveCompiler?.append(segment);
  } catch (error) {
    liveCompiler?.cancel();
    liveCompiler = undefined;
    console.warn(
      'Live export stopped; original packages are safe:',
      String(error),
    );
  }
  return result;
}
let obs: ObsServer | undefined;
let obsStarting = false;
let studioPowerBlocker: number | undefined;
let destination = '';
const recordingRoots = new Set<string>();
async function recordingRoot(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid recording');
  for (const root of [destination, ...recordingRoots]) {
    try {
      await readFile(join(root, id, 'session.json'));
      return root;
    } catch {
      /* Try another explicitly selected recording root. */
    }
  }
  throw new Error('Recording not found in the selected or previous folders');
}
let quota = Infinity;
let shuttingDown = false;
let startingHost = false;
const settingsPath = () => join(app.getPath('userData'), 'destination.json');
const trusted = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === 'studio:' && u.host === 'app';
  } catch {
    return false;
  }
};
async function loadDestination() {
  try {
    const settings = JSON.parse(await readFile(settingsPath(), 'utf8')) as {
      destination: string;
    };
    destination = await realpath(settings.destination);
    store = new RecordingStore(destination, quota, quota);
    void backfillLaunchers(destination);
  } catch {
    destination = '';
  }
}
async function stopHost() {
  if (store?.active)
    throw new Error('Stop and finalize recording before closing the studio');
  // Deliver the terminal room message while the public tunnel still works.
  await server?.close();
  server = undefined;
  await obs?.close();
  obs = undefined;
  await tunnel.stop();
  if (studioPowerBlocker !== undefined)
    powerSaveBlocker.stop(studioPowerBlocker);
  studioPowerBlocker = undefined;
}
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  preferences = new PreferencesStore(app.getPath('userData'), {
    available: async () => {
      const available = await safeStorage.isAsyncEncryptionAvailable();
      return (
        available &&
        (process.platform !== 'linux' ||
          safeStorage.getSelectedStorageBackend() !== 'basic_text')
      );
    },
    seal: (text) => safeStorage.encryptStringAsync(text),
    open: async (bytes) => (await safeStorage.decryptStringAsync(bytes)).result,
  });
  await preferences.load();
  managedAgent = new ManagedAgent(
    join(app.getPath('userData'), 'tools', 'ngrok'),
    (url, init) => net.fetch(url instanceof URL ? url.href : url, init),
  );
  await managedAgent.load();
  await loadDestination();
  protocol.handle('studio', async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'app' || !['GET', 'HEAD'].includes(request.method))
      return new Response('Not found', { status: 404 });
    const path = decodeURIComponent(url.pathname);
    if (
      path !== '/' &&
      path !== '/index.html' &&
      !/^\/assets\/[a-zA-Z0-9_.-]+\.(js|css|wasm|txt)$/.test(path)
    )
      return new Response('Not found', { status: 404 });
    try {
      const file = await realpath(
        join(assets, path === '/' ? 'index.html' : path.slice(1)),
      );
      if (!file.startsWith(assets + sep))
        return new Response('Forbidden', { status: 403 });
      const bytes = await readFile(file);
      return new Response(bytes, {
        headers: {
          'Content-Type':
            (
              {
                '.html': 'text/html; charset=utf-8',
                '.js': 'text/javascript',
                '.css': 'text/css',
                '.wasm': 'application/wasm',
                '.txt': 'text/plain; charset=utf-8',
              } as Record<string, string>
            )[extname(file)] || 'application/octet-stream',
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:* https: wss:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  session.defaultSession.setPermissionRequestHandler(
    (contents, permission, callback, details) =>
      callback(
        contents === window?.webContents &&
          trusted(details.requestingUrl) &&
          [
            'media',
            'display-capture',
            'speaker-selection',
            'clipboard-sanitized-write',
          ].includes(permission),
      ),
  );
  session.defaultSession.setPermissionCheckHandler(
    (contents, permission, origin) =>
      contents === window?.webContents &&
      trusted(origin) &&
      [
        'media',
        'display-capture',
        'speaker-selection',
        'clipboard-sanitized-write',
      ].includes(permission),
  );
  const linuxIcon = join(app.getAppPath(), 'assets', 'open-studio.png');
  const hasLinuxIcon =
    process.platform === 'linux' &&
    (await access(linuxIcon).then(
      () => true,
      () => false,
    ));
  window = new BrowserWindow({
    icon: hasLinuxIcon ? linuxIcon : undefined,
    autoHideMenuBar: true,
    width: 1440,
    height: 1000,
    minWidth: 390,
    minHeight: 650,
    backgroundColor: '#111617',
    title: product.name,
    webPreferences: {
      preload: join(dirname(fileURLToPath(import.meta.url)), 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  window.webContents.on('will-prevent-unload', () =>
    window.webContents.send('studio:request-leave'),
  );
  window.on('close', (event) => {
    if (!shuttingDown && server) {
      event.preventDefault();
      window.webContents.send('studio:request-leave');
    }
  });
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      if (
        request.frame !== window.webContents.mainFrame ||
        !trusted(request.securityOrigin) ||
        !request.userGesture
      ) {
        callback({});
        return;
      }
      void (async () => {
        try {
          const sources = (
            await desktopCapturer.getSources({
              types: ['screen', 'window'],
              thumbnailSize: { width: 0, height: 0 },
            })
          ).slice(0, 20);
          const choice = await dialog.showMessageBox(window, {
            title: 'Share your screen',
            message: 'Choose a screen or window to share',
            buttons: [
              'Cancel',
              ...sources.map((source) => source.name.slice(0, 80)),
            ],
            cancelId: 0,
            noLink: true,
          });
          callback(
            choice.response > 0 ? { video: sources[choice.response - 1] } : {},
          );
        } catch {
          callback({});
        }
      })();
    },
    { useSystemPicker: true },
  );
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!trusted(url)) event.preventDefault();
  });
  window.webContents.on('will-attach-webview', (event) =>
    event.preventDefault(),
  );
  window.webContents.on('will-prevent-unload', () =>
    window.webContents.send('studio:request-leave'),
  );
  window.on('close', (event) => {
    if (store?.active && !shuttingDown) {
      event.preventDefault();
      void dialog.showMessageBox(window, {
        type: 'warning',
        message:
          'Stop recording and wait for finalization before closing this window.',
        buttons: ['Return to studio'],
      });
    }
  });
  ipcMain.handle(
    'studio:native',
    async (event, action: unknown, ...args: unknown[]) => {
      if (
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame ||
        !trusted(event.senderFrame?.url || '')
      )
        throw new Error('Unauthorized native bridge');
      switch (action) {
        case 'obsStatus':
          return obs?.status() || { enabled: false, sources: [], viewers: 0 };
        case 'setObsEnabled': {
          if (
            typeof args[0] !== 'boolean' ||
            !server ||
            args[1] !== server.roomId
          )
            throw new Error('Create a native host studio before enabling OBS');
          if (obsStarting) throw new Error('OBS output setup is in progress');
          if (!args[0]) {
            server.setObsActive(false);
            await obs?.close();
            obs = undefined;
          } else if (!obs) {
            const next = new ObsServer(assets, APP_ORIGIN),
              host = server;
            obsStarting = true;
            try {
              await next.start();
              if (server !== host)
                throw new Error('The studio changed during OBS setup');
              obs = next;
              server.setObsActive(true);
            } catch (error) {
              await next.close();
              throw error;
            } finally {
              obsStarting = false;
            }
          }
          return obs?.status() || { enabled: false, sources: [], viewers: 0 };
        }
        case 'rotateObsLinks':
          if (!obs || !server || args[0] !== server.roomId)
            throw new Error('Enable OBS in the current studio first');
          obs.rotate();
          return obs.status();
        case 'getPreferences':
          return preferences.get();
        case 'savePreferences':
          return preferences.save(args[0]);
        case 'toolStatus':
          return {
            ngrok: managedAgent.path(),
            ffmpeg:
              preferences.toolOverride('ffmpeg') || (await bundledFfmpeg()),
            ffmpegBundled:
              !preferences.toolOverride('ffmpeg') && !!(await bundledFfmpeg()),
            managedAgent: managedAgent.getStatus(),
            ngrokTokenConfigured: !!preferences.token(),
            tunnel: tunnel.getStatus(),
            compilation: compiler.getStatus(),
          };
        case 'setupNgrok':
          if (args[0] !== undefined && typeof args[0] !== 'boolean')
            throw new Error('Invalid update request');
          await managedAgent.install(args[0] === true, undefined, !!server);
          return;
        case 'importNgrok': {
          if (managedAgent.busy)
            throw new Error(
              'Wait for the current ngrok setup, or cancel it first',
            );
          const result = await dialog.showOpenDialog(window, {
            title: 'Import the official ngrok executable',
            properties: ['openFile'],
            ...(process.platform === 'win32'
              ? { filters: [{ name: 'ngrok executable', extensions: ['exe'] }] }
              : {}),
          });
          if (result.canceled) return;
          await managedAgent.install(
            false,
            await realpath(result.filePaths[0]),
            !!server,
          );
          return;
        }
        case 'cancelToolSetup':
          managedAgent.cancel();
          return;
        case 'useBundledFfmpeg':
          await preferences.clearTool('ffmpeg');
          return;
        case 'chooseTool': {
          const tool = args[0];
          if (tool !== 'ffmpeg') throw new Error('Invalid tool');
          const result = await dialog.showOpenDialog(window, {
            title: 'Select ' + tool + ' executable',
            properties: ['openFile'],
            ...(process.platform === 'win32'
              ? { filters: [{ name: 'Executable', extensions: ['exe'] }] }
              : {}),
          });
          if (result.canceled) return null;
          const path = await realpath(result.filePaths[0]);
          if (
            process.platform === 'win32' &&
            !path.toLowerCase().endsWith('.exe')
          )
            throw new Error('Choose a Windows .exe');
          await preferences.setTool(tool, path);
          return path;
        }
        case 'setNgrokToken':
          if (typeof args[0] !== 'string') throw new Error('Invalid token');
          return preferences.setToken(args[0]);
        case 'openToolPage': {
          const urls = {
            'ngrok-login':
              'https://dashboard.ngrok.com/get-started/your-authtoken',
            'ngrok-download': 'https://ngrok.com/download',
            'ngrok-terms': 'https://ngrok.com/tos',
            'ffmpeg-download': 'https://ffmpeg.org/download.html',
          };
          if (typeof args[0] !== 'string' || !Object.hasOwn(urls, args[0]))
            throw new Error('Invalid tool page');
          await shell.openExternal(urls[args[0] as keyof typeof urls]);
          return;
        }
        case 'compile':
          if (!store || typeof args[0] !== 'string')
            throw new Error('Finish recording before compiling');
          return compiler.compile(
            await recordingRoot(args[0]),
            args[0],
            await ffmpegPath(),
            {
              format: preferences.get().videoExport || 'webm',
              bitrateMbps: preferences.get().video?.bitrateMbps || 2,
            },
          );
        case 'cancelCompile':
          compiler.cancel();
          return;
        case 'recordEvent':
          if (!store || !args[0] || typeof args[0] !== 'object')
            throw new Error('Invalid recording event');
          return store.event(
            args[0] as {
              type: 'pause' | 'resume' | 'marker';
              timeMs: number;
              label?: string;
            },
          );
        case 'info':
          return {
            platform: process.platform,
            version: app.getVersion(),
            destination,
            availableBytes: destination
              ? (await new RecordingStore(destination).space()).availableBytes
              : 0,
            serverRunning: !!server?.active,
          };
        case 'chooseDestination': {
          if (startingHost)
            throw new Error('Wait for studio startup to finish');
          const result = await dialog.showOpenDialog(window, {
            title: 'Choose recording destination',
            properties: ['openDirectory', 'createDirectory'],
          });
          if (result.canceled) return null;
          const selected = await realpath(result.filePaths[0]);
          const candidate = new RecordingStore(selected, quota, quota / 2);
          const space = await candidate.space();
          if (destination) recordingRoots.add(destination);
          recordingRoots.add(selected);
          destination = selected;
          void backfillLaunchers(selected);
          if (!store?.active) store = candidate;
          await mkdir(app.getPath('userData'), { recursive: true });
          await writeFile(settingsPath(), JSON.stringify({ destination }), {
            mode: 0o600,
          });
          return {
            destination,
            availableBytes: space.availableBytes,
          };
        }
        case 'startHost': {
          if (server || startingHost || !store)
            throw new Error(
              'Choose a recording destination first, and close any active studio',
            );
          startingHost = true;
          try {
            const settings = validateSettings(args[0]);
            if (settings.connectionMode === 'ngrok') {
              if (!preferences.token())
                throw new Error(
                  'Connect your ngrok account in Settings → Integrations first. Paste your account authtoken there.',
                );
              if (managedAgent.busy)
                throw new Error(
                  'Wait for ngrok setup to finish before creating a studio',
                );
              if (!managedAgent.path()) await managedAgent.install();
            }
            quota = recordingQuotaBytes(settings.quotaGiB);
            store = new RecordingStore(destination, quota, quota / 2);
            const next = new EmbeddedServer({
              autoAdmit: preferences.get().autoAdmit,
              noteTrackIssue: (id, message) =>
                store!.noteTrackIssue(id, message),
              onObsSources: (sources) => obs?.setSources(sources),
              writeSegment: persistSegment,
              addParticipant: (participant) =>
                store!.addParticipant(participant),
              assets,
              appOrigin: APP_ORIGIN,
              port: settings.connectionMode === 'ngrok' ? 0 : settings.port,
              listenHost:
                settings.connectionMode === 'ngrok'
                  ? '127.0.0.1'
                  : settings.listenHost,
              publicUrl:
                settings.connectionMode === 'ngrok' ||
                settings.connectionMode === 'local'
                  ? ''
                  : settings.publicUrl,
              iceServers: effectiveIceServers(settings),
              relayOnly: settings.iceConfig.iceTransportPolicy === 'relay',
            });
            const room = next.createRoom();
            try {
              await next.start();
            } catch (error) {
              await next.close();
              throw error;
            }
            server = next;
            try {
              studioPowerBlocker ??= powerSaveBlocker.start(
                'prevent-app-suspension',
              );
            } catch {
              console.warn('OS sleep prevention is unavailable');
            }
            let guestUrl =
              (settings.connectionMode === 'local' ? '' : settings.publicUrl) ||
              server.origin;
            if (settings.connectionMode === 'ngrok') {
              try {
                guestUrl = await tunnel.start(
                  managedAgent.path(),
                  server.origin,
                  preferences.token(),
                  managedAgent.configPath(),
                );
                server.allowPublicOrigin(guestUrl);
              } catch (error) {
                await stopHost();
                throw error;
              }
            }
            return {
              id: room.id,
              token: room.hostToken,
              guestToken: room.guestToken,
              role: 'host',
              endpoint: server.origin,
              guestUrl,
              expiresAt: room.expiresAt,
            };
          } finally {
            startingHost = false;
          }
        }
        case 'stopHost':
          await stopHost();
          return;
        case 'probeEndpoint':
          if (typeof args[0] !== 'string' || typeof args[1] !== 'string')
            throw new Error('Invalid endpoint');
          return probeEndpoint(args[0], args[1]);
        case 'beginRecording':
          if (
            !server ||
            !store ||
            typeof args[0] !== 'string' ||
            !Array.isArray(args[1])
          )
            throw new Error('No authorized host recording destination');
          {
            const participants = server.recordingParticipants();
            const claimed = args[1] as CaptureParticipant[];
            if (
              claimed.length !== participants.length ||
              claimed.some(
                (p) => !p || !participants.some((real) => real.id === p.id),
              )
            )
              throw new Error('Recording participant authorization mismatch');
            if (!store.active && store.root !== destination)
              store = new RecordingStore(destination, quota, quota / 2);
            const take = await store.begin(args[0], participants);
            try {
              await writeRecordingLauncher(
                take.directory,
                await launcherOptions(),
              );
            } catch (error) {
              console.warn(
                'Could not add recording compiler script:',
                String(error),
              );
            }
            liveCompiler?.cancel();
            liveCompiler = undefined;
            if (preferences.get().autoCompile === 'ongoing') {
              try {
                liveCompiler = await LiveRecordingCompiler.start(
                  take.directory,
                  await ffmpegPath(),
                  {
                    format: preferences.get().videoExport || 'webm',
                    bitrateMbps: preferences.get().video?.bitrateMbps || 2,
                  },
                );
              } catch (error) {
                console.warn(
                  'Live export unavailable; originals will compile at the end:',
                  String(error),
                );
              }
            }
            server.prepareRecording(take.id);
            return take;
          }
        case 'receiveRecording':
          if (
            !server ||
            typeof args[0] !== 'string' ||
            typeof args[1] !== 'string' ||
            !args[2] ||
            typeof args[2] !== 'object'
          )
            throw new Error('No authorized recording connection');
          return server.recordingTransfer(
            args[0],
            args[1],
            args[2] as import('../../../packages/protocol/src/recording.ts').RecordingRequest,
          );
        case 'writeSegment':
          if (!store || typeof args[0] !== 'object' || args[0] === null)
            throw new Error('No recording destination');
          return persistSegment(args[0] as Segment);
        case 'failRecording':
          if (!store || typeof args[0] !== 'string' || args[0].length > 200)
            throw new Error('Invalid recording failure');
          return store.fail(args[0]);
        case 'finishRecording':
          if (
            args[0] !== undefined &&
            (typeof args[0] !== 'string' || args[0].length > 200)
          )
            throw new Error('Invalid recording failure');
          if (!store) throw new Error('No recording');
          server?.stopRecording(
            typeof args[0] === 'string' ? args[0] : undefined,
            typeof args[0] === 'string',
          );
          try {
            await server?.drainUploads();
          } catch (error) {
            await store.fail(
              error instanceof Error
                ? error.message
                : 'Guest upload incomplete',
            );
          }
          if (typeof args[0] === 'string') await store.fail(args[0]);
          {
            const result = await store.finish(server?.recordingOutcome);
            await liveCompiler?.finish();
            liveCompiler = undefined;
            return result;
          }
        case 'recover':
          return destination
            ? new RecordingStore(destination, quota, quota / 2).recover()
            : [];
        case 'openFolder':
          if (!destination)
            throw new Error('Choose a recording destination first');
          {
            const error = await shell.openPath(destination);
            if (error) throw new Error(error);
          }
          return;
        default:
          throw new Error('Unknown native command');
      }
    },
  );
  await window.loadURL(`${APP_ORIGIN}/`);
});
app.on('window-all-closed', () => {
  app.quit();
});
app.on('before-quit', (event) => {
  managedAgent?.cancel();
  compiler.cancel();
  liveCompiler?.cancel();
  if (shuttingDown) return;
  if (store?.active) {
    event.preventDefault();
    return;
  }
  if (server) {
    event.preventDefault();
    shuttingDown = true;
    void stopHost().finally(() => app.quit());
  }
});
