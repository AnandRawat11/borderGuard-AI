import { useEffect } from 'react';
import { Navigation } from './navigation';
import { Cinema } from './Cinema';
import { Platform } from './Platform';
import { Workflow } from './Workflow';
import { Capabilities, Closing, Footer, Modernization } from './Editorial';
import './landing.css';
import './cinema.css';
import './sections.css';

export default function LandingPage() {
  useEffect(() => {
    // Restore landing anchors when the page is opened directly from the console.
    const hash = window.location.hash.slice(1);
    if (hash) document.getElementById(hash)?.scrollIntoView({ behavior: 'instant' });
  }, []);

  return <div id="top" className="ib-landing">
    <a className="ib-skip" href="#workflow">Skip cinematic experience</a>
    <div id="ib-start" aria-hidden="true" />
    <Navigation />
    <main>
      <Cinema />
      <Workflow />
      <Platform />
      <Capabilities />
      <Modernization />
      <Closing />
    </main>
    <Footer />
  </div>;
}
