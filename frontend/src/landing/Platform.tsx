import { useEffect, useRef, useState } from 'react';
import { views } from './content';

export function Platform() {
  const [view, setView] = useState(0);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const item = views[view];
  useEffect(() => {
    const node = ref.current!;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false;
    let raf = 0;
    const position = () => {
      raf = 0;
      const t = Math.max(0, Math.min(1, (innerHeight - node.getBoundingClientRect().top) / innerHeight));
      node.style.setProperty('--ib-view-in', String(media.matches ? 1 : t));
    };
    const scroll = () => { if (visible && !document.hidden && !raf) raf = requestAnimationFrame(position); };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; scroll(); });
    observer.observe(node);
    media.addEventListener('change', scroll);
    window.addEventListener('scroll', scroll, { passive: true });
    return () => { cancelAnimationFrame(raf); observer.disconnect(); window.removeEventListener('scroll', scroll); media.removeEventListener('change', scroll); };
  }, []);
  function choose(i: number) { setView(i); setFailed(false); }
  return <section id="platform" className="ib-section ib-platform"><div className="ib-wrap">
    <div className="ib-kicker"><span />The platform</div>
    <div className="ib-section-head"><h2>Inside the workspace.</h2><p>Explore three views from the existing IBVAP console.</p></div>
    <div className="ib-view-switch" role="group" aria-label="Workspace previews">
      {views.map((v, i) => <button key={v.name} aria-pressed={view === i} aria-controls="ib-view-preview" onClick={() => choose(i)}>{v.name}</button>)}
    </div>
    <figure id="ib-view-preview" className="ib-view" ref={ref}>
      <div className="ib-screen">
        {failed ? <div className="ib-image-error"><p>The {item.name.toLowerCase()} preview could not load.</p>
          <a href={['/dashboard', '/alerts', '/vault'][view]}>Open this workspace view</a></div> :
          <img key={item.image} src={item.image} alt={item.alt} width="1440" height="900" loading="lazy" decoding="async" onError={() => setFailed(true)} />}
      </div>
      <figcaption><span aria-live="polite">{item.text}</span><small>Captured from an empty workspace</small></figcaption>
    </figure>
  </div></section>;
}
