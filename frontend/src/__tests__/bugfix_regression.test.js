import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.cwd(), 'src');
const readSource = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('Browser streams use React streamFailed recovery state instead of permanent display:none mutations', () => {
  for (const rel of [
    'components/LiveMonitor/CamViewport.tsx',
    'components/CameraGrid/CameraGrid.tsx',
    'components/Modals/FullscreenModal.tsx',
  ]) {
    const src = readSource(rel);
    assert.match(src, /streamFailed/);
    assert.match(src, /onLoad=\{\(\) => setStreamFailed\(false\)\}/);
    assert.doesNotMatch(src, /style\.display\s*=\s*'none'/);
  }
});

test('AppContext uses base64url JWT decoding, armedRef in WS, isolated localStreams, and rollback in updateAlertState', () => {
  const ctx = readSource('context/AppContext.tsx');
  assert.match(ctx, /function decodeJwtPayload|const decodeJwtPayload/);
  assert.match(ctx, /if \(armedRef\.current\)/);
  assert.match(ctx, /addAlertRef\.current\(/);
  assert.match(ctx, /setStreamGrants/);
  assert.match(ctx, /fence-config/);
  assert.match(ctx, /telemetry_update[\s\S]*modelRegistry/);
  assert.match(ctx, /prevAlertSnapshot/);
});

test('Analytics uses bounded confidence percentage, accurate timeRange divisor, and memoized typeCounts', () => {
  const src = readSource('components/Analytics/Analytics.tsx');
  assert.match(src, /const typeCounts = useMemo\(/);
  assert.match(src, /rateDivisorHours/);
  assert.match(src, /timeRange === '7d'\) return 168/);
  assert.match(src, /rawConf <= 1 \? Math\.round\(rawConf \* 100\) : Math\.round\(rawConf\)/);
  assert.doesNotMatch(src, /29\.5481°N 74\.8763°E/);
});

test('Protected admin/supervisor views require accessToken before unlocking controls and avoid window.confirm', () => {
  for (const rel of [
    'components/Watchlist/WatchlistPage.tsx',
    'components/CameraConfig/CameraConfig.tsx',
    'components/DashboardSettings/DashboardSettings.tsx',
    'components/FeatureControls/FeatureControlsPage.tsx',
    'components/AIInvestigation/AIInvestigation.tsx',
    'components/AIBriefing/AIBriefing.tsx',
  ]) {
    const src = readSource(rel);
    assert.match(src, /Boolean\(currentUser\?\.accessToken\)/);
    assert.doesNotMatch(src, /window\.confirm\(/);
  }
});

test('Toast, bulk bar, and modals keep valid centering wrappers, accessibility roles, and contrast classes', () => {
  const toast = readSource('components/Toast/Toast.tsx');
  const feed = readSource('components/AlertsLog/AlertFeedView.tsx');
  const patrol = readSource('components/Modals/PatrolModal.tsx');
  const css = readSource('index.css');

  assert.doesNotMatch(toast, /SpatialOverlay[^>]*-translate-x-1\/2/);
  assert.doesNotMatch(feed, /SpatialOverlay[^>]*-translate-x-1\/2/);
  assert.match(feed, /role="dialog"/);
  assert.match(feed, /aria-modal="true"/);
  assert.match(patrol, /status-danger-surface/);
  assert.match(css, /\.radial-night\s*\{/);
  assert.match(css, /\.cv-vignette\s*\{/);
  assert.match(css, /\.scanlines\s*\{/);
  assert.match(css, /\.animate-fade-in/);
});

test('api.ts formats structured FastAPI errors, normalizes evidence, and supports mediaGrant single frames', () => {
  const src = readSource('services/api.ts');
  assert.match(src, /export function formatErrorDetail/);
  assert.match(src, /getGrantedFrameUrl\(camId: string, mediaGrant\?: string\)/);
  assert.match(src, /window\.URL\.revokeObjectURL\(url\)/);
});
