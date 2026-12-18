import React, { createContext, useContext, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Camera, Alert, PageId, DetectionBox, TypeMeta, AlertState, WatchlistEntry, FenceRule } from '../types';
import { captureFrameWithBoxes } from '../services/evidenceCapture';
import { api, parseUtcTimestamp, UserAuth, MetricsResponse, ReadinessResponse } from '../services/api';
import { soundService, VoiceLanguage } from '../services/soundService';
import { evaluateDetectionAgainstRules, evaluateProximityToRules } from '../utils/fenceRules';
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

const DEMO_CAMS: Camera[] = [];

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
  const cam = camera || ({
    id: camId,
    siteId: 'site-alpha',
    name: camId || 'Live Camera',
    location: 'Live Perimeter',
  } as Camera);
  const t = new Date(Date.now() - minsAgo * 60000);
  const meta = TYPE_META[type] || TYPE_META.intrusion;
  return {
    id: 'EVT-' + String(alertSeq++).padStart(4, '0'),
    type: type as any,
    sev: meta.sev,
    camId: cam.id,
    siteId: cam.siteId,
    camName: cam.name,
    location: cam.location,
    confidence: customConf ?? 0,
    trackId: trackId || '',
    detail,
    reviewed,
    state: reviewed ? 'resolved' : 'open',
    provenance,
    verificationStatus: reviewed ? 'officer_reviewed' : verificationStatus,
    supportingDetections,
    firstDetectedAt: firstDetectedAt || t,
    lastDetectedAt: lastDetectedAt || t,
    ruleVersion: '1.0',
    ts: t,
    snapshot: snapshot || null,
  };
}

const isSimulationAlert = (alert: Alert): boolean => (
  alert.provenance === 'simulation'
  || String(alert.detail || '').toUpperCase().includes('[SIMULATION]')
);

const decodeJwtPayload = (token: string): Record<string, any> | null => {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64Url = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (base64Url.length % 4)) % 4;
    const padded = base64Url + '='.repeat(padLen);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
};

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
  streamGrants: Record<string, string>;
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
  getCameraPreviewUrl: (camId: string) => string | null;
  addLocalCameraFeed: (feed: { type: 'cam' | 'rtsp' | 'file'; name: string; stream?: MediaStream; url?: string; rtspUrl?: string }) => Camera;
  removeLocalCameraFeed: (camId: string) => void;
  clearLocalCameraFeeds: () => void;
}

const AppContext = createContext<AppContextType | null>(null);

// Demo data and local role switching are opt-in. Production must establish an
// authenticated session through the explicit login flow.
export const DEMO_MODE = false;

