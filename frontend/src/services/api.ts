import { Camera, Alert, FenceRule, AlertState, WatchlistEntry, FeatureFlag, DetectionBox } from '../types';

const getHost = (): string => {
  if (typeof window !== 'undefined' && window.location && window.location.hostname) {
    return window.location.hostname;
  }
  return '127.0.0.1';
};

export function parseUtcTimestamp(value: string | Date | number | null | undefined): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return new Date();
    const naiveIso = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed);
    return new Date(naiveIso ? `${trimmed.replace(' ', 'T')}Z` : trimmed);
  }
  return new Date();
}

const resolveApiBase = (): string => {
  const configured = ((import.meta as any).env?.VITE_API_BASE as string | undefined)?.trim();
  if (configured !== undefined && configured !== '') {
    if (configured === '/' || configured.toLowerCase() === 'same-origin') {
      return '';
    }
    return configured.replace(/\/+$/, '');
  }
  return (import.meta as any).env?.PROD ? '' : `http://${getHost()}:8000`;
};

const API_BASE = resolveApiBase();

export async function request(url: string, options: RequestInit = {}, timeoutMs?: number): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = options.signal;
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }
  }
  const defaultTimeout = /\/auth\/|\/ai\/|\/watchlist|\/process-frame|\/onboard-test|\/backup|\/ledger/.test(url)
    ? 90000
    : 45000;
  const timeout = timeoutMs ?? defaultTimeout;
  const timer = window.setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (res.status === 401) {
      const bearer = new Headers(options.headers).get('Authorization');
      if (bearer) window.dispatchEvent(new CustomEvent('ibvap:unauthorized', { detail: bearer }));
    }
    return res;
  } catch (error) {
    if (controller.signal.aborted && !externalSignal?.aborted) {
      throw new Error('Server timed out. It may be starting up. Please retry shortly.');
    }
    if (error instanceof TypeError) throw new Error('Cannot reach the server. Check your connection and retry.');
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}
// Watchlist support is deployed independently of the core alert routes in some
// installations. Keep the path configurable while using the documented API
// namespace by default.
const WATCHLIST_API_PATH = (import.meta as any).env?.VITE_WATCHLIST_API_PATH || '/api/sites';

export function formatErrorDetail(errData: any, fallback: string): string {
  const detail = errData?.detail ?? errData?.message ?? errData?.error;
  if (typeof detail === 'string' && detail.trim()) return detail.trim();
  if (Array.isArray(detail) && detail.length > 0) {
    return detail
      .map((item: any) => {
        if (typeof item === 'string') return item;
        const field = Array.isArray(item?.loc) ? item.loc.filter((p: any) => p !== 'body').join('.') : '';
        return `${field ? `${field}: ` : ''}${item?.msg || JSON.stringify(item)}`;
      })
      .join('; ');
  }
  if (detail && typeof detail === 'object') {
    return detail.error || detail.message || detail.msg || JSON.stringify(detail);
  }
  return fallback;
}

export interface LedgerVerifyResponse {
  intact: boolean;
  checkedRecords: number;
  brokenAtSeq?: number | null;
  brokenAlertId?: string | null;
  message: string;
  blockchainAnchorsAvailable?: boolean;
  latestAnchorId?: string | null;
  latestAnchorStatus?: string | null;
  latestAnchorMatches?: boolean | null;
}

