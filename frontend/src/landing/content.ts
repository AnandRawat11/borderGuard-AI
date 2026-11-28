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
    name: 'Intelligence core', label: 'Spatial intelligence',
    title: ['Intelligence', 'in every ', 'frame.'],
    copy: 'Bring existing CCTV feeds, AI-assisted events and digital evidence into one workspace for human review.',
    detail: 'Optical core', graphic: 'Optical assembly',
  },
  {
    name: 'Intelligent vision', label: 'Intelligent vision',
    title: ['See beyond', '', 'recording.'],
    copy: 'Compatible cameras keep capturing video. The platform processes their frames for event review.',
    detail: 'Lens separation', graphic: 'Exploded optics',
  },
  {
    name: 'AI processing', label: 'AI processing',
    title: ['From video', 'to ', 'intelligence.'],
    copy: 'Video analytics flag candidate events and retain their source for the person reviewing them.',
    detail: 'Processor layers', graphic: 'Processing stack',
  },
  {
    name: 'Unified platform', label: 'Unified platform',
    title: ['One intelligent', '', 'workspace.'],
    copy: 'Move from a camera overview to event review and archived evidence in the existing IBVAP console.',
    detail: 'Workspace preview', graphic: 'Signed-out workspace',
  },
  {
    name: 'Experience IBVAP', label: 'Experience IBVAP',
    title: ['Experience', '', 'IBVAP.'],
    copy: 'Open the dashboard to explore the workspace. Sign in for the feeds and records available to your account.',
    detail: 'Core assembly', graphic: 'Optical assembly',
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
