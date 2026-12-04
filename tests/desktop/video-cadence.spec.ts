import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
test('measures native browser camera encoder cadence without call or UI load', async ({
  browser,
}, testInfo) => {
  const server = createServer((_req, res) =>
    res.end('<title>Native capture probe</title>'),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  const context = await browser.newContext({ permissions: ['camera'] });
  try {
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${address.port}`);
    const bytes = await page.evaluate(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 },
        },
      });
      const recorder = new MediaRecorder(stream, {
          mimeType: 'video/webm;codecs=vp8',
          videoBitsPerSecond: 3000000,
        }),
        chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      const done = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });
      recorder.start(1000);
      await new Promise((resolve) => setTimeout(resolve, 8000));
      recorder.stop();
      await done;
      stream.getTracks().forEach((t) => t.stop());
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    });
    const path = testInfo.outputPath('native-camera.webm');
    await writeFile(path, Buffer.from(bytes));
    const { stdout } = await exec('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'packet=pts_time',
      '-of',
      'json',
      path,
    ]);
    const points = JSON.parse(stdout).packets.map((p: { pts_time: string }) =>
      Number(p.pts_time),
    );
    const gap = Math.max(
      ...points.slice(1).map((p: number, i: number) => p - points[i]),
    );
    console.log('Native camera baseline', { frames: points.length, gap });
    expect(gap).toBeLessThan(0.25);
  } finally {
    await context.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
