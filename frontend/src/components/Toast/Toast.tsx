import React, { useEffect } from 'react';
import { SpatialOverlay } from '../Spatial/MotionPrimitives';

interface ToastProps {
  notice: { type: 'error' | 'success'; message: string };
  onDismiss: () => void;
}

export const Toast: React.FC<ToastProps> = ({ notice, onDismiss }) => {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, 5000);
    return () => window.clearTimeout(timer);
  }, [notice, onDismiss]);

  const isError = notice.type === 'error';

  return (
    <div className="fixed top-2 left-1/2 -translate-x-1/2 z-[500] max-w-[min(92vw,34rem)] pointer-events-none">
      <SpatialOverlay
        role="status"
        aria-label="System Notification"
        className={`ui-popover spatial-glass-overlay pointer-events-auto flex items-center gap-2.5 px-3.5 py-2 shadow-elevated ${
          isError ? 'border-status-danger-border text-status-danger' : 'border-status-success-border text-status-success'
        }`}
      >
        <i className={`ti ${isError ? 'ti-alert-circle' : 'ti-circle-check'} text-lg shrink-0`} aria-hidden="true" />
        <span className="text-xs text-txt-primary font-medium">{notice.message}</span>
        <button
          type="button"
          onClick={onDismiss}
          className="text-txt-muted hover:text-txt-primary transition-colors p-0.5 ml-1"
          aria-label="Dismiss notification"
        >
          <i className="ti ti-x text-sm" />
        </button>
      </SpatialOverlay>
    </div>
  );
};
