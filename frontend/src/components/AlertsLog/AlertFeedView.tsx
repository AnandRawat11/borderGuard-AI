import React, { useState, useMemo, useRef, useEffect } from 'react';
import { motion } from 'motion/react';
import { useApp, TYPE_META, DEMO_MODE } from '../../context/AppContext';
import { api, LedgerVerifyResponse } from '../../services/api';
import { AlertState } from '../../types';
import { ReasonPromptModal } from '../Modals/ReasonPromptModal';
import { SpatialOverlay, SPATIAL_EASE } from '../Spatial/MotionPrimitives';

type SortField = 'recorded' | 'confidence' | 'priority';
type SortDir = 'asc' | 'desc';

const CATEGORY_OPTIONS = [
  { value: '', label: 'All alerts' },
  { value: 'weapon', label: 'Guns & Weapons' },
  { value: 'intrusion', label: 'Fence intrusion' },
  { value: 'watchlist', label: 'Watchlist POI' },
  { value: 'anpr', label: 'ANPR vehicles' },
  { value: 'loiter_night', label: 'Loiter & Night' },
] as const;

const GROUP_OPTIONS: Array<{ value: 'flat' | 'by-cam' | 'by-type'; label: string }> = [
  { value: 'flat', label: 'None' },
  { value: 'by-cam', label: 'Camera' },
  { value: 'by-type', label: 'Threat' },
];

const SEVERITY_RANK: Record<string, number> = { high: 3, med: 2, low: 1 };
const PAGE_SIZE = 25;

// Crisp inline Lucide-style icons (16-18px, 1.75 stroke) to avoid adding new dependencies.
const IconSearch = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </svg>
);

const IconListFilter = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 6h18" />
    <path d="M7 12h10" />
    <path d="M10 18h4" />
  </svg>
);

