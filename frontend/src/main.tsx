import React from 'react';
import ReactDOM from 'react-dom/client';
import { frameUrl, optics } from './landing/content';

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
  poster.href = matchMedia('(max-width: 850px), (max-height: 530px), (prefers-reduced-motion: reduce)').matches
    ? frameUrl('mobile', 0) : optics.poster;
  document.head.appendChild(poster);
}
entries[publicEntry ? 'landing' : 'console']()
  .then(({ default: Page }) => root.render(<React.StrictMode><Page /></React.StrictMode>))
  .catch(() => root.render(<main role="alert">
    <h1>IBVAP could not load this page.</h1>
    <button onClick={() => location.reload()}>Try again</button>{' '}
    {publicEntry && <a href="/dashboard">Launch Dashboard</a>}
  </main>));
