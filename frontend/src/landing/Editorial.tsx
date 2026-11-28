import { Brand, Launch } from './navigation';

const capabilities = [
  ['Camera integration', 'Connect compatible video sources and inspect the status of each camera.'],
  ['Event review', 'Find a flagged event by camera or time, review its context and record an outcome.'],
  ['Digital evidence', 'Open available snapshots, archived records and their audit information.'],
  ['Access and oversight', 'Your assigned permissions determine which cameras, events and evidence you can access.'],
] as const;

export function Capabilities() {
  return <section className="bg-section bg-features" id="features" aria-labelledby="bg-features-title">
    <div className="ib-wrap bg-feature-layout">
      <div><div className="ib-kicker"><span aria-hidden="true" />Features</div>
        <h2 id="bg-features-title" className="bg-title">Tools for the<br />review team.</h2>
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
      <h2 id="bg-modernization-title" className="bg-title">Keep the cameras.</h2>
      <table className="bg-compare" aria-label="How BorderGuard AI extends compatible CCTV workflows">
        <thead><tr>
          <th scope="col">Workflow</th><th scope="col">Traditional CCTV</th><th scope="col">With BorderGuard AI</th>
        </tr></thead>
        <tbody>
          <tr><th scope="row">Capture</th><td>Record camera footage</td><td>Process compatible camera feeds</td></tr>
          <tr><th scope="row">Find a moment</th><td>Watch or search footage</td><td>Review AI-flagged events</td></tr>
          <tr><th scope="row">Follow up</th><td>Locate recordings for review</td><td>Inspect linked evidence and record a decision</td></tr>
        </tbody>
      </table>
    </div>
  </section>;
}

export function Closing() {
  return <section className="ib-finale bg-closing" aria-labelledby="ib-end">
    <picture className="bg-closing-art" aria-hidden="true">
      <source media="(max-width: 650px)" srcSet="/landing/frontier/crest-mobile.webp" width="768" height="630" />
      <img src="/landing/frontier/crest.webp" width="1672" height="941" alt="" loading="lazy" decoding="async"
        onError={event => { event.currentTarget.hidden = true; }} />
    </picture>
    <div className="ib-wrap bg-closing-content">
      <h2 id="ib-end">Intelligence at<br />the frontier.</h2>
      <Launch />
    </div>
  </section>;
}

export function Footer() {
  return <footer className="bg-footer"><div className="ib-wrap bg-footer-inner">
    <Brand />
    <p>Intelligent Border Surveillance</p>
    <nav aria-label="Footer"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/contact">Contact</a></nav>
  </div></footer>;
}
