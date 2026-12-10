import React, { useState } from 'react';
import { CamViewport } from './CamViewport';
import { AlertsPanel } from './AlertsPanel';

export const LiveMonitor: React.FC = () => {
  const [alertsCollapsed, setAlertsCollapsed] = useState(false);

  return (
    <div className="flex-1 flex flex-col md:flex-row overflow-hidden min-h-0 min-w-0">
      <CamViewport
        alertsCollapsed={alertsCollapsed}
        onToggleAlerts={() => setAlertsCollapsed(prev => !prev)}
      />
      {!alertsCollapsed && (
        <AlertsPanel onCollapse={() => setAlertsCollapsed(true)} />
      )}
    </div>
  );
};
