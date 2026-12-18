import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { api, SingleFrameAnalysis } from '../../services/api';
import { soundService } from '../../services/soundService';
import { isWebcamCapable } from '../../utils/camera';
import { getPrimaryTripwireY } from '../../utils/fenceRules';
import { Camera, DetectionBox, FenceRule } from '../../types';

interface LiveCameraStageProps {
  tileCam: Camera;
  boxes: DetectionBox[];
  camFenceState: 'clear' | 'near_warning' | 'breach';
  fenceRules: FenceRule[];
  isSelected: boolean;
  isTileWebcam: boolean;
  camStream: MediaStream | null;
  camVideoUrl?: string;
  streamUrl: string;
  hasCamStream: boolean;
  isHardwareWebcam: boolean;
  webcamError: string | null;
  timeStamp: string;
  compact?: boolean;
  watchlistCount?: number;
  frozenFrameUrl?: string | null;
  analysisBoxes?: DetectionBox[];
  analysisResult?: SingleFrameAnalysis | null;
  isProcessing?: boolean;
  isInspectionMinimized?: boolean;
  stepInfo?: string | null;
  onToggleInspectionDetails?: () => void;
  onResumeLive?: () => void;
  onStartWebcam: () => void;
  onRegisterElement: (camId: string, el: HTMLVideoElement | HTMLImageElement | null) => void;
  primaryVideoRef?: React.RefObject<HTMLVideoElement>;
  primaryActiveStreamRef?: React.MutableRefObject<HTMLImageElement | HTMLVideoElement | null>;
  onSelect?: () => void;
  onFocusSingle?: () => void;
  onToggleNight?: () => void;
}

