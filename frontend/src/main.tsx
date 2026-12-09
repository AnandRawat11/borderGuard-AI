import React from 'react';
import ReactDOM from 'react-dom/client';

// Older console history entries used "/" for Overview. Keep them reloadable.
const publicEntry = ['/', '/index.html'].includes(window.location.pathname)
  && window.history.state?.page !== 'dashboard';
const root = ReactDOM.createRoot(document.getElementById('root')!);
const entries = {
  landing: () => import('./landing/LandingPage'),
  console: () => import('./ConsoleEntry'),
};
if (publicEntry) {
  const poster = document.createElement('link');
  poster.rel = 'preload';
  poster.as = 'image';
  poster.fetchPriority = 'high';
  poster.href = matchMedia('(max-width: 850px)').matches
    ? '/landing/frontier/camera-mobile.webp' : '/landing/frontier/camera.webp';
  document.head.appendChild(poster);
} else {
  document.title = 'IBVAP | Intelligent Border Video Analytics Platform';
  document.querySelector('link[rel="icon"]')?.setAttribute('href', '/landing/logo-emblem.png');
  document.querySelector('meta[name="description"]')?.setAttribute('content',
    'IBVAP command center for monitoring camera feeds, reviewing security alerts, and inspecting forensic evidence.');
}
entries[publicEntry ? 'landing' : 'console']()
  .then(({ default: Page }) => root.render(<React.StrictMode><Page /></React.StrictMode>))
  .catch(() => root.render(<main role="alert">
    <h1>{publicEntry ? 'BorderGuard AI' : 'IBVAP'} could not load this page.</h1>
    <button onClick={() => location.reload()}>Try again</button>{' '}
    {publicEntry && <a href="/dashboard">Launch Dashboard</a>}
  </main>));
