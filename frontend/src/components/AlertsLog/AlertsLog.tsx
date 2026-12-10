import React from 'react';
import { AlertFeedView } from './AlertFeedView';

interface AlertsLogProps {
  mode?: 'alerts' | 'vault';
}

export const AlertsLog: React.FC<AlertsLogProps> = () => {
  return <AlertFeedView />;
};
