import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.cwd(), 'src');
const readSource = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

test('AlertFeedView preserves single-line toolbar structure and controls', () => {
  const alertFeed = readSource('components/AlertsLog/AlertFeedView.tsx');
  const alertsLog = readSource('components/AlertsLog/AlertsLog.tsx');

  // Heading and live connection state
  assert.match(alertFeed, /Alert feed/);
  assert.match(alertFeed, /'Live'/);

  // Single-line toolbar elements in required order
  const catIdx = alertFeed.indexOf('All alerts');
  const searchIdx = alertFeed.indexOf('placeholder="Search alerts"');
  const filterIdx = alertFeed.indexOf('aria-label="Alert filters"');
  const groupIdx = alertFeed.indexOf('aria-label="Group alerts by"');
  const moreIdx = alertFeed.indexOf('aria-label="More options"');
  const countIdx = alertFeed.indexOf("filtered.length === 1 ? 'event' : 'events'");

  assert.ok(catIdx > -1 && searchIdx > catIdx, 'Search follows All alerts dropdown');
  assert.ok(filterIdx > searchIdx, 'Filter follows Search input');
  assert.ok(groupIdx > filterIdx, 'Group by follows Filter');
  assert.ok(moreIdx > groupIdx, 'Three-dot menu follows Group by');
  assert.ok(countIdx > moreIdx, 'Event count sits at far right of toolbar');

  // Required categories, filter selects, grouping options, secondary menu actions
  for (const label of ['All alerts', 'Guns & Weapons', 'Fence intrusion', 'Watchlist POI', 'ANPR vehicles', 'Loiter & Night']) {
    assert.ok(alertFeed.includes(label), `Missing category option: ${label}`);
  }
  for (const label of ['Alert type', 'Severity', 'Camera', 'Lifecycle state', 'Provenance']) {
    assert.ok(alertFeed.includes(label), `Missing filter field: ${label}`);
  }
  for (const label of ['None', 'Camera', 'Threat']) {
    assert.ok(alertFeed.includes(label), `Missing group option: ${label}`);
  }
  assert.match(alertFeed, /Verify audit log integrity/);
  assert.match(alertFeed, /Export CSV/);

  // Minimal sentence-case table headings and empty states
  for (const col of ['Event / UID', 'Camera', 'Source', 'Conf.', 'Priority', 'State', 'Recorded', 'Actions']) {
    assert.ok(alertFeed.includes(col), `Missing table column: ${col}`);
  }
  assert.match(alertFeed, /No matching alerts/);
  assert.match(alertFeed, /Alert service disconnected/);
  assert.match(alertFeed, /Authorized sign-in required/);

  // Unified Alert & Evidence Feed (Sidebar has single entry, AlertsLog delegates cleanly)
  const sidebar = readSource('components/Sidebar.tsx');
  assert.doesNotMatch(sidebar, /id:\s*'vault'/);
  assert.match(alertsLog, /return <AlertFeedView \/>;/);
  assert.match(alertFeed, /Evidence vault only/);
});

test('AlertFeedView avoids decorative boxes/descriptions and preserves security rules', () => {
  const alertFeed = readSource('components/AlertsLog/AlertFeedView.tsx');

  assert.doesNotMatch(alertFeed, /api\.login\(['"]admin['"]|admin123/);
  assert.doesNotMatch(alertFeed, /Tactical incident history/);
  assert.doesNotMatch(alertFeed, /Live Threat Intelligence & Triage Lifecycle/);
  assert.doesNotMatch(alertFeed, /spatial-stats-strip/);
});
