#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const MODEL_BASE_URL =
  process.env.TFJS_SOURCE_BASE_URL ||
  'https://storage.googleapis.com/tfjs-models/savedmodel/ssd_mobilenet_v2';
const TARGET_DIR = path.resolve(process.cwd(), 'public', 'models', 'coco-ssd');

async function downloadFile(url, destPath) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url} (HTTP ${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  return buf.length;
}

async function main() {
  fs.mkdirSync(TARGET_DIR, { recursive: true });
  const modelJsonUrl = `${MODEL_BASE_URL.replace(/\/+$/, '')}/model.json`;
  const modelJsonDest = path.join(TARGET_DIR, 'model.json');

  console.log(`Downloading ${modelJsonUrl}...`);
  await downloadFile(modelJsonUrl, modelJsonDest);

  const parsed = JSON.parse(fs.readFileSync(modelJsonDest, 'utf8'));
  const manifests = Array.isArray(parsed.weightsManifest) ? parsed.weightsManifest : [];
  const shardPaths = manifests.flatMap(group => (Array.isArray(group.paths) ? group.paths : []));

  for (const relPath of shardPaths) {
    const cleanRel = String(relPath).replace(/^\/+/, '');
    const shardUrl = `${MODEL_BASE_URL.replace(/\/+$/, '')}/${cleanRel}`;
    const shardDest = path.join(TARGET_DIR, cleanRel);
    fs.mkdirSync(path.dirname(shardDest), { recursive: true });
    const bytes = await downloadFile(shardUrl, shardDest);
    console.log(`  Saved ${cleanRel} (${bytes} bytes)`);
  }

  console.log('\nOffline TFJS COCO-SSD model ready at frontend/public/models/coco-ssd/model.json');
  console.log('Build offline bundle with:');
  console.log('  VITE_TFJS_MODEL_URL=/models/coco-ssd/model.json npm run build');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
