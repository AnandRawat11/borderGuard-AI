import { useState } from 'react';

const stages = [
  { name: 'Compatible CCTV', icon: 'device-cctv', title: 'Start with an existing camera.', detail: 'Each compatible video source keeps its own identity in the workspace.' },
  { name: 'Video processing', icon: 'scan', title: 'Prepare the frames.', detail: 'The video worker reads frames from the configured source and prepares them for analysis.' },
  { name: 'AI-assisted analytics', icon: 'cpu', title: 'Flag a candidate event.', detail: 'Detections and configured rules flag moments for review, along with their camera and time.' },
  { name: 'Event review', icon: 'clipboard-list', title: 'Examine the context.', detail: 'An authorized reviewer can inspect the available snapshot, source and event history.' },
  { name: 'Human verification', icon: 'user-check', title: 'Leave the decision to a person.', detail: 'A reviewer can acknowledge or resolve an event, or record a false positive.' },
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
