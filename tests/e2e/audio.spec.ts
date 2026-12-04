import { test, expect, chromium, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
async function voiceSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page
    .getByRole('button', { name: 'Voice & sound', exact: true })
    .click();
}
async function measure(page: Page) {
  return page.evaluate(async () => {
    const stream = (document.querySelector('.tile video') as HTMLVideoElement)
      .srcObject as MediaStream;
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream),
      a = context.createAnalyser();
    a.fftSize = 2048;
    source.connect(a);
    await context.resume();
    const data = new Float32Array(2048);
    let sum = 0,
      peak = 0;
    await new Promise((r) => setTimeout(r, 200));
    for (let n = 0; n < 10; n++) {
      a.getFloatTimeDomainData(data);
      for (const x of data) {
        sum += x * x;
        peak = Math.max(peak, Math.abs(x));
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    source.disconnect();
    await context.close();
    return {
      rms: Math.sqrt(sum / (2048 * 10)),
      peak,
      trackId: stream.getAudioTracks()[0].id,
      enabled: stream.getAudioTracks()[0].enabled,
    };
  });
}
test('real RNNoise worklet reduces stationary noise, keeps one output track and supports bounded mic playback', async ({
  baseURL,
}, info) => {
  const path = info.outputPath('noise.wav');
  await mkdir(info.outputDir, { recursive: true });
  const samples = 48000 * 2,
    bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(48000, 24);
  bytes.writeUInt32LE(96000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  let seed = 7;
  for (let i = 0; i < samples; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    bytes.writeInt16LE(
      Math.round(((seed / 0xffffffff) * 2 - 1) * 0.06 * 32767),
      44 + i * 2,
    );
  }
  await writeFile(path, bytes);
  const browser = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${path}`,
    ],
  });
  try {
    const context = await browser.newContext({
      permissions: ['microphone', 'camera'],
    });
    const page = await context.newPage();
    await page.goto(baseURL!);
    await voiceSettings(page);
    await page.getByLabel('Voice preset', { exact: true }).selectOption('raw');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page
      .getByRole('button', { name: 'Enable microphone & camera' })
      .click();
    await expect(
      page.locator('.tile-label').getByText('Devices ready', { exact: true }),
    ).toBeVisible();
    const raw = await measure(page);
    expect(raw.rms).toBeGreaterThan(0.01);
    await voiceSettings(page);
    await page
      .getByLabel('Voice preset', { exact: true })
      .selectOption('voice');
    await expect(page.locator('.voice-status')).toContainText('RNNoise');
    // RNNoise's adaptation time precedes the noise-only comparison.
    await expect
      .poll(async () => (await measure(page)).rms, { timeout: 10000 })
      .toBeLessThan(raw.rms * 0.6);
    const processed = await measure(page);
    expect(processed.trackId).toBe(raw.trackId);
    expect(processed.peak).toBeLessThanOrEqual(0.892);
    await expect(
      page.getByRole('meter', { name: 'Input RMS', exact: true }),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Test microphone · 5 seconds', exact: true })
      .click();
    await expect(
      page.getByLabel('Microphone test playback', { exact: true }),
    ).toBeVisible({ timeout: 8000 });
    const decoded = await page
      .getByLabel('Microphone test playback', { exact: true })
      .evaluate(async (audio: HTMLAudioElement) => {
        const blob = await (await fetch(audio.src)).blob();
        const ctx = new AudioContext();
        try {
          const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
          return { duration: buffer.duration, bytes: blob.size };
        } finally {
          await ctx.close();
        }
      });
    console.log('Microphone test decoded seconds', decoded.duration);
    const media = await page
      .getByLabel('Microphone test playback', { exact: true })
      .evaluate(async (audio: HTMLAudioElement) =>
        Array.from(
          new Uint8Array(await (await fetch(audio.src)).arrayBuffer()),
        ),
      );
    await writeFile(
      info.outputPath('microphone-test.webm'),
      Buffer.from(media),
    );
    // AudioBuffer duration counts decoded frames, not WebM presentation gaps.
    // Validate the encoded timeline independently and retain gap diagnostics.
    const probe = JSON.parse(
      (
        await exec('ffprobe', [
          '-v',
          'error',
          '-select_streams',
          'a:0',
          '-show_entries',
          'packet=pts_time,duration_time',
          '-of',
          'json',
          info.outputPath('microphone-test.webm'),
        ])
      ).stdout,
    );
    const packets = probe.packets as {
      pts_time: string;
      duration_time: string;
    }[];
    const presentationEnd = Math.max(
      ...packets.map(
        (packet) => Number(packet.pts_time) + Number(packet.duration_time || 0),
      ),
    );
    const gaps = packets
      .slice(1)
      .map((packet, i) =>
        Math.max(
          0,
          Number(packet.pts_time) -
            Number(packets[i].pts_time) -
            Number(packets[i].duration_time || 0),
        ),
      );
    expect(presentationEnd).toBeGreaterThan(4);
    expect(presentationEnd).toBeLessThan(6);
    expect(decoded.duration).toBeGreaterThan(1);
    console.log(
      JSON.stringify({
        presentationSeconds: presentationEnd,
        decodedSeconds: decoded.duration,
        maxPacketGapSeconds: Math.max(0, ...gaps),
        totalPacketGapSeconds: gaps.reduce((sum, gap) => sum + gap, 0),
      }),
    );
    expect(decoded.duration).toBeLessThan(6);
    expect(decoded.bytes).toBeLessThan(2 * 1024 * 1024);
    await page
      .getByRole('button', { name: 'Delete microphone test', exact: true })
      .click();
    await expect(
      page.getByLabel('Microphone test playback', { exact: true }),
    ).toHaveCount(0);
    await page.getByLabel('Voice preset', { exact: true }).selectOption('raw');
    await expect(page.locator('.voice-status')).toContainText(
      'Enhancement bypassed',
    );
    // Native AEC reconfiguration can change capture gain/channel layout. Compare
    // bypass against its current input, rather than an earlier capture mode.
    await expect
      .poll(
        async () => {
          const input = Number(
            await page
              .getByRole('meter', { name: 'Input RMS', exact: true })
              .getAttribute('value'),
          );
          const output = Number(
            await page
              .getByRole('meter', { name: 'Output RMS', exact: true })
              .getAttribute('value'),
          );
          return Math.abs(input - output);
        },
        { timeout: 5000 },
      )
      .toBeLessThan(1);
    const again = await measure(page);
    expect(again.trackId).toBe(raw.trackId);
    expect(again.rms).toBeGreaterThan(0.01);
    expect(again.rms).toBeGreaterThan(processed.rms * 3);
    await page.screenshot({
      path: info.outputPath('voice-settings.png'),
      fullPage: true,
    });
    console.log(
      JSON.stringify({
        rawRms: raw.rms,
        processedRms: processed.rms,
        noiseReductionDb: 20 * Math.log10(raw.rms / processed.rms),
        testDuration: decoded.duration,
      }),
    );
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page
      .getByRole('button', { name: 'Mute microphone', exact: true })
      .click();
    expect((await measure(page)).enabled).toBe(false);
    await context.close();
  } finally {
    await browser.close();
  }
});
test('failed worklet initialization falls back audibly and original-sound choice still disables suppression', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = function (url, options) {
      if (String(url).includes('voice.worklet'))
        return Promise.reject(new Error('Injected worklet load failure'));
      return original.call(this, url, options);
    };
  });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Enable microphone & camera' })
    .click();
  await expect(
    page.locator('.tile-label').getByText('Devices ready', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.alert-bar')).toContainText(
    'Voice processing unavailable',
  );
  expect((await measure(page)).rms).toBeGreaterThan(0);
  await voiceSettings(page);
  await page.getByLabel('Voice preset', { exact: true }).selectOption('raw');
  await expect(page.locator('.voice-status')).toContainText(
    'Noise reduction off',
  );
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  expect((await measure(page)).rms).toBeGreaterThan(0);
});
