export const dashboard = '/dashboard';
export const signIn = dashboard + '#sign-in';

export const navigation = [
  { title: 'Technology', href: '#experience' },
  { title: 'How it works', href: '#workflow' },
  { title: 'Platform', href: '#platform' },
  { title: 'Features', href: '#features' },
] as const;

export const chapters = [
  {
    name: 'The boundary', label: 'Intelligent border surveillance',
    title: ['Beyond the', 'boundary.'],
    copy: 'Bring existing CCTV, AI-assisted event review and digital evidence into one workspace for authorized operators.',
    detail: 'Fictional frontier', graphic: 'A surveillance camera above a fictional mountain frontier.',
  },
  {
    name: 'Intelligent vision', label: 'Intelligent vision',
    title: ['See beyond', 'recording.'],
    copy: 'Compatible cameras keep capturing video. Each feed can supply frames for analysis and review.',
    detail: 'Optical assembly', graphic: 'A conceptual exploded view of the camera’s lens and silver optical elements.',
  },
  {
    name: 'Edge analytics', label: 'Video analytics',
    title: ['Intelligence', 'at the edge.'],
    copy: 'Video analytics flag candidate events and retain their source for the person reviewing them.',
    detail: 'Processing layers', graphic: 'A conceptual processing stack with a chip between layered wafers.',
  },
  {
    name: 'The workspace', label: 'Unified awareness',
    title: ['One intelligent', 'workspace.'],
    copy: 'Move from live camera status and fence rules to AI briefings, voice warnings, and archived evidence.',
    detail: 'Command workspace', graphic: 'Surveillance overview of the BorderGuard AI operator workspace.',
  },
  {
    name: 'The frontier', label: 'Human-supervised review',
    title: ['A smarter', 'frontier.'],
    copy: 'The evidence stays linked to its source. An authorized reviewer decides what happens next.',
    detail: 'Fictional ridgeline', graphic: 'An open mountain ridgeline in a fictional frontier landscape.',
  },
] as const;

export const optics = {
  poster: '/landing/optics/poster.webp',
  desktop: 180,
  mobile: 90,
};
export type FrameSize = 'desktop' | 'mobile';
export function frameUrl(size: FrameSize, index: number) {
  return `/landing/optics/${size}/frame-${String(index).padStart(3, '0')}.webp`;
}

export const views = [
  { name: 'Overview', image: '/landing/workspace/overview.webp', alt: 'Surveillance overview workspace showing active camera feeds, alert filters, and evidence shortcuts.',
    text: 'Monitor live camera status, recent alerts, and tactical shortcuts from one view.' },
  { name: 'Event review', image: '/landing/workspace/events.webp', alt: 'Event review workspace showing multi-filter triage across source, severity, and lifecycle state.',
    text: 'Filter candidate detections by source, severity, fence rule, and review disposition.' },
  { name: 'Evidence vault', image: '/landing/workspace/evidence.webp', alt: 'Forensic evidence vault with SHA-256 ledger verification, search, and CSV export.',
    text: 'Verify SHA-256 evidence records, inspect snapshots, and export audit trails.' },
] as const;
