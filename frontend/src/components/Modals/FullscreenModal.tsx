import React, { useRef, useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';

export const FullscreenModal: React.FC = () => {
  const { fullscreenCamId, closeFullscreen, cams, webcamStream, localStreams, localVideoUrls, isCamWebcamActive, streamUrls, liveDetections, cameraDetections } = useApp();
  const fsVideoRef = useRef<HTMLVideoElement>(null);
  const [streamFailed, setStreamFailed] = useState(false);

  const cam = cams.find(c => c.id === fullscreenCamId);
  const activeFsStream = cam ? (localStreams[cam.id] || webcamStream) : webcamStream;
  const fsVideoUrl = cam ? localVideoUrls[cam.id] : undefined;
  const fsStreamUrl = cam ? (streamUrls[cam.id] || '') : '';

  useEffect(() => {
    setStreamFailed(false);
  }, [cam?.id, fsStreamUrl, cam?.online]);

  useEffect(() => {
    if (!fullscreenCamId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeFullscreen();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [fullscreenCamId, closeFullscreen]);

  useEffect(() => {
    if (fsVideoRef.current && activeFsStream && isCamWebcamActive(cam?.id)) {
      if (fsVideoRef.current.srcObject !== activeFsStream) {
        fsVideoRef.current.srcObject = activeFsStream;
      }
      fsVideoRef.current.play().catch(() => {});
    }
  }, [activeFsStream, fullscreenCamId, cam, isCamWebcamActive]);

  if (!fullscreenCamId || !cam) return null;

  const isCurrentCamWebcam = isCamWebcamActive(cam.id);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Fullscreen View: ${cam.name}`}
      className="fixed inset-0 z-[300] bg-black flex flex-col animate-fade-in"
    >
      {/* Top Header */}
      <div className="absolute top-0 left-0 right-0 z-[301] flex items-center gap-3 p-3.5 px-5 bg-gradient-to-b from-black/90 to-transparent">
        <div className="flex-1 font-bold font-display text-sm md:text-base text-white truncate">
          {cam.name} &mdash; {cam.location}
        </div>
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-instrument-d border border-instrument-400/30 text-instrument-400 text-[10px] font-bold">
          <div className="w-1.5 h-1.5 rounded-full bg-instrument-400 animate-pulse" />
          FULL VIEW
        </div>
        <button
          onClick={closeFullscreen}
          aria-label="Exit fullscreen view"
          className="w-8 h-8 rounded-[10px] border border-rind-500/20 bg-black/50 text-white hover:bg-melon-d hover:text-melon-500 flex items-center justify-center text-base transition-colors cursor-pointer"
        >
          <i className="ti ti-x"></i>
        </button>
      </div>

      {/* Main Stream Area */}
      <div className="flex-1 relative bg-ink-950 overflow-hidden">
        {cam.online ? (
          <>
            {fsVideoUrl ? (
              <video
                src={fsVideoUrl}
                autoPlay
                loop
                playsInline
                muted
                className="w-full h-full object-cover"
              />
            ) : isCurrentCamWebcam ? (
              <video
                ref={fsVideoRef}
                autoPlay
                playsInline
                muted
                onLoadedMetadata={e => {
                  (e.target as HTMLVideoElement).play().catch(() => {});
                }}
                className="w-full h-full object-cover"
              />
            ) : (
              <>
                {fsStreamUrl && !streamFailed && (
                  <img
                    src={fsStreamUrl}
                    alt={cam.name}
                    className="w-full h-full object-cover"
                    onLoad={() => setStreamFailed(false)}
                    onError={() => setStreamFailed(true)}
                  />
                )}
                {(!fsStreamUrl || streamFailed) && (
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
            <div className="cv-vignette absolute inset-0 pointer-events-none" />
            <div className="scanlines absolute inset-0 pointer-events-none" />

            {(isCurrentCamWebcam ? liveDetections : (cameraDetections[cam.id] || [])).map((b, i) => (
              <div
                key={i}
                className={`dbox ${b.class === 'watchlist' ? 'watchlist' : (b.friendly ? 'friendly' : (b.watch ? 'threat' : ''))}`}
                style={{
                  left: `${b.left}%`,
                  top: `${b.top}%`,
                  width: `${b.w}%`,
                  height: `${b.h}%`,
                  zIndex: 5
                }}
              >
                <div className="dbox-tag">{b.label}</div>
              </div>
            ))}

            {/* OSD */}
            <div className="absolute top-16 left-5 font-mono font-bold text-sm text-white/90 drop-shadow">
              {cam.name.split('·')[1]?.trim()?.toUpperCase() || cam.name.toUpperCase()}
            </div>
            <div className="absolute bottom-5 left-5 font-mono text-xs text-white/90 drop-shadow">
              {new Date().toLocaleString('en-GB')}
            </div>
            <div className="absolute bottom-5 right-5 font-mono text-xs text-white/90 drop-shadow text-right">
              {cam.geo || 'GPS UNAVAILABLE'} {isCurrentCamWebcam ? '· TF.js DETECTOR' : (cam.night ? '· IR NIGHT MODE' : '')}
            </div>
          </>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-ink-900">
            <i className="ti ti-video-off text-5xl text-rind-500"></i>
            <div className="text-sm text-melon-500 font-bold">Camera Stream Offline</div>
          </div>
        )}
      </div>
    </div>
  );
};
