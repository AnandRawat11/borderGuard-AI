/**
 * Tactical Audio Synthesizer, Voice Warning Assistant & Web Notification Engine for IBVAP.
 * Uses Web Audio API tones plus optional Web Speech Synthesis (en-IN / hi-IN)
 * with zero external dependencies or network requests.
 */

export type VoiceLanguage = 'en' | 'hi';

export interface VoiceAlertInput {
  type?: string;
  sev?: string;
  camId?: string;
  camName?: string;
  detail?: string;
  detectedClass?: string;
}

export function buildVoiceWarningMessage(
  input: VoiceAlertInput,
  lang: VoiceLanguage = 'en',
): string {
  const rawCam = (input.camName || input.camId || 'perimeter camera').replace(/[·_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const type = (input.type || 'suspicious').toLowerCase();
  const sev = (input.sev || '').toLowerCase();
  const item = (input.detectedClass || '').replace(/[_-]+/g, ' ').trim();

  if (lang === 'hi') {
    if (type === 'weapon') {
      return item
        ? `Chetavni! ${rawCam} par sandigdh hathiyar ${item} detect hua hai.`
        : `Chetavni! ${rawCam} par high priority weapon detect hua hai.`;
    }
    if (type === 'intrusion') {
      return `Savdhan! ${rawCam} par perimeter intrusion detect hua hai.`;
    }
    if (type === 'watchlist') {
      return `Savdhan! ${rawCam} par watchlist vyakti ki pahchan hui hai.`;
    }
    if (type === 'anpr') {
      return `Suchna! ${rawCam} par vehicle number plate detect hua hai.`;
    }
    if (item) {
      return `Savdhan! ${rawCam} par sandigdh vastu ${item} detect hui hai.`;
    }
    return sev === 'high'
      ? `Chetavni! ${rawCam} par gambhir sandigdh gatividhi detect hui hai.`
      : `Savdhan! ${rawCam} par sandigdh gatividhi detect hui hai.`;
  }

  if (type === 'weapon') {
    return item
      ? `Warning! Critical weapon alert: ${item} detected on ${rawCam}.`
      : `Warning! Critical weapon threat detected on ${rawCam}.`;
  }
  if (type === 'intrusion') {
    return `Alert! Perimeter intrusion detected on ${rawCam}.`;
  }
  if (type === 'watchlist') {
    return `Alert! Watchlist subject matched on ${rawCam}.`;
  }
  if (type === 'anpr') {
    return `Notice! Vehicle plate detected on ${rawCam}.`;
  }
  if (item) {
    return `Alert! Suspicious item ${item} detected on ${rawCam}.`;
  }
  return sev === 'high'
    ? `Warning! High priority suspicious activity detected on ${rawCam}.`
    : `Alert! Suspicious activity detected on ${rawCam}.`;
}

class SoundService {
  private audioCtx: AudioContext | null = null;
  private isMuted: boolean = false;
  private volume: number = 0.8; // 0.0 to 1.0
  private sirenInterval: any = null;
  private sirenActive: boolean = false;
  private desktopNotificationsEnabled: boolean = false;
  private voiceEnabled: boolean = true;
  private voiceLanguage: VoiceLanguage = 'en';
  private lastSpokenAt: Map<string, number> = new Map();
  private readonly voiceCooldownMs = 12000;
  private listeners: Set<() => void> = new Set();

  constructor() {
    // Load preferences from localStorage
    try {
      const savedMute = localStorage.getItem('ibvap_sound_muted');
      if (savedMute !== null) {
        this.isMuted = savedMute === 'true';
      }
      const savedVol = localStorage.getItem('ibvap_sound_volume');
      if (savedVol !== null) {
        this.volume = Math.max(0, Math.min(1, parseFloat(savedVol)));
      }
      const savedDesktop = localStorage.getItem('ibvap_desktop_notifications');
      if (savedDesktop !== null) {
        this.desktopNotificationsEnabled = savedDesktop === 'true';
      }
      const savedVoice = localStorage.getItem('ibvap_voice_enabled');
      if (savedVoice !== null) {
        this.voiceEnabled = savedVoice === 'true';
      }
      const savedVoiceLang = localStorage.getItem('ibvap_voice_lang');
      if (savedVoiceLang === 'hi' || savedVoiceLang === 'en') {
        this.voiceLanguage = savedVoiceLang;
      }
    } catch {
      // Ignore storage errors
    }

    // Attempt to unlock AudioContext on first user interaction
    if (typeof window !== 'undefined') {
      const unlockAudio = () => {
        this.initContext();
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
          this.audioCtx.resume();
        }
        window.removeEventListener('click', unlockAudio);
        window.removeEventListener('keydown', unlockAudio);
        window.removeEventListener('touchstart', unlockAudio);
      };
      window.addEventListener('click', unlockAudio, { passive: true });
      window.addEventListener('keydown', unlockAudio, { passive: true });
      window.addEventListener('touchstart', unlockAudio, { passive: true });
    }
  }

  private initContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioContextClass) {
        this.audioCtx = new AudioContextClass();
      }
    }
    return this.audioCtx;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    this.listeners.forEach(fn => fn());
  }

  public getMuted(): boolean {
    return this.isMuted;
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    try {
      localStorage.setItem('ibvap_sound_muted', String(muted));
    } catch {}
    if (muted) {
      if (this.sirenActive) {
        this.stopSiren();
      }
      this.stopVoice();
    }
    this.notify();
  }

  public isVoiceSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof SpeechSynthesisUtterance !== 'undefined'
    );
  }

  public getVoiceEnabled(): boolean {
    return this.voiceEnabled;
  }

  public setVoiceEnabled(enabled: boolean) {
    this.voiceEnabled = enabled;
    try {
      localStorage.setItem('ibvap_voice_enabled', String(enabled));
    } catch {}
    if (!enabled) {
      this.stopVoice();
    }
    this.notify();
  }

  public toggleVoice(): boolean {
    const next = !this.voiceEnabled;
    this.setVoiceEnabled(next);
    return next;
  }

  public getVoiceLanguage(): VoiceLanguage {
    return this.voiceLanguage;
  }

  public setVoiceLanguage(lang: VoiceLanguage) {
    this.voiceLanguage = lang === 'hi' ? 'hi' : 'en';
    try {
      localStorage.setItem('ibvap_voice_lang', this.voiceLanguage);
    } catch {}
    this.notify();
  }

  public stopVoice() {
    if (!this.isVoiceSupported()) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore speech synthesis errors
    }
  }

  public speakAlertWarning(
    input: VoiceAlertInput,
    options: { force?: boolean; lang?: VoiceLanguage } = {},
  ): boolean {
    if (this.isMuted || this.volume <= 0 || !this.voiceEnabled || !this.isVoiceSupported()) {
      return false;
    }

    const now = Date.now();
    const cooldownKey = `${input.camId || input.camName || 'sector'}:${(input.type || 'suspicious').toLowerCase()}`;
    if (!options.force) {
      const last = this.lastSpokenAt.get(cooldownKey) || 0;
      if (now - last < this.voiceCooldownMs) {
        return false;
      }
    }

    const lang = options.lang || this.voiceLanguage;
    const message = buildVoiceWarningMessage(input, lang);

    try {
      const synth = window.speechSynthesis;
      const isUrgent = (input.sev || '').toLowerCase() === 'high' || (input.type || '').toLowerCase() === 'weapon';

      if (options.force || isUrgent) {
        synth.cancel();
      } else if (synth.speaking || synth.pending) {
        // Avoid queuing multiple low/medium warnings over active speech
        return false;
      }

      const utterance = new SpeechSynthesisUtterance(message);
      const targetLangTag = lang === 'hi' ? 'hi-IN' : 'en-IN';
      utterance.lang = targetLangTag;
      utterance.volume = Math.max(0, Math.min(1, this.volume));
      utterance.rate = 1.0;
      utterance.pitch = isUrgent ? 1.05 : 1.0;

      const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
      if (voices.length > 0) {
        const preferred =
          voices.find(v => v.lang.toLowerCase() === targetLangTag.toLowerCase()) ||
          voices.find(v => v.lang.toLowerCase().startsWith(lang === 'hi' ? 'hi' : 'en'));
        if (preferred) {
          utterance.voice = preferred;
        }
      }

      if (this.lastSpokenAt.size >= 200) {
        const oldestKey = this.lastSpokenAt.keys().next().value;
        if (oldestKey) this.lastSpokenAt.delete(oldestKey);
      }
      this.lastSpokenAt.set(cooldownKey, now);

      synth.speak(utterance);
      return true;
    } catch (e) {
      console.warn('Voice warning synthesis skipped:', e);
      return false;
    }
  }

  public testVoiceWarning(lang?: VoiceLanguage): boolean {
    if (lang) {
      this.setVoiceLanguage(lang);
    }
    return this.speakAlertWarning(
      {
        type: 'weapon',
        sev: 'high',
        camName: 'Camera 1',
        detectedClass: 'knife',
      },
      { force: true, lang: lang || this.voiceLanguage },
    );
  }

  public toggleMute(): boolean {
    this.setMuted(!this.isMuted);
    return this.isMuted;
  }

  public getVolume(): number {
    return this.volume;
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    try {
      localStorage.setItem('ibvap_sound_volume', String(this.volume));
    } catch {}
    this.notify();
  }

  public isSirenOn(): boolean {
    return this.sirenActive;
  }

  public getDesktopNotifications(): boolean {
    return this.desktopNotificationsEnabled;
  }

  public async setDesktopNotifications(enabled: boolean): Promise<boolean> {
    if (enabled && typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission !== 'granted') {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          this.desktopNotificationsEnabled = false;
          try {
            localStorage.setItem('ibvap_desktop_notifications', 'false');
          } catch {}
          this.notify();
          return false;
        }
      }
    }
    this.desktopNotificationsEnabled = enabled;
    try {
      localStorage.setItem('ibvap_desktop_notifications', String(enabled));
    } catch {}
    this.notify();
    return enabled;
  }

  public playTone(freq: number, type: OscillatorType, duration: number, startGain = 1.0, endGain = 0.001) {
    if (this.isMuted || this.volume <= 0) return;
    const ctx = this.initContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume();
    }

    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);

      const targetGain = startGain * this.volume;
      gain.gain.setValueAtTime(targetGain, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, endGain * this.volume), ctx.currentTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + duration);
    } catch (e) {
      console.warn('Audio synthesis warning:', e);
    }
  }

  /**
   * Tactical Critical Threat Alert: Discreet, non-looping dual-tone chime (sine wave)
   * High-contrast tactical alert that does NOT loop or disrupt the operator.
   */
  public playCriticalAlertTone() {
    if (this.isMuted) return;
    this.playTone(660, 'sine', 0.15, 0.4, 0.05);
    setTimeout(() => {
      if (!this.isMuted) {
        this.playTone(880, 'sine', 0.22, 0.45, 0.01);
      }
    }, 120);
  }

  /**
   * Compatibility alias that plays the clean alert tone without looping
   */
  public playCriticalSiren(_autoStopSeconds?: number) {
    this.playCriticalAlertTone();
  }

  public stopSiren() {
    if (this.sirenInterval) {
      clearInterval(this.sirenInterval);
      this.sirenInterval = null;
    }
    if (this.sirenActive) {
      this.sirenActive = false;
      this.notify();
    }
    this.stopVoice();
  }

  /**
   * Warning Electronic Ping: Double ascending electronic chime (587Hz -> 880Hz)
   */
  public playWarningChime() {
    if (this.isMuted) return;
    this.playTone(587.33, 'sine', 0.12, 0.4, 0.05);
    setTimeout(() => {
      if (!this.isMuted) {
        this.playTone(880.0, 'sine', 0.2, 0.5, 0.01);
      }
    }, 130);
  }

  /**
   * Informational Ping: Soft tactical sonar blip (440Hz)
   */
  public playInfoPing() {
    if (this.isMuted) return;
    this.playTone(440, 'triangle', 0.16, 0.25, 0.01);
  }

  /**
   * Alert Acknowledged: Short high-tech confirmation arpeggio (523Hz -> 659Hz -> 784Hz)
   */
  public playAcknowledgeChime() {
    if (this.isMuted) return;
    this.playTone(523.25, 'sine', 0.08, 0.3, 0.05);
    setTimeout(() => {
      this.playTone(659.25, 'sine', 0.08, 0.3, 0.05);
      setTimeout(() => {
        this.playTone(783.99, 'sine', 0.14, 0.35, 0.01);
      }, 70);
    }, 70);
  }

  /**
   * Alert Resolved: Resolution tone (soft major chord)
   */
  public playResolvedChime() {
    if (this.isMuted) return;
    this.playTone(659.25, 'triangle', 0.2, 0.25, 0.01);
    this.playTone(783.99, 'sine', 0.25, 0.25, 0.01);
  }

  /**
   * Trigger the appropriate sound based on alert severity
   */
  public playAlertSound(sev: 'high' | 'med' | 'low') {
    if (sev === 'high') {
      this.playCriticalAlertTone();
    } else if (sev === 'med') {
      this.playWarningChime();
    } else {
      this.playInfoPing();
    }
  }

  /**
   * Test audio cues for operator calibration
   */
  public testSound(sev: 'high' | 'med' | 'low') {
    if (sev === 'high') {
      this.playCriticalAlertTone();
    } else if (sev === 'med') {
      this.playWarningChime();
    } else {
      this.playInfoPing();
    }
  }

  /**
   * Dispatches an OS native desktop notification if permitted and tab is unfocused.
   */
  public dispatchDesktopNotification(title: string, options: NotificationOptions) {
    if (!this.desktopNotificationsEnabled) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    try {
      const notif = new Notification(title, {
        icon: '/favicon.ico',
        badge: '/favicon.ico',
        tag: options.tag || 'ibvap-alert',
        ...options,
      });
      notif.onclick = () => {
        window.focus();
        notif.close();
      };
      // Auto close after 8 seconds
      setTimeout(() => notif.close(), 8000);
    } catch (e) {
      console.warn('Desktop notification error:', e);
    }
  }
}

export const soundService = new SoundService();