const IconChevronDown = ({ className = 'w-4 h-4 shrink-0' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
);

const IconMoreHorizontal = () => (
  <svg className="w-[18px] h-[18px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
    <circle cx="5" cy="12" r="1" />
  </svg>
);

const IconCheck = () => (
  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

const IconClose = () => (
  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

const IconInfo = () => (
  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </svg>
);

export const AlertFeedView: React.FC = () => {
  const {
    alerts,
    cams,
    openLightbox,
    currentUser,
    updateAlertState,
    showNotice,
    escalateAlert,
    bulkUpdateAlerts,
    apiAvailable,
    websocketConnected,
    readiness,
  } = useApp();

  // Filter, Search, Grouping & Sorting State
  const [filterType, setFilterType] = useState<string>('');
  const [filterSev, setFilterSev] = useState<string>('');
  const [filterCam, setFilterCam] = useState<string>('');
  const [filterState, setFilterState] = useState<string>('');
  const [filterProvenance, setFilterProvenance] = useState<string>('');
  const [filterEvidenceOnly, setFilterEvidenceOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewGrouping, setViewGrouping] = useState<'flat' | 'by-cam' | 'by-type'>('flat');
  const [sortField, setSortField] = useState<SortField>('recorded');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [page, setPage] = useState<number>(1);

  // Toolbar Popovers
  const [openMenu, setOpenMenu] = useState<'category' | 'filter' | 'group' | 'more' | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Record<'category' | 'filter' | 'group' | 'more', HTMLButtonElement | null>>({
    category: null,
    filter: null,
    group: null,
    more: null,
  });
  const menuPanelRef = useRef<HTMLDivElement>(null);

  // Bulk Selection State
  const [selectedAlertIds, setSelectedAlertIds] = useState<string[]>([]);
  const [bulkActionLoading, setBulkActionLoading] = useState<boolean>(false);

  // Escalation Modal State
  const [escalateTargetAlert, setEscalateTargetAlert] = useState<any>(null);
  const [escalateTarget, setEscalateTarget] = useState<string>('tactical_team');
  const [escalateDeadlineMins, setEscalateDeadlineMins] = useState<number>(5);
  const [escalateNotes, setEscalateNotes] = useState<string>('');
  const [isEscalating, setIsEscalating] = useState<boolean>(false);

  // Ledger Verification & Export State
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [ledgerResult, setLedgerResult] = useState<LedgerVerifyResponse | null>(null);
  const [showLedgerModal, setShowLedgerModal] = useState<boolean>(false);
  const [exportLoading, setExportLoading] = useState<boolean>(false);

  // Reason Code Prompt Modal State
  const [promptTarget, setPromptTarget] = useState<{ id: string; targetState: 'resolved' | 'false_positive' } | null>(null);

  const canExport = Boolean(currentUser?.accessToken) && (currentUser?.role === 'supervisor' || currentUser?.role === 'admin');
  const modalTriggerFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!escalateTargetAlert && !showLedgerModal) return;
    modalTriggerFocusRef.current = document.activeElement as HTMLElement | null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (escalateTargetAlert) setEscalateTargetAlert(null);
        if (showLedgerModal) setShowLedgerModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      modalTriggerFocusRef.current?.focus?.();
    };
  }, [escalateTargetAlert, showLedgerModal]);

  // Close menus on outside click or Escape key and support keyboard arrow navigation
  useEffect(() => {
    if (!openMenu) return;
    const activeTrigger = triggerRefs.current[openMenu];

    const focusMenuItems = () =>
      Array.from(
        menuPanelRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled)'
        ) || []
      );

    // Focus selected option or first control when opening a dropdown/menu
    const rafId = requestAnimationFrame(() => {
      const items = focusMenuItems();
      const selected = items.find(el => el.getAttribute('aria-selected') === 'true');
      (selected || items[0])?.focus();
    });

    const handlePointerDown = (event: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpenMenu(null);
        activeTrigger?.focus();
        return;
      }
      if (openMenu !== 'filter' && (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End')) {
        const items = focusMenuItems();
        if (items.length === 0) return;
        event.preventDefault();
        const currentIndex = items.indexOf(document.activeElement as HTMLElement);
        let nextIndex = 0;
        if (event.key === 'ArrowDown') nextIndex = currentIndex < items.length - 1 ? currentIndex + 1 : 0;
        else if (event.key === 'ArrowUp') nextIndex = currentIndex > 0 ? currentIndex - 1 : items.length - 1;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = items.length - 1;
        items[nextIndex]?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  const sourceAlerts = alerts;

  const filtered = useMemo(() => {
    const matches = sourceAlerts.filter(a => {
      if (filterType === 'loiter_night') {
        if (a.type === 'weapon' || a.type === 'intrusion' || a.type === 'watchlist' || a.type === 'anpr') return false;
      } else if (filterType && a.type !== filterType) {
        return false;
      }
      if (filterSev && a.sev !== filterSev) return false;
      if (filterCam && a.camId !== filterCam) return false;
      if (filterState && (a.state || (a.reviewed ? 'resolved' : 'open')) !== filterState) return false;
      if (filterProvenance && (a.provenance || 'detector') !== filterProvenance) return false;
      if (filterEvidenceOnly && !(a.snapshot || a.evidenceHash || a.reviewed)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchId = a.id.toLowerCase().includes(q);
        const matchDetail = a.detail.toLowerCase().includes(q);
        const matchCam = a.camName.toLowerCase().includes(q);
        if (!matchId && !matchDetail && !matchCam) return false;
      }
      return true;
    });

    const factor = sortDir === 'asc' ? 1 : -1;
    return [...matches].sort((a, b) => {
      if (sortField === 'confidence') {
        return (a.confidence - b.confidence) * factor;
      }
      if (sortField === 'priority') {
        return ((SEVERITY_RANK[a.sev] || 0) - (SEVERITY_RANK[b.sev] || 0)) * factor;
      }
      return (a.ts.getTime() - b.ts.getTime()) * factor;
    });
  }, [sourceAlerts, filterType, filterSev, filterCam, filterState, filterProvenance, filterEvidenceOnly, searchQuery, sortField, sortDir]);

  // Reset pagination when filter/search/grouping changes
  useEffect(() => {
    setPage(1);
  }, [filterType, filterSev, filterCam, filterState, filterProvenance, filterEvidenceOnly, searchQuery, viewGrouping]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedAlerts = useMemo(() => {
    if (viewGrouping !== 'flat' || filtered.length <= PAGE_SIZE) {
      return filtered;
    }
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage, viewGrouping]);

  useEffect(() => {
    const validIds = new Set(filtered.map(a => a.id));
    setSelectedAlertIds(prev => {
      if (prev.length === 0) return prev;
      const pruned = prev.filter(id => validIds.has(id));
      return pruned.length === prev.length ? prev : pruned;
    });
  }, [filtered]);

  const groupedSections = useMemo(() => {
    if (viewGrouping === 'by-cam') {
      const map: Record<string, typeof paginatedAlerts> = {};
      paginatedAlerts.forEach(a => {
        if (!map[a.camId]) map[a.camId] = [];
        map[a.camId].push(a);
      });
      return Object.entries(map).map(([camId, items]) => {
        const camObj = cams.find(c => c.id === camId);
        return {
          key: camId,
          title: camObj ? camObj.name : camId,
          subtitle: camObj?.location || 'Sentry Sector',
          items,
        };
      });
    }
    if (viewGrouping === 'by-type') {
      const map: Record<string, typeof paginatedAlerts> = {};
      paginatedAlerts.forEach(a => {
        if (!map[a.type]) map[a.type] = [];
        map[a.type].push(a);
      });
      return Object.entries(map).map(([type, items]) => ({
        key: type,
        title: TYPE_META[type]?.label || type.toUpperCase(),
        subtitle: `${items.length} ${items.length === 1 ? 'event' : 'events'}`,
        items,
      }));
    }
    return [{ key: 'all', title: 'All alerts', subtitle: undefined, items: paginatedAlerts }];
  }, [paginatedAlerts, viewGrouping, cams]);

  // Operational & Category Counts
  const needsReviewCount = sourceAlerts.filter(a => !a.reviewed).length;
  const highPriorityCount = sourceAlerts.filter(a => a.sev === 'high').length;
  const reviewedCount = sourceAlerts.filter(a => a.reviewed).length;
  const activeSectorsCount = cams.filter(c => c.online).length;

  const categoryCounts: Record<string, number> = {
    '': sourceAlerts.length,
    weapon: sourceAlerts.filter(a => a.type === 'weapon').length,
    intrusion: sourceAlerts.filter(a => a.type === 'intrusion').length,
    watchlist: sourceAlerts.filter(a => a.type === 'watchlist').length,
    anpr: sourceAlerts.filter(a => a.type === 'anpr').length,
    loiter_night: sourceAlerts.filter(a => a.type !== 'weapon' && a.type !== 'intrusion' && a.type !== 'watchlist' && a.type !== 'anpr').length,
  };

  const openStateCount = sourceAlerts.filter(a => !a.reviewed && (a.state === 'open' || !a.state)).length;
  const ackStateCount = sourceAlerts.filter(a => a.state === 'acknowledged').length;
  const resolvedStateCount = sourceAlerts.filter(a => a.state === 'resolved' || (a.reviewed && !a.state)).length;
  const fpStateCount = sourceAlerts.filter(a => a.state === 'false_positive').length;

  const activeFilterCount = [filterType, filterSev, filterCam, filterState, filterProvenance].filter(Boolean).length + (filterEvidenceOnly ? 1 : 0);
  const hasAnyFilter = activeFilterCount > 0 || Boolean(searchQuery.trim());

  const clearFilters = () => {
    setFilterType('');
    setFilterSev('');
    setFilterCam('');
    setFilterState('');
    setFilterProvenance('');
    setFilterEvidenceOnly(false);
    setSearchQuery('');
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir(prev => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const handleBulkAction = async (state: AlertState, reasonCode?: string) => {
    if (selectedAlertIds.length === 0) return;
    setBulkActionLoading(true);
    try {
      await bulkUpdateAlerts(selectedAlertIds, state, reasonCode);
      setSelectedAlertIds([]);
    } catch (err: any) {
      showNotice('error', `Bulk action failed: ${err.message}`);
    } finally {
      setBulkActionLoading(false);
    }
  };

  const toggleSelectAlert = (id: string) => {
    setSelectedAlertIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (filtered.length === 0) return;
    if (selectedAlertIds.length === filtered.length) {
      setSelectedAlertIds([]);
    } else {
      setSelectedAlertIds(filtered.map(a => a.id));
    }
  };

  const handleConfirmEscalation = async () => {
    if (!escalateTargetAlert) return;
    setIsEscalating(true);
    try {
      await escalateAlert(
        escalateTargetAlert.id,
        escalateTarget,
        escalateNotes || undefined,
        escalateDeadlineMins
      );
      setEscalateTargetAlert(null);
      setEscalateNotes('');
    } catch (err: any) {
      showNotice('error', `Escalation failed: ${err.message}`);
    } finally {
      setIsEscalating(false);
    }
  };

  const handleExportCSV = async () => {
    if (!canExport) {
      showNotice('error', 'Supervisor or Administrator role required for audit CSV export.');
      return;
    }
    setExportLoading(true);
    try {
      await api.downloadAlertsCsv(currentUser?.accessToken);
      showNotice('success', 'Cryptographically verified CSV export downloaded.');
      setOpenMenu(null);
    } catch (err: any) {
      showNotice('error', `Server export failed: ${err.message}. To maintain audit integrity, offline downloads are prohibited.`);
    } finally {
      setExportLoading(false);
    }
  };

  const handleVerifyIntegrity = async () => {
    setOpenMenu(null);
    setIsVerifying(true);
    setShowLedgerModal(true);
    try {
      const res = await api.verifyLedger(currentUser?.accessToken);
      setLedgerResult(res);
    } catch (err: any) {
      setLedgerResult({
        intact: false,
        checkedRecords: 0,
        message: err.message || 'Failed to verify ledger integrity',
      });
    } finally {
      setIsVerifying(false);
    }
  };

  const handleReasonSubmit = (reason: string) => {
    if (!promptTarget) return;
    updateAlertState(promptTarget.id, promptTarget.targetState, currentUser?.username || 'operator', reason);
    setPromptTarget(null);
  };

  const activeCategoryLabel =
    CATEGORY_OPTIONS.find(opt => opt.value === filterType)?.label ||
    TYPE_META[filterType]?.label ||
    'All alerts';

  const activeGroupLabel =
    viewGrouping === 'by-cam'
      ? 'Group by: Camera'
      : viewGrouping === 'by-type'
      ? 'Group by: Threat'
      : 'Group by';

  // Connection & availability states
  const connectionState = websocketConnected || (apiAvailable && DEMO_MODE)
    ? { label: 'Live', dotClass: 'bg-[#16A34A]', textClass: 'text-[#15803D] dark:text-emerald-400', title: 'Connected to live alert stream' }
    : apiAvailable
    ? { label: 'Connected', dotClass: 'bg-amber-500', textClass: 'text-amber-700 dark:text-amber-400', title: 'REST API connected; live WebSocket standby' }
    : { label: 'Offline', dotClass: 'bg-rose-500', textClass: 'text-rose-600 dark:text-rose-400', title: 'Alert API disconnected' };

  const getEmptyStateMessage = () => {
    if (sourceAlerts.length === 0) {
      if (!apiAvailable && !DEMO_MODE) {
        return { text: 'Alert service disconnected', detail: 'Reconnect backend service to receive alerts.', tone: 'warning' as const };
      }
      if (readiness && readiness.database === false && !DEMO_MODE) {
        return { text: 'Alert database unavailable', detail: 'Check backend database readiness.', tone: 'warning' as const };
      }
      if (!currentUser?.accessToken && !DEMO_MODE) {
        return { text: 'Authorized sign-in required', detail: 'Sign in from the top-right profile menu to load alerts.', tone: 'neutral' as const };
      }
    }
    return { text: 'No matching alerts', detail: null, tone: 'neutral' as const };
  };

  const emptyState = getEmptyStateMessage();

  return (
    <div className="flex-1 h-full overflow-y-auto min-h-0 p-4 md:p-6 lg:p-8 max-w-[1440px] w-full mx-auto bg-transparent text-txt-primary font-sans">
      {/* Main Clean Enterprise Surface */}
      <div className="bg-surface rounded-[12px] border border-border-default/80 px-5 py-6 sm:px-8 sm:py-7">
        {/* Page Heading */}
        <header className="flex items-center justify-between gap-4 pb-3 border-b border-border-subtle">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-[9px] bg-primary-surface/80 border border-primary-border/60 text-primary flex items-center justify-center shrink-0">
              <i className="ti ti-bell-ringing text-base" aria-hidden="true" />
            </span>
            <h1 className="text-[16px] md:text-[17px] font-bold tracking-tight text-txt-primary font-display m-0 leading-snug">
              Alert feed
            </h1>
          </div>

          <div
            className={`inline-flex items-center gap-2 text-xs font-semibold shrink-0 ${connectionState.textClass}`}
            title={connectionState.title}
          >
            <span className={`w-2 h-2 rounded-full ${connectionState.dotClass}`} aria-hidden="true" />
            <span>{connectionState.label}</span>
          </div>
        </header>

        {/* Critical Integrity Warning (only shown when actively compromised) */}
        {ledgerResult && !ledgerResult.intact && (
          <div
            role="alert"
            className="mt-4 px-3.5 py-2.5 rounded-[6px] bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[13px] flex items-center justify-between gap-3"
          >
            <span>
              <strong>Audit integrity warning:</strong> {ledgerResult.message}
            </span>
            <button
              onClick={() => setShowLedgerModal(true)}
              className="text-xs font-semibold underline shrink-0 cursor-pointer"
            >
              Inspect
            </button>
          </div>
        )}

        {/* Single-Line Enterprise Toolbar */}
        <div
          ref={toolbarRef}
          className="mt-4 pb-5 flex flex-wrap lg:flex-nowrap items-center gap-3 sm:gap-4 lg:gap-5 relative z-20"
        >
          {/* 1. Category Dropdown (All alerts) */}
          <div className="relative shrink-0">
            <button
              ref={el => { triggerRefs.current.category = el; }}
              type="button"
              onClick={() => setOpenMenu(prev => (prev === 'category' ? null : 'category'))}
              aria-haspopup="listbox"
              aria-expanded={openMenu === 'category'}
              className="h-[38px] px-1.5 rounded-[6px] inline-flex items-center gap-1.5 text-[13px] font-bold text-primary hover:bg-primary-surface/50 transition-colors duration-150 cursor-pointer whitespace-nowrap"
            >
              <span>{activeCategoryLabel}</span>
              <IconChevronDown />
            </button>

            {openMenu === 'category' && (
              <motion.div
                ref={menuPanelRef}
                role="listbox"
                aria-label="Alert categories"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: SPATIAL_EASE }}
                className="absolute left-0 top-full mt-1.5 w-56 max-w-[calc(100vw-2.5rem)] rounded-[8px] border border-border-default bg-surface-elevated shadow-lg py-1 z-40"
              >
                {CATEGORY_OPTIONS.map(option => {
                  const selected = filterType === option.value;
                  return (
                    <button
                      key={option.value || 'all'}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setFilterType(option.value);
                        setOpenMenu(null);
                      }}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors duration-150 cursor-pointer ${
                        selected
                          ? 'text-primary font-bold bg-primary-surface/45'
                          : 'text-txt-primary font-medium hover:bg-surface-subtle/60'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span className="w-3.5 inline-flex justify-center">
                          {selected && <IconCheck />}
                        </span>
                        <span className="truncate">{option.label}</span>
                      </span>
                      <span className="text-[11px] text-txt-muted tabular-nums font-mono">
                        {categoryCounts[option.value] ?? 0}
                      </span>
                    </button>
                  );
                })}
              </motion.div>
            )}
          </div>

          {/* 2. Search Input */}
          <div className="relative flex-1 min-w-[160px] sm:max-w-[320px]">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-txt-muted">
              <IconSearch />
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search alerts"
              placeholder="Search alerts"
              className="w-full h-[38px] pl-9 pr-8 rounded-[6px] bg-canvas/80 dark:bg-white/5 border border-border-default text-[13px] text-txt-primary placeholder:text-txt-muted outline-none focus:border-primary transition-colors duration-150"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-txt-muted hover:text-txt-primary cursor-pointer"
              >
                <IconClose />
              </button>
            )}
          </div>

          {/* 3. Filter Button + Popover */}
          <div className="relative shrink-0">
            <button
              ref={el => { triggerRefs.current.filter = el; }}
              type="button"
              onClick={() => setOpenMenu(prev => (prev === 'filter' ? null : 'filter'))}
              aria-haspopup="dialog"
              aria-expanded={openMenu === 'filter'}
              className={`h-[38px] px-2.5 rounded-[6px] inline-flex items-center gap-2 text-[13px] font-semibold transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                activeFilterCount > 0 || openMenu === 'filter'
                  ? 'text-primary bg-primary-surface/50'
                  : 'text-txt-secondary hover:bg-surface-subtle/60 hover:text-txt-primary'
              }`}
            >
              <IconListFilter />
              <span>Filter</span>
              {activeFilterCount > 0 && (
                <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-primary-surface text-primary leading-none tabular-nums">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {openMenu === 'filter' && (
              <motion.div
                ref={menuPanelRef}
                role="dialog"
                aria-label="Alert filters"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, ease: SPATIAL_EASE }}
                className="absolute right-0 sm:left-0 sm:right-auto top-full mt-1.5 w-[290px] sm:w-[320px] max-w-[calc(100vw-2.5rem)] rounded-[8px] border border-[#E5E5E5] dark:border-border-default bg-white dark:bg-[var(--bg-surface-elevated)] shadow-lg p-4 z-40 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-[#19182A] dark:text-txt-primary">Filters</span>
                  {hasAnyFilter && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="text-[12px] font-medium text-[#2E18DC] dark:text-primary hover:underline cursor-pointer"
                    >
                      Reset all
                    </button>
                  )}
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[12px] font-medium text-[#525252] dark:text-txt-muted mb-1">
                      Alert type
                    </label>
                    <select
                      value={filterType}
                      onChange={e => setFilterType(e.target.value)}
                      className="w-full h-9 rounded-[6px] bg-[#FAFAFC] dark:bg-white/5 border border-[#E5E5E5] dark:border-border-default px-2.5 text-[13px] text-[#19182A] dark:text-txt-primary outline-none focus:border-[#2E18DC] dark:focus:border-primary"
                    >
                      <option value="">All alert types</option>
                      <option value="intrusion">Virtual Fence Intrusion</option>
                      <option value="weapon">Guns, Firearms &amp; Prohibited Weapons</option>
                      <option value="watchlist">Watchlist Candidate</option>
                      <option value="anpr">ANPR Plate</option>
                      <option value="loiter">Loitering</option>
                      <option value="night">Night Movement</option>
                      <option value="loiter_night">Loiter &amp; Night</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12px] font-medium text-[#525252] dark:text-txt-muted mb-1">
                      Severity
                    </label>
                    <select
                      value={filterSev}
                      onChange={e => setFilterSev(e.target.value)}
                      className="w-full h-9 rounded-[6px] bg-[#FAFAFC] dark:bg-white/5 border border-[#E5E5E5] dark:border-border-default px-2.5 text-[13px] text-[#19182A] dark:text-txt-primary outline-none focus:border-[#2E18DC] dark:focus:border-primary"
                    >
                      <option value="">All severity</option>
                      <option value="high">High (Critical)</option>
                      <option value="med">Medium (Warning)</option>
                      <option value="low">Low (Info)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12px] font-medium text-[#525252] dark:text-txt-muted mb-1">
                      Camera
                    </label>
                    <select
                      value={filterCam}
                      onChange={e => setFilterCam(e.target.value)}
                      className="w-full h-9 rounded-[6px] bg-[#FAFAFC] dark:bg-white/5 border border-[#E5E5E5] dark:border-border-default px-2.5 text-[13px] text-[#19182A] dark:text-txt-primary outline-none focus:border-[#2E18DC] dark:focus:border-primary"
                    >
                      <option value="">All cameras</option>
                      {cams.map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12px] font-medium text-[#525252] dark:text-txt-muted mb-1">
                      Lifecycle state
                    </label>
                    <select
                      value={filterState}
                      onChange={e => setFilterState(e.target.value)}
                      className="w-full h-9 rounded-[6px] bg-[#FAFAFC] dark:bg-white/5 border border-[#E5E5E5] dark:border-border-default px-2.5 text-[13px] text-[#19182A] dark:text-txt-primary outline-none focus:border-[#2E18DC] dark:focus:border-primary"
                    >
                      <option value="">All lifecycle states</option>
                      <option value="open">Open (Unreviewed)</option>
                      <option value="acknowledged">Acknowledged</option>
                      <option value="escalated">Escalated</option>
                      <option value="resolved">Resolved</option>
                      <option value="false_positive">False Positive</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12px] font-medium text-[#525252] dark:text-txt-muted mb-1">
                      Provenance
                    </label>
                    <select
                      value={filterProvenance}
                      onChange={e => setFilterProvenance(e.target.value)}
                      className="w-full h-9 rounded-[6px] bg-[#FAFAFC] dark:bg-white/5 border border-[#E5E5E5] dark:border-border-default px-2.5 text-[13px] text-[#19182A] dark:text-txt-primary outline-none focus:border-[#2E18DC] dark:focus:border-primary"
                    >
                      <option value="">All provenance</option>
                      <option value="detector">Live Detector AI</option>
                      <option value="simulation">Simulation</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={filterEvidenceOnly}
                      onChange={e => setFilterEvidenceOnly(e.target.checked)}
                      className="rounded border-border-default text-primary focus:ring-primary"
                    />
                    <span className="text-[12px] font-medium text-txt-primary">
                      Evidence vault only (snapshot / SHA-256 hash)
                    </span>
                  </label>
                </div>
              </motion.div>
            )}
          </div>

          {/* 4. Group By Dropdown */}
          <div className="relative shrink-0">
            <button
              ref={el => { triggerRefs.current.group = el; }}
              type="button"
              onClick={() => setOpenMenu(prev => (prev === 'group' ? null : 'group'))}
              aria-haspopup="listbox"
              aria-expanded={openMenu === 'group'}
              className={`h-[38px] px-2.5 rounded-[6px] inline-flex items-center gap-1.5 text-[13px] font-semibold transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                viewGrouping !== 'flat' || openMenu === 'group'
                  ? 'text-primary bg-primary-surface/50'
                  : 'text-txt-secondary hover:bg-surface-subtle/60 hover:text-txt-primary'
              }`}
            >
              <span>{activeGroupLabel}</span>
              <IconChevronDown />
            </button>

            {openMenu === 'group' && (
              <motion.div
                ref={menuPanelRef}
                role="listbox"
                aria-label="Group alerts by"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: SPATIAL_EASE }}
                className="absolute left-0 top-full mt-1.5 w-44 max-w-[calc(100vw-2.5rem)] rounded-[8px] border border-border-default bg-surface-elevated shadow-lg py-1 z-40"
              >
                {GROUP_OPTIONS.map(option => {
                  const selected = viewGrouping === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setViewGrouping(option.value);
                        setOpenMenu(null);
                      }}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center gap-2 transition-colors duration-150 cursor-pointer ${
                        selected
                          ? 'text-primary font-bold bg-primary-surface/45'
                          : 'text-txt-primary font-medium hover:bg-surface-subtle/60'
                      }`}
                    >
                      <span className="w-3.5 inline-flex justify-center">
                        {selected && <IconCheck />}
                      </span>
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </motion.div>
            )}
          </div>

          {/* 5. Three-Dot Secondary Options Menu */}
          <div className="relative shrink-0">
            <button
              ref={el => { triggerRefs.current.more = el; }}
              type="button"
              onClick={() => setOpenMenu(prev => (prev === 'more' ? null : 'more'))}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'more'}
              aria-label="More options"
              title="More options"
              className={`h-[38px] w-[38px] rounded-[6px] inline-flex items-center justify-center transition-colors duration-150 cursor-pointer ${
                openMenu === 'more'
                  ? 'bg-surface-subtle/60 text-txt-primary'
                  : 'text-txt-secondary hover:bg-surface-subtle/60 hover:text-txt-primary'
              }`}
            >
              <IconMoreHorizontal />
            </button>

            {openMenu === 'more' && (
              <motion.div
                ref={menuPanelRef}
                role="menu"
                aria-label="Secondary alert controls"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: SPATIAL_EASE }}
                className="absolute right-0 lg:left-0 lg:right-auto top-full mt-1.5 w-72 max-w-[calc(100vw-2.5rem)] rounded-[8px] border border-[#E5E5E5] dark:border-border-default bg-white dark:bg-[var(--bg-surface-elevated)] shadow-lg p-1.5 z-40 text-[13px]"
              >
                {/* Live summary stats moved cleanly into secondary menu */}
                <div className="px-2.5 py-2 space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#737373] dark:text-txt-muted uppercase tracking-wider">
                    Operational Summary
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                    <div className="flex justify-between">
                      <span className="text-[#737373] dark:text-txt-muted">Needs review</span>
                      <span className="font-mono font-semibold text-[#19182A] dark:text-txt-primary tabular-nums">{needsReviewCount}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#737373] dark:text-txt-muted">High priority</span>
                      <span className="font-mono font-semibold text-[#19182A] dark:text-txt-primary tabular-nums">{highPriorityCount}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#737373] dark:text-txt-muted">Reviewed</span>
                      <span className="font-mono font-semibold text-[#19182A] dark:text-txt-primary tabular-nums">{reviewedCount}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#737373] dark:text-txt-muted">Active cams</span>
                      <span className="font-mono font-semibold text-[#19182A] dark:text-txt-primary tabular-nums">{activeSectorsCount}</span>
                    </div>
                  </div>
                  <div className="pt-1 text-[11px] text-[#737373] dark:text-txt-muted flex flex-wrap gap-x-2.5 gap-y-0.5 border-t border-[#E5E5E5] dark:border-border-subtle">
                    <span>{openStateCount} Open</span>
                    <span>{ackStateCount} Ack</span>
                    <span>{resolvedStateCount} Resolved</span>
                    <span>{fpStateCount} False Pos</span>
                  </div>
                </div>

                <div className="my-1 border-t border-[#E5E5E5] dark:border-border-subtle" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleVerifyIntegrity}
                  className="w-full px-2.5 py-2 rounded-[6px] text-left text-[#19182A] dark:text-txt-primary hover:bg-[#F7F7F9] dark:hover:bg-white/5 flex items-center justify-between cursor-pointer transition-colors duration-150"
                >
                  <span>Verify audit log integrity</span>
                  <span className="text-[11px] font-mono text-[#737373] dark:text-txt-muted">SHA-256</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportCSV}
                  disabled={!canExport || exportLoading}
                  title={canExport ? 'Export audit-verified CSV report' : 'Requires Supervisor or Admin role'}
                  className={`w-full px-2.5 py-2 rounded-[6px] text-left flex items-center justify-between transition-colors duration-150 ${
                    canExport
                      ? 'text-[#19182A] dark:text-txt-primary hover:bg-[#F7F7F9] dark:hover:bg-white/5 cursor-pointer'
                      : 'text-[#737373] dark:text-txt-muted opacity-60 cursor-not-allowed'
                  }`}
                >
                  <span>{exportLoading ? 'Exporting CSV…' : 'Export CSV'}</span>
                  {!canExport && <span className="text-[11px] text-[#737373]">Supervisor+</span>}
                </button>

                {hasAnyFilter && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      clearFilters();
                      setOpenMenu(null);
                    }}
                    className="w-full px-2.5 py-2 rounded-[6px] text-left text-[#2E18DC] dark:text-primary hover:bg-[#F7F7F9] dark:hover:bg-white/5 cursor-pointer transition-colors duration-150"
                  >
                    Clear all filters
                  </button>
                )}

                <div className="my-1 border-t border-[#E5E5E5] dark:border-border-subtle" />

                <div
                  className="px-2.5 py-1.5 flex items-center gap-1.5 text-[11px] text-[#737373] dark:text-txt-muted"
                  title="Alerts append to a tamper-evident local SHA-256 hash chain on the backend."
                >
                  <IconInfo />
                  <span>SHA-256 local audit chain · {sourceAlerts.length} total</span>
                </div>
              </motion.div>
            )}
          </div>

          {/* 6. Filtered Event Count (Plain muted text, no card/badge) */}
          <div className="ml-auto text-xs text-txt-muted font-mono tabular-nums whitespace-nowrap">
            {filtered.length} {filtered.length === 1 ? 'event' : 'events'}
          </div>
        </div>

        {/* Minimal Enterprise Data Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse min-w-[780px] text-xs">
            <thead>
              <tr className="border-t border-b border-border-default text-xs font-semibold text-txt-muted">
                <th className="py-3 px-2.5 text-center w-9">
                  <input
                    type="checkbox"
                    checked={selectedAlertIds.length === filtered.length && filtered.length > 0}
                    disabled={filtered.length === 0}
                    onChange={toggleSelectAll}
                    className="w-3.5 h-3.5 rounded border-border-default accent-primary cursor-pointer disabled:opacity-40"
                    aria-label="Select all alerts"
                  />
                </th>
                <th className="py-3 px-3 text-left font-semibold">Event / UID</th>
                <th className="py-3 px-3 text-left font-semibold">Camera</th>
                <th className="py-3 px-3 text-left font-semibold">Source</th>
                <th className="py-3 px-3 text-left font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('confidence')}
                    className="inline-flex items-center gap-1 font-semibold text-inherit hover:text-txt-primary cursor-pointer"
                  >
                    <span>Conf.</span>
                    {sortField === 'confidence' && <span className="text-[10px]">{sortDir === 'desc' ? '↓' : '↑'}</span>}
                  </button>
                </th>
                <th className="py-3 px-3 text-left font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('priority')}
                    className="inline-flex items-center gap-1 font-semibold text-inherit hover:text-txt-primary cursor-pointer"
                  >
                    <span>Priority</span>
                    {sortField === 'priority' && <span className="text-[10px]">{sortDir === 'desc' ? '↓' : '↑'}</span>}
                  </button>
                </th>
                <th className="py-3 px-3 text-left font-semibold">State</th>
                <th className="py-3 px-3 text-left font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('recorded')}
                    className="inline-flex items-center gap-1 font-semibold text-inherit hover:text-txt-primary cursor-pointer"
                  >
                    <span>Recorded</span>
                    {sortField === 'recorded' && <span className="text-[10px]">{sortDir === 'desc' ? '↓' : '↑'}</span>}
                  </button>
                </th>
                <th className="py-3 px-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {filtered.length === 0 ? (
                <tr className="border-b border-border-default">
                  <td colSpan={9} className="px-4 py-16 text-center">
                    <div
                      className={`text-[13px] ${
                        emptyState.tone === 'warning'
                          ? 'text-status-warning font-semibold'
                          : 'text-txt-muted font-medium'
                      }`}
                    >
                      {emptyState.text}
                    </div>
                    {emptyState.detail && (
                      <div className="text-xs text-txt-muted mt-1">
                        {emptyState.detail}
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                groupedSections.map(section => (
                  <React.Fragment key={section.key}>
                    {groupedSections.length > 1 && (
                      <tr className="bg-[#FAFAFC] dark:bg-white/[0.03]">
                        <td colSpan={9} className="py-2 px-3 text-[12px] font-semibold text-[#19182A] dark:text-txt-primary">
                          <div className="flex items-center gap-2">
                            <span>{section.title}</span>
                            {section.subtitle && (
                              <span className="text-[#737373] dark:text-txt-muted font-normal">
                                · {section.subtitle}
                              </span>
                            )}
                            <span className="ml-auto text-[12px] font-normal text-[#737373] dark:text-txt-muted tabular-nums">
                              {section.items.length}
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}

                    {section.items.map(a => {
                      const currentState = a.state || (a.reviewed ? 'resolved' : 'open');
                      const isDetector = (a.provenance || 'detector') === 'detector';
                      const isHigh = a.sev === 'high';
                      const isMed = a.sev === 'med';
                      const isSelected = selectedAlertIds.includes(a.id);

                      return (
                        <tr
                          key={a.id}
                          className={`transition-colors duration-150 hover:bg-[#FAFAFC] dark:hover:bg-white/[0.03] ${
                            isSelected ? 'bg-[#EDE9FA]/45 dark:bg-primary-surface/35' : ''
                          }`}
                        >
                          <td className="py-3 px-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectAlert(a.id)}
                              className="w-3.5 h-3.5 rounded border-[#D4D4D8] accent-[#2E18DC] cursor-pointer"
                              aria-label={`Select alert ${a.id}`}
                            />
                          </td>

                          <td className="py-3 px-3">
                            <div className="font-medium text-[#19182A] dark:text-txt-primary flex items-center gap-2 flex-wrap">
                              <span>{a.detail}</span>
                              {isHigh && currentState === 'open' && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800">
                                  SLA active
                                </span>
                              )}
                              {currentState === 'escalated' && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800">
                                  Escalated · {a.escalationTarget || 'QRT'}
                                </span>
                              )}
                            </div>
                            <div className="text-[11.5px] text-[#737373] dark:text-txt-muted font-mono mt-0.5">
                              {a.id} · {a.type} · Track {a.trackId || 'N/A'}
                            </div>
                          </td>

                          <td className="py-3 px-3">
                            <div className="font-medium text-[#19182A] dark:text-txt-primary">
                              {a.camName.split('·')[0].trim()}
                            </div>
                            <div className="text-[11.5px] text-[#737373] dark:text-txt-muted truncate max-w-[150px]">
                              {a.location}
                            </div>
                          </td>

                          <td className="py-3 px-3">
                            <span className={`text-[12px] font-medium ${isDetector ? 'text-[#15803D] dark:text-emerald-400' : 'text-[#737373] dark:text-txt-muted'}`}>
                              {isDetector ? 'Detector' : 'Simulation'}
                            </span>
                            {a.type === 'weapon' && (
                              <div className="text-[11px] text-[#737373] dark:text-txt-muted mt-0.5">
                                {a.verificationStatus === 'potential'
                                  ? 'Potential weapon'
                                  : (a.reviewed || a.verificationStatus === 'officer_reviewed')
                                  ? 'Officer reviewed'
                                  : `Verified AI (${a.supportingDetections || 1})`}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 font-mono font-medium text-[#19182A] dark:text-txt-primary tabular-nums">
                            {a.confidence}%
                          </td>

                          <td className="py-3 px-3">
                            <span
                              className={`inline-flex items-center gap-1.5 text-[12px] font-medium capitalize ${
                                isHigh
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : isMed
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-[#737373] dark:text-txt-muted'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isHigh ? 'bg-rose-500' : isMed ? 'bg-amber-500' : 'bg-[#A3A3A3]'
                                }`}
                              />
                              {a.sev === 'med' ? 'Medium' : a.sev === 'high' ? 'High' : 'Low'}
                            </span>
                          </td>

                          <td className="py-3 px-3">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded text-[11.5px] font-medium ${
                                currentState === 'open'
                                  ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                                  : currentState === 'acknowledged'
                                  ? 'bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300'
                                  : currentState === 'escalated'
                                  ? 'bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                                  : currentState === 'false_positive'
                                  ? 'bg-[#F7F7F9] dark:bg-white/10 text-[#737373] dark:text-txt-muted'
                                  : 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {currentState === 'open'
                                ? 'Needs review'
                                : currentState === 'acknowledged'
                                ? 'Acknowledged'
                                : currentState === 'escalated'
                                ? 'Escalated'
                                : currentState === 'false_positive'
                                ? 'False positive'
                                : 'Resolved'}
                            </span>
                          </td>

                          <td className="py-3 px-3 font-mono text-[12px] text-[#737373] dark:text-txt-muted tabular-nums whitespace-nowrap">
                            {a.ts.toLocaleString('en-IN', { hour12: false })}
                          </td>

                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {currentState === 'open' ? (
                                <>
                                  <button
                                    onClick={() => updateAlertState(a.id, 'acknowledged')}
                                    title="Acknowledge alert"
                                    className="px-2.5 py-1 rounded-[6px] border border-[#E5E5E5] dark:border-border-default bg-white dark:bg-white/5 hover:bg-[#F7F7F9] dark:hover:bg-white/10 text-[#19182A] dark:text-txt-primary text-[12px] font-medium transition-colors duration-150 cursor-pointer"
                                  >
                                    Acknowledge
                                  </button>
                                  <button
                                    onClick={() => setEscalateTargetAlert(a)}
                                    title="Escalate alert"
                                    className="px-2.5 py-1 rounded-[6px] border border-rose-200 dark:border-rose-800 bg-white dark:bg-white/5 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 text-[12px] font-medium transition-colors duration-150 cursor-pointer"
                                  >
                                    Escalate
                                  </button>
                                </>
                              ) : currentState === 'acknowledged' ? (
                                <>
                                  <button
                                    onClick={() => setPromptTarget({ id: a.id, targetState: 'resolved' })}
                                    title="Resolve alert"
                                    className="px-2.5 py-1 rounded-[6px] border border-[#E5E5E5] dark:border-border-default bg-white dark:bg-white/5 hover:bg-[#F7F7F9] dark:hover:bg-white/10 text-[#19182A] dark:text-txt-primary text-[12px] font-medium transition-colors duration-150 cursor-pointer"
                                  >
                                    Resolve
                                  </button>
                                  <button
                                    onClick={() => setEscalateTargetAlert(a)}
                                    title="Escalate alert"
                                    className="px-2.5 py-1 rounded-[6px] border border-rose-200 dark:border-rose-800 bg-white dark:bg-white/5 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 text-[12px] font-medium transition-colors duration-150 cursor-pointer"
                                  >
                                    Escalate
                                  </button>
                                </>
                              ) : currentState === 'escalated' ? (
                                <button
                                  onClick={() => setPromptTarget({ id: a.id, targetState: 'resolved' })}
                                  title="Resolve escalated alert"
                                  className="px-2.5 py-1 rounded-[6px] border border-[#E5E5E5] dark:border-border-default bg-white dark:bg-white/5 hover:bg-[#F7F7F9] dark:hover:bg-white/10 text-[#19182A] dark:text-txt-primary text-[12px] font-medium transition-colors duration-150 cursor-pointer"
                                >
                                  Resolve
                                </button>
                              ) : null}

                              <button
                                onClick={() => openLightbox(a.id)}
                                title="Inspect alert snapshot"
                                className="px-2.5 py-1 rounded-[6px] bg-[#2E18DC] hover:bg-[#2513B4] text-white text-[12px] font-medium transition-colors duration-150 cursor-pointer"
                              >
                                Open
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination (only when needed) */}
        {viewGrouping === 'flat' && filtered.length > PAGE_SIZE && (
          <div className="pt-4 flex items-center justify-between text-[13px] text-[#737373] dark:text-txt-muted">
            <span className="tabular-nums">
              Page {safePage} of {totalPages}
            </span>
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-[6px] border border-[#E5E5E5] dark:border-border-default text-[#19182A] dark:text-txt-primary disabled:opacity-40 cursor-pointer hover:bg-[#F7F7F9] dark:hover:bg-white/5"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 rounded-[6px] border border-[#E5E5E5] dark:border-border-default text-[#19182A] dark:text-txt-primary disabled:opacity-40 cursor-pointer hover:bg-[#F7F7F9] dark:hover:bg-white/5"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Floating Bulk Action Bar */}
      {selectedAlertIds.length > 0 && (
        <div className="fixed bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-1.5rem)]">
          <SpatialOverlay className="bg-white dark:bg-[var(--bg-surface-elevated)] border border-[#E5E5E5] dark:border-border-default rounded-[10px] shadow-xl text-[#19182A] dark:text-txt-primary px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
            <span className="text-[13px] font-semibold tabular-nums">
              {selectedAlertIds.length} selected
            </span>
            <div className="hidden sm:block h-4 w-px bg-[#E5E5E5] dark:bg-border-default" />
            <button
              onClick={() => handleBulkAction('acknowledged')}
              disabled={bulkActionLoading}
              className="px-3 py-1.5 rounded-[6px] bg-primary hover:bg-primary-hover text-primary-text text-[12px] font-medium transition-colors duration-150 cursor-pointer disabled:opacity-50"
            >
              Acknowledge all
            </button>
            <button
              onClick={() => handleBulkAction('resolved', 'bulk_resolved_operator')}
              disabled={bulkActionLoading}
              className="px-3 py-1.5 rounded-[6px] border border-[#E5E5E5] dark:border-border-default hover:bg-[#F7F7F9] dark:hover:bg-white/5 text-[12px] font-medium transition-colors duration-150 cursor-pointer disabled:opacity-50"
            >
              Resolve all
            </button>
            <button
              onClick={() => handleBulkAction('false_positive', 'false_alarm_bulk')}
              disabled={bulkActionLoading}
              className="px-3 py-1.5 rounded-[6px] border border-[#E5E5E5] dark:border-border-default hover:bg-[#F7F7F9] dark:hover:bg-white/5 text-[12px] font-medium transition-colors duration-150 cursor-pointer disabled:opacity-50"
            >
              False positive
            </button>
            <button
              onClick={() => setSelectedAlertIds([])}
              className="text-[12px] text-[#737373] dark:text-txt-muted hover:text-[#19182A] dark:hover:text-txt-primary ml-1 cursor-pointer"
            >
              Clear
            </button>
          </SpatialOverlay>
        </div>
      )}

      {/* Threat Escalation Modal */}
      {escalateTargetAlert && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="escalation-modal-title"
          onClick={e => {
            if (e.target === e.currentTarget) setEscalateTargetAlert(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 backdrop-blur-md p-4"
        >
          <SpatialOverlay className="ui-dialog spatial-glass-overlay w-full max-w-[500px] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-border-subtle">
              <div className="flex items-center gap-2.5">
                <i className="ti ti-arrow-badge-up text-lg text-status-danger" aria-hidden="true" />
                <div>
                  <div id="escalation-modal-title" className="text-sm font-bold font-display text-txt-primary">Tactical Threat Escalation</div>
                  <div className="text-[10px] text-txt-muted font-mono">{escalateTargetAlert.id} · {escalateTargetAlert.camName}</div>
                </div>
              </div>
              <button
                onClick={() => setEscalateTargetAlert(null)}
                aria-label="Close escalation dialog"
                className="text-txt-muted hover:text-txt-primary p-1 cursor-pointer"
              >
                <i className="ti ti-x" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="bg-surface/65 border border-border-subtle p-3 rounded-[10px] text-xs">
                <div className="font-bold text-txt-primary">{escalateTargetAlert.detail}</div>
                <div className="text-txt-muted text-[11px] mt-0.5">{escalateTargetAlert.location}</div>
              </div>

              <div>
                <label className="block text-xs font-bold text-txt-primary mb-1">Escalation Target</label>
                <select
                  value={escalateTarget}
                  onChange={(e) => setEscalateTarget(e.target.value)}
                  className="w-full bg-surface/85 border border-border-default rounded-[6px] text-txt-primary text-xs px-3 py-2 outline-none focus:border-primary"
                >
                  <option value="tactical_team">Quick Reaction Team (QRT Sector Patrol)</option>
                  <option value="supervisor">Duty Tactical Commander / Supervisor</option>
                  <option value="sector_lead">Brigade Sector Command Lead</option>
                  <option value="c2_dispatch">Military Command &amp; Control (C2) HQ</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-txt-primary mb-1">Response SLA Deadline</label>
                <select
                  value={escalateDeadlineMins}
                  onChange={(e) => setEscalateDeadlineMins(parseInt(e.target.value, 10))}
                  className="w-full bg-surface/85 border border-border-default rounded-[6px] text-txt-primary text-xs px-3 py-2 outline-none focus:border-primary"
                >
                  <option value={3}>3 Minutes (Critical Immediate Threat)</option>
                  <option value={5}>5 Minutes (Standard Tactical SLA)</option>
                  <option value={10}>10 Minutes (Investigative Dwell)</option>
                  <option value={15}>15 Minutes (Routine Check)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-txt-primary mb-1">Tactical Notes &amp; Remarks</label>
                <textarea
                  value={escalateNotes}
                  onChange={(e) => setEscalateNotes(e.target.value)}
                  placeholder="Specify threat vector, suspect movement, weapons observed..."
                  rows={3}
                  className="w-full bg-surface/85 border border-border-default rounded-[6px] text-txt-primary text-xs p-3 outline-none focus:border-primary"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-border-subtle">
                <button
                  onClick={() => setEscalateTargetAlert(null)}
                  className="px-4 py-2 rounded-[6px] text-xs font-semibold text-txt-muted hover:text-txt-primary transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmEscalation}
                  disabled={isEscalating}
                  className="px-4 py-2 rounded-[6px] text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white shadow-xs transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <i className={`ti ${isEscalating ? 'ti-loader animate-spin' : 'ti-send'}`} />
                  <span>Dispatch Escalation</span>
                </button>
              </div>
            </div>
          </SpatialOverlay>
        </div>
      )}

      {/* SHA-256 Hash-Chain Integrity Modal */}
      {showLedgerModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ledger-modal-title"
          onClick={e => {
            if (e.target === e.currentTarget) setShowLedgerModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 backdrop-blur-md p-4"
        >
          <SpatialOverlay className="ui-dialog spatial-glass-overlay w-full max-w-[660px] max-h-[92vh] flex flex-col overflow-hidden text-txt-primary">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-border-subtle shrink-0">
              <div className="flex items-center gap-2.5">
                <i
                  className={`ti ${ledgerResult?.intact ? 'ti-shield-check text-status-success' : 'ti-shield-exclamation text-status-danger'} text-lg`}
                  aria-hidden="true"
                />
                <div id="ledger-modal-title" className="text-sm font-bold font-display text-txt-primary">Cryptographic Ledger Integrity</div>
              </div>
              <button
                onClick={() => setShowLedgerModal(false)}
                aria-label="Close ledger modal"
                className="text-txt-muted hover:text-txt-primary hover:bg-primary-surface/60 rounded-lg text-base p-1 cursor-pointer"
              >
                <i className="ti ti-x" />
              </button>
            </div>

            <div className="p-5 space-y-5 overflow-y-auto max-h-[calc(92vh-125px)]">
              {isVerifying ? (
                <div className="p-10 flex flex-col items-center justify-center gap-3">
                  <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                  <div className="text-xs text-txt-muted font-medium">Walking SHA-256 hash-chain...</div>
                </div>
              ) : ledgerResult ? (
                <>
                  <div>
                    <div className="text-xs font-bold font-display text-txt-primary uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
                      <i className="ti ti-database text-primary" />
                      Local SHA-256 Hash-Chain
                    </div>

                    <div className={`p-3.5 rounded-[10px] border flex items-start gap-3 ${
                      ledgerResult.intact
                        ? 'bg-status-success-surface border-status-success-border text-status-success'
                        : 'bg-status-danger-surface border-status-danger-border text-status-danger'
                    }`}>
                      <i className={`ti ${ledgerResult.intact ? 'ti-circle-check' : 'ti-alert-octagon'} text-xl shrink-0 mt-0.5`} />
                      <div>
                        <div className="text-xs font-bold tracking-wide font-display">
                          {ledgerResult.intact ? 'LOCAL LEDGER CHAIN VERIFIED INTACT' : 'CHAIN INTEGRITY COMPROMISED'}
                        </div>
                        <div className="text-[11px] mt-0.5 opacity-90">{ledgerResult.message}</div>
                      </div>
                    </div>

                    <div className="rounded-[10px] border border-border-subtle bg-surface/65 grid grid-cols-2 divide-x divide-border-subtle mt-3 overflow-hidden">
                      <div className="p-3">
                        <div className="text-[10px] text-txt-muted font-mono uppercase">Verified Records</div>
                        <div className="text-lg font-bold font-mono text-txt-primary mt-0.5 tabular-nums">{ledgerResult.checkedRecords}</div>
                      </div>
                      <div className="p-3">
                        <div className="text-[10px] text-txt-muted font-mono uppercase">Tamper Status</div>
                        <div className={`text-sm font-bold mt-1 ${ledgerResult.intact ? 'text-status-success' : 'text-status-danger'}`}>
                          {ledgerResult.intact ? '0 Tampered' : `Broken at seq #${ledgerResult.brokenAtSeq}`}
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              ) : null}
            </div>

            <div className="px-5 py-3 border-t border-border-subtle flex justify-end shrink-0">
              <button
                onClick={() => setShowLedgerModal(false)}
                className="px-3.5 py-1.5 bg-surface/75 border border-border-default hover:bg-surface text-txt-primary text-xs font-semibold rounded-[6px] transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </SpatialOverlay>
        </div>
      )}

      {/* Reason Prompt Modal */}
      <ReasonPromptModal
        isOpen={Boolean(promptTarget)}
        title={promptTarget?.targetState === 'false_positive' ? 'Mark Alert as False Positive' : 'Resolve Security Incident'}
        subtitle={`Alert ID: ${promptTarget?.id}`}
        isFalsePositive={promptTarget?.targetState === 'false_positive'}
        submitLabel={promptTarget?.targetState === 'false_positive' ? 'Confirm False Positive' : 'Confirm Resolution'}
        onSubmit={handleReasonSubmit}
        onCancel={() => setPromptTarget(null)}
      />
    </div>
  );
};
