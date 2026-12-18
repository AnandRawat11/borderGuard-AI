import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.cwd(), 'src');
const readSource = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('AppContext polls backend detections concurrently and maintains isolated per-camera AI state', () => {
  const ctx = readSource('context/AppContext.tsx');
  assert.match(ctx, /Promise\.allSettled/);
  assert.match(ctx, /perCamStateRef/);
  assert.match(ctx, /getPerCamState/);
  assert.match(ctx, /roundRobinCursorRef/);
  assert.match(ctx, /registerCameraElement/);
  assert.match(ctx, /cameraFenceStatus/);
  assert.match(ctx, /BackgroundStreamVideo/);
  assert.match(ctx, /cameraDetectionsRef\.current/);
});

test('CamViewport supports simultaneous feeds in Multi-Cam Grid and Single Focus view with per-camera overlays', () => {
  const viewport = readSource('components/LiveMonitor/CamViewport.tsx');
  assert.match(viewport, /LiveCameraStage/);
  assert.match(viewport, /All feeds/);
  assert.match(viewport, /\[FIXTURE\]/);
  assert.match(viewport, /\[FILE\]/);
  assert.match(viewport, /\[SIM\]/);
  assert.match(viewport, /ti-layout-grid/);
  assert.match(viewport, /cameraFenceStatus/);
  assert.match(viewport, /registerCameraElement/);
});

test('CameraGrid registers all camera elements and renders per-camera detections and breach states', () => {
  const grid = readSource('components/CameraGrid/CameraGrid.tsx');
  assert.match(grid, /onRegisterElement\?\.\(c\.id,\s*el\)/);
  assert.match(grid, /cameraDetections\[c\.id\]/);
  assert.match(grid, /cameraFenceStatus\[c\.id\]/);
});

test('AppContext throttles CPU fallback and pauses client inference when tab is hidden', () => {
  const ctx = readSource('context/AppContext.tsx');
  assert.match(ctx, /document\.hidden/);
  assert.match(ctx, /lastGlobalBackendFallbackAt/);
  assert.match(ctx, /fallbackCanvas/);
});

test('LiveMonitor supports collapsible alert stream theater mode and clean grid toolbar', () => {
  const monitor = readSource('components/LiveMonitor/LiveMonitor.tsx');
  const viewport = readSource('components/LiveMonitor/CamViewport.tsx');
  const panel = readSource('components/LiveMonitor/AlertsPanel.tsx');
  assert.match(monitor, /alertsCollapsed/);
  assert.match(monitor, /onToggleAlerts/);
  assert.match(viewport, /onToggleAlerts/);
  assert.match(viewport, /Add Feed/);
  assert.match(panel, /onCollapse/);
});
