import { test, expect, _electron as electron } from '@playwright/test';
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
test('records continuous local sources, admits a device-free newcomer with consent, and saves through call media loss', async ({
  browser,
}, testInfo) => {
  test.setTimeout(180000);
  const root = await mkdtemp(join(tmpdir(), 'studio-source-e2e-')),
    destination = join(root, 'recordings');
  await mkdir(destination);
  const executable = process.env.STUDIO_DESKTOP_EXECUTABLE;
  const app = await electron.launch({
    executablePath: executable,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--user-data-dir=${join(root, 'profile')}`,
      ...(executable ? [] : ['.']),
    ],
  });
  const contexts = [];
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
      prefs.voice.enabled = false;
      await window.studioDesktop!.savePreferences(prefs);
    });
    await host.reload();
    // Entry must not acquire devices or demand a typed name.
    await host
      .getByRole('button', { name: 'Create studio', exact: true })
      .click();
    await expect(
      host.locator('.sidebar').getByText('Host · You', { exact: true }),
    ).toBeVisible();
    await expect(host.getByLabel('Display name')).toHaveValue(
      /^guest_[a-f0-9]{6}$/,
    );
    await host.getByLabel('Display name').fill('Source host');
    await host.getByLabel('Display name').blur();
    await host
      .getByRole('button', { name: 'Enable microphone', exact: true })
      .click();
    await expect(
      host.getByRole('button', { name: 'Mute microphone', exact: true }),
    ).toBeVisible();
    await host
      .getByRole('button', { name: 'Enable camera', exact: true })
      .click();
    await expect(
      host.getByRole('button', { name: 'Turn camera off', exact: true }),
    ).toBeVisible();
    await host.getByRole('button', { name: 'Invite', exact: true }).click();
    const invite = await host
      .getByLabel('Guest invitation', { exact: true })
      .inputValue();
    const context = await browser.newContext({
      permissions: ['camera', 'microphone'],
    });
    contexts.push(context);
    const guest = await context.newPage();
    await guest.addInitScript(() => {
      const Original = window.RTCPeerConnection;
      (window as unknown as { testPeers: RTCPeerConnection[] }).testPeers = [];
      window.RTCPeerConnection = class extends Original {
        constructor(config?: RTCConfiguration) {
          super(config);
          (
            window as unknown as { testPeers: RTCPeerConnection[] }
          ).testPeers.push(this);
        }
      };
    });
    await guest.goto(invite);
    await guest.getByLabel('Display name').fill('Source guest');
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
    await expect(
      host.locator('.tile-label').getByText('connected', { exact: true }),
    ).toBeVisible();
    await guest
      .getByLabel('Allow the host to record my call audio and video')
      .check();
    await host
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    await expect(
      guest.getByText('Recording locally · uploading to host', { exact: true }),
    ).toBeVisible();
    console.log(
      'Guest capture',
      await guest
        .locator('.tile video')
        .first()
        .evaluate((video: HTMLVideoElement) =>
          (video.srcObject as MediaStream).getVideoTracks()[0].getSettings(),
        ),
    );
    const recordingStart = Date.now();
    // Leave the source tracks live, but remove all call-media senders. Saved guest
    // media must keep advancing independently of the host's received WebRTC stream.
    await guest.evaluate(async () => {
      await Promise.all(
        (
          window as unknown as { testPeers: RTCPeerConnection[] }
        ).testPeers.flatMap((pc) =>
          pc.getSenders().map((sender) => sender.replaceTrack(null)),
        ),
      );
    });
    const newcomerContext = await browser.newContext();
    contexts.push(newcomerContext);
    const newcomer = await newcomerContext.newPage();
    await newcomer.goto(invite);
    await newcomer
      .getByRole('button', { name: 'Join studio', exact: true })
      .click();
    await expect(
      newcomer.getByRole('dialog', { name: 'Recording consent' }),
    ).toBeVisible();
    await expect(
      host.getByRole('button', { name: 'Admit', exact: true }),
    ).toBeDisabled();
    await expect(host.locator('header .recording-chip')).toContainText(
      'RECORDING',
    );
    await newcomer.screenshot({
      path: testInfo.outputPath('late-join-consent.png'),
      fullPage: true,
    });
    await newcomer
      .getByRole('button', { name: 'Accept recording & continue' })
      .click();
    await host.getByRole('button', { name: 'Admit', exact: true }).click();
    await expect(
      newcomer.getByText('In studio', { exact: true }),
    ).toBeVisible();
    await expect(host.locator('header .recording-chip')).toContainText(
      'RECORDING',
    );
    await guest.bringToFront();
    await host.waitForTimeout(
      Math.max(0, 20000 - (Date.now() - recordingStart)),
    );
    await host
      .getByRole('button', { name: 'Stop recording', exact: true })
      .click();
    await expect(host.getByText('Take saved', { exact: true })).toBeVisible({
      timeout: 40000,
    });
    await expect(
      guest.getByText('Saved on host', { exact: true }),
    ).toBeVisible();
    const takeId = (await readdir(destination))[0],
      directory = join(destination, takeId);
    const manifest = JSON.parse(
      await readFile(join(directory, 'session.json'), 'utf8'),
    );
    expect(manifest.participants).toHaveLength(3);
    const sourceGuest = manifest.participants.find(
      (p: { name: string }) => p.name === 'Source guest',
    );
    const entries = (await readFile(join(directory, 'segments.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(
      entries.filter((e) => e.participantId === sourceGuest.id).length,
    ).toBeGreaterThan(20);
    expect(entries.every((e) => e.container === 'webm-stream')).toBe(true);
    const originals = [];
    for (const kind of ['audio', 'video']) {
      const group = entries.filter(
        (e) => e.participantId === sourceGuest.id && e.kind === kind,
      );
      const assembled = testInfo.outputPath(`original-guest-${kind}.webm`);
      await writeFile(
        assembled,
        Buffer.concat(
          await Promise.all(
            group.map((e) => readFile(join(directory, e.file))),
          ),
        ),
      );
      const { stdout } = await exec(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'packet=pts_time,duration_time',
          '-of',
          'json',
          assembled,
        ],
        { maxBuffer: 4 * 1024 * 1024 },
      );
      const packets = JSON.parse(stdout).packets.map(
        (p: { pts_time: string; duration_time?: string }) => ({
          pts: Number(p.pts_time),
          duration: Number(p.duration_time || 0),
        }),
      );
      const gap = Math.max(
        ...packets
          .slice(1)
          .map(
            (p: { pts: number }, i: number) =>
              p.pts - packets[i].pts - packets[i].duration,
          ),
      );
      let decodedSeconds = 0;
      if (kind === 'audio') {
        const raw = await exec(
          'ffmpeg',
          ['-v', 'error', '-i', assembled, '-f', 's16le', '-'],
          { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 },
        );
        decodedSeconds = raw.stdout.length / 96000;
      }
      originals.push({ kind, gap, decodedSeconds, packets: packets.length });
    }
    console.log('Original source continuity', originals);
    await writeFile(
      testInfo.outputPath('original-source-continuity.json'),
      JSON.stringify(originals, null, 2),
    );
    expect(
      originals.find((m) => m.kind === 'audio')!.decodedSeconds,
    ).toBeGreaterThan(19);
    expect(originals.find((m) => m.kind === 'audio')!.gap).toBeLessThan(0.04);
    expect(originals.find((m) => m.kind === 'video')!.gap).toBeLessThan(0.25);
    await host
      .getByRole('button', { name: 'Compile recordings', exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await host.evaluate(() => window.studioDesktop!.toolStatus()))
            .compilation.state,
        { timeout: 30000 },
      )
      .toBe('completed');
    const compilation = (
      await host.evaluate(() => window.studioDesktop!.toolStatus())
    ).compilation;
    const metrics = [];
    for (const kind of ['audio', 'video']) {
      const file = (await readdir(compilation.directory!)).find(
        (name) =>
          name.includes(sourceGuest.id.slice(0, 8)) &&
          name.endsWith(kind === 'audio' ? '.wav' : '.webm'),
      )!;
      const path = join(compilation.directory!, file);
      const { stdout } = await exec(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration:packet=pts_time,duration_time',
          '-of',
          'json',
          path,
        ],
        { maxBuffer: 4 * 1024 * 1024 },
      );
      const probe = JSON.parse(stdout);
      const points = probe.packets.map(
        (p: { pts_time: string; duration_time?: string }) => ({
          pts: Number(p.pts_time),
          duration: Number(p.duration_time || 0),
        }),
      );
      const maxGap = Math.max(
        ...points
          .slice(1)
          .map(
            (point: { pts: number }, i: number) =>
              point.pts - points[i].pts - points[i].duration,
          ),
      );
      metrics.push({
        kind,
        seconds: Number(probe.format.duration),
        packets: points.length,
        maxGap,
      });
      expect(Number(probe.format.duration)).toBeGreaterThan(19);
      expect(maxGap).toBeLessThan(kind === 'audio' ? 0.005 : 0.25);
      if (kind === 'audio') {
        const raw = await exec(
          'ffmpeg',
          ['-v', 'error', '-i', path, '-f', 's16le', '-'],
          { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 },
        );
        expect(raw.stdout.length / 96000).toBeGreaterThan(19);
      }
    }
    await writeFile(
      testInfo.outputPath('source-continuity.json'),
      JSON.stringify(metrics, null, 2),
    );
    console.log('Source continuity', metrics);
    await host
      .getByRole('button', { name: 'Leave studio', exact: true })
      .click();
    await host.getByRole('button', { name: 'End studio', exact: true }).click();
  } finally {
    for (const context of contexts) await context.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
