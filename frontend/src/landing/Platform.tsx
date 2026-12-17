import { useState } from 'react';
import { views } from './content';

const routes = ['/dashboard', '/alerts', '/vault'] as const;

export function Platform() {
  const [view, setView] = useState(0);
  const [failedImage, setFailedImage] = useState('');
  const item = views[view];
  const failed = failedImage === item.image;

  return <section id="platform" className="bg-section bg-platform" aria-labelledby="bg-platform-title">
    <div className="ib-wrap">
      <div className="ib-kicker"><span aria-hidden="true" />The platform</div>
      <div className="bg-platform-head">
        <h2 id="bg-platform-title" className="bg-title">Inside the<br /><em>workspace.</em></h2>
        <div className="ib-view-switch bg-view-switch" role="group" aria-label="Workspace previews">
          {views.map((entry, i) => <button key={entry.name} type="button"
            aria-pressed={i === view} aria-controls="ib-view-preview" onClick={() => {
              setFailedImage('');
              setView(i);
            }}>{entry.name}</button>)}
        </div>
      </div>
      <figure className="bg-preview" id="ib-view-preview">
        <div className="bg-screen-mount">
          <div className="ib-screen bg-screen" role="region" aria-label={item.name + ' demonstration image'}
            tabIndex={failed ? undefined : 0}>
            {failed ? <div className="bg-preview-error">
              <p>The {item.name.toLowerCase()} preview could not load.</p>
              <a href={routes[view]}>Open this workspace view</a>
            </div> : <img key={item.image} src={item.image} width="1440" height="900"
              alt={item.alt} loading="lazy" decoding="async" onError={() => setFailedImage(item.image)} />}
          </div>
        </div>
        <figcaption>
          <div className="bg-caption-copy"><span className="bg-caption-label">Demonstration view</span>
            <span aria-live="polite">{item.text}</span>
          </div>
          {!failed && <a href={item.image} target="_blank" rel="noopener noreferrer"
            aria-label={'View full-size ' + item.name.toLowerCase() + ' image in a new tab'}>View full size</a>}
        </figcaption>
      </figure>
    </div>
  </section>;
}