export interface LedgerAnchor {
  id: string;
  siteId: string;
  network: string;
  chainId: number;
  contractAddress: string;
  anchorId: string;
  fromSequence: number;
  throughSequence: number;
  rootHash: string;
  schemaVersion: number;
  transactionHash?: string | null;
  blockNumber?: number | null;
  confirmations: number;
  status: 'pending' | 'submitted' | 'confirmed' | 'failed' | 'verification_failed';
  attemptCount: number;
  nextRetryAt?: string | null;
  submittedAt?: string | null;
  confirmedAt?: string | null;
  lastVerifiedAt?: string | null;
  lastError?: string | null;
  explorerUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerAnchorVerifyResult {
  anchorId: string;
  localLedgerIntact: boolean;
  localRootHash: string;
  onChainRootHash?: string | null;
  rootMatches: boolean;
  blockchainConfirmed: boolean;
  verified: boolean;
  message: string;
  brokenAtSeq?: number | null;
  status?: string | null;
}

export interface AnchorLedgerRequest {
  siteId?: string;
  fromSequence: number;
  throughSequence: number;
  force?: boolean;
}

export interface MerkleProof {
  alertId: string;
  sequence: number;
  leafHash: string;
  leafPayload: Record<string, any>;
  siblingHashes: string[];
  positions: string[];
  rootHash: string;
  schemaVersion: string;
  fromSequence: number;
  throughSequence: number;
}

export interface MerkleProofVerifyResult {
  valid: boolean;
  alertId: string;
  rootHash: string;
  calculatedRootHash: string;
  message: string;
}

export interface ModelProvenance {
  id: string;
  modelName: string;
  modelVersion: string;
  artifactHash: string;
  runtimeVersion: string;
  ruleVersion: string;
  ruleConfigHash: string;
  preprocessingConfigHash: string;
  provenanceHash: string;
  registeredBy: string;
  createdAt: string;
}

export interface AlertProvenance {
  alertId: string;
  provenance: string;
  modelName?: string | null;
  modelVersion?: string | null;
  modelArtifactHash?: string | null;
  runtimeVersion?: string | null;
  ruleVersion?: string | null;
  ruleConfigHash?: string | null;
  preprocessingConfigHash?: string | null;
  provenanceHash?: string | null;
  isValid: boolean;
}

export interface AlertProvenanceVerifyResult {
  alertId: string;
  provenance: string;
  storedHash?: string | null;
  recomputedHash?: string | null;
  matches: boolean;
  message: string;
}

export interface AnchorSignature {
  id: number;
  signerUserId: string;
  signerRole: string;
  signatureAlgorithm: string;
  publicKeyId: string;
  signature: string;
  payloadDigest: string;
  status: string;
  reason?: string | null;
  signedAt: string;
}

export interface AnchorProposal {
  id: string;
  siteId: string;
  fromSequence: number;
  throughSequence: number;
  merkleRoot: string;
  provenanceRoot: string;
  schemaVersion: string;
  status: 'proposed' | 'partially_signed' | 'approved' | 'submitted' | 'confirmed' | 'rejected' | 'expired' | 'failed';
  network: string;
  chainId: number;
  contractAddress: string;
  transactionHash?: string | null;
  blockNumber?: number | null;
  createdBy: string;
  createdAt: string;
  submittedAt?: string | null;
  confirmedAt?: string | null;
  expiresAt?: string | null;
  lastError?: string | null;
  signatures: AnchorSignature[];
  signaturesCount: number;
  thresholdRequired: number;
  thresholdMet: boolean;
  payloadDigest?: string | null;
}

export interface UserAuth {
  username: string;
  role: 'operator' | 'supervisor' | 'admin';
  accessToken: string;
  siteIds?: string[];
}

export interface AuditLogEntry {
  id: number;
  username: string;
  action: string;
  detail?: string;
  ts: string;
}

export interface ReadinessResponse {
  ready: boolean;
  database: boolean;
  modelLoaded: boolean;
  cameraWorkers: number;
  activeStreams: string[];
  timestamp: string;
  statusCode?: number;
}

export interface MetricsResponse {
  timestamp: string;
  totalAlerts: number;
  activeWsClients: number;
  cameraWorkers: number;
  modelRegistry: Record<string, any>;
  cameraTelemetry: Record<string, {
    fps: number;
    processedFrames: number;
    inferenceLatencyMs: number;
    queue: Record<string, any>;
    lastError?: string | null;
    detectorError?: string | null;
    detections?: DetectionBox[];
  }>;
}

export interface WatchlistResponse {
  entries: WatchlistEntry[];
  referenceOnly: boolean;
  message?: string | null;
}

export interface WatchlistCreatePayload {
  name: string;
  description?: string;
  photo: File;
}

export interface TerrainEnrichment {
  id: string;
  alertId: string;
  siteId: string;
  latitude: number;
  longitude: number;
  elevationM: number;
  slopeDeg: number;
  landCover: string;
  nearestRoadDistanceM: number;
  waterProximityM: number;
  datasetSource: string;
  dataFreshness: string;
  isPartial: boolean;
  createdAt: string;
}

export interface TacticalRecommendation {
  id: string;
  alertId: string;
  siteId: string;
  status: 'draft' | 'reviewed' | 'approved' | 'rejected' | 'stale';
  actionSummary: string;
  tacticalActions: string[];
  contributingFactors: Record<string, any>;
  citations: string[];
  uncertaintyScore: number;
  reviewedBy?: string | null;
  reviewNotes?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface SingleFrameDetection {
  className: string;
  confidence: number;
  box: [number, number, number, number];
  normalizedBox: [number, number, number, number];
  trackId?: string | null;
  personType?: string;
  isFriendly?: boolean;
  uniformPattern?: string;
  camoScore?: number;
  textureVar?: number;
  provenance?: string;
}

export interface SingleFrameAnalysis {
  camId: string;
  timestamp: number;
  detections: SingleFrameDetection[];
  numDetections: number;
  alertTriggered: boolean;
  alertId?: string | null;
  alertType?: string | null;
  processingTimeMs: number;
  detectorAvailable?: boolean;
  detectorError?: string | null;
  detectorModel: string;
  lowLightApplied?: boolean;
}

export interface CameraDetectionsResponse {
  camId: string;
  detections: DetectionBox[];
  fps: number;
  inferenceLatencyMs: number;
  detectorAvailable: boolean;
  detectorError?: string | null;
  lastError?: string | null;
  updatedAt: number;
}

export const api = {
  getBaseUrl(): string {
    return API_BASE;
  },

  // Bearer tokens never go into media URLs. The backend-issued grant is
  // short-lived, purpose-bound, and camera-scoped for the native <img>
  // element that cannot set an Authorization header.
  getStreamUrl(camId: string, mediaGrant?: string): string {
    const params = new URLSearchParams();
    if (mediaGrant) params.set('grant', mediaGrant);
    return `${API_BASE}/cameras/${encodeURIComponent(camId)}/stream${params.toString() ? `?${params.toString()}` : ''}`;
  },

  // Native browser WebSocket construction cannot set Authorization headers;
  // use the same short-lived grant pattern as camera media.
  getWsUrl(grant?: string): string {
    const wsProto = (typeof window !== 'undefined' && window.location?.protocol === 'https:') ? 'wss:' : 'ws:';
    let base: string;
    if (!API_BASE) {
      const originHost = (typeof window !== 'undefined' && window.location?.host)
        ? window.location.host
        : `${getHost()}:8000`;
      base = `${wsProto}//${originHost}/ws/alerts`;
    } else if (API_BASE.startsWith('/')) {
      const originHost = (typeof window !== 'undefined' && window.location?.host)
        ? window.location.host
        : `${getHost()}:8000`;
      base = `${wsProto}//${originHost}${API_BASE}/ws/alerts`;
    } else {
      try {
        const parsed = new URL(API_BASE);
        const targetProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
        const basePath = parsed.pathname.replace(/\/+$/, '');
        base = `${targetProto}//${parsed.host}${basePath}/ws/alerts`;
      } catch {
        throw new Error("Invalid VITE_API_BASE. Use an HTTPS API origin or / for same origin.");
      }
    }
    return grant ? `${base}?grant=${encodeURIComponent(grant)}` : base;
  },

  async issueCameraMediaGrant(camId: string, token?: string): Promise<{ grant: string; expiresIn: number }> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/api/cameras/${encodeURIComponent(camId)}/media-grant`, {
      method: 'POST',
      headers,
    });
    if (!res.ok) throw new Error(`Failed to authorize camera stream (HTTP ${res.status})`);
    return res.json();
  },

  async issueWebSocketGrant(token?: string): Promise<{ grant: string; expiresIn: number }> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/api/alerts/websocket-grant`, {
      method: 'POST',
      headers,
    });
    if (!res.ok) throw new Error(`Failed to authorize alert stream (HTTP ${res.status})`);
    return res.json();
  },

