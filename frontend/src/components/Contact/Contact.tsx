import React, { useState } from 'react';
import { supportDraft } from './supportDraft';
import { PageHeader } from '../PageHeader';

export const Contact: React.FC = () => {
  const [draft, setDraft] = useState('');

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setDraft(supportDraft(event.currentTarget));
  };

  return (
    <div className="flex-1 overflow-y-auto px-5 md:px-8 py-5 md:py-6 max-w-[1560px] w-full mx-auto space-y-5 bg-transparent text-txt-primary">
      <div className="max-w-[880px] mx-auto space-y-5">
        <PageHeader icon="ti-phone" title="Tactical support" />

        <div className="grid md:grid-cols-[0.85fr_1.15fr] gap-5">
          <section className="spatial-glass p-5 h-fit space-y-3">
            <h2 className="text-xs font-bold font-display text-txt-primary uppercase tracking-wider pb-2.5 border-b border-border-subtle">
              Operations Desk
            </h2>
            <a className="flex items-center gap-2.5 text-xs text-primary hover:underline font-semibold" href="mailto:ops@ibvap.gov.in">
              <i className="ti ti-mail text-sm" /> ops@ibvap.gov.in
            </a>
            <a className="flex items-center gap-2.5 text-xs text-primary hover:underline font-semibold" href="tel:+911800123456">
              <i className="ti ti-phone text-sm" /> +91 1800 123 456
            </a>
            <div className="pt-3 border-t border-border-subtle text-xs text-txt-muted leading-relaxed">
              Command Headquarters: Border Operations Center, BOP Sector Alpha, Western Command.
            </div>
          </section>

          <form onSubmit={submit} onChange={() => setDraft('')} className="spatial-glass p-5 space-y-3.5">
            <h2 className="text-xs font-bold font-display text-txt-primary uppercase tracking-wider pb-2.5 border-b border-border-subtle">
              Transmit Dispatch Note
            </h2>
            <input
              required
              name="name"
              placeholder="Your Operator Name / Call Sign"
              aria-label="Your name"
              className="w-full bg-surface/85 border border-border-default rounded-[10px] px-3.5 py-2 text-xs text-txt-primary outline-none focus:border-primary"
            />
            <input
              required
              type="email"
              name="email"
              placeholder="Operational Email Address"
              aria-label="Email address"
              className="w-full bg-surface/85 border border-border-default rounded-[10px] px-3.5 py-2 text-xs text-txt-primary outline-none focus:border-primary"
            />
            <textarea
              required
              name="message"
              placeholder="Deployment inquiry or incident feedback..."
              aria-label="Message"
              rows={4}
              className="w-full bg-surface/85 border border-border-default rounded-[10px] px-3.5 py-2 text-xs text-txt-primary outline-none focus:border-primary resize-y"
            />
            <button
              type="submit"
              className="px-5 py-2.5 rounded-[10px] brand-button text-white text-xs font-bold transition-all cursor-pointer"
            >
              Prepare email
            </button>
            {draft && (
              <p role="status" className="text-xs text-txt-secondary">
                Your draft is ready. <a className="text-primary underline" href={draft}>Open in your email app</a> to send it.
              </p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};
