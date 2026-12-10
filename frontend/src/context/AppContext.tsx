import React, { createContext, useContext, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Camera, Alert, PageId, DetectionBox, TypeMeta, AlertState, WatchlistEntry, FenceRule } from '../types';
import { captureFrameWithBoxes } from '../services/evidenceCapture';
import { api, UserAuth, MetricsResponse, ReadinessResponse } from '../services/api';
import { soundService, VoiceLanguage } from '../services/soundService';
import { evaluateDetectionAgainstRules } from '../utils/fenceRules';
import {
  isWebcamCapable,
  DEFAULT_WEBCAM_CAMERA_ID,
  resolveWebcamCamera,
  computeTelemetryFreshness,
  TELEMETRY_STALE_THRESHOLD_MS
} from '../utils/camera';

export const TYPE_META: Record<string, TypeMeta> = {
  intrusion: { label: 'Virtual Fence Intrusion', icon: 'ti-fence', cls: 'text-red bg-red-d border-red/30', sev: 'high' },
  weapon: { label: 'Guns, Firearms & Prohibited Weapons', icon: 'ti-crosshair', cls: 'text-red bg-red-d border-red/30', sev: 'high' },
  watchlist: { label: 'Watchlist Candidate', icon: 'ti-fingerprint', cls: 'text-red bg-red-d border-red/30', sev: 'high' },
  anpr: { label: 'ANPR Plate Match', icon: 'ti-license', cls: 'text-blue bg-blue-d border-blue/30', sev: 'med' },
  loiter: { label: 'Loitering Detected', icon: 'ti-walk', cls: 'text-amber bg-amber-d border-amber/30', sev: 'med' },
  night: { label: 'Night Movement', icon: 'ti-moon', cls: 'text-violet bg-violet-d border-violet/30', sev: 'low' }
};

const DEMO_CAMS: Camera[] = [
  { id: 'cam-1', name: 'CAM-01 · Live Camera Feed', location: 'BOP Alpha — Tactical Sentry', online: true, priority: 'High', fps: 15, night: false, scene: 'fence', geo: '29.5481°N 74.8763°E', anchor: { left: 44, top: 46, w: 12, h: 26 }, rtspUrl: '', supportsWebcam: true, sourceType: 'webcam' },
  { id: 'cam-2', name: 'CAM-02 · Perimeter Fixture Stream', location: 'Perimeter Sector — Fixture Ingest', online: true, priority: 'High', fps: 12, night: false, scene: 'gate', geo: '29.5502°N 74.8791°E', anchor: { left: 41, top: 52, w: 18, h: 24 }, rtspUrl: '', supportsWebcam: false, sourceType: 'fixture' },
];

let alertSeq = 1;
export function mkAlert(
  type: string,
  camId: string,
  minsAgo: number,
  detail: string,
  reviewed = false,
  snapshot?: string | null,
  customConf?: number,
  provenance: 'detector' | 'simulation' = 'detector',
  camera?: Camera,
  trackId?: string,
  verificationStatus: 'potential' | 'verified_ai' | 'officer_reviewed' = 'verified_ai',
  supportingDetections = 1,
  firstDetectedAt?: Date | string | null,
  lastDetectedAt?: Date | string | null
): Alert {
  const cam = camera || DEMO_CAMS.find(c => c.id === camId) || DEMO_CAMS[0];
  const t = new Date(Date.now() - minsAgo * 60000);
  const meta = TYPE_META[type] || TYPE_META.intrusion;
  return {
    id: 'EVT-' + String(alertSeq++).padStart(4, '0'),
    type: type as any,
    sev: meta.sev,
    camId: cam.id,
    camName: cam.name,
    location: cam.location,
    confidence: customConf || Math.round((0.78 + Math.random() * 0.2) * 100),
    trackId: trackId || ('#' + (100 + Math.floor(Math.random() * 900))),
    detail,
    reviewed,
    state: reviewed ? 'resolved' : 'open',
    provenance,
    verificationStatus: reviewed ? 'officer_reviewed' : verificationStatus,
    supportingDetections,
    firstDetectedAt: firstDetectedAt || t,
    lastDetectedAt: lastDetectedAt || t,
    ruleId: `rule-${cam.id}-01`,
    ruleVersion: '1.0',
    ts: t,
    snapshot: snapshot || null,
  };
}

const isSimulationAlert = (alert: Alert): boolean => (
  alert.provenance === 'simulation'
  || String(alert.detail || '').toUpperCase().includes('[SIMULATION]')
);

interface AppContextType {
  cams: Camera[];
  alerts: Alert[];
  activeCamId: string;
  currentPage: PageId;
  armed: boolean;
  webcamStream: MediaStream | null;
  webcamActive: boolean;
  isHardwareWebcam: boolean;
  webcamError: string | null;
  liveDetections: DetectionBox[];
  cameraDetections: Record<string, DetectionBox[]>;
  detectorEngine: string;
  webcamFps: number;
  cam1Fps: number;
  webcamCam: Camera | null;
  webcamCamId: string | null;
  isCamWebcamActive: (camId?: string | null) => boolean;
  isFenceBreached: boolean;
  fenceStatus: 'clear' | 'near_warning' | 'breach';
  cameraFenceStatus: Record<string, 'clear' | 'near_warning' | 'breach'>;
  registerCameraElement: (camId: string, el: HTMLVideoElement | HTMLImageElement | null) => void;
  activeLightboxAlert: Alert | null;
  fullscreenCamId: string | null;
  videoRef: React.RefObject<HTMLVideoElement>;
  activeStreamRef: React.MutableRefObject<HTMLImageElement | HTMLVideoElement | null>;
  currentUser: UserAuth | null;
  streamUrls: Record<string, string>;
  demoMode: boolean;
  backendConnected: boolean;
  apiAvailable: boolean;
  websocketConnected: boolean;
  metrics: MetricsResponse | null;
  lastMetricsAt: number | null;
  telemetryFreshness: 'live' | 'stale' | 'unavailable';
  readiness: ReadinessResponse | null;
  latencyPingMs: number | null;
  notice: { type: 'error' | 'success'; message: string } | null;
  mobileMenuOpen: boolean;
  theme: 'light' | 'dark';
  sidebarCollapsed: boolean;
  toggleTheme: () => void;
  setTheme: (theme: 'light' | 'dark') => void;
  toggleSidebar: () => void;
  toggleArmed: () => void;
  selectCam: (id: string) => void;
  goToPage: (page: PageId) => void;
  markReviewed: (id: string, reason?: string) => void;
  updateAlertState: (id: string, state: AlertState, assignedTo?: string, note?: string) => void;
  openLightbox: (id: string) => void;
  closeLightbox: () => void;
  openFullscreen: (camId: string) => void;
  closeFullscreen: () => void;
  triggerWeaponDemo: () => void;
  addAlert: (alert: Alert) => void;
  toggleCamOnline: (id: string) => void;
  toggleCamNight: (id: string) => void;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, email?: string) => Promise<void>;
  logout: () => void;
  switchRoleDemo: (role: 'operator' | 'supervisor' | 'admin') => Promise<void>;
  startWebcam: () => Promise<void>;
  stopWebcam: () => void;
  showNotice: (type: 'error' | 'success', message: string) => void;
  dismissNotice: () => void;
  toggleMobileMenu: () => void;
  closeMobileMenu: () => void;
  activePatrolAlert: Alert | null;
  openPatrolModal: (alert?: Alert) => void;
  closePatrolModal: () => void;
  soundEnabled: boolean;
  toggleSound: () => void;
  voiceSupported: boolean;
  voiceEnabled: boolean;
  toggleVoice: () => void;
  voiceLanguage: VoiceLanguage;
  setVoiceLanguage: (lang: VoiceLanguage) => void;
  testVoice: (lang?: VoiceLanguage) => boolean;
  soundVolume: number;
  setSoundVolume: (volume: number) => void;
  isSirenActive: boolean;
  silenceSiren: () => void;
  testSound: (sev: 'high' | 'med' | 'low') => void;
  desktopNotificationsEnabled: boolean;
  toggleDesktopNotifications: () => Promise<boolean>;
  activeCriticalAlert: Alert | null;
  dismissCriticalBanner: () => void;
  escalateAlert: (id: string, target: string, notes?: string, deadlineMinutes?: number) => Promise<void>;
  bulkUpdateAlerts: (ids: string[], state: AlertState, reasonCode?: string, notes?: string) => Promise<void>;
  watchlistEntries: WatchlistEntry[];
  refreshWatchlist: () => Promise<void>;
  fenceRules: FenceRule[];
  refreshFenceRules: () => Promise<void>;
  createFenceRule: (rule: Partial<FenceRule>) => Promise<FenceRule>;
  toggleFenceRule: (ruleId: string) => Promise<void>;
  deleteFenceRule: (ruleId: string) => Promise<void>;
  addCamera: (cameraData: Partial<Camera> & { name: string; rtspUrl?: string }) => Promise<Camera>;
  removeCamera: (camId: string) => Promise<void>;
  localStreams: Record<string, MediaStream>;
  localVideoUrls: Record<string, string>;
  addLocalCameraFeed: (feed: { type: 'cam' | 'rtsp' | 'file'; name: string; stream?: MediaStream; url?: string; rtspUrl?: string }) => Camera;
  removeLocalCameraFeed: (camId: string) => void;
  clearLocalCameraFeeds: () => void;
}

const AppContext = createContext<AppContextType | null>(null);

// Demo data and local role switching are opt-in. Production must establish an
// authenticated session through the explicit login flow.
export const DEMO_MODE = String((import.meta as any).env?.VITE_DEMO_MODE || '').toLowerCase() === 'true';

