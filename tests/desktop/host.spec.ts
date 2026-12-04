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
test('native host serves a browser guest and persists recoverable continuous consented tracks', async ({
  browser,
}, testInfo) => {
  test.setTimeout(180000);
  const root = await mkdtemp(join(tmpdir(), 'native-studio-e2e-'));
  const destination = join(root, 'recordings');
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
    timeout: 30000,
  });
  let guestContext;
  try {
    if (executable)
      expect(
        await app.evaluate(({ app }) => app.getAppPath().replaceAll('\\', '/')),
      ).toContain('/release/');
    const host = await app.firstWindow();
    await expect(
      host.getByRole('heading', { name: 'Studio setup' }),
    ).toBeVisible();
    expect(
      (await host.evaluate(() => window.studioDesktop!.toolStatus()))
        .ffmpegBundled,
    ).toBe(true);
    expect(
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu() === null),
    ).toBe(true);
    await host.keyboard.press('Alt');
    expect(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].isMenuBarVisible(),
      ),
    ).toBe(false);
    const microphoneControl = await host.evaluateHandle(() => {
      const control = { track: null as MediaStreamTrack | null };
      const acquire = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await acquire(constraints);
        const track = stream.getAudioTracks()[0];
        if (track) control.track = track;
        return stream;
      };
      return control;
    });

    expect(
      (await host.evaluate(() => window.studioDesktop!.info()))
        .rendererSandboxed,
    ).toBe(true);
    expect(
      await host.evaluate(
        () => typeof (window as unknown as { require: unknown }).require,
      ),
    ).toBe('undefined');
    expect(
      await host.evaluate(() => window.studioDesktop!.info()),
    ).toMatchObject({ serverRunning: false });
    await host
      .getByRole('button', { name: 'Join a studio', exact: true })
      .click();
    expect(
      await host.evaluate(() => window.studioDesktop!.info()),
    ).toMatchObject({ serverRunning: false });
    await host
      .getByRole('button', { name: 'Host a studio', exact: true })
      .click();
    await app.evaluate(({ dialog }, destination) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [destination],
      });
    }, destination);
    await host.getByRole('button', { name: 'Choose recording folder' }).click();
    await host.getByRole('button', { name: 'Settings', exact: true }).click();
    await host.getByRole('button', { name: 'Connection', exact: true }).click();
    await host.getByLabel('Studio listening port').fill('0');
    await host.getByText('Advanced ICE configuration', { exact: true }).click();
    await host
      .getByLabel('STUN URLs (comma separated)')
      .pressSequentially('stun:127.0.0.1:9');
    await expect(host.getByLabel('STUN URLs (comma separated)')).toHaveValue(
      'stun:127.0.0.1:9',
    );
    await host.getByLabel('STUN URLs (comma separated)').fill('');
    await host.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(host.getByRole('dialog')).not.toBeVisible();
    await host.getByLabel('Display name').fill('Native host');
    await expect(host.getByLabel('Display name')).toHaveValue('Native host');
    await host
      .getByRole('button', { name: 'Enable microphone & camera' })
      .click();
    await expect(
      host.locator('.tile-label').getByText('Devices ready'),
    ).toBeVisible({ timeout: 20000 });
    await host.getByRole('button', { name: 'Settings', exact: true }).click();
    await host
      .getByRole('button', { name: 'Voice & sound', exact: true })
      .click();
    await expect(host.locator('.voice-status')).toContainText('RNNoise');
    await host.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(host.getByRole('dialog')).not.toBeVisible();
    await expect(host.getByLabel('Display name')).toHaveValue('Native host');
    await host
      .getByRole('button', { name: 'Create studio', exact: true })
      .click();
    await expect(
      host.locator('.sidebar').getByText('Host · You', { exact: true }),
    ).toBeVisible();
    await host.getByRole('button', { name: 'Invite', exact: true }).click();
    const invite = await host
      .getByLabel('Guest invitation', { exact: true })
      .inputValue();
    const endpoint = new URL(invite).origin;
    expect(
      await host.evaluate(() => window.studioDesktop!.info()),
    ).toMatchObject({ serverRunning: true, destination });
    const health = await (await fetch(endpoint + '/health')).json();
    expect(health.service).toBe('open-studio');
    const setupStart = performance.now();
    await host
      .getByRole('button', { name: 'Check configured endpoint' })
      .click();
    await expect(
      host.getByText(/HTTP and WebSocket checks succeeded/),
    ).toBeVisible();
    console.log(
      'Native local HTTP+WebSocket probe ms',
      Math.round(performance.now() - setupStart),
    );
    guestContext = await browser.newContext({
      permissions: ['camera', 'microphone'],
    });
    const guest = await guestContext.newPage();
    await guest.goto(invite);
    expect(await guest.evaluate(() => typeof window.studioDesktop)).toBe(
      'undefined',
    );
    expect((await guest.request.post(endpoint + '/native')).status()).toBe(405);
    await guest.getByLabel('Display name').fill('Browser guest');
    await guest
      .getByRole('button', { name: 'Enable microphone & camera' })
      .click();
    await expect(
      guest.locator('.tile-label').getByText('Devices ready'),
    ).toBeVisible({ timeout: 20000 });
    await guest.getByRole('button', { name: 'Settings', exact: true }).click();
    await guest
      .getByRole('button', { name: 'Voice & sound', exact: true })
      .click();
    await expect(guest.locator('.voice-status')).toContainText('RNNoise');
    await guest.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(guest.getByRole('dialog')).not.toBeVisible();
    await guest
      .getByRole('button', { name: 'Join studio', exact: true })
      .click();
    await expect(
      guest.getByText('Waiting for host admission', { exact: true }),
    ).toBeVisible();
    await host.getByRole('button', { name: 'Admit', exact: true }).click();
    await expect(
      host.locator('.tile-label').getByText('connected', { exact: true }),
    ).toBeVisible();
    await expect(
      guest.locator('.tile-label').getByText('connected', { exact: true }),
    ).toBeVisible();
    await expect(
      host.getByRole('button', { name: 'Start recording', exact: true }),
    ).toBeDisabled();
    await guest
      .getByLabel('Allow the host to record my call audio and video')
      .click();
    await expect(
      guest.getByLabel('Allow the host to record my call audio and video'),
    ).toBeChecked();
    await host
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    await expect(guest.locator('header .recording-chip')).toBeVisible();
    await expect
      .poll(
        async () => {
          const dirs = await readdir(destination);
          if (!dirs.length) return 0;
          return (await readdir(join(destination, dirs[0]))).filter((f) =>
            f.endsWith('.webm'),
          ).length;
        },
        { timeout: 20000 },
      )
      .toBeGreaterThanOrEqual(4);
    await host
      .getByRole('button', { name: 'Pause recording', exact: true })
      .click();
    await expect(guest.locator('header .recording-chip')).toHaveText('PAUSED');
    await expect
      .poll(async () => {
        try {
          return (
            await readFile(
              join(
                destination,
                (await readdir(destination))[0],
                'events.jsonl',
              ),
              'utf8',
            )
          ).includes('pause');
        } catch {
          return false;
        }
      })
      .toBe(true);
    await host.waitForTimeout(500);
    const pausedFiles = (
      await readdir(join(destination, (await readdir(destination))[0]))
    ).filter((f) => f.endsWith('.webm')).length;
    // Deliberately remain paused to verify that capture produces no new packages.
    await host.waitForTimeout(700);
    expect(
      (
        await readdir(join(destination, (await readdir(destination))[0]))
      ).filter((f) => f.endsWith('.webm')).length,
    ).toBe(pausedFiles);
    await host
      .getByRole('button', { name: 'Resume recording', exact: true })
      .click();
    await expect(guest.locator('header .recording-chip')).toHaveText(
      'RECORDING · RETAINED BY HOST',
    );
    await host.getByRole('button', { name: 'Add marker', exact: true }).click();
    await host.screenshot({
      path: testInfo.outputPath('native-host-recording.png'),
      fullPage: true,
    });
    await expect(guest.locator('header .recording-chip')).toHaveText(
      'RECORDING · RETAINED BY HOST',
    );
    await expect(guest.locator('header .recording-chip')).toBeInViewport();
    await host
      .getByRole('button', { name: 'Stop recording', exact: true })
      .click();
    await expect(host.getByText('Take saved', { exact: true })).toBeVisible({
      timeout: 20000,
    });
    const sessionId = (await readdir(destination))[0];
    const directory = join(destination, sessionId);
    const manifest = JSON.parse(
      await readFile(join(directory, 'session.json'), 'utf8'),
    );
    expect(manifest.state).toBe('saved');
    expect(manifest.participants).toHaveLength(2);
    const entries = (await readFile(join(directory, 'segments.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(new Set(entries.map((e) => e.participantId)).size).toBe(2);
    expect(new Set(entries.map((e) => e.kind))).toEqual(
      new Set(['audio', 'video']),
    );
    // Individual timeslices can begin within a WebM cluster. Validate the
    // complete byte stream for each source, retaining original packages.
    const groups = new Map<string, typeof entries>();
    for (const entry of entries) {
      const key = entry.participantId + '_' + entry.kind;
      groups.set(key, [...(groups.get(key) || []), entry]);
    }
    for (const [key, group] of groups) {
      const assembled = join(root, key + '.webm');
      const chunks = await Promise.all(
        group.map((entry) => readFile(join(directory, entry.file))),
      );
      await writeFile(assembled, Buffer.concat(chunks));
      const { stdout } = await exec('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_name,codec_type,sample_rate',
        '-of',
        'json',
        assembled,
      ]);
      const parsed = JSON.parse(stdout);
      expect(parsed.streams).toHaveLength(1);
      expect(parsed.streams[0].codec_type).toBe(group[0].kind);
      await exec('ffmpeg', ['-v', 'error', '-i', assembled, '-f', 'null', '-']);
    }
    const recoveries = await host.evaluate(() =>
      window.studioDesktop!.recover(),
    );
    expect(recoveries[0]).toMatchObject({
      state: 'saved',
      validSegments: entries.length,
      segments: entries.length,
      problems: [],
    });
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
    const compiled = (
      await host.evaluate(() => window.studioDesktop!.toolStatus())
    ).compilation;
    expect(
      (await readdir(compiled.directory!)).filter((f) => f.endsWith('.wav')),
    ).toHaveLength(2);
    expect(
      (await readdir(compiled.directory!)).filter((f) => f.endsWith('.webm')),
    ).toHaveLength(2);
    await host
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    await expect(guest.locator('header .recording-chip')).toHaveText(
      'RECORDING · RETAINED BY HOST',
    );
    await guest
      .getByLabel('Allow the host to record my call audio and video')
      .click();
    await expect(host.getByText('Take saved', { exact: true })).toBeVisible();
    expect(
      await guest
        .locator('.tile video')
        .first()
        .evaluate((v: HTMLVideoElement) =>
          (v.srcObject as MediaStream).getTracks().every((t) => !t.enabled),
        ),
    ).toBe(true);

    await guest
      .getByLabel('Allow the host to record my call audio and video')
      .check();
    await guest
      .getByRole('button', { name: 'Unmute microphone', exact: true })
      .click();
    await host
      .getByRole('button', { name: 'Start recording', exact: true })
      .click();
    await expect(guest.locator('header .recording-chip')).toBeVisible();
    // An intentional short capture interval before simulating hardware track termination.
    await host.waitForTimeout(1200);
    await microphoneControl.evaluate((control) => {
      control.track!.stop();
      control.track!.dispatchEvent(new Event('ended'));
    });
    await expect(
      host.getByText('Take incomplete · saved packages preserved', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      host.getByRole('button', { name: 'Start recording', exact: true }),
    ).toBeDisabled();
    const interrupted = (
      await host.evaluate(() => window.studioDesktop!.recover())
    ).find((take) => take.state === 'error');
    expect(interrupted).toBeTruthy();
    expect(interrupted!.segments).toBeGreaterThan(0);
    expect(interrupted!.validSegments).toBe(interrupted!.segments);
    const interruptedManifest = JSON.parse(
      await readFile(
        join(destination, interrupted!.id, 'session.json'),
        'utf8',
      ),
    );
    expect(interruptedManifest.error).toContain('Host microphone disconnected');
    for (const file of (
      await readdir(join(destination, interrupted!.id))
    ).filter((f) => f.endsWith('.webm')))
      await exec('ffmpeg', [
        '-v',
        'error',
        '-i',
        join(destination, interrupted!.id, file),
        '-f',
        'null',
        '-',
      ]);

    await host
      .getByRole('button', { name: 'Compile recordings', exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await host.evaluate(() => window.studioDesktop!.toolStatus()))
            .compilation.directory,
        { timeout: 30000 },
      )
      .toContain(interrupted!.id);
    await expect
      .poll(
        async () =>
          (await host.evaluate(() => window.studioDesktop!.toolStatus()))
            .compilation.state,
        { timeout: 30000 },
      )
      .toBe('completed');
    const salvaged = (
      await host.evaluate(() => window.studioDesktop!.toolStatus())
    ).compilation;
    const salvageReport = JSON.parse(
      await readFile(join(salvaged.directory!, 'export-report.json'), 'utf8'),
    );
    expect(
      salvageReport.notes.some((note: string) =>
        note.includes('Host microphone disconnected'),
      ),
    ).toBe(true);
    await host
      .getByRole('button', { name: 'Leave studio', exact: true })
      .click();
    await host.getByRole('button', { name: 'End studio', exact: true }).click();
    expect(
      await host.evaluate(() => window.studioDesktop!.info()),
    ).toMatchObject({ serverRunning: false });
    await expect(fetch(endpoint + '/health')).rejects.toThrow();
    const samples = (await host.evaluate(() => window.studioDesktop!.info()))
      .writeSamples;
    expect(samples.length).toBeGreaterThan(0);
    console.log(
      JSON.stringify({
        nativePersistedBytes: manifest.bytes,
        segments: entries.length,
        participants: 2,
        mode: 'incoming-call',
        binaryIpcSamples: samples,
      }),
    );
  } finally {
    await guestContext?.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
