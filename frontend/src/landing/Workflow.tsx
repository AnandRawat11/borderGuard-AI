import { useState } from 'react';

const stages = [
  { name: 'Compatible CCTV', icon: 'device-cctv', title: 'Connect RTSP, HLS or webcam feeds.', detail: 'Live stream probing verifies FPS and resolution while maintaining camera health and tamper screening.' },
  { name: 'Night-ready ingest', icon: 'scan', title: 'Enhance low-light frames automatically.', detail: 'Optional IR Night mode runs adaptive LAB-CLAHE contrast enhancement before object inference.' },
  { name: 'AI & Fence rules', icon: 'cpu', title: 'Detect threats & fence crossings.', detail: 'ONNX YOLOv8/v5 + Temporal Weapon Verification evaluate per-camera tripwires and polygon zones.' },
  { name: 'Voice & AI brief', icon: 'clipboard-list', title: 'Alert with spoken warnings & briefings.', detail: 'Instant English/Hindi voice warnings announce threats while Gemini or Local Analytics summarize patterns.' },
  { name: 'Human audit vault', icon: 'user-check', title: 'Keep final decisions under supervisor review.', detail: 'Operators inspect SHA-256 signed evidence snapshots, correlate incidents, and record triage outcomes.' },
] as const;

export function Workflow() {
  const [index, setIndex] = useState(0);
  const active = stages[index];

  return <section id="workflow" className="bg-section bg-workflow" aria-labelledby="bg-workflow-title">
    <div className="ib-wrap">
      <div className="ib-kicker"><span aria-hidden="true" />How it works</div>
      <h2 id="bg-workflow-title" className="bg-title">From feed to review.</h2>
      <div className="ib-flow-line bg-stages" role="group" aria-label="Explore workflow stages">
        {stages.map((item, i) => <button
          key={item.name} type="button" className="bg-stage" aria-pressed={i === index}
          aria-controls="ib-step-detail" onClick={() => setIndex(i)}>
          <span className="bg-stage-track" aria-hidden="true">
            <i className={'ti ti-' + item.icon} />
          </span>
          <span className="bg-stage-name">{item.name}</span>
        </button>)}
      </div>
      <div id="ib-step-detail" className="ib-step-detail bg-stage-detail" aria-live="polite" aria-atomic="true">
        <span className="bg-index" aria-hidden="true">0{index + 1} / 05</span>
        <div><h3>{active.title}</h3><p>{active.detail}</p></div>
      </div>
    </div>
  </section>;
}
