import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { parseUtcTimestamp } from '../../services/api';

const SLA_WINDOW_SECONDS = 300;

function formatCompactEventId(id: string): string {
  const match = /^EVT-\d{14}-([A-Z0-9]+)$/i.exec(id);
  if (match) return `#${match[1].slice(0, 8)}`;
  return id;
}

function formatHeadlineDetail(detail: string, camName?: string): string {
  if (!camName) return detail;
  const escaped = camName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return detail.replace(new RegExp(`\\s+on\\s+${escaped}(?=\\s|$)`, 'i'), '');
}

export const EmergencyAlertBanner: React.FC = () => {
  const {
    activeCriticalAlert,
    dismissCriticalBanner,
    updateAlertState,
    openLightbox,
    openPatrolModal,
    escalateAlert
  } = useApp();

  const [slaSecondsRemaining, setSlaSecondsRemaining] = useState<number>(SLA_WINDOW_SECONDS);

  useEffect(() => {
    if (!activeCriticalAlert) {
      setSlaSecondsRemaining(SLA_WINDOW_SECONDS);
      return;
    }

    const alertTime = parseUtcTimestamp(activeCriticalAlert.ts).getTime();
    const deadlineTime = alertTime + SLA_WINDOW_SECONDS * 1000;

    const updateTimer = () => {
      const remaining = Math.min(
        SLA_WINDOW_SECONDS,
        Math.max(0, Math.floor((deadlineTime - Date.now()) / 1000))
      );
      setSlaSecondsRemaining(remaining);
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [activeCriticalAlert]);

  if (!activeCriticalAlert) return null;

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const isSlaBreached = slaSecondsRemaining <= 0;
  const compactId = formatCompactEventId(activeCriticalAlert.id);
  const headline = formatHeadlineDetail(activeCriticalAlert.detail, activeCriticalAlert.camName);

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="shrink-0 px-3 sm:px-4 pt-2 pb-1 relative z-30"
    >
      <div className="max-w-[1920px] mx-auto rounded-2xl border border-status-danger-border/80 bg-status-danger-surface/85 backdrop-blur-md shadow-card overflow-hidden relative">
        <div className="h-[2px] w-full bg-gradient-to-r from-status-danger via-status-danger/60 to-transparent" />

        <div className="px-3.5 py-2.5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2.5">
          {/* Left: Alert Icon, Metadata Pills & Headline */}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="relative w-9 h-9 rounded-xl bg-status-danger/15 border border-status-danger-border/80 text-status-danger flex items-center justify-center shrink-0">
              <i className="ti ti-shield-exclamation text-lg" />
              <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-status-danger ring-2 ring-surface animate-pulse" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-status-danger text-white text-[10px] font-extrabold uppercase tracking-wider shrink-0">
                  Critical
                </span>
                <span
                  className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-surface/90 border border-status-danger-border/60 text-status-danger truncate max-w-[240px]"
                  title={activeCriticalAlert.camName}
                >
                  {activeCriticalAlert.camName}
                </span>
                {activeCriticalAlert.location && (
                  <span className="text-[11px] text-txt-secondary hidden md:inline truncate max-w-[180px]">
                    · {activeCriticalAlert.location}
                  </span>
                )}
                <span
                  className="font-mono text-[11px] font-medium text-txt-muted hidden sm:inline"
                  title={activeCriticalAlert.id}
                >
                  {compactId}
                </span>
              </div>

              <div
                className="text-[13px] sm:text-sm font-bold text-txt-primary truncate mt-0.5"
                title={activeCriticalAlert.detail}
              >
                {headline}
              </div>
            </div>
          </div>

          {/* Right: SLA Pill + Unified Tactical Actions + Dismiss */}
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between xl:justify-end gap-2 shrink-0">
            <div
              className={`h-8 px-2.5 rounded-xl bg-surface/90 border flex items-center gap-1.5 shrink-0 ${
                isSlaBreached ? 'border-status-danger-border text-status-danger' : 'border-border-default text-txt-secondary'
              }`}
              title="5-minute critical response SLA"
            >
              <i className={`ti ti-clock-hour-4 text-xs ${isSlaBreached ? 'text-status-danger animate-pulse' : 'text-status-warning'}`} />
              <span className="text-[11px] font-semibold text-txt-muted hidden sm:inline">SLA</span>
              <span className={`font-mono text-xs font-extrabold tabular-nums ${isSlaBreached ? 'text-status-danger' : 'text-status-warning'}`}>
                {isSlaBreached ? 'Exceeded' : formatTimer(slaSecondsRemaining)}
              </span>
            </div>

            <div className="hidden sm:block h-5 w-px bg-status-danger-border/50" aria-hidden="true" />

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => updateAlertState(activeCriticalAlert.id, 'acknowledged')}
                className="h-8 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-all cursor-pointer shrink-0"
              >
                <i className="ti ti-check text-sm" />
                <span>Acknowledge</span>
              </button>

              <button
                type="button"
                onClick={() => openPatrolModal(activeCriticalAlert)}
                className="h-8 px-3 rounded-xl bg-surface/95 hover:bg-surface text-txt-primary text-xs font-semibold border border-border-default transition-all cursor-pointer inline-flex items-center gap-1.5 shrink-0"
              >
                <i className="ti ti-send text-sm text-primary" />
                <span>Dispatch QRT</span>
              </button>

              <button
                type="button"
                onClick={() => openLightbox(activeCriticalAlert.id)}
                className="h-8 px-2.5 rounded-xl bg-surface/95 hover:bg-surface text-txt-primary text-xs font-semibold border border-border-default transition-all cursor-pointer inline-flex items-center gap-1.5 shrink-0"
                title="Inspect evidentiary snapshot"
              >
                <i className="ti ti-photo-scan text-sm text-txt-secondary" />
                <span className="hidden sm:inline">Evidence</span>
              </button>

              <button
                type="button"
                onClick={() => escalateAlert(activeCriticalAlert.id, 'tactical_team', 'Urgent critical breach escalation via Emergency HUD')}
                className="h-8 px-2.5 rounded-xl bg-surface/95 hover:bg-status-danger-surface text-status-danger text-xs font-bold border border-status-danger-border transition-all cursor-pointer inline-flex items-center gap-1.5 shrink-0"
                title="Escalate to Sector Commander / Quick Reaction Force"
              >
                <i className="ti ti-arrow-badge-up text-sm" />
                <span className="hidden sm:inline">Escalate</span>
              </button>

              <button
                type="button"
                onClick={dismissCriticalBanner}
                className="h-8 w-8 rounded-xl bg-surface/85 hover:bg-surface text-txt-secondary hover:text-txt-primary border border-border-default/80 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                aria-label="Dismiss banner"
                title="Dismiss alert banner"
              >
                <i className="ti ti-x text-sm" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
