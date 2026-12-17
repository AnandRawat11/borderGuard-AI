import { useEffect, useRef, useState } from 'react';
import { supportDraft } from '../components/Contact/supportDraft';
import { Brand } from './navigation';

const capabilities = [
  ['Camera Integration & Night CLAHE', 'Connect hardware webcams, RTSP, or HTTP/HLS streams with live FPS probing and adaptive LAB-CLAHE low-light enhancement.'],
  ['Configurable Virtual Fence Rules', 'Draw custom tripwires, exclusion polygons, and loiter zones per camera with class filters and cooldown controls.'],
  ['AI Surveillance Briefing & Investigation', 'Generate structured sector briefings and correlated ±30 minute incident timelines via Gemini/Agent37 or built-in Local Analytics.'],
  ['Spoken Voice Warning Assistant', 'Announce critical weapons, intrusions, and watchlist matches aloud in English or Hindi with anti-spam cooldowns.'],
  ['Forensic Vault & RBAC Governance', 'Every alert is preserved in an AES-256-GCM encrypted, SHA-256 hash-chained ledger gated by Operator, Supervisor, and Admin roles.'],
] as const;

const TECH_SPECS = [
  'ONNX YOLOv8/v5',
  'Browser TF.js Edge',
  'RTSP / HLS Probe',
  'IR Night LAB-CLAHE',
  'Gemini & Local AI',
  'SHA-256 Audit Chain',
] as const;

export function Capabilities() {
  return <section className="bg-section bg-features" id="features" aria-labelledby="bg-features-title">
    <div className="ib-wrap bg-feature-layout">
      <div><div className="ib-kicker"><span aria-hidden="true" />Features</div>
        <h2 id="bg-features-title" className="bg-title">Built for the<br /><em>command desk.</em></h2>
      </div>
      <div className="ib-capabilities bg-capabilities">
        {capabilities.map(([title, description], i) =>
          <details key={title} open={i === 0 ? true : undefined}>
            <summary>{title}<span aria-hidden="true" /></summary>
            <p>{description}</p>
          </details>)}
      </div>
    </div>
  </section>;
}

export function Modernization() {
  return <section className="bg-section bg-modernization" aria-labelledby="bg-modernization-title">
    <div className="ib-wrap">
      <div className="ib-kicker"><span aria-hidden="true" />Camera compatibility</div>
      <h2 id="bg-modernization-title" className="bg-title">Keep the<br /><em>cameras.</em></h2>
      <table className="bg-compare" aria-label="How BorderGuard AI extends compatible CCTV workflows">
        <thead><tr>
          <th scope="col">Workflow</th><th scope="col">Traditional CCTV</th><th scope="col">With BorderGuard AI</th>
        </tr></thead>
        <tbody>
          <tr><th scope="row">Capture</th><td>Record camera footage</td><td>Process multi-cam RTSP, HLS &amp; webcam feeds with Night CLAHE</td></tr>
          <tr><th scope="row">Find a moment</th><td>Watch or scrub hours of video</td><td>Detect weapons &amp; fence breaches with voice &amp; AI briefings</td></tr>
          <tr><th scope="row">Follow up</th><td>Manually clip recordings</td><td>Inspect SHA-256 evidence &amp; correlated timelines</td></tr>
        </tbody>
      </table>
      <ul className="bg-tech-strip" aria-label="Supported platform capabilities">
        {TECH_SPECS.map(spec => <li key={spec}>{spec}</li>)}
      </ul>
    </div>
  </section>;
}

export function Closing() {
  return <section className="ib-finale bg-closing" data-bg="mountain" aria-labelledby="ib-end">
    <picture className="bg-closing-art" aria-hidden="true">
      <source media="(max-width: 650px)" srcSet="/landing/frontier/crest-mobile.webp" width="768" height="630" />
      <img src="/landing/frontier/crest.webp" width="1672" height="941" alt="" loading="lazy" decoding="async"
        onError={event => { event.currentTarget.hidden = true; }} />
    </picture>
    <div className="ib-wrap bg-closing-content">
      <h2 id="ib-end">Intelligence at<br /><em>the frontier.</em></h2>
    </div>
  </section>;
}

type InfoDoc = 'privacy' | 'terms' | 'contact';

