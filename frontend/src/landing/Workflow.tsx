import { useEffect, useRef, useState } from 'react';

const steps = [
  { name: 'CCTV', icon: 'device-cctv', title: 'Begin with the feed.', text: 'A compatible camera supplies the video. Each feed retains its own identity in the workspace.' },
  { name: 'Video processing', icon: 'scan', title: 'Prepare the frames.', text: 'The video worker reads frames from the configured source and prepares them for analysis.' },
  { name: 'AI analytics', icon: 'cpu', title: 'Flag a candidate event.', text: 'Detections and configured rules can create a reviewable event, linked to its camera and time.' },
  { name: 'Event review', icon: 'clipboard-list', title: 'Review the context.', text: 'A reviewer opens the event and examines the available snapshot, source and history.' },
  { name: 'Human verification', icon: 'user-check', title: 'Leave the decision to a person.', text: 'The reviewer can acknowledge or resolve the event, or record a false positive.' },
] as const;

export function Workflow() {
  const section = useRef<HTMLElement>(null);
  const [step, setStep] = useState(0);
  const chosen = useRef(false);
  useEffect(() => {
    const node = section.current!;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let visible = false;
    const update = () => {
      frame = 0;
      if (chosen.current || motion.matches || document.hidden) return;
      const rect = node.getBoundingClientRect();
      const progress = (innerHeight * .8 - rect.top) / (rect.height * .7 + innerHeight * .25);
      setStep(Math.min(4, Math.max(0, Math.floor(progress * 5))));
    };
    const scroll = () => { if (visible && !chosen.current && !frame) frame = requestAnimationFrame(update); };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) scroll(); });
    observer.observe(node);
    window.addEventListener('scroll', scroll, { passive: true });
    return () => { observer.disconnect(); cancelAnimationFrame(frame); window.removeEventListener('scroll', scroll); };
  }, []);
  return <section className="ib-section ib-workflow" id="workflow" ref={section}>
    <div className="ib-wrap">
      <div className="ib-kicker"><span />How it works</div>
      <div className="ib-section-head"><h2>From feed to review.</h2><p>Follow a frame through the platform’s five-stage workflow.</p></div>
      <div className="ib-flow-line" role="group" aria-label="Explore workflow stages">
        {steps.map((item, i) => <button key={item.name} onClick={() => { chosen.current = true; setStep(i); }}
          aria-controls="ib-step-detail" aria-pressed={step === i} data-passed={i < step}>
          <span className="ib-node"><i className={'ti ti-' + item.icon} aria-hidden="true" /></span>
          <span className="ib-node-label">{item.name}</span>
        </button>)}
      </div>
      <div className="ib-step-detail" id="ib-step-detail" aria-live={chosen.current ? 'polite' : 'off'}>
        <span className="ib-step-num">0{step + 1} / 05</span><div><h3>{steps[step].title}</h3><p>{steps[step].text}</p></div>
      </div>
    </div>
  </section>;
}