const LiveCameraStage: React.FC<LiveCameraStageProps> = ({
  tileCam,
  boxes,
  camFenceState,
  fenceRules,
  isSelected,
  isTileWebcam,
  camStream,
  camVideoUrl,
  streamUrl,
  hasCamStream,
  isHardwareWebcam,
  webcamError,
  timeStamp,
  compact = false,
  watchlistCount = 0,
  frozenFrameUrl,
  analysisBoxes = [],
  analysisResult,
  isProcessing = false,
  isInspectionMinimized = false,
  stepInfo,
  onToggleInspectionDetails,
  onResumeLive,
  onStartWebcam,
  onRegisterElement,
  primaryVideoRef,
  primaryActiveStreamRef,
  onSelect,
  onFocusSingle,
  onToggleNight
}) => {
  const [streamFailed, setStreamFailed] = useState(false);

  useEffect(() => {
    setStreamFailed(false);
  }, [streamUrl, tileCam.id, tileCam.online]);

  const camRules = fenceRules.filter(
    r => r.cameraId === tileCam.id && r.enabled && (r.ruleType === 'polygon_zone' || r.ruleType === 'loiter_zone') && r.coordinates.length >= 3
  );
  const tripwireRules = fenceRules.filter(
    r => r.cameraId === tileCam.id && r.enabled && r.ruleType === 'tripwire' && r.coordinates.length >= 2
  );
  const hasDiagonalTripwire = tripwireRules.some(
    r => Math.abs(Number(r.coordinates[0][1]) - Number(r.coordinates[1][1])) > 2
  );
  const enabledRulesCount = fenceRules.filter(r => r.cameraId === tileCam.id && r.enabled).length;

  return (
    <div
      onClick={onSelect}
      onDoubleClick={onFocusSingle}
      className={`relative bg-black overflow-hidden select-none ${
        compact
          ? `aspect-video rounded-[10px] border transition-all cursor-pointer ${
              camFenceState === 'breach'
                ? 'border-rose-500 ring-2 ring-rose-500/70'
                : isSelected
                ? 'border-primary ring-2 ring-primary/60'
                : 'border-border-strong hover:border-primary/70'
            }`
          : 'flex-1 min-h-0'
      } ${tileCam.night ? 'radial-night' : ''}`}
    >
      {/* Frozen Frame / Uploaded Image View (Single Focus Mode) */}
      {!compact && frozenFrameUrl && (
        <div className="absolute inset-0 z-10 bg-black flex items-center justify-center overflow-hidden">
          <div className="relative max-w-full max-h-full inline-flex items-center justify-center">
            <img
              src={frozenFrameUrl}
              alt="Frozen Frame"
              className="max-w-full max-h-full object-contain block select-none pointer-events-none"
            />
            {analysisBoxes.map((b, i) => (
              <div
                key={i}
                className={`dbox ${b.watch ? 'threat' : ''}`}
                style={{
                  left: `${b.left}%`,
                  top: `${b.top}%`,
                  width: `${b.w}%`,
                  height: `${b.h}%`,
                  zIndex: 15
                }}
              >
                <div className="dbox-tag">{b.label}</div>
              </div>
            ))}
          </div>

          {/* Clean Minimal Freeze Notification Pill */}
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 max-w-[92%]">
            <div className="flex items-center gap-2 bg-black/85 border border-amber-500/40 rounded-full px-3 py-1 text-xs text-amber-300 font-mono shadow-xl backdrop-blur-md">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              <span className="font-bold">{isProcessing ? 'ANALYZING...' : 'FRAME FROZEN'}</span>
              {analysisResult && (
                <span className="text-[10px] text-emerald-300 border-l border-white/20 pl-2">
                  {analysisResult.detectorModel} · {analysisResult.numDetections} obj · {analysisResult.processingTimeMs}ms{analysisResult.lowLightApplied ? ' · CLAHE' : ''}
                </span>
              )}
              {onToggleInspectionDetails && (
                <button
                  onClick={onToggleInspectionDetails}
                  className="text-slate-300 hover:text-white px-1 text-[11px] cursor-pointer"
                  title={isInspectionMinimized ? 'Show detection details' : 'Hide details'}
                >
                  <i className={`ti ${isInspectionMinimized ? 'ti-chevron-down' : 'ti-chevron-up'}`} />
                </button>
              )}
              {onResumeLive && (
                <button
                  onClick={onResumeLive}
                  className="bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 px-2 py-0.5 rounded-full text-[11px] border border-amber-400/40 transition-colors cursor-pointer"
                >
                  Resume Live
                </button>
              )}
            </div>

            {!isInspectionMinimized && (stepInfo || analysisResult?.alertTriggered) && (
              <div className="flex items-center gap-2 bg-black/80 border border-white/15 rounded-lg px-3 py-1 text-[11px] font-mono text-slate-200 shadow-lg backdrop-blur-md">
                {stepInfo && <span>{stepInfo}</span>}
                {analysisResult?.alertTriggered && (
                  <span className="px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-300 border border-rose-500/40 font-bold">
                    RULE TRIGGERED{analysisResult.alertType ? ` (${analysisResult.alertType.toUpperCase()})` : ''}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Hardware Webcam / Local MediaStream Video */}
      {tileCam.online && isTileWebcam && !camVideoUrl && (
        <video
          ref={el => {
            onRegisterElement(tileCam.id, el);
            if (isSelected && primaryVideoRef) (primaryVideoRef as any).current = el;
            if (isSelected && primaryActiveStreamRef) (primaryActiveStreamRef as any).current = el;
            if (el && camStream && el.srcObject !== camStream) {
              el.srcObject = camStream;
              el.play().catch(() => {});
            }
          }}
          onLoadedMetadata={e => {
            (e.target as HTMLVideoElement).play().catch(() => {});
          }}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 w-full h-full object-cover z-0"
        />
      )}

      {/* Local Video File Stream */}
      {tileCam.online && camVideoUrl && (
        <video
          ref={el => {
            onRegisterElement(tileCam.id, el);
            if (isSelected && primaryActiveStreamRef) (primaryActiveStreamRef as any).current = el;
          }}
          src={camVideoUrl}
          autoPlay
          loop
          playsInline
          muted
          className="absolute inset-0 w-full h-full object-cover z-0"
        />
      )}

      {/* Hardware Webcam Activation Prompt */}
      {tileCam.online && isTileWebcam && !camVideoUrl && !hasCamStream && (compact || !frozenFrameUrl) && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/65 backdrop-blur-sm p-4 text-center select-none">
          <div className={`${compact ? 'w-10 h-10 text-xl mb-2' : 'w-16 h-16 text-3xl mb-3'} rounded-2xl bg-teal-500/15 border border-teal-500/40 text-teal-300 flex items-center justify-center shadow-[0_0_24px_rgba(20,184,166,0.25)]`}>
            <i className="ti ti-camera" />
          </div>
          {!compact && (
            <h3 className="text-base md:text-lg font-bold text-white mb-4 font-display tracking-wide">
              Enable Laptop Camera Feed
            </h3>
          )}
          <button
            onClick={e => {
              e.stopPropagation();
              onStartWebcam();
            }}
            className={`${compact ? 'px-3 py-1.5 text-xs' : 'px-5 py-2.5 text-xs md:text-sm'} rounded-xl brand-button font-bold flex items-center gap-2 shadow-lg shadow-teal-500/30 transition-all transform hover:scale-[1.03] active:scale-95 cursor-pointer`}
          >
            <i className="ti ti-camera text-base" />
            <span>Start Laptop Camera</span>
          </button>
          {webcamError && !compact && (
            <div className="mt-3 text-[11px] text-amber-300 bg-amber-950/70 border border-amber-500/40 px-3 py-1.5 rounded-lg max-w-sm">
              <i className="ti ti-alert-triangle" aria-hidden="true" /> {webcamError}
            </div>
          )}
        </div>
      )}

      {/* Live MJPEG Stream for RTSP / Fixture feeds from FastAPI Backend */}
      {tileCam.online && !isTileWebcam && !camVideoUrl && (
        <>
          {streamUrl && !streamFailed && (
            <img
              ref={el => {
                onRegisterElement(tileCam.id, el);
                if (isSelected && primaryActiveStreamRef) (primaryActiveStreamRef as any).current = el;
              }}
              crossOrigin="anonymous"
              src={streamUrl}
              alt={tileCam.name}
              className="absolute inset-0 w-full h-full object-cover z-0"
              onLoad={() => setStreamFailed(false)}
              onError={() => setStreamFailed(true)}
            />
          )}
          {(!streamUrl || streamFailed) && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/80 text-sm text-white">
                {streamFailed ? (
                  <button className="rounded-lg border px-3 py-2" onClick={e => {
                    e.stopPropagation();
                    setStreamFailed(false);
                  }}>Stream unavailable - Retry</button>
                ) : 'Waiting for stream authorization'}
              </div>
            )}
        </>
      )}

      {/* Offline Screen */}
      {!tileCam.online && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#101313]">
          <i className={`ti ti-video-off ${compact ? 'text-2xl' : 'text-4xl'} text-slate-600`} />
          <div className="text-xs text-rose-500 font-bold">Camera Offline</div>
          {!compact && <div className="text-[11px] text-slate-500">Stream disconnected (Network Failure)</div>}
        </div>
      )}

      {/* Subtle Vignette & Scanlines */}
      <div className="cv-vignette absolute inset-0 z-[1] pointer-events-none" />
      <div className="scanlines absolute inset-0 z-[2] pointer-events-none opacity-40" />

      {/* Configurable Polygon / Loiter Zone & Tripwire Overlay */}
      {tileCam.online && (camRules.length > 0 || tripwireRules.length > 0) && (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none z-[2]">
          {camRules.map(r => (
            <polygon
              key={r.id}
              points={r.coordinates.map(pt => `${pt[0]},${pt[1]}`).join(' ')}
              fill={camFenceState === 'breach' ? 'rgba(244,63,94,0.14)' : camFenceState === 'near_warning' ? 'rgba(245,158,11,0.14)' : 'rgba(16,185,129,0.08)'}
              stroke={camFenceState === 'breach' ? 'rgba(244,63,94,0.85)' : camFenceState === 'near_warning' ? 'rgba(245,158,11,0.85)' : (r.severity === 'high' ? 'rgba(244,63,94,0.75)' : 'rgba(245,158,11,0.75)')}
              strokeWidth="0.6"
              strokeDasharray="2 1.5"
            />
          ))}
          {tripwireRules.map(r => {
            const strokeColor = camFenceState === 'breach'
              ? 'rgba(244,63,94,0.95)'
              : camFenceState === 'near_warning'
              ? 'rgba(245,158,11,0.95)'
              : 'rgba(16,185,129,0.85)';
            return (
              <g key={r.id}>
                <line
                  x1={r.coordinates[0][0]}
                  y1={r.coordinates[0][1]}
                  x2={r.coordinates[1][0]}
                  y2={r.coordinates[1][1]}
                  stroke={strokeColor}
                  strokeWidth="0.8"
                  strokeDasharray={camFenceState === 'breach' ? undefined : '2 1'}
                />
                <circle cx={r.coordinates[0][0]} cy={r.coordinates[0][1]} r="1.1" fill={strokeColor} />
                <circle cx={r.coordinates[1][0]} cy={r.coordinates[1][1]} r="1.1" fill={strokeColor} />
              </g>
            );
          })}
        </svg>
      )}

      {/* Virtual Fence Line / Perimeter Status Badge (shown when fence rules are configured or a threat is active) */}
      {tileCam.online && (enabledRulesCount > 0 || camFenceState !== 'clear') && (
        hasDiagonalTripwire ? (
          <span className={`absolute right-2.5 bottom-9 z-[4] pointer-events-none font-mono ${compact ? 'text-[8px] px-1.5 py-0.5' : 'text-[9px] px-2 py-0.5'} font-bold tracking-wider rounded ${
            camFenceState === 'breach'
              ? 'bg-rose-950/90 text-rose-400 border border-rose-500/40 animate-pulse'
              : (camFenceState === 'near_warning'
                  ? 'bg-amber-950/80 text-amber-300 border border-amber-400/50'
                  : 'bg-emerald-950/80 text-emerald-400 border border-emerald-500/40')
          }`}>
            {camFenceState === 'breach'
              ? 'BREACH DETECTED'
              : (camFenceState === 'near_warning'
                  ? 'BUFFER ZONE'
                  : `NO ACTIVE BREACH${!compact && enabledRulesCount > 0 ? ` · ${enabledRulesCount} RULE(S)` : ''}`)}
          </span>
        ) : (
        <div
          className={`fence-line ${camFenceState === 'breach' ? 'breach' : (camFenceState === 'near_warning' ? 'warning' : 'clear')}`}
          style={{ top: `${getPrimaryTripwireY(fenceRules, tileCam.id)}%` }}
        >
          <span className={`absolute right-2.5 bottom-1 font-mono ${compact ? 'text-[8px] px-1.5 py-0.5' : 'text-[9px] px-2 py-0.5'} font-bold tracking-wider rounded ${
            camFenceState === 'breach'
              ? 'bg-rose-950/90 text-rose-400 border border-rose-500/40 animate-pulse'
              : (camFenceState === 'near_warning'
                  ? 'bg-amber-950/80 text-amber-300 border border-amber-400/50'
                  : 'bg-emerald-950/80 text-emerald-400 border border-emerald-500/40')
          }`}>
            {camFenceState === 'breach'
              ? 'BREACH DETECTED'
              : (camFenceState === 'near_warning'
                  ? 'BUFFER ZONE'
                  : `NO ACTIVE BREACH${!compact && enabledRulesCount > 0 ? ` · ${enabledRulesCount} RULE(S)` : ''}`)}
          </span>
        </div>
        )
      )}

      {/* Clean OSD Watermarks */}
      {tileCam.online && (
        <>
          <div className={`osd absolute ${compact ? 'top-2 left-2 px-2 py-0.5 text-[10.5px] max-w-[calc(100%-5.5rem)]' : 'top-3 left-3 px-2.5 py-1 text-xs max-w-[65%]'} font-mono font-semibold text-white/90 z-[5] pointer-events-none drop-shadow flex items-center gap-1.5 bg-black/55 backdrop-blur-sm rounded-md border border-white/10`}>
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              camFenceState === 'breach' ? 'bg-rose-400 animate-ping' : 'bg-emerald-400 animate-pulse'
            }`} />
            <span className="truncate">{tileCam.sourceType === 'fixture' ? '[FIXTURE] ' : camVideoUrl ? '[FILE] ' : isTileWebcam && camStream && !isHardwareWebcam && !tileCam.isLocal ? '[SIM] ' : ''}{tileCam.name}</span>
            {!compact && watchlistCount > 0 && (
              <span className="ml-1 px-1.5 py-0.2 rounded bg-rose-500/20 text-[9px] text-rose-200 border border-rose-400/30 shrink-0">
                Watchlist ({watchlistCount})
              </span>
            )}
            {compact && boxes.length > 0 && (
              <span className="ml-1 px-1.5 py-0.2 rounded bg-white/15 text-[9px] text-emerald-300 shrink-0">
                {boxes.length} obj
              </span>
            )}
          </div>

          {compact && (
            <div className="absolute top-2 right-2 z-[6] flex items-center gap-1">
              {onToggleNight && (
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    onToggleNight();
                  }}
                  title={tileCam.night ? 'Switch to Day Mode' : 'Switch to Night IR'}
                  className={`w-6 h-6 rounded-md border flex items-center justify-center text-xs transition-colors cursor-pointer ${
                    tileCam.night
                      ? 'bg-violet-600/80 text-white border-violet-400/50'
                      : 'bg-black/60 hover:bg-black/80 text-slate-200 border-white/15'
                  }`}
                >
                  <i className={`ti ${tileCam.night ? 'ti-moon-stars' : 'ti-sun'}`} aria-hidden="true" />
                </button>
              )}
              {onFocusSingle && (
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    onFocusSingle();
                  }}
                  title="Focus on this camera"
                  className="w-6 h-6 rounded-md bg-black/60 hover:bg-primary hover:text-primary-text text-white border border-white/15 flex items-center justify-center text-xs transition-colors cursor-pointer"
                >
                  <i className="ti ti-maximize" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          <div className={`osd absolute ${compact ? 'bottom-1.5 left-2 text-[9.5px]' : 'bottom-3 left-3 text-[11px]'} font-mono text-white/75 z-[5] pointer-events-none drop-shadow`}>
            {timeStamp || new Date().toLocaleTimeString()}
          </div>

          <div className={`osd absolute ${compact ? 'bottom-1.5 right-2 text-[9.5px]' : 'bottom-3 right-3 text-[11px]'} font-mono text-white/75 z-[5] pointer-events-none drop-shadow`}>
            {tileCam.geo || 'GPS LOCKED'}
          </div>
        </>
      )}

      {/* Real-time Bounding Boxes Layer */}
      {tileCam.online && (compact || !frozenFrameUrl) && boxes.map((b, i) => (
        <div
          key={i}
          className={`dbox ${b.class === 'watchlist' ? 'watchlist' : (b.friendly ? 'friendly' : (b.watch ? 'threat' : ''))}`}
          style={{
            left: `${b.left}%`,
            top: `${b.top}%`,
            width: `${b.w}%`,
            height: `${b.h}%`,
            zIndex: 3
          }}
        >
          <div className="dbox-tag">{b.label}</div>
        </div>
      ))}

      {/* Watchlist Most Wanted Floating Alert Banner */}
      {tileCam.online && (compact || !frozenFrameUrl) && boxes.some(b => b.class === 'watchlist') && (() => {
        const wlMatches = boxes.filter(b => b.class === 'watchlist');
        const names = Array.from(
          new Set(
            wlMatches.map(b =>
              b.subjectName
                ? `${b.subjectName.toUpperCase()}${b.score ? ` (${Math.round(b.score * 100)}%)` : ''}`
                : b.label.replace(/^WATCHLIST:\s*/i, '').replace(/^MOST WANTED:\s*/i, '')
            )
          )
        ).join(', ');
        return (
          <div className={`absolute ${compact ? 'top-9 left-2 px-2 py-0.5 text-[10px]' : 'top-12 left-3 px-3.5 py-1.5 text-xs'} z-10 rounded-lg bg-rose-950/95 border border-rose-500 text-rose-100 font-bold flex items-center gap-2 shadow-[0_0_20px_rgba(244,63,94,0.65)] animate-pulse max-w-[90%]`}>
            <span className="w-2 h-2 rounded-full bg-rose-400 animate-ping shrink-0" />
            <span className="truncate tracking-wide">MOST WANTED: {names}</span>
          </div>
        );
      })()}
    </div>
  );
};

interface CamViewportProps {
  alertsCollapsed?: boolean;
  onToggleAlerts?: () => void;
}

export const CamViewport: React.FC<CamViewportProps> = ({ alertsCollapsed = false, onToggleAlerts }) => {
  const {
    cams,
    alerts,
    activeCamId,
    selectCam,
    goToPage,
    webcamActive,
    webcamStream,
    localStreams,
    localVideoUrls,
    isHardwareWebcam,
    webcamError,
    videoRef,
    activeStreamRef,
    liveDetections,
    cameraDetections,
    detectorEngine,
    webcamFps,
    isCamWebcamActive,
    telemetryFreshness,
    isFenceBreached,
    fenceStatus,
    cameraFenceStatus,
    registerCameraElement,
    fenceRules,
    openFullscreen,
    triggerWeaponDemo,
    toggleCamNight,
    startWebcam,
    stopWebcam,
    currentUser,
    streamUrls,
    streamGrants,
    metrics,
    watchlistEntries,
    backendConnected,
    apiAvailable,
    demoMode,
    armed,
    showNotice
  } = useApp();

  const maybeSpeakFrameDetection = (
    detections: Array<{ className?: string }> = [],
    alertTriggered?: boolean,
    alertType?: string | null,
  ) => {
    if (!armed) return;
    const weaponMatch = detections.find(d =>
      ['knife', 'scissors', 'baseball bat', 'weapon', 'gun', 'pistol', 'rifle'].includes((d.className || '').toLowerCase())
    );
    const bagMatch = detections.find(d =>
      ['backpack', 'suitcase', 'handbag'].includes((d.className || '').toLowerCase())
    );
    if (weaponMatch) {
      soundService.speakAlertWarning(
        { type: 'weapon', sev: 'high', camId: cam.id, camName: cam.name, detectedClass: weaponMatch.className },
      );
    } else if (alertTriggered) {
      soundService.speakAlertWarning(
        { type: alertType || 'intrusion', sev: 'high', camId: cam.id, camName: cam.name },
      );
    } else if (bagMatch) {
      soundService.speakAlertWarning(
        { type: 'loiter', sev: 'med', camId: cam.id, camName: cam.name, detectedClass: bagMatch.className },
      );
    }
  };

  const [simBoxes, setSimBoxes] = useState<any[]>([]);
  const [timeStamp, setTimeStamp] = useState<string>('');
  const [viewMode, setViewMode] = useState<'grid' | 'single'>('grid');
  
  // Single-frame inspection & stepping states
  const [frozenFrameUrl, setFrozenFrameUrl] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [analysisResult, setAnalysisResult] = useState<SingleFrameAnalysis | null>(null);
  const [stepInfo, setStepInfo] = useState<string | null>(null);
  const [isInspectionMinimized, setIsInspectionMinimized] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const frozenObjectUrlRef = useRef<string | null>(null);
  const cam = cams.find(c => c.id === activeCamId) || cams[0];

  const replaceFrozenFrameUrl = (nextUrl: string | null) => {
    if (frozenObjectUrlRef.current && frozenObjectUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(frozenObjectUrlRef.current);
      frozenObjectUrlRef.current = null;
    }
    if (nextUrl && nextUrl.startsWith('blob:')) {
      frozenObjectUrlRef.current = nextUrl;
    }
    setFrozenFrameUrl(nextUrl);
  };

  useEffect(() => {
    replaceFrozenFrameUrl(null);
    setAnalysisResult(null);
    setStepInfo(null);
    setIsInspectionMinimized(false);
  }, [activeCamId]);

  useEffect(() => {
    return () => {
      if (frozenObjectUrlRef.current && frozenObjectUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(frozenObjectUrlRef.current);
        frozenObjectUrlRef.current = null;
      }
    };
  }, []);

  // Capture single frame
  const handleCaptureSingleFrame = async () => {
    if (frozenFrameUrl) {
      // Resume live
      replaceFrozenFrameUrl(null);
      setAnalysisResult(null);
      setStepInfo(null);
      setIsInspectionMinimized(false);
      return;
    }
    try {
      setIsProcessing(true);
      const captureEl = isCurrentCamWebcam
        ? videoRef.current
        : localVideoUrl && activeStreamRef.current instanceof HTMLVideoElement
        ? activeStreamRef.current
        : null;
      if (captureEl) {
        // Capture frame from active live webcam or local video file
        const canvas = document.createElement('canvas');
        canvas.width = captureEl.videoWidth || 640;
        canvas.height = captureEl.videoHeight || 480;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(captureEl, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          replaceFrozenFrameUrl(dataUrl);
          setStepInfo(`Captured instantaneous ${localVideoUrl ? 'video' : 'webcam'} snapshot (${canvas.width}x${canvas.height})`);

          // Submit frame to backend for synchronous inspection when not a client-only local feed
          if (!cam.isLocal && !cam.id.startsWith('local-')) {
            const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
            if (blob) {
              try {
                const file = new File([blob], 'webcam_snapshot.jpg', { type: 'image/jpeg' });
                const res = await api.processSingleFrame(cam.id, file, currentUser?.accessToken, cam.night ? true : undefined);
                setAnalysisResult(res);
                setStepInfo(`Frame analyzed: ${res.numDetections} objects (${res.processingTimeMs}ms)${res.lowLightApplied ? ' · CLAHE' : ''}`);
                maybeSpeakFrameDetection(res.detections, res.alertTriggered, res.alertType);
              } catch (err) {
                console.warn('Backend analysis of captured frame:', err);
              }
            }
          }
        }
      } else if (!cam.isLocal && !cam.id.startsWith('local-')) {
        // Capture from backend video stream
        const url = api.getGrantedFrameUrl(cam.id, streamGrants[cam.id]);
        replaceFrozenFrameUrl(url);
        setStepInfo(`Captured instantaneous snapshot at ${new Date().toLocaleTimeString()}`);
        try {
          const res = await api.processSingleFrame(cam.id, undefined, currentUser?.accessToken, cam.night ? true : undefined);
          setAnalysisResult(res);
          setStepInfo(`Analyzed frame: ${res.numDetections} objects (${res.processingTimeMs}ms)${res.lowLightApplied ? ' · CLAHE' : ''}`);
          maybeSpeakFrameDetection(res.detections, res.alertTriggered, res.alertType);
        } catch (err) {
          console.warn('Backend analysis of single frame:', err);
        }
      } else {
        showNotice('error', 'Local feed is not ready to capture yet.');
      }
    } catch (e: any) {
      console.error(e);
      showNotice('error', `Capture single frame error: ${e.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  // Step 1 frame forward
  const handleStepFrame = async () => {
    if (cam.isLocal || cam.id.startsWith('local-')) {
      showNotice('error', 'Frame-by-frame stepping is available on backend camera streams only.');
      return;
    }
    try {
      setIsProcessing(true);
      const result = await api.stepFrame(cam.id, currentUser?.accessToken);
      const url = api.getGrantedFrameUrl(cam.id, streamGrants[cam.id]);
      replaceFrozenFrameUrl(url);
      setStepInfo(`Frame #${result.frameIndex} (${result.detectionsCount} detections)`);
      try {
        const res = await api.processSingleFrame(cam.id, undefined, currentUser?.accessToken, cam.night ? true : undefined);
        setAnalysisResult(res);
        maybeSpeakFrameDetection(res.detections, res.alertTriggered, res.alertType);
      } catch (err) {
        console.warn('Step frame analysis:', err);
      }
    } catch (e: any) {
      console.error(e);
      showNotice('error', `Step frame error: ${e.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  // Upload frame for synchronous YOLO analysis
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setIsProcessing(true);
      const objectUrl = URL.createObjectURL(file);
      replaceFrozenFrameUrl(objectUrl);
      setAnalysisResult(null);
      setStepInfo(`Analyzing uploaded image: ${file.name}...`);

      // 1. Client-Side Neural AI Detection (MobileNetV2 COCO-SSD)
      const img = new Image();
      img.src = objectUrl;
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('Invalid or unsupported image file.'));
      });

      let clientDets: any[] = [];
      let clientAvailable = false;
      try {
        const { loadCocoSsdModel } = await import('../../services/aiDetection');
        const model = await loadCocoSsdModel();
        const started = performance.now();
        const rawPredictions = model ? await model.detect(img, 15, 0.42) : [];
        clientAvailable = Boolean(model);
        const predictions = rawPredictions.filter(p => p.class === 'person' ? p.score >= 0.50 : p.score >= 0.42);
        if (predictions && predictions.length > 0) {
          clientDets = predictions.map(p => {
            const [bx, by, bw, bh] = p.bbox;
            return {
              className: p.class,
              confidence: p.score,
              box: [Math.round(bx), Math.round(by), Math.round(bx + bw), Math.round(by + bh)] as [number, number, number, number],
              normalizedBox: [
                Math.max(0, Math.min(1, bx / img.width)),
                Math.max(0, Math.min(1, by / img.height)),
                Math.max(0, Math.min(1, (bx + bw) / img.width)),
                Math.max(0, Math.min(1, (by + bh) / img.height)),
              ] as [number, number, number, number]
            };
          });
          setAnalysisResult({
            camId: cam.id,
            timestamp: Date.now() / 1000,
            detections: clientDets,
            numDetections: clientDets.length,
            alertTriggered: clientDets.some(d => d.className === 'knife' || d.className === 'scissors'),
            alertType: clientDets.some(d => d.className === 'knife') ? 'weapon' : undefined,
            processingTimeMs: Math.round(performance.now() - started),
            detectorModel: 'MobileNetV2-COCO-SSD'
          });
          setStepInfo(`MobileNet AI: ${clientDets.length} target${clientDets.length !== 1 ? 's' : ''}`);
        }
      } catch (clientErr) {
        console.warn('Client detection fallback:', clientErr);
      }

      // 2. Server-Side YOLOv5/YOLOv8 ONNX Detection (respects IR Night / low-light CLAHE when active)
      if (!cam.isLocal && !cam.id.startsWith('local-')) {
        try {
          const res = await api.processSingleFrame(cam.id, file, currentUser?.accessToken, cam.night ? true : undefined);
          if (res.detections && res.detections.length > 0) {
            // If backend returned detections, use high-accuracy YOLO ONNX detections
            setAnalysisResult(res);
            setStepInfo(`YOLO ONNX: ${res.detections.length} target${res.detections.length !== 1 ? 's' : ''} (${res.processingTimeMs}ms)${res.lowLightApplied ? ' · CLAHE' : ''}`);
            maybeSpeakFrameDetection(res.detections, res.alertTriggered, res.alertType);
          } else if (clientDets.length > 0) {
            maybeSpeakFrameDetection(
              clientDets,
              clientDets.some(d => d.className === 'knife' || d.className === 'scissors'),
              clientDets.some(d => d.className === 'knife') ? 'weapon' : undefined,
            );
          } else if (res.detectorAvailable === false) {
            setAnalysisResult(null);
            setStepInfo('Detector unavailable. Check the server model and retry.');
          } else if (clientDets.length === 0) {
            setAnalysisResult(res);
            setStepInfo(`0 targets detected (${res.processingTimeMs}ms)${res.lowLightApplied ? ' · CLAHE' : ''}`);
          }
        } catch (backendErr: any) {
          console.warn('Backend YOLO processing error:', backendErr);
          if (clientDets.length > 0) {
            maybeSpeakFrameDetection(
              clientDets,
              clientDets.some(d => d.className === 'knife' || d.className === 'scissors'),
              clientDets.some(d => d.className === 'knife') ? 'weapon' : undefined,
            );
          } else {
            showNotice('error', `Analysis error: ${backendErr.message}`);
          }
        }
      } else if (clientDets.length > 0) {
        maybeSpeakFrameDetection(
          clientDets,
          clientDets.some(d => d.className === 'knife' || d.className === 'scissors'),
          clientDets.some(d => d.className === 'knife') ? 'weapon' : undefined,
        );
      } else {
        setStepInfo(clientAvailable ? '0 targets detected (local image)' : 'Image detector unavailable. Retry when connected.');
      }
    } catch (err: any) {
      console.error(err);
      showNotice('error', `Frame analysis error: ${err.message}`);
    } finally {
      setIsProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  useEffect(() => {
    const updateTime = () => {
      const d = new Date();
      setTimeStamp(d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('en-IN', { hour12: false }));
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Jitter for simulated cams (only when backend is offline and not using webcam)
  useEffect(() => {
    if (!demoMode || !cam || !cam.online || isCamWebcamActive(cam.id) || apiAvailable) {
      setSimBoxes([]);
      return;
    }

    const updateSim = () => {
      const a = cam.anchor;
      const isArmy = cam.scene === 'gate' || cam.id === 'cam-2';
      const isWatch = !isArmy && Math.random() < 0.20;
      const jitter = () => (Math.random() - 0.5) * 2;
      setSimBoxes([{
        left: a.left + jitter(),
        top: a.top + jitter(),
        w: a.w,
        h: a.h,
        label: isArmy 
          ? `[BFT] ARMY PATROL 0.9${Math.floor(Math.random() * 9)}`
          : (isWatch ? '[ALERT] INTRUDER 0.9' + Math.floor(Math.random() * 9) : (cam.scene === 'gate' ? '[SIM] VEHICLE 0.' + (80 + Math.floor(Math.random() * 18)) : '[SIM] PERSON 0.' + (80 + Math.floor(Math.random() * 18)))),
        watch: isWatch,
        friendly: isArmy,
        sublabel: isArmy ? 'MIL-CAMO (VERIFIED)' : (isWatch ? 'CIVILIAN CASUAL' : undefined)
      }]);
    };

    updateSim();
    const interval = setInterval(updateSim, 3000);
    return () => clearInterval(interval);
  }, [activeCamId, cam?.online, isCamWebcamActive, apiAvailable, demoMode]);

  if (!cam) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-txt-muted gap-3">
        <i className="ti ti-video-off text-4xl opacity-60"></i>
        <div>
          <div className="text-sm font-bold text-txt-primary">No Cameras Configured</div>
          <div className="text-xs text-txt-muted mt-1">Sign in to load sector cameras or add a camera feed from the Video Wall.</div>
        </div>
        <button
          onClick={() => goToPage('camgrid')}
          className="px-4 py-2 rounded-[10px] brand-button text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <i className="ti ti-plus" aria-hidden="true" />
          <span>Add Camera Feed</span>
        </button>
      </div>
    );
  }

  const isCurrentCamWebcam = isCamWebcamActive(cam.id);
  const activeCamStream = localStreams[cam.id] || webcamStream;
  const localVideoUrl = localVideoUrls[cam.id];
  const hasActiveCamStream = Boolean(localStreams[cam.id] || isHardwareWebcam);
  const weaponClasses = new Set(['knife', 'scissors', 'baseball bat', 'gun', 'pistol', 'rifle', 'firearm', 'weapon']);
  const analysisBoxes = (analysisResult && analysisResult.camId === cam.id ? analysisResult.detections : []).map(d => {
    const [nx1, ny1, nx2, ny2] = d.normalizedBox || [0, 0, 0, 0];
    const cname = (d.className || 'object').toLowerCase();
    const isWatch = weaponClasses.has(cname);
    const tid = d.trackId ? `${d.trackId} ` : '';
    const prov = d.provenance === 'simulation' ? '[SIM] ' : '';
    return {
      left: Math.max(0, nx1 * 100),
      top: Math.max(0, ny1 * 100),
      w: Math.max(0, Math.min(100 - nx1 * 100, (nx2 - nx1) * 100)),
      h: Math.max(0, Math.min(100 - ny1 * 100, (ny2 - ny1) * 100)),
      label: `${prov}${cname.toUpperCase()} ${tid}${Number(d.confidence || 0).toFixed(2)}`,
      watch: isWatch,
      score: d.confidence,
      class: isWatch ? 'weapon' : cname,
      trackId: d.trackId || undefined,
      provenance: d.provenance,
    };
  });

  const camBoxes = cameraDetections[cam.id] || [];
  const displayedBoxes = frozenFrameUrl
    ? analysisBoxes
    : camBoxes.length > 0
    ? camBoxes
    : isCurrentCamWebcam && webcamActive
    ? liveDetections
    : (demoMode && !apiAvailable ? simBoxes : []);

  const effectiveViewMode: 'grid' | 'single' = cams.length > 1 ? viewMode : 'single';
  const isGridView = effectiveViewMode === 'grid';

  const aggregatePersonCount = isGridView
    ? cams.reduce((sum, c) => {
        if (!c.online) return sum;
        const boxes = cameraDetections[c.id] || (c.id === activeCamId ? displayedBoxes : []);
        return sum + boxes.filter(b => b.class === 'person').length;
      }, 0)
    : null;

  const aggregateVehicleCount = isGridView
    ? cams.reduce((sum, c) => {
        if (!c.online) return sum;
        const boxes = cameraDetections[c.id] || (c.id === activeCamId ? displayedBoxes : []);
        return sum + boxes.filter(b => ['car', 'truck', 'bus', 'motorcycle', 'bicycle'].includes(b.class || '')).length;
      }, 0)
    : null;

  const personCount = isGridView
    ? aggregatePersonCount
    : cam.online
    ? displayedBoxes.filter(b => b.class === 'person').length
    : null;

  const vehicleCount = isGridView
    ? aggregateVehicleCount
    : cam.online
    ? displayedBoxes.filter(b => ['car', 'truck', 'bus', 'motorcycle', 'bicycle'].includes(b.class || '')).length
    : null;

  const currentFps = isCurrentCamWebcam
    ? webcamFps
    : !cam.online
    ? 0
    : (metrics?.cameraTelemetry?.[cam.id]?.fps ?? 0);

  const formatCamTabLabel = (rawName: string) =>
    rawName.split('·')[0].trim().replace(/\.(mp4|mov|webm|mkv|avi)$/i, '');

  const openAlertsCount = alerts.filter(a => !a.reviewed && (a.state || 'open') === 'open').length;
  const onlineCamsCount = cams.filter(c => {
    if (!c.online) return false;
    if (localStreams[c.id]?.active || localVideoUrls[c.id]) return true;
    if (isCamWebcamActive(c.id)) return webcamActive;
    const worker = metrics?.cameraTelemetry[c.id];
    return telemetryFreshness === 'live' && worker && !worker.lastError && worker.processedFrames > 0;
  }).length;
  const gridColsClass = cams.length >= 5 ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3' : 'grid-cols-1 md:grid-cols-2';

  return (
    <div className="flex-1 flex flex-col overflow-hidden p-3 gap-2.5 min-w-0 bg-transparent text-txt-primary">
      {/* Unified Surveillance Feeds & Controls Header */}
      <div className="spatial-glass flex flex-wrap items-center justify-between gap-2 shrink-0 px-3 py-2">
        {/* Left: Multi-Cam / Single Toggle + Camera Selector Tabs */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {cams.length > 1 && (
            <div className="inline-flex items-center h-8 p-0.5 rounded-[8px] bg-surface/80 border border-border-default shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`h-full flex items-center gap-1.5 px-2.5 rounded-[6px] text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  isGridView
                    ? 'bg-primary text-primary-text shadow-xs'
                    : 'text-txt-muted hover:text-txt-primary'
                }`}
                title="Monitor all active cameras simultaneously"
              >
                <i className="ti ti-layout-grid text-sm" />
                <span>All feeds ({cams.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('single')}
                className={`h-full flex items-center gap-1.5 px-2.5 rounded-[6px] text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  !isGridView
                    ? 'bg-primary text-primary-text shadow-xs'
                    : 'text-txt-muted hover:text-txt-primary'
                }`}
                title="Focus on selected camera"
              >
                <i className="ti ti-video text-sm" />
                <span className="hidden sm:inline">Single</span>
              </button>
            </div>
          )}

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 flex-1 pr-1">
            {cams.map(c => {
              const isSelected = c.id === activeCamId;
              const tabFence = cameraFenceStatus[c.id];
              const shortLabel = formatCamTabLabel(c.name);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => selectCam(c.id)}
                  title={c.name}
                  className={`h-8 shrink-0 max-w-[148px] flex items-center gap-2 px-2.5 rounded-[8px] text-xs font-semibold transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-primary text-primary-text shadow-xs'
                      : 'bg-surface/65 text-txt-muted hover:text-txt-primary hover:bg-surface border border-border-default'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${
                    !c.online
                      ? 'bg-rose-500'
                      : tabFence === 'breach'
                      ? 'bg-rose-400 animate-ping'
                      : isSelected
                      ? 'bg-white'
                      : 'bg-emerald-500'
                  }`} />
                  <span className="truncate">{shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Mode-Aware Status & Clean Action Tools */}
        <div className="flex items-center flex-wrap gap-1.5 shrink-0">
          {webcamActive && (
            <button onClick={stopWebcam} className="h-8 px-2.5 rounded-[8px] border border-primary-border text-xs font-semibold whitespace-nowrap">
              Stop camera
            </button>
          )}
          {isGridView ? (
            <>
              {/* Aggregate Multi-Cam Health Badge */}
              <span className={`h-8 flex items-center gap-1.5 px-2.5 rounded-[8px] text-xs font-bold whitespace-nowrap ${
                onlineCamsCount === cams.length
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                  : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${onlineCamsCount === cams.length ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                <span>{onlineCamsCount}/{cams.length} Online</span>
              </span>

              {/* Quick Add Camera Feed */}
              <button
                type="button"
                onClick={() => goToPage('camgrid')}
                className="h-8 px-2.5 rounded-[8px] border border-border-default bg-surface/70 hover:bg-surface text-txt-primary text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                title="Add another webcam, RTSP feed, or video file"
              >
                <i className="ti ti-plus text-sm text-primary" />
                <span className="hidden sm:inline">Add Feed</span>
              </button>
            </>
          ) : (
            <>
              {/* Single-Camera Status Badge */}
              <span className={`h-8 flex items-center gap-1.5 px-2.5 rounded-[8px] text-xs font-bold whitespace-nowrap ${
                cam.online
                  ? isCurrentCamWebcam
                    ? isHardwareWebcam
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                      : 'bg-primary-surface text-primary border border-primary/20'
                    : 'bg-primary-surface text-primary border border-primary/20'
                  : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${cam.online ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
                <span>
                  {cam.online
                    ? localVideoUrl
                      ? 'File Feed'
                      : isCurrentCamWebcam
                      ? (isHardwareWebcam ? 'Webcam' : webcamActive ? 'Simulation' : 'Disconnected')
                      : cam.sourceType === 'fixture' ? 'Fixture / demo' : 'Network stream'
                    : 'Offline'}
                </span>
              </span>

              {/* Quick toggle to physical webcam if currently running on tactical sentry fallback */}
              {cam.online && isCurrentCamWebcam && !isHardwareWebcam && (
                <button
                  onClick={startWebcam}
                  className="h-8 px-2.5 rounded-[8px] border border-primary-border bg-primary-surface hover:bg-primary/15 text-primary text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  title="Connect physical device camera"
                >
                  <i className="ti ti-camera text-sm" />
                  <span className="hidden sm:inline">Use Hardware Cam</span>
                </button>
              )}

              {cam.online && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />

                  {/* Snapshot / Freeze Toggle Button */}
                  <button
                    onClick={handleCaptureSingleFrame}
                    disabled={isProcessing}
                    className={`h-8 px-2.5 rounded-[8px] border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                      frozenFrameUrl
                        ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                        : 'bg-surface/70 text-txt-muted hover:text-txt-primary border-border-default'
                    }`}
                    title={frozenFrameUrl ? 'Resume Live Feed' : 'Snapshot / Freeze & Run YOLO Analysis'}
                  >
                    <i className={`ti ${frozenFrameUrl ? 'ti-player-play' : 'ti-camera'} text-sm`} />
                    <span className="hidden sm:inline">{frozenFrameUrl ? 'Live' : 'Freeze'}</span>
                  </button>

                  {/* Step Single Frame (Backend Fixture / RTSP Stream Inspection) */}
                  {!isCurrentCamWebcam && !localVideoUrl && (
                    <button
                      onClick={handleStepFrame}
                      disabled={isProcessing}
                      className="h-8 px-2.5 rounded-[8px] border border-border-default bg-surface/70 hover:bg-surface text-txt-muted hover:text-txt-primary text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      title="Step 1 Frame Forward & Detect"
                    >
                      <i className="ti ti-chevron-right text-sm" />
                      <span className="hidden lg:inline">Step</span>
                    </button>
                  )}

                  {/* Upload Frame for Synchronous Object Detection */}
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isProcessing}
                    className="h-8 px-2.5 rounded-[8px] border border-border-default bg-surface/70 hover:bg-surface text-txt-muted hover:text-txt-primary text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    title="Upload Image for Object Detection"
                  >
                    <i className="ti ti-scan text-sm" />
                    <span className="hidden lg:inline">Inspect</span>
                  </button>

                  {/* Night Mode IR Toggle */}
                  <button
                    onClick={() => toggleCamNight(cam.id)}
                    className={`h-8 px-2.5 rounded-[8px] border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      cam.night
                        ? 'bg-violet-500/15 text-violet-500 border-violet-500/30'
                        : 'bg-surface/70 text-txt-muted hover:text-txt-primary border-border-default'
                    }`}
                    title="Toggle Night Vision (IR Mode)"
                  >
                    <i className={`ti ${cam.night ? 'ti-moon-stars' : 'ti-sun'} text-sm`} />
                    <span className="hidden sm:inline">{cam.night ? 'IR Night' : 'Day'}</span>
                  </button>
                </>
              )}
            </>
          )}

          {/* Fullscreen Expand */}
          <button
            onClick={() => openFullscreen(cam.id)}
            className="h-8 w-8 rounded-[8px] bg-surface/70 hover:bg-surface text-txt-muted hover:text-txt-primary border border-border-default text-xs flex items-center justify-center transition-colors cursor-pointer"
            title="Fullscreen Monitor"
          >
            <i className="ti ti-maximize text-sm" />
          </button>

          {/* Theater Mode / Alert Stream Panel Toggle */}
          {onToggleAlerts && (
            <button
              type="button"
              onClick={onToggleAlerts}
              title={alertsCollapsed ? 'Show Live Alert Stream panel' : 'Expand camera wall (Hide Alert Stream)'}
              aria-label={alertsCollapsed ? 'Show Live Alert Stream' : 'Hide Live Alert Stream'}
              className={`h-8 px-2.5 rounded-[8px] border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                alertsCollapsed
                  ? 'bg-primary text-primary-text border-transparent shadow-xs'
                  : 'bg-surface/70 text-txt-muted hover:text-txt-primary border-border-default'
              }`}
            >
              <i className={`ti ${alertsCollapsed ? 'ti-bell-ringing' : 'ti-chevron-right'} text-sm`} />
              <span className="hidden sm:inline">{alertsCollapsed ? 'Alerts' : 'Hide Alerts'}</span>
              {alertsCollapsed && openAlertsCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-tight">
                  {openAlertsCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Main Viewport Box (Level 5 crisp dark media viewport) */}
      <div className="flex-1 min-h-0 bg-ink-950 border border-border-default rounded-[10px] overflow-hidden flex flex-col relative shadow-card">
        {isGridView ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 bg-[#040911] flex flex-col">
            <div className={`my-auto w-full grid ${gridColsClass} gap-3`}>
              {cams.map(tileCam => {
                const isTileWebcam = isCamWebcamActive(tileCam.id);
                const tileStream = localStreams[tileCam.id] || webcamStream;
                const tileVideoUrl = localVideoUrls[tileCam.id];
                const tileHasStream = Boolean(localStreams[tileCam.id] || isHardwareWebcam);
                const tileBoxes = cameraDetections[tileCam.id] || (
                  tileCam.id === activeCamId ? displayedBoxes : []
                );
                const tileFence = cameraFenceStatus[tileCam.id] || (tileCam.id === activeCamId ? fenceStatus : 'clear');
                return (
                  <LiveCameraStage
                    key={tileCam.id}
                    tileCam={tileCam}
                    boxes={tileBoxes}
                    camFenceState={tileFence}
                    fenceRules={fenceRules}
                    isSelected={tileCam.id === activeCamId}
                    isTileWebcam={isTileWebcam}
                    camStream={tileStream}
                    camVideoUrl={tileVideoUrl}
                    streamUrl={streamUrls[tileCam.id] || ''}
                    hasCamStream={tileHasStream}
                    isHardwareWebcam={isHardwareWebcam}
                    webcamError={webcamError}
                    timeStamp={timeStamp}
                    compact
                    watchlistCount={(watchlistEntries || []).filter(e => e.active).length}
                    onStartWebcam={startWebcam}
                    onRegisterElement={registerCameraElement}
                    primaryVideoRef={videoRef}
                    primaryActiveStreamRef={activeStreamRef}
                    onSelect={() => selectCam(tileCam.id)}
                    onFocusSingle={() => {
                      selectCam(tileCam.id);
                      setViewMode('single');
                    }}
                    onToggleNight={() => toggleCamNight(tileCam.id)}
                  />
                );
              })}
            </div>
          </div>
        ) : (
          <LiveCameraStage
            tileCam={cam}
            boxes={displayedBoxes}
            camFenceState={cameraFenceStatus[cam.id] || fenceStatus}
            fenceRules={fenceRules}
            isSelected
            isTileWebcam={isCurrentCamWebcam}
            camStream={activeCamStream}
            camVideoUrl={localVideoUrl}
            streamUrl={streamUrls[cam.id] || ''}
            hasCamStream={hasActiveCamStream}
            isHardwareWebcam={isHardwareWebcam}
            webcamError={webcamError}
            timeStamp={timeStamp}
            watchlistCount={(watchlistEntries || []).filter(e => e.active).length}
            frozenFrameUrl={frozenFrameUrl}
            analysisBoxes={analysisBoxes}
            analysisResult={analysisResult}
            isProcessing={isProcessing}
            isInspectionMinimized={isInspectionMinimized}
            stepInfo={stepInfo}
            onToggleInspectionDetails={() => setIsInspectionMinimized(prev => !prev)}
            onResumeLive={handleCaptureSingleFrame}
            onStartWebcam={startWebcam}
            onRegisterElement={registerCameraElement}
            primaryVideoRef={videoRef}
            primaryActiveStreamRef={activeStreamRef}
          />
        )}

        {/* Viewport Footer Telemetry */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 sm:px-4 py-2 shrink-0 bg-surface border-t border-border-default text-xs text-txt-muted">
          <div className="flex items-center gap-3 sm:gap-5 flex-wrap">
            {isGridView && (
              <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                <i className="ti ti-layout-grid text-sm" />
                <span>{onlineCamsCount}/{cams.length} active</span>
              </span>
            )}
            <span className="flex items-center gap-1.5">
              <i className="ti ti-users text-sm text-primary" />
              <strong className="text-txt-primary font-mono">{personCount !== null ? personCount : '--'}</strong>
              <span>persons</span>
            </span>
            <span className="flex items-center gap-1.5">
              <i className="ti ti-car text-sm text-info" />
              <strong className="text-txt-primary font-mono">{vehicleCount !== null ? vehicleCount : '--'}</strong>
              <span>vehicles</span>
            </span>
            <span className="flex items-center gap-1.5">
              <i className="ti ti-gauge text-sm text-status-warning" />
              <strong className="text-txt-primary font-mono">{currentFps}</strong>
              <span>fps</span>
            </span>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-txt-muted truncate">
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-primary-surface/70 text-primary font-mono text-[10px] font-semibold">
              <i className="ti ti-cpu text-xs" />
              <span>{detectorEngine}</span>
            </span>
            <span className="flex items-center gap-1.5 truncate">
              <i className="ti ti-map-pin text-primary" />
              <span className="truncate">{isGridView ? 'Multi-Camera Simultaneous AI' : cam.location}</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
