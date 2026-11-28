export const dashboard = '/dashboard';
export const signIn = dashboard + '#sign-in';

export const navigation = [
  { title: 'Platform', href: '#platform' },
  { title: 'Technology', href: '#experience' },
  { title: 'Features', href: '#features' },
  { title: 'How it works', href: '#workflow' },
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
    copy: 'Move from camera status to event review and archived evidence in the operator workspace.',
    detail: 'Signed-out demonstration', graphic: 'A signed-out demonstration of the actual surveillance overview, with empty camera and evidence lists.',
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
  { name: 'Overview', image: '/landing/workspace/overview.webp', alt: 'Surveillance overview with empty alert and evidence lists and camera status.',
    text: 'See camera status, recent alerts and evidence shortcuts in one view.' },
  { name: 'Event review', image: '/landing/workspace/events.webp', alt: 'Event review workspace showing filters and an empty event list.',
    text: 'Filter candidate events by source, priority and review state.' },
  { name: 'Evidence vault', image: '/landing/workspace/evidence.webp', alt: 'Evidence vault with search and filters in an empty workspace.',
    text: 'Find archived records and inspect the evidence attached to an event.' },
] as const;