export function Footer() {
  const [modalDoc, setModalDoc] = useState<InfoDoc | null>(null);
  const [draft, setDraft] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLAnchorElement | null>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!modalDoc || !element) return;
    element.showModal();
    const trigger = opener.current;
    return () => {
      element.close();
      trigger?.focus({ preventScroll: true });
    };
  }, [modalDoc]);

  const openModal = (doc: InfoDoc) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    opener.current = e.currentTarget;
    setDraft('');
    setModalDoc(doc);
  };

  return <>
    <footer className="bg-footer"><div className="ib-wrap bg-footer-inner">
      <Brand />
      <p>Intelligent Border Surveillance</p>
      <nav aria-label="Footer">
        <a href="/privacy" onClick={openModal('privacy')}>Privacy</a>
        <a href="/terms" onClick={openModal('terms')}>Terms</a>
        <a href="/contact" onClick={openModal('contact')}>Contact</a>
      </nav>
    </div></footer>

    {modalDoc && (
      <dialog ref={dialog} className="ib-modal-backdrop" aria-labelledby="ib-footer-modal-title"
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setModalDoc(null);
          } else if (event.key === 'Tab') {
            const items = event.currentTarget.querySelectorAll<HTMLElement>('button:enabled,a[href],input:enabled,textarea:enabled');
            const first = items[0];
            const last = items[items.length - 1];
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
          }
        }}
        onCancel={() => setModalDoc(null)}
        onClick={e => { if (e.target === e.currentTarget) setModalDoc(null); }}>
        <div className="ib-modal-card">
          <div className="ib-modal-head">
            <h2 id="ib-footer-modal-title">
              {modalDoc === 'privacy' ? 'Privacy Protocol & Data Governance'
                : modalDoc === 'terms' ? 'Security Charter & Operational Terms'
                : 'Contact & Operations Support'}
            </h2>
            <button type="button" className="ib-modal-close" aria-label="Close dialog" onClick={() => setModalDoc(null)}>✕</button>
          </div>
          <div className="ib-modal-body">
            {modalDoc === 'privacy' && (
              <>
                <h3>Data Handled &amp; Privacy Protections</h3>
                <p>BorderGuard AI processes CCTV frame streams, bounding-box tracks, incident snapshots, and cryptographic audit records. Watchlist references and evidence payloads remain encrypted at rest (AES-256-GCM).</p>
                <h3>Local Edge &amp; Browser Processing</h3>
                <p>Real-time inference executes locally on edge nodes and authorized operator browsers. Hardware camera permissions remain user-consented and revocable at any time.</p>
                <p>Governance inquiries: <a href="mailto:governance@ibvap.gov.in">governance@ibvap.gov.in</a></p>
              </>
            )}
            {modalDoc === 'terms' && (
              <>
                <h3>Operational Scope</h3>
                <p>IBVAP is an evaluation-ready perimeter surveillance platform designed for human-supervised triage. All automated detections and AI briefings remain advisory until confirmed by an authorized supervisor.</p>
                <h3>Cryptographic Audit Ledger</h3>
                <p>Alert triage transitions, Escalation actions, and Evidence exports are chained in a tamper-evident SHA-256 ledger enforced by Operator, Supervisor, and Admin RBAC.</p>
              </>
            )}
            {modalDoc === 'contact' && (
              <>
                <p><strong>Operations Desk:</strong> <a href="mailto:ops@ibvap.gov.in">ops@ibvap.gov.in</a> · <a href="tel:+911800123456">+91 1800 123 456</a></p>
                <form className="ib-modal-form" onChange={() => setDraft('')} onSubmit={e => { e.preventDefault(); setDraft(supportDraft(e.currentTarget)); }}>
                  <input required name="name" placeholder="Operator Name / Call Sign" aria-label="Your name" />
                  <input required name="email" type="email" placeholder="Operational Email" aria-label="Email address" />
                  <textarea required name="message" rows={3} placeholder="Deployment inquiry or feedback..." aria-label="Message" />
                  <button type="submit" className="ib-button ib-primary ib-small">Prepare email</button>
                </form>
                {draft && <p role="status" className="ib-modal-success">Your draft is ready. <a href={draft}>Open in your email app</a> to send it.</p>}
              </>
            )}
          </div>
        </div>
      </dialog>
    )}
  </>;
}