  async login(username: string, password: string): Promise<UserAuth> {
    const res = await request(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Login failed' }));
      throw new Error(err.detail || 'Invalid credentials');
    }
    const data = await res.json();
    return {
      username: data.username,
      role: data.role,
      accessToken: data.accessToken,
      siteIds: data.siteIds || data.site_ids || []
    };
  },

  async register(username: string, password: string, email?: string): Promise<UserAuth> {
    const res = await request(`${API_BASE}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, email: email?.trim() || undefined })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Registration failed' }));
      throw new Error(err.detail || 'Unable to create account');
    }
    const data = await res.json();
    return {
      username: data.username,
      role: data.role,
      accessToken: data.accessToken,
      siteIds: data.siteIds || data.site_ids || []
    };
  },

  normalizeReadiness(data: any, statusCode?: number): ReadinessResponse {
    return {
      ready: Boolean(data?.ready),
      database: Boolean(data?.database),
      modelLoaded: Boolean(data?.modelLoaded ?? data?.model_loaded),
      cameraWorkers: Number(data?.cameraWorkers ?? data?.camera_workers ?? 0),
      activeStreams: Array.isArray(data?.activeStreams)
        ? data.activeStreams
        : Array.isArray(data?.active_streams)
          ? data.active_streams
          : [],
      timestamp: data?.timestamp || new Date().toISOString(),
      statusCode
    };
  },

  async getReadiness(): Promise<ReadinessResponse> {
    const res = await request(`${API_BASE}/ready`);
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      if (!res.ok) {
        throw new Error(`Failed to fetch readiness status (HTTP ${res.status})`);
      }
      throw new Error('Readiness response was not valid JSON');
    }

    if (!data || typeof data !== 'object') {
      throw new Error('Invalid readiness payload received');
    }

    return this.normalizeReadiness(data, res.status);
  },

  normalizeMetrics(data: any): MetricsResponse {
    const telemetry = data.cameraTelemetry || data.camera_telemetry || data.workerTelemetry || data.worker_telemetry || {};
    const cameraTelemetry = Object.fromEntries(Object.entries(telemetry).map(([cameraId, item]: [string, any]) => [cameraId, {
      ...item,
      fps: Number(item.fps ?? 0),
      inferenceLatencyMs: Number(item.inferenceLatencyMs ?? item.inference_latency_ms ?? 0),
      processedFrames: Number(item.processedFrames ?? item.processed_frames ?? 0),
      queue: item.queue || {},
      lastError: item.lastError ?? item.last_error ?? null,
      detectorError: item.detectorError ?? item.detector_error ?? null,
      detections: Array.isArray(item.detections) ? item.detections : undefined
    }]));
    return {
      ...data,
      cameraTelemetry,
      totalAlerts: Number(data.totalAlerts ?? data.total_alerts ?? 0),
      activeWsClients: Number(data.activeWsClients ?? data.active_ws_clients ?? 0),
      cameraWorkers: Number(data.cameraWorkers ?? data.camera_workers ?? 0),
      modelRegistry: data.modelRegistry || data.model_registry || {}
    };
  },

  async getMetrics(token?: string): Promise<MetricsResponse> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/metrics`, { headers });
    if (!res.ok) throw new Error('Failed to fetch live metrics');
    const data = await res.json();
    return this.normalizeMetrics(data);
  },

