import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
test('relays actual call media and saves source recordings with WebRTC blocked', async ({
  browser,
}) => {
  test.setTimeout(120000);
  const root = await mkdtemp(join(tmpdir(), 'studio-record-smoke-')),
    destination = join(root, 'recordings');
  await mkdir(destination);
  const executablePath = process.env.STUDIO_DESKTOP_EXECUTABLE;
  const app = await electron.launch({
    executablePath,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--user-data-dir=${join(root, 'profile')}`,
      ...(executablePath ? [] : ['.']),
    ],
  });
  const context = await browser.newContext({
    permissions: ['microphone', 'camera'],
  });
  try {
    const host = await app.firstWindow();
    await expect(
      host.getByRole('heading', { name: 'Studio setup' }),
    ).toBeVisible();
    await app.evaluate(({ dialog }, destination) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [destination],
      });
    }, destination);
    await host.getByRole('button', { name: 'Choose recording folder' }).click();
    await host.evaluate(async () => {
      const prefs = await window.studioDesktop!.getPreferences();
      prefs.host.port = 0;
      prefs.notificationVolume = 0;
      prefs.voice.enabled = false;
      await window.studioDesktop!.savePreferences(prefs);
    });
    const blockWebRTC = () => {
      const capture = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await capture(constraints);
        if (constraints?.audio) {
          // Deterministic non-silent input: Chromium's default fake mic is intermittent.
          const ctx = new AudioContext(),
            tone = ctx.createOscillator(),
            gain = ctx.createGain(),
            output = ctx.createMediaStreamDestination();
          tone.frequency.value = 440;
          gain.gain.value = 0.2;
          tone.connect(gain).connect(output);
          tone.start();
          await ctx.resume();
          for (const track of stream.getAudioTracks()) {
            stream.removeTrack(track);
            track.stop();
          }
          for (const track of output.stream.getAudioTracks())
            stream.addTrack(track);
        }
        return stream;
      };
      const Original = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Original {
        constructor() {
          super({ iceServers: [], iceTransportPolicy: 'relay' });
        }
      };
      const Socket = window.WebSocket;
      const live = {
        socket: undefined as WebSocket | undefined,
        audio: 0,
        video: 0,
      };
      (window as unknown as { relayTest: typeof live }).relayTest = live;
      window.WebSocket = class extends Socket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (String(url).endsWith('/live')) {
            live.socket = this;
            this.addEventListener('message', (event) => {
              if (event.data instanceof ArrayBuffer) {
                const kind = new Uint8Array(event.data)[36];
                if (kind === 1) live.audio++;
                if (kind === 2) live.video++;
              }
            });
          }
        }
      };
    };
    await host.addInitScript(blockWebRTC);
    await context.addInitScript(blockWebRTC);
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
        .inputValue(),
      guest = await context.newPage();
    await guest.addInitScript(() => {
      const Original = window.WebSocket;
      window.WebSocket = class extends Original {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (String(url).endsWith('/socket'))
            (window as unknown as { testSignal: WebSocket }).testSignal = this;
        }
      };
    });
    await guest.goto(invite);
    // RNNoise correctly suppresses the browser's synthetic test tone; bypass it
    // here so decoded-output assertions measure the transport, not denoising.
    await guest.getByRole('button', { name: 'Settings', exact: true }).click();
    await guest
      .getByRole('button', { name: 'Voice & sound', exact: true })
      .click();
    await guest
      .getByRole('checkbox', { name: 'Voice enhancement', exact: true })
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
    for (const page of [host, guest]) {
      await expect(
        page.getByText('Connected · host relay', { exact: true }),
      ).toBeVisible({ timeout: 20000 });
      await expect
        .poll(() =>
          page.evaluate(() => {
            const live = (
              window as unknown as {
                relayTest: { audio: number; video: number };
              }
            ).relayTest;
            return live.audio > 20 && live.video > 3;
          }),
        )
        .toBe(true);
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
          bright: image.some((value, index) => index % 4 !== 3 && value > 30),
        };
      });
      expect(media.energy).toBeGreaterThan(0.005);
      expect(media.bright).toBe(true);
    }
    await guest.evaluate(() =>
      (
        window as unknown as { relayTest: { socket: WebSocket } }
      ).relayTest.socket.close(4000, 'Synthetic media interruption'),
    );
    await expect(
      guest.getByText('Connected · host relay', { exact: true }),
    ).toBeVisible({ timeout: 10000 });
    await expect(host.locator('article.tile')).toHaveCount(2);
    await guest
      .getByLabel('Allow the host to record my call audio and video')
      .check();
    await expect(
      host.getByRole('button', { name: 'Start recording', exact: true }),
    ).toBeEnabled({ timeout: 15000 });
    await host
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    await expect(
      guest.getByText('Recording locally · uploading to host', { exact: true }),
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
    await expect(guest.locator('header .recording-chip')).toHaveText('PAUSED');
    await host
      .getByRole('button', { name: 'Resume recording', exact: true })
      .click();
    await expect(guest.locator('header .recording-chip')).toContainText(
      'RECORDING',
    );
    await host.waitForTimeout(3500);
    await host
      .getByRole('button', { name: 'Stop recording', exact: true })
      .click();
    await expect(host.getByText('Take saved', { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(
      guest.getByText('Saved on host', { exact: true }),
    ).toBeVisible();
    const take = (await readdir(destination))[0],
      directory = join(destination, take);
    const manifest = JSON.parse(
      await readFile(join(directory, 'session.json'), 'utf8'),
    );
    expect(manifest.state).toBe('saved');
    expect(manifest.participants).toHaveLength(2);
    const entries = (await readFile(join(directory, 'segments.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(new Set(entries.map((entry) => entry.participantId)).size).toBe(2);
    for (const person of manifest.participants)
      for (const kind of ['audio', 'video']) {
        const track = entries.filter(
          (entry) => entry.participantId === person.id && entry.kind === kind,
        );
        expect(track.length).toBeGreaterThan(0);
        expect(track.map((entry) => entry.sequence)).toEqual(
          track.map((_entry, i) => i),
        );
      }
    await host
      .getByRole('button', { name: 'Leave studio', exact: true })
      .click();
    await host.getByRole('button', { name: 'End studio', exact: true }).click();
  } finally {
    await context.close();
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
});
