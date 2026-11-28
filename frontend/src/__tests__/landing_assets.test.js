import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const assets = new URL('../../public/landing/', import.meta.url);

async function webp(filename) {
  const data = await readFile(new URL(filename, assets));
  assert.equal(data.toString('ascii', 0, 4), 'RIFF', filename);
  assert.equal(data.toString('ascii', 8, 12), 'WEBP', filename);
  assert.equal(data.readUInt32LE(4) + 8, data.length, filename + ' is truncated');
  return data;
}

for (const [size, count] of [['desktop', 180], ['mobile', 90]]) {
  test(`the ${size} sequence contains every distinct, complete WebP frame`, async () => {
    const directory = 'optics/' + size + '/';
    const files = await readdir(new URL(directory, assets));
    const frames = Array.from({ length: count }, (_, i) => `frame-${String(i).padStart(3, '0')}.webp`);
    assert.deepEqual(files.sort(), frames);
    const hashes = new Set();
    for (const file of frames) {
      const data = await webp(directory + file);
      hashes.add(createHash('sha256').update(data).digest('hex'));
    }
    assert.equal(hashes.size, count);
  });
}

test('responsive landscapes, independent chapter stills and workspace views ship with the landing page', async () => {
  for (const filename of [
    'frontier/camera.webp', 'frontier/camera-mobile.webp',
    'frontier/ridgeline.webp', 'frontier/ridgeline-mobile.webp',
    'optics/poster.webp', 'optics/processor.webp',
    'workspace/overview.webp', 'workspace/events.webp', 'workspace/evidence.webp',
  ]) {
    await webp(filename);
  }
});
