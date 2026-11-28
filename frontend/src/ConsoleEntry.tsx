import { App } from './App';
import { AppProvider } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

export default function ConsoleEntry() {
  return <ErrorBoundary><AppProvider><App /></AppProvider></ErrorBoundary>;
}
