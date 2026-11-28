import { useEffect } from 'react';
import { Brand, Launch, Navigation } from './navigation';
import { Cinema } from './Cinema';
import { Platform } from './Platform';
import { Workflow } from './Workflow';
import { frameUrl } from './content';
import './landing.css';

const capabilities = [
  ['Camera integration', 'Bring compatible video sources into the camera workspace and inspect their connection status.'],
  ['AI-assisted event review', 'Open candidate events with their source and time. A reviewer records the outcome.'],
  ['Digital evidence', 'Review available snapshots, archived records and their linked audit information.'],
  ['Centralized management', 'Move between cameras, events and evidence with the access assigned to your account.'],
];

function Capabilities() {
  return <section className="ib-section" id="features"><div className="ib-wrap ib-editorial">
    <div><div className="ib-kicker"><span />Features</div><h2>Tools for the<br />review team.</h2></div>
    <div className="ib-capabilities">{capabilities.map(([title, copy], i) =>
      <details key={title} open={i === 0 ? true : undefined}><summary>{title}<i aria-hidden="true" /></summary><p>{copy}</p></details>
    )}</div>
  </div></section>;
}

function Modernization() {
  return <section className="ib-section ib-compare" aria-labelledby="ib-compare-heading"><div className="ib-wrap">
    <div className="ib-kicker"><span />Existing CCTV</div>
    <div className="ib-section-head"><h2 id="ib-compare-heading">Keep the cameras.<br /><em>Upgrade the intelligence.</em></h2>
      <p>Compatible feeds can support software-based analytics with the cameras already in place.</p></div>
    <table><thead><tr><th scope="col">Workflow</th><th scope="col">Traditional CCTV</th><th scope="col">With IBVAP</th></tr></thead>
      <tbody>
        <tr><th scope="row">Capture</th><td>Camera footage</td><td>Compatible existing feeds</td></tr>
        <tr><th scope="row">Find a moment</th><td>Watch or search footage</td><td>Review AI-flagged events</td></tr>
        <tr><th scope="row">Follow up</th><td>Locate recordings for review</td><td>Open linked evidence and record a decision</td></tr>
      </tbody></table>
  </div></section>;
}

export default function LandingPage() {
  useEffect(() => {
    document.title = 'IBVAP — Spatial Intelligence';
    // Hash links remain usable when arriving directly or returning from the console.
    const hash = location.hash.slice(1);
    if (hash) document.getElementById(hash)?.scrollIntoView({ behavior: 'instant' });
  }, []);
  return <div id="top" className="ib-landing">
    <a className="ib-skip" href="#workflow">Skip cinematic experience</a>
    <div id="ib-start" aria-hidden="true" />
    <Navigation />
    <main><Cinema /><Workflow /><Platform /><Capabilities /><Modernization />
      <section className="ib-finale" aria-labelledby="ib-end"><div className="ib-wrap ib-finale-inner">
        <div><div className="ib-kicker"><span />Experience IBVAP</div>
          <h2 id="ib-end">A smarter way<br />to <em>see.</em></h2><Launch /></div>
        <picture><source media="(max-width: 850px)" srcSet={frameUrl('mobile', 89)} />
          <img src={frameUrl('desktop', 179)} alt="" width="800" height="800" loading="lazy" decoding="async" /></picture>
      </div></section>
    </main>
    <footer className="ib-wrap ib-footer">
      <div><Brand /><p>Intelligent Border Video Analytics Platform</p></div>
      <nav aria-label="Footer"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/contact">Contact</a></nav>
    </footer>
  </div>;
}
