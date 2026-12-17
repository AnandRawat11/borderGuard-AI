import { useState } from 'react';

const stages = [
  {
    name: 'Multi-cam ingest',
    icon: 'device-cctv',
    title: 'Sync RTSP, HLS and live webcam feeds.',
    detail: 'Live stream probing verifies FPS, resolution and connection health across all active cameras simultaneously.',
  },
  {
    name: 'Night & frame prep',
    icon: 'scan',
    title: 'Enhance low-light feeds and screen tampering.',
    detail: 'Optional IR Night mode applies LAB-CLAHE contrast balancing while screening incoming frames for blackouts or obstruction.',
  },
  {
    name: 'AI & fence rules',
    icon: 'cpu',
    title: 'Detect threats, track targets and check fence zones.',
    detail: 'YOLOv8/v5 inference, multi-object tracking and temporal weapon checks run against per-camera tripwires and exclusion polygons.',
  },
  {
    name: 'Real-time alert & brief',
    icon: 'bell-ringing',
    title: 'Dispatch live alerts, voice warnings and AI briefings.',
    detail: 'Critical detections trigger WebSocket alerts with English or Hindi spoken warnings while Gemini or Local Analytics summarize patterns.',
  },
  {
    name: 'Human audit vault',
    icon: 'user-check',
    title: 'Review signed evidence under supervisor control.',
    detail: 'Operators inspect SHA-256 verified snapshots, correlate related events and record final triage decisions in the ledger.',
  },
] as const;

export function Workflow() {
  const [index, setIndex] = useState(0);
  const active = stages[index];

  return <section id="workflow" className="bg-section bg-workflow" aria-labelledby="bg-workflow-title">
    <div className="ib-wrap">
      <div className="ib-kicker"><span aria-hidden="true" />How it works</div>
      <h2 id="bg-workflow-title" className="bg-title">From feed to<br /><em>review.</em></h2>
      <div className="ib-flow-line bg-stages" role="group" aria-label="Explore workflow stages">
        {stages.map((item, i) => {
          const state = i < index ? 'complete' : i === index ? 'active' : 'upcoming';
          return <button
            key={item.name} type="button" className="bg-stage" data-state={state} aria-pressed={i === index}
            aria-controls="ib-step-detail" onClick={() => setIndex(i)}>
            <span className="bg-stage-track" aria-hidden="true">
              <i className={'ti ti-' + item.icon} />
            </span>
            <span className="bg-stage-name">{item.name}</span>
          </button>;
        })}
      </div>
      <div id="ib-step-detail" className="ib-step-detail bg-stage-detail" aria-live="polite" aria-atomic="true">
        <span className="bg-index" aria-hidden="true">0{index + 1} / 05</span>
        <div><h3>{active.title}</h3><p>{active.detail}</p></div>
      </div>
    </div>
  </section>;
}