// Read initial page from browser location path
const getInitialPage = (): PageId => {
  if (typeof window !== 'undefined') {
    const path = window.location.pathname.replace(/^\/|\/+$/g, '').toLowerCase();
    const validPages: PageId[] = ['dashboard', 'monitor', 'camgrid', 'alerts', 'vault', 'analytics', 'models', 'cam-config', 'fence-config', 'watchlist', 'features', 'contact', 'privacy', 'terms', 'ai-investigation', 'ai-briefing', 'dashboard-settings'];
    if (path === 'overview') return 'dashboard';
    if (path === 'timeline') return 'analytics';
    if (path === 'cameras') return 'camgrid';
    if (path === 'vault') return 'alerts';
    if (path === 'fence-config') return 'cam-config';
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
  const [streamGrants, setStreamGrants] = useState<Record<string, string>>({});
  const [wsGrant, setWsGrant] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [activeCamId, setActiveCamId] = useState<string>('');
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
  const [detectorEngine, setDetectorEngine] = useState<string>('Idle');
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
  const webcamStreamRef = useRef<MediaStream | null>(webcamStream);
  const liveDetectionsRef = useRef<DetectionBox[]>(liveDetections);
  const tacticalIntervalsRef = useRef<Set<number>>(new Set());
  const streamIntervalsRef = useRef<WeakMap<MediaStream, number>>(new WeakMap());
  const wasApiAvailableRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const apiAvailableRef = useRef<boolean>(apiAvailable);
  const accessTokenRef = useRef<string | undefined>(currentUser?.accessToken);
  const activeSiteIdRef = useRef<string>(currentUser?.siteIds?.find(id => id !== '*') || 'site-alpha');
  const cameraElementsRef = useRef<Map<string, Set<HTMLVideoElement | HTMLImageElement>>>(new Map());
  const bgElementsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const roundRobinCursorRef = useRef<number>(0);

  useEffect(() => {
    activeCamIdRef.current = activeCamId;
    setLiveDetections(cameraDetectionsRef.current[activeCamId] || []);
  }, [activeCamId]);
  useEffect(() => {
    if (cams.length > 0 && !cams.some(c => c.id === activeCamId)) {
      setActiveCamId(cams[0].id);
    }
  }, [cams, activeCamId]);
  useEffect(() => {
    liveDetectionsRef.current = liveDetections;
  }, [liveDetections]);
  useEffect(() => {
    webcamStreamRef.current = webcamStream;
  }, [webcamStream]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      tacticalIntervalsRef.current.forEach(id => window.clearInterval(id));
      tacticalIntervalsRef.current.clear();
      webcamStreamRef.current?.getTracks().forEach(t => t.stop());
      Object.values(localStreamsRef.current).forEach(s => s.getTracks().forEach(t => t.stop()));
      Object.values(localVideoUrlsRef.current).forEach(u => URL.revokeObjectURL(u));
    };
  }, []);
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
    activeSiteIdRef.current = currentUser?.siteIds?.find(id => id !== '*') || 'site-alpha';
  }, [currentUser?.accessToken, currentUser?.siteIds]);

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
    lastWatchlistCheckAt: number;
    watchlistInFlight: boolean;
    watchlistCooldowns: Map<string, number>;
    activeWatchlistBoxes: Array<{ box: DetectionBox; expiresAt: number }>;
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
        lastWatchlistCheckAt: 0,
        watchlistInFlight: false,
        watchlistCooldowns: new Map(),
        activeWatchlistBoxes: [],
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
    if (!currentUser?.accessToken) {
      setWatchlistEntries([]);
      watchlistEntriesRef.current = [];
      return;
    }
    try {
      const siteId = currentUser?.siteIds?.find(id => id !== '*') || 'site-alpha';
      const res = await api.getWatchlist(siteId, currentUser?.accessToken);
      if (accessTokenRef.current !== currentUser.accessToken) return;
      if (res && Array.isArray(res.entries)) {
        setWatchlistEntries(res.entries);
        watchlistEntriesRef.current = res.entries;
      }
    } catch {
      // ignore
    }
  }, [currentUser?.siteIds, currentUser?.accessToken]);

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
  const loadBackend = useCallback(async () => {
    try {
      const token = accessTokenRef.current;
      if (!token && !DEMO_MODE) return;
      let isTokenExpired = false;
      if (token) {
        const payload = decodeJwtPayload(token);
        if (!payload) {
          isTokenExpired = true;
        } else if (payload.exp && Date.now() >= payload.exp * 1000 - 30000) {
          isTokenExpired = true;
        }
      }

      if (isTokenExpired) {
        window.dispatchEvent(new CustomEvent('ibvap:unauthorized', { detail: `Bearer ${token}` }));
        return;
      }

      const siteId = activeSiteIdRef.current;
      const pingStart = performance.now();
      const [camsRes, alertsRes, metricsRes, readyRes, fenceRulesRes, watchlistRes] = await Promise.all([
        api.getCameras(token).catch(() => null),
        api.getAlerts(undefined, token).catch(() => null),
        api.getMetrics(token).catch(() => null),
        api.getReadiness().catch(() => null),
        api.getFenceRules(undefined, token).catch(() => null),
        token ? api.getWatchlist(siteId, token).catch(() => null) : Promise.resolve(null),
      ]);
      if (!mountedRef.current || token !== accessTokenRef.current) return;
      setLatencyPingMs(Math.round(performance.now() - pingStart));
      const nowAvailable = Boolean(camsRes || alertsRes || metricsRes || readyRes);
      wasApiAvailableRef.current = nowAvailable;
      setApiAvailable(nowAvailable);
      if (watchlistRes && Array.isArray(watchlistRes.entries)) {
        setWatchlistEntries(watchlistRes.entries);
        watchlistEntriesRef.current = watchlistRes.entries;
      }
      if (fenceRulesRes) {
        setFenceRules(fenceRulesRes);
        fenceRulesRef.current = fenceRulesRes;
      }
      if (camsRes) {
        setCams(prev => {
          const localOnly = prev.filter(c => c.isLocal);
          const backendIds = new Set(camsRes.map(c => c.id));
          return [...camsRes, ...localOnly.filter(c => !backendIds.has(c.id))];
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
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(loadBackend, 0);
    return () => window.clearTimeout(timer);
  }, [currentUser?.accessToken, loadBackend]);

  // Browser media elements and native WebSockets cannot set Authorization
  // headers. Refresh narrowly scoped grants before they expire instead of
  // leaking the long-lived bearer token into a URL.
  useEffect(() => {
    let cancelled = false;

    let refreshTimer: number | undefined;
    const refreshBrowserGrants = async () => {
      const token = currentUser?.accessToken;
      if (!token || !apiAvailable) {
        if (!cancelled) {
          setStreamUrls({});
          setStreamGrants({});
          setWsGrant(null);
        }
        return;
      }

      const [cameraGrants, alertGrant] = await Promise.all([
        Promise.all(cams.filter(cam => !cam.isLocal && cam.online).map(async cam => {
          try {
            const result = await api.issueCameraMediaGrant(cam.id, token);
            return [cam.id, result.grant, api.getStreamUrl(cam.id, result.grant), result.expiresIn] as const;
          } catch {
            return null;
          }
        })),
        api.issueWebSocketGrant(token).catch(() => null),
      ]);

      if (cancelled) return;
      const valid = cameraGrants.filter(Boolean) as Array<readonly [string, string, string, number]>;
      setStreamGrants(Object.fromEntries(valid.map(([cid, g]) => [cid, g])));
      setStreamUrls(Object.fromEntries(valid.map(([cid, , u]) => [cid, u])));
      setWsGrant(alertGrant?.grant || null);
      const ttl = Math.min(alertGrant?.expiresIn || 30, ...valid.map(([, , , seconds]) => seconds || 30));
      const partial = valid.length < cameraGrants.length;
      refreshTimer = window.setTimeout(refreshBrowserGrants, partial ? 15000 : Math.max(10000, ttl * 800));
    };

    void refreshBrowserGrants();
    return () => {
      cancelled = true;
      window.clearTimeout(refreshTimer);
    };
  }, [currentUser?.accessToken, apiAvailable, cams.map(cam => `${cam.id}:${cam.online}`).join(',')]);

  // WebSocket Live Alerts Subscription (FR-5.2)
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimeout: any = null;
    let isCancelled = false;

    let failures = 0;
    setWebsocketConnected(false);
    function scheduleReconnect() {
      if (isCancelled || failures >= 6) return;
      reconnectTimeout = window.setTimeout(connect, Math.min(30000, 1000 * 2 ** failures++));
    }
    function connect() {
      if (isCancelled || !currentUser?.accessToken || !wsGrant) return;
      try {
        const url = api.getWsUrl(wsGrant);
        ws = new WebSocket(url);
        ws.onopen = () => {
          if (!isCancelled) setWebsocketConnected(true);
        };
        ws.onmessage = (event) => {
          if (isCancelled) return;
          failures = 0;
          try {
            const msg = JSON.parse(event.data);
            if (msg.event === 'new_alert' && msg.data) {
              const incoming: Alert = {
                ...msg.data,
                ts: parseUtcTimestamp(msg.data.ts)
              };
              if (!DEMO_MODE && isSimulationAlert(incoming)) return;
              setAlerts(prev => {
                if (prev.some(a => a.id === incoming.id)) return prev;
                return [incoming, ...prev].slice(0, 500);
              });

              // Audible notification cue, voice warning & OS desktop notification
              if (armedRef.current) {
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
              setAlerts(prev => prev.map(a => a.id === updated.id ? { ...a, ...updated, ts: parseUtcTimestamp(updated.ts) } : a));
            } else if (msg.event === 'alert_escalated' && msg.data) {
              const esc = msg.data;
              setAlerts(prev => prev.map(a => a.id === esc.alertId ? {
                ...a,
                state: 'escalated' as any,
                escalationTarget: esc.escalationTarget,
                escalationDeadline: esc.deadlineTs ? parseUtcTimestamp(esc.deadlineTs) : undefined
              } : a));
            } else if (msg.event === 'bulk_alerts_updated' && msg.data) {
              const { alertIds, newState } = msg.data;
              setAlerts(prev => prev.map(a => alertIds.includes(a.id) ? { ...a, state: newState, reviewed: true } : a));
            } else if (msg.event === 'siren_silenced') {
              soundService.stopSiren();
            } else if (msg.event === 'telemetry_update' && msg.data) {
              const normalized = api.normalizeMetrics(msg.data);
              setMetrics(prev => {
                if (!prev) return normalized;
                const hasModelReg = normalized.modelRegistry && Object.keys(normalized.modelRegistry).length > 0;
                return {
                  ...prev,
                  ...normalized,
                  totalAlerts: (normalized.totalAlerts ?? 0) > 0 ? normalized.totalAlerts : prev.totalAlerts,
                  openAlerts: (normalized as any).openAlerts ?? (prev as any).openAlerts,
                  ackAlerts: (normalized as any).ackAlerts ?? (prev as any).ackAlerts,
                  resolvedAlerts: (normalized as any).resolvedAlerts ?? (prev as any).resolvedAlerts,
                  highSeverity: (normalized as any).highSeverity ?? (prev as any).highSeverity,
                  alertsByType: (normalized as any).alertsByType ?? (prev as any).alertsByType,
                  alertsBySeverity: (normalized as any).alertsBySeverity ?? (prev as any).alertsBySeverity,
                  modelRegistry: hasModelReg ? normalized.modelRegistry : prev.modelRegistry,
                };
              });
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
                setLiveDetections(nextCamDets[activeCamIdRef.current] || []);
              }
            }
          } catch (e) {
            console.error('WS parse error:', e);
          }
        };
        ws.onerror = () => {
          if (!isCancelled) setWebsocketConnected(false);
        };
        ws.onclose = event => {
          if (!isCancelled) {
            setWebsocketConnected(false);
            if (event.code !== 1008) scheduleReconnect();
          }
        };
      } catch (e) {
        scheduleReconnect();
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

      const interval = window.setInterval(drawFrame, 40); // 25 FPS
      tacticalIntervalsRef.current.add(interval);
      const stream: MediaStream = (canvas as any).captureStream(25);
      streamIntervalsRef.current.set(stream, interval);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        window.clearInterval(interval);
        tacticalIntervalsRef.current.delete(interval);
      });
      return stream;
    } catch (e) {
      console.warn('Tactical stream creation error:', e);
      return null;
    }
  }, []);

  const webcamRequest = useRef(0);
  const startWebcam = async () => {
    const requestId = ++webcamRequest.current;
    try {
      const targetCam = resolveWebcamCamera(cams);
      if (targetCam && activeCamId !== targetCam.id) {
        setActiveCamId(targetCam.id);
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false
      });
      if (!mountedRef.current || requestId !== webcamRequest.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (requestId === webcamRequest.current) stopWebcam();
      }, { once: true });
      const stopStream = (s: MediaStream | null) => {
        if (!s) return;
        const iv = streamIntervalsRef.current.get(s);
        if (iv !== undefined) {
          window.clearInterval(iv);
          tacticalIntervalsRef.current.delete(iv);
          streamIntervalsRef.current.delete(s);
        }
        s.getTracks().forEach(t => t.stop());
      };
      stopStream(webcamStreamRef.current);
      webcamStreamRef.current = stream;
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
      if (!mountedRef.current || requestId !== webcamRequest.current) return;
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
    ++webcamRequest.current;
    const webcamStream = webcamStreamRef.current;
    webcamStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (webcamCamId) {
      delete cameraDetectionsRef.current[webcamCamId];
      setCameraDetections({ ...cameraDetectionsRef.current });
      if (activeCamIdRef.current === webcamCamId) setLiveDetections([]);
    }
    setWebcamFps(0);
    if (webcamStream) {
      const iv = streamIntervalsRef.current.get(webcamStream);
      if (iv !== undefined) {
        window.clearInterval(iv);
        tacticalIntervalsRef.current.delete(iv);
        streamIntervalsRef.current.delete(webcamStream);
      }
      webcamStream.getTracks().forEach(t => t.stop());
    }
    setWebcamStream(null);
    setWebcamActive(false);
    setIsHardwareWebcam(false);
  };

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
    if (!apiAvailable || websocketConnected || !currentUser?.accessToken || backendCams.length === 0 || !['monitor', 'camgrid'].includes(currentPage)) {
      return;
    }
    let cancelled = false;
    let polling = false;
    const pollBackendDetections = async () => {
      if (polling || document.hidden) return;
      polling = true;
      const results = await Promise.allSettled(
        backendCams.map(cam =>
          api.getCameraDetections(cam.id, currentUser?.accessToken).then(res => ({ camId: cam.id, res }))
        )
      );
      polling = false;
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
          if (camId === activeCamIdRef.current) latestEngine = res.detectorAvailable ? 'YOLO ONNX (Worker)' : 'Idle / unavailable';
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
    const timer = window.setInterval(pollBackendDetections, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [cams, localStreams, localVideoUrls, apiAvailable, currentUser?.accessToken, isCamWebcamActive, websocketConnected, currentPage]);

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
  const getCameraPreviewUrl = (camId: string): string | null => {
    const el = resolveCameraElement(camId);
    if (!el) return null;
    try {
      const w = (el as HTMLVideoElement).videoWidth || (el as HTMLImageElement).naturalWidth || 640;
      const h = (el as HTMLVideoElement).videoHeight || (el as HTMLImageElement).naturalHeight || 360;
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(w, 640);
      canvas.height = Math.round((canvas.width / Math.max(w, 1)) * h) || 360;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.8);
    } catch {
      return null;
    }
  };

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
  const hasClientFeed = Boolean(webcamStream || Object.keys(localStreams).length || Object.keys(localVideoUrls).length);
  useEffect(() => {
    if (!hasClientFeed) {
      setDetectorEngine('Idle');
      return;
    }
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
      setDetectorEngine(model ? 'COCO-SSD (WebGL)' : (apiAvailableRef.current ? 'YOLO ONNX (Server)' : 'Unavailable'));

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
            (isWebcamCapable(cam) && webcamStreamRef.current && !streamIntervalsRef.current.has(webcamStreamRef.current)) ||
            Boolean(localStreamsRef.current[cam.id]) ||
            Boolean(localVideoUrlsRef.current[cam.id]) ||
            Boolean(cam.isLocal);
          return isClientFeed;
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
          // Preserve native source aspect ratio (e.g. 4:3 webcams vs 16:9 streams) so faces & objects are never squished
          const natW = (sourceEl as HTMLVideoElement).videoWidth || (sourceEl as HTMLImageElement).naturalWidth || 640;
          const natH = (sourceEl as HTMLVideoElement).videoHeight || (sourceEl as HTMLImageElement).naturalHeight || 360;
          const cw = 640;
          const ch = Math.max(240, Math.min(640, Math.round((cw * natH) / Math.max(natW, 1))));
          if (offscreenCanvas.width !== cw || offscreenCanvas.height !== ch) {
            offscreenCanvas.width = cw;
            offscreenCanvas.height = ch;
          }

          // Render current video frame to fast offscreen canvas
          try {
            offscreenCtx.drawImage(sourceEl, 0, 0, cw, ch);
          } catch {
            return; // Skip tick if transient cross-origin or decode issue occurs
          }

          const nowMsLoop = Date.now();
          const osdMetaLoop = {
            camName: detectionCam.name,
            location: detectionCam.location,
            geo: detectionCam.geo,
            timestamp: new Date().toLocaleString('en-GB')
          };

          // 0. Live Watchlist Reference Face Matching (runs independently so !model / throttle never blocks it)
          const hasActiveWatchlist = watchlistEntriesRef.current.some(e => e.active);
          if (
            hasActiveWatchlist &&
            accessTokenRef.current &&
            !camState.watchlistInFlight &&
            (nowMsLoop - camState.lastWatchlistCheckAt >= 900)
          ) {
            camState.watchlistInFlight = true;
            camState.lastWatchlistCheckAt = nowMsLoop;
            const probeTargetCam = detectionCam;
            const probeSourceEl = sourceEl;
            const probeOsd = { ...osdMetaLoop };
            const probeSiteId = activeSiteIdRef.current;
            const probeToken = accessTokenRef.current;

            offscreenCanvas.toBlob(
              blob => {
                if (!blob) {
                  camState.watchlistInFlight = false;
                  return;
                }
                const probeFile = new File([blob], `${probeTargetCam.id}_watchlist.jpg`, { type: 'image/jpeg' });
                api
                  .matchWatchlistFrame(probeFile, probeSiteId, probeToken)
                  .then(res => {
                    if (disposed || !res?.matches?.length) return;
                    const matchedAt = Date.now();
                    const matchedBoxes: Array<{ box: DetectionBox; expiresAt: number }> = res.matches.map(m => {
                      const [nx1, ny1, nx2, ny2] = m.normalizedBox;
                      return {
                        expiresAt: matchedAt + 2600,
                        box: {
                          left: Math.max(0, nx1 * 100),
                          top: Math.max(0, ny1 * 100),
                          w: Math.max(4, (nx2 - nx1) * 100),
                          h: Math.max(5, (ny2 - ny1) * 100),
                          label: `MOST WANTED: ${m.label.toUpperCase()} (${m.confidence}%)`,
                          subjectName: m.label,
                          watch: true,
                          score: m.confidence / 100,
                          class: 'watchlist',
                        },
                      };
                    });
                    camState.activeWatchlistBoxes = matchedBoxes;
                    const baseNonWl = (cameraDetectionsRef.current[probeTargetCam.id] || []).filter(b => b.class !== 'watchlist');
                    const mergedWithWl = [...baseNonWl, ...matchedBoxes.map(b => b.box)];
                    cameraDetectionsRef.current = {
                      ...cameraDetectionsRef.current,
                      [probeTargetCam.id]: mergedWithWl,
                    };
                    setCameraDetections(prev => ({ ...prev, [probeTargetCam.id]: mergedWithWl }));
                    if (probeTargetCam.id === activeCamIdRef.current) {
                      setLiveDetections(mergedWithWl);
                    }

                    if (!armedRef.current) return;
                    for (const match of res.matches) {
                      const lastAlertAt = camState.watchlistCooldowns.get(match.entryId) || 0;
                      if (matchedAt - lastAlertAt < ALERT_COOLDOWN_MS) continue;
                      camState.watchlistCooldowns.set(match.entryId, matchedAt);
                      const snap = captureFrameWithBoxes(probeSourceEl, mergedWithWl, probeOsd);
                      const wlAlert = mkAlert(
                        'watchlist',
                        probeTargetCam.id,
                        0,
                        `Most Wanted Match: ${match.label} detected on ${probeTargetCam.name} (${match.confidence}% match)`,
                        false,
                        snap,
                        match.confidence,
                        'detector',
                        probeTargetCam,
                        match.entryId,
                        'verified_ai',
                        1
                      );
                      wlAlert.sev = 'high';
                      addAlertRef.current(wlAlert);
                    }
                  })
                  .catch(() => {
                    // Back off without blocking object detection.
                    camState.lastWatchlistCheckAt = Date.now() + 29000;
                    if (!disposed) showNotice('error', 'Reference matching unavailable. Retrying in 30 seconds.');
                  })
                  .finally(() => {
                    camState.watchlistInFlight = false;
                  });
              },
              'image/jpeg',
              0.82
            );
          }

          let predictions: Array<{ class: string; score: number; bbox: [number, number, number, number] }> = [];
          if (model) {
            setDetectorEngine('COCO-SSD (WebGL)');
            predictions = (await model.detect(offscreenCanvas, 15, 0.25)) as any;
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
            setDetectorEngine('YOLO ONNX (Server)');
            if (fallbackCtx) {
              fallbackCtx.drawImage(offscreenCanvas, 0, 0, 480, 270);
            }
            const uploadTarget = fallbackCtx ? fallbackCanvas : offscreenCanvas;
            const blob = await new Promise<Blob | null>(resolve => uploadTarget.toBlob(resolve, 'image/jpeg', 0.72));
            if (!blob || disposed) return;
            const snapFile = new File([blob], `${detectionCam.id}_frame.jpg`, { type: 'image/jpeg' });
            const targetId = detectionCam.isLocal
              ? allCams.find(c => !c.isLocal && c.siteId === detectionCam.siteId)?.id
              : detectionCam.id;
            if (!targetId) {
              setDetectorEngine('Unavailable');
              return;
            }
            const res = await api.processSingleFrame(targetId, snapFile, accessTokenRef.current, undefined, !!detectionCam.isLocal);
            if (disposed) return;
            if (!res.detectorAvailable) {
              setDetectorEngine('Unavailable');
              return;
            }
            predictions = (res.detections || []).map(d => {
              const [nx1, ny1, nx2, ny2] = d.normalizedBox;
              return {
                class: d.className.toLowerCase(),
                score: d.confidence,
                bbox: [nx1 * cw, ny1 * ch, (nx2 - nx1) * cw, (ny2 - ny1) * ch],
              };
            });
          } else {
            return;
          }

          if (disposed) return;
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

            const minScore = isCandidateWeapon ? 0.30 : (isPerson ? 0.45 : 0.33);
            if (p.score < minScore) continue;

            const [bx, by, bw, bh] = p.bbox;
            const rawLeft = Math.max(0, (bx / cw) * 100);
            const rawTop = Math.max(0, (by / ch) * 100);
            const rawW = Math.min(100 - rawLeft, (bw / cw) * 100);
            const rawH = Math.min(100 - rawTop, (bh / ch) * 100);

            if (rawW < 2.5 || rawH < 3.5) continue;
            const areaPct = rawW * rawH;
            if (areaPct > 8600 && p.score < 0.50) continue;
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
              class: targetClass,
              trackId: personTrackId || undefined,
            });
          }

          // Merge any active Watchlist face-match bounding boxes for this camera
          const activeWlBoxes = camState.activeWatchlistBoxes.filter(entry => entry.expiresAt > nowMs);
          camState.activeWatchlistBoxes = activeWlBoxes;
          const combinedBoxes = activeWlBoxes.length > 0
            ? [...boxes, ...activeWlBoxes.map(entry => entry.box)]
            : boxes;

          cameraDetectionsRef.current = {
            ...cameraDetectionsRef.current,
            [detectionCam.id]: combinedBoxes
          };
          setCameraDetections(prev => ({ ...prev, [detectionCam.id]: combinedBoxes }));
          if (detectionCam.id === activeCamIdRef.current) {
            setLiveDetections(combinedBoxes);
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
              addAlertRef.current(newAlert);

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
              let nearMatched: FenceRule | null = null;
              let nearBox: DetectionBox | null = null;
              const nextCentroids = new Map<string, [number, number]>();

              for (let bi = 0; bi < boxes.length; bi++) {
                const b = boxes[bi];
                const boxTrackId = b.trackId || activePersonTrackId;
                const trackKey = boxTrackId
                  ? `${detectionCam.id}:${b.class}:${boxTrackId}`
                  : `${detectionCam.id}:${b.class}:${bi}`;
                const currCentroid: [number, number] = [b.left + b.w / 2, b.top + b.h / 2];
                const rawPrev = camState.prevCentroids.get(trackKey) || null;
                const prevCentroid = rawPrev && Math.hypot(currCentroid[0] - rawPrev[0], currCentroid[1] - rawPrev[1]) <= 40 ? rawPrev : null;
                nextCentroids.set(trackKey, currCentroid);

                const geomBox = { left: b.left, top: b.top, w: b.w, h: b.h, className: b.class || 'object', score: b.score ?? 0.5 };
                const hit = evaluateDetectionAgainstRules(
                  detectionCam.id,
                  geomBox,
                  prevCentroid,
                  camActiveRules
                );
                if (hit && (!highestMatched || (hit.severity === 'high' && highestMatched.severity !== 'high'))) {
                  highestMatched = hit;
                  matchedBox = b;
                } else if (!hit && !nearMatched) {
                  const near = evaluateProximityToRules(detectionCam.id, geomBox, camActiveRules);
                  if (near) {
                    nearMatched = near;
                    nearBox = b;
                  }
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
                  const matchedTrackId = matchedBox.trackId || activePersonTrackId || 'untracked';
                  const newAlert = mkAlert(
                    alertType,
                    detectionCam.id,
                    0,
                    `Rule Triggered [${highestMatched.name}]: ${(matchedBox.class || 'TARGET').toUpperCase()} detected in ${highestMatched.ruleType.replace('_', ' ')} (${matchedTrackId})`,
                    false,
                    snap,
                    Math.round((matchedBox.score ?? 0) * 100),
                    'detector',
                    detectionCam,
                    matchedTrackId,
                    'verified_ai',
                    1
                  );
                  newAlert.sev = highestMatched.severity;
                  newAlert.ruleId = highestMatched.id;
                  addAlertRef.current(newAlert);
                }
              } else if (nearMatched && nearBox) {
                const nearLatchKey = `${detectionCam.id}:${nearMatched.id}:near`;
                const cooldownMs = Math.max(5, nearMatched.cooldownSeconds || 30) * 1000;
                const lastRuleTime = camState.ruleCooldowns.get(nearLatchKey) || 0;
                camState.fenceStatus = 'near_warning';
                syncCameraFenceState(detectionCam.id, 'near_warning');

                if (!camState.ruleLatches.has(nearLatchKey) && (nowTime - lastRuleTime > cooldownMs) && isSystemArmed) {
                  camState.ruleLatches.add(nearLatchKey);
                  camState.ruleCooldowns.set(nearLatchKey, nowTime);
                  const snap = captureFrameWithBoxes(sourceEl, boxes, osdMeta);
                  const matchedTrackId = nearBox.trackId || activePersonTrackId || 'untracked';
                  const newAlert = mkAlert(
                    'intrusion',
                    detectionCam.id,
                    0,
                    `Fence Proximity Warning [${nearMatched.name}]: ${(nearBox.class || 'TARGET').toUpperCase()} approaching perimeter fence (${matchedTrackId})`,
                    false,
                    snap,
                    Math.round((nearBox.score ?? 0) * 100),
                    'detector',
                    detectionCam,
                    matchedTrackId,
                    'verified_ai',
                    1
                  );
                  newAlert.sev = 'med';
                  newAlert.ruleId = nearMatched.id;
                  addAlertRef.current(newAlert);
                }
              } else {
                camActiveRules.forEach(r => {
                  camState.ruleLatches.delete(`${detectionCam.id}:${r.id}`);
                  camState.ruleLatches.delete(`${detectionCam.id}:${r.id}:near`);
                });
                if (nowTime - camState.lastIntrusionAt > 2000) {
                  camState.fenceStatus = 'clear';
                  syncCameraFenceState(detectionCam.id, 'clear');
                }
              }
            } else {
              // No fence rules configured on this camera (or no targets): keep perimeter clear unless a weapon alert is active.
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
          if (!disposed) {
            setDetectorEngine('Unavailable');
            console.warn('Inference unavailable:', err);
          }
        } finally {
          isProcessing = false;
        }
      }, 85);
    }

    void startLoop().catch(() => {
      if (!disposed) {
        setDetectorEngine('Unavailable');
        showNotice('error', 'Could not load the camera processor. Reconnect the camera to retry.');
      }
    });

    return () => {
      disposed = true;
      if (intervalId) clearInterval(intervalId);
    };
  }, [hasClientFeed, currentUser?.accessToken]);

  // Demo Trigger "K" Key Shortcut (Rotating Firearms & Weapons)
  const demoWeaponCountRef = useRef<number>(0);
  const triggerWeaponDemo = () => {
    if (!DEMO_MODE) {
      showNotice('error', 'Synthetic alerts are disabled. Set VITE_DEMO_MODE=true to enable the demo trigger.');
      return;
    }
    const targetCam = cams.find(c => c.id === activeCamId) || cams[0];
    if (!targetCam) return;
    const demoWeapons = [
      { label: '[SIMULATION] FIREARM: HANDGUN DETECTED 0.98', detail: '[SIMULATION] CRITICAL: Firearm Detected — Handgun Drawn near boundary (Demo [K])', score: 98 },
      { label: '[SIMULATION] FIREARM: ASSAULT RIFLE 0.96', detail: '[SIMULATION] CRITICAL: Firearm Detected — Tactical Rifle Sighted at border fence (Demo [K])', score: 96 },
      { label: '[SIMULATION] WEAPON: COMBAT BLADE 0.95', detail: '[SIMULATION] CRITICAL: Weapon Detected — Concealed Knife / Blade in Hand (Demo [K])', score: 95 },
      { label: '[SIMULATION] FIREARM: HOLSTERED PISTOL 0.93', detail: '[SIMULATION] CRITICAL: Prohibited Firearm Detected — Holstered Pistol Identified (Demo [K])', score: 93 },
    ];
    const sel = demoWeapons[demoWeaponCountRef.current % demoWeapons.length];
    demoWeaponCountRef.current++;

    const currentBoxes = liveDetectionsRef.current;
    let boxes: DetectionBox[] = [];
    if (currentBoxes.length > 0) {
      boxes = currentBoxes.map(b => ({ ...b }));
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
    addAlertRef.current(newAlert);

    // Switch view to monitor the camera used for the demo
    goToPage('monitor');
    setActiveCamId(targetCam.id);

    // Visual breach flash across banner and camera tiles
    syncCameraFenceState(targetCam.id, 'breach');
    setIsFenceBreached(true);
    window.setTimeout(() => {
      setIsFenceBreached(false);
      syncCameraFenceState(targetCam.id, 'clear');
    }, 3500);
  };

  const triggerWeaponDemoRef = useRef(triggerWeaponDemo);
  triggerWeaponDemoRef.current = triggerWeaponDemo;

  // Keyboard shortcut listener for 'K' (Explicit Demo Event Injection)
  useEffect(() => {
    if (!DEMO_MODE) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return;
      }
      if (e.key === 'k' || e.key === 'K') {
        showNotice('success', '[DEMO EVENT INJECTION] Synthetic weapon alert triggered via hotkey (K) for demonstration.');
        triggerWeaponDemoRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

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
      setAlerts(prev => [alert, ...prev].slice(0, 500));
    }, 12000);

    return () => clearInterval(simInterval);
  }, [armed, cams, apiAvailable, isCamWebcamActive]);

  useEffect(() => {
    if (!currentUser?.accessToken && !DEMO_MODE) return;
    let cancelled = false;
    let timer: number;
    const refresh = async () => {
      if (!document.hidden) {
        const start = performance.now();
        const [status, counters] = await Promise.all([
          api.getReadiness().catch(() => null),
          api.getMetrics(currentUser?.accessToken).catch(() => null),
        ]);
        if (cancelled) return;
        const online = Boolean(status || counters);
        const recovered = online && !wasApiAvailableRef.current;
        wasApiAvailableRef.current = online;
        setApiAvailable(online);
        setReadiness(status);
        setLatencyPingMs(online ? Math.round(performance.now() - start) : null);
        if (counters) {
          setMetrics(counters);
          setLastMetricsAt(Date.now());
        }
        if (recovered) await loadBackend();
      }
      if (!cancelled) timer = window.setTimeout(refresh, 5000);
    };
    timer = window.setTimeout(refresh, 5000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [currentUser?.accessToken, loadBackend]);

  const toggleArmed = () => setArmed(prev => !prev);
  const selectCam = (id: string) => {
    setActiveCamId(id);
    setLiveDetections(cameraDetectionsRef.current[id] || []);
  };
  const goToPage = (page: PageId) => {
    const resolvedPage: PageId = page === 'vault' ? 'alerts' : page === 'fence-config' ? 'cam-config' : page;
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
    let prevAlertSnapshot: Alert | undefined;
    const prevLightboxSnapshot = activeLightboxAlert?.id === id ? activeLightboxAlert : null;
    const prevDismissedId = dismissedCriticalId;

    setAlerts(prev => prev.map(a => {
      if (a.id !== id) return a;
      prevAlertSnapshot = a;
      return {
        ...a,
        state,
        reviewed: isReviewed,
        assignedTo: assignedTo !== undefined ? assignedTo : a.assignedTo,
        resolutionNote: note !== undefined ? note : a.resolutionNote,
        resolvedAt: (state === 'resolved' || state === 'false_positive') ? new Date() : a.resolvedAt
      };
    }));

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

    const isLocalOnlyAlert = !accessTokenRef.current || /^EVT-\d{4}$/.test(id);
    if (isLocalOnlyAlert) {
      showNotice('success', `Alert ${id} updated to ${state}.`);
      return;
    }

    api.updateAlert(id, {
      state,
      reviewed: isReviewed,
      assignedTo,
      resolutionNote: note
    }, accessTokenRef.current).then(() => {
      showNotice('success', `Alert ${id} updated to ${state}.`);
    }).catch(err => {
      console.warn('Backend updateAlert error:', err.message);
      if (prevAlertSnapshot) {
        const rollback = prevAlertSnapshot;
        setAlerts(prev => prev.map(a => a.id === id ? rollback : a));
      }
      if (prevLightboxSnapshot) {
        setActiveLightboxAlert(prevLightboxSnapshot);
      }
      setDismissedCriticalId(prevDismissedId);
      showNotice('error', `Failed to update alert ${id}: ${err.message}`);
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
    if (localVideoUrlsRef.current[alert.camId]) {
      alert = { ...alert, provenance: 'simulation', detail: '[FILE REPLAY] ' + alert.detail };
    }
    setAlerts(prev => [alert, ...prev].slice(0, 500));

    // Audible alarm, voice warning & desktop notification
    if (armedRef.current) {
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

    // Persist to backend database & append to SHA-256 hash-chain ledger when authenticated
    if (!accessTokenRef.current) return;
    api.createAlert(alert, accessTokenRef.current).then(saved => {
      setAlerts(prev => {
        const wsAlreadyArrived = prev.some(a => a.id === saved.id);
        if (wsAlreadyArrived) {
          return prev.filter(a => a.id !== alert.id);
        }
        return prev.map(a => a.id === alert.id ? { ...a, ...saved, ts: parseUtcTimestamp(saved.ts) } : a);
      });
    }).catch(err => {
      console.warn('Failed to persist alert to backend:', err.message);
      showNotice('error', 'Alert shown locally, but backend persistence failed.');
    });
  };

  const addAlertRef = useRef(addAlert);
  addAlertRef.current = addAlert;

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
      if (!updated.online && id === webcamCamId) stopWebcam();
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
      siteId: activeSiteIdRef.current,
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
      setWebcamError(null);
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
      const iv = streamIntervalsRef.current.get(stream);
      if (iv !== undefined) {
        window.clearInterval(iv);
        tacticalIntervalsRef.current.delete(iv);
        streamIntervalsRef.current.delete(stream);
      }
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
    const remaining = cams.filter(c => c.id !== camId);
    setCams(remaining);
    if (activeCamId === camId && remaining.length > 0) {
      setActiveCamId(remaining[0].id);
    }
  };

  const clearLocalCameraFeeds = () => {
    Object.values(localStreamsRef.current).forEach(s => {
      const iv = streamIntervalsRef.current.get(s);
      if (iv !== undefined) {
        window.clearInterval(iv);
        tacticalIntervalsRef.current.delete(iv);
        streamIntervalsRef.current.delete(s);
      }
      s.getTracks().forEach(t => t.stop());
    });
    Object.values(localVideoUrlsRef.current).forEach(u => URL.revokeObjectURL(u));
    localStreamsRef.current = {};
    localVideoUrlsRef.current = {};
    setLocalStreams({});
    setLocalVideoUrls({});
    const remaining = cams.filter(c => !c.isLocal);
    setCams(remaining);
    if (!remaining.some(c => c.id === activeCamId) && remaining.length > 0) {
      setActiveCamId(remaining[0].id);
    }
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
      const remaining = cams.filter(c => c.id !== camId);
      setCams(remaining);
      if (activeCamId === camId && remaining.length > 0) {
        setActiveCamId(remaining[0].id);
      }
      setStreamUrls(prev => {
        const copy = { ...prev };
        delete copy[camId];
        return copy;
      });
      setStreamGrants(prev => {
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
    const targetCam = camsRef.current.find(c => c.id === rule.cameraId);
    if (targetCam?.isLocal) {
      const localRule: FenceRule = {
        id: `local-rule-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        siteId: rule.siteId || 'site-alpha',
        cameraId: targetCam.id,
        name: rule.name || 'Local Fence Rule',
        ruleType: rule.ruleType || 'tripwire',
        direction: rule.direction || 'bidirectional',
        coordinates: rule.coordinates || [[10, 70], [90, 70]],
        targetClasses: rule.targetClasses || ['person'],
        severity: rule.severity || 'high',
        enabled: rule.enabled !== false,
        cooldownSeconds: rule.cooldownSeconds || 30,
        createdAt: new Date().toISOString(),
      };
      setFenceRules(prev => {
        const next = [...prev, localRule];
        fenceRulesRef.current = next;
        return next;
      });
      showNotice('success', `Virtual fence rule "${localRule.name}" activated on local feed.`);
      return localRule;
    }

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
    if (ruleId.startsWith('local-rule-')) {
      setFenceRules(prev => {
        const next = prev.map(r => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r));
        fenceRulesRef.current = next;
        const toggled = next.find(r => r.id === ruleId);
        if (toggled) showNotice('success', `Rule "${toggled.name}" ${toggled.enabled ? 'enabled' : 'disabled'}.`);
        return next;
      });
      return;
    }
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
    if (ruleId.startsWith('local-rule-')) {
      setFenceRules(prev => {
        const next = prev.filter(r => r.id !== ruleId);
        fenceRulesRef.current = next;
        return next;
      });
      showNotice('success', 'Virtual fence rule deleted.');
      return;
    }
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
    accessTokenRef.current = undefined;
    stopWebcam();
    clearLocalCameraFeeds();
    soundService.stopSiren();
    setCams([]);
    setAlerts([]);
    setCameraFenceStatus({});
    cameraFenceStatusRef.current = {};
    cameraDetectionsRef.current = {};
    setCameraDetections({});
    setLiveDetections([]);
    setLastMetricsAt(null);
    setLatencyPingMs(null);
    setIsFenceBreached(false);
    setFenceStatus('clear');
    setMetrics(null);
    setReadiness(null);
    setApiAvailable(false);
    setWsGrant(null);
    setStreamGrants({});
    setStreamUrls({});
    setWatchlistEntries([]);
    watchlistEntriesRef.current = [];
    setFenceRules([]);
    setActiveLightboxAlert(null);
    setActivePatrolAlert(null);
    setFullscreenCamId(null);
    setCurrentUser(null);
    localStorage.removeItem('ibvap_auth');
  };

  const logoutRef = useRef(logout);
  logoutRef.current = logout;
  useEffect(() => {
    const expire = (event: Event) => {
      if (!accessTokenRef.current || (event as CustomEvent).detail !== `Bearer ${accessTokenRef.current}`) return;
      logoutRef.current();
      showNotice('error', 'Your session expired. Sign in again to reconnect.');
    };
    window.addEventListener('ibvap:unauthorized', expire);
    return () => window.removeEventListener('ibvap:unauthorized', expire);
  }, []);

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
        streamGrants,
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
        getCameraPreviewUrl,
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
