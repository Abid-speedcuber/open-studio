import {
  test,
  expect,
  _electron as electron,
  chromium,
  type Page,
} from '@playwright/test';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
function trackConnections() {
  const Original = window.RTCPeerConnection;
  const connections: RTCPeerConnection[] = [];
  (
    window as unknown as { obsTestConnections: typeof connections }
  ).obsTestConnections = connections;
  window.RTCPeerConnection = class extends Original {
    constructor(config?: RTCConfiguration) {
      super(config);
      connections.push(this);
    }
  };
}
function mediaFixture() {
  const original = navigator.mediaDevices.getUserMedia.bind(
    navigator.mediaDevices,
  );
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    const stream = await original(constraints);
    if (constraints?.audio) {
      const context = new AudioContext(),
        tone = context.createOscillator(),
        gain = context.createGain(),
        output = context.createMediaStreamDestination();
      tone.frequency.value = 440;
      gain.gain.value = 0.2;
      tone.connect(gain).connect(output);
      tone.start();
      await context.resume();
      for (const track of stream.getAudioTracks()) {
        stream.removeTrack(track);
        track.stop();
      }
      for (const track of output.stream.getAudioTracks())
        stream.addTrack(track);
    }
    return stream;
  };
}
async function ready(page: Page, count: number) {
  await expect(page.locator('.obs-feed video')).toHaveCount(count);
  await expect
    .poll(() =>
      page.evaluate(() =>
        [
          ...document.querySelectorAll<HTMLVideoElement>('.obs-feed video'),
        ].every((video) => video.readyState >= 2 && video.videoWidth > 0),
      ),
    )
    .toBe(true);
  for (const button of await page
    .getByRole('button', { name: 'Enable playback', exact: true })
    .all())
    if (await button.isVisible()) await button.click();
}
test('OBS solo/group output is separate from participants, respects permission and survives publisher reconnect', async ({
  browser,
}, testInfo) => {
  test.setTimeout(150000);
  const root = await mkdtemp(join(tmpdir(), 'studio-obs-e2e-')),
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
  const guests = await browser.newContext({
    permissions: ['microphone', 'camera'],
    viewport: { width: 390, height: 844 },
  });
  const outputBrowser = await chromium.launch({
    args: ['--autoplay-policy=no-user-gesture-required'],
    ignoreDefaultArgs: ['--mute-audio'],
  });
  const viewers = await outputBrowser.newContext();
  try {
    const host = await app.firstWindow();
    await expect(
      host.getByRole('heading', { name: 'Studio setup' }),
    ).toBeVisible();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [path],
      });
    }, destination);
    await host.getByRole('button', { name: 'Choose recording folder' }).click();
    expect(
      await host.evaluate(
        async () => (await window.studioDesktop!.getPreferences()).voice,
      ),
    ).toMatchObject({ preset: 'raw', enabled: false, denoise: 'off' });
    await host.evaluate(async () => {
      const prefs = await window.studioDesktop!.getPreferences();
      prefs.name = 'Host';
      prefs.host.port = 0;
      prefs.voice.enabled = false;
      prefs.notificationVolume = 0;
      await window.studioDesktop!.savePreferences(prefs);
    });
    await host.addInitScript(mediaFixture);
    await host.addInitScript(trackConnections);
    await guests.addInitScript(trackConnections);
    await viewers.addInitScript(trackConnections);
    await host.addInitScript(() => {
      const Original = window.WebSocket;
      window.WebSocket = class extends Original {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (String(url).endsWith('/obs/socket'))
            (window as unknown as { obsPublisher: WebSocket }).obsPublisher =
              this;
        }
      };
    });
    await guests.addInitScript(mediaFixture);
    await host.reload();
    await host
      .getByRole('button', { name: 'Enable microphone & camera' })
      .click();
    await expect(
      host.getByRole('button', { name: 'Create studio', exact: true }),
    ).toBeVisible();
    await expect(
      host.getByRole('button', { name: 'Configure devices', exact: true }),
    ).toBeVisible();
    await host
      .getByRole('button', { name: 'Create studio', exact: true })
      .click();
    expect(
      (await host.evaluate(() => window.studioDesktop!.obsStatus())).enabled,
    ).toBe(false);
    await host
      .getByRole('button', { name: 'OBS director', exact: true })
      .click();
    const director = host.getByRole('dialog', { name: 'OBS director' });
    const mode = director.getByRole('checkbox', { name: 'Enable OBS output' });
    await mode.click();
    await expect(director.getByLabel('Host solo view URL')).toBeVisible();
    await expect(
      host.getByLabel('OBS output active', { exact: true }),
    ).toBeVisible();
    await director.getByRole('button', { name: 'Copy guest invite' }).click();
    const invitation = await host
      .getByLabel('Guest invitation', { exact: true })
      .inputValue();
    const guest = await guests.newPage();
    await guest.goto(invitation);
    await guest.getByLabel('Display name').fill('Guest');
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
      .getByRole('button', { name: 'Join studio', exact: true })
      .click();
    await host.getByRole('button', { name: 'Admit', exact: true }).click();
    await expect(
      guest.getByRole('button', { name: 'Enable microphone', exact: true }),
    ).toHaveClass(/off/);
    await expect(
      guest.getByRole('button', { name: 'Enable camera', exact: true }),
    ).toHaveClass(/off/);
    await guest
      .getByRole('button', { name: 'Participants', exact: true })
      .click();
    await expect(
      guest.getByRole('complementary', { name: 'Participants panel' }),
    ).toBeVisible();
    await guest
      .getByRole('button', { name: 'Close participants', exact: true })
      .click();
    await guest
      .getByRole('button', { name: 'Enable microphone', exact: true })
      .click();
    await expect(
      guest.getByRole('button', { name: 'Mute microphone', exact: true }),
    ).not.toHaveClass(/off/);
    await guest
      .getByRole('button', { name: 'Enable camera', exact: true })
      .click();
    await expect(
      guest.getByRole('button', { name: 'Turn camera off', exact: true }),
    ).not.toHaveClass(/off/);
    expect(
      await guest.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await guest.screenshot({ path: testInfo.outputPath('guest-mobile.png') });

    await expect(
      guest.getByText('OBS output is enabled', { exact: true }),
    ).toBeVisible();
    await expect(
      guest.getByLabel('Allow my live audio and video in OBS', { exact: true }),
    ).not.toBeChecked();
    await host
      .getByRole('button', { name: 'OBS director', exact: true })
      .click();
    await expect(director.getByLabel('Guest solo view URL')).toHaveCount(0);
    const groupUrl = await director
      .getByLabel('OBS group scene URL')
      .inputValue();
    const group = await viewers.newPage();
    await group.goto(groupUrl);
    await ready(group, 1);
    await guest
      .getByLabel('Allow my live audio and video in OBS', { exact: true })
      .click();
    await expect(director.getByLabel('Guest solo view URL')).toBeVisible();
    const soloUrl = await director
      .getByLabel('Guest solo view URL')
      .inputValue();
    const solo = await viewers.newPage();
    await solo.goto(soloUrl);
    await ready(solo, 1);
    await ready(group, 2);
    await host.screenshot({ path: testInfo.outputPath('obs-director.png') });
    await group.screenshot({ path: testInfo.outputPath('obs-group.png') });
    expect(
      (await host.evaluate(() => window.studioDesktop!.obsStatus())).viewers,
    ).toBe(2);
    await expect(
      host.getByRole('heading', { name: 'Participants 2', exact: true }),
    ).toBeVisible();
    await director
      .getByRole('button', { name: 'Close OBS director', exact: true })
      .click();
    await host.getByRole('button', { name: 'Deafen', exact: true }).click();
    const media = await solo.evaluate(async () => {
      const video =
        document.querySelector<HTMLVideoElement>('.obs-feed video')!;
      const context = new AudioContext();
      await context.resume();
      const input = context.createMediaStreamSource(
          video.srcObject as MediaStream,
        ),
        analyser = context.createAnalyser();
      const silent = context.createGain();
      silent.gain.value = 0;
      input.connect(analyser).connect(silent).connect(context.destination);
      const values = new Float32Array(analyser.fftSize);
      let energy = 0;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 100));
        analyser.getFloatTimeDomainData(values);
        energy = Math.max(energy, ...values.map(Math.abs));
      }
      const clock = { state: context.state, time: context.currentTime };
      input.disconnect();
      await context.close();
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 180;
      const draw = canvas.getContext('2d')!;
      draw.drawImage(video, 0, 0, 320, 180);
      return {
        energy,
        clock,
        bright: draw
          .getImageData(0, 0, 320, 180)
          .data.some((value, i) => i % 4 !== 3 && value > 30),
      };
    });
    console.log('OBS decoded media:', media);
    if (media.energy <= 0.005) {
      for (const [name, page] of [
        ['host', host],
        ['guest', guest],
        ['solo', solo],
      ] as const) {
        const diagnostic = await page.evaluate(async () => {
          const peers = (
            window as unknown as { obsTestConnections: RTCPeerConnection[] }
          ).obsTestConnections;
          return await Promise.all(
            peers.map(async (pc) => {
              const report = await pc.getStats();
              const audio: unknown[] = [];
              report.forEach((value) => {
                if (
                  (value.type === 'media-source' ||
                    value.type === 'inbound-rtp' ||
                    value.type === 'outbound-rtp') &&
                  value.kind === 'audio'
                )
                  audio.push({
                    type: value.type,
                    packetsReceived: value.packetsReceived,
                    packetsSent: value.packetsSent,
                    audioLevel: value.audioLevel,
                    totalAudioEnergy: value.totalAudioEnergy,
                  });
              });
              return {
                state: pc.connectionState,
                audioTracks: [
                  ...document.querySelectorAll<HTMLVideoElement>('video'),
                ].map((video) => ({
                  playing: !video.paused,
                  muted: video.muted,
                  tracks: (video.srcObject as MediaStream | null)
                    ?.getAudioTracks()
                    .map((track) => ({
                      id: track.id,
                      enabled: track.enabled,
                      muted: track.muted,
                    })),
                })),
                senders: pc.getTransceivers().map((s) => ({
                  kind: s.sender.track?.kind,
                  enabled: s.sender.track?.enabled,
                  ready: s.sender.track?.readyState,
                  direction: s.direction,
                  current: s.currentDirection,
                  mid: s.mid,
                })),
                audio,
              };
            }),
          );
        });
        console.log(
          name,
          JSON.stringify(
            diagnostic.map((value) => ({
              state: value.state,
              audio: value.audio,
            })),
          ),
        );
        await testInfo.attach(name + '-audio-stats', {
          body: JSON.stringify(diagnostic, null, 2),
          contentType: 'application/json',
        });
      }
    }
    expect(media.energy).toBeGreaterThan(0.005);
    expect(media.bright).toBe(true);
    await host.getByRole('button', { name: 'Undeafen', exact: true }).click();
    await host.evaluate(() => {
      const state = window as unknown as {
        obsPublisher: WebSocket;
        oldObsPublisher?: WebSocket;
      };
      state.oldObsPublisher = state.obsPublisher;
      state.obsPublisher.close(4000, 'Synthetic OBS interruption');
    });
    await expect
      .poll(() =>
        host.evaluate(() => {
          const state = window as unknown as {
            obsPublisher: WebSocket;
            oldObsPublisher?: WebSocket;
          };
          return (
            state.obsPublisher !== state.oldObsPublisher &&
            state.obsPublisher.readyState === WebSocket.OPEN
          );
        }),
      )
      .toBe(true);
    await ready(solo, 1);
    await ready(group, 2);
    await guest
      .getByLabel('Allow the host to record my call audio and video')
      .check();
    await expect(
      host.getByRole('button', { name: 'Start recording', exact: true }),
    ).toBeEnabled();
    await host
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    await expect(
      guest.getByText('Recording locally · uploading to host', { exact: true }),
    ).toBeVisible();
    await guest
      .getByLabel('Allow my live audio and video in OBS', { exact: true })
      .click();
    await expect(
      solo.getByText('OBS link expired or permission withdrawn', {
        exact: true,
      }),
    ).toBeVisible();
    await ready(group, 1);
    await expect(host.locator('header .recording-chip')).toContainText(
      'RECORDING',
    );
    await host.waitForTimeout(2000);
    await host
      .getByRole('button', { name: 'Stop recording', exact: true })
      .click();
    await expect(host.getByText('Take saved', { exact: true })).toBeVisible({
      timeout: 30000,
    });
    const directory = join(destination, (await readdir(destination))[0]);
    const manifest = JSON.parse(
      await readFile(join(directory, 'session.json'), 'utf8'),
    );
    expect(manifest.state).toBe('saved');
    expect(manifest.participants).toHaveLength(2);
    await host
      .getByRole('button', { name: 'OBS director', exact: true })
      .click();
    await director
      .getByText('OBS setup and output limits', { exact: true })
      .click();
    await director
      .getByRole('button', { name: 'Rotate OBS links', exact: true })
      .click();
    await host
      .getByRole('dialog', { name: 'Rotate OBS links?' })
      .getByRole('button', { name: 'Rotate links', exact: true })
      .click();
    await expect(
      group.getByText('OBS link expired or permission withdrawn', {
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await director.getByLabel('OBS group scene URL').inputValue(),
    ).not.toBe(groupUrl);
    await mode.click();
    await host
      .getByRole('dialog', { name: 'Disable OBS output?' })
      .getByRole('button', { name: 'Cancel', exact: true })
      .click();
    await expect(mode).toBeEnabled();
    await expect(mode).toBeChecked();
    await mode.click();
    await host
      .getByRole('dialog', { name: 'Disable OBS output?' })
      .getByRole('button', { name: 'Disable output', exact: true })
      .click();
    await expect(
      guest.getByText('OBS output is enabled', { exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(() =>
        host.evaluate(
          async () => (await window.studioDesktop!.obsStatus()).enabled,
        ),
      )
      .toBe(false);
  } finally {
    await guests.close();
    await viewers.close();
    await outputBrowser.close();
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
});