  async getCameras(token?: string): Promise<Camera[]> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/cameras`, { headers });
    if (!res.ok) throw new Error('Failed to fetch cameras');
    const items = await res.json();
    return items.map((c: any) => ({
      ...c,
      rtspUrl: c.rtspUrl || c.rtsp_url || '',
      sourceType: c.sourceType || c.source_type,
      supportsWebcam: c.supportsWebcam ?? c.supports_webcam,
      activeModelVersion: c.activeModelVersion || c.active_model_version || undefined,
      activeRuleVersion: c.activeRuleVersion || c.active_rule_version || undefined,
      siteId: c.siteId || c.site_id || undefined
    }));
  },

  async createCamera(cameraData: Partial<Camera> & { name: string; rtspUrl?: string }, token?: string): Promise<Camera> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const payload = {
      id: cameraData.id || `cam-${Date.now()}`,
      site_id: cameraData.siteId || 'site-alpha',
      name: cameraData.name,
      location: cameraData.location || 'Perimeter Sector — RTSP Ingest',
      online: cameraData.online ?? true,
      priority: cameraData.priority || 'Medium',
      fps: cameraData.fps || 25,
      night: cameraData.night || false,
      scene: cameraData.scene || 'fence',
      geo: cameraData.geo || '',
      anchor: cameraData.anchor || { left: 44, top: 46, w: 9, h: 26 },
      rtsp_url: cameraData.rtspUrl || '',
      source_type: 'rtsp',
      supports_webcam: false
    };

    const res = await request(`${API_BASE}/cameras`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(formatErrorDetail(errData, 'Failed to register RTSP camera'));
    }
    const c = await res.json();
    return {
      ...c,
      rtspUrl: c.rtspUrl || c.rtsp_url || '',
      sourceType: c.sourceType || c.source_type,
      supportsWebcam: c.supportsWebcam ?? c.supports_webcam,
      activeModelVersion: c.activeModelVersion || c.active_model_version || undefined,
      activeRuleVersion: c.activeRuleVersion || c.active_rule_version || undefined,
      siteId: c.siteId || c.site_id
    };
  },

  async testCameraOnboarding(
    siteId: string,
    cameraData: { id?: string; name: string; rtspUrl: string; location?: string; priority?: string },
    token?: string
  ): Promise<{
    status: string;
    reachability: boolean;
    detectedResolution: string;
    measuredFps: number;
    codec: string;
    readyForActivation: boolean;
  }> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/api/sites/${encodeURIComponent(siteId)}/cameras/onboard-test`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: cameraData.id || `probe-${Date.now()}`,
        site_id: siteId,
        name: cameraData.name || 'RTSP Probe',
        location: cameraData.location || 'Sector Probe',
        priority: cameraData.priority || 'High',
        rtsp_url: cameraData.rtspUrl,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(formatErrorDetail(data, `Probe failed (HTTP ${res.status})`));
    }
    return {
      status: String(data?.status || 'passed'),
      reachability: Boolean(data?.reachability),
      detectedResolution: String(data?.detected_resolution || data?.detectedResolution || 'Unknown'),
      measuredFps: Number(data?.measured_fps ?? data?.measuredFps ?? 0),
      codec: String(data?.codec || 'Unknown'),
      readyForActivation: Boolean(data?.ready_for_activation ?? data?.readyForActivation),
    };
  },

  async deleteCamera(camId: string, token?: string): Promise<void> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/cameras/${camId}`, {
      method: 'DELETE',
      headers
    });
    if (!res.ok) throw new Error('Failed to delete camera');
  },

  async toggleCamera(camId: string, token?: string): Promise<Camera> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/cameras/${camId}/toggle`, {
      method: 'PATCH',
      headers
    });
    if (!res.ok) throw new Error('Failed to toggle camera (requires Admin)');
    const c = await res.json();
    return {
      ...c,
      rtspUrl: c.rtspUrl || c.rtsp_url || '',
      sourceType: c.sourceType || c.source_type,
      supportsWebcam: c.supportsWebcam ?? c.supports_webcam,
      activeModelVersion: c.activeModelVersion || c.active_model_version || undefined,
      activeRuleVersion: c.activeRuleVersion || c.active_rule_version || undefined,
      siteId: c.siteId || c.site_id
    };
  },

  async toggleNight(camId: string, token?: string): Promise<Camera> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/cameras/${camId}/night`, {
      method: 'PATCH',
      headers
    });
    if (!res.ok) throw new Error('Failed to toggle night mode');
    const c = await res.json();
    return {
      ...c,
      rtspUrl: c.rtspUrl || c.rtsp_url || '',
      sourceType: c.sourceType || c.source_type,
      supportsWebcam: c.supportsWebcam ?? c.supports_webcam,
      activeModelVersion: c.activeModelVersion || c.active_model_version || undefined,
      activeRuleVersion: c.activeRuleVersion || c.active_rule_version || undefined,
      siteId: c.siteId || c.site_id
    };
  },

  async getAlerts(
    filters?: {
      type?: string;
      sev?: string;
      camId?: string;
      reviewed?: boolean;
      state?: AlertState;
      provenance?: string;
    },
    token?: string
  ): Promise<Alert[]> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const params = new URLSearchParams();
    params.set('include_snapshots', 'false');
    if (filters?.type) params.append('type', filters.type);
    if (filters?.sev) params.append('sev', filters.sev);
    if (filters?.camId) params.append('camId', filters.camId);
    if (filters?.reviewed !== undefined) params.append('reviewed', String(filters.reviewed));
    if (filters?.state) params.append('state', filters.state);
    if (filters?.provenance) params.append('provenance', filters.provenance);

    const url = `${API_BASE}/alerts${params.toString() ? '?' + params.toString() : ''}`;
    const res = await request(url, { headers });
    if (!res.ok) throw new Error('Failed to fetch alerts');
    const items = await res.json();
    return items.map((a: any) => ({
      ...a,
      ts: parseUtcTimestamp(a.ts)
    }));
  },

  async createAlert(alert: Partial<Alert>, token?: string): Promise<Alert> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const payload = {
      type: alert.type,
      camId: alert.camId,
      camName: alert.camName,
      location: alert.location,
      siteId: alert.siteId,
      detail: alert.detail,
      confidence: alert.confidence,
      trackId: alert.trackId,
      snapshot: alert.snapshot,
      sev: alert.sev,
      provenance: alert.provenance || 'detector',
      ruleId: alert.ruleId
    };

    const res = await request(`${API_BASE}/alerts`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(formatErrorDetail(errData, `Failed to save alert (${res.status})`));
    }
    const saved = await res.json();
    return {
      ...saved,
      ts: parseUtcTimestamp(saved.ts)
    };
  },

  async updateAlert(
    alertId: string,
    patch: {
      state?: AlertState;
      reviewed?: boolean;
      assignedTo?: string;
      resolutionNote?: string;
    },
    token?: string
  ): Promise<Alert> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await request(`${API_BASE}/alerts/${alertId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch)
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(formatErrorDetail(errData, `HTTP ${res.status}`));
    }
    const item = await res.json();
    return {
      ...item,
      ts: parseUtcTimestamp(item.ts)
    };
  },

  async markReviewed(alertId: string, token?: string): Promise<Alert> {
    return this.updateAlert(alertId, { reviewed: true, state: 'acknowledged' }, token);
  },

  async recordDisposition(
    alertId: string,
    payload: {
      newState: AlertState;
      reasonCode: string;
      notes?: string;
      escalationTarget?: string;
    },
    token?: string
  ): Promise<Alert> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await request(`${API_BASE}/api/alerts/${alertId}/disposition`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        new_state: payload.newState,
        reason_code: payload.reasonCode,
        notes: payload.notes,
        escalation_target: payload.escalationTarget
      })
    });
    if (!res.ok) throw new Error('Failed to record alert disposition');
    const item = await res.json();
    return { ...item, ts: parseUtcTimestamp(item.ts) };
  },

  async escalateAlert(
    alertId: string,
    payload: {
      escalationTarget: string;
      deadlineMinutes?: number;
      notes?: string;
    },
    token?: string
  ): Promise<any> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await request(`${API_BASE}/api/alerts/${alertId}/escalate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        escalation_target: payload.escalationTarget,
        deadline_minutes: payload.deadlineMinutes || 5,
        notes: payload.notes
      })
    });
    if (!res.ok) throw new Error('Failed to escalate alert');
    return res.json();
  },

  async getEscalations(siteId: string = 'site-alpha', token?: string): Promise<any[]> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await request(`${API_BASE}/api/alerts/escalations?site_id=${siteId}`, { headers });
    if (!res.ok) throw new Error('Failed to fetch escalations');
    return res.json();
  },

  async bulkDisposition(
    payload: {
      alertIds: string[];
      newState: AlertState;
      reasonCode?: string;
      notes?: string;
    },
    token?: string
  ): Promise<any> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await request(`${API_BASE}/api/alerts/bulk-disposition`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        alert_ids: payload.alertIds,
        new_state: payload.newState,
        reason_code: payload.reasonCode || 'bulk_operator_action',
        notes: payload.notes
      })
    });
    if (!res.ok) throw new Error('Failed to perform bulk disposition');
    return res.json();
  },

  async silenceSiren(token?: string): Promise<any> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await request(`${API_BASE}/api/alerts/siren/silence`, {
      method: 'POST',
      headers
    });
    if (!res.ok) throw new Error('Failed to silence siren');
    return res.json();
  },

  async getEvidence(alertId: string, token?: string): Promise<{
    alertId: string;
    siteId?: string;
    cameraId?: string | null;
    capturedAt?: string;
    contentHash?: string | null;
    hasSnapshot: boolean;
    snapshot?: string;
  }> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/alerts/${encodeURIComponent(alertId)}/evidence`, { headers });
    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(formatErrorDetail(errData, 'Failed to fetch alert evidence'));
    }
    const data = await res.json();
    return {
      alertId: String(data?.alertId ?? data?.alert_id ?? alertId),
      siteId: data?.siteId ?? data?.site_id,
      cameraId: data?.cameraId ?? data?.camera_id ?? null,
      capturedAt: data?.capturedAt ?? data?.captured_at,
      contentHash: data?.contentHash ?? data?.content_hash ?? null,
      hasSnapshot: Boolean(data?.hasSnapshot ?? data?.has_snapshot ?? Boolean(data?.snapshot)),
      snapshot: data?.snapshot ?? undefined,
    };
  },

  async downloadAlertsCsv(token?: string): Promise<void> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/alerts/export.csv`, { headers });
    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(formatErrorDetail(errData, 'CSV Export requires Supervisor role'));
    }
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ibvap_alerts_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  },

  normalizeFenceRule(data: any): FenceRule {
    return {
      id: String(data?.id ?? ''),
      cameraId: String(data?.cameraId ?? data?.camera_id ?? ''),
      name: String(data?.name ?? 'Perimeter Rule'),
      ruleType: (data?.ruleType ?? data?.rule_type ?? 'tripwire') as FenceRule['ruleType'],
      direction: (data?.direction ?? 'bidirectional') as FenceRule['direction'],
      coordinates: Array.isArray(data?.coordinates) ? data.coordinates : [],
      targetClasses: Array.isArray(data?.targetClasses ?? data?.target_classes)
        ? (data?.targetClasses ?? data?.target_classes)
        : ['person'],
      severity: (data?.severity ?? 'high') as FenceRule['severity'],
      enabled: Boolean(data?.enabled ?? true),
      cooldownSeconds: Number(data?.cooldownSeconds ?? data?.cooldown_seconds ?? 30),
      createdAt: data?.createdAt ?? data?.created_at,
      updatedAt: data?.updatedAt ?? data?.updated_at,
    };
  },

  async getFenceRules(camId?: string, token?: string): Promise<FenceRule[]> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const url = camId ? `${API_BASE}/fence-rules?camId=${encodeURIComponent(camId)}` : `${API_BASE}/fence-rules`;
    const res = await request(url, { headers });
    if (!res.ok) throw new Error('Failed to fetch virtual fence rules');
    const data = await res.json();
    return Array.isArray(data) ? data.map((item: any) => this.normalizeFenceRule(item)) : [];
  },

  async createFenceRule(rule: Partial<FenceRule>, token?: string): Promise<FenceRule> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/fence-rules`, {
      method: 'POST',
      headers,
      body: JSON.stringify(rule)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(formatErrorDetail(err, 'Failed to create fence rule (requires Supervisor)'));
    }
    return this.normalizeFenceRule(await res.json());
  },

  async toggleFenceRule(ruleId: string, token?: string): Promise<FenceRule> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/fence-rules/${encodeURIComponent(ruleId)}/toggle`, {
      method: 'PATCH',
      headers
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(formatErrorDetail(err, 'Failed to update fence rule (requires Supervisor)'));
    }
    return this.normalizeFenceRule(await res.json());
  },

  normalizeWatchlistEntry(data: any): WatchlistEntry {
    return {
      id: String(data?.id ?? data?.entryId ?? data?.entry_id ?? ''),
      name: String(data?.name ?? data?.label ?? ''),
      description: data?.description ?? null,
      photoUrl: data?.photoUrl ?? data?.photo_url ?? data?.photo ?? data?.imageUrl ?? data?.image_url ?? null,
      active: Boolean(data?.active ?? data?.isActive ?? data?.is_active ?? true),
      referenceOnly: Boolean(
        data?.referenceOnly
        ?? data?.reference_only
        ?? (data?.matcherMode ?? data?.matcher_mode ?? 'reference_only') === 'reference_only'
      ),
      matcherMode: data?.matcherMode ?? data?.matcher_mode ?? 'reference_only',
      matcherNotice: data?.matcherNotice ?? data?.matcher_notice ?? null,
      sha256: data?.sha256 ?? data?.referenceSha256 ?? data?.reference_sha256 ?? null,
      fingerprint: data?.fingerprint ?? data?.referenceFingerprint ?? data?.reference_fingerprint ?? null,
      faceCount: Number(data?.faceCount ?? data?.face_count ?? 0),
      createdAt: data?.createdAt ?? data?.created_at ?? null,
      updatedAt: data?.updatedAt ?? data?.updated_at ?? null,
    };
  },

  normalizeWatchlistResponse(data: any): WatchlistResponse {
    const rawEntries = Array.isArray(data)
      ? data
      : data?.entries ?? data?.items ?? data?.watchlist ?? data?.records ?? [];
    const entries = Array.isArray(rawEntries)
      ? rawEntries.map((entry: any) => this.normalizeWatchlistEntry(entry))
      : [];
    const referenceOnly = Boolean(
      data?.referenceOnly
      ?? data?.reference_only
      ?? entries.some(entry => entry.referenceOnly)
    );
    return {
      entries,
      referenceOnly,
      message: data?.message ?? data?.detail ?? null,
    };
  },

  async getWatchlist(siteId = 'site-alpha', token?: string, includePhotos = false): Promise<WatchlistResponse> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}${WATCHLIST_API_PATH}/${encodeURIComponent(siteId)}/watchlist?include_photos=${includePhotos}`, { headers });
    if (!res.ok) throw new Error(`Failed to fetch watchlist (HTTP ${res.status})`);
    return this.normalizeWatchlistResponse(await res.json());
  },

  async addWatchlistEntry(payload: WatchlistCreatePayload, siteId = 'site-alpha', token?: string): Promise<WatchlistEntry> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const formData = new FormData();
    formData.append('file', payload.photo);
    formData.append('name', payload.name);
    if (payload.description?.trim()) formData.append('description', payload.description.trim());

    const res = await request(`${API_BASE}${WATCHLIST_API_PATH}/${encodeURIComponent(siteId)}/watchlist`, {
      method: 'POST',
      headers,
      body: formData,
    });
    if (!res.ok) {
      const error = await res.json().catch(() => null);
      throw new Error(formatErrorDetail(error, 'Failed to add watchlist entry'));
    }
    const data = await res.json();
    const normalized = this.normalizeWatchlistResponse(data);
    return normalized.entries[0] || this.normalizeWatchlistEntry(data?.entry ?? data);
  },

  async deactivateWatchlistEntry(entryId: string, siteId = 'site-alpha', token?: string): Promise<WatchlistEntry> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}${WATCHLIST_API_PATH}/${encodeURIComponent(siteId)}/watchlist/${encodeURIComponent(entryId)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ active: false }),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => null);
      throw new Error(formatErrorDetail(error, 'Failed to deactivate watchlist entry'));
    }
    return this.normalizeWatchlistEntry(await res.json());
  },

  async getWatchlistStatus(
    siteId = 'site-alpha',
    token?: string
  ): Promise<{ siteId: string; matcherAvailable: boolean; matcherMode: string }> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}${WATCHLIST_API_PATH}/${encodeURIComponent(siteId)}/watchlist/status`, { headers });
    if (!res.ok) return { siteId, matcherAvailable: false, matcherMode: 'reference_only' };
    return res.json();
  },

  async matchWatchlistFrame(
    file: File,
    siteId = 'site-alpha',
    token?: string
  ): Promise<{
    matcherAvailable: boolean;
    matcherMode: string;
    facesDetected: number;
    matches: Array<{
      entryId: string;
      label: string;
      similarity: number;
      confidence: number;
      normalizedBox: [number, number, number, number];
    }>;
  }> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const formData = new FormData();
    formData.append('file', file);
    const res = await request(
      `${API_BASE}${WATCHLIST_API_PATH}/${encodeURIComponent(siteId)}/watchlist/match`,
      {
        method: 'POST',
        headers,
        body: formData,
      },
      25000
    );
    if (!res.ok) {
      throw new Error(`Watchlist match failed (HTTP ${res.status})`);
    }
    return res.json();
  },

  // Short aliases keep the client vocabulary convenient for callers while the
  // explicit Entry names document that these operations target one record.
  async createWatchlistEntry(payload: WatchlistCreatePayload, siteId = 'site-alpha', token?: string): Promise<WatchlistEntry> {
    return this.addWatchlistEntry(payload, siteId, token);
  },

  async deactivateWatchlist(entryId: string, siteId = 'site-alpha', token?: string): Promise<WatchlistEntry> {
    return this.deactivateWatchlistEntry(entryId, siteId, token);
  },

  normalizeFeatureFlag(data: any): FeatureFlag {
    return {
      key: String(data?.key ?? ''),
      label: String(data?.label ?? data?.key ?? ''),
      description: String(data?.description ?? ''),
      enabled: Boolean(data?.enabled),
      defaultEnabled: Boolean(data?.defaultEnabled ?? data?.default_enabled),
      persisted: Boolean(data?.persisted),
      updatedBy: data?.updatedBy ?? data?.updated_by ?? null,
      updatedAt: data?.updatedAt ?? data?.updated_at ?? null,
    };
  },

  async getFeatureFlags(siteId = 'site-alpha', token?: string): Promise<FeatureFlag[]> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}${WATCHLIST_API_PATH}/${encodeURIComponent(siteId)}/feature-flags`, { headers });
    if (!res.ok) throw new Error(`Failed to fetch feature controls (HTTP ${res.status})`);
    const data = await res.json();
    return Array.isArray(data) ? data.map((item: any) => this.normalizeFeatureFlag(item)) : [];
  },

  async updateFeatureFlag(key: string, enabled: boolean, siteId = 'site-alpha', token?: string): Promise<FeatureFlag> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}${WATCHLIST_API_PATH}/${encodeURIComponent(siteId)}/feature-flags/${encodeURIComponent(key)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ enabled }),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ detail: 'Failed to update feature control' }));
      throw new Error(error.detail || error.message || 'Failed to update feature control');
    }
    return this.normalizeFeatureFlag(await res.json());
  },

  async deleteFenceRule(ruleId: string, token?: string): Promise<void> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/fence-rules/${ruleId}`, {
      method: 'DELETE',
      headers
    });
    if (!res.ok) throw new Error('Failed to delete fence rule');
  },

  async verifyLedger(token?: string): Promise<LedgerVerifyResponse> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/ledger/verify`, { headers });
    if (!res.ok) throw new Error('Failed to verify ledger integrity');
    return res.json();
  },

  async getAuditLog(token?: string): Promise<AuditLogEntry[]> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/audit-log`, { headers });
    if (!res.ok) throw new Error('Failed to fetch audit log (requires Supervisor)');
    return res.json();
  },

  getSingleFrameUrl(camId: string, _token?: string): string {
    const params = new URLSearchParams();
    params.set('t', Date.now().toString());
    return `${API_BASE}/cameras/${encodeURIComponent(camId)}/frame?${params.toString()}`;
  },

  getGrantedFrameUrl(camId: string, mediaGrant?: string): string {
    const params = new URLSearchParams();
    params.set('t', Date.now().toString());
    if (mediaGrant) params.set('grant', mediaGrant);
    return `${API_BASE}/cameras/${encodeURIComponent(camId)}/frame?${params.toString()}`;
  },

  async stepFrame(camId: string, token?: string): Promise<{ camId: string; frameIndex: number; hasDetections: boolean; detectionsCount: number }> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/cameras/${camId}/step-frame`, {
      method: 'POST',
      headers
    });
    if (!res.ok) throw new Error('Failed to step frame');
    return res.json();
  },

  async getCameraDetections(camId: string, token?: string): Promise<CameraDetectionsResponse> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(
      `${API_BASE}/api/cameras/${encodeURIComponent(camId)}/detections`,
      { headers },
      10000
    );
    if (!res.ok) throw new Error('Failed to fetch camera detections');
    return res.json();
  },

  async processSingleFrame(camId: string, file?: File, token?: string, lowLight?: boolean, analysisOnly = false): Promise<SingleFrameAnalysis> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    let body: any = undefined;
    if (file) {
      const formData = new FormData();
      formData.append('file', file);
      body = formData;
    }

    const params = new URLSearchParams();
    if (typeof lowLight === 'boolean') params.set('low_light', String(lowLight));
    if (analysisOnly) params.set('analysis_only', 'true');
    const qs = params.size ? `?${params}` : '';
    const res = await request(`${API_BASE}/cameras/${camId}/process-frame${qs}`, {
      method: 'POST',
      headers,
      body
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(formatErrorDetail(err, 'Single frame processing failed'));
    }
    return res.json();
  },

  async getAlertRecommendation(alertId: string, token?: string): Promise<TacticalRecommendation> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/api/alerts/${alertId}/recommendation`, { headers });
    if (!res.ok) throw new Error('Failed to fetch tactical recommendation');
    return res.json();
  },

  async reviewRecommendation(recId: string, status: string, notes?: string, token?: string): Promise<TacticalRecommendation> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/api/recommendations/${recId}/review`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ status, reviewNotes: notes })
    });
    if (!res.ok) throw new Error('Failed to review tactical recommendation (requires Supervisor)');
    return res.json();
  },

  async getC2Deliveries(token?: string): Promise<any> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/api/c2/deliveries`, { headers });
    if (!res.ok) throw new Error('Failed to fetch C2 deliveries');
    return res.json();
  },

  async retryC2Delivery(deliveryId: string, token?: string): Promise<any> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await request(`${API_BASE}/api/c2/deliveries/${deliveryId}/retry`, {
      method: 'POST',
      headers
    });
    if (!res.ok) throw new Error('Failed to retry C2 delivery (requires Admin)');
    return res.json();
  }
};
