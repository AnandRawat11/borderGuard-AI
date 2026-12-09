import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

const root = path.resolve(process.cwd(), 'src');
const readSource = relative => fs.readFileSync(path.join(root, relative), 'utf8');

function loadSoundServiceWithMockSpeech() {
  const spoken = [];
  let cancelledCount = 0;

  class FakeUtterance {
    constructor(text) {
      this.text = text;
      this.lang = '';
      this.volume = 1;
      this.rate = 1;
      this.pitch = 1;
      this.voice = null;
    }
  }

  const fakeStorage = new Map();
  globalThis.localStorage = {
    getItem: k => (fakeStorage.has(k) ? fakeStorage.get(k) : null),
    setItem: (k, v) => fakeStorage.set(k, String(v)),
    removeItem: k => fakeStorage.delete(k),
  };

  globalThis.SpeechSynthesisUtterance = FakeUtterance;
  globalThis.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    speechSynthesis: {
      speaking: false,
      pending: false,
      getVoices: () => [
        { lang: 'en-IN', name: 'Rishi' },
        { lang: 'hi-IN', name: 'Lekha' },
      ],
      speak: u => spoken.push(u),
      cancel: () => {
        cancelledCount += 1;
      },
    },
  };

  const tsCode = readSource('services/soundService.ts');
  const { code } = esbuild.transformSync(tsCode, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  const fn = new Function('exports', 'module', code);
  fn(mod.exports, mod);
  return {
    ...mod.exports,
    spoken,
    getCancelledCount: () => cancelledCount,
  };
}

test('voice assistant generates English and Hindi warnings, honors cooldown, and stops on mute', () => {
  const {
    soundService,
    buildVoiceWarningMessage,
    spoken,
    getCancelledCount,
  } = loadSoundServiceWithMockSpeech();

  try {
    const enMsg = buildVoiceWarningMessage(
      { type: 'weapon', sev: 'high', camName: 'CAM-01 · North', detectedClass: 'knife' },
      'en',
    );
    assert.match(enMsg, /Warning! Critical weapon alert: knife detected on CAM-01 North\./);

    const hiMsg = buildVoiceWarningMessage(
      { type: 'intrusion', sev: 'high', camName: 'CAM-02' },
      'hi',
    );
    assert.match(hiMsg, /Savdhan! CAM-02 par perimeter intrusion detect hua hai\./);

    // First alert speaks using English voice
    const firstOk = soundService.speakAlertWarning({
      type: 'weapon',
      sev: 'high',
      camId: 'cam-1',
      camName: 'North Gate',
      detectedClass: 'knife',
    });
    assert.equal(firstOk, true);
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].lang, 'en-IN');
    assert.equal(spoken[0].voice?.name, 'Rishi');

    // Immediate duplicate on same cam/type is blocked by 12s cooldown
    const dupBlocked = soundService.speakAlertWarning({
      type: 'weapon',
      sev: 'high',
      camId: 'cam-1',
      camName: 'North Gate',
      detectedClass: 'knife',
    });
    assert.equal(dupBlocked, false);
    assert.equal(spoken.length, 1);

    // Switching to Hindi and testing bypasses cooldown
    const testOk = soundService.testVoiceWarning('hi');
    assert.equal(testOk, true);
    assert.equal(spoken.length, 2);
    assert.equal(spoken[1].lang, 'hi-IN');
    assert.equal(spoken[1].voice?.name, 'Lekha');

    // Muting stops voice immediately and suppresses new announcements
    const cancelsBefore = getCancelledCount();
    soundService.setMuted(true);
    assert.ok(getCancelledCount() > cancelsBefore);
    const mutedBlocked = soundService.speakAlertWarning(
      { type: 'intrusion', sev: 'high', camId: 'cam-2', camName: 'East Gate' },
      { force: true },
    );
    assert.equal(mutedBlocked, false);
  } finally {
    delete globalThis.window;
    delete globalThis.SpeechSynthesisUtterance;
    delete globalThis.localStorage;
  }
});

test('AppContext, Topbar, and CamViewport wire voice warning controls and triggers', () => {
  const appCtx = readSource('context/AppContext.tsx');
  const topbar = readSource('components/Topbar.tsx');
  const viewport = readSource('components/LiveMonitor/CamViewport.tsx');

  assert.match(appCtx, /speakAlertWarning/);
  assert.match(appCtx, /voiceEnabled/);
  assert.match(appCtx, /voiceLanguage/);
  assert.match(topbar, /topbar-voice-btn/);
  assert.match(topbar, /voice-test-btn/);
  assert.match(topbar, /ti-radio/);
  assert.match(viewport, /maybeSpeakFrameDetection/);
});

test('every ti-* icon class referenced in src/ exists in public/fonts/fonts.css', () => {
  const fontsCss = fs.readFileSync(path.resolve(process.cwd(), 'public/fonts/fonts.css'), 'utf8');
  const defined = new Set([...fontsCss.matchAll(/\.(ti-[a-z0-9-]+)::/g)].map(m => m[1]));
  const missing = [];

  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.(tsx?|jsx?)$/.test(ent.name)) {
        const txt = fs.readFileSync(full, 'utf8');
        for (const m of txt.matchAll(/\b(ti-[a-z0-9-]+)\b/g)) {
          const icon = m[1];
          if (icon !== 'ti-chevron' && !defined.has(icon)) {
            missing.push(`${icon} (${path.relative(process.cwd(), full)})`);
          }
        }
      }
    }
  }
  walk(root);
  assert.deepEqual(missing, []);
});