// Read initial page from browser location path
const getInitialPage = (): PageId => {
  if (typeof window !== 'undefined') {
    const path = window.location.pathname.replace(/^\/|\/+$/g, '').toLowerCase();
    const validPages: PageId[] = ['dashboard', 'monitor', 'camgrid', 'alerts', 'vault', 'analytics', 'models', 'cam-config', 'watchlist', 'features', 'contact', 'privacy', 'terms', 'ai-investigation', 'ai-briefing', 'dashboard-settings'];
    if (path === 'overview') return 'dashboard';
    if (path === 'timeline') return 'analytics';
    if (path === 'cameras') return 'camgrid';
    if (path === 'vault') return 'alerts';
    if (validPages.includes(path as PageId)) return path as PageId;
  }
  return 'not-found';
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {

  const [cams, setCams] = useState<Camera[]>(DEMO_MODE ? DEMO_CAMS : []);
  const [localStreams, setLocalStreams] = useState<Record<string, MediaStream>>({});
  const [localVideoUrls, setLocalVideoUrls] = useState<Record<string, string>>({});
  const localStreamsRef = useRef<Record<string, MediaStream>>({});
  const localVideoUrlsRef = useRef<Record<string, string>>({});
  const [streamUrls, setStreamUrls] = useState<Record<string, string>>({});
  const [wsGrant, setWsGrant] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [activeCamId, setActiveCamId] = useState<string>('cam-1');
  const [currentPage, setCurrentPage] = useState<PageId>(getInitialPage);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('ibvap-theme');
      if (saved === 'dark') return 'dark';
    } catch {
      // Ignore storage access errors
    }
    return 'light'; // Porcelain light mode is default per Spatial Glass specification
  });

  // Listen to browser back/forward buttons
  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      if (e.state?.page) {
        setCurrentPage(e.state.page);
      } else {
        setCurrentPage(getInitialPage());
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    try {
      document.documentElement.setAttribute('data-theme', theme);
      if (theme === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      localStorage.setItem('ibvap-theme', theme);
    } catch (e) {
      console.warn('Could not persist theme to localStorage', e);
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setThemeState(prev => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const setTheme = useCallback((newTheme: 'light' | 'dark') => {
    setThemeState(newTheme);
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(prev => !prev);
  }, []);

  const [armed, setArmed] = useState<boolean>(true);
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const [webcamActive, setWebcamActive] = useState<boolean>(DEMO_MODE);
  const [isHardwareWebcam, setIsHardwareWebcam] = useState<boolean>(false);
  const [webcamError, setWebcamError] = useState<string | null>(null);
  const [liveDetections, setLiveDetections] = useState<DetectionBox[]>([]);
  const [cameraDetections, setCameraDetections] = useState<Record<string, DetectionBox[]>>({});
  const cameraDetectionsRef = useRef<Record<string, DetectionBox[]>>({});
  const [detectorEngine, setDetectorEngine] = useState<string>('Initializing AI...');
  const [webcamFps, setWebcamFps] = useState<number>(0);
  const cam1Fps = webcamFps;
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [lastMetricsAt, setLastMetricsAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [readiness, setReadiness] = useState<ReadinessResponse | null>(null);
  const [latencyPingMs, setLatencyPingMs] = useState<number | null>(null);
  const [isFenceBreached, setIsFenceBreached] = useState<boolean>(false);
  const [fenceStatus, setFenceStatus] = useState<'clear' | 'near_warning' | 'breach'>('clear');
  const [cameraFenceStatus, setCameraFenceStatus] = useState<Record<string, 'clear' | 'near_warning' | 'breach'>>({});
  const cameraFenceStatusRef = useRef<Record<string, 'clear' | 'near_warning' | 'breach'>>({});
  const [activeLightboxAlert, setActiveLightboxAlert] = useState<Alert | null>(null);
  const [fullscreenCamId, setFullscreenCamId] = useState<string | null>(null);

  // Tactical Audio & Alert Sound State
  const [soundMuted, setSoundMuted] = useState<boolean>(() => soundService.getMuted());
  const [soundVolumeState, setSoundVolumeState] = useState<number>(() => soundService.getVolume());
  const [isSirenActive, setIsSirenActive] = useState<boolean>(() => soundService.isSirenOn());
  const [desktopNotifs, setDesktopNotifs] = useState<boolean>(() => soundService.getDesktopNotifications());
  const [voiceEnabledState, setVoiceEnabledState] = useState<boolean>(() => soundService.getVoiceEnabled());
  const [voiceLangState, setVoiceLangState] = useState<VoiceLanguage>(() => soundService.getVoiceLanguage());
  const [dismissedCriticalId, setDismissedCriticalId] = useState<string | null>(null);

  useEffect(() => {
    return soundService.subscribe(() => {
      setSoundMuted(soundService.getMuted());
      setSoundVolumeState(soundService.getVolume());
      setIsSirenActive(soundService.isSirenOn());
      setDesktopNotifs(soundService.getDesktopNotifications());
      setVoiceEnabledState(soundService.getVoiceEnabled());
      setVoiceLangState(soundService.getVoiceLanguage());
    });
  }, []);

  // Compute active critical alert for high-contrast Emergency Banner
  const activeCriticalAlert = useMemo<Alert | null>(() => {
    if (!armed) return null;
    const topUrgent = alerts.find(a => (a.sev === 'high' || a.type === 'weapon') && (!a.reviewed && (a.state === 'open' || !a.state)));
    if (!topUrgent || topUrgent.id === dismissedCriticalId) return null;
    return topUrgent;
  }, [alerts, armed, dismissedCriticalId]);

  // Authentication & Backend Status
  const [currentUser, setCurrentUser] = useState<UserAuth | null>(() => {
    try {
      const saved = localStorage.getItem('ibvap_auth');
      if (saved) {
        try { return JSON.parse(saved); } catch (e) { return null; }
      }
    } catch {
      // Storage may be unavailable in privacy-restricted browsers.
    }
    return DEMO_MODE ? { username: 'operator', role: 'operator', accessToken: '' } : null;
  });
  const [apiAvailable, setApiAvailable] = useState<boolean>(false);
  const [websocketConnected, setWebsocketConnected] = useState<boolean>(false);
  const backendConnected = apiAvailable;
  const [notice, setNotice] = useState<{ type: 'error' | 'success'; message: string } | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activePatrolAlert, setActivePatrolAlert] = useState<Alert | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const activeStreamRef = useRef<HTMLImageElement | HTMLVideoElement | null>(null);
  const activeCamIdRef = useRef<string>(activeCamId);
  const camsRef = useRef<Camera[]>(cams);
  const armedRef = useRef<boolean>(armed);
  const webcamActiveRef = useRef<boolean>(webcamActive);
  const apiAvailableRef = useRef<boolean>(apiAvailable);
  const accessTokenRef = useRef<string | undefined>(currentUser?.accessToken);
  const cameraElementsRef = useRef<Map<string, Set<HTMLVideoElement | HTMLImageElement>>>(new Map());
  const bgElementsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const roundRobinCursorRef = useRef<number>(0);

  useEffect(() => {
    activeCamIdRef.current = activeCamId;
    setLiveDetections(cameraDetectionsRef.current[activeCamId] || []);
  }, [activeCamId]);
  useEffect(() => {
    camsRef.current = cams;
    const validIds = new Set(cams.map(c => c.id));
    let detectionsChanged = false;
    const nextDetections: Record<string, DetectionBox[]> = {};
    for (const [cid, boxes] of Object.entries(cameraDetectionsRef.current)) {
      if (validIds.has(cid)) nextDetections[cid] = boxes;
      else detectionsChanged = true;
    }
    if (detectionsChanged) {
      cameraDetectionsRef.current = nextDetections;
      setCameraDetections(nextDetections);
    }
    perCamStateRef.current.forEach((_, cid) => {
      if (!validIds.has(cid)) perCamStateRef.current.delete(cid);
    });
  }, [cams]);
  useEffect(() => {
    armedRef.current = armed;
  }, [armed]);
  useEffect(() => {
    webcamActiveRef.current = webcamActive;
  }, [webcamActive]);
  useEffect(() => {
    apiAvailableRef.current = apiAvailable;
  }, [apiAvailable]);
  useEffect(() => {
    accessTokenRef.current = currentUser?.accessToken;
  }, [currentUser?.accessToken]);

  const registerCameraElement = useCallback((camId: string, el: HTMLVideoElement | HTMLImageElement | null) => {
    if (!camId) return;
    let setForCam = cameraElementsRef.current.get(camId);
    if (!setForCam) {
      setForCam = new Set();
      cameraElementsRef.current.set(camId, setForCam);
    }
    setForCam.forEach(node => {
      if (!node.isConnected) setForCam!.delete(node);
    });
    if (el) {
      setForCam.add(el);
    }
  }, []);

  const ALERT_COOLDOWN_MS = 30000; // 30 seconds configurable cooldown per Feature 2 & 6

  interface PerCamAIState {
    lastIntrusionAt: number;
    lastWeaponAt: number;
    lastLoiterAt: number;
    lastBufferLoiterAt: number;
    lastBackendFallbackAt: number;
    intrusionLatched: boolean;
    crawlLatched: boolean;
    weaponLatched: boolean;
    weaponHistory: Array<{ timestamp: number; class: string; score: number; bbox: number[] }>;
    clientTracks: Map<string, { trackId: string; centroid: [number, number]; lastSeen: number }>;
    nextTrackId: number;
    prevCentroids: Map<string, [number, number]>;
    ruleCooldowns: Map<string, number>;
    ruleLatches: Set<string>;
    bufferTracker: { firstSeen: number | null; alerted: boolean };
    loiterTracker: { firstSeen: number | null; lastSeen: number | null; center: { cx: number; cy: number } | null; alerted: boolean };
    fenceStatus: 'clear' | 'near_warning' | 'breach';
  }

  const perCamStateRef = useRef<Map<string, PerCamAIState>>(new Map());
  const getPerCamState = (camId: string): PerCamAIState => {
    let st = perCamStateRef.current.get(camId);
    if (!st) {
      st = {
        lastIntrusionAt: 0,
        lastWeaponAt: 0,
        lastLoiterAt: 0,
        lastBufferLoiterAt: 0,
        lastBackendFallbackAt: 0,
        intrusionLatched: false,
        crawlLatched: false,
        weaponLatched: false,
        weaponHistory: [],
        clientTracks: new Map(),
        nextTrackId: 101,
        prevCentroids: new Map(),
        ruleCooldowns: new Map(),
        ruleLatches: new Set(),
        bufferTracker: { firstSeen: null, alerted: false },
        loiterTracker: { firstSeen: null, lastSeen: null, center: null, alerted: false },
        fenceStatus: 'clear'
      };
      perCamStateRef.current.set(camId, st);
    }
    return st;
  };

  const [watchlistEntries, setWatchlistEntries] = useState<WatchlistEntry[]>([]);
  const watchlistEntriesRef = useRef<WatchlistEntry[]>([]);
  const [fenceRules, setFenceRules] = useState<FenceRule[]>([]);
  const fenceRulesRef = useRef<FenceRule[]>([]);

  useEffect(() => {
    fenceRulesRef.current = fenceRules;
  }, [fenceRules]);

  const refreshWatchlist = useCallback(async () => {
    try {
      const siteId = currentUser?.siteIds?.find(id => id !== '*') || 'site-alpha';
      const res = await api.getWatchlist(siteId, currentUser?.accessToken);
      if (res && Array.isArray(res.entries)) {
        setWatchlistEntries(res.entries);
        watchlistEntriesRef.current = res.entries;
      }
    } catch {
      // ignore
    }
  }, [currentUser?.siteIds, currentUser?.accessToken]);

  useEffect(() => {
    void refreshWatchlist();
  }, [refreshWatchlist]);

  const fpsCountRef = useRef<number>(0);
  const lastFpsTimeRef = useRef<number>(performance.now());

  // Clock tick to evaluate telemetry freshness every second
  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Telemetry freshness: live (<15s), stale (>=15s), or unavailable
  const telemetryFreshness = useMemo<'live' | 'stale' | 'unavailable'>(() => {
    return computeTelemetryFreshness(metrics, lastMetricsAt, nowTick);
  }, [metrics, lastMetricsAt, nowTick]);

  // Centralized resolution of webcam-capable camera
  const webcamCam = useMemo(() => {
    return resolveWebcamCamera(cams);
  }, [cams]);

  const webcamCamId = webcamCam?.id ?? null;

  const isCamWebcamActive = useCallback((camId?: string | null): boolean => {
    if (!camId) return false;
    const target = cams.find(c => c.id === camId);
    return isWebcamCapable(target);
  }, [cams]);

  // Synchronize with backend on mount or user change
  useEffect(() => {
    let mounted = true;
    async function loadBackend() {
      try {
        let token = currentUser?.accessToken;
        let isTokenExpired = false;
        if (token) {
          try {
            const parts = token.split('.');
            if (parts.length === 3) {
              const payload = JSON.parse(atob(parts[1]));
              if (payload.exp && Date.now() >= payload.exp * 1000 - 30000) {
                isTokenExpired = true;
              }
            }
          } catch {
            isTokenExpired = true;
          }
        }

        if (isTokenExpired) {
          if (mounted) {
            setCurrentUser(null);
            localStorage.removeItem('ibvap_auth');
          }
          token = undefined;
        }

        const pingStart = performance.now();
        const [camsRes, alertsRes, metricsRes, readyRes, fenceRulesRes] = await Promise.all([
          api.getCameras(token).catch(() => null),
          api.getAlerts(undefined, token).catch(() => null),
          api.getMetrics(token).catch(() => null),
          api.getReadiness().catch(() => null),
          api.getFenceRules(undefined, token).catch(() => null)
        ]);
        if (!mounted) return;
        setLatencyPingMs(Math.round(performance.now() - pingStart));
        setApiAvailable(Boolean(camsRes || alertsRes || metricsRes || readyRes));
        if (fenceRulesRes) {
          setFenceRules(fenceRulesRes);
          fenceRulesRef.current = fenceRulesRes;
        }
        if (camsRes) {
          setCams(prev => {
            const localOnly = prev.filter(c => c.isLocal);
            const backendIds = new Set(camsRes.map(c => c.id));
            const merged = [...camsRes, ...localOnly.filter(c => !backendIds.has(c.id))];
            if (merged.length > 0) {
              setActiveCamId(curr => merged.some(c => c.id === curr) ? curr : merged[0].id);
            }
            return merged;
          });
        }
        if (alertsRes) {
          setAlerts(DEMO_MODE ? alertsRes : alertsRes.filter(alert => !isSimulationAlert(alert)));
        }
        if (metricsRes) {
          setMetrics(metricsRes);
          setLastMetricsAt(Date.now());
        }
        if (readyRes) setReadiness(readyRes);
      } catch (err) {
        console.warn('Backend sync error (using local fallback):', err);
      }
    }
    loadBackend();
    return () => { mounted = false; };
  }, [currentUser?.accessToken]);

  // Browser media elements and native WebSockets cannot set Authorization
  // headers. Refresh narrowly scoped grants before they expire instead of
  // leaking the long-lived bearer token into a URL.
  useEffect(() => {
    let cancelled = false;

    const refreshBrowserGrants = async () => {
      const token = currentUser?.accessToken;
      if (!token || cams.length === 0) {
        if (!cancelled) {
          setStreamUrls({});
          setWsGrant(null);
        }
        return;
      }

      const [cameraGrants, alertGrant] = await Promise.all([
        Promise.all(cams.filter(cam => !cam.isLocal).map(async cam => {
          try {
            const result = await api.issueCameraMediaGrant(cam.id, token);
            return [cam.id, api.getStreamUrl(cam.id, result.grant)] as const;
          } catch {
            return null;
          }
        })),
        api.issueWebSocketGrant(token).catch(() => null),
      ]);

      if (cancelled) return;
      setStreamUrls(Object.fromEntries(cameraGrants.filter(Boolean) as Array<readonly [string, string]>));
      setWsGrant(alertGrant?.grant || null);
    };

    void refreshBrowserGrants();
    const refreshTimer = window.setInterval(refreshBrowserGrants, 240_000);
    return () => {
      cancelled = true;
      window.clearInterval(refreshTimer);
    };
  }, [currentUser?.accessToken, cams.map(cam => cam.id).join(',')]);

  // WebSocket Live Alerts Subscription (FR-5.2)
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimeout: any = null;
    let isCancelled = false;

    function connect() {
      if (isCancelled || !currentUser?.accessToken || !wsGrant) return;
      try {
        const url = api.getWsUrl(wsGrant);
        ws = new WebSocket(url);
        ws.onopen = () => {
          if (!isCancelled) setWebsocketConnected(true);
        };
        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (msg.event === 'new_alert' && msg.data) {
              const incoming: Alert = {
                ...msg.data,
                ts: new Date(msg.data.ts)
              };
              if (!DEMO_MODE && isSimulationAlert(incoming)) return;
              setAlerts(prev => {
                if (prev.some(a => a.id === incoming.id)) return prev;
                return [incoming, ...prev];
              });

              // Audible notification cue, voice warning & OS desktop notification
              if (armed) {
                soundService.playAlertSound(incoming.sev);
                soundService.speakAlertWarning({
                  type: incoming.type,
                  sev: incoming.sev,
                  camId: incoming.camId,
                  camName: incoming.camName,
                  detail: incoming.detail,
                });
                if (incoming.sev === 'high') {
                  soundService.dispatchDesktopNotification(`[CRITICAL ALERT] ${incoming.type.toUpperCase()}`, {
                    body: `${incoming.camName}: ${incoming.detail}`,
                    requireInteraction: true
                  });
                }
              }
            } else if (msg.event === 'alert_updated' && msg.data) {
              const updated = msg.data;
              setAlerts(prev => prev.map(a => a.id === updated.id ? { ...a, ...updated, ts: new Date(updated.ts) } : a));
            } else if (msg.event === 'alert_escalated' && msg.data) {
              const esc = msg.data;
              setAlerts(prev => prev.map(a => a.id === esc.alertId ? {
                ...a,
                state: 'escalated' as any,
                escalationTarget: esc.escalationTarget,
                escalationDeadline: esc.deadlineTs ? new Date(esc.deadlineTs) : undefined
              } : a));
            } else if (msg.event === 'bulk_alerts_updated' && msg.data) {
              const { alertIds, newState } = msg.data;
              setAlerts(prev => prev.map(a => alertIds.includes(a.id) ? { ...a, state: newState, reviewed: true } : a));
            } else if (msg.event === 'siren_silenced') {
              soundService.stopSiren();
            } else if (msg.event === 'telemetry_update' && msg.data) {
              const normalized = api.normalizeMetrics(msg.data);
              setMetrics(normalized);
              setLastMetricsAt(Date.now());
              const nextCamDets: Record<string, DetectionBox[]> = { ...cameraDetectionsRef.current };
              let changed = false;
              Object.entries(normalized.cameraTelemetry || {}).forEach(([cid, telem]) => {
                if (Array.isArray(telem.detections)) {
                  nextCamDets[cid] = telem.detections;
                  changed = true;
                }
              });
              if (changed) {
                cameraDetectionsRef.current = nextCamDets;
                setCameraDetections(nextCamDets);
              }
            }
          } catch (e) {
            console.error('WS parse error:', e);
          }
        };
        ws.onerror = () => {
          if (!isCancelled) setWebsocketConnected(false);
        };
        ws.onclose = () => {
          if (!isCancelled) {
            setWebsocketConnected(false);
            reconnectTimeout = setTimeout(connect, 3000);
          }
        };
      } catch (e) {
        if (!isCancelled) reconnectTimeout = setTimeout(connect, 3000);
      }
    }

    connect();
    return () => {
      isCancelled = true;
      if (ws) {
        try { ws.close(); } catch (_) {}
      }
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
    };
  }, [currentUser?.accessToken, wsGrant]);

  // Tactical Synthetic Border Patrol Stream Generator
  // Produces an animated 1280x720 video MediaStream with live sentry movement and telemetry HUD
  const createTacticalStream = useCallback((): MediaStream | null => {
    try {
      if (typeof document === 'undefined') return null;
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext('2d');
      if (!ctx || typeof (canvas as any).captureStream !== 'function') return null;

      let patrolX = 280;
      let patrolDir = 1;

      const drawFrame = () => {
        patrolX += 1.3 * patrolDir;
        if (patrolX > 1020) patrolDir = -1;
        if (patrolX < 240) patrolDir = 1;

        // Dark military border sky & terrain gradient
        const bgGrad = ctx.createLinearGradient(0, 0, 0, 720);
        bgGrad.addColorStop(0, '#040d1a');
        bgGrad.addColorStop(0.58, '#0b2034');
        bgGrad.addColorStop(0.59, '#152b22');
        bgGrad.addColorStop(1, '#07150e');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, 1280, 720);

        // Grid scan lines
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.08)';
        ctx.lineWidth = 1;
        for (let x = 0; x < 1280; x += 100) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, 720);
          ctx.stroke();
        }
        for (let y = 0; y < 720; y += 80) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(1280, y);
          ctx.stroke();
        }

        // Virtual fence boundary line
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.7)';
        ctx.lineWidth = 3;
        ctx.setLineDash([14, 8]);
        ctx.beginPath();
        ctx.moveTo(0, 490);
        ctx.lineTo(1280, 490);
        ctx.stroke();
        ctx.setLineDash([]);

        // Tactical sentry post tower
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(100, 240, 100, 250);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(80, 220, 140, 25);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(135, 260, 30, 40);

        // Sentry patrol figure
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(patrolX, 415, 14, 0, Math.PI * 2); // Head
        ctx.fill();
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(patrolX - 12, 431, 24, 45);   // Torso
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(patrolX - 10, 476, 8, 35);    // Left leg
        ctx.fillRect(patrolX + 2, 476, 8, 35);     // Right leg

        // Sentry rifle silhouette
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(patrolX + 8, 438, 32, 5);

        // Telemetry HUD overlay
        ctx.fillStyle = 'rgba(45, 212, 191, 0.85)';
        ctx.font = 'bold 13px monospace';
        const dateStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
        ctx.fillText(`TACTICAL SENTRY [ACTIVE] | UTC: ${dateStr}Z | SENSOR: 1080P HD`, 35, 72);

        // Center crosshair
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.4)';
        ctx.strokeRect(600, 320, 80, 80);
        ctx.beginPath();
        ctx.moveTo(640, 305);
        ctx.lineTo(640, 415);
        ctx.moveTo(585, 360);
        ctx.lineTo(695, 360);
        ctx.stroke();
      };

      const interval = setInterval(drawFrame, 40); // 25 FPS
      const stream = (canvas as any).captureStream(25);
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        clearInterval(interval);
      });
      return stream;
    } catch (e) {
      console.warn('Tactical stream creation error:', e);
      return null;
    }
  }, []);

  const startWebcam = async () => {
    try {
      const targetCam = resolveWebcamCamera(cams);
      if (targetCam && activeCamId !== targetCam.id) {
        setActiveCamId(targetCam.id);
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false
      });
      if (webcamStream) {
        webcamStream.getTracks().forEach(t => t.stop());
      }
      setWebcamStream(stream);
      setWebcamActive(true);
      setIsHardwareWebcam(true);
      setWebcamError(null);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }
      showNotice('success', 'Hardware device webcam connected and streaming.');
    } catch (err: any) {
      console.warn('Physical webcam request error:', err);
      const msg = err.name === 'NotAllowedError'
        ? 'Camera permission denied. Please click the lock or camera icon in your browser address bar to Allow camera access.'
        : (err.message || 'Camera access blocked or busy.');
      setWebcamError(msg);
      // A synthetic stream is useful for an explicitly enabled demo, but must
      // never look like a real camera in normal/offline operation.
      if (DEMO_MODE && !webcamStream) {
        const synStream = createTacticalStream();
        if (synStream) {
          setWebcamStream(synStream);
          setWebcamActive(true);
          setIsHardwareWebcam(false);
          if (videoRef.current) {
            videoRef.current.srcObject = synStream;
            videoRef.current.play().catch(() => {});
          }
        }
      }
      showNotice('error', msg);
    }
  };

  const stopWebcam = () => {
    if (webcamStream) {
      webcamStream.getTracks().forEach(t => t.stop());
    }
    setWebcamStream(null);
    setWebcamActive(false);
    setIsHardwareWebcam(false);
  };

  // Request a hardware camera on mount. The generated tactical stream is
  // restricted to VITE_DEMO_MODE so an offline deployment never shows a fake
  // feed as if it were a connected sensor.
  useEffect(() => {
    let mounted = true;
    async function initCameraByDefault() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
          audio: false
        });
        if (!mounted) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        setWebcamStream(stream);
        setWebcamActive(true);
        setIsHardwareWebcam(true);
        setWebcamError(null);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      } catch (err: any) {
        console.warn('Physical camera auto-start unavailable:', err);
        if (mounted && DEMO_MODE) {
          const synStream = createTacticalStream();
          if (synStream) {
            setWebcamStream(synStream);
            setWebcamActive(true);
            setIsHardwareWebcam(false);
            if (videoRef.current) {
              videoRef.current.srcObject = synStream;
              videoRef.current.play().catch(() => {});
            }
          }
        } else if (mounted) {
          setWebcamError(err?.message || 'No hardware camera is available.');
        }
      }
    }
    initCameraByDefault();

    return () => {
      mounted = false;
    };
  }, []); // Run ONCE on mount so stream is never terminated on cams state updates!

  // Synchronize video element whenever ref or stream is ready
  useEffect(() => {
    if (videoRef.current && webcamStream) {
      if (videoRef.current.srcObject !== webcamStream) {
        videoRef.current.srcObject = webcamStream;
      }
      videoRef.current.play().catch(() => {});
    }
  }, [webcamStream, activeCamId]);

  // Sync backend worker detections simultaneously across ALL online backend cameras
  useEffect(() => {
    const backendCams = cams.filter(
      c => c.online && !c.isLocal && !localStreams[c.id] && !localVideoUrls[c.id] && !isCamWebcamActive(c.id)
    );
    if (!apiAvailable || backendCams.length === 0) {
      return;
    }
    let cancelled = false;
    const pollBackendDetections = async () => {
      const results = await Promise.allSettled(
        backendCams.map(cam =>
          api.getCameraDetections(cam.id, currentUser?.accessToken).then(res => ({ camId: cam.id, res }))
        )
      );
      if (cancelled) return;

      const nextMap: Record<string, DetectionBox[]> = { ...cameraDetectionsRef.current };
      let anyUpdated = false;
      let latestEngine: string | null = null;

      for (const item of results) {
        if (item.status !== 'fulfilled') continue;
        const { camId, res } = item.value;
        if (Array.isArray(res.detections)) {
          nextMap[camId] = res.detections;
          anyUpdated = true;
          latestEngine = res.detectorAvailable ? 'YOLO ONNX (Worker)' : 'Fixture Tracker';
        }
      }

      if (anyUpdated) {
        cameraDetectionsRef.current = nextMap;
        setCameraDetections(nextMap);
        const curActiveBoxes = nextMap[activeCamIdRef.current];
        if (curActiveBoxes) {
          setLiveDetections(curActiveBoxes);
        }
        if (latestEngine) {
          setDetectorEngine(latestEngine);
        }
      }
    };
    void pollBackendDetections();
    const timer = window.setInterval(pollBackendDetections, 450);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [cams, localStreams, localVideoUrls, apiAvailable, currentUser?.accessToken, isCamWebcamActive]);

  // Helper: check if an HTMLVideoElement or HTMLImageElement has a decoded frame ready
  const isElementFrameReady = (el: HTMLVideoElement | HTMLImageElement | null | undefined): el is HTMLVideoElement | HTMLImageElement => {
    if (!el || !el.isConnected) return false;
    if (el instanceof HTMLVideoElement) {
      return el.readyState >= 2 && !el.paused && !el.ended;
    }
    if (el instanceof HTMLImageElement) {
      return el.complete && el.naturalWidth > 0;
    }
    return false;
  };

  // Resolve preferred frame source for a camera: visible mounted element first, hidden background keeper fallback
  const resolveCameraElement = (camId: string): HTMLVideoElement | HTMLImageElement | null => {
    const registeredSet = cameraElementsRef.current.get(camId);
    if (registeredSet) {
      for (const el of Array.from(registeredSet)) {
        if (!el.isConnected) {
          registeredSet.delete(el);
          continue;
        }
        if (isElementFrameReady(el)) return el;
      }
    }
    if (camId === activeCamIdRef.current && isElementFrameReady(activeStreamRef.current)) {
      return activeStreamRef.current;
    }
    const camObj = camsRef.current.find(c => c.id === camId);
    if (isWebcamCapable(camObj) && webcamActiveRef.current && isElementFrameReady(videoRef.current)) {
      return videoRef.current;
    }
    const bgEl = bgElementsRef.current.get(camId);
    if (isElementFrameReady(bgEl)) {
      return bgEl;
    }
    return null;
  };

  // Sync per-camera fence breach states into overall alarm indicators
  const syncCameraFenceState = (camId: string, nextStatus: 'clear' | 'near_warning' | 'breach') => {
    if (cameraFenceStatusRef.current[camId] === nextStatus) return;
    const updatedMap = { ...cameraFenceStatusRef.current, [camId]: nextStatus };
    cameraFenceStatusRef.current = updatedMap;
    setCameraFenceStatus(updatedMap);
    const values = Object.values(updatedMap);
    const anyBreach = values.some(s => s === 'breach');
    const anyNear = values.some(s => s === 'near_warning');
    setIsFenceBreached(anyBreach);
    setFenceStatus(anyBreach ? 'breach' : anyNear ? 'near_warning' : 'clear');
  };

  // Simultaneous Multi-Camera AI Object Detection Loop (round-robin WebGL COCO-SSD / local YOLO across ALL active feeds)
  useEffect(() => {
    let intervalId: any = null;
    let isProcessing = false;
    let disposed = false;
    let lastGlobalBackendFallbackAt = 0;
    let lastModelRetryAt = 0;
    let modelRetryCount = 0;

    async function startLoop() {
      const { loadCocoSsdModel } = await import('../services/aiDetection');
      if (disposed) return;
      let model = await loadCocoSsdModel();
      if (disposed) return;
      setDetectorEngine(model ? 'COCO-SSD (WebGL)' : (apiAvailableRef.current ? 'YOLO ONNX (Local)' : 'Unavailable'));

      // 640x360 offscreen canvas for WebGL; compact 480x270 canvas for low-CPU backend fallback uploads
      const offscreenCanvas = document.createElement('canvas');
      offscreenCanvas.width = 640;
      offscreenCanvas.height = 360;
      const offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
      const fallbackCanvas = document.createElement('canvas');
      fallbackCanvas.width = 480;
      fallbackCanvas.height = 270;
      const fallbackCtx = fallbackCanvas.getContext('2d');

      intervalId = setInterval(async () => {
        if (isProcessing || !offscreenCtx) return;
        if (typeof document !== 'undefined' && document.hidden) return;

        const allCams = camsRef.current;
        const candidateCams = allCams.filter(cam => {
          if (!cam.online) return false;
          const isClientFeed =
            isWebcamCapable(cam) ||
            Boolean(localStreamsRef.current[cam.id]) ||
            Boolean(localVideoUrlsRef.current[cam.id]) ||
            Boolean(cam.isLocal);
          if (isClientFeed) return true;
          // Non-local camera without fresh backend worker boxes falls back to client inspection if mounted
          return !cameraDetectionsRef.current[cam.id];
        });

        if (candidateCams.length === 0) return;

        // Round-robin pick the next camera that currently has a ready video/image frame
        let detectionCam: Camera | null = null;
        let sourceEl: HTMLVideoElement | HTMLImageElement | null = null;
        const startIdx = roundRobinCursorRef.current % candidateCams.length;
        for (let offset = 0; offset < candidateCams.length; offset++) {
          const idx = (startIdx + offset) % candidateCams.length;
          const cand = candidateCams[idx];
          const el = resolveCameraElement(cand.id);
          if (el) {
            detectionCam = cand;
            sourceEl = el;
            roundRobinCursorRef.current = (idx + 1) % candidateCams.length;
            break;
          }
        }

        if (!detectionCam || !sourceEl) return;

        const camState = getPerCamState(detectionCam.id);
        isProcessing = true;
        try {
          // Render current video frame to fast offscreen canvas
          try {
            offscreenCtx.drawImage(sourceEl, 0, 0, 640, 360);
          } catch {
            return; // Skip tick if transient cross-origin or decode issue occurs
          }

          let predictions: Array<{ class: string; score: number; bbox: [number, number, number, number] }> = [];
          if (model) {
            setDetectorEngine('COCO-SSD (WebGL)');
            // Balanced pre-filter (0.28) eliminates noisy wall/background proposals before class gating
            predictions = (await model.detect(offscreenCanvas, 15, 0.28)) as any;
          } else if (apiAvailableRef.current) {
            // Lazy retry loading WebGL COCO-SSD up to 3 times if initial fetch failed
            const nowWall = Date.now();
            if (!model && modelRetryCount < 3 && nowWall - lastModelRetryAt >= 30000) {
              lastModelRetryAt = nowWall;
              modelRetryCount++;
              void loadCocoSsdModel().then(loaded => {
                if (!disposed && loaded) {
                  model = loaded;
                  setDetectorEngine('COCO-SSD (WebGL)');
                }
              });
            }
            // Local offline fallback via backend YOLO ONNX (strict global + per-camera throttle to prevent CPU saturation)
            if (nowWall - lastGlobalBackendFallbackAt < 1500 || nowWall - camState.lastBackendFallbackAt < 1800) return;
            lastGlobalBackendFallbackAt = nowWall;
            camState.lastBackendFallbackAt = nowWall;
            setDetectorEngine('YOLO ONNX (Local)');
            if (fallbackCtx) {
              fallbackCtx.drawImage(offscreenCanvas, 0, 0, 480, 270);
            }
            const uploadTarget = fallbackCtx ? fallbackCanvas : offscreenCanvas;
            const blob = await new Promise<Blob | null>(resolve => uploadTarget.toBlob(resolve, 'image/jpeg', 0.72));
            if (!blob) return;
            const snapFile = new File([blob], `${detectionCam.id}_frame.jpg`, { type: 'image/jpeg' });
            const targetId = !detectionCam.isLocal ? detectionCam.id : (allCams.find(c => !c.isLocal)?.id || detectionCam.id);
            const res = await api.processSingleFrame(targetId, snapFile, accessTokenRef.current);
            predictions = (res.detections || []).map(d => {
              const [nx1, ny1, nx2, ny2] = d.normalizedBox;
              return {
                class: d.className.toLowerCase(),
                score: d.confidence,
                bbox: [nx1 * 640, ny1 * 360, (nx2 - nx1) * 640, (ny2 - ny1) * 360],
              };
            });
          } else {
            return;
          }

          const boxes: DetectionBox[] = [];
          interface TrackedPerson { left: number; top: number; w: number; h: number; score: number; }

          let detectedPerson: TrackedPerson | null = null;

          // Temporal weapon history pruning per camera (2.0s rolling window)
          const nowMs = Date.now();
          camState.weaponHistory = camState.weaponHistory.filter(
            entry => (nowMs - entry.timestamp) <= 2000
          );
          camState.clientTracks.forEach((trk, tid) => {
            if (nowMs - trk.lastSeen > 15000) {
              camState.clientTracks.delete(tid);
            }
          });

          // Sort highest confidence first so duplicate/overlapping boxes keep the best match
          const sortedPredictions = [...predictions].sort((a, b) => b.score - a.score);

          for (let idx = 0; idx < sortedPredictions.length; idx++) {
            const p = sortedPredictions[idx];
            const isPerson = p.class === 'person';

            // Strict weapon candidates (never classify ordinary everyday items as weapons)
            const isFirearm = ['gun', 'pistol', 'rifle', 'firearm'].includes(p.class);
            const isDirectKnife = ['knife', 'scissors', 'dagger', 'sword'].includes(p.class);
            const isCandidateWeapon = isFirearm || isDirectKnife || (p.class === 'baseball bat');

            const minScore = isCandidateWeapon ? 0.30 : (isPerson ? 0.52 : 0.42);
            if (p.score < minScore) continue;

            const [bx, by, bw, bh] = p.bbox;
            const rawLeft = Math.max(0, (bx / 640) * 100);
            const rawTop = Math.max(0, (by / 360) * 100);
            const rawW = Math.min(100 - rawLeft, (bw / 640) * 100);
            const rawH = Math.min(100 - rawTop, (bh / 360) * 100);

            if (rawW < 2.5 || rawH < 3.5) continue;
            const areaPct = rawW * rawH;
            if ((rawW > 86 && rawH > 86) || (areaPct > 7200 && p.score < 0.76)) continue;
            const aspect = rawW / Math.max(rawH, 0.1);
            if (isPerson && (aspect > 3.2 || (rawW > 65 && rawH < 25)) && p.score < 0.72) continue;

            const trimX = rawW > 14 ? Math.min(rawW * 0.10, 4.5) : 0;
            const trimY = rawH > 16 ? Math.min(rawH * 0.10, 4.5) : 0;
            const leftPct = Math.max(0, rawLeft + trimX);
            const topPct = Math.max(0, rawTop + trimY);
            const wPct = Math.max(2.5, rawW - trimX * 2);
            const hPct = Math.max(3.5, rawH - trimY * 2);

            const targetClass = isCandidateWeapon ? 'weapon' : (isPerson ? 'person' : p.class);
            const isDuplicateBox = boxes.some(existing => {
              if (existing.class !== targetClass) return false;
              const ix1 = Math.max(existing.left, leftPct);
              const iy1 = Math.max(existing.top, topPct);
              const ix2 = Math.min(existing.left + existing.w, leftPct + wPct);
              const iy2 = Math.min(existing.top + existing.h, topPct + hPct);
              const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
              const union = existing.w * existing.h + wPct * hPct - inter;
              return union > 0 && inter / union > 0.55;
            });
            if (isDuplicateBox) continue;

            if (isPerson) {
              if (!detectedPerson || p.score > detectedPerson.score) {
                detectedPerson = { left: leftPct, top: topPct, w: wPct, h: hPct, score: p.score };
              }
            }

            if (isCandidateWeapon) {
              camState.weaponHistory.push({
                timestamp: nowMs,
                class: p.class,
                score: p.score,
                bbox: [leftPct, topPct, wPct, hPct]
              });
            }

            let personTrackId = '';
            if (isPerson) {
              const centroidX = leftPct + wPct / 2;
              const centroidY = topPct + hPct / 2;
              let bestTrackId = '';
              let minDistance = 25.0;

              camState.clientTracks.forEach((track, tid) => {
                const dist = Math.hypot(centroidX - track.centroid[0], centroidY - track.centroid[1]);
                if (dist < minDistance && (nowMs - track.lastSeen) < 10000) {
                  minDistance = dist;
                  bestTrackId = tid;
                }
              });

              if (bestTrackId) {
                personTrackId = bestTrackId;
                camState.clientTracks.set(bestTrackId, {
                  trackId: bestTrackId,
                  centroid: [centroidX, centroidY],
                  lastSeen: nowMs
                });
              } else {
                personTrackId = '#' + camState.nextTrackId++;
                camState.clientTracks.set(personTrackId, {
                  trackId: personTrackId,
                  centroid: [centroidX, centroidY],
                  lastSeen: nowMs
                });
              }
            }

            const supportingWeaponHits = camState.weaponHistory.filter(w => w.score >= 0.35);
            const isVerifiedWeapon = supportingWeaponHits.length >= 2 || camState.weaponHistory.some(w => w.score >= 0.55);

            const pctLabel = Math.round(p.score * 100);
            let label = '';
            if (isPerson) {
              label = `PERSON ${personTrackId} ${pctLabel}%`;
            } else if (isCandidateWeapon) {
              label = isVerifiedWeapon
                ? `WEAPON: ${p.class.toUpperCase()} ${pctLabel}%`
                : `CHECK: ${p.class.toUpperCase()} ${pctLabel}%`;
            } else {
              label = `${p.class.toUpperCase()} ${pctLabel}%`;
            }

            boxes.push({
              left: Math.max(0, leftPct),
              top: Math.max(0, topPct),
              w: Math.min(100 - leftPct, wPct),
              h: Math.min(100 - topPct, hPct),
              label,
              watch: isCandidateWeapon,
              score: p.score,
              class: targetClass
            });
          }

          cameraDetectionsRef.current = {
            ...cameraDetectionsRef.current,
            [detectionCam.id]: boxes
          };
          setCameraDetections(prev => ({ ...prev, [detectionCam.id]: boxes }));
          if (detectionCam.id === activeCamIdRef.current) {
            setLiveDetections(boxes);
          }

          // FPS telemetry
          fpsCountRef.current++;
          const now = performance.now();
          if (now - lastFpsTimeRef.current >= 1000) {
            setWebcamFps(fpsCountRef.current);
            fpsCountRef.current = 0;
            lastFpsTimeRef.current = now;
          }

          const osdMeta = {
            camName: detectionCam.name,
            location: detectionCam.location,
            geo: detectionCam.geo,
            timestamp: new Date().toLocaleString('en-GB')
          };

          const pPerson = detectedPerson;
          let activePersonTrackId = '';
          if (pPerson) {
            const pCentroidX = pPerson.left + pPerson.w / 2;
            const pCentroidY = pPerson.top + pPerson.h / 2;
            camState.clientTracks.forEach((trk) => {
              const d = Math.hypot(pCentroidX - trk.centroid[0], pCentroidY - trk.centroid[1]);
              if (d < 25.0) {
                activePersonTrackId = trk.trackId;
              }
            });
          }

          const isSystemArmed = armedRef.current;

          // 1. Temporal Weapon Verification (isolated per camera)
          const supportingWeaponHits = camState.weaponHistory.filter(w => w.score >= 0.35);
          const isVerifiedWeaponAlert = supportingWeaponHits.length >= 2 || camState.weaponHistory.some(w => w.score >= 0.55);

          if (isVerifiedWeaponAlert && isSystemArmed) {
            const nowTime = Date.now();
            if (!camState.weaponLatched && (nowTime - camState.lastWeaponAt > ALERT_COOLDOWN_MS)) {
              camState.weaponLatched = true;
              camState.lastWeaponAt = nowTime;
              const snap = captureFrameWithBoxes(sourceEl, boxes, osdMeta);
              const latestHit = supportingWeaponHits[supportingWeaponHits.length - 1] || camState.weaponHistory[camState.weaponHistory.length - 1];
              const isFirearm = ['gun', 'pistol', 'rifle', 'firearm'].includes(latestHit.class);
              const threatTitle = isFirearm ? 'FIREARM' : 'KNIFE / EDGED WEAPON';
              const activeHits = supportingWeaponHits.length > 0 ? supportingWeaponHits : camState.weaponHistory;
              const meanConf = activeHits.reduce((acc, h) => acc + h.score, 0) / (activeHits.length || 1);
              const detail = `Verified AI Weapon Alert: ${threatTitle} verified across ${activeHits.length} supporting frames (mean conf: ${Math.round(meanConf * 100)}%) on ${detectionCam.name}`;

              const newAlert = mkAlert(
                'weapon',
                detectionCam.id,
                0,
                detail,
                false,
                snap,
                Math.round(meanConf * 100),
                'detector',
                detectionCam,
                activePersonTrackId || `#W-${camState.nextTrackId}`,
                'verified_ai',
                activeHits.length,
                new Date(activeHits[0]?.timestamp || nowTime),
                new Date()
              );
              newAlert.sev = 'high';
              addAlert(newAlert);

              camState.fenceStatus = 'breach';
              syncCameraFenceState(detectionCam.id, 'breach');
              setTimeout(() => {
                if (camState.fenceStatus === 'breach') {
                  camState.fenceStatus = 'clear';
                  syncCameraFenceState(detectionCam.id, 'clear');
                }
              }, 3000);
            }
          } else {
            if (supportingWeaponHits.length === 0) {
              camState.weaponLatched = false;
            }

            // 2. Virtual Fence & Configurable Rule Analysis (isolated per camera)
            const camActiveRules = fenceRulesRef.current.filter(r => r.cameraId === detectionCam.id && r.enabled);
            const nowTime = Date.now();

            if (camActiveRules.length > 0 && boxes.length > 0) {
              let highestMatched: FenceRule | null = null;
              let matchedBox: DetectionBox | null = null;
              const nextCentroids = new Map<string, [number, number]>();

              for (let bi = 0; bi < boxes.length; bi++) {
                const b = boxes[bi];
                const trackKey = b.class === 'person' && activePersonTrackId
                  ? `${detectionCam.id}:person:${activePersonTrackId}`
                  : `${detectionCam.id}:${b.class}:${bi}`;
                const currCentroid: [number, number] = [b.left + b.w / 2, b.top + b.h / 2];
                const prevCentroid = camState.prevCentroids.get(trackKey) || null;
                nextCentroids.set(trackKey, currCentroid);

                const hit = evaluateDetectionAgainstRules(
                  detectionCam.id,
                  { left: b.left, top: b.top, w: b.w, h: b.h, className: b.class || 'object', score: b.score ?? 0.5 },
                  prevCentroid,
                  camActiveRules
                );
                if (hit && (!highestMatched || (hit.severity === 'high' && highestMatched.severity !== 'high'))) {
                  highestMatched = hit;
                  matchedBox = b;
                }
              }
              camState.prevCentroids = nextCentroids;

              if (highestMatched && matchedBox) {
                const latchKey = `${detectionCam.id}:${highestMatched.id}`;
                const cooldownMs = Math.max(5, highestMatched.cooldownSeconds || 30) * 1000;
                const lastRuleTime = camState.ruleCooldowns.get(latchKey) || 0;
                const nextState: 'breach' | 'near_warning' = highestMatched.severity === 'high' ? 'breach' : 'near_warning';
                camState.fenceStatus = nextState;
                syncCameraFenceState(detectionCam.id, nextState);

                if (!camState.ruleLatches.has(latchKey) && (nowTime - lastRuleTime > cooldownMs) && isSystemArmed) {
                  camState.ruleLatches.add(latchKey);
                  camState.ruleCooldowns.set(latchKey, nowTime);
                  const snap = captureFrameWithBoxes(sourceEl, boxes, osdMeta);
                  const alertType = highestMatched.ruleType === 'loiter_zone' ? 'loiter' : 'intrusion';
                  const newAlert = mkAlert(
                    alertType,
                    detectionCam.id,
                    0,
                    `Rule Triggered [${highestMatched.name}]: ${(matchedBox.class || 'TARGET').toUpperCase()} detected in ${highestMatched.ruleType.replace('_', ' ')} (${activePersonTrackId || 'Track'})`,
                    false,
                    snap,
                    Math.round((matchedBox.score || 0.75) * 100),
                    'detector',
                    detectionCam,
                    activePersonTrackId || '#R-101',
                    'verified_ai',
                    1
                  );
                  newAlert.sev = highestMatched.severity;
                  newAlert.ruleId = highestMatched.id;
                  addAlert(newAlert);
                }
              } else {
                camActiveRules.forEach(r => camState.ruleLatches.delete(`${detectionCam.id}:${r.id}`));
                if (nowTime - camState.lastIntrusionAt > 2000) {
                  camState.fenceStatus = 'clear';
                  syncCameraFenceState(detectionCam.id, 'clear');
                }
              }
            } else if (pPerson) {
              const bottomY = pPerson.top + pPerson.h;
              const personAspect = pPerson.w / Math.max(pPerson.h, 1);

              // A) INSIDE THE FENCE (BREACH / INTRUSION) — bottomY >= 72%
              if (bottomY >= 72) {
                camState.fenceStatus = 'breach';
                syncCameraFenceState(detectionCam.id, 'breach');
                camState.bufferTracker.firstSeen = null;
                camState.bufferTracker.alerted = false;

                if (!camState.intrusionLatched && (nowTime - camState.lastIntrusionAt > ALERT_COOLDOWN_MS) && isSystemArmed) {
                  camState.intrusionLatched = true;
                  camState.lastIntrusionAt = nowTime;
                  const snap = captureFrameWithBoxes(sourceEl, boxes, osdMeta);
                  const newAlert = mkAlert(
                    'intrusion',
                    detectionCam.id,
                    0,
                    `Critical Breach: Target penetrated inside protected perimeter boundary (${activePersonTrackId || 'Track'})`,
                    false,
                    snap,
                    Math.round(pPerson.score * 100),
                    'detector',
                    detectionCam,
                    activePersonTrackId || '#101',
                    'verified_ai',
                    1
                  );
                  newAlert.sev = 'high';
                  addAlert(newAlert);
                }
              }
              // B) NEAR THE FENCE (WARNING BUFFER ZONE: 52% <= bottomY < 72%)
              else if (bottomY >= 52) {
                camState.fenceStatus = 'near_warning';
                syncCameraFenceState(detectionCam.id, 'near_warning');

                if (bottomY < 68) {
                  camState.intrusionLatched = false;
                }

                // Check 1: Suspicious Crawling / Crouching infiltration posture
                const isCrawling = personAspect > 0.72 || (pPerson.h < 26 && bottomY > 58);
                if (isCrawling && !camState.crawlLatched && (nowTime - camState.lastIntrusionAt > ALERT_COOLDOWN_MS) && isSystemArmed) {
                  camState.crawlLatched = true;
                  camState.lastIntrusionAt = nowTime;
                  const snap = captureFrameWithBoxes(sourceEl, boxes, osdMeta);
                  const newAlert = mkAlert(
                    'intrusion',
                    detectionCam.id,
                    0,
                    `Suspicious Infiltration: Low-profile crawling/crouching motion near virtual fence (${activePersonTrackId || 'Track'})`,
                    false,
                    snap,
                    Math.round(pPerson.score * 100),
                    'detector',
                    detectionCam,
                    activePersonTrackId || '#101',
                    'verified_ai',
                    1
                  );
                  newAlert.sev = 'high';
                  addAlert(newAlert);
                }

                // Check 2: Suspicious lingering / prowling near fence (> 2.5 seconds)
                const bt = camState.bufferTracker;
                if (!bt.firstSeen) {
                  bt.firstSeen = nowTime;
                  bt.alerted = false;
                } else if (nowTime - bt.firstSeen >= 2500 && !bt.alerted && (nowTime - camState.lastBufferLoiterAt > ALERT_COOLDOWN_MS) && isSystemArmed) {
                  bt.alerted = true;
                  camState.lastBufferLoiterAt = nowTime;
                  const snap = captureFrameWithBoxes(sourceEl, boxes, osdMeta);
                  const newAlert = mkAlert(
                    'loiter',
                    detectionCam.id,
                    0,
                    `Suspicious Activity: Subject lingering/prowling near virtual fence buffer zone (${activePersonTrackId || 'Track'})`,
                    false,
                    snap,
                    Math.round(pPerson.score * 100),
                    'detector',
                    detectionCam,
                    activePersonTrackId || '#101',
                    'verified_ai',
                    1
                  );
                  newAlert.sev = 'med';
                  addAlert(newAlert);
                }
              }
              // C) OUTSIDE AND FAR FROM FENCE
              else {
                camState.intrusionLatched = false;
                camState.crawlLatched = false;
                camState.bufferTracker.firstSeen = null;
                camState.bufferTracker.alerted = false;
                if (nowTime - camState.lastIntrusionAt > 2000) {
                  camState.fenceStatus = 'clear';
                  syncCameraFenceState(detectionCam.id, 'clear');
                }
              }

              // 3. Stationary Loitering Check (> 4 seconds anywhere in frame)
              const cx = pPerson.left + pPerson.w / 2;
              const cy = pPerson.top + pPerson.h / 2;
              const lt = camState.loiterTracker;
              const curTime = Date.now();
              lt.lastSeen = curTime;

              if (!lt.firstSeen || !lt.center) {
                lt.firstSeen = curTime;
                lt.center = { cx, cy };
                lt.alerted = false;
              } else {
                const dist = Math.hypot(cx - lt.center.cx, cy - lt.center.cy);
                if (dist < 15) {
                  if (curTime - lt.firstSeen >= 4000 && !lt.alerted && (curTime - camState.lastLoiterAt > ALERT_COOLDOWN_MS) && isSystemArmed) {
                    lt.alerted = true;
                    camState.lastLoiterAt = curTime;
                    const snap = captureFrameWithBoxes(sourceEl, boxes, osdMeta);
                    const newAlert = mkAlert(
                      'loiter',
                      detectionCam.id,
                      0,
                      `Individual stationary 4s+ in ${detectionCam.name.split('·')[0].trim()} perimeter (Live AI Loiter)`,
                      false,
                      snap,
                      Math.round(pPerson.score * 100),
                      'detector',
                      detectionCam
                    );
                    addAlert(newAlert);
                  }
                } else {
                  lt.firstSeen = curTime;
                  lt.center = { cx, cy };
                  lt.alerted = false;
                }
              }
            } else {
              // Reset per-camera latches when targets leave this camera
              camState.intrusionLatched = false;
              camState.crawlLatched = false;
              camState.bufferTracker.firstSeen = null;
              camState.bufferTracker.alerted = false;
              camState.prevCentroids.clear();
              camState.fenceStatus = 'clear';
              syncCameraFenceState(detectionCam.id, 'clear');
              if (camState.loiterTracker.firstSeen && Date.now() - (camState.loiterTracker.lastSeen || 0) > 2000) {
                camState.loiterTracker.firstSeen = null;
                camState.loiterTracker.alerted = false;
              }
            }
          }

        } catch (err) {
          console.error('Inference error:', err);
        } finally {
          isProcessing = false;
        }
      }, 85);
    }

    startLoop();

    return () => {
      disposed = true;
      if (intervalId) clearInterval(intervalId);
    };
  }, []);

  // Demo Trigger "K" Key Shortcut (Rotating Firearms & Weapons)
  const demoWeaponCountRef = useRef<number>(0);
  const triggerWeaponDemo = () => {
    if (!DEMO_MODE) {
      showNotice('error', 'Synthetic alerts are disabled. Set VITE_DEMO_MODE=true to enable the demo trigger.');
      return;
    }
    const targetCam = cams.find(c => c.id === activeCamId) || cams[0] || DEMO_CAMS[0];
    const demoWeapons = [
      { label: '[SIMULATION] FIREARM: HANDGUN DETECTED 0.98', detail: '[SIMULATION] CRITICAL: Firearm Detected — Handgun Drawn near boundary (Demo [K])', score: 98 },
      { label: '[SIMULATION] FIREARM: ASSAULT RIFLE 0.96', detail: '[SIMULATION] CRITICAL: Firearm Detected — Tactical Rifle Sighted at border fence (Demo [K])', score: 96 },
      { label: '[SIMULATION] WEAPON: COMBAT BLADE 0.95', detail: '[SIMULATION] CRITICAL: Weapon Detected — Concealed Knife / Blade in Hand (Demo [K])', score: 95 },
      { label: '[SIMULATION] FIREARM: HOLSTERED PISTOL 0.93', detail: '[SIMULATION] CRITICAL: Prohibited Firearm Detected — Holstered Pistol Identified (Demo [K])', score: 93 },
    ];
    const sel = demoWeapons[demoWeaponCountRef.current % demoWeapons.length];
    demoWeaponCountRef.current++;

    let boxes: DetectionBox[] = [];
    if (liveDetections.length > 0) {
      boxes = liveDetections.map(b => ({ ...b }));
      boxes.push({
        left: 44,
        top: 38,
        w: 22,
        h: 28,
        label: sel.label,
        watch: true,
        score: sel.score / 100,
        class: 'weapon'
      });
    } else {
      boxes = [{
        left: 42,
        top: 36,
        w: 22,
        h: 28,
        label: sel.label,
        watch: true,
        score: sel.score / 100,
        class: 'weapon'
      }];
    }

    let snap: string | null = null;
    const sourceEl = activeStreamRef.current || (videoRef.current && videoRef.current.readyState >= 2 ? videoRef.current : null);
    if (sourceEl) {
      snap = captureFrameWithBoxes(sourceEl, boxes, {
        camName: targetCam.name,
        location: targetCam.location,
        geo: targetCam.geo,
        timestamp: new Date().toLocaleString('en-GB')
      });
    }

    const newAlert = mkAlert(
      'weapon',
      targetCam.id,
      0,
      sel.detail,
      false,
      snap,
      sel.score,
      'simulation',
      targetCam
    );
    newAlert.sev = 'high';
    addAlert(newAlert);

    // Switch view to monitor the camera used for the demo
    goToPage('monitor');
    setActiveCamId(targetCam.id);

    // Visual breach flash
    setIsFenceBreached(true);
    setTimeout(() => {
      setIsFenceBreached(false);
    }, 3500);
  };

  // Keyboard shortcut listener for 'K' (Explicit Demo Event Injection)
  useEffect(() => {
    if (!DEMO_MODE) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.key === 'k' || e.key === 'K') && !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) {
        showNotice('success', '[DEMO EVENT INJECTION] Synthetic weapon alert triggered via hotkey (K) for demonstration.');
        triggerWeaponDemo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [liveDetections]);

  // Periodic simulation is an explicit demo-only feature. An offline API must
  // result in an honest empty state in normal operation.
  useEffect(() => {
    if (!DEMO_MODE || apiAvailable) return;

    const simInterval = setInterval(() => {
      if (!armed) return;
      if (Math.random() > 0.35) return;
      const simTypes = ['intrusion', 'watchlist', 'anpr', 'loiter', 'night'];
      const type = simTypes[Math.floor(Math.random() * simTypes.length)];
      const onlineCams = cams.filter(c => c.online && !isCamWebcamActive(c.id));
      if (onlineCams.length === 0) return;
      const cam = onlineCams[Math.floor(Math.random() * onlineCams.length)];

      const details: Record<string, string> = {
        intrusion: '[SIMULATION] Person crossed virtual boundary',
        watchlist: '[SIMULATION] Watchlist candidate: reference WL-0' + (10 + Math.floor(Math.random() * 90)) + ' (demo only)',
        anpr: '[SIMULATION] Plate ' + ['PB', 'RJ', 'HR', 'UP'][Math.floor(Math.random() * 4)] + '-' + (10 + Math.floor(Math.random() * 80)) + '-XX-' + (1000 + Math.floor(Math.random() * 8999)) + ' — flagged vehicle list',
        loiter: '[SIMULATION] Individual stationary 4m+ near perimeter',
        night: '[SIMULATION] Movement detected in low-light conditions',
      };

      const alert = mkAlert(type, cam.id, 0, details[type] || 'Security event detected', false, null, undefined, 'simulation', cam);
      setAlerts(prev => [alert, ...prev]);
    }, 12000);

    return () => clearInterval(simInterval);
  }, [armed, cams, apiAvailable, isCamWebcamActive]);

  useEffect(() => {
    if (!currentUser?.accessToken) return;
    const interval = setInterval(() => {
      const pingStart = performance.now();
      api.getReadiness().then(res => {
        setReadiness(res);
        setLatencyPingMs(Math.round(performance.now() - pingStart));
        setApiAvailable(true);
      }).catch(() => {
        setLatencyPingMs(null);
      });
      api.getMetrics(currentUser.accessToken).then(res => {
        setMetrics(res);
        setLastMetricsAt(Date.now());
        setApiAvailable(true);
      }).catch(() => {
        // Retain last valid metrics on transient failure
      });
    }, 5000);
    return () => clearInterval(interval);
  }, [currentUser?.accessToken]);

  const toggleArmed = () => setArmed(prev => !prev);
  const selectCam = (id: string) => {
    setActiveCamId(id);
    setLiveDetections(cameraDetectionsRef.current[id] || []);
  };
  const goToPage = (page: PageId) => {
    const resolvedPage: PageId = page === 'vault' ? 'alerts' : page;
    setCurrentPage(resolvedPage);
    setMobileMenuOpen(false);
    if (typeof window !== 'undefined') {
      const targetPath = `/${resolvedPage}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ page: resolvedPage }, '', targetPath);
      }
    }
  };
  const showNotice = (type: 'error' | 'success', message: string) => setNotice({ type, message });
  const dismissNotice = useCallback(() => setNotice(null), []);
  const toggleMobileMenu = () => setMobileMenuOpen(prev => !prev);
  const closeMobileMenu = () => setMobileMenuOpen(false);

  const updateAlertState = (id: string, state: AlertState, assignedTo?: string, note?: string) => {
    const isReviewed = state === 'acknowledged' || state === 'resolved' || state === 'false_positive';
    setAlerts(prev => prev.map(a => a.id === id ? {
      ...a,
      state,
      reviewed: isReviewed,
      assignedTo: assignedTo !== undefined ? assignedTo : a.assignedTo,
      resolutionNote: note !== undefined ? note : a.resolutionNote,
      resolvedAt: (state === 'resolved' || state === 'false_positive') ? new Date() : a.resolvedAt
    } : a));

    if (activeLightboxAlert && activeLightboxAlert.id === id) {
      setActiveLightboxAlert(prev => prev ? {
        ...prev,
        state,
        reviewed: isReviewed,
        assignedTo: assignedTo !== undefined ? assignedTo : prev.assignedTo,
        resolutionNote: note !== undefined ? note : prev.resolutionNote,
      } : null);
    }

    // Audio feedback on alert state transition
    if (state === 'acknowledged' || state === 'resolved' || state === 'false_positive') {
      soundService.stopSiren();
      if (state === 'resolved' || state === 'false_positive') {
        soundService.playResolvedChime();
      } else {
        soundService.playAcknowledgeChime();
      }
    }

    if (activeCriticalAlert?.id === id && isReviewed) {
      setDismissedCriticalId(id);
    }

    api.updateAlert(id, {
      state,
      reviewed: isReviewed,
      assignedTo,
      resolutionNote: note
    }, currentUser?.accessToken).then(() => {
      showNotice('success', `Alert ${id} updated to ${state}.`);
    }).catch(err => {
      console.warn('Backend updateAlert error:', err.message);
      showNotice('error', 'Alert updated locally, but backend sync failed.');
    });
  };

  const markReviewed = (id: string, reason?: string) => {
    const isFP = reason?.startsWith('false_alarm');
    const newState = isFP ? 'false_positive' : 'acknowledged';
    updateAlertState(id, newState, undefined, reason || 'verified_threat');
  };

  const openLightbox = (id: string) => {
    const a = alerts.find(x => x.id === id);
    if (a) setActiveLightboxAlert(a);
  };
  const closeLightbox = () => setActiveLightboxAlert(null);
  const openFullscreen = (camId: string) => setFullscreenCamId(camId);
  const closeFullscreen = () => setFullscreenCamId(null);

  const addAlert = (alert: Alert) => {
    setAlerts(prev => [alert, ...prev]);

    // Audible alarm, voice warning & desktop notification
    if (armed) {
      soundService.playAlertSound(alert.sev);
      soundService.speakAlertWarning({
        type: alert.type,
        sev: alert.sev,
        camId: alert.camId,
        camName: alert.camName,
        detail: alert.detail,
      });
      if (alert.sev === 'high') {
        soundService.dispatchDesktopNotification(`[CRITICAL BORDER THREAT] ${alert.type.toUpperCase()}`, {
          body: `${alert.camName}: ${alert.detail}`,
          requireInteraction: true
        });
      }
    }

    // Persist to backend database & append to SHA-256 hash-chain ledger
    api.createAlert(alert, currentUser?.accessToken).then(saved => {
      setAlerts(prev => {
        const wsAlreadyArrived = prev.some(a => a.id === saved.id);
        if (wsAlreadyArrived) {
          return prev.filter(a => a.id !== alert.id);
        }
        return prev.map(a => a.id === alert.id ? { ...a, ...saved, ts: new Date(saved.ts) } : a);
      });
    }).catch(err => {
      console.warn('Failed to persist alert to backend:', err.message);
      showNotice('error', 'Alert shown locally, but backend persistence failed.');
    });
  };

  const escalateAlert = async (id: string, target: string, notes?: string, deadlineMinutes: number = 5) => {
    setAlerts(prev => prev.map(a => a.id === id ? {
      ...a,
      state: 'escalated' as any,
      escalationTarget: target,
      resolutionNote: notes || a.resolutionNote,
      escalationDeadline: new Date(Date.now() + deadlineMinutes * 60000)
    } : a));
    soundService.stopSiren();
    soundService.playWarningChime();

    try {
      await api.escalateAlert(id, {
        escalationTarget: target,
        deadlineMinutes,
        notes
      }, currentUser?.accessToken);
      showNotice('success', `Alert ${id} escalated to ${target.toUpperCase()} (SLA: ${deadlineMinutes}m).`);
    } catch (err: any) {
      console.warn('Escalation API error:', err.message);
      showNotice('error', 'Alert escalated locally, but backend dispatch failed.');
    }
  };

  const bulkUpdateAlerts = async (ids: string[], state: AlertState, reasonCode?: string, notes?: string) => {
    const isReviewed = state === 'acknowledged' || state === 'resolved' || state === 'false_positive';
    setAlerts(prev => prev.map(a => ids.includes(a.id) ? {
      ...a,
      state,
      reviewed: isReviewed,
      resolutionNote: notes || a.resolutionNote,
      resolvedAt: (state === 'resolved' || state === 'false_positive') ? new Date() : a.resolvedAt
    } : a));

    soundService.stopSiren();
    if (state === 'resolved') {
      soundService.playResolvedChime();
    } else {
      soundService.playAcknowledgeChime();
    }

    try {
      await api.bulkDisposition({
        alertIds: ids,
        newState: state,
        reasonCode: reasonCode || 'bulk_operator_action',
        notes
      }, currentUser?.accessToken);
      showNotice('success', `Successfully updated ${ids.length} alerts to ${state}.`);
    } catch (err: any) {
      console.warn('Bulk disposition error:', err.message);
      showNotice('error', 'Alerts updated locally, but backend sync failed.');
    }
  };

  const toggleSound = () => soundService.toggleMute();
  const toggleVoice = () => {
    const enabled = soundService.toggleVoice();
    showNotice('success', enabled ? 'Voice warning assistant enabled.' : 'Voice warning assistant paused.');
  };
  const setVoiceLanguage = (lang: VoiceLanguage) => soundService.setVoiceLanguage(lang);
  const testVoice = (lang?: VoiceLanguage) => soundService.testVoiceWarning(lang);
  const setSoundVolume = (vol: number) => soundService.setVolume(vol);
  const silenceSiren = () => {
    soundService.stopSiren();
    api.silenceSiren(currentUser?.accessToken).catch(() => {});
    showNotice('success', 'Perimeter audio siren silenced.');
  };
  const testSound = (sev: 'high' | 'med' | 'low') => soundService.testSound(sev);
  const toggleDesktopNotifications = async () => {
    const next = !soundService.getDesktopNotifications();
    const granted = await soundService.setDesktopNotifications(next);
    showNotice(granted ? 'success' : 'error', granted ? 'Desktop alert notifications enabled.' : 'Desktop notifications permission not granted.');
    return granted;
  };
  const dismissCriticalBanner = () => {
    if (activeCriticalAlert) {
      setDismissedCriticalId(activeCriticalAlert.id);
    }
    soundService.stopSiren();
  };

  const toggleCamOnline = async (id: string) => {
    const target = cams.find(c => c.id === id);
    const nextOnline = !(target?.online);
    const prevCams = [...cams];
    setCams(prev => prev.map(c => c.id === id ? { ...c, online: !c.online } : c));
    if (target?.isLocal) {
      showNotice('success', `Camera ${target.name || id} is now ${nextOnline ? 'Online' : 'Offline'}.`);
      return;
    }
    try {
      const updated = await api.toggleCamera(id, currentUser?.accessToken);
      setCams(prev => prev.map(c => c.id === id ? { ...c, ...updated } : c));
      showNotice('success', `Camera ${updated.name || id} is now ${updated.online ? 'Online' : 'Offline'}.`);
    } catch (err: any) {
      console.warn('Backend toggleCamera error:', err.message);
      setCams(prevCams);
      showNotice('error', 'Camera state change failed on server; state reverted.');
    }
  };

  const toggleCamNight = async (id: string) => {
    const target = cams.find(c => c.id === id);
    const prevCams = [...cams];
    setCams(prev => prev.map(c => c.id === id ? { ...c, night: !c.night } : c));
    if (target?.isLocal) {
      return;
    }
    try {
      const updated = await api.toggleNight(id, currentUser?.accessToken);
      setCams(prev => prev.map(c => c.id === id ? { ...c, ...updated } : c));
    } catch (err: any) {
      console.warn('Backend toggleNight error:', err.message);
      setCams(prevCams);
      showNotice('error', 'Night mode change failed on server; state reverted.');
    }
  };

  const addCamera = async (cameraData: Partial<Camera> & { name: string; rtspUrl?: string }): Promise<Camera> => {
    try {
      const newCam = await api.createCamera(cameraData, currentUser?.accessToken);
      setCams(prev => {
        const filtered = prev.filter(c => c.id !== newCam.id);
        return [...filtered, newCam];
      });
      // Generate media grant immediately for live streaming
      if (currentUser?.accessToken) {
        try {
          const result = await api.issueCameraMediaGrant(newCam.id, currentUser.accessToken);
          setStreamUrls(prev => ({
            ...prev,
            [newCam.id]: api.getStreamUrl(newCam.id, result.grant)
          }));
        } catch {
          setStreamUrls(prev => ({
            ...prev,
            [newCam.id]: api.getStreamUrl(newCam.id)
          }));
        }
      } else {
        setStreamUrls(prev => ({
          ...prev,
          [newCam.id]: api.getStreamUrl(newCam.id)
        }));
      }
      setActiveCamId(newCam.id);
      showNotice('success', `RTSP Camera registered & activated: ${newCam.name}`);
      return newCam;
    } catch (err: any) {
      showNotice('error', `Failed to register camera: ${err.message}`);
      throw err;
    }
  };

  const addLocalCameraFeed = (feed: {
    type: 'cam' | 'rtsp' | 'file';
    name: string;
    stream?: MediaStream;
    url?: string;
    rtspUrl?: string;
  }): Camera => {
    const id = `local-${feed.type}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const newCam: Camera = {
      id,
      name: feed.name,
      location:
        feed.type === 'cam'
          ? 'Local Edge Webcam'
          : feed.type === 'file'
          ? 'Local Video File'
          : 'Network Perimeter Ingest',
      online: true,
      priority: feed.type === 'file' ? 'Medium' : 'High',
      fps: feed.type === 'cam' ? 30 : 25,
      night: false,
      scene: 'fence',
      geo: feed.type === 'cam' ? 'LOCAL DEVICE' : feed.type === 'file' ? 'LOCAL FILE' : 'RTSP STREAM',
      anchor: { left: 40, top: 40, w: 20, h: 30 },
      rtspUrl: feed.rtspUrl || (feed.type === 'rtsp' ? feed.url || '' : ''),
      supportsWebcam: feed.type === 'cam',
      sourceType: feed.type === 'cam' ? 'webcam' : feed.type === 'file' ? 'file' : 'rtsp',
      isLocal: true,
    };

    if (feed.type === 'cam' && feed.stream) {
      localStreamsRef.current = { ...localStreamsRef.current, [id]: feed.stream };
      setLocalStreams(localStreamsRef.current);
      setWebcamStream(feed.stream);
      setWebcamActive(true);
      setIsHardwareWebcam(true);
      setWebcamError(null);
      if (videoRef.current) {
        videoRef.current.srcObject = feed.stream;
        videoRef.current.play().catch(() => {});
      }
    } else if (feed.type === 'file' && feed.url) {
      localVideoUrlsRef.current = { ...localVideoUrlsRef.current, [id]: feed.url };
      setLocalVideoUrls(localVideoUrlsRef.current);
    }

    setCams(prev => [...prev, newCam]);
    setActiveCamId(id);
    return newCam;
  };

  const removeLocalCameraFeed = (camId: string) => {
    const stream = localStreamsRef.current[camId];
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      const nextStreams = { ...localStreamsRef.current };
      delete nextStreams[camId];
      localStreamsRef.current = nextStreams;
      setLocalStreams(nextStreams);
      if (webcamStream === stream) {
        setWebcamStream(null);
        setIsHardwareWebcam(false);
      }
    }
    const url = localVideoUrlsRef.current[camId];
    if (url) {
      URL.revokeObjectURL(url);
      const nextUrls = { ...localVideoUrlsRef.current };
      delete nextUrls[camId];
      localVideoUrlsRef.current = nextUrls;
      setLocalVideoUrls(nextUrls);
    }
    setCams(prev => {
      const remaining = prev.filter(c => c.id !== camId);
      setActiveCamId(curr => (curr === camId ? (remaining[0]?.id || 'cam-1') : curr));
      return remaining;
    });
  };

  const clearLocalCameraFeeds = () => {
    Object.values(localStreamsRef.current).forEach(s => s.getTracks().forEach(t => t.stop()));
    Object.values(localVideoUrlsRef.current).forEach(u => URL.revokeObjectURL(u));
    localStreamsRef.current = {};
    localVideoUrlsRef.current = {};
    setLocalStreams({});
    setLocalVideoUrls({});
    setCams(prev => {
      const remaining = prev.filter(c => !c.isLocal);
      setActiveCamId(curr => (remaining.some(c => c.id === curr) ? curr : (remaining[0]?.id || 'cam-1')));
      return remaining;
    });
  };

  const removeCamera = async (camId: string): Promise<void> => {
    const target = cams.find(c => c.id === camId);
    if (target?.isLocal) {
      removeLocalCameraFeed(camId);
      showNotice('success', `Camera ${target.name || camId} removed.`);
      return;
    }
    try {
      await api.deleteCamera(camId, currentUser?.accessToken);
      setCams(prev => {
        const remaining = prev.filter(c => c.id !== camId);
        setActiveCamId(curr => (curr === camId ? (remaining[0]?.id || 'cam-1') : curr));
        return remaining;
      });
      setStreamUrls(prev => {
        const copy = { ...prev };
        delete copy[camId];
        return copy;
      });
      setCameraDetections(prev => {
        const copy = { ...prev };
        delete copy[camId];
        cameraDetectionsRef.current = copy;
        return copy;
      });
      showNotice('success', `Camera ${target?.name || camId} removed.`);
    } catch (err: any) {
      showNotice('error', `Failed to remove camera: ${err.message}`);
      throw err;
    }
  };

  const refreshFenceRules = async (): Promise<void> => {
    try {
      const rules = await api.getFenceRules(undefined, currentUser?.accessToken);
      setFenceRules(rules);
      fenceRulesRef.current = rules;
    } catch (err: any) {
      showNotice('error', `Failed to refresh fence rules: ${err.message}`);
    }
  };

  const createFenceRule = async (rule: Partial<FenceRule>): Promise<FenceRule> => {
    try {
      const created = await api.createFenceRule(rule, currentUser?.accessToken);
      setFenceRules(prev => {
        const next = [...prev.filter(r => r.id !== created.id), created];
        fenceRulesRef.current = next;
        return next;
      });
      showNotice('success', `Virtual fence rule "${created.name}" activated.`);
      return created;
    } catch (err: any) {
      showNotice('error', `Failed to create fence rule: ${err.message}`);
      throw err;
    }
  };

  const toggleFenceRule = async (ruleId: string): Promise<void> => {
    const prevRules = [...fenceRules];
    try {
      const updated = await api.toggleFenceRule(ruleId, currentUser?.accessToken);
      setFenceRules(prev => {
        const next = prev.map(r => (r.id === ruleId ? updated : r));
        fenceRulesRef.current = next;
        return next;
      });
      showNotice('success', `Rule "${updated.name}" ${updated.enabled ? 'enabled' : 'disabled'}.`);
    } catch (err: any) {
      setFenceRules(prevRules);
      fenceRulesRef.current = prevRules;
      showNotice('error', `Failed to toggle fence rule: ${err.message}`);
      throw err;
    }
  };

  const deleteFenceRule = async (ruleId: string): Promise<void> => {
    try {
      await api.deleteFenceRule(ruleId, currentUser?.accessToken);
      setFenceRules(prev => {
        const next = prev.filter(r => r.id !== ruleId);
        fenceRulesRef.current = next;
        return next;
      });
      showNotice('success', 'Virtual fence rule deleted.');
    } catch (err: any) {
      showNotice('error', `Failed to delete fence rule: ${err.message}`);
      throw err;
    }
  };

  const login = async (username: string, password: string) => {
    try {
      const auth = await api.login(username, password);
      setCurrentUser(auth);
      localStorage.setItem('ibvap_auth', JSON.stringify(auth));
    } catch (err: any) {
      showNotice('error', err?.message || 'Sign-in failed. Check the account and backend status.');
      throw err;
    }
  };

  const register = async (username: string, password: string, email?: string) => {
    try {
      const auth = await api.register(username, password, email);
      setCurrentUser(auth);
      localStorage.setItem('ibvap_auth', JSON.stringify(auth));
      showNotice('success', `Account ${auth.username} created and signed in.`);
    } catch (err: any) {
      showNotice('error', err?.message || 'Account creation failed.');
      throw err;
    }
  };

  const logout = () => {
    setCurrentUser(null);
    localStorage.removeItem('ibvap_auth');
  };

  const switchRoleDemo = async (role: 'operator' | 'supervisor' | 'admin') => {
    if (!DEMO_MODE) {
      showNotice('error', 'Role switching is available only when VITE_DEMO_MODE=true. Sign in with your assigned account.');
      return;
    }
    const demoUser: UserAuth = { username: role, role, accessToken: '' };
    setCurrentUser(demoUser);
    localStorage.setItem('ibvap_auth', JSON.stringify(demoUser));
  };

  const openPatrolModal = (customAlert?: Alert) => {
    if (customAlert) {
      setActivePatrolAlert(customAlert);
    } else {
      const target = alerts.find(a => a.sev === 'high' && a.state !== 'resolved') || alerts[0];
      setActivePatrolAlert(target || null);
    }
  };

  const closePatrolModal = () => {
    setActivePatrolAlert(null);
  };

  return (
    <AppContext.Provider
      value={{
        cams,
        alerts,
        activeCamId,
        currentPage,
        armed,
        webcamStream,
        webcamActive,
        isHardwareWebcam,
        webcamError,
        liveDetections,
        cameraDetections,
        detectorEngine,
        webcamFps,
        cam1Fps,
        webcamCam,
        webcamCamId,
        isCamWebcamActive,
        isFenceBreached,
        fenceStatus,
        cameraFenceStatus,
        registerCameraElement,
        activeLightboxAlert,
        fullscreenCamId,
        videoRef,
        activeStreamRef,
        currentUser,
        streamUrls,
        demoMode: DEMO_MODE,
        backendConnected,
        apiAvailable,
        websocketConnected,
        metrics,
        lastMetricsAt,
        telemetryFreshness,
        readiness,
        latencyPingMs,
        notice,
        mobileMenuOpen,
        theme,
        sidebarCollapsed,
        toggleTheme,
        setTheme,
        toggleSidebar,
        activePatrolAlert,
        openPatrolModal,
        closePatrolModal,
        toggleArmed,
        selectCam,
        goToPage,
        markReviewed,
        updateAlertState,
        openLightbox,
        closeLightbox,
        openFullscreen,
        closeFullscreen,
        triggerWeaponDemo,
        addAlert,
        toggleCamOnline,
        toggleCamNight,
        login,
        register,
        logout,
        switchRoleDemo,
        startWebcam,
        stopWebcam,
        showNotice,
        dismissNotice,
        toggleMobileMenu,
        closeMobileMenu,
        soundEnabled: !soundMuted,
        toggleSound,
        voiceSupported: soundService.isVoiceSupported(),
        voiceEnabled: voiceEnabledState,
        toggleVoice,
        voiceLanguage: voiceLangState,
        setVoiceLanguage,
        testVoice,
        soundVolume: soundVolumeState,
        setSoundVolume,
        isSirenActive,
        silenceSiren,
        testSound,
        desktopNotificationsEnabled: desktopNotifs,
        toggleDesktopNotifications,
        activeCriticalAlert,
        dismissCriticalBanner,
        escalateAlert,
        bulkUpdateAlerts,
        watchlistEntries,
        refreshWatchlist,
        fenceRules,
        refreshFenceRules,
        createFenceRule,
        toggleFenceRule,
        deleteFenceRule,
        addCamera,
        removeCamera,
        localStreams,
        localVideoUrls,
        addLocalCameraFeed,
        removeLocalCameraFeed,
        clearLocalCameraFeeds
      }}
    >
      {/* Hidden background media pool so local streams and video files continue playing & AI-detecting when not active on screen */}
      <div className="fixed -left-[9999px] top-0 w-4 h-4 opacity-0 pointer-events-none overflow-hidden" aria-hidden="true">
        {webcamStream && webcamCamId && (
          <BackgroundStreamVideo
            key={`bg-webcam-${webcamCamId}`}
            camId={webcamCamId}
            stream={webcamStream}
            onBind={(id, el) => {
              if (el) bgElementsRef.current.set(id, el);
              else bgElementsRef.current.delete(id);
            }}
          />
        )}
        {Object.entries(localStreams).map(([camId, stream]) =>
          camId === webcamCamId ? null : (
            <BackgroundStreamVideo
              key={`bg-stream-${camId}`}
              camId={camId}
              stream={stream}
              onBind={(id, el) => {
                if (el) bgElementsRef.current.set(id, el);
                else bgElementsRef.current.delete(id);
              }}
            />
          )
        )}
        {Object.entries(localVideoUrls).map(([camId, url]) => (
          <video
            key={`bg-file-${camId}`}
            src={url}
            autoPlay
            loop
            playsInline
            muted
            className="w-4 h-4"
            ref={el => {
              if (el) bgElementsRef.current.set(camId, el);
              else bgElementsRef.current.delete(camId);
            }}
          />
        ))}
      </div>
      {children}
    </AppContext.Provider>
  );
};

const BackgroundStreamVideo: React.FC<{
  camId: string;
  stream: MediaStream;
  onBind: (camId: string, el: HTMLVideoElement | null) => void;
}> = ({ camId, stream, onBind }) => {
  const elRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => {});
    onBind(camId, el);
    return () => {
      onBind(camId, null);
    };
  }, [camId, stream, onBind]);

  return <video ref={elRef} autoPlay playsInline muted className="w-4 h-4" />;
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within an AppProvider');
  return context;
};
