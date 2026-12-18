import React, { useState, useRef, useEffect } from 'react';
import { motion } from 'motion/react';
import { useApp } from '../../context/AppContext';
import { Camera, DetectionBox } from '../../types';
import { SpatialOverlay, SPATIAL_SPRING } from '../Spatial/MotionPrimitives';
import { PageHeader } from '../PageHeader';

interface HardwareCameraCardProps {
  c: Camera;
  isWebcam: boolean;
  fpsVal: number;
  webcamStream: MediaStream | null;
  localStream?: MediaStream;
  localVideoUrl?: string;
  isHardwareWebcam: boolean;
  startWebcam: () => void;
  streamUrl: string;
  onSnapshot: (name: string, element: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | null) => void;
  onFullscreen: (id: string) => void;
  onRemove?: (cam: Camera) => void;
  onRegisterElement?: (camId: string, el: HTMLVideoElement | HTMLImageElement | null) => void;
  liveDetections?: DetectionBox[];
  camFenceState?: 'clear' | 'near_warning' | 'breach';
  clockTime?: string;
}

const HardwareCameraCard: React.FC<HardwareCameraCardProps> = ({
  c,
  isWebcam,
  fpsVal,
  webcamStream,
  localStream,
  localVideoUrl,
  isHardwareWebcam,
  startWebcam,
  streamUrl,
  onSnapshot,
  onFullscreen,
  onRemove,
  onRegisterElement,
  liveDetections,
  camFenceState = 'clear',
  clockTime,
}) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [streamFailed, setStreamFailed] = useState(false);

  useEffect(() => {
    setStreamFailed(false);
  }, [streamUrl, c.id, c.online]);
  const activeStream = localStream || webcamStream;
  const hasStreamOrLocal = Boolean(localStream || isHardwareWebcam);

  const renderDetectionBoxes = () => (
    <>
      {liveDetections && liveDetections.map((b, i) => (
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
      {liveDetections && liveDetections.some(b => b.class === 'watchlist') && (() => {
        const wlMatches = liveDetections.filter(b => b.class === 'watchlist');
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
          <div className="absolute top-9 left-2 z-10 px-2.5 py-0.5 rounded bg-rose-950/95 border border-rose-500 text-rose-100 text-[10px] font-bold flex items-center gap-1.5 shadow-[0_0_14px_rgba(244,63,94,0.6)] animate-pulse max-w-[90%]">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-ping shrink-0" />
            <span className="truncate">MOST WANTED: {names}</span>
          </div>
        );
      })()}
    </>
  );

  return (
    <div
      className={`group relative aspect-video rounded-xl overflow-hidden bg-[#050d17] border transition-all ${
        camFenceState === 'breach'
          ? 'border-rose-500 ring-2 ring-rose-500/75 shadow-elevated'
          : camFenceState === 'near_warning'
          ? 'border-amber-400 ring-1 ring-amber-400/60'
          : 'border-border-strong hover:border-primary hover:shadow-elevated'
      }`}
    >
      {/* OSD TOP */}
      <div className="absolute top-0 left-0 right-0 z-10 p-2.5 bg-gradient-to-b from-[#050d17]/85 to-transparent flex items-center justify-between text-white font-mono text-[10.5px] pointer-events-none drop-shadow">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-bold tracking-wider shrink-0 ${
            camFenceState === 'breach'
              ? 'bg-rose-600 text-white animate-pulse'
              : c.online
              ? 'bg-emerald-500/80 text-white'
              : 'bg-rose-500/80 text-white'
          }`}>
            <span className="w-1.5 h-1.5 rounded-full bg-white" />
            {camFenceState === 'breach'
              ? 'BREACH'
              : c.online
              ? (localVideoUrl ? 'FILE' : isWebcam ? (hasStreamOrLocal ? 'CAMERA' : 'DISCONNECTED') : streamFailed ? 'UNAVAILABLE' : c.sourceType === 'fixture' ? 'FIXTURE / DEMO' : 'NETWORK')
              : 'OFFLINE'}
          </span>
          <span className="font-bold truncate">{c.name}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 pointer-events-auto">
          <time className="tabular-nums text-slate-300 pointer-events-none">
            {clockTime || new Date().toLocaleTimeString('en-GB')}
          </time>
          {onRemove && (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                onRemove(c);
              }}
              title={`Remove ${c.name}`}
              aria-label={`Remove ${c.name}`}
              className="w-6 h-6 rounded-md bg-rose-500/20 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-400/30 flex items-center justify-center text-xs transition-colors cursor-pointer"
            >
              <i className="ti ti-trash" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* VIDEO / STREAM VIEW */}
      {c.online ? (
        localVideoUrl ? (
          <>
            <video
              ref={el => {
                videoRef.current = el;
                onRegisterElement?.(c.id, el);
              }}
              src={localVideoUrl}
              autoPlay
              loop
              playsInline
              muted
              className="absolute inset-0 w-full h-full object-cover"
            />
            {renderDetectionBoxes()}
          </>
        ) : isWebcam ? (
          <>
            <video
              ref={el => {
                videoRef.current = el;
                onRegisterElement?.(c.id, el);
                if (el && activeStream && el.srcObject !== activeStream) {
                  el.srcObject = activeStream;
                  el.play().catch(() => {});
                }
              }}
              autoPlay
              playsInline
              muted
              className="absolute inset-0 w-full h-full object-cover"
              onLoadedMetadata={e => {
                (e.target as HTMLVideoElement).play().catch(() => {});
              }}
            />
            {renderDetectionBoxes()}
            {!hasStreamOrLocal && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/60 p-3 text-center">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    startWebcam();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-md transition-transform active:scale-95 cursor-pointer"
                >
                  <i className="ti ti-camera" />
                  <span>Connect Laptop Camera</span>
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            {streamUrl && !streamFailed && (
              <img
                ref={el => {
                  imgRef.current = el;
                  onRegisterElement?.(c.id, el);
                }}
                crossOrigin="anonymous"
                src={streamUrl}
                alt={c.name}
                className="absolute inset-0 w-full h-full object-cover"
                onLoad={() => setStreamFailed(false)}
                onError={() => setStreamFailed(true)}
              />
            )}
            {renderDetectionBoxes()}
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
        )
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0a1724]">
          <span className="w-9 h-9 rounded-full bg-rose-500/15 text-rose-400 flex items-center justify-center font-bold text-lg">
            <i className="ti ti-x" aria-hidden="true" />
          </span>
          <span className="text-xs font-bold text-rose-400">Signal Offline</span>
        </div>
      )}

      {/* OSD BOTTOM */}
      <div className="absolute bottom-0 left-0 right-0 z-10 p-2 bg-gradient-to-t from-[#050d17]/85 to-transparent flex items-center justify-between text-slate-300 font-mono text-[9.5px] pointer-events-none group-hover:opacity-0 group-focus-within:opacity-0 transition-opacity">
        <span className="truncate max-w-[60%]">{c.location}</span>
        <span className="tabular-nums text-emerald-400 font-bold shrink-0">{fpsVal} FPS · 1280×720</span>
      </div>

      {/* HOVER ACTION TOOLBAR */}
      <div className="absolute right-2 bottom-2 z-20 flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
        <button
          onClick={() => onSnapshot(c.name, (localVideoUrl || isWebcam) ? videoRef.current : imgRef.current)}
          title="Forensic Snapshot"
          className="w-7 h-7 rounded-lg bg-[#0b1e34]/90 hover:bg-[#2e18dc] text-white flex items-center justify-center text-xs transition-colors shadow-xs cursor-pointer"
        >
          <i className="ti ti-camera" aria-hidden="true" />
        </button>
        <button
          onClick={() => onFullscreen(c.id)}
          title="Inspect & Enlarge"
          className="w-7 h-7 rounded-lg bg-[#0b1e34]/90 hover:bg-[#2e18dc] text-white flex items-center justify-center text-xs transition-colors shadow-xs cursor-pointer"
        >
          <i className="ti ti-maximize" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

export const CameraGrid: React.FC = () => {
  const {
    cams,
    activeCamId,
    alerts,
    currentUser,
    webcamStream,
    webcamFps,
    isCamWebcamActive,
    isHardwareWebcam,
    startWebcam,
    stopWebcam,
    telemetryFreshness,
    openFullscreen,
    metrics,
    showNotice,
    streamUrls,
    liveDetections,
    cameraDetections,
    cameraFenceStatus,
    registerCameraElement,
    addCamera,
    removeCamera,
    localStreams,
    localVideoUrls,
    addLocalCameraFeed,
    clearLocalCameraFeeds
  } = useApp();

  const [clockTime, setClockTime] = useState<string>(() => new Date().toLocaleTimeString('en-GB'));

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockTime(new Date().toLocaleTimeString('en-GB'));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const [layout, setLayout] = useState<'2:4' | '3:6' | '3:9' | '4:12'>('2:4');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'cam' | 'rtsp' | 'file'>('cam');
  const [availableDevices, setAvailableDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  // RTSP inputs
  const [rtspName, setRtspName] = useState('');
  const [rtspUrl, setRtspUrl] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const wallRef = useRef<HTMLDivElement>(null);

  const [cols, maxCapacity] = layout.split(':').map(Number);

  useEffect(() => {
    if (!isAddModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsAddModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAddModalOpen]);

  const gridColsClass =
    cols >= 4
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
      : cols === 3
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
      : 'grid-cols-1 sm:grid-cols-2';

  // Discover connected video input devices
  useEffect(() => {
    if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
      navigator.mediaDevices.enumerateDevices().then(devices => {
        const videoInputs = devices.filter(d => d.kind === 'videoinput');
        setAvailableDevices(videoInputs);
        if (videoInputs.length > 0 && !selectedDeviceId) {
          setSelectedDeviceId(videoInputs[0].deviceId);
        }
      }).catch(err => console.warn('Could not enumerate camera devices:', err));
    }
  }, []);

  // Compute feed counts
  const hasLocalFeeds = cams.some(c => c.isLocal);
  const totalActiveOnWall = cams.length;
  const connectedCamsCount = cams.filter(c => {
    if (!c.online) return false;
    if (localStreams[c.id]?.active || localVideoUrls[c.id]) return true;
    if (isCamWebcamActive(c.id)) return webcamStream?.active;
    const worker = metrics?.cameraTelemetry[c.id];
    return telemetryFreshness === 'live' && worker && !worker.lastError && worker.processedFrames > 0;
  }).length;
  const rtspStreamsCount = cams.filter(c => c.sourceType === 'rtsp' || !!c.rtspUrl).length;
  const simulatedOrFilesCount = cams.filter(c => c.sourceType === 'file').length;

  // Add webcam feed (promoted into shared AppContext so Live Monitor sees it immediately)
  const handleAddCamera = async (deviceId?: string) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      showNotice('error', 'Camera access requires https:// or localhost environment.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: deviceId ? { exact: deviceId } : undefined, width: { ideal: 1280 } },
        audio: false
      });
      const track = stream.getVideoTracks()[0];
      const added = addLocalCameraFeed({
        type: 'cam',
        name: track.label || `Live Hardware Camera #${cams.length + 1}`,
        stream
      });
      setIsAddModalOpen(false);
      showNotice('success', `Added camera: ${added.name}`);
    } catch (e: any) {
      showNotice('error', `Camera access error: ${e.message}`);
    }
  };

  // Add RTSP feed (registers with backend ingestion worker)
  const handleAddRtsp = async () => {
    const rawUrl = rtspUrl.trim();
    if (!rawUrl) {
      showNotice('error', 'Please enter your RTSP stream address.');
      return;
    }
    const camName = rtspName.trim() || `RTSP Stream #${cams.length + 1}`;
    const siteId = currentUser?.siteIds?.find(s => s !== '*') || 'site-alpha';
    try {
      const newCam = await addCamera({
        name: camName,
        rtspUrl: rawUrl,
        siteId,
        location: 'Network Perimeter Ingest',
        priority: 'High',
        online: true
      });
      setIsAddModalOpen(false);
      setRtspName('');
      setRtspUrl('');
      showNotice('success', `RTSP Camera registered & activated: ${newCam.name}`);
    } catch (err: any) {
      showNotice('error', err?.message || 'Failed to register RTSP camera on backend.');
    }
  };

  // Add local video file (promoted into shared AppContext so Live Monitor plays & analyzes it)
  const handleAddFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let addedCount = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (f.type.startsWith('video/')) {
        addLocalCameraFeed({
          type: 'file',
          name: f.name,
          url: URL.createObjectURL(f)
        });
        addedCount++;
      }
    }
    if (addedCount > 0) {
      setIsAddModalOpen(false);
      showNotice('success', `Added ${addedCount} video file(s) to Live Monitor & Wall.`);
    } else {
      showNotice('error', 'Please select valid video files (MP4, WebM, MOV).');
    }
  };

  // Snapshot download
  const handleSnapshot = (feedName: string, element: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | null) => {
    if (!element) {
      showNotice('error', 'Feed not ready for snapshot.');
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      const w = (element as any).videoWidth || (element as any).naturalWidth || (element as any).width || 640;
      const h = (element as any).videoHeight || (element as any).naturalHeight || (element as any).height || 360;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(element, 0, 0, w, h);
        canvas.toBlob(blob => {
          if (blob) {
            const blobUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = `IBVAP-${feedName.replace(/\s+/g, '_')}-${Date.now()}.png`;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
            showNotice('success', `Forensic snapshot saved for ${feedName}.`);
          }
        }, 'image/png');
      }
    } catch {
      showNotice('error', 'Snapshot blocked due to cross-origin stream restrictions.');
    }
  };

  const handleRemoveFeed = async (cam: Camera) => {
    try {
      await removeCamera(cam.id);
    } catch {
      // Error notice already shown by removeCamera
    }
  };

  const handleStopAll = () => {
    clearLocalCameraFeeds();
    showNotice('success', 'All custom streams halted.');
  };

  const handleFullscreenWall = () => {
    if (wallRef.current) {
      if (!document.fullscreenElement) {
        wallRef.current.requestFullscreen().catch(() => showNotice('error', 'Fullscreen not supported.'));
      } else {
        document.exitFullscreen();
      }
    }
  };

  const emptySlotsCount = Math.max(0, maxCapacity - totalActiveOnWall);

  return (
    <div className="flex-1 h-full overflow-y-auto px-5 md:px-8 py-5 md:py-6 max-w-[1560px] w-full mx-auto space-y-4 bg-transparent">
      <PageHeader
        icon="ti-device-cctv"
        title="Camera feeds"
        badge={
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-surface/80 border border-border-default text-[11px] font-semibold text-txt-secondary">
            <span className={`w-1.5 h-1.5 rounded-full ${connectedCamsCount > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
            <span>{connectedCamsCount}/{totalActiveOnWall} Online</span>
            {rtspStreamsCount > 0 && <span className="text-txt-muted">· {rtspStreamsCount} RTSP</span>}
            {simulatedOrFilesCount > 0 && <span className="text-txt-muted">· {simulatedOrFilesCount} File</span>}
          </span>
        }
      >
        {webcamStream && (
          <button onClick={stopWebcam} className="h-8 px-2.5 rounded-[8px] border border-primary-border text-xs font-semibold whitespace-nowrap">
            Stop camera
          </button>
        )}
        {/* Layout Matrix Selector */}
        <div className="flex items-center bg-surface/75 border border-border-default p-0.5 rounded-[9px] gap-0.5 h-8">
          {([
            { id: '2:4', label: '2×2' },
            { id: '3:6', label: '3×2' },
            { id: '3:9', label: '3×3' },
            { id: '4:12', label: '4×3' },
          ] as const).map(opt => {
            const active = layout === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => setLayout(opt.id)}
                className={`relative h-full px-2.5 rounded-[7px] text-xs font-bold transition-colors cursor-pointer ${
                  active ? 'text-primary-text' : 'text-txt-secondary hover:text-txt-primary'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="camgrid-layout-tab"
                    transition={SPATIAL_SPRING}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-[7px] brand-button pointer-events-none"
                  />
                )}
                <span className="relative z-[1]">{opt.label}</span>
              </button>
            );
          })}
        </div>

        {hasLocalFeeds && (
          <button
            onClick={handleStopAll}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-border-default bg-surface/75 text-xs font-bold text-status-danger hover:bg-status-danger-surface transition-colors cursor-pointer"
          >
            <i className="ti ti-player-stop" aria-hidden="true" />
            <span>Stop custom</span>
          </button>
        )}

        <button
          onClick={handleFullscreenWall}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] spatial-glass text-xs font-semibold text-txt-primary hover:bg-surface/90 transition-colors cursor-pointer"
        >
          <i className="ti ti-maximize" aria-hidden="true" />
          <span className="hidden sm:inline">Full screen</span>
        </button>

        <button
          onClick={() => setIsAddModalOpen(true)}
          className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[9px] text-white font-bold text-xs brand-button hover:-translate-y-0.5 transition-all cursor-pointer"
        >
          <i className="ti ti-plus" aria-hidden="true" />
          <span>Add feed</span>
        </button>
      </PageHeader>

      {/* Video Wall Frame (Level 3 glass frame holding unblurred Level 5 feeds) */}
      <div
        ref={wallRef}
        className="spatial-glass rounded-[12px] p-3 md:p-4"
      >
        <div className={`grid gap-3 transition-all ${gridColsClass}`}>
          {/* 1. SECTOR & LOCAL CAMERAS */}
          {cams.map(c => {
            const isWebcam = isCamWebcamActive(c.id);
            const fpsVal = isWebcam ? (webcamFps || 0) : !c.online ? 0 : (metrics?.cameraTelemetry?.[c.id]?.fps ?? 0);

            return (
              <HardwareCameraCard
                key={c.id}
                c={c}
                isWebcam={isWebcam}
                fpsVal={fpsVal}
                webcamStream={webcamStream}
                localStream={localStreams[c.id]}
                localVideoUrl={localVideoUrls[c.id]}
                isHardwareWebcam={isHardwareWebcam}
                startWebcam={startWebcam}
                streamUrl={streamUrls[c.id] || ''}
                onSnapshot={handleSnapshot}
                onFullscreen={openFullscreen}
                onRemove={handleRemoveFeed}
                onRegisterElement={registerCameraElement}
                liveDetections={cameraDetections[c.id] || (c.id === activeCamId ? liveDetections : [])}
                camFenceState={cameraFenceStatus[c.id] || 'clear'}
                clockTime={clockTime}
              />
            );
          })}

          {/* 3. EMPTY SLOTS */}
          {Array.from({ length: emptySlotsCount }).map((_, i) => (
            <button
              key={`empty-${i}`}
              onClick={() => setIsAddModalOpen(true)}
              className="aspect-video rounded-[10px] border border-dashed border-primary-border hover:border-primary hover:bg-primary-surface/55 bg-surface/50 flex flex-col items-center justify-center gap-2 text-txt-secondary hover:text-primary transition-all cursor-pointer group"
            >
              <i className="ti ti-plus text-2xl group-hover:scale-110 transition-transform" aria-hidden="true" />
              <span className="text-xs font-bold font-mono tracking-wider">Add Video Feed</span>
            </button>
          ))}
        </div>
      </div>

      {/* Add Feed Modal Dialog */}
      {isAddModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={e => e.target === e.currentTarget && setIsAddModalOpen(false)}
          className="fixed inset-0 z-[200] bg-slate-950/30 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
        >
          <SpatialOverlay className="ui-dialog spatial-glass-overlay max-w-[480px] w-full my-auto max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <h2 className="text-base font-bold font-display text-txt-primary m-0">
                Add a Video Feed
              </h2>
              <button
                onClick={() => setIsAddModalOpen(false)}
                aria-label="Close add feed dialog"
                className="w-7 h-7 rounded-lg hover:bg-primary-surface/60 text-txt-muted hover:text-txt-primary flex items-center justify-center text-sm"
              >
                <i className="ti ti-x" aria-hidden="true" />
              </button>
            </div>

            {/* Segmented Source Tabs */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-surface/70 border border-border-subtle rounded-[10px]">
              {([
                { id: 'cam', label: 'Live Camera', activeText: 'text-primary' },
                { id: 'rtsp', label: 'RTSP Stream', activeText: 'text-accent' },
                { id: 'file', label: 'Video File', activeText: 'text-info' },
              ] as const).map(tab => {
                const active = modalTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setModalTab(tab.id)}
                    className={`relative py-2 rounded-[8px] text-xs font-bold transition-colors ${
                      active ? tab.activeText : 'text-txt-muted hover:text-txt-primary'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="add-feed-modal-tab"
                        transition={SPATIAL_SPRING}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-[8px] bg-surface shadow-xs border border-border-subtle pointer-events-none"
                      />
                    )}
                    <span className="relative z-[1]">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {modalTab === 'cam' && (
              <div className="space-y-3.5 pt-1">
                <div>
                  <label className="block text-xs font-bold text-txt-primary mb-1.5">Select Camera Device</label>
                  <select
                    value={selectedDeviceId}
                    onChange={e => setSelectedDeviceId(e.target.value)}
                    className="w-full h-10 px-3 rounded-[10px] border border-border-default bg-surface/85 text-txt-primary text-xs focus:border-primary focus:outline-none"
                  >
                    {availableDevices.length === 0 ? (
                      <option value="">Default System Camera</option>
                    ) : (
                      availableDevices.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || `Camera Device #${i + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div className="text-[11px] text-txt-muted">Browser camera permission required.</div>
                <div className="flex gap-2 pt-2">
                  <button
                    onClick={() => handleAddCamera(selectedDeviceId)}
                    className="flex-1 py-2.5 rounded-[10px] text-white font-bold text-xs brand-button transition-all cursor-pointer"
                  >
                    <i className="ti ti-video" aria-hidden="true" /> Add Live Camera
                  </button>
                </div>
              </div>
            )}

            {modalTab === 'rtsp' && (
              <div className="space-y-3.5 pt-1">
                <div>
                  <label className="block text-xs font-bold text-txt-primary mb-1.5">Source Name (Optional)</label>
                  <input
                    type="text"
                    value={rtspName}
                    onChange={e => setRtspName(e.target.value)}
                    placeholder="E.g. CAM-02 Live RTSP Stream"
                    className="w-full h-10 px-3 rounded-[10px] border border-border-default bg-surface/85 text-txt-primary text-xs focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-txt-primary mb-1.5">RTSP Stream Address</label>
                  <input
                    type="text"
                    value={rtspUrl}
                    onChange={e => setRtspUrl(e.target.value)}
                    placeholder="rtsp://192.168.1.120:554/stream1"
                    className="w-full h-10 px-3 rounded-[10px] border border-border-default bg-surface/85 text-txt-primary text-xs focus:border-primary focus:outline-none font-mono"
                  />
                </div>
                <div className="flex gap-2 pt-2">
                  <button
                    onClick={handleAddRtsp}
                    className="flex-1 py-2.5 rounded-[10px] text-white font-bold text-xs brand-button transition-all cursor-pointer"
                  >
                    <i className="ti ti-network" aria-hidden="true" /> Add RTSP Stream
                  </button>
                </div>
              </div>
            )}

            {modalTab === 'file' && (
              <div className="space-y-3 pt-1">
                <input
                  type="file"
                  ref={fileInputRef}
                  accept="video/*"
                  multiple
                  onChange={e => {
                    handleAddFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <div
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => {
                    e.preventDefault();
                    handleAddFiles(e.dataTransfer.files);
                  }}
                  className="p-8 border border-dashed border-primary-border rounded-[10px] bg-primary-surface/40 hover:bg-primary-surface/70 flex flex-col items-center justify-center text-center cursor-pointer transition-all"
                >
                  <span className="text-3xl text-primary mb-2"><i className="ti ti-upload" aria-hidden="true" /></span>
                  <b className="text-xs font-bold text-txt-primary">Drop video files</b>
                  <small className="text-[11px] text-txt-muted mt-1">MP4, WebM, MOV</small>
                </div>
              </div>
            )}
          </SpatialOverlay>
        </div>
      )}
    </div>
  );
};
