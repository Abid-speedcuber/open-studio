import { test, expect, _electron as electron } from '@playwright/test';
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
for (const blocked of [false, true])
  test(
    blocked
      ? 'shows TURN guidance without tunnel media fallback when WebRTC is blocked'
      : 'uses only WebRTC for call media and durable recording, recovering a lost ACK',
    async ({ playwright }, testInfo) => {
      const soakMs = Number(process.env.STUDIO_RECORDING_SOAK_MS || 3500);
      test.setTimeout(soakMs + 180000);
      const root = await mkdtemp(join(tmpdir(), 'studio-record-smoke-')),
        destination = join(root, 'recordings');
      await mkdir(destination);
      const makeTone = (frequency: number) => {
        const rate = 48000,
          samples = rate * 2,
          bytes = Buffer.alloc(44 + samples * 2);
        bytes.write('RIFF');
        bytes.writeUInt32LE(36 + samples * 2, 4);
        bytes.write('WAVEfmt ', 8);
        bytes.writeUInt32LE(16, 16);
        bytes.writeUInt16LE(1, 20);
        bytes.writeUInt16LE(1, 22);
        bytes.writeUInt32LE(rate, 24);
        bytes.writeUInt32LE(rate * 2, 28);
        bytes.writeUInt16LE(2, 32);
        bytes.writeUInt16LE(16, 34);
        bytes.write('data', 36);
        bytes.writeUInt32LE(samples * 2, 40);
        for (let i = 0; i < samples; i++)
          bytes.writeInt16LE(
            Math.round(
              0.15 * 32767 * Math.sin((2 * Math.PI * frequency * i) / rate),
            ),
            44 + i * 2,
          );
        return bytes;
      };
      const hostAudio = join(root, 'host.wav'),
        guestAudio = join(root, 'guest.wav');
      await Promise.all([
        writeFile(hostAudio, makeTone(440)),
        writeFile(guestAudio, makeTone(880)),
      ]);
      const browser = await playwright.chromium.launch({
        args: [
          '--use-fake-ui-for-media-stream',
          '--use-fake-device-for-media-stream',
          `--use-file-for-fake-audio-capture=${guestAudio}`,
        ],
      });
      const executablePath = process.env.STUDIO_DESKTOP_EXECUTABLE;
      const app = await electron.launch({
        executablePath,
        args: [
          '--use-fake-ui-for-media-stream',
          '--use-fake-device-for-media-stream',
          `--use-file-for-fake-audio-capture=${hostAudio}`,
          `--user-data-dir=${join(root, 'profile')}`,
          ...(executablePath ? [] : ['.']),
        ],
      });
      const context = await browser.newContext({
        permissions: ['microphone', 'camera'],
      });
      let host: import('@playwright/test').Page | undefined;
      let guest: import('@playwright/test').Page | undefined;
      try {
        host = await app.firstWindow();
        await expect(
          host.getByRole('heading', { name: 'Studio setup' }),
        ).toBeVisible();
        await app.evaluate(({ dialog }, destination) => {
          dialog.showOpenDialog = async () => ({
            canceled: false,
            filePaths: [destination],
          });
        }, destination);
        await host
          .getByRole('button', { name: 'Choose recording folder' })
          .click();
        await host.evaluate(async () => {
          const prefs = await window.studioDesktop!.getPreferences();
          prefs.host.port = 0;
          prefs.notificationVolume = 0;
          prefs.voice.enabled = false;
          prefs.echoCancellation = false;
          await window.studioDesktop!.savePreferences(prefs);
        });
        const inspectTransport = (block: boolean) => {
          const state = {
            urls: [] as string[],
            binary: 0,
            opened: 0,
            lostAck: 0,
          };
          (window as unknown as { transportTest: typeof state }).transportTest =
            state;
          const Socket = window.WebSocket;
          window.WebSocket = class extends Socket {
            constructor(url: string | URL, protocols?: string | string[]) {
              super(url, protocols);
              state.urls.push(String(url));
            }
          };
          const bind = (channel: RTCDataChannel) => {
            channel.addEventListener('open', () => state.opened++);
            channel.addEventListener('message', (event) => {
              if (typeof event.data !== 'string') return;
              if (JSON.parse(event.data).type === 'ack' && !state.lostAck) {
                state.lostAck++;
                event.stopImmediatePropagation();
                channel.close();
              }
            });
          };
          const Peer = window.RTCPeerConnection;
          window.RTCPeerConnection = class extends Peer {
            constructor(config?: RTCConfiguration) {
              super(
                block
                  ? { iceServers: [], iceTransportPolicy: 'relay' }
                  : config,
              );
              this.addEventListener('datachannel', (event) =>
                bind(event.channel),
              );
            }
            createDataChannel(label: string, options?: RTCDataChannelInit) {
              const channel = super.createDataChannel(label, options);
              bind(channel);
              return channel;
            }
          };
          const send = RTCDataChannel.prototype.send;
          RTCDataChannel.prototype.send = function (
            data: string | Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>,
          ) {
            if (typeof data !== 'string') state.binary++;
            Reflect.apply(send, this, [data]);
          };
        };
        await host.addInitScript(inspectTransport, blocked);
        await context.addInitScript(inspectTransport, blocked);
        await host.reload();
        await host
          .getByRole('button', { name: 'Enable microphone & camera' })
          .click();
        await expect(
          host.locator('.tile-label').getByText('Devices ready'),
        ).toBeVisible({ timeout: 20000 });
        await host
          .getByRole('button', { name: 'Create studio', exact: true })
          .click();
        await host.getByRole('button', { name: 'Invite', exact: true }).click();
        const invite = await host
          .getByLabel('Guest invitation', { exact: true })
          .inputValue();
        guest = await context.newPage();
        // Migrate an existing backlog without deleting it or repeatedly scanning it
        // during new capture. Use a static same-origin document before app startup.
        await guest.goto(
          new URL('/assets/third-party-notices.txt', invite).href,
        );
        await guest.evaluate(async () => {
          await new Promise<void>((resolve, reject) => {
            const request = indexedDB.open('open-studio-pending-recordings', 2);
            request.onupgradeneeded = () =>
              request.result
                .createObjectStore('packages', { keyPath: 'id' })
                .createIndex('size', 'size');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const db = request.result,
                tx = db.transaction('packages', 'readwrite');
              const sessionId = crypto.randomUUID(),
                participantId = crypto.randomUUID();
              for (let i = 0; i < 250; i++)
                tx.objectStore('packages').put({
                  id: 'previous:' + i,
                  size: 1024,
                  segment: {
                    sessionId,
                    participantId,
                    kind: 'audio',
                    sequence: i,
                    startMs: i * 1000,
                    endMs: (i + 1) * 1000,
                    mime: 'audio/webm',
                    container: 'webm-stream',
                    bytes: new ArrayBuffer(1024),
                  },
                });
              tx.oncomplete = () => {
                db.close();
                resolve();
              };
              tx.onabort = () => {
                db.close();
                reject(tx.error);
              };
            };
          });
        });
        await guest.addInitScript(() => {
          const timing = { count: 0, total: 0, max: 0 };
          (
            window as unknown as { storageTiming: typeof timing }
          ).storageTiming = timing;
          const transact = IDBDatabase.prototype.transaction;
          IDBDatabase.prototype.transaction = function (stores, mode, options) {
            const start = performance.now(),
              tx = transact.call(this, stores, mode, options);
            tx.addEventListener('complete', () => {
              const ms = performance.now() - start;
              timing.count++;
              timing.total += ms;
              timing.max = Math.max(timing.max, ms);
            });
            return tx;
          };
          const Original = window.WebSocket;
          window.WebSocket = class extends Original {
            constructor(url: string | URL, protocols?: string | string[]) {
              super(url, protocols);
              if (String(url).endsWith('/socket'))
                (window as unknown as { testSignal: WebSocket }).testSignal =
                  this;
            }
          };
        });
        await guest.goto(invite);
        // RNNoise correctly suppresses the browser's synthetic test tone; bypass it
        // here so decoded-output assertions measure the transport, not denoising.
        await guest
          .getByRole('button', { name: 'Settings', exact: true })
          .click();
        await guest
          .getByRole('button', { name: 'Voice & sound', exact: true })
          .click();
        await guest
          .getByRole('checkbox', { name: 'Voice enhancement', exact: true })
          .uncheck();
        await guest
          .getByRole('checkbox', { name: /Echo cancellation/ })
          .uncheck();
        await guest
          .getByRole('button', { name: 'Close settings', exact: true })
          .click();
        await guest
          .getByRole('button', { name: 'Enable microphone & camera' })
          .click();
        await expect(
          guest.locator('.tile-label').getByText('Devices ready'),
        ).toBeVisible({ timeout: 20000 });
        await guest
          .getByRole('button', { name: 'Join studio', exact: true })
          .click();
        await host.getByRole('button', { name: 'Admit', exact: true }).click();
        if (blocked) {
          for (const page of [host, guest]) {
            await expect(
              page.getByText('Connection blocked · configure TURN', {
                exact: true,
              }),
            ).toBeVisible({ timeout: 20000 });
            const transport = await page.evaluate(
              () =>
                (
                  window as unknown as {
                    transportTest: { urls: string[]; binary: number };
                  }
                ).transportTest,
            );
            expect(transport.urls.length).toBeGreaterThan(0);
            expect(
              transport.urls.every((url) =>
                new URL(url).pathname.endsWith('/socket'),
              ),
            ).toBe(true);
            expect(transport.binary).toBe(0);
          }
          return;
        }
        for (const page of [host, guest]) {
          await expect(
            page.getByText('Connected · direct', { exact: true }),
          ).toBeVisible({ timeout: 20000 });
          // Inspect decoded remote output rather than only counting received bytes.
          const media = await page.evaluate(async () => {
            const remote = document.querySelectorAll(
              'article.tile video',
            )[1] as HTMLVideoElement;
            const stream = remote.srcObject as MediaStream;
            const ctx = new AudioContext();
            await ctx.resume();
            const analyser = ctx.createAnalyser();
            const source = ctx.createMediaStreamSource(stream);
            source.connect(analyser);
            const samples = new Float32Array(analyser.fftSize);
            let energy = 0;
            for (let i = 0; i < 15; i++) {
              await new Promise((r) => setTimeout(r, 30));
              analyser.getFloatTimeDomainData(samples);
              energy = Math.max(energy, ...samples.map(Math.abs));
            }
            source.disconnect();
            await ctx.close();
            const canvas = document.createElement('canvas');
            canvas.width = 320;
            canvas.height = 180;
            const draw = canvas.getContext('2d')!;
            draw.drawImage(remote, 0, 0, 320, 180);
            const image = draw.getImageData(0, 0, 320, 180).data;
            return {
              energy,
              bright: image.some(
                (value, index) => index % 4 !== 3 && value > 30,
              ),
            };
          });
          expect(media.energy).toBeGreaterThan(0.005);
          expect(media.bright).toBe(true);
        }
        const consent = guest.getByLabel(
          'Allow the host to record my call audio and video',
        );
        await consent.click();
        await expect(consent).toBeChecked();
        await expect(
          host.getByRole('button', { name: 'Start recording', exact: true }),
        ).toBeEnabled({ timeout: 15000 });
        await host
          .getByRole('button', { name: 'Start recording', exact: true })
          .click();
        await expect(
          guest.getByText('Recording locally · uploading to host', {
            exact: true,
          }),
        ).toBeVisible();
        await guest.evaluate(() =>
          (window as unknown as { testSignal: WebSocket }).testSignal.close(
            4000,
            'Synthetic short interruption',
          ),
        );
        await host
          .getByRole('button', { name: 'Pause recording', exact: true })
          .click();
        await expect(guest.locator('header .recording-chip')).toHaveText(
          'PAUSED',
        );
        await host
          .getByRole('button', { name: 'Resume recording', exact: true })
          .click();
        await expect(guest.locator('header .recording-chip')).toContainText(
          'RECORDING',
        );
        for (let elapsed = 0; elapsed < soakMs; elapsed += 10000) {
          await host.waitForTimeout(Math.min(10000, soakMs - elapsed));
          await expect(host.locator('header .recording-chip')).toContainText(
            'RECORDING',
          );
          await expect(guest.locator('header .recording-chip')).toContainText(
            'RECORDING',
          );
          if (elapsed < 20000 || elapsed % 60000 === 0)
            console.log(
              'Guest queue',
              await guest.evaluate(() => ({
                upload: document.querySelector('.stage .compile-strip')
                  ?.textContent,
                timing: (window as unknown as { storageTiming: unknown })
                  .storageTiming,
              })),
            );
          if (elapsed && elapsed % 60000 === 0)
            console.log(
              'Recording soak:',
              Math.round(elapsed / 1000),
              'seconds, still recording',
            );
        }
        await host
          .getByRole('button', { name: 'Stop recording', exact: true })
          .click();
        await expect(host.getByText('Take saved', { exact: true })).toBeVisible(
          {
            timeout: 90000,
          },
        );
        await expect(
          guest.getByText('Saved on host', { exact: true }),
        ).toBeVisible();
        for (const page of [host, guest]) {
          const transport = await page.evaluate(
            () =>
              (
                window as unknown as {
                  transportTest: {
                    urls: string[];
                    binary: number;
                    opened: number;
                    lostAck: number;
                  };
                }
              ).transportTest,
          );
          expect(transport.urls.length).toBeGreaterThan(0);
          expect(
            transport.urls.every((url) =>
              new URL(url).pathname.endsWith('/socket'),
            ),
          ).toBe(true);
          expect(transport.opened).toBeGreaterThanOrEqual(2);
          if (page === guest) {
            expect(transport.binary).toBeGreaterThan(0);
            expect(transport.lostAck).toBe(1);
          }
        }
        const backups = await guest.evaluate(
          async () =>
            new Promise<{ count: number; bytes: number }>((resolve, reject) => {
              const open = indexedDB.open('open-studio-pending-recordings', 3);
              open.onerror = () => reject(open.error);
              open.onsuccess = () => {
                const db = open.result,
                  tx = db.transaction(['packages', 'metadata']);
                const count = tx.objectStore('packages').count(),
                  bytes = tx.objectStore('metadata').get('bytes');
                tx.oncomplete = () => {
                  db.close();
                  resolve({ count: count.result, bytes: bytes.result });
                };
                tx.onabort = () => {
                  db.close();
                  reject(tx.error);
                };
              };
            }),
        );
        expect(backups).toEqual({ count: 250, bytes: 250 * 1024 });
        const take = (await readdir(destination))[0],
          directory = join(destination, take);
        const manifest = JSON.parse(
          await readFile(join(directory, 'session.json'), 'utf8'),
        );
        expect(manifest.state).toBe('saved');
        expect(manifest.stopReason).toBe('Stopped by the host');
        if (process.env.STUDIO_MIN_RECORDING_BYTES)
          expect(manifest.bytes).toBeGreaterThan(
            Number(process.env.STUDIO_MIN_RECORDING_BYTES),
          );
        console.log(
          'Take persisted:',
          manifest.bytes,
          'bytes;',
          manifest.segments,
          'packages',
        );
        expect(manifest.participants).toHaveLength(2);
        const entries = (
          await readFile(join(directory, 'segments.jsonl'), 'utf8')
        )
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
        expect(new Set(entries.map((entry) => entry.participantId)).size).toBe(
          2,
        );
        for (const person of manifest.participants)
          for (const kind of ['audio', 'video']) {
            const track = entries.filter(
              (entry) =>
                entry.participantId === person.id && entry.kind === kind,
            );
            expect(track.length).toBeGreaterThan(0);
            expect(track.map((entry) => entry.sequence)).toEqual(
              track.map((_entry, i) => i),
            );
          }
        await host
          .getByRole('button', { name: 'Leave studio', exact: true })
          .click();
        await host
          .getByRole('button', { name: 'End studio', exact: true })
          .click();
      } catch (error) {
        for (const [name, page] of [
          ['host', host],
          ['guest', guest],
        ] as const) {
          if (!page) continue;
          const diagnostic = await page
            .evaluate(async () => ({
              status: document.querySelector('.recording-deck')?.textContent,
              upload: [
                ...document.querySelectorAll('.stage .compile-strip'),
              ].map((node) => node.textContent),
              error: document.querySelector('.alert-bar')?.textContent,
              pending: await new Promise((resolve) => {
                const request = indexedDB.open(
                  'open-studio-pending-recordings',
                );
                request.onsuccess = () => {
                  const db = request.result;
                  if (!db.objectStoreNames.contains('packages')) {
                    db.close();
                    resolve(0);
                    return;
                  }
                  const count = db
                    .transaction('packages')
                    .objectStore('packages')
                    .count();
                  count.onsuccess = () => {
                    resolve(count.result);
                    db.close();
                  };
                };
                request.onerror = () => resolve(-1);
              }),
            }))
            .catch(() => ({ unavailable: true }));
          console.log(
            name + ' recording diagnostic',
            JSON.stringify(diagnostic),
          );
          await testInfo.attach(name + '-recording-diagnostic', {
            body: JSON.stringify(diagnostic),
            contentType: 'application/json',
          });
        }
        throw error;
      } finally {
        await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
        await app.close().catch(() => {});
        await context.close();
        await browser.close();
        await rm(root, { recursive: true, force: true });
      }
    },
  );
