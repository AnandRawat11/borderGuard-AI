import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { PageHeader } from '../PageHeader';
import { ConfirmModal } from '../Modals/ConfirmModal';
import { isWebcamCapable } from '../../utils/camera';
import { api } from '../../services/api';
import { FenceRule } from '../../types';
import { SpatialOverlay } from '../Spatial/MotionPrimitives';

export const CameraConfig: React.FC = () => {
  const {
    cams,
    activeCamId,
    toggleCamOnline,
    currentUser,
    showNotice,
    isCamWebcamActive,
    goToPage,
    addCamera,
    removeCamera,
    fenceRules,
    createFenceRule,
    toggleFenceRule,
    deleteFenceRule,
    getCameraPreviewUrl
  } = useApp();
  const [confirmTarget, setConfirmTarget] = useState<string | null>(null);
  const [confirmDeleteCam, setConfirmDeleteCam] = useState<{ id: string; name: string } | null>(null);
  const [confirmDeleteRule, setConfirmDeleteRule] = useState<{ id: string; name: string } | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newCamName, setNewCamName] = useState('');
  const [newRtspUrl, setNewRtspUrl] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newPriority, setNewPriority] = useState<'High' | 'Medium' | 'Low'>('High');
  const [isProbingStream, setIsProbingStream] = useState(false);
  const [probeResult, setProbeResult] = useState<{
    reachability: boolean;
    detectedResolution: string;
    measuredFps: number;
    codec: string;
  } | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [isRuleModalOpen, setIsRuleModalOpen] = useState(false);
  const [ruleCamId, setRuleCamId] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [ruleType, setRuleType] = useState<FenceRule['ruleType']>('tripwire');
  const [ruleDirection, setRuleDirection] = useState<FenceRule['direction']>('bidirectional');
  const [ruleTripwireY, setRuleTripwireY] = useState<number>(70);
  const [ruleCoords, setRuleCoords] = useState<number[][]>([[10, 70], [90, 70]]);
  const [tripwireClickStep, setTripwireClickStep] = useState<0 | 1>(0);
  const [ruleClasses, setRuleClasses] = useState<string[]>(['person']);
  const [ruleSeverity, setRuleSeverity] = useState<FenceRule['severity']>('high');
  const [ruleCooldown, setRuleCooldown] = useState<number>(30);
  const [isSavingRule, setIsSavingRule] = useState(false);
  const [rulePreviewUrl, setRulePreviewUrl] = useState<string | null>(null);

  const isAdmin = Boolean(currentUser?.accessToken) && currentUser?.role === 'admin';
  const isSupervisorOrAdmin = Boolean(currentUser?.accessToken) && (currentUser?.role === 'supervisor' || currentUser?.role === 'admin');
  const activeSiteId = currentUser?.siteIds?.find(s => s !== '*') || 'site-alpha';

  useEffect(() => {
    if (!isRuleModalOpen || !ruleCamId) {
      setRulePreviewUrl(null);
      return;
    }
    const updatePreview = () => {
      const snap = getCameraPreviewUrl(ruleCamId);
      if (snap) setRulePreviewUrl(snap);
    };
    updatePreview();
    const timer = window.setInterval(updatePreview, 650);
    return () => window.clearInterval(timer);
  }, [isRuleModalOpen, ruleCamId, getCameraPreviewUrl]);

  useEffect(() => {
    if (!isAddModalOpen && !isRuleModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsAddModalOpen(false);
        setIsRuleModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAddModalOpen, isRuleModalOpen]);

  const handleToggleClick = (camId: string, isOnline: boolean) => {
    if (!isAdmin) {
      showNotice('error', 'Administrator permission required to modify camera configuration.');
      return;
    }
    if (isOnline) {
      setConfirmTarget(camId);
    } else {
      toggleCamOnline(camId);
    }
  };

  const handleConfirmDisable = () => {
    if (confirmTarget) {
      toggleCamOnline(confirmTarget);
      setConfirmTarget(null);
    }
  };

  const handleTestStreamProbe = async () => {
    if (!newRtspUrl.trim()) {
      showNotice('error', 'Enter an RTSP/HTTP stream URL first to probe reachability.');
      return;
    }
    setIsProbingStream(true);
    setProbeError(null);
    setProbeResult(null);
    try {
      const siteId = currentUser?.siteIds?.find(s => s !== '*') || 'site-alpha';
      const result = await api.testCameraOnboarding(
        siteId,
        {
          name: newCamName.trim() || 'RTSP Probe',
          rtspUrl: newRtspUrl.trim(),
          location: newLocation.trim() || 'Perimeter Sector',
          priority: newPriority,
        },
        currentUser?.accessToken
      );
      setProbeResult(result);
      showNotice('success', `Stream reachable: ${result.detectedResolution} @ ${result.measuredFps} FPS (${result.codec})`);
    } catch (err: any) {
      const msg = err?.message || 'Unable to probe RTSP endpoint';
      setProbeError(msg);
      showNotice('error', msg);
    } finally {
      setIsProbingStream(false);
    }
  };

  const handleSaveCamera = async () => {
    if (!newRtspUrl.trim()) {
      showNotice('error', 'RTSP stream address is required.');
      return;
    }
    const name = newCamName.trim() || `CAM-0${cams.length + 1} · RTSP Stream`;
    try {
      await addCamera({
        name,
        siteId: activeSiteId,
        rtspUrl: newRtspUrl.trim(),
        location: newLocation.trim() || 'Perimeter Sector — RTSP Ingest',
        priority: newPriority,
        fps: probeResult?.measuredFps ? Math.round(probeResult.measuredFps) : undefined,
        online: true
      });
      setIsAddModalOpen(false);
      setNewCamName('');
      setNewRtspUrl('');
      setNewLocation('');
      setNewPriority('High');
      setProbeResult(null);
      setProbeError(null);
    } catch {
      // Notice handled in addCamera
    }
  };

  const handleDeleteCamera = (camId: string, name: string) => {
    setConfirmDeleteCam({ id: camId, name });
  };

  const openCreateRuleModal = () => {
    if (!isSupervisorOrAdmin) {
      showNotice('error', 'Supervisor or Admin role required to configure virtual fence rules.');
      return;
    }
    setRuleCamId(activeCamId || cams[0]?.id || 'cam-1');
    setRuleName('');
    setRuleType('tripwire');
    setRuleDirection('bidirectional');
    setRuleTripwireY(70);
    setRuleCoords([[10, 70], [90, 70]]);
    setTripwireClickStep(0);
    setRuleClasses(['person']);
    setRuleSeverity('high');
    setRuleCooldown(30);
    setIsRuleModalOpen(true);
  };

  const buildPresetCoords = (type: FenceRule['ruleType'], yVal: number): number[][] => {
    const clampedY = Math.max(10, Math.min(90, Number(yVal) || 70));
    if (type === 'tripwire') return [[10, clampedY], [90, clampedY]];
    return [[15, Math.max(10, clampedY - 15)], [85, Math.max(10, clampedY - 15)], [88, 92], [12, 92]];
  };

  const handleRuleCanvasClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = Math.round(Math.max(1, Math.min(99, ((e.clientX - rect.left) / rect.width) * 100)));
    const yPct = Math.round(Math.max(1, Math.min(99, ((e.clientY - rect.top) / rect.height) * 100)));

    if (ruleType === 'tripwire') {
      if (tripwireClickStep === 0 || ruleCoords.length < 2) {
        setRuleCoords([[xPct, yPct], [Math.min(95, xPct + 35), yPct]]);
        setRuleTripwireY(yPct);
        setTripwireClickStep(1);
      } else {
        const startPt = ruleCoords[0] || [10, yPct];
        setRuleCoords([startPt, [xPct, yPct]]);
        setRuleTripwireY(Math.round((startPt[1] + yPct) / 2));
        setTripwireClickStep(0);
      }
    } else {
      setRuleCoords(prev => (prev.length >= 8 ? [[xPct, yPct]] : [...prev, [xPct, yPct]]));
    }
  };

  const handleToggleRuleClass = (cls: string) => {
    setRuleClasses(prev =>
      prev.includes(cls)
        ? (prev.length > 1 ? prev.filter(c => c !== cls) : prev)
        : [...prev, cls]
    );
  };

  const handleSaveRule = async () => {
    const selectedCam = ruleCamId || cams[0]?.id;
    if (!selectedCam || !ruleName.trim()) {
      showNotice('error', 'Select a camera and enter a rule name.');
      return;
    }
    const minPts = ruleType === 'tripwire' ? 2 : 3;
    const coordinates = ruleCoords.length >= minPts ? ruleCoords : buildPresetCoords(ruleType, ruleTripwireY);

    setIsSavingRule(true);
    try {
      await createFenceRule({
        cameraId: selectedCam,
        siteId: activeSiteId,
        name: ruleName.trim(),
        ruleType,
        direction: ruleDirection,
        coordinates,
        targetClasses: ruleClasses,
        severity: ruleSeverity,
        enabled: true,
        cooldownSeconds: Math.max(5, Math.min(600, Number(ruleCooldown) || 30))
      } as Partial<FenceRule>);
      setIsRuleModalOpen(false);
    } catch {
      // Notice handled in createFenceRule
    } finally {
      setIsSavingRule(false);
    }
  };

  const handleToggleRule = async (ruleId: string) => {
    if (!isSupervisorOrAdmin) {
      showNotice('error', 'Supervisor or Admin role required to modify virtual fence rules.');
      return;
    }
    try {
      await toggleFenceRule(ruleId);
    } catch {
      // Notice handled in toggleFenceRule
    }
  };

  const handleDeleteRule = (ruleId: string, name: string) => {
    if (!isSupervisorOrAdmin) {
      showNotice('error', 'Supervisor or Admin role required to delete virtual fence rules.');
      return;
    }
    setConfirmDeleteRule({ id: ruleId, name });
  };

  const targetCam = cams.find(c => c.id === confirmTarget);
  const onlineCount = cams.filter(c => c.online).length;
  const offlineCount = cams.length - onlineCount;
  const highPriorityCount = cams.filter(c => c.priority === 'High').length;

  return (
    <div className="flex-1 h-full overflow-y-auto px-5 md:px-8 py-5 md:py-6 max-w-[1560px] w-full mx-auto space-y-5 bg-transparent text-txt-primary">
      <PageHeader
        icon="ti-settings"
        title="Cameras & rules"
        subtitle="Connect webcam or RTSP cameras and set virtual perimeter lines"
        badge={
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-surface/80 border border-border-default text-[11px] font-semibold text-txt-secondary">
            <span>{onlineCount}/{cams.length} Active</span>
            <span className="text-txt-muted">· {fenceRules.filter(r => r.enabled).length} Rules</span>
          </span>
        }
      >
        <button
          onClick={() => goToPage('camgrid')}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] spatial-glass text-xs font-semibold text-txt-primary hover:bg-surface/90 transition-colors cursor-pointer"
        >
          <i className="ti ti-layout-grid" aria-hidden="true" />
          <span>Camera feeds</span>
        </button>
        <button
          onClick={() => {
            setProbeResult(null);
            setProbeError(null);
            setIsAddModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[9px] text-white font-bold text-xs brand-button hover:-translate-y-0.5 transition-all cursor-pointer"
        >
          <i className="ti ti-plus" aria-hidden="true" />
          <span>Add RTSP Node</span>
        </button>
      </PageHeader>

      {/* Unified Spatial Glass Statistics Strip */}
      <section className="spatial-stats-strip shrink-0" aria-label="Camera Topology Metrics">
        <div className="spatial-stat-cell">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-txt-muted">
            <span>Active Cameras</span>
            <i className="ti ti-device-cctv text-base text-primary" aria-hidden="true" />
          </div>
          <b className="block text-2xl md:text-[28px] font-extrabold font-mono tracking-tight text-primary mt-1.5 tabular-nums">
            {String(onlineCount).padStart(2, '0')}/{String(cams.length).padStart(2, '0')}
          </b>
        </div>

        <div className="spatial-stat-cell">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-txt-muted">
            <span>Offline</span>
            <i className="ti ti-video-off text-base text-status-danger" aria-hidden="true" />
          </div>
          <b className="block text-2xl md:text-[28px] font-extrabold font-mono tracking-tight text-status-danger mt-1.5 tabular-nums">
            {String(offlineCount).padStart(2, '0')}
          </b>
          <small className="text-[11px] text-txt-muted block mt-0.5">
            {offlineCount > 0 ? 'Requires inspection' : 'All healthy'}
          </small>
        </div>

        <div className="spatial-stat-cell">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-txt-muted">
            <span>High Priority</span>
            <i className="ti ti-alert-triangle text-base text-status-warning" aria-hidden="true" />
          </div>
          <b className="block text-2xl md:text-[28px] font-extrabold font-mono tracking-tight text-status-warning mt-1.5 tabular-nums">
            {String(highPriorityCount).padStart(2, '0')}
          </b>
        </div>

        <div className="spatial-stat-cell">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-txt-muted">
            <span>Stream Format</span>
            <i className="ti ti-network text-base text-info" aria-hidden="true" />
          </div>
          <b className="block text-xl md:text-2xl font-extrabold font-mono tracking-tight text-info mt-2 tabular-nums">
            RTSP / Webcam
          </b>
        </div>
      </section>

      {/* Camera Directory List */}
      <section className="spatial-glass overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border-subtle">
          <h2 className="text-sm font-bold font-display text-txt-primary m-0">
            Configured Camera Directory
          </h2>
          <span className="text-xs font-semibold font-mono text-txt-muted">
            {cams.length} Total Nodes
          </span>
        </div>

        {cams.length === 0 ? (
          <div className="p-8 text-center">
            <i className="ti ti-video-off text-3xl text-txt-muted opacity-50" />
            <div className="text-xs font-bold text-txt-primary mt-2">No cameras configured</div>
          </div>
        ) : (
          <div className="divide-y divide-border-subtle bg-surface/45">
            {cams.map(c => (
              <div key={c.id} className="flex items-center gap-4 px-5 py-4 flex-wrap sm:flex-nowrap hover:bg-primary-surface/35 transition-colors">
                <i
                  className={`ti ${c.online ? 'ti-video text-primary' : 'ti-video-off text-status-danger'} text-xl shrink-0`}
                  aria-hidden="true"
                />

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <strong className="text-xs md:text-sm text-txt-primary font-bold">{c.name}</strong>
                    {isWebcamCapable(c) && (
                      <span className="text-[9px] font-mono text-info bg-info-surface px-2 py-0.5 rounded-full font-bold">
                        Webcam Node
                      </span>
                    )}
                    {isCamWebcamActive(c.id) && (
                      <span className="text-[9px] font-mono text-primary bg-primary-surface px-2 py-0.5 rounded-full font-bold">
                        Active Camera Stream
                      </span>
                    )}
                    <span className="text-[9px] font-mono text-txt-muted bg-surface/75 border border-border-subtle px-2 py-0.5 rounded-full">
                      {c.activeModelVersion ? `v${c.activeModelVersion}` : 'Model: YOLOv8n'}
                    </span>
                  </div>
                  <div className="text-[11px] text-txt-muted font-mono truncate">
                    {c.rtspUrl ? c.rtspUrl.replace(/:554.*/, ':554/****') : (isWebcamCapable(c) ? 'Browser hardware stream' : 'No RTSP URI configured')} &nbsp;·&nbsp; {c.location}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0 ml-auto">
                  <span className={`px-2.5 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider shrink-0 ${
                    c.priority === 'High' ? 'bg-status-danger-surface text-status-danger' : 'bg-status-warning-surface text-status-warning'
                  }`}>
                    {c.priority} priority
                  </span>

                  <span className={`px-2.5 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider shrink-0 ${
                    c.online ? 'bg-status-success-surface text-status-success' : 'bg-surface border border-border-subtle text-txt-muted'
                  }`}>
                    {c.online ? 'Connected' : 'Disconnected'}
                  </span>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={c.online}
                    aria-label={`Toggle power state for ${c.name}`}
                    onClick={() => handleToggleClick(c.id, c.online)}
                    className={`w-11 h-6 rounded-full cursor-pointer relative transition-colors duration-200 shrink-0 outline-none p-0.5 ${
                      c.online ? 'bg-primary' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <div className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform duration-200 ${
                      c.online ? 'translate-x-5' : 'translate-x-0'
                    }`} />
                  </button>

                  {c.id !== 'cam-1' ? (
                    <button
                      onClick={() => handleDeleteCamera(c.id, c.name)}
                      title="Remove camera node"
                      className="w-7 h-7 flex items-center justify-center rounded-lg text-txt-muted hover:text-status-danger hover:bg-status-danger-surface/60 transition-colors cursor-pointer"
                    >
                      <i className="ti ti-trash" aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="w-7 h-7 shrink-0" aria-hidden="true" />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Virtual Fence & Detection Rules */}
      <section className="spatial-glass overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13px] font-bold text-txt-primary m-0">Virtual Fence &amp; Detection Rules</h2>
            <p className="text-[11px] text-txt-muted m-0">
              Tripwires, exclusion polygons, and loiter zones enforced on live camera detections
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-surface border border-border-default text-txt-muted">
              {fenceRules.filter(r => r.enabled).length} ACTIVE / {fenceRules.length} TOTAL
            </span>
            <button
              onClick={openCreateRuleModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-white font-bold text-[11px] brand-button cursor-pointer"
            >
              <i className="ti ti-fence" aria-hidden="true" />
              <span>Add Fence Rule</span>
            </button>
          </div>
        </div>

        {fenceRules.length === 0 ? (
          <div className="p-6 text-center text-xs text-txt-muted">
            No custom rules configured. Default perimeter tripwire threshold (72% frame depth) applies until a rule is created.
          </div>
        ) : (
          <div className="divide-y divide-border-subtle">
            {fenceRules.map(rule => {
              const camLabel = cams.find(c => c.id === rule.cameraId)?.name || rule.cameraId;
              return (
                <div
                  key={rule.id}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-surface/60 transition-colors"
                >
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    rule.enabled ? 'bg-status-success shadow-[0_0_8px_rgba(16,185,129,0.5)]' : 'bg-slate-400'
                  }`} />

                  <div className="flex-1 min-w-[200px]">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-bold text-txt-primary">{rule.name}</span>
                      <span className={`font-mono text-[9.5px] font-bold px-2 py-0.5 rounded-full border uppercase ${
                        rule.severity === 'high'
                          ? 'text-status-danger bg-status-danger-surface border-status-danger/30'
                          : (rule.severity === 'med'
                              ? 'text-status-warning bg-status-warning-surface border-status-warning/30'
                              : 'text-txt-muted bg-surface border-border-default')
                      }`}>
                        {rule.severity}
                      </span>
                    </div>
                    <div className="text-[11px] text-txt-muted mt-0.5 flex flex-wrap gap-x-2.5">
                      <span>{camLabel}</span>
                      <span>· {rule.ruleType.replace('_', ' ')} ({rule.direction})</span>
                      <span>· Classes: {(rule.targetClasses || []).join(', ') || 'all'}</span>
                      <span>· Cooldown: {rule.cooldownSeconds}s</span>
                    </div>
                  </div>

                  <button
                    role="switch"
                    aria-checked={rule.enabled}
                    aria-label={`Toggle ${rule.name}`}
                    onClick={() => handleToggleRule(rule.id)}
                    className={`relative w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                      rule.enabled ? 'bg-status-success' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                      rule.enabled ? 'translate-x-5' : 'translate-x-0'
                    }`} />
                  </button>

                  <button
                    onClick={() => handleDeleteRule(rule.id, rule.name)}
                    title="Delete fence rule"
                    className="p-1.5 rounded-lg text-txt-muted hover:text-status-danger hover:bg-status-danger-surface/60 transition-colors cursor-pointer"
                  >
                    <i className="ti ti-trash" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmModal
        isOpen={Boolean(confirmTarget)}
        title="Disable Sector Camera Feed?"
        message={`Are you sure you want to disconnect ${targetCam?.name || 'this camera'}? Live AI perimeter surveillance and automated tripwire triggers will be suspended for this sector.`}
        confirmLabel="Disconnect Camera"
        cancelLabel="Keep Online"
        isDestructive={true}
        onConfirm={handleConfirmDisable}
        onCancel={() => setConfirmTarget(null)}
      />

      <ConfirmModal
        isOpen={Boolean(confirmDeleteCam)}
        title="Remove Sector Camera?"
        message={`Are you sure you want to permanently remove ${confirmDeleteCam?.name || 'this camera'}? Historical alerts will be retained in the audit log as archived-camera records.`}
        confirmLabel="Remove Camera"
        cancelLabel="Cancel"
        isDestructive={true}
        onConfirm={async () => {
          if (!confirmDeleteCam) return;
          const targetId = confirmDeleteCam.id;
          setConfirmDeleteCam(null);
          try {
            await removeCamera(targetId);
          } catch {
            // Notice handled in removeCamera
          }
        }}
        onCancel={() => setConfirmDeleteCam(null)}
      />

      <ConfirmModal
        isOpen={Boolean(confirmDeleteRule)}
        title="Delete Virtual Fence Rule?"
        message={`Delete virtual fence rule "${confirmDeleteRule?.name || ''}"? Real-time detections will no longer evaluate this perimeter rule.`}
        confirmLabel="Delete Rule"
        cancelLabel="Cancel"
        isDestructive={true}
        onConfirm={async () => {
          if (!confirmDeleteRule) return;
          const targetId = confirmDeleteRule.id;
          setConfirmDeleteRule(null);
          try {
            await deleteFenceRule(targetId);
          } catch {
            // Notice handled in deleteFenceRule
          }
        }}
        onCancel={() => setConfirmDeleteRule(null)}
      />

      {isAddModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-cam-modal-title"
          onClick={e => e.target === e.currentTarget && setIsAddModalOpen(false)}
          className="fixed inset-0 z-[200] bg-slate-950/30 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
        >
          <SpatialOverlay className="ui-dialog spatial-glass-overlay max-w-[480px] w-full my-auto max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <h3 id="add-cam-modal-title" className="text-base font-bold font-display text-txt-primary">Register Edge RTSP Camera Node</h3>
              <button
                onClick={() => setIsAddModalOpen(false)}
                aria-label="Close add camera dialog"
                className="w-8 h-8 rounded-lg text-txt-muted hover:text-txt-primary hover:bg-primary-surface/60 flex items-center justify-center"
              >
                <i className="ti ti-x" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3 pt-1">
              <div>
                <label className="block text-xs font-bold text-txt-primary mb-1">Camera Name</label>
                <input
                  type="text"
                  value={newCamName}
                  onChange={e => setNewCamName(e.target.value)}
                  placeholder="E.g. CAM-03 · West Gate RTSP"
                  className="w-full h-9 px-3 rounded-[10px] border border-border-default bg-surface/85 text-txt-primary text-xs focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-txt-primary mb-1">RTSP Stream Address</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newRtspUrl}
                    onChange={e => {
                      setNewRtspUrl(e.target.value);
                      setProbeResult(null);
                      setProbeError(null);
                    }}
                    placeholder="rtsp://192.168.1.120:554/stream1"
                    className="flex-1 h-9 px-3 rounded-[10px] border border-border-default bg-surface/85 text-txt-primary text-xs focus:border-primary focus:outline-none font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleTestStreamProbe}
                    disabled={isProbingStream}
                    className="px-3 h-9 rounded-[10px] border border-primary/40 bg-primary-surface/75 text-primary font-bold text-[11px] hover:bg-primary-surface transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                  >
                    {isProbingStream ? 'Probing...' : 'Test Stream'}
                  </button>
                </div>
                {probeResult && (
                  <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-status-success-surface border border-status-success/30 text-[11px] font-mono text-status-success">
                    Stream OK · {probeResult.detectedResolution} · {probeResult.measuredFps} FPS · {probeResult.codec}
                  </div>
                )}
                {probeError && (
                  <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-status-danger-surface border border-status-danger/30 text-[11px] font-mono text-status-danger">
                    Probe failed: {probeError}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-txt-primary mb-1">Sector / Location</label>
                  <input
                    type="text"
                    value={newLocation}
                    onChange={e => setNewLocation(e.target.value)}
                    placeholder="Perimeter Sector Bravo"
                    className="w-full h-9 px-3 rounded-[10px] border border-border-default bg-surface/85 text-txt-primary text-xs focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-txt-primary mb-1">Priority</label>
                  <select
                    value={newPriority}
                    onChange={e => setNewPriority(e.target.value as 'High' | 'Medium' | 'Low')}
                    className="w-full h-9 px-3 rounded-[10px] border border-border-default bg-surface/85 text-txt-primary text-xs focus:border-primary focus:outline-none"
                  >
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-3 border-t border-border-subtle">
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="flex-1 py-2 rounded-[10px] border border-border-default bg-surface/75 text-xs font-bold text-txt-secondary hover:bg-surface"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveCamera}
                className="flex-1 py-2 rounded-[10px] text-white font-bold text-xs brand-button cursor-pointer"
              >
                Register &amp; Connect
              </button>
            </div>
          </SpatialOverlay>
        </div>
      )}

      {isRuleModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={e => e.target === e.currentTarget && setIsRuleModalOpen(false)}
          className="fixed inset-0 z-[200] bg-slate-950/30 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
        >
          <SpatialOverlay className="ui-dialog spatial-glass-overlay max-w-[500px] w-full my-auto max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4" role="dialog" aria-label="Configure Virtual Fence Rule">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <h3 id="fence-rule-modal-title" className="text-base font-bold font-display text-txt-primary">Configure Virtual Fence Rule</h3>
              <button
                onClick={() => setIsRuleModalOpen(false)}
                aria-label="Close virtual fence dialog"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-txt-muted hover:text-txt-primary hover:bg-surface/80"
              >
                <i className="ti ti-x" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-txt-muted mb-1">Target Camera</label>
                <select
                  value={ruleCamId}
                  onChange={e => setRuleCamId(e.target.value)}
                  className="w-full px-3 py-2 rounded-[10px] border border-border-default bg-surface/80 text-xs font-semibold text-txt-primary"
                >
                  {cams.map(cam => (
                    <option key={cam.id} value={cam.id}>{cam.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-txt-muted mb-1">Rule Name *</label>
                <input
                  type="text"
                  value={ruleName}
                  onChange={e => setRuleName(e.target.value)}
                  placeholder="e.g. North Wire Tripwire"
                  className="w-full px-3 py-2 rounded-[10px] border border-border-default bg-surface/80 text-xs font-semibold text-txt-primary"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-txt-muted mb-1">Rule Type</label>
                  <select
                    value={ruleType}
                    onChange={e => {
                      const nextType = e.target.value as FenceRule['ruleType'];
                      setRuleType(nextType);
                      setRuleCoords(buildPresetCoords(nextType, ruleTripwireY));
                      setTripwireClickStep(0);
                    }}
                    className="w-full px-3 py-2 rounded-[10px] border border-border-default bg-surface/80 text-xs font-semibold text-txt-primary"
                  >
                    <option value="tripwire">Tripwire Line</option>
                    <option value="polygon_zone">Exclusion Polygon</option>
                    <option value="loiter_zone">Loiter Zone</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-txt-muted mb-1">Direction</label>
                  <select
                    value={ruleDirection}
                    onChange={e => setRuleDirection(e.target.value as FenceRule['direction'])}
                    className="w-full px-3 py-2 rounded-[10px] border border-border-default bg-surface/80 text-xs font-semibold text-txt-primary"
                  >
                    <option value="bidirectional">Bidirectional</option>
                    <option value="entry">Entry</option>
                    <option value="exit">Exit</option>
                    <option value="left_to_right">Left to Right</option>
                    <option value="right_to_left">Right to Left</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-txt-muted mb-1">
                    {ruleType === 'tripwire' ? `Tripwire Depth (${ruleTripwireY}%)` : `Zone Top Depth (${Math.max(10, ruleTripwireY - 15)}%)`}
                  </label>
                  <input
                    type="range"
                    min={15}
                    max={90}
                    value={ruleTripwireY}
                    onChange={e => {
                      const nextY = Number(e.target.value);
                      setRuleTripwireY(nextY);
                      setRuleCoords(buildPresetCoords(ruleType, nextY));
                    }}
                    className="w-full accent-primary"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-txt-muted mb-1">Cooldown (sec)</label>
                  <input
                    type="number"
                    min={5}
                    max={600}
                    value={ruleCooldown}
                    onChange={e => setRuleCooldown(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-[10px] border border-border-default bg-surface/80 text-xs font-semibold text-txt-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-txt-muted mb-1">Severity</label>
                  <select
                    value={ruleSeverity}
                    onChange={e => setRuleSeverity(e.target.value as FenceRule['severity'])}
                    className="w-full px-3 py-2 rounded-[10px] border border-border-default bg-surface/80 text-xs font-semibold text-txt-primary"
                  >
                    <option value="high">High (Critical)</option>
                    <option value="med">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-txt-muted mb-1">Target Classes</label>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {['person', 'car', 'truck', 'motorcycle'].map(cls => {
                      const active = ruleClasses.includes(cls);
                      return (
                        <button
                          key={cls}
                          type="button"
                          onClick={() => handleToggleRuleClass(cls)}
                          className={`px-2 py-1 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-primary text-primary-text border-primary'
                              : 'bg-surface/75 text-txt-muted border-border-default'
                          }`}
                        >
                          {cls}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-txt-muted m-0">
                    Interactive Calibration Canvas ({ruleType === 'tripwire' ? 'Click start & end points' : `Click vertices (${ruleCoords.length}/8)`})
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setRuleCoords(buildPresetCoords(ruleType, ruleTripwireY));
                      setTripwireClickStep(0);
                    }}
                    className="text-[10px] font-bold text-primary hover:underline cursor-pointer"
                  >
                    Reset Preset
                  </button>
                </div>
                <div className="relative w-full aspect-video rounded-[10px] border border-border-default bg-slate-950/85 overflow-hidden select-none">
                  {rulePreviewUrl && (
                    <img
                      src={rulePreviewUrl}
                      alt="Camera Calibration Preview"
                      className="absolute inset-0 w-full h-full object-fill pointer-events-none opacity-85"
                    />
                  )}
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    onClick={handleRuleCanvasClick}
                    className="relative z-10 w-full h-full cursor-crosshair select-none"
                  >
                    <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(148,163,184,0.22)" strokeWidth="0.5" strokeDasharray="2 2" />
                    <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(148,163,184,0.22)" strokeWidth="0.5" strokeDasharray="2 2" />
                    {ruleType === 'tripwire' && ruleCoords.length >= 2 && (
                      <line
                        x1={ruleCoords[0][0]}
                        y1={ruleCoords[0][1]}
                        x2={ruleCoords[1][0]}
                        y2={ruleCoords[1][1]}
                        stroke="#f43f5e"
                        strokeWidth="1.8"
                      />
                    )}
                    {ruleType !== 'tripwire' && ruleCoords.length >= 3 && (
                      <polygon
                        points={ruleCoords.map(pt => `${pt[0]},${pt[1]}`).join(' ')}
                        fill="rgba(245,158,11,0.2)"
                        stroke="#f59e0b"
                        strokeWidth="1.2"
                      />
                    )}
                    {ruleCoords.map((pt, i) => (
                      <circle key={i} cx={pt[0]} cy={pt[1]} r="2" fill="#38bdf8" />
                    ))}
                  </svg>
                </div>
                <div className="text-[10px] font-mono text-txt-muted mt-1 truncate">
                  Coords (%): {JSON.stringify(ruleCoords)}
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-3 border-t border-border-subtle">
              <button
                onClick={() => setIsRuleModalOpen(false)}
                className="flex-1 py-2 rounded-[10px] border border-border-default bg-surface/75 text-xs font-bold text-txt-secondary hover:bg-surface"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveRule}
                disabled={isSavingRule}
                className="flex-1 py-2 rounded-[10px] text-white font-bold text-xs brand-button disabled:opacity-50 cursor-pointer"
              >
                {isSavingRule ? 'Saving...' : 'Save Rule'}
              </button>
            </div>
          </SpatialOverlay>
        </div>
      )}
    </div>
  );
};
