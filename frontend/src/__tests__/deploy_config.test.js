import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testsDir = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(testsDir, '../..');
const repoRoot = path.resolve(frontendRoot, '..');

const resolveApiBaseForTest = (configured, host = 'localhost') => {
  const trimmed = configured?.trim();
  if (trimmed !== undefined && trimmed !== '') {
    if (trimmed === '/' || trimmed.toLowerCase() === 'same-origin') {
      return '';
    }
    return trimmed.replace(/\/+$/, '');
  }
  return `http://${host}:8000`;
};

const buildWsUrlForTest = (apiBase, locationProtocol = 'http:', locationHost = 'localhost:3000', fallbackHost = 'localhost', grant) => {
  const wsProto = locationProtocol === 'https:' ? 'wss:' : 'ws:';
  let base;
  if (!apiBase) {
    base = `${wsProto}//${locationHost}/ws/alerts`;
  } else if (apiBase.startsWith('/')) {
    base = `${wsProto}//${locationHost}${apiBase}/ws/alerts`;
  } else {
    const parsed = new URL(apiBase);
    const targetProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const basePath = parsed.pathname.replace(/\/+$/, '');
    base = `${targetProto}//${parsed.host}${basePath}/ws/alerts`;
  }
  return grant ? `${base}?grant=${encodeURIComponent(grant)}` : base;
};

test('API base and WebSocket URL resolve across local, split-domain, and same-origin deployments', () => {
  // Local dev default
  const localApi = resolveApiBaseForTest(undefined, '127.0.0.1');
  assert.equal(localApi, 'http://127.0.0.1:8000');
  assert.equal(
    buildWsUrlForTest(localApi, 'http:', 'localhost:3000', '127.0.0.1', 'g1'),
    'ws://127.0.0.1:8000/ws/alerts?grant=g1'
  );

  // Split cloud deploy (Vercel + Render HTTPS with trailing slash)
  const cloudApi = resolveApiBaseForTest('https://borderguard-api.onrender.com/');
  assert.equal(cloudApi, 'https://borderguard-api.onrender.com');
  assert.equal(
    buildWsUrlForTest(cloudApi, 'https:', 'borderguard.vercel.app', 'borderguard.vercel.app', 'g2'),
    'wss://borderguard-api.onrender.com/ws/alerts?grant=g2'
  );

  // Single-container Docker / reverse proxy same-origin deploy
  const sameOriginApi = resolveApiBaseForTest('/');
  assert.equal(sameOriginApi, '');
  assert.equal(
    buildWsUrlForTest(sameOriginApi, 'https:', 'borderguard.onrender.com', 'borderguard.onrender.com', 'g3'),
    'wss://borderguard.onrender.com/ws/alerts?grant=g3'
  );
});

test('frontend/src/services/api.ts and agent37.ts share normalized base resolution', () => {
  const apiSrc = fs.readFileSync(path.join(frontendRoot, 'src/services/api.ts'), 'utf8');
  const agent37Src = fs.readFileSync(path.join(frontendRoot, 'src/services/agent37.ts'), 'utf8');

  assert.match(apiSrc, /resolveApiBase/);
  assert.match(apiSrc, /new URL\(API_BASE\)/);
  assert.match(agent37Src, /api\.getBaseUrl\(\)/);
  assert.doesNotMatch(agent37Src, /http:\/\/\$\{getHost\(\)\}:8000/);
});

test('deployment manifests and Docker configuration exist and are valid', () => {
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(frontendRoot, 'vercel.json'), 'utf8'));
  assert.equal(Array.isArray(vercelCfg.rewrites), true);
  assert.equal(vercelCfg.rewrites[0].destination, '/index.html');

  const redirects = fs.readFileSync(path.join(frontendRoot, 'public/_redirects'), 'utf8');
  assert.match(redirects, /\/index\.html\s+200/);

  const dockerignore = fs.readFileSync(path.join(repoRoot, '.dockerignore'), 'utf8');
  assert.match(dockerignore, /frontend\/node_modules/);
  assert.match(dockerignore, /\.env/);
  assert.match(dockerignore, /\.aes_key/);

  const dockerfile = fs.readFileSync(path.join(repoRoot, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /ARG VITE_API_BASE=\//);
  assert.match(dockerfile, /IBVAP_SERVE_FRONTEND=true/);
  assert.match(dockerfile, /\$\{PORT:-8000\}/);
});

test('production UI omits demo tamper endpoint and fake pipeline/telemetry placeholders', () => {
  const apiSrc = fs.readFileSync(path.join(frontendRoot, 'src/services/api.ts'), 'utf8');
  const pipelineSrc = fs.readFileSync(path.join(frontendRoot, 'src/components/AiPipeline/AiPipeline.tsx'), 'utf8');
  const analyticsSrc = fs.readFileSync(path.join(frontendRoot, 'src/components/Analytics/Analytics.tsx'), 'utf8');

  assert.doesNotMatch(apiSrc, /tamperDemo|tamper-demo/);
  assert.doesNotMatch(pipelineSrc, /MobileFaceNet|PaddleOCR|Zero-DCE/);
  assert.doesNotMatch(analyticsSrc, /Edge TensorRT nominal/);
});
