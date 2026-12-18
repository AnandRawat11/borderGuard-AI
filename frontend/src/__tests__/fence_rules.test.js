import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.cwd(), 'src');
const readSource = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('fence rule geometry helper supports tripwire, polygon, and proximity evaluation', () => {
  const helper = readSource('utils/fenceRules.ts');
  assert.match(helper, /export function isPointInPolygon/);
  assert.match(helper, /export function segmentsIntersect/);
  assert.match(helper, /export function getPrimaryTripwireY/);
  assert.match(helper, /export function evaluateDetectionAgainstRules/);
  assert.match(helper, /export function evaluateProximityToRules/);
});

test('CameraConfig integrates configurable fence rules and avoids fake RTSP placeholders', () => {
  const camConfig = readSource('components/CameraConfig/CameraConfig.tsx');
  assert.match(camConfig, /Virtual Fence &amp; Detection Rules/);
  assert.match(camConfig, /Add Fence Rule/);
  assert.match(camConfig, /createFenceRule/);
  assert.match(camConfig, /toggleFenceRule/);
  assert.match(camConfig, /deleteFenceRule/);
  assert.match(camConfig, /Test Stream/);
  assert.match(camConfig, /handleTestStreamProbe/);
  assert.match(camConfig, /handleRuleCanvasClick/);
  assert.doesNotMatch(camConfig, /rtsp:\/\/192\.168\.1\.101:554\/live/);
});

test('api client exposes RTSP onboarding probe and aiDetection supports offline VITE_TFJS_MODEL_URL', () => {
  const api = readSource('services/api.ts');
  const aiDet = readSource('services/aiDetection.ts');
  const camConfig = readSource('components/CameraConfig/CameraConfig.tsx');
  const viewport = readSource('components/LiveMonitor/CamViewport.tsx');
  const offlineScript = fs.readFileSync(path.resolve(process.cwd(), 'scripts', 'fetch-offline-tfjs.mjs'), 'utf8');

  assert.match(api, /testCameraOnboarding/);
  assert.match(api, /cameras\/onboard-test/);
  assert.match(api, /params\.set\('low_light', String\(lowLight\)\)/);
  assert.match(api, /params\.set\('analysis_only', 'true'\)/);
  assert.match(camConfig, /probeResult\?\.measuredFps/);
  assert.match(viewport, /lowLightApplied/);
  assert.match(aiDet, /VITE_TFJS_MODEL_URL/);
  assert.match(aiDet, /modelUrl/);
  assert.match(offlineScript, /weightsManifest/);
});

test('EvidenceModal does not inject hardcoded empty SHA-256 hash when missing', () => {
  const modal = readSource('components/Modals/EvidenceModal.tsx');
  assert.doesNotMatch(modal, /e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855/);
  assert.match(modal, /Not computed/);
});

test('CamViewport and AppContext synchronize live detections with configured fence rules', () => {
  const ctx = readSource('context/AppContext.tsx');
  const viewport = readSource('components/LiveMonitor/CamViewport.tsx');
  const grid = readSource('components/CameraGrid/CameraGrid.tsx');
  const dashboard = readSource('components/Dashboard/DashboardHome.tsx');
  assert.match(ctx, /evaluateDetectionAgainstRules/);
  assert.match(ctx, /evaluateProximityToRules/);
  assert.match(ctx, /targetCam\?\.isLocal/);
  assert.doesNotMatch(ctx, /Critical Breach: Target penetrated inside protected perimeter boundary/);
  assert.match(ctx, /fenceRulesRef/);
  assert.match(ctx, /toggleFenceRule/);
  assert.match(ctx, /if \(target\?\.isLocal\)/);
  assert.match(viewport, /getPrimaryTripwireY/);
  assert.match(viewport, /tripwireRules/);
  assert.match(viewport, /polygon_zone/);
  assert.doesNotMatch(viewport, /brand-button text-slate-950/);
  assert.doesNotMatch(grid, /gridTemplateColumns:\s*`repeat\(\$\{cols\}/);
  assert.match(dashboard, /statusFilter === 'reviewed' && !a\.reviewed/);
});
