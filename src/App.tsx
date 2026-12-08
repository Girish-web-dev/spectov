import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertCircle, ArrowRight, ArrowUpRight, BadgeCheck, Building2,
  Banknote, Bell, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronRight,
  BarChart3, CircleHelp, Command, Download, Eye, EyeOff, FileCheck2, FileClock, FileText, Fingerprint, Gauge,
  GitBranch, LayoutDashboard, Link2, ListFilter, LockKeyhole, LogOut, Mail, MoreHorizontal,
  Plus, RefreshCw, Search, ShieldAlert, ShieldCheck, Sparkles, Upload, UserCircle, UserRoundCheck,
  UsersRound, X,
} from 'lucide-react';

type Decision = 'MANUAL REVIEW' | 'APPROVE' | 'REJECT';
type Section = 'overview' | 'cases' | 'intelligence' | 'review' | 'graph' | 'audit' | 'feedback' | 'evaluation' | 'policies' | 'approvals' | 'access';
type CaseRecord = {
  id: string;
  employee: string;
  initials: string;
  department: string;
  category: string;
  submitted: string;
  claimed: number;
  invoiceAmount: number | null;
  policyLimit: number;
  invoiceNo: string;
  vendor: string;
  files: string[];
  decision: Decision;
  confidence: number;
  duplicate: boolean;
  missing: boolean;
  resolved?: boolean;
  reviewerOutcome?: string;
  recommendationCorrect?: boolean | null;
  explanation?: string;
  baseConfidence?: number;
  calibrationAdjustment?: number;
  policyId?: string | null;
  policyVersion?: number | null;
  evidence?: EvidenceRecord[];
  conflicts?: ConflictRecord[];
  rules?: RuleRecord[];
  documents?: DocumentRecord[];
  decisionTrace?: DecisionTrace | null;
  decisionVersions?: Array<{ id: string; version: number; decision: Decision; confidence: number; createdAt: string }>;
  outcomes?: OutcomeRecord[];
  transactionDate?: string;
  status?: string;
  reviewStatus?: string;
  assignedTo?: string | null;
  assignedName?: string | null;
  dueAt?: string | null;
  priority?: string;
  createdBy?: string;
  pendingReview?: { id: string; outcome: string; reviewer: string; createdAt: string; notes: string } | null;
  actionHistory?: Array<{ id: string; action: string; reason: string; actor: string; createdAt: string }>;
};
type EvidenceRecord = { id: string; field: string; value: string; originalValue?: string; correctionReason?: string | null; correctedBy?: string | null; sourceDocumentId?: string | null; sourceName: string; page?: number | null; quote: string; method: string; confidence: number; status: string };
type ConflictRecord = { id: string; type: string; severity: string; title: string; explanation: string; evidenceIds: string[]; sourceRefs: string[]; method: string; status: string };
type RuleRecord = { id: string; code: string; name: string; status: string; detail: string; policyRef: string; evidenceIds: string[] };
type DocumentRecord = { id: string; filename: string; mimeType: string; fileSize: number; sha256: string; status: string; method: string; createdAt: string; downloadUrl?: string | null };
type OutcomeRecord = { id: string; actualOutcome: string; engineDecision?: string; recommendationCorrect: boolean; errorAttribution?: string | null; notes: string; reviewer: string; createdAt: string; confidenceBefore: number; approvalStatus?: string; approvedBy?: string };
type DecisionTrace = { trace_id: string; version: number; decision: Decision; confidence: number; base_confidence: number; calibration_adjustment: number; calibration_feedback_count: number; evidence_ids: string[]; conflict_ids: string[]; rule_ids: string[]; uncertainties: string[]; reasoning_path: string[]; explanation: string; model_version: string; confidence_inputs?: Record<string, unknown>; evidence_snapshot?: Record<string, unknown>[]; conflict_snapshot?: Record<string, unknown>[]; rule_snapshot?: Record<string, unknown>[]; policy: { id: string | null; key: string | null; version: number | null; effective_date: string; limit: number } };
type AuditEvent = {
  sequence: number;
  caseId: string;
  event: string;
  actor: string;
  detail: string;
  timestamp: string;
  previousHash: string;
  hash: string;
};
type Policy = { id: string; key: string; name: string; category: string; version: number; maxAmount: number; requiresInvoice: boolean; effectiveFrom: string; effectiveTo?: string | null; status: string; note: string; authoredBy?: string; authoredById?: string; approvedBy?: string; testedAt?: string | null };
type WorkspaceUser = { id: string; email: string; name: string; role: string; department: string; active: boolean; createdAt: string };
type WorkspaceSummary = { id: string; name: string; role: string; department: string; createdAt: string; memberCount: number; current: boolean };
type PendingApproval = { id: string; caseId: string; employee: string; category: string; claimed: number; engineDecision: string; actualOutcome: string; confidence: number; recommendationCorrect: boolean; notes: string; reviewer: string; reviewerId: string; createdAt: string };
type IntegrationToken = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt?: string | null; revokedAt?: string | null };
type PolicySimulation = { id: string; policyId: string; caseCount: number; changedCount: number; decisionChangedCount: number; confidenceChangedCount: number; averageConfidenceShift: number; changes: Array<{ caseId: string; employee: string; claimed: number; before: string; after: string; confidenceBefore: number; confidenceAfter: number; reason: string }>; testedAt: string; method: string };
type WorkspaceNotification = { caseId: string; title: string; detail: string; dueAt?: string | null; overdue: boolean };
type OutboundWebhook = { id: string; name: string; url: string; events: string[]; createdBy: string; createdAt: string; active: boolean; deliveryCount: number; failedCount: number };
type WebhookDelivery = { id: string; webhookId: string; webhookName: string; eventSequence: number; eventType: string; status: string; attempts: number; responseCode?: number | null; error: string; createdAt: string; updatedAt: string };
type Analytics = { caseCount: number; openCases: number; manualReview: number; flaggedCases: number; averageConfidence: number; feedbackCount: number; approvedOutcomeCases: number; correctRecommendations: number; incorrectRecommendations: number; recommendationAccuracy: number | null; confidenceSquaredError: number | null; errorAttribution: Record<string, number>; confidenceBins: Array<{ range: string; count: number; accuracy: number | null }>; calibrationFeedbackCount: number; holdoutFeedbackCount: number; holdoutAccuracy: number | null; holdoutManualReviewCount: number; holdoutRiskCoverage: Array<{ minimumConfidence: number; holdoutCaseCount: number; autoDecisionCount: number; errorCount: number; coverage: number | null; selectiveRisk: number | null }>; evaluationSplit: { method: string; calibrationSharePercent: number; holdoutSharePercent: number; independentUnit: string; metricsUseLatestApprovedOutcomePerCase: boolean }; auditEvents: number; recalibration: string; decisionDistribution: Record<string, number>; confusionMatrix: { approve: { actualApprove: number; actualReject: number }; reject: { actualApprove: number; actualReject: number }; manualReviewCount: number; binaryRecommendationCount: number }; highConfidenceErrorCount: number; categoryMetrics: Array<{ category: string; sampleCount: number; correctCount: number; accuracy: number; meanConfidence: number; confidenceSquaredError: number }>; monthlyMetrics: Array<{ month: string; sampleCount: number; correctCount: number; accuracy: number; meanConfidence: number; confidenceSquaredError: number }> };
type EvaluationBenchmark = { benchmarkId: string; benchmarkType: string; labelSource: string; independentOutcomeLabels: boolean; feedbackEligible: boolean; scenarioCount: number; passCount: number; passRate: number | null; scenarios: Array<{ caseId: string; scenario: string; expectedDecision: string; actualDecision: string; passed: boolean }> };
type AuthUser = { id: string; name: string; email: string; role: string; workspace: string; workspaceId: string; initials: string; department: string };
type AuthSession = { user: AuthUser; expiresAt: string };

const money = (value: number) => `₹${value.toLocaleString('en-IN')}`;
const initialsFor = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('');
const localDate = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const formatTimestamp = (value: string) => new Date(value).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const localDateTimeInput = (value: string) => { const date = new Date(value); const pad = (part: number) => String(part).padStart(2, '0'); return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`; };

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers });
  const contentType = response.headers.get('content-type') ?? '';
  const payload = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    const detail = typeof payload === 'object' && payload && 'detail' in payload ? String(payload.detail) : String(payload || response.statusText);
    if (response.status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new CustomEvent('trustchain:session-expired'));
    throw new Error(detail);
  }
  return payload as T;
}

function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionExpiresAt, setSessionExpiresAt] = useState('');
  const [authChecked, setAuthChecked] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [showWorkspaceCreate, setShowWorkspaceCreate] = useState(false);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const workspaceMenuRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [policyHistory, setPolicyHistory] = useState<Policy[]>([]);
  const [workspaceUsers, setWorkspaceUsers] = useState<WorkspaceUser[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApproval[]>([]);
  const [integrationTokens, setIntegrationTokens] = useState<IntegrationToken[]>([]);
  const [notifications, setNotifications] = useState<WorkspaceNotification[]>([]);
  const [newIntegrationSecret, setNewIntegrationSecret] = useState('');
  const [webhooks, setWebhooks] = useState<OutboundWebhook[]>([]);
  const [webhookDeliveries, setWebhookDeliveries] = useState<WebhookDelivery[]>([]);
  const [newWebhookSecret, setNewWebhookSecret] = useState('');
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [auditIntegrity, setAuditIntegrity] = useState<{ valid: boolean; eventsChecked: number; firstInvalidSequence?: number | null }>({ valid: true, eventsChecked: 0 });
  const [apiStatus, setApiStatus] = useState<'connecting' | 'online' | 'offline'>('connecting');
  const [loading, setLoading] = useState(true);
  const [section, setSection] = useState<Section>('overview');
  const [selectedId, setSelectedId] = useState('TC-10482');
  const [search, setSearch] = useState('');
  const [caseFilter, setCaseFilter] = useState('all');
  const [showCreate, setShowCreate] = useState(false);
  const [showReview, setShowReview] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<Policy | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!user) { setWorkspaces([]); return; }
    api<WorkspaceSummary[]>('/api/workspaces').then(setWorkspaces).catch((error) => setNotice(error instanceof Error ? error.message : 'Could not load your workspaces.'));
  }, [user]);
  useEffect(() => {
    if (!user || !['Workspace Administrator', 'Reviewer', 'Approver'].includes(user.role)) { setWorkspaceUsers([]); return; }
    api<WorkspaceUser[]>('/api/users').then(setWorkspaceUsers).catch(() => setWorkspaceUsers([]));
  }, [user]);
  useEffect(() => {
    if (!user || section !== 'approvals' || !['Workspace Administrator', 'Approver'].includes(user.role)) return;
    api<PendingApproval[]>('/api/reviews/pending').then(setPendingApprovals).catch((error) => setNotice(error instanceof Error ? error.message : 'Could not load pending approvals.'));
  }, [user, section]);
  useEffect(() => {
    if (!user || section !== 'access' || user.role !== 'Workspace Administrator') return;
    Promise.all([api<IntegrationToken[]>('/api/integrations/tokens'), api<OutboundWebhook[]>('/api/webhooks'), api<WebhookDelivery[]>('/api/webhooks/deliveries')])
      .then(([tokens, hooks, deliveries]) => { setIntegrationTokens(tokens); setWebhooks(hooks); setWebhookDeliveries(deliveries); })
      .catch((error) => setNotice(error instanceof Error ? error.message : 'Could not load integration settings.'));
  }, [user, section]);
  useEffect(() => {
    const showNotice = (event: Event) => { const detail = (event as CustomEvent<string>).detail; if (detail) setNotice(detail); };
    window.addEventListener('trustchain:notice', showNotice);
    return () => window.removeEventListener('trustchain:notice', showNotice);
  }, []);

  const refreshAudit = async () => {
    const [events, integrity, stats, notices] = await Promise.all([
      api<AuditEvent[]>('/api/audit?limit=5000'),
      api<{ valid: boolean; eventsChecked: number; firstInvalidSequence?: number | null }>('/api/audit/verify'),
      api<Analytics>('/api/analytics'),
      api<WorkspaceNotification[]>('/api/notifications'),
    ]);
    setAudit(events); setAuditIntegrity(integrity); setAnalytics(stats); setNotifications(notices);
  };
  const loadApplication = async () => {
    setLoading(true); setApiStatus('connecting');
    try {
      const [caseData, auditData, policyData, analyticsData, integrity, historyData, noticeData] = await Promise.all([
        api<CaseRecord[]>('/api/cases'), api<AuditEvent[]>('/api/audit?limit=5000'), api<Policy[]>('/api/policies'),
        api<Analytics>('/api/analytics'), api<{ valid: boolean; eventsChecked: number; firstInvalidSequence?: number | null }>('/api/audit/verify'), api<Policy[]>('/api/policies?history=true'), api<WorkspaceNotification[]>('/api/notifications'),
      ]);
      setCases(caseData); setAudit(auditData); setPolicies(policyData); setAnalytics(analyticsData); setAuditIntegrity(integrity); setPolicyHistory(historyData); setNotifications(noticeData); setApiStatus('online');
      if (caseData.length && !caseData.some((item) => item.id === selectedId)) setSelectedId(caseData[0].id);
      setNotice('');
    } catch (error) {
      setApiStatus('offline'); setNotice(error instanceof Error ? error.message : 'Could not connect to the TrustChain API.');
    } finally { setLoading(false); }
  };
  const initializeSession = async () => {
    try {
      const session = await api<AuthSession>('/api/auth/session');
      setUser(session.user); setSessionExpiresAt(session.expiresAt);
      await loadApplication();
    } catch (error) {
      setUser(null); setLoading(false);
      if (error instanceof Error && error.message !== 'Please sign in to continue.') {
        setAuthError(`Could not connect to the TrustChain API. Start the workspace with npm run dev. ${error.message}`);
      }
    } finally { setAuthChecked(true); }
  };
  const signIn = async (email: string, password: string) => {
    setAuthBusy(true); setAuthError('');
    try {
      const session = await api<AuthSession>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      setUser(session.user); setSessionExpiresAt(session.expiresAt); setAuthError('');
      await loadApplication();
    } catch (error) { setAuthError(error instanceof Error ? error.message : 'Sign in failed. Please try again.'); }
    finally { setAuthBusy(false); }
  };
  const signOut = async () => {
    setAuthBusy(true);
    try {
      await api<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
      setUser(null); setSessionExpiresAt(''); setCases([]); setAudit([]); setPolicies([]); setPolicyHistory([]);
      setAnalytics(null); setNotifications([]); setWorkspaceUsers([]); setPendingApprovals([]); setIntegrationTokens([]); setNewIntegrationSecret(''); setWebhooks([]); setWebhookDeliveries([]); setNewWebhookSecret(''); setProfileMenuOpen(false); setWorkspaceMenuOpen(false); setShowWorkspaceCreate(false); setShowProfile(false); setNotice(''); setAuthError('');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not sign out. Check your connection and retry.'); }
    finally { setAuthBusy(false); }
  };
  const resetWorkspaceView = () => {
    setCases([]); setAudit([]); setPolicies([]); setPolicyHistory([]); setAnalytics(null); setNotifications([]);
    setWorkspaceUsers([]); setPendingApprovals([]); setIntegrationTokens([]); setWebhooks([]); setWebhookDeliveries([]);
    setNewIntegrationSecret(''); setNewWebhookSecret('');
    setAuditIntegrity({ valid: true, eventsChecked: 0 }); setSelectedId(''); setSection('overview'); setSearch(''); setCaseFilter('all');
    setShowCreate(false); setShowReview(false); setEditingPolicy(null); setShowProfile(false); setCommandOpen(false);
  };
  const switchWorkspace = async (workspace: WorkspaceSummary) => {
    if (workspace.current || workspaceBusy) { setWorkspaceMenuOpen(false); return; }
    setWorkspaceBusy(true); setNotice('');
    try {
      const session = await api<AuthSession>(`/api/workspaces/${workspace.id}/switch`, { method: 'POST' });
      setUser(session.user); setSessionExpiresAt(session.expiresAt); resetWorkspaceView(); setWorkspaceMenuOpen(false);
      await loadApplication(); setNotice(`Switched to ${workspace.name}.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not switch workspaces.'); }
    finally { setWorkspaceBusy(false); }
  };
  const createWorkspace = async (name: string) => {
    setWorkspaceBusy(true); setNotice('');
    try {
      const session = await api<AuthSession>('/api/workspaces', { method: 'POST', body: JSON.stringify({ name }) });
      setUser(session.user); setSessionExpiresAt(session.expiresAt); resetWorkspaceView(); setWorkspaceMenuOpen(false); setShowWorkspaceCreate(false);
      await loadApplication(); setNotice(`${name} is ready. You are now in its isolated workspace.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not create this workspace.'); }
    finally { setWorkspaceBusy(false); }
  };
  useEffect(() => { void initializeSession(); }, []);
  useEffect(() => {
    const openCommand = (event: KeyboardEvent) => {
      if (user && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setCommandOpen(true); }
      if (event.key === 'Escape') setCommandOpen(false);
    };
    window.addEventListener('keydown', openCommand);
    return () => window.removeEventListener('keydown', openCommand);
  }, [user]);
  useEffect(() => {
    const expireSession = () => {
      setUser(null); setSessionExpiresAt(''); setWorkspaces([]); setCases([]); setAudit([]); setPolicies([]); setPolicyHistory([]);
      setAnalytics(null); setNotifications([]); setWorkspaceUsers([]); setPendingApprovals([]); setIntegrationTokens([]);
      setNewIntegrationSecret(''); setWebhooks([]); setWebhookDeliveries([]); setNewWebhookSecret('');
      setWorkspaceMenuOpen(false); setShowWorkspaceCreate(false); setProfileMenuOpen(false); setShowProfile(false); setCommandOpen(false);
      setLoading(false); setAuthError('Your session expired. Sign in again to continue.');
    };
    window.addEventListener('trustchain:session-expired', expireSession);
    return () => window.removeEventListener('trustchain:session-expired', expireSession);
  }, []);
  useEffect(() => {
    if (!profileMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => { if (!profileMenuRef.current?.contains(event.target as Node)) setProfileMenuOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setProfileMenuOpen(false); };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', closeOnOutsideClick); document.removeEventListener('keydown', closeOnEscape); };
  }, [profileMenuOpen]);
  useEffect(() => {
    if (!workspaceMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => { if (!workspaceMenuRef.current?.contains(event.target as Node)) setWorkspaceMenuOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setWorkspaceMenuOpen(false); };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', closeOnOutsideClick); document.removeEventListener('keydown', closeOnEscape); };
  }, [workspaceMenuOpen]);

  const activeCase = cases.find((item) => item.id === selectedId) ?? cases[0];
  const attachEvidence = async (file: File) => {
    if (!activeCase) return;
    setBusy(true);
    try {
      const body = new FormData(); body.append('file', file);
      const updated = await api<CaseRecord>(`/api/cases/${activeCase.id}/documents`, { method: 'POST', body });
      setCases((current) => current.map((item) => item.id === updated.id ? updated : item));
      await refreshAudit(); setNotice(`${file.name} processed and linked to ${activeCase.id}.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Document processing failed.'); }
    finally { setBusy(false); }
  };
  const addCase = async (form: HTMLFormElement) => {
    const data = new FormData(form);
    const fileInput = form.elements.namedItem('document') as HTMLInputElement | null;
    const invoiceRaw = String(data.get('invoiceAmount') ?? '').trim();
    let createdCase: CaseRecord | null = null;
    setBusy(true);
    try {
      const created = await api<CaseRecord>('/api/cases', { method: 'POST', body: JSON.stringify({
        employee: String(data.get('employee') ?? '').trim(), department: String(data.get('department') || 'Operations'),
        category: String(data.get('category') || 'Other'), claimed: Number(data.get('claimed')),
        invoiceAmount: invoiceRaw ? Number(invoiceRaw) : null, invoiceNo: String(data.get('invoiceNo') || ''),
        vendor: String(data.get('vendor') || ''), transactionDate: String(data.get('transactionDate') || localDate()),
        duplicateFlag: data.get('duplicate') === 'on', submit: data.get('submit') === 'on',
      }) });
      createdCase = created;
      let next = created;
      if (fileInput?.files?.[0]) {
        const upload = new FormData(); upload.append('file', fileInput.files[0]);
        next = await api<CaseRecord>(`/api/cases/${created.id}/documents`, { method: 'POST', body: upload });
      }
      setCases((current) => [next, ...current.filter((item) => item.id !== next.id)]);
      setSelectedId(next.id); setSection('review'); setShowCreate(false); await refreshAudit();
      setNotice(next.status === 'DRAFT' ? `Draft ${next.id} saved. Submit it when the request is ready for analysis.` : `Case ${next.id} created. ${next.decision} recommended at ${next.confidence}% confidence.`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Unknown error';
      if (createdCase) {
        setCases((current) => [createdCase!, ...current.filter((item) => item.id !== createdCase!.id)]);
        setSelectedId(createdCase.id); setSection('review'); setShowCreate(false);
        try { await refreshAudit(); } catch { /* The saved case remains available after refresh. */ }
        setNotice(`Case ${createdCase.id} was saved, but its document could not be processed: ${detail}. You can retry the upload from the case review.`);
      } else setNotice(detail || 'Could not create the case.');
    }
    finally { setBusy(false); }
  };
  const resolveCase = async (form: HTMLFormElement) => {
    if (!activeCase) return;
    const data = new FormData(form);
    const recommendationCorrect = data.get('correct') === 'yes';
    setBusy(true);
    try {
      const updated = await api<CaseRecord>(`/api/cases/${activeCase.id}/outcomes`, { method: 'POST', body: JSON.stringify({
        outcome: String(data.get('outcome')), recommendation_correct: recommendationCorrect,
        error_attribution: recommendationCorrect ? null : String(data.get('stage') || 'Decision orchestration'),
        notes: String(data.get('notes') || ''), reviewer: user?.name || 'Reviewer',
      }) });
      setCases((current) => current.map((item) => item.id === updated.id ? updated : item));
      setShowReview(false); await refreshAudit();
      setNotice(updated.pendingReview ? `Outcome for ${activeCase.id} is waiting for an independent approver.` : `Reviewer outcome saved for ${activeCase.id}; future confidence uses this verified feedback.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not record reviewer outcome.'); }
    finally { setBusy(false); }
  };
  const updatePolicy = async (form: HTMLFormElement) => {
    const data = new FormData(form);
    if (!editingPolicy) return;
    setBusy(true);
    try {
      const policy = await api<Policy>(`/api/policies/${editingPolicy.id}`, { method: 'PATCH', body: JSON.stringify({
        max_amount: Number(data.get('maxAmount')), effective_from: String(data.get('effectiveFrom')), note: String(data.get('note') || ''), requires_invoice: data.get('requiresInvoice') === 'on',
      }) });
      const [nextPolicies, history] = await Promise.all([api<Policy[]>('/api/policies'), api<Policy[]>('/api/policies?history=true'), refreshAudit()]);
      setPolicies(nextPolicies); setPolicyHistory(history); setEditingPolicy(null);
      setNotice(`${policy.category} policy v${policy.version} saved as a draft. Run a what-if simulation and request independent approval before it becomes active.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not create the policy draft.'); }
    finally { setBusy(false); }
  };

  const refreshCase = (updated: CaseRecord) => setCases((current) => current.map((item) => item.id === updated.id ? updated : item));
  const submitDraft = async (caseId: string) => {
    setBusy(true);
    try { const updated = await api<CaseRecord>(`/api/cases/${caseId}/submit`, { method: 'POST' }); refreshCase(updated); await refreshAudit(); setNotice(`Draft ${caseId} submitted and analyzed.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not submit this draft.'); }
    finally { setBusy(false); }
  };
  const assignCase = async (caseId: string, form: HTMLFormElement) => {
    const data = new FormData(form); setBusy(true);
    try { const dueLocal = String(data.get('dueAt') || ''); const updated = await api<CaseRecord>(`/api/cases/${caseId}/assignment`, { method: 'PATCH', body: JSON.stringify({ assigned_to: String(data.get('assignedTo') || '') || null, due_at: dueLocal ? new Date(dueLocal).toISOString() : null, priority: String(data.get('priority') || 'NORMAL') }) }); refreshCase(updated); await refreshAudit(); setNotice(`Queue assignment updated for ${caseId}.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not update assignment.'); }
    finally { setBusy(false); }
  };
  const changeCaseStatus = async (caseId: string, action: 'close' | 'reopen', reason: string) => {
    setBusy(true);
    try { const updated = await api<CaseRecord>(`/api/cases/${caseId}/${action}`, { method: 'POST', body: JSON.stringify({ reason }) }); refreshCase(updated); await refreshAudit(); setNotice(`Case ${caseId} ${action === 'close' ? 'closed' : 'reopened'}.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : `Could not ${action} this case.`); }
    finally { setBusy(false); }
  };
  const correctEvidence = async (evidenceId: string, value: string, reason: string) => {
    setBusy(true);
    try { const updated = await api<CaseRecord>(`/api/evidence/${evidenceId}/correction`, { method: 'POST', body: JSON.stringify({ value, reason }) }); refreshCase(updated); await refreshAudit(); setNotice(`Evidence corrected and a new decision trace created for ${updated.id}.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not correct evidence.'); }
    finally { setBusy(false); }
  };
  const retryDocument = async (documentId: string) => {
    setBusy(true);
    try { const updated = await api<CaseRecord>(`/api/documents/${documentId}/retry`, { method: 'POST' }); refreshCase(updated); await refreshAudit(); setNotice(`Extraction retried for ${updated.id}.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not retry extraction.'); }
    finally { setBusy(false); }
  };
  const approveOverride = async (approval: PendingApproval, action: 'APPROVE' | 'REJECT', reason: string) => {
    setBusy(true);
    try { const updated = await api<CaseRecord>(`/api/reviews/${approval.id}/decision`, { method: 'POST', body: JSON.stringify({ action, reason }) }); refreshCase(updated); setPendingApprovals((items) => items.filter((item) => item.id !== approval.id)); await refreshAudit(); setNotice(`Independent review ${action.toLowerCase()}d for ${approval.caseId}.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not complete independent review.'); }
    finally { setBusy(false); }
  };
  const simulatePolicy = async (policy: Policy) => api<PolicySimulation>(`/api/policies/${policy.id}/simulate`, { method: 'POST' });
  const approvePolicy = async (policy: Policy, reason: string) => {
    setBusy(true);
    try { await api<Policy>(`/api/policies/${policy.id}/approve`, { method: 'POST', body: JSON.stringify({ reason }) }); const [next, history] = await Promise.all([api<Policy[]>('/api/policies'), api<Policy[]>('/api/policies?history=true')]); setPolicies(next); setPolicyHistory(history); await refreshAudit(); setNotice(`${policy.key} v${policy.version} approved and published.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not approve the policy.'); }
    finally { setBusy(false); }
  };
  const createWorkspaceUser = async (form: HTMLFormElement) => {
    const data = new FormData(form); setBusy(true);
    try { const created = await api<WorkspaceUser>('/api/users', { method: 'POST', body: JSON.stringify({ name: String(data.get('name')), email: String(data.get('email')), role: String(data.get('role')), password: String(data.get('password')) }) }); setWorkspaceUsers((items) => [...items, created].sort((a,b) => a.name.localeCompare(b.name))); setWorkspaces((items) => items.map((workspace) => workspace.id === user?.workspaceId ? { ...workspace, memberCount: workspace.memberCount + 1 } : workspace)); form.reset(); await refreshAudit(); setNotice(`Workspace account created for ${created.name}.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not create the account.'); }
    finally { setBusy(false); }
  };
  const addWorkspaceMember = async (form: HTMLFormElement) => {
    const data = new FormData(form); setBusy(true);
    try {
      const member = await api<WorkspaceUser>('/api/workspaces/members', { method: 'POST', body: JSON.stringify({ email: String(data.get('email')).trim(), role: String(data.get('role')) }) });
      setWorkspaceUsers((items) => [...items, member].sort((a,b) => a.name.localeCompare(b.name)));
      setWorkspaces((items) => items.map((workspace) => workspace.id === user?.workspaceId ? { ...workspace, memberCount: workspace.memberCount + 1 } : workspace));
      form.reset(); await refreshAudit(); setNotice(`${member.name} now has ${member.role} access to ${user?.workspace}.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not add this account to the workspace.'); }
    finally { setBusy(false); }
  };
  const updateWorkspaceUser = async (member: WorkspaceUser, change: Partial<Pick<WorkspaceUser, 'role' | 'active'>>) => {
    setBusy(true);
    try {
      const updated = await api<{ id: string; role: string; active: boolean }>(`/api/users/${member.id}`, { method: 'PATCH', body: JSON.stringify(change) });
      const memberCountDelta = Number(updated.active) - Number(member.active);
      setWorkspaceUsers((items) => items.map((item) => item.id === member.id ? { ...item, ...updated } : item));
      setWorkspaces((items) => items.map((workspace) => workspace.id === user?.workspaceId ? { ...workspace, role: member.id === user?.id ? updated.role : workspace.role, memberCount: Math.max(0, workspace.memberCount + memberCountDelta) } : workspace));
      if (user?.id === member.id) { setUser((current) => current ? { ...current, role: updated.role } : current); if (updated.role !== 'Workspace Administrator') setSection('overview'); }
      await refreshAudit(); setNotice(`Access updated for ${member.name}.`);
    }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not update workspace access.'); }
    finally { setBusy(false); }
  };
  const createIntegrationToken = async (form: HTMLFormElement) => {
    const data = new FormData(form); setBusy(true);
    try { const created = await api<IntegrationToken & { token: string }>('/api/integrations/tokens', { method: 'POST', body: JSON.stringify({ name: String(data.get('name')) }) }); setNewIntegrationSecret(created.token); setIntegrationTokens((items) => [created, ...items]); form.reset(); await refreshAudit(); setNotice('Integration secret created. Copy it now; it will not be shown again.'); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not create the integration credential.'); }
    finally { setBusy(false); }
  };
  const revokeIntegrationToken = async (token: IntegrationToken) => {
    setBusy(true);
    try { await api(`/api/integrations/tokens/${token.id}`, { method: 'DELETE' }); setIntegrationTokens((items) => items.map((item) => item.id === token.id ? { ...item, revokedAt: new Date().toISOString() } : item)); await refreshAudit(); setNotice(`${token.name} credential revoked.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not revoke the integration credential.'); }
    finally { setBusy(false); }
  };
  const createWebhook = async (form: HTMLFormElement) => {
    const data = new FormData(form); setBusy(true);
    try { const created = await api<OutboundWebhook & { secret: string }>('/api/webhooks', { method: 'POST', body: JSON.stringify({ name: String(data.get('name')), url: String(data.get('url')).trim(), events: data.getAll('events').map(String) }) }); setWebhooks((items) => [{ ...created, deliveryCount: 0, failedCount: 0 }, ...items]); setNewWebhookSecret(created.secret); form.reset(); await refreshAudit(); setNotice('Webhook signing secret created. Copy it now; it will not be shown again.'); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not create the webhook.'); }
    finally { setBusy(false); }
  };
  const disableWebhook = async (hook: OutboundWebhook) => {
    setBusy(true);
    try { await api(`/api/webhooks/${hook.id}`, { method: 'DELETE' }); setWebhooks((items) => items.map((item) => item.id === hook.id ? { ...item, active: false } : item)); await refreshAudit(); setNotice(`${hook.name} webhook disabled.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not disable the webhook.'); }
    finally { setBusy(false); }
  };
  const retryWebhookDelivery = async (delivery: WebhookDelivery) => {
    try { await api(`/api/webhooks/deliveries/${delivery.id}/retry`, { method: 'POST' }); setWebhookDeliveries((items) => items.map((item) => item.id === delivery.id ? { ...item, status: 'QUEUED', error: '' } : item)); setNotice(`Webhook delivery ${delivery.id} queued for retry.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not retry this webhook delivery.'); }
  };
  const refreshWebhookState = async () => {
    try { const [hooks, deliveries] = await Promise.all([api<OutboundWebhook[]>('/api/webhooks'), api<WebhookDelivery[]>('/api/webhooks/deliveries')]); setWebhooks(hooks); setWebhookDeliveries(deliveries); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not refresh webhook delivery status.'); }
  };

  const visibleCases = useMemo(() => cases.filter((item) => {
    const matchesSearch = `${item.id} ${item.employee} ${item.category} ${item.vendor}`.toLowerCase().includes(search.toLowerCase());
    const matchesFilter = caseFilter === 'all'
      || (caseFilter === 'review' && !item.resolved && item.decision === 'MANUAL REVIEW')
      || (caseFilter === 'approval' && item.status === 'PENDING_APPROVAL')
      || (caseFilter === 'draft' && item.status === 'DRAFT')
      || (caseFilter === 'assigned' && Boolean(item.assignedTo))
      || (caseFilter === 'overdue' && Boolean(item.dueAt && new Date(item.dueAt).getTime() < Date.now() && !item.resolved))
      || (caseFilter === 'closed' && item.status === 'CLOSED')
      || (caseFilter === 'flagged' && (item.duplicate || item.missing || Boolean(item.conflicts?.length) || (item.invoiceAmount !== null && item.invoiceAmount !== item.claimed)))
      || (caseFilter === 'resolved' && Boolean(item.resolved));
    return matchesSearch && matchesFilter;
  }), [cases, search, caseFilter]);
  const openCases = analytics?.openCases ?? cases.filter((item) => !item.resolved).length;
  const manualCases = analytics?.manualReview ?? cases.filter((item) => !item.resolved && item.decision === 'MANUAL REVIEW').length;
  const flaggedCases = analytics?.flaggedCases ?? cases.filter((item) => item.duplicate || item.missing || (item.invoiceAmount !== null && item.invoiceAmount !== item.claimed)).length;
  const averageConfidence = analytics?.averageConfidence ?? Math.round(cases.reduce((total, item) => total + item.confidence, 0) / Math.max(cases.length, 1));
  const goToReview = (id: string) => { setSelectedId(id); setSection('review'); };
  const canCreateCases = ['Workspace Administrator','Submitter','Reviewer'].includes(user?.role || '');
  const canExportAudit = ['Workspace Administrator','Auditor','Reviewer','Approver'].includes(user?.role || '');
  const exportAudit = async () => {
    try {
      const bundle = await api<Record<string, unknown>>('/api/export/audit.json');
      const file = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(file); const link = document.createElement('a'); link.href = url;
      link.download = 'trustchain-audit-ledger.json'; link.click(); URL.revokeObjectURL(url);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not export the audit bundle.'); }
  };
  const exportCaseTrace = async (caseId: string) => {
    try {
      const trace = await api<Record<string, unknown>>(`/api/export/cases/${caseId}.json`);
      const file = new Blob([JSON.stringify(trace, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(file); const link = document.createElement('a'); link.href = url;
      link.download = `trustchain-${caseId}-decision-trace.json`; link.click(); URL.revokeObjectURL(url);
    } catch (error) { setNotice(error instanceof Error ? error.message : `Could not export ${caseId}.`); }
  };

  if (!authChecked) return <AuthLoadingScreen />;
  if (!user) return <LoginPage busy={authBusy} error={authError} onSubmit={signIn} />;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><GitBranch size={20} /></span><span>trustchain<span className="brand-ai">.ai</span></span></div>
        <div className="workspace-menu-wrap" ref={workspaceMenuRef}>
          <button className="workspace-switch" type="button" aria-label={`Switch workspace. Current workspace: ${user.workspace}`} aria-expanded={workspaceMenuOpen} onClick={() => setWorkspaceMenuOpen((open) => !open)}>
            <span className="workspace-glyph">{initialsFor(user.workspace)}</span><span className="workspace-text"><strong>{user.workspace}</strong><small>{user.department} workspace</small></span><ChevronDown size={15} />
          </button>
          {workspaceMenuOpen && <div className="workspace-popover" role="menu" aria-label="Your workspaces">
            <div className="workspace-popover-head"><span><strong>Workspaces</strong><small>Switching changes your data scope</small></span><span className="workspace-count">{workspaces.length}</span></div>
            <div className="workspace-option-list">{workspaces.map((workspace) => <button key={workspace.id} type="button" role="menuitemradio" aria-checked={workspace.current} className={`workspace-option ${workspace.current ? 'current' : ''}`} disabled={workspaceBusy} onClick={() => void switchWorkspace(workspace)}>
              <span className="workspace-option-glyph">{initialsFor(workspace.name)}</span><span className="workspace-option-copy"><strong>{workspace.name}</strong><small>{workspace.role} · {workspace.memberCount} {workspace.memberCount === 1 ? 'member' : 'members'}</small></span>{workspace.current ? <Check size={16} /> : <ArrowRight size={14} />}
            </button>)}</div>
            {user.role === 'Workspace Administrator' ? <button type="button" className="workspace-create-action" disabled={workspaceBusy} onClick={() => { setWorkspaceMenuOpen(false); setShowWorkspaceCreate(true); }}><span><Plus size={16} /></span><span><strong>Create workspace</strong><small>Start a separate decision portfolio</small></span><ArrowUpRight size={14} /></button> : <div className="workspace-admin-note">Ask a workspace administrator to create another workspace.</div>}
            <div className="workspace-isolation-caption"><ShieldCheck size={13} /> Cases, policies, and audit events stay isolated.</div>
          </div>}
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <NavButton active={section === 'overview'} icon={<LayoutDashboard size={18} />} label="Overview" onClick={() => setSection('overview')} />
          <NavButton active={section === 'cases' || section === 'review'} icon={<FileCheck2 size={18} />} label="Cases" count={openCases} onClick={() => setSection('cases')} />
          <NavButton active={section === 'intelligence'} icon={<BarChart3 size={18} />} label="Portfolio intelligence" onClick={() => setSection('intelligence')} />
          <NavButton active={section === 'graph'} icon={<GitBranch size={18} />} label="Evidence graph" onClick={() => setSection('graph')} />
          <NavButton active={section === 'audit'} icon={<Fingerprint size={18} />} label="Audit trail" onClick={() => setSection('audit')} />
          <NavButton active={section === 'feedback'} icon={<Activity size={18} />} label="Outcome feedback" onClick={() => setSection('feedback')} />
          <NavButton active={section === 'evaluation'} icon={<Gauge size={18} />} label="Evaluation lab" onClick={() => setSection('evaluation')} />
        </nav>
        <div className="nav-label system-label">GOVERNANCE</div>
        <nav className="side-nav">
          <NavButton active={section === 'policies'} icon={<ShieldCheck size={18} />} label="Policy library" onClick={() => setSection('policies')} />
          {['Workspace Administrator', 'Approver'].includes(user.role) && <NavButton active={section === 'approvals'} icon={<UserRoundCheck size={18} />} label="Approval queue" count={pendingApprovals.length || undefined} onClick={() => setSection('approvals')} />}
          {user.role === 'Workspace Administrator' && <NavButton active={section === 'access'} icon={<UsersRound size={18} />} label="Workspace access" onClick={() => setSection('access')} />}
          <NavButton icon={<UserCircle size={18} />} label="My account" onClick={() => setShowProfile(true)} />
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-icon"><CircleHelp size={17} /></span><div><strong>Decision assurance</strong><small>Evidence · policy · outcome</small></div><ShieldCheck size={15} /></div>
          <button className="profile profile-trigger" onClick={() => setShowProfile(true)} aria-label="Open my profile"><span className="profile-avatar">{user.initials}</span><span className="profile-copy"><strong>{user.name}</strong><small>{user.role}</small></span><MoreHorizontal size={18} /></button>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar"><div className="breadcrumbs"><span>{user.workspace}</span><ChevronRight size={14} /><strong>{sectionName(section)}</strong></div>
          <div className="top-actions"><button className="command-trigger" onClick={() => setCommandOpen(true)} aria-label="Open quick search and commands"><Search size={15} /><span>Search or jump to…</span><kbd>Ctrl K</kbd></button><button className={`environment-pill api-${apiStatus}`} onClick={() => { if (apiStatus === 'offline') void loadApplication(); }} title="Click to reconnect when the API is offline"><span className="pulse-dot" /> {apiStatus === 'online' ? 'API CONNECTED' : apiStatus === 'connecting' ? 'CONNECTING' : 'API OFFLINE'}</button><NotificationsMenu notifications={notifications} onSelect={goToReview} /><button className="icon-button" aria-label="Refresh data" onClick={() => void loadApplication()}><RefreshCw size={17} /></button><div className="top-divider" /><div className="profile-menu-wrap" ref={profileMenuRef}><button className="top-avatar" aria-label="Open profile menu" aria-expanded={profileMenuOpen} onClick={() => setProfileMenuOpen((open) => !open)}>{user.initials}</button>{profileMenuOpen && <ProfileMenu user={user} busy={authBusy} onProfile={() => { setProfileMenuOpen(false); setShowProfile(true); }} onSignOut={() => void signOut()} />}</div></div>
        </header>
        <div className="content-wrap">
          {apiStatus === 'offline' && <div className="api-error panel"><AlertCircle size={18} /><div><strong>Decision API is offline</strong><span>Start the app with <code>npm run dev</code>. The API and web app start together.</span></div><button className="button button-secondary button-small" onClick={() => void loadApplication()}>Retry connection</button></div>}
          {loading && <div className="loading-state"><span className="pulse-dot" /> Loading cases, policies, calibration history, and audit ledger…</div>}
          {!loading && apiStatus === 'online' && section === 'overview' && activeCase && <Overview cases={cases} activeCase={activeCase} reviewerName={user.name} canCreate={canCreateCases} canExportAudit={canExportAudit} openCases={openCases} manualCases={manualCases} averageConfidence={averageConfidence} flaggedCases={flaggedCases} audit={audit} auditIntegrity={auditIntegrity} onReview={goToReview} onGraph={() => setSection('graph')} onNew={() => setShowCreate(true)} onSection={setSection} onExport={exportAudit} />}
          {!loading && apiStatus === 'online' && section === 'cases' && <CasesPage cases={visibleCases} search={search} filter={caseFilter} canCreate={canCreateCases} onFilter={setCaseFilter} onSearch={setSearch} onSelect={goToReview} onNew={() => setShowCreate(true)} />}
          {!loading && apiStatus === 'online' && section === 'intelligence' && <PortfolioIntelligencePage cases={cases} onSelect={goToReview} onCases={() => setSection('cases')} />}
          {!loading && apiStatus === 'online' && section === 'review' && activeCase && <ReviewPage item={activeCase} audit={audit.filter((event) => event.caseId === activeCase.id)} users={workspaceUsers} currentUser={user} onBack={() => setSection('cases')} onGraph={() => setSection('graph')} onResolve={() => setShowReview(true)} onExport={() => void exportCaseTrace(activeCase.id)} onAttach={attachEvidence} onCorrectEvidence={correctEvidence} onRetryDocument={retryDocument} onSubmitDraft={submitDraft} onAssign={assignCase} onCloseCase={(reason) => void changeCaseStatus(activeCase.id, 'close', reason)} onReopenCase={(reason) => void changeCaseStatus(activeCase.id, 'reopen', reason)} onOpenApprovals={() => setSection('approvals')} onAnalyze={async () => { setBusy(true); try { const updated=await api<CaseRecord>(`/api/cases/${activeCase.id}/analyze`,{method:'POST'}); refreshCase(updated); await refreshAudit(); setNotice(`Analysis v${updated.decisionTrace?.version} completed.`); } catch(error){setNotice(error instanceof Error?error.message:'Reanalysis failed.');} finally{setBusy(false);} }} busy={busy} />}
          {!loading && apiStatus === 'online' && section === 'graph' && activeCase && <GraphPage item={activeCase} onBack={() => setSection('review')} />}
          {!loading && apiStatus === 'online' && section === 'audit' && <AuditPage audit={audit} cases={cases} canExportAudit={canExportAudit} onExport={exportAudit} onSelect={goToReview} integrity={auditIntegrity} />}
          {!loading && apiStatus === 'online' && section === 'feedback' && <FeedbackPage cases={cases} audit={audit} analytics={analytics} onSelect={goToReview} />}
          {!loading && apiStatus === 'online' && section === 'evaluation' && <EvaluationLab cases={cases} analytics={analytics} onSelect={goToReview} onNew={() => setShowCreate(true)} onFeedback={() => setSection('feedback')} />}
          {!loading && apiStatus === 'online' && section === 'policies' && <PolicyPage policies={policies} history={policyHistory} currentUser={user} onEdit={setEditingPolicy} onSimulate={simulatePolicy} onApprove={approvePolicy} />}
          {!loading && apiStatus === 'online' && section === 'approvals' && <ApprovalsPage approvals={pendingApprovals} busy={busy} currentUser={user} onSelect={goToReview} onDecide={approveOverride} />}
          {!loading && apiStatus === 'online' && section === 'access' && user.role === 'Workspace Administrator' && <><WorkspaceAccessPage users={workspaceUsers} tokens={integrationTokens} newSecret={newIntegrationSecret} busy={busy} onCreateUser={createWorkspaceUser} onAddMember={addWorkspaceMember} onUpdateUser={updateWorkspaceUser} onCreateToken={createIntegrationToken} onRevokeToken={revokeIntegrationToken} onCopySecret={() => { void navigator.clipboard.writeText(newIntegrationSecret); setNotice('Integration secret copied to clipboard.'); }} onDismissSecret={() => setNewIntegrationSecret('')} /><OutboundWebhooksPanel webhooks={webhooks} deliveries={webhookDeliveries} secret={newWebhookSecret} busy={busy} onCreate={createWebhook} onDisable={disableWebhook} onRetry={retryWebhookDelivery} onRefresh={refreshWebhookState} onCopy={() => { void navigator.clipboard.writeText(newWebhookSecret); setNotice('Webhook signing secret copied to clipboard.'); }} onDismiss={() => setNewWebhookSecret('')} /></>}
          {!loading && apiStatus === 'online' && cases.length === 0 && section !== 'intelligence' && <div className="empty-state"><FileCheck2 size={22} /><strong>No reimbursement cases yet</strong><span>{canCreateCases ? 'Create a case to begin an auditable decision.' : 'Your workspace has no cases to review yet.'}</span>{canCreateCases && <button className="button button-primary" onClick={() => setShowCreate(true)}><Plus size={15} /> Create first case</button>}</div>}
        </div>
      </main>
      {showCreate && <CreateModal policies={policies} onClose={() => setShowCreate(false)} onSubmit={addCase} busy={busy} />}
      {showReview && activeCase && <ResolveModal item={activeCase} onClose={() => setShowReview(false)} onSubmit={resolveCase} busy={busy} />}
      {editingPolicy && <PolicyModal policy={editingPolicy} onClose={() => setEditingPolicy(null)} onSubmit={updatePolicy} busy={busy} />}
      {showProfile && <ProfileModal user={user} expiresAt={sessionExpiresAt} busy={authBusy} onClose={() => setShowProfile(false)} onSignOut={() => void signOut()} />}
      {showWorkspaceCreate && user.role === 'Workspace Administrator' && <WorkspaceCreateModal busy={workspaceBusy} onClose={() => setShowWorkspaceCreate(false)} onSubmit={createWorkspace} />}
      {commandOpen && <CommandPalette cases={cases} canCreate={canCreateCases} canExportAudit={canExportAudit} onClose={() => setCommandOpen(false)} onNavigate={(next) => { setSection(next); setCommandOpen(false); }} onSelectCase={(id) => { goToReview(id); setCommandOpen(false); }} onNewCase={() => { setShowCreate(true); setCommandOpen(false); }} onExportAudit={() => { setCommandOpen(false); void exportAudit(); }} />}
      {notice && <div className="toast"><span className="toast-check"><Check size={15} /></span>{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={15} /></button></div>}
    </div>
  );
}

function AuthLoadingScreen() {
  return <main className="auth-loading"><span className="auth-logo"><GitBranch size={21} /></span><strong>trustchain<span>.ai</span></strong><div className="auth-loading-track"><i /></div><small>Loading your secure workspace…</small></main>;
}

function WorkspaceCreateModal({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (name: string) => void }) {
  const [name, setName] = useState('');
  return <div className="modal-backdrop workspace-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="modal-card workspace-create-modal" role="dialog" aria-modal="true" aria-labelledby="workspace-create-title">
      <form onSubmit={(event) => { event.preventDefault(); if (name.trim().length >= 2) onSubmit(name.trim()); }}>
        <div className="modal-header"><div><span className="modal-icon workspace-modal-icon"><Building2 size={16} /></span><span><strong id="workspace-create-title">Create a workspace</strong><small>Set up another decision portfolio</small></span></div><button type="button" className="modal-close" aria-label="Close" disabled={busy} onClick={onClose}><X size={17} /></button></div>
        <div className="modal-body">
          <p className="workspace-create-copy">Give this workspace a clear organization name. You will become its administrator and switch into it as soon as it is created.</p>
          <label className="field-label" htmlFor="new-workspace-name">WORKSPACE NAME<input id="new-workspace-name" autoFocus minLength={2} maxLength={80} placeholder="e.g. Acme Finance" value={name} onChange={(event) => setName(event.target.value)} required /></label>
          <div className="workspace-isolation-note"><ShieldCheck size={17} /><span><strong>Separate by design</strong><small>A fresh policy library is created. Cases, evidence, users, and audit history remain scoped to each workspace.</small></span></div>
        </div>
        <div className="modal-footer"><button type="button" className="button button-secondary" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={busy || name.trim().length < 2}>{busy ? <><span className="auth-spinner" /> Creating…</> : <><Plus size={14} /> Create workspace</>}</button></div>
      </form>
    </section>
  </div>;
}

function LoginPage({ busy, error, onSubmit }: { busy: boolean; error: string; onSubmit: (email: string, password: string) => void }) {
  const [email, setEmail] = useState('nisha.rao@northstar.local');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  return <div className="auth-shell">
    <section className="auth-story">
      <div className="auth-story-glow" /><div className="auth-story-grid" />
      <div className="auth-brand"><span className="auth-logo"><GitBranch size={20} /></span><span>trustchain<span>.ai</span></span></div>
      <div className="auth-story-content"><span className="auth-overline"><i /> DECISION ASSURANCE PLATFORM</span><h1>Every decision.<br /><em>Accounted for.</em></h1><p>Evidence, policy, uncertainty and outcomes connected in one transparent decision record.</p>
        <div className="auth-story-metrics"><div><strong>01</strong><span>Source-linked evidence</span></div><div><strong>02</strong><span>Explainable decisions</span></div><div><strong>03</strong><span>Outcome-calibrated confidence</span></div></div>
        <div className="auth-flow-card"><div className="auth-flow-head"><span><Activity size={14} /> DECISION TRACE</span><small><i /> LIVE WORKSPACE</small></div><div className="auth-flow"><span><FileCheck2 size={14} /><b>Evidence</b></span><i /><span><ShieldCheck size={14} /><b>Policy</b></span><i /><span><GitBranch size={14} /><b>Decision</b></span><i /><span><Fingerprint size={14} /><b>Audit</b></span></div><div className="auth-flow-foot"><span>Every recommendation has a trace.</span><span><ShieldCheck size={13} /> Reviewable by design</span></div></div>
      </div>
      <div className="auth-story-footer"><span>TRUSTCHAIN AI</span><span>EXPLAINABLE · TRACEABLE · ACCOUNTABLE</span></div>
    </section>
    <main className="auth-main"><div className="auth-main-top"><span><span className="auth-workspace-mark">T</span> Workspace access</span><span className="auth-local-label"><i /> LOCAL MULTI-WORKSPACE</span></div>
      <div className="auth-card-wrap"><div className="auth-card-eyebrow"><LockKeyhole size={14} /> PRIVATE REVIEW WORKSPACE</div><h2>Welcome back</h2><p className="auth-subtitle">Sign in to review cases and audit decisions.</p>
        {error && <div className="auth-error" role="alert"><AlertCircle size={16} /><span>{error}</span></div>}
        <form className="auth-form" onSubmit={(event) => { event.preventDefault(); onSubmit(email, password); }}>
          <label className="auth-label" htmlFor="auth-email">WORK EMAIL</label><div className="auth-input-wrap"><Mail size={16} /><input id="auth-email" type="email" autoComplete="username" placeholder="name@company.com" value={email} onChange={(event) => setEmail(event.target.value)} required /></div>
          <div className="auth-password-label"><label className="auth-label" htmlFor="auth-password">PASSWORD</label><span>12 hour session</span></div><div className="auth-input-wrap"><LockKeyhole size={16} /><input id="auth-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" value={password} onChange={(event) => setPassword(event.target.value)} required /><button type="button" className="auth-password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((visible) => !visible)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div>
          <button type="submit" className="auth-submit" disabled={busy}>{busy ? <><span className="auth-spinner" /> Signing in…</> : <>Sign in to workspace <ArrowRight size={16} /></>}</button>
        </form>
        <div className="auth-demo-card"><div className="auth-demo-icon"><Sparkles size={15} /></div><div className="auth-demo-copy"><strong>Local demo access</strong><span>Use the sample workspace administrator account.</span><code>nisha.rao@northstar.local</code></div><button type="button" onClick={() => { setEmail('nisha.rao@northstar.local'); setPassword('TrustChain!2026'); }}>Fill credentials</button></div>
        <div className="auth-data-note"><ShieldCheck size={15} /><span>Case files and decision records stay within their selected local workspace. The demo account is for local evaluation.</span></div>
        <div className="auth-card-footer"><span>TRUSTCHAIN AI · FINANCE REVIEW</span><span>v2.2.0</span></div>
      </div>
      <div className="auth-main-footer"><span>Need access? Contact your workspace administrator.</span><span>© 2026 TrustChain AI</span></div>
    </main>
  </div>;
}

function NotificationsMenu({ notifications, onSelect }: { notifications: WorkspaceNotification[]; onSelect: (caseId: string) => void }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const urgentCount = notifications.filter((item) => item.overdue || item.title.includes('Pending Approval')).length;
  return <div className="notification-wrap" ref={menuRef}><button className="icon-button notification-trigger" aria-label={`Notifications${notifications.length ? ` · ${notifications.length} items` : ''}`} aria-expanded={open} onClick={() => setOpen((value) => !value)}><Bell size={17} />{notifications.length > 0 && <i>{notifications.length > 9 ? '9+' : notifications.length}</i>}</button>{open && <section className="notification-popover"><div className="notification-popover-head"><span><strong>Work queue</strong><small>{notifications.length} assigned or approval items</small></span><span className="notification-health">{urgentCount ? `${urgentCount} urgent` : 'On track'}</span></div><div className="notification-list">{notifications.map((item) => <button key={item.caseId} className="notification-item" onClick={() => { setOpen(false); onSelect(item.caseId); }}><i className={item.overdue ? 'overdue' : ''} /><span><strong>{item.title}</strong><small>{item.detail}{item.dueAt ? ` · due ${formatTimestamp(item.dueAt)}` : ''}</small></span><ChevronRight size={14} /></button>)}{notifications.length === 0 && <div className="notification-empty"><BadgeCheck size={17} /><strong>Nothing needs attention</strong><span>Assigned cases and independent approvals appear here.</span></div>}</div></section>}</div>;
}

function ProfileMenu({ user, busy, onProfile, onSignOut }: { user: AuthUser; busy: boolean; onProfile: () => void; onSignOut: () => void }) {
  return <div className="profile-popover" role="menu"><div className="profile-popover-head"><span className="profile-popover-avatar">{user.initials}</span><span><strong>{user.name}</strong><small>{user.email}</small></span><i className="profile-online-dot" /></div><div className="profile-role-chip"><ShieldCheck size={13} /> {user.role}</div><button className="profile-menu-item" role="menuitem" onClick={onProfile}><UserCircle size={16} /><span><strong>My information</strong><small>Account and workspace details</small></span><ChevronRight size={15} /></button><div className="profile-menu-divider" /><button className="profile-menu-item signout-item" role="menuitem" onClick={onSignOut} disabled={busy}><LogOut size={16} /><span><strong>{busy ? 'Signing out…' : 'Sign out'}</strong><small>End this workspace session</small></span></button></div>;
}

function ProfileModal({ user, expiresAt, busy, onClose, onSignOut }: { user: AuthUser; expiresAt: string; busy: boolean; onClose: () => void; onSignOut: () => void }) {
  return <div className="modal-backdrop profile-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><section className="profile-modal panel" role="dialog" aria-modal="true" aria-labelledby="profile-title"><div className="profile-modal-header"><div className="profile-modal-identity"><span className="profile-modal-avatar">{user.initials}</span><span><small>WORKSPACE PROFILE</small><strong id="profile-title">{user.name}</strong><em>{user.role}</em></span></div><button className="modal-close" onClick={onClose} aria-label="Close profile"><X size={18} /></button></div><div className="profile-detail-grid"><div><small>WORK EMAIL</small><strong>{user.email}</strong></div><div><small>WORKSPACE</small><strong><Building2 size={14} /> {user.workspace}</strong></div><div><small>DEPARTMENT</small><strong>{user.department}</strong></div><div><small>ACCOUNT TYPE</small><strong><ShieldCheck size={14} /> {user.role}</strong></div><div className="profile-session-detail"><small>SESSION EXPIRES</small><strong>{expiresAt ? formatTimestamp(expiresAt) : 'Session active'}</strong></div></div><div className="profile-modal-footer"><span><LockKeyhole size={14} /> Session protected by an HttpOnly local cookie.</span><div><button className="button button-secondary" onClick={onClose} disabled={busy}>Close</button><button className="button button-danger" onClick={onSignOut} disabled={busy}><LogOut size={15} /> {busy ? 'Signing out…' : 'Sign out'}</button></div></div></section></div>;
}

function sectionName(section: Section) {
  return ({ overview: 'Overview', cases: 'Cases', intelligence: 'Portfolio intelligence', review: 'Case review', graph: 'Evidence graph', audit: 'Audit trail', feedback: 'Outcome feedback', evaluation: 'Evaluation lab', policies: 'Policy library', approvals: 'Approval queue', access: 'Workspace access' })[section];
}

function NavButton({ active, icon, label, count, onClick }: { active?: boolean; icon: React.ReactNode; label: string; count?: number; onClick: () => void }) {
  return <button className={`nav-item ${active ? 'active' : ''}`} aria-label={label} title={label} onClick={onClick}>{icon}<span>{label}</span>{count !== undefined && <span className="nav-count">{count}</span>}</button>;
}

function PageHeading({ eyebrow, title, description, children }: { eyebrow: string; title: string; description: string; children?: React.ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div><div className="heading-actions">{children}</div></div>;
}

function CommandPalette({ cases, canCreate, canExportAudit, onClose, onNavigate, onSelectCase, onNewCase, onExportAudit }: {
  cases: CaseRecord[]; canCreate: boolean; canExportAudit: boolean; onClose: () => void; onNavigate: (section: Section) => void;
  onSelectCase: (id: string) => void; onNewCase: () => void; onExportAudit: () => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const commands = [
    { key: 'overview', label: 'Go to overview', detail: 'Workspace summary and active signals', icon: <LayoutDashboard size={16} />, run: () => onNavigate('overview') },
    { key: 'cases', label: 'Open case inbox', detail: 'Search, filter and triage cases', icon: <FileCheck2 size={16} />, run: () => onNavigate('cases') },
    { key: 'intelligence', label: 'Open portfolio intelligence', detail: 'Exposure, vendors and workload signals', icon: <BarChart3 size={16} />, run: () => onNavigate('intelligence') },
    { key: 'graph', label: 'Inspect evidence graph', detail: 'Sources, facts, rules and decisions', icon: <GitBranch size={16} />, run: () => onNavigate('graph') },
    { key: 'audit', label: 'Open audit trail', detail: 'Verify the append-only event ledger', icon: <Fingerprint size={16} />, run: () => onNavigate('audit') },
    { key: 'evaluation', label: 'Open evaluation lab', detail: 'Benchmarks, holdout and calibration', icon: <Gauge size={16} />, run: () => onNavigate('evaluation') },
    { key: 'feedback', label: 'Review outcome feedback', detail: 'Verified outcomes and error attribution', icon: <Activity size={16} />, run: () => onNavigate('feedback') },
    { key: 'policies', label: 'Open policy library', detail: 'Versions, simulations and approvals', icon: <ShieldCheck size={16} />, run: () => onNavigate('policies') },
    ...(canCreate ? [{ key: 'new-case', label: 'Create a reimbursement case', detail: 'Start an evidence-backed decision', icon: <Plus size={16} />, run: onNewCase }] : []),
    ...(canExportAudit ? [{ key: 'export-audit', label: 'Export audit bundle', detail: 'Download the signed decision and event data', icon: <Download size={16} />, run: onExportAudit }] : []),
  ];
  const term = query.trim().toLowerCase();
  const visibleCommands = commands.filter((entry) => !term || `${entry.label} ${entry.detail}`.toLowerCase().includes(term));
  const visibleCases = term ? cases.filter((item) => `${item.id} ${item.employee} ${item.category} ${item.vendor}`.toLowerCase().includes(term)).slice(0, 7) : [];
  const results = [
    ...visibleCommands.map((entry) => ({ key: entry.key, label: entry.label, detail: entry.detail, icon: entry.icon, run: entry.run })),
    ...visibleCases.map((item) => ({ key: item.id, label: `${item.id} · ${item.employee}`, detail: `${item.category} · ${money(item.claimed)} · ${item.decision}`, icon: <FileText size={16} />, run: () => onSelectCase(item.id) })),
  ];
  useEffect(() => { setActiveIndex(0); }, [query]);
  const handleKeys = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((index) => Math.min(index + 1, results.length - 1)); }
    if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((index) => Math.max(index - 1, 0)); }
    if (event.key === 'Enter' && results[activeIndex]) { event.preventDefault(); results[activeIndex].run(); }
  };
  return <div className="command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="command-palette" role="dialog" aria-modal="true" aria-label="Search and commands">
      <div className="command-search-row"><Search size={19} /><input ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={handleKeys} placeholder="Search cases or jump to a workspace…" aria-label="Search cases or commands" /><kbd>ESC</kbd><button onClick={onClose} aria-label="Close command palette"><X size={17} /></button></div>
      <div className="command-results" role="listbox" aria-label="Search results">
        {results.map((entry, index) => <button className={`command-result ${index === activeIndex ? 'active' : ''}`} key={entry.key} role="option" aria-selected={index === activeIndex} onMouseEnter={() => setActiveIndex(index)} onClick={entry.run}><span className="command-result-icon">{entry.icon}</span><span className="command-result-copy"><strong>{entry.label}</strong><small>{entry.detail}</small></span><ArrowRight size={15} className="command-result-arrow" /></button>)}
        {!results.length && <div className="command-empty"><Search size={19} /><strong>No matching cases or actions</strong><span>Try a case ID, employee, vendor or section name.</span></div>}
      </div>
      <div className="command-footer"><span><kbd>↑</kbd><kbd>↓</kbd> to navigate</span><span><kbd>↵</kbd> to open</span><span><Command size={13} /> K to search anytime</span></div>
    </section>
  </div>;
}

function PortfolioIntelligencePage({ cases, onSelect, onCases }: { cases: CaseRecord[]; onSelect: (id: string) => void; onCases: () => void }) {
  const openCases = cases.filter((item) => !item.resolved && item.status !== 'CLOSED');
  const isFlagged = (item: CaseRecord) => item.duplicate || item.missing || Boolean(item.conflicts?.length) || (item.invoiceAmount !== null && item.invoiceAmount !== item.claimed);
  const flagged = cases.filter(isFlagged);
  const openExposure = openCases.reduce((sum, item) => sum + item.claimed, 0);
  const flaggedExposure = flagged.filter((item) => !item.resolved).reduce((sum, item) => sum + item.claimed, 0);
  const confidenceMean = cases.length ? Math.round(cases.reduce((sum, item) => sum + item.confidence, 0) / cases.length) : 0;
  const vendorMap = new Map<string, { name: string; count: number; exposure: number; active: number; risk: number; confidence: number; caseIds: string[] }>();
  const categoryMap = new Map<string, { name: string; count: number; exposure: number; review: number; caseIds: string[] }>();
  for (const item of cases) {
    const vendorName = item.vendor?.trim() || 'Vendor not verified';
    const vendor = vendorMap.get(vendorName) ?? { name: vendorName, count: 0, exposure: 0, active: 0, risk: 0, confidence: 0, caseIds: [] };
    vendor.count += 1; vendor.exposure += item.claimed; vendor.active += !item.resolved && item.status !== 'CLOSED' ? 1 : 0; vendor.risk += isFlagged(item) ? 1 : 0; vendor.confidence += item.confidence; vendor.caseIds.push(item.id); vendorMap.set(vendorName, vendor);
    const categoryName = item.category || 'Uncategorized';
    const category = categoryMap.get(categoryName) ?? { name: categoryName, count: 0, exposure: 0, review: 0, caseIds: [] };
    category.count += 1; category.exposure += item.claimed; category.review += !item.resolved && item.decision === 'MANUAL REVIEW' ? 1 : 0; category.caseIds.push(item.id); categoryMap.set(categoryName, category);
  }
  const vendors = [...vendorMap.values()].sort((a, b) => b.risk - a.risk || b.exposure - a.exposure).slice(0, 6);
  const categories = [...categoryMap.values()].sort((a, b) => b.exposure - a.exposure).slice(0, 6);
  const maxVendorExposure = Math.max(...vendors.map((item) => item.exposure), 1);
  const maxCategoryExposure = Math.max(...categories.map((item) => item.exposure), 1);
  const overdue = openCases.filter((item) => item.dueAt && new Date(item.dueAt).getTime() < Date.now()).length;
  const unassigned = openCases.filter((item) => !item.assignedTo).length;
  const signals = [
    ...(flagged.length ? [{ title: 'Evidence needs attention', detail: `${flagged.length} case${flagged.length === 1 ? '' : 's'} contain missing, conflicting or duplicate evidence.`, count: flagged.length, tone: 'amber', sample: flagged[0] }] : []),
    ...(openCases.length ? [{ title: 'Open decision exposure', detail: `${money(openExposure)} remains in cases without a verified reviewer outcome.`, count: openCases.length, tone: 'blue', sample: openCases[0] }] : []),
    ...(unassigned ? [{ title: 'Unassigned workload', detail: `${unassigned} open case${unassigned === 1 ? '' : 's'} have no reviewer assigned.`, count: unassigned, tone: 'violet', sample: openCases.find((item) => !item.assignedTo)! }] : []),
    ...(overdue ? [{ title: 'Service target overdue', detail: `${overdue} open case${overdue === 1 ? '' : 's'} passed the recorded due date.`, count: overdue, tone: 'rose', sample: openCases.find((item) => item.dueAt && new Date(item.dueAt).getTime() < Date.now())! }] : []),
  ].slice(0, 4);
  return <>
    <PageHeading eyebrow="OPERATIONS ANALYTICS" title="Portfolio intelligence" description="See where review work, claim exposure and evidence exceptions are concentrated."><button className="button button-secondary" onClick={onCases}>Open case inbox <ArrowRight size={15} /></button></PageHeading>
    {!cases.length ? <div className="portfolio-empty panel"><span className="portfolio-empty-icon"><BarChart3 size={21} /></span><h2>No portfolio data yet</h2><p>Create or import cases to see exposure, workload and evidence signals here.</p><button className="button button-secondary" onClick={onCases}>Open case inbox <ArrowRight size={14} /></button></div> : <>
      <div className="portfolio-context"><span className="portfolio-live-dot" /><span>Accessible case view</span><i /> <span>{cases.length} visible cases</span><i /> <span>Updated from current case records</span><span className="portfolio-context-tag">DESCRIPTIVE SIGNALS</span></div>
      <div className="portfolio-metrics">
        <article className="portfolio-metric exposure"><span className="portfolio-metric-icon"><Banknote size={17} /></span><small>OPEN CLAIM EXPOSURE</small><strong>{money(openExposure)}</strong><span>{openCases.length} cases without a verified outcome</span></article>
        <article className="portfolio-metric"><span className="portfolio-metric-icon amber"><ShieldAlert size={17} /></span><small>FLAGGED EXPOSURE</small><strong>{money(flaggedExposure)}</strong><span>{flagged.length} cases with evidence signals</span></article>
        <article className="portfolio-metric"><span className="portfolio-metric-icon violet"><UserRoundCheck size={17} /></span><small>NEEDS HUMAN REVIEW</small><strong>{openCases.filter((item) => item.decision === 'MANUAL REVIEW').length}</strong><span>Open cases currently routed for review</span></article>
        <article className="portfolio-metric"><span className="portfolio-metric-icon green"><Gauge size={17} /></span><small>MEAN ENGINE SCORE</small><strong>{confidenceMean}%</strong><span>Heuristic confidence across visible cases</span></article>
      </div>
      <div className="portfolio-main-grid">
        <section className="panel portfolio-panel"><div className="portfolio-panel-heading"><div><small>COUNTERPARTY EXPOSURE</small><h2>Vendor concentration</h2><p>Open counts and claim amounts by extracted vendor.</p></div><span className="portfolio-panel-badge"><Building2 size={13} /> {vendorMap.size} vendors</span></div>
          <div className="portfolio-vendor-list">{vendors.map((vendor) => <button className="portfolio-vendor-row" key={vendor.name} onClick={() => { const selected = cases.find((item) => vendor.caseIds.includes(item.id) && isFlagged(item)) ?? cases.find((item) => vendor.caseIds.includes(item.id)); if (selected) onSelect(selected.id); }}><span className="portfolio-vendor-mark">{vendor.name.slice(0, 1).toUpperCase()}</span><span className="portfolio-vendor-copy"><strong>{vendor.name}</strong><small>{vendor.count} case{vendor.count === 1 ? '' : 's'} · {vendor.active} open · {vendor.risk} flagged</small><i><b style={{ width: `${Math.max(4, vendor.exposure / maxVendorExposure * 100)}%` }} /></i></span><span className="portfolio-vendor-amount">{money(vendor.exposure)}<small>{vendor.count ? Math.round(vendor.confidence / vendor.count) : 0}% avg score</small></span><ChevronRight size={15} /></button>)}</div>
        </section>
        <section className="panel portfolio-panel"><div className="portfolio-panel-heading"><div><small>CLAIM MIX</small><h2>Category exposure</h2><p>Amounts and manual review share by category.</p></div><span className="portfolio-panel-badge"><BarChart3 size={13} /> {categoryMap.size} categories</span></div>
          <div className="portfolio-category-list">{categories.map((category) => <button className="portfolio-category-row" key={category.name} onClick={() => { const selected = cases.find((item) => category.caseIds.includes(item.id) && !item.resolved && item.decision === 'MANUAL REVIEW') ?? cases.find((item) => category.caseIds.includes(item.id)); if (selected) onSelect(selected.id); }}><span className="portfolio-category-head"><strong>{category.name}</strong><span>{money(category.exposure)}</span></span><span className="portfolio-category-bar"><i style={{ width: `${Math.max(4, category.exposure / maxCategoryExposure * 100)}%` }} /></span><small>{category.count} cases · {category.review} need human review · {category.exposure ? Math.round(category.exposure / cases.reduce((sum, item) => sum + item.claimed, 0) * 100) : 0}% of total claims</small></button>)}</div>
        </section>
      </div>
      <div className="portfolio-bottom-grid"><section className="panel portfolio-signal-panel"><div className="portfolio-panel-heading"><div><small>LIVE WORK QUEUE</small><h2>Signals to act on</h2><p>Operational prompts derived from current case state.</p></div><span className="portfolio-signal-total">{signals.length} active</span></div>
          {signals.length ? <div className="portfolio-signal-list">{signals.map((signal) => <button className="portfolio-signal-row" key={signal.title} onClick={() => onSelect(signal.sample.id)}><span className={`portfolio-signal-icon ${signal.tone}`}><AlertCircle size={16} /></span><span><strong>{signal.title}</strong><small>{signal.detail}</small></span><span className="portfolio-signal-count">{signal.count}</span><ArrowUpRight size={15} /></button>)}</div> : <div className="portfolio-clear"><BadgeCheck size={18} /><span>No open operational signals from the visible cases.</span></div>}
        </section>
        <aside className="portfolio-integrity-card"><span className="portfolio-integrity-icon"><Fingerprint size={18} /></span><small>INTERPRETATION NOTE</small><h3>Portfolio signals describe workflow state</h3><p>Exposure, flags and confidence summarize current case records. They are not verified fraud labels or independently measured model accuracy.</p><button onClick={onCases}>Review source cases <ArrowRight size={14} /></button></aside>
      </div>
    </>}
  </>;
}

function exportCasesCsv(cases: CaseRecord[]) {
  const columns = ['Case ID', 'Employee', 'Department', 'Category', 'Vendor', 'Claimed amount (INR)', 'Invoice amount (INR)', 'Decision', 'Confidence (%)', 'Workflow status', 'Reviewer', 'Submitted at'];
  const cell = (value: unknown) => {
    const raw = String(value ?? '');
    const safe = /^[=+@\-\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const rows = cases.map((item) => [item.id, item.employee, item.department, item.category, item.vendor, item.claimed, item.invoiceAmount ?? '', item.decision, item.confidence, item.status || 'SUBMITTED', item.assignedName || 'Unassigned', item.submitted]);
  const content = `\uFEFF${[columns, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a'); link.href = url; link.download = `trustchain-cases-${localDate()}.csv`; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Overview({ cases, activeCase, reviewerName, canCreate, canExportAudit, openCases, manualCases, averageConfidence, flaggedCases, audit, auditIntegrity, onReview, onGraph, onNew, onSection, onExport }: {
  cases: CaseRecord[]; activeCase: CaseRecord; reviewerName: string; canCreate: boolean; canExportAudit: boolean; openCases: number; manualCases: number; averageConfidence: number; flaggedCases: number; audit: AuditEvent[]; auditIntegrity: { valid: boolean; eventsChecked: number };
  onReview: (id: string) => void; onGraph: () => void; onNew: () => void; onSection: (section: Section) => void; onExport: () => void;
}) {
  const attentionQueue = [...cases].filter((item) => !item.resolved && (item.decision === 'MANUAL REVIEW' || item.duplicate || item.missing || Boolean(item.conflicts?.length)))
    .sort((a, b) => Number(a.decision !== 'MANUAL REVIEW') - Number(b.decision !== 'MANUAL REVIEW')).slice(0, 3);
  const showcaseCase = attentionQueue[0] ?? activeCase;
  const checks = useChecks(showcaseCase);
  const recent = [...cases].sort((a, b) => Number(Boolean(a.resolved)) - Number(Boolean(b.resolved))).slice(0, 4);
  const caseEvents = audit.filter((event) => event.caseId === showcaseCase.id).slice(-4);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const decisionCounts = { approve: cases.filter((item) => item.decision === 'APPROVE').length, review: cases.filter((item) => item.decision === 'MANUAL REVIEW').length, reject: cases.filter((item) => item.decision === 'REJECT').length };
  const total = Math.max(cases.length, 1);
  const approveEnd = decisionCounts.approve / total * 100;
  const reviewEnd = approveEnd + decisionCounts.review / total * 100;
  const mixStyle = { background: `conic-gradient(#c2f178 0 ${approveEnd}%, #f0b95e ${approveEnd}% ${reviewEnd}%, #df737a ${reviewEnd}% 100%)` };
  const evidenceCount = showcaseCase.evidence?.length ?? 0;
  const rulesCount = showcaseCase.rules?.length ?? 0;
  const conflictCount = showcaseCase.conflicts?.length ?? 0;
  const traceVersion = showcaseCase.decisionTrace?.version ?? 1;
  return <div className="overview-screen">
    <PageHeading eyebrow="TRUSTCHAIN / DECISION OPERATIONS" title={`${greeting}, ${reviewerName.split(' ')[0]}`} description="Your decision portfolio, live risk signals, and review queue in one place."><span className={`ledger-status ${auditIntegrity.valid ? 'verified' : 'invalid'}`}><i /> {auditIntegrity.valid ? 'LEDGER VERIFIED' : 'LEDGER INTEGRITY ERROR'} <Fingerprint size={13} /></span>{canExportAudit && <button className="button button-secondary" onClick={onExport}><Download size={15} /> Export ledger</button>}{canCreate && <button className="button button-primary" onClick={onNew}><Plus size={17} /> New case</button>}</PageHeading>
    <div className="stat-grid">
      <StatCard label="Open portfolio" value={String(openCases).padStart(2, '0')} change={`${cases.length} total`} icon={<FileClock size={18} />} tint="blue" detail="Cases awaiting a final outcome" />
      <StatCard label="Human review queue" value={String(manualCases).padStart(2, '0')} change="Priority" icon={<UserRoundCheck size={18} />} tint="amber" detail="Uncertain or conflicting evidence" />
      <StatCard label="Mean confidence" value={`${averageConfidence}%`} change="Evidence based" icon={<Activity size={18} />} tint="violet" detail="Feedback adjusts confidence when outcomes exist" />
      <StatCard label="Risk signals" value={String(flaggedCases).padStart(2, '0')} change="Investigate" icon={<ShieldAlert size={18} />} tint="rose" detail="Duplicates, gaps, or disagreements" />
    </div>
    <section className="feature-card">
      <div className="feature-top"><div className="feature-label"><span className="feature-spark"><Sparkles size={16} /></span><span>PRIORITY DECISION</span><span className="case-id">{showcaseCase.id}</span></div><button className="quiet-button" onClick={() => onReview(showcaseCase.id)}>Inspect decision <ArrowRight size={15} /></button></div>
      <div className="feature-body"><div className="feature-person"><div className="person-avatar">{showcaseCase.initials}</div><div><h2>{showcaseCase.category} reimbursement</h2><p>{showcaseCase.employee} <span>·</span> {showcaseCase.department}</p></div></div><div className="feature-amount"><small>CLAIMED / VERIFIED</small><strong>{money(showcaseCase.claimed)}</strong><span>{showcaseCase.invoiceAmount === null ? 'Invoice amount not verified' : `Source documents support ${money(showcaseCase.invoiceAmount)}`}</span></div><div className="feature-status"><DecisionPill value={showcaseCase.decision} /><div className="confidence"><div className="confidence-ring" style={{ '--progress': `${showcaseCase.confidence}%` } as React.CSSProperties}><span>{showcaseCase.confidence}</span></div><div><strong>{showcaseCase.confidence}% confidence</strong><small>Evidence coverage · conflict-adjusted</small></div></div></div></div>
      <div className="feature-footer"><div className="assurance-flow" aria-label="Decision assurance path">
        <button className="assurance-node" onClick={onGraph}><span className="assurance-node-icon evidence"><FileText size={14} /></span><span className="assurance-node-copy"><strong>{evidenceCount}</strong><small>evidence facts</small><em>Source-linked</em></span></button><span className="assurance-connector" />
        <button className="assurance-node" onClick={onGraph}><span className="assurance-node-icon policy"><ShieldCheck size={14} /></span><span className="assurance-node-copy"><strong>{rulesCount}</strong><small>policy checks</small><em>Versioned</em></span></button><span className="assurance-connector" />
        <button className="assurance-node" onClick={onGraph}><span className="assurance-node-icon conflict"><GitBranch size={14} /></span><span className="assurance-node-copy"><strong>{conflictCount}</strong><small>conflicts</small><em>Evidence-linked</em></span></button><span className="assurance-connector" />
        <button className="assurance-node trace" onClick={() => onReview(showcaseCase.id)}><span className="assurance-node-icon trace"><Fingerprint size={14} /></span><span className="assurance-node-copy"><strong>v{traceVersion}</strong><small>decision trace</small><em>Audit-ready</em></span></button>
      </div><button className="button button-primary button-review" onClick={() => onReview(showcaseCase.id)}>{showcaseCase.resolved ? 'View decision' : 'Review decision'} <ArrowRight size={15} /></button></div>
    </section>
    <div className="overview-intelligence-grid">
      <section className="panel decision-mix-panel"><div className="signal-heading"><div><span className="panel-overline">PORTFOLIO COMPOSITION</span><h3>Decision mix</h3><p>Current recommendation across all cases</p></div><span className="signal-live"><i /> LIVE</span></div><div className="decision-mix-body"><div className="decision-donut" style={mixStyle}><div><strong>{cases.length}</strong><small>DECISIONS</small></div></div><div className="decision-legend"><div><i className="mix-approve" /><span>Approve</span><b>{decisionCounts.approve}</b></div><div><i className="mix-review" /><span>Manual review</span><b>{decisionCounts.review}</b></div><div><i className="mix-reject" /><span>Reject</span><b>{decisionCounts.reject}</b></div></div></div><button className="signal-link" onClick={() => onSection('cases')}>Explore portfolio <ArrowRight size={14} /></button></section>
      <section className="panel attention-panel"><div className="signal-heading"><div><span className="panel-overline">HUMAN OVERSIGHT</span><h3>Attention queue</h3><p>{attentionQueue.length} prioritized cases need a closer look</p></div><button className="text-action" onClick={() => onSection('cases')}>View inbox <ArrowRight size={14} /></button></div><div className="attention-list">{attentionQueue.length ? attentionQueue.map((item, index) => <button className="attention-row" key={item.id} onClick={() => onReview(item.id)}><span className={`attention-rank rank-${index + 1}`}>{String(index + 1).padStart(2, '0')}</span><span className="attention-copy"><strong>{item.employee}</strong><small>{item.category} · {item.id} · {money(item.claimed)}</small></span><span className="attention-tag">{item.conflicts?.length ? `${item.conflicts.length} signal${item.conflicts.length === 1 ? '' : 's'}` : item.missing ? 'Evidence gap' : 'Human review'}</span><ChevronRight size={16} /></button>) : <div className="attention-clear"><BadgeCheck size={20} /><span><strong>No open review signals</strong><small>New exceptions will appear here as they arrive.</small></span></div>}</div></section>
    </div>
    <div className="overview-grid">
      <section className="panel inbox-panel"><PanelTitle title="Recent decisions" subtitle="Latest cases, their status, and outcome" action="View all" onAction={() => onSection('cases')} /><div className="case-list">{recent.map((item) => <button className={`case-row ${item.id === showcaseCase.id ? 'selected' : ''}`} key={item.id} onClick={() => onReview(item.id)}><div className={`mini-avatar avatar-${item.initials.charAt(0).toLowerCase()}`}>{item.initials}</div><div className="case-row-main"><strong>{item.employee}</strong><span>{item.category} <b>·</b> {item.id}</span></div><div className="case-row-amount"><strong>{money(item.claimed)}</strong><small>{formatTimestamp(item.submitted)}</small></div><DecisionPill value={item.decision} compact /><ChevronRight size={16} className="row-chevron" /></button>)}</div><button className="panel-link" onClick={() => onSection('cases')}>See all cases <ArrowRight size={14} /></button></section>
      <section className="panel checks-panel"><PanelTitle title="Decision checks" subtitle={`Live checks · ${showcaseCase.id}`} action="View graph" onAction={onGraph} /><div className="check-list">{checks.map((check) => <div className="check-row" key={check.title}><span className={`check-icon ${check.status}`}><Check size={13} /></span><div><strong>{check.title}</strong><small>{check.detail}</small></div><span className={`check-tag ${check.status}`}>{check.label}</span></div>)}</div><div className="checks-note"><LockKeyhole size={13} /> Deterministic policy checks support every recommendation</div></section>
    </div>
    <section className="audit-strip panel"><div className="audit-strip-heading"><div><h3>Decision trace</h3><p>Evidence, policy checks, and outcomes linked in sequence.</p></div><button className="text-action" onClick={() => onSection('audit')}>Open audit trail <ArrowRight size={14} /></button></div><div className="trace-steps">{caseEvents.map((event) => <TraceStep key={event.sequence} icon={event.event.toLowerCase().includes("conflict") ? <ShieldAlert size={15} /> : event.event.toLowerCase().includes("decision") ? <Sparkles size={15} /> : <Check size={15} />} title={event.event} time={new Date(event.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} state={event.event.toLowerCase().includes("conflict") ? "warn" : "done"} />)}{showcaseCase.resolved ? <TraceStep icon={<CheckCheck size={15} />} title={`Outcome: ${showcaseCase.reviewerOutcome}`} time="Recorded" state="done" /> : <TraceStep icon={<UserRoundCheck size={15} />} title="Awaiting reviewer" time="Next step" state="current" />}</div><div className="chain-foot"><Fingerprint size={14} /><span>{auditIntegrity.valid ? "SHA-256 chain verified" : "Audit chain invalid"}</span><span className="chain-dot" /><span>{auditIntegrity.eventsChecked} verified events</span><span className="chain-spacer" /><span>Case ledger · {caseEvents.length} recent {caseEvents.length === 1 ? 'event' : 'events'}</span></div></section>
  </div>;
}

function StatCard({ label, value, change, icon, tint, detail }: { label: string; value: string; change: string; icon: React.ReactNode; tint: string; detail: string }) {
  return <div className="stat-card"><div className="stat-card-top"><span>{label}</span><span className={`stat-icon ${tint}`}>{icon}</span></div><div className="stat-value-row"><strong>{value}</strong><span className={`stat-chip ${tint}`}>{change}</span></div><div className="stat-detail">{detail}</div></div>;
}

function PanelTitle({ title, subtitle, action, onAction }: { title: string; subtitle: string; action?: string; onAction?: () => void }) {
  return <div className="panel-title"><div><h3>{title}</h3><p>{subtitle}</p></div>{action && <button className="text-action" onClick={onAction}>{action} <ArrowRight size={14} /></button>}</div>;
}

function DecisionPill({ value, compact = false }: { value: Decision; compact?: boolean }) {
  const cls = value === 'APPROVE' ? 'approve' : value === 'REJECT' ? 'reject' : 'review';
  return <span className={`decision-pill ${cls} ${compact ? 'compact' : ''}`}><i />{value === 'MANUAL REVIEW' ? 'Manual review' : value === 'APPROVE' ? 'Approved' : 'Rejected'}</span>;
}

function useChecks(item: CaseRecord) {
  return (item.rules ?? []).map((rule) => ({
    title: rule.name,
    detail: rule.detail,
    status: rule.status === 'PASSED' ? 'pass' as const : 'flag' as const,
    label: rule.status.replaceAll('_', ' '),
    code: rule.code,
  }));
}

function OverviewGraph({ item, onClick }: { item: CaseRecord; onClick: () => void }) {
  return <button className="graph-preview" onClick={onClick} aria-label="Open evidence graph"><div className="graph-wires"><span className="wire wire-a" /><span className="wire wire-b" /><span className="wire wire-c" /><span className="wire wire-d" /><span className="wire wire-e" /></div><GraphNode className="node-employee" kind="person" title={item.employee} subtitle="Employee" /><GraphNode className="node-claim" kind="claim" title={money(item.claimed)} subtitle="Claim · submitted" /><GraphNode className="node-invoice" kind="invoice" title={item.invoiceAmount === null ? 'Invoice missing' : money(item.invoiceAmount)} subtitle="Invoice · extracted" alert={item.missing} /><GraphNode className="node-policy" kind="policy" title={money(item.policyLimit)} subtitle="Policy cap · FY26 v3" /><GraphNode className="node-conflict" kind="conflict" title={item.duplicate || item.invoiceAmount !== item.claimed ? 'Conflict detected' : 'No conflict'} subtitle="Verification result" alert={item.duplicate || item.invoiceAmount !== item.claimed} /><GraphNode className="node-decision" kind="decision" title={item.decision === 'MANUAL REVIEW' ? 'Needs review' : item.decision === 'APPROVE' ? 'Approve' : 'Reject'} subtitle="Decision output" /><span className="graph-canvas-hint">Evidence graph <ArrowUpRight size={13} /></span></button>;
}

function GraphNode({ className, kind, title, subtitle, alert = false }: { className: string; kind: string; title: string; subtitle: string; alert?: boolean }) {
  const icons: Record<string, React.ReactNode> = { person: <UsersRound size={13} />, claim: <Banknote size={13} />, invoice: <FileText size={13} />, policy: <ShieldCheck size={13} />, conflict: <AlertCircle size={13} />, decision: <Sparkles size={13} /> };
  return <span className={`graph-node ${className} ${alert ? 'alert' : ''}`}><i className={`gn-icon ${kind}`}>{icons[kind]}</i><span><strong>{title}</strong><small>{subtitle}</small></span></span>;
}

function CasesPage({ cases, search, filter, canCreate, onFilter, onSearch, onSelect, onNew }: { cases: CaseRecord[]; search: string; filter: string; canCreate: boolean; onFilter: (value: string) => void; onSearch: (value: string) => void; onSelect: (id: string) => void; onNew: () => void }) {
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const pageCount = Math.max(1, Math.ceil(cases.length / pageSize));
  const pageCases = cases.slice((page - 1) * pageSize, page * pageSize);
  useEffect(() => { setPage(1); }, [search, filter]);
  return <><PageHeading eyebrow="REIMBURSEMENT WORKSPACE" title="Case inbox" description="Review evidence, resolve conflicts and record accountable outcomes.">{canCreate && <button className="button button-primary" onClick={onNew}><Plus size={17} /> New case</button>}</PageHeading>
    <div className="inbox-toolbar"><div className="search-field"><Search size={16} /><input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search by name, case ID or vendor…" /></div><label className="case-filter-control"><span>Show</span><select aria-label="Filter cases" value={filter} onChange={(event) => onFilter(event.target.value)}><option value="all">All cases</option><option value="review">Needs review</option><option value="approval">Awaiting approval</option><option value="draft">Drafts</option><option value="assigned">Assigned</option><option value="overdue">Overdue</option><option value="flagged">Risk flagged</option><option value="resolved">Resolved</option><option value="closed">Closed</option></select></label><span className="result-count">{cases.length} matching case{cases.length === 1 ? '' : 's'}</span><button className="button button-secondary button-small cases-export-button" onClick={() => exportCasesCsv(cases)} disabled={!cases.length}><Download size={14} /> Export CSV</button></div>
    <div className="panel cases-table-panel"><table className="cases-table"><thead><tr><th>CASE / EMPLOYEE</th><th>SUBMITTED</th><th>CATEGORY</th><th>CLAIM AMOUNT</th><th>CONFIDENCE</th><th>DECISION</th><th>WORKFLOW</th><th /></tr></thead><tbody>{pageCases.map((item) => <tr key={item.id} onClick={() => onSelect(item.id)}><td><div className="table-person"><span className={`mini-avatar avatar-${item.initials.charAt(0).toLowerCase()}`}>{item.initials}</span><span><strong>{item.employee}</strong><small>{item.id} · {item.department.split(' · ')[0]}</small></span></div></td><td className="muted-cell">{formatTimestamp(item.submitted)}</td><td>{item.category}</td><td className="amount-cell">{money(item.claimed)}</td><td><ConfidenceBar value={item.confidence} /></td><td><DecisionPill value={item.decision} compact /></td><td><span className="case-workflow-cell">{(item.status || "SUBMITTED").replaceAll("_"," ")}</span><small>{item.assignedName || "Unassigned"}</small></td><td><button className="row-open" aria-label={`Open ${item.id}`}><ChevronRight size={17} /></button></td></tr>)}</tbody></table>{cases.length === 0 && <div className="empty-state"><Search size={20} /><strong>No cases match that search</strong><span>Try another name, case ID or vendor.</span></div>}<div className="table-footer"><span>Showing <strong>{cases.length ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, cases.length)}</strong> of <strong>{cases.length}</strong> cases</span><div><button className="pagination-button" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1,value-1))}><ChevronLeft size={15} /></button><button className="pagination-number">{page} / {pageCount}</button><button className="pagination-button" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount,value+1))}><ChevronRight size={15} /></button></div></div></div>
  </>;
}

function ConfidenceBar({ value }: { value: number }) { return <div className="confidence-bar"><span className={value < 60 ? 'low' : value < 85 ? 'mid' : 'high'}><i style={{ width: `${value}%` }} /></span><strong>{value}%</strong></div>; }

function ReviewPage({ item, audit, users, currentUser, onBack, onGraph, onResolve, onExport, onAttach, onCorrectEvidence, onRetryDocument, onSubmitDraft, onAssign, onCloseCase, onReopenCase, onOpenApprovals, onAnalyze, busy }: {
  item: CaseRecord; audit: AuditEvent[]; onBack: () => void; onGraph: () => void; onResolve: () => void;
  users: WorkspaceUser[]; currentUser: AuthUser;
  onExport: () => void; onAttach: (file: File) => Promise<void>; onCorrectEvidence: (id: string, value: string, reason: string) => Promise<void>;
  onRetryDocument: (id: string) => Promise<void>; onSubmitDraft: (caseId: string) => void;
  onAssign: (caseId: string, form: HTMLFormElement) => void; onCloseCase: (reason: string) => void; onReopenCase: (reason: string) => void; onOpenApprovals: () => void; onAnalyze: () => void; busy: boolean;
}) {
  const evidenceInput = useRef<HTMLInputElement>(null);
  const [correcting, setCorrecting] = useState<EvidenceRecord | null>(null);
  const checks = useChecks(item);
  const findings = item.conflicts ?? [];
  const rules = item.rules ?? [];
  const evidence = item.evidence ?? [];
  const documents = item.documents ?? [];
  const canModifyEvidence = ['Workspace Administrator','Reviewer','Submitter'].includes(currentUser.role) && !item.resolved && !['CLOSED','REVIEWED','PENDING_APPROVAL'].includes(item.status || '');
  const trace = item.decisionTrace;
  const decisionRuns = [...(item.decisionVersions ?? [])].sort((a, b) => b.version - a.version);
  const latestRun = decisionRuns[0];
  const priorRun = decisionRuns[1];
  return <>
    <div className="back-row"><button className="back-button" onClick={onBack}><ChevronLeft size={16} /> Case inbox</button><span className="crumb-slash">/</span><span>{item.id}</span><span className="back-spacer" />{item.status === 'DRAFT' && <button className="button button-primary button-small" onClick={() => onSubmitDraft(item.id)} disabled={busy}><ArrowRight size={14} /> Submit draft</button>}{item.status !== 'CLOSED' && item.status !== 'DRAFT' && ['Workspace Administrator','Reviewer','Approver'].includes(currentUser.role) && <button className="button button-secondary button-small" onClick={onAnalyze} disabled={busy}><RefreshCw size={14} /> Re-analyze</button>}<button className="button button-secondary button-small" onClick={onExport}><Download size={14} /> Export decision trace</button></div>
    <div className="review-title-row"><div><div className="eyebrow">CASE REVIEW <span className="case-id">{item.id}</span></div><h1>{item.category} reimbursement</h1><div className="review-person-line"><span className="mini-avatar avatar-a">{item.initials}</span><strong>{item.employee}</strong><span>·</span><span>{item.department}</span><span>·</span><span>Submitted {new Date(item.submitted).toLocaleString()}</span><span className="scope-label">{(item.status || 'SUBMITTED').replaceAll('_',' ')}</span></div></div><div className="review-title-actions"><DecisionPill value={item.decision} />{!item.resolved && item.status !== 'PENDING_APPROVAL' && item.status !== 'CLOSED' && ['Workspace Administrator','Reviewer','Approver'].includes(currentUser.role) && <button className="button button-primary" onClick={onResolve}><UserRoundCheck size={15} /> Record outcome</button>}</div></div>
    {item.pendingReview && <div className="approval-pending-banner"><ShieldAlert size={16} /><strong>Independent approval required</strong><span>{item.pendingReview.outcome} proposed by {item.pendingReview.reviewer} · {formatTimestamp(item.pendingReview.createdAt)}</span><button className="text-action" onClick={onOpenApprovals}>Open approval queue <ArrowRight size={14} /></button></div>}
    {item.resolved && <div className="resolved-banner"><CheckCheck size={16} /> Reviewer outcome recorded: <strong>{item.reviewerOutcome}</strong><span>{item.recommendationCorrect ? 'The recommendation was confirmed.' : 'Correction is attributed and included in calibration.'}</span></div>}
    <CaseOperations item={item} users={users} currentUser={currentUser} busy={busy} onAssign={onAssign} onClose={onCloseCase} onReopen={onReopenCase} />
    <div className="review-summary-grid"><div className="review-summary-main panel"><div className="summary-amount-row"><div><span className="micro-label">AMOUNT REQUESTED</span><strong>{money(item.claimed)}</strong><small>Employee-submitted claim</small></div><ArrowRight className="amount-arrow" size={19} /><div><span className="micro-label">INVOICE SUPPORTS</span><strong>{item.invoiceAmount === null ? '—' : money(item.invoiceAmount)}</strong><small>{item.invoiceAmount === null ? 'No verified invoice amount' : `${item.vendor} · ${item.invoiceNo}`}</small></div><div className="confidence-box"><div className="confidence-ring large" style={{ '--progress': `${item.confidence}%` } as React.CSSProperties}><span>{item.confidence}<small>%</small></span></div><span><strong>Decision confidence score</strong><small>Base {item.baseConfidence ?? item.confidence}% {item.calibrationAdjustment ? `· ${item.calibrationAdjustment > 0 ? '+' : ''}${item.calibrationAdjustment} from feedback` : '· no prior adjustment'}</small></span></div></div><div className="rationale"><span className="rationale-icon"><Sparkles size={15} /></span><div><strong>Why this recommendation?</strong><p>{item.explanation || 'Run an analysis to build the decision rationale from source evidence and active policy.'}</p></div></div></div>
      <div className="review-side panel"><div className="panel-title"><div><h3>Applied policy</h3><p>Resolved for {item.transactionDate}</p></div><span className="policy-version">{item.policyId ? `v${item.policyVersion}` : 'No policy'}</span></div><div className="policy-limit"><small>MAXIMUM REIMBURSEMENT</small><strong>{money(item.policyLimit)}</strong><span className={item.claimed > item.policyLimit ? 'over-limit' : 'within-limit'}>{item.claimed > item.policyLimit ? `${money(item.claimed - item.policyLimit)} over limit` : 'Within policy limit'}</span></div>{rules.map((rule) => <div className="policy-rule" key={rule.id}><span>{rule.code}</span><p>{rule.name}: {rule.detail}</p><b className={rule.status === 'PASSED' ? 'pass' : 'fail'}>{rule.status.replaceAll('_', ' ')}</b></div>)}<button className="panel-link" onClick={onGraph}>Inspect policy relationships <ArrowRight size={14} /></button></div></div>
    <div className="review-lower-grid"><section className="panel findings-panel"><PanelTitle title="Conflicts & policy checks" subtitle={`${findings.length} conflict${findings.length === 1 ? '' : 's'} · ${rules.length} deterministic rules`} action="Explore graph" onAction={onGraph} /><div className="finding-list">{findings.length ? findings.map((finding) => <div className="finding-row" key={finding.id}><span className={`finding-icon ${finding.severity === 'high' || finding.severity === 'critical' ? 'rose' : 'amber'}`}><AlertCircle size={16} /></span><div className="finding-copy"><strong>{finding.title}</strong><p>{finding.explanation}</p><span><FileText size={12} /> {[...finding.sourceRefs, finding.method].join(' · ')}</span></div><ArrowUpRight size={15} className="finding-open" /></div>) : <div className="clear-state"><BadgeCheck size={18} /><span>No conflicts detected by the active checks.</span></div>}</div><div className="review-checks">{checks.map((check) => <div className="mini-check" key={check.code}><span className={`check-icon ${check.status}`}><Check size={12} /></span><span>{check.title}</span><b className={check.status}>{check.label}</b></div>)}</div></section>
      <section className="panel source-panel"><PanelTitle title="Source documents" subtitle={`${documents.length} documents · local storage`} action="View graph" onAction={onGraph} /><div className="source-list">{documents.length ? documents.map((document) => <div className="source-row" key={document.id}><span className={`file-type ${document.mimeType.startsWith('image/') ? 'image' : ''}`}><FileText size={17} /></span><span className="source-name"><strong>{document.filename}</strong><small>{document.method || 'Not yet parsed'} · {document.fileSize ? `${(document.fileSize / 1024).toFixed(1)} KB` : 'scenario fixture'} · {document.sha256.slice(0, 12)}…</small></span><span className={`source-status ${document.status.includes('UNAVAILABLE') || document.status === 'NO_TEXT_FOUND' || document.status === 'PROCESSING_FAILED' ? 'warning' : ''}`}>{document.status}</span>{document.downloadUrl && <a href={document.downloadUrl} className="source-download" title="Download original"><Download size={14} /></a>}{canModifyEvidence && ['PROCESSING_FAILED','OCR_UNAVAILABLE','NO_TEXT_FOUND'].some((status) => document.status.startsWith(status)) && <button className="button button-secondary button-small" onClick={() => void onRetryDocument(document.id)} disabled={busy}>Retry extraction</button>}</div>) : <div className="source-empty"><Upload size={17} /><span>No source file attached yet</span></div>}</div>{canModifyEvidence && <input ref={evidenceInput} type="file" accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx,.json,.txt" hidden disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) void onAttach(file); event.target.value = ''; }} />}{canModifyEvidence && <button className="upload-source" onClick={() => evidenceInput.current?.click()} disabled={busy}><Plus size={14} /> {busy ? 'Processing document…' : 'Upload and extract evidence'}</button>}<div className="source-integrity"><LockKeyhole size={13} /><span>Original bytes are stored locally and SHA-256 checksummed; extracted facts retain source quotes and page references.</span></div></section></div>
    <section className="panel evidence-table-panel"><PanelTitle title="Extracted evidence register" subtitle={`${evidence.length} facts · provenance and extraction confidence`} action="Open evidence graph" onAction={onGraph} /><div className="evidence-table-wrap"><table className="evidence-table"><thead><tr><th>FIELD / VALUE</th><th>SOURCE</th><th>METHOD</th><th>CONFIDENCE</th><th>VERIFICATION</th><th>REVIEW</th></tr></thead><tbody>{evidence.map((fact) => <tr key={fact.id}><td><strong>{fact.field.replaceAll('_', ' ')}</strong><small>{fact.value}{fact.originalValue && fact.originalValue !== fact.value && <><br /><s>{fact.originalValue}</s></>}</small></td><td><strong>{fact.sourceName}</strong><small>{fact.page ? `Page ${fact.page}` : 'Structured request'}{fact.quote ? ` · “${fact.quote.slice(0, 100)}”` : ''}</small></td><td>{fact.method}</td><td><ConfidenceBar value={Math.round(fact.confidence * 100)} /></td><td><span className={`evidence-status ${fact.status.toLowerCase().replaceAll('_', '-')}`}>{fact.status.replaceAll('_', ' ')}</span></td><td>{canModifyEvidence && ['invoice_amount','declared_invoice_amount','invoice_number','vendor','invoice_date','payment_status'].includes(fact.field) && <button className="text-action" onClick={() => setCorrecting(fact)}>Correct value</button>}</td></tr>)}</tbody></table>{evidence.length === 0 && <div className="empty-state"><FileText size={20} /><strong>Evidence is not indexed</strong><span>Upload a source file or re-run the analysis.</span></div>}</div></section>
    <section className="panel timeline-panel"><PanelTitle title={`Decision trace · ${trace?.trace_id ?? 'pending'}`} subtitle={`Version ${trace?.version ?? 0} · ${trace?.model_version ?? 'trustchain-rules-1.2'} · SHA-256 event ledger`} action="Export audit ledger" onAction={onExport} /><div className="trace-path">{(trace?.reasoning_path ?? []).map((step, index) => <span key={step}><i>{String(index + 1).padStart(2, '0')}</i>{step}</span>)}</div><div className="timeline">{audit.slice(-6).map((event) => <div className="timeline-event" key={`${event.sequence}-${event.hash}`}><span className="timeline-icon current"><Check size={14} /></span><div><strong>{event.event}</strong><p>{event.detail}</p><small>{event.actor} · {new Date(event.timestamp).toLocaleString()}</small></div><code>{event.hash.slice(0, 12)}…</code></div>)}</div></section>
    <section className="panel run-history-panel"><PanelTitle title="Analysis history" subtitle="Versioned recommendations retained for this case" /><div className="run-history-summary"><span className="run-history-icon"><Activity size={17} /></span><span><strong>{decisionRuns.length} recorded run{decisionRuns.length === 1 ? '' : 's'}</strong><small>{latestRun && priorRun ? `Latest confidence ${latestRun.confidence}% · ${latestRun.confidence - priorRun.confidence >= 0 ? '+' : ''}${latestRun.confidence - priorRun.confidence} pts vs previous run` : 'Re-analysis creates a new version without overwriting earlier traces.'}</small></span><span className="run-history-current">CURRENT · v{trace?.version ?? latestRun?.version ?? 1}</span></div><div className="run-history-list">{decisionRuns.length ? decisionRuns.map((run, index) => <div className={`run-history-row ${index === 0 ? 'current' : ''}`} key={run.id}><span className="run-history-version">v{run.version}</span><span className="run-history-decision"><DecisionPill value={run.decision} compact /></span><span className="run-history-confidence"><ConfidenceBar value={run.confidence} /></span><span className="run-history-date">{formatTimestamp(run.createdAt)}</span>{index === 0 && <span className="run-current-tag">Latest</span>}</div>) : <div className="run-history-empty"><FileClock size={16} /><span>No prior re-analysis runs recorded yet.</span></div>}</div></section>
    {correcting && <EvidenceCorrectionModal evidence={correcting} busy={busy} onClose={() => setCorrecting(null)} onSubmit={async (value, reason) => { await onCorrectEvidence(correcting.id, value, reason); setCorrecting(null); }} />}
  </>;
}
function CaseOperations({ item, users, currentUser, busy, onAssign, onClose, onReopen }: { item: CaseRecord; users: WorkspaceUser[]; currentUser: AuthUser; busy: boolean; onAssign: (caseId: string, form: HTMLFormElement) => void; onClose: (reason: string) => void; onReopen: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  const canReview = ['Workspace Administrator','Reviewer','Approver'].includes(currentUser.role);
  const canChangeStatus = ['Workspace Administrator','Reviewer','Approver'].includes(currentUser.role);
  const reviewers = users.filter((member) => member.active && ['Workspace Administrator','Reviewer','Approver'].includes(member.role));
  const reopenable = item.status === 'REVIEWED' || item.status === 'CLOSED';
  return <section className="case-operations panel"><div className="case-operations-heading"><div><small>WORKFLOW CONTROL</small><h3>Ownership & case lifecycle</h3><p>Assignment, service target, priority and closure history are captured in the audit ledger.</p></div><span className={`status-chip status-${(item.status || 'SUBMITTED').toLowerCase()}`}>{(item.status || 'SUBMITTED').replaceAll('_',' ')}</span></div>
    {canReview && item.status !== 'CLOSED' && <form className="case-assignment-form" onSubmit={(event) => { event.preventDefault(); onAssign(item.id, event.currentTarget); }}><label>Assigned reviewer<select name="assignedTo" defaultValue={item.assignedTo || ''}><option value="">Unassigned</option>{reviewers.map((member) => <option value={member.id} key={member.id}>{member.name} · {member.role}</option>)}</select></label><label>Due date<input name="dueAt" type="datetime-local" defaultValue={item.dueAt ? localDateTimeInput(item.dueAt) : ''} /></label><label>Priority<select name="priority" defaultValue={item.priority || 'NORMAL'}><option>LOW</option><option>NORMAL</option><option>HIGH</option><option>URGENT</option></select></label><button className="button button-secondary" disabled={busy}><UsersRound size={14} /> Save queue assignment</button></form>}
    <div className="case-lifecycle-row"><span><b>Assigned to</b>{item.assignedName || 'Unassigned'}</span><span><b>Target</b>{item.dueAt ? formatTimestamp(item.dueAt) : 'No due date'}</span><span><b>Priority</b>{item.priority || 'NORMAL'}</span><span><b>Review state</b>{(item.reviewStatus || 'NOT STARTED').replaceAll('_',' ')}</span>{canChangeStatus && item.resolved && item.status !== 'CLOSED' && <button className="button button-secondary button-small" onClick={() => { if (reason.trim().length >= 5) onClose(reason); }} disabled={busy || reason.trim().length < 5}>Close case</button>}{canChangeStatus && reopenable && <button className="button button-secondary button-small" onClick={() => { if (reason.trim().length >= 5) onReopen(reason); }} disabled={busy || reason.trim().length < 5}>Reopen case</button>}</div>
    {canChangeStatus && (item.resolved || reopenable) && <label className="case-reason-field">Closure or reopening reason<input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="At least 5 characters; recorded in the case history" minLength={5} /></label>}
    {item.actionHistory?.length ? <details className="action-history"><summary>View {item.actionHistory.length} lifecycle action{item.actionHistory.length === 1 ? '' : 's'}</summary>{item.actionHistory.slice().reverse().map((action) => <p key={action.id}><strong>{action.action.replaceAll('_',' ')}</strong> · {action.actor} · {formatTimestamp(action.createdAt)} · {action.reason}</p>)}</details> : null}
  </section>;
}

function EvidenceCorrectionModal({ evidence, busy, onClose, onSubmit }: { evidence: EvidenceRecord; busy: boolean; onClose: () => void; onSubmit: (value: string, reason: string) => void }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><form className="modal-card resolve-modal" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); onSubmit(String(data.get('value') || ''), String(data.get('reason') || '')); }}><div className="modal-header"><div><span className="modal-icon"><FileText size={17} /></span><span><strong>Correct extracted evidence</strong><small>{evidence.field.replaceAll('_',' ')} · {evidence.sourceName}</small></span></div><button type="button" className="modal-close" onClick={onClose}><X size={18} /></button></div><div className="modal-body"><div className="evidence-correction-source"><small>EXTRACTED VALUE</small><strong>{evidence.value}</strong><span>{evidence.quote || 'No source excerpt was retained.'}</span></div><label className="field-label">VERIFIED VALUE<input name="value" defaultValue={evidence.value} required autoFocus /></label><label className="field-label">WHY IS THIS BEING CORRECTED?<textarea name="reason" rows={3} minLength={5} maxLength={1000} required placeholder="Explain what the source actually shows and how you verified it." /></label><div className="demo-explainer"><Fingerprint size={14} /><span>The source file remains unchanged. This correction is stored as a separate, attributed event and triggers a new decision trace.</span></div></div><div className="modal-footer"><button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>Cancel</button><button className="button button-primary" disabled={busy}><Check size={15} /> {busy ? 'Re-evaluating…' : 'Correct & re-evaluate'}</button></div></form></div>;
}

function GraphPage({ item, onBack }: { item: CaseRecord; onBack: () => void }) {
  const [graph, setGraph] = useState<{ nodes: Array<{ id: string; type: string; label: string; detail: string; source?: string; page?: number | null; confidence?: number }>; edges: Array<{ source: string; target: string; relation: string }>; nodeCount: number; edgeCount: number } | null>(null);
  const [filter, setFilter] = useState('all');
  const [selectedNodeId, setSelectedNodeId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setGraph(null); setError('');
    void api<typeof graph>(`/api/cases/${item.id}/graph`).then((value) => {
      if (cancelled || !value) return;
      setGraph(value); setSelectedNodeId(value.nodes[0]?.id ?? '');
    }).catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load the evidence graph.'); });
    return () => { cancelled = true; };
  }, [item.id]);
  const nodeTypes = [...new Set(graph?.nodes.map((node) => node.type) ?? [])];
  const visibleNodes = graph?.nodes.filter((node) => filter === 'all' || node.type === filter) ?? [];
  const selectedNode = graph?.nodes.find((node) => node.id === selectedNodeId);
  const relatedEdges = graph?.edges.filter((edge) => edge.source === selectedNodeId || edge.target === selectedNodeId) ?? [];
  return <><div className="back-row"><button className="back-button" onClick={onBack}><ChevronLeft size={16} /> Case review</button><span className="crumb-slash">/</span><span>Evidence graph</span><span className="back-spacer" /><span className="case-id">{item.id}</span></div><PageHeading eyebrow="PROVENANCE EXPLORER" title="Evidence graph" description={`Explore the API-built source and reasoning graph for ${item.id}.`}><select className="button button-secondary graph-filter" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All node types</option>{nodeTypes.map((type) => <option value={type} key={type}>{type.replaceAll('_', ' ')}</option>)}</select></PageHeading>
    {error && <div className="api-error panel"><AlertCircle size={17} /><span>{error}</span></div>}
    {!graph && !error && <div className="loading-state"><span className="pulse-dot" /> Building the evidence graph from this decision trace…</div>}
    {graph && <div className="live-graph-layout"><section className="panel live-graph-panel"><div className="graph-toolbar"><div><strong>Decision provenance map</strong><span> {graph.nodeCount} nodes · {graph.edgeCount} relationships · generated from stored evidence</span></div><div className="graph-legend"><span><i className="legend-dot evidence" />Evidence</span><span><i className="legend-dot policy" />Policy</span><span><i className="legend-dot conflict" />Conflict</span><span><i className="legend-dot decision" />Decision</span></div></div><div className="live-graph-nodes">{visibleNodes.map((node) => <button className={`live-graph-node node-type-${node.type} ${selectedNodeId === node.id ? 'selected' : ''}`} key={node.id} onClick={() => setSelectedNodeId(node.id)}><span className="live-node-type">{node.type.replaceAll('_', ' ')}</span><strong>{node.label}</strong><small>{node.detail}</small>{node.source && <small className="live-node-source">{node.source}{node.page ? ` · page ${node.page}` : ''}</small>}{node.confidence !== undefined && <span className="live-node-confidence">{Math.round(node.confidence * 100)}% extraction score</span>}</button>)}</div><div className="edge-list"><div className="edge-list-title">Relationships</div>{graph.edges.map((edge, index) => { const source=graph.nodes.find((node)=>node.id===edge.source); const target=graph.nodes.find((node)=>node.id===edge.target); return <button key={`${edge.source}-${edge.target}-${index}`} className={`edge-row ${selectedNodeId === edge.source || selectedNodeId === edge.target ? 'related' : ''}`} onClick={() => setSelectedNodeId(edge.source)}><span>{source?.label ?? edge.source}</span><b>{edge.relation.replaceAll('_', ' ')}</b><span>{target?.label ?? edge.target}</span><ArrowRight size={13} /></button>; })}</div></section>
      <aside className="panel graph-inspector"><PanelTitle title="Node inspector" subtitle="Select any graph node or relationship" />{selectedNode ? <><span className={`inspector-type node-type-${selectedNode.type}`}>{selectedNode.type.replaceAll('_', ' ')}</span><h3>{selectedNode.label}</h3><p className="inspector-detail">{selectedNode.detail}</p>{selectedNode.source && <div className="inspector-source"><FileText size={14} /><span>{selectedNode.source}{selectedNode.page ? ` · page ${selectedNode.page}` : ''}</span></div>}<div className="inspector-id">Node ID <code>{selectedNode.id}</code></div><div className="inspector-relations"><strong>{relatedEdges.length} connected relationship{relatedEdges.length === 1 ? '' : 's'}</strong>{relatedEdges.slice(0, 8).map((edge, index) => <span key={`${edge.relation}-${index}`}><Link2 size={12} />{edge.relation.replaceAll('_', ' ')} → {edge.source === selectedNodeId ? graph.nodes.find((node)=>node.id===edge.target)?.label : graph.nodes.find((node)=>node.id===edge.source)?.label}</span>)}</div><div className="graph-explain"><Fingerprint size={15} /><p>Evidence facts retain their source document, excerpt, page where available, extraction method, and confidence.</p></div></> : <div className="empty-state"><CircleHelp size={18} /><span>Select a node to inspect it.</span></div>}</aside></div>}
  </>;
}
function GraphFullNode({ className, icon, type, title, detail, alert = false, decision = false }: { className: string; icon: React.ReactNode; type: string; title: string; detail: string; alert?: boolean; decision?: boolean }) {
  return <div className={`full-graph-node ${className} ${alert ? 'alert' : ''} ${decision ? 'decision' : ''}`}><span className="full-node-icon">{icon}</span><span className="full-node-type">{type}</span><strong>{title}</strong><small>{detail}</small></div>;
}

function AuditBundleVerifier({ onExport, canExport = true }: { onExport: () => void; canExport?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<{ valid: boolean; chainValid: boolean; signatureValid: boolean | null; eventsChecked: number; firstInvalidSequence?: number | null } | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const verify = async (file: File) => {
    setChecking(true); setError(''); setResult(null);
    try { const bundle = JSON.parse(await file.text()); const checked = await api<typeof result>('/api/audit/verify-bundle', { method: 'POST', body: JSON.stringify(bundle) }); setResult(checked); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'This audit export could not be verified.'); }
    finally { setChecking(false); if (input.current) input.current.value = ''; }
  };
  return <>{canExport && <button className="button button-secondary" onClick={onExport}><Download size={15} /> Download signed JSON</button>}<button className="button button-secondary" onClick={() => input.current?.click()} disabled={checking}><Fingerprint size={15} /> {checking ? 'Verifying…' : 'Verify an export'}</button><input ref={input} type="file" accept=".json,application/json" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void verify(file); }} />{(result || error) && <span className={`audit-verification-result ${result?.valid ? 'valid' : 'invalid'}`}>{error || (result?.valid ? `Verified ${result.eventsChecked} events · ${result.signatureValid ? 'Ed25519 signature trusted on this workspace' : 'hash chain valid; signature unavailable'}` : `Export verification failed${result?.firstInvalidSequence ? ` at event ${result.firstInvalidSequence}` : ''}.`)}</span>}</>;
}

function AuditPage({ audit, cases, canExportAudit, onExport, onSelect, integrity }: { audit: AuditEvent[]; cases: CaseRecord[]; canExportAudit: boolean; onExport: () => void; onSelect: (id: string) => void; integrity: { valid: boolean; eventsChecked: number; firstInvalidSequence?: number | null } }) {
  const [filter, setFilter] = useState('All cases');
  const filtered = filter === 'All cases' ? audit : audit.filter((item) => item.caseId === filter);
  return <><PageHeading eyebrow="GOVERNANCE & TRACEABILITY" title="Audit trail" description="An ordered event ledger with independently verifiable SHA-256 links."><AuditBundleVerifier onExport={onExport} canExport={canExportAudit} /></PageHeading>
    <div className="audit-metrics"><div className="panel audit-metric"><span className="audit-metric-icon"><Fingerprint size={17} /></span><span><small>CHAIN INTEGRITY</small><strong><i className={`integrity-dot ${integrity.valid ? '' : 'invalid'}`} /> {integrity.valid ? 'Verified' : `Invalid · event ${integrity.firstInvalidSequence}`}</strong></span></div><div className="panel audit-metric"><span className="audit-metric-icon violet"><FileClock size={17} /></span><span><small>RECORDED EVENTS</small><strong>{audit.length} events</strong></span></div><div className="panel audit-metric"><span className="audit-metric-icon green"><ShieldCheck size={17} /></span><span><small>CASES IN TRACE</small><strong>{new Set(audit.map((item) => item.caseId)).size} IDs</strong></span></div><div className="panel audit-metric"><span className="audit-metric-icon amber"><LockKeyhole size={17} /></span><span><small>STORAGE</small><strong>Local SQLite ledger</strong></span></div></div>
    <section className="panel audit-log-panel"><div className="audit-log-header"><div><h3>Event ledger</h3><p>Each event digest covers the canonical event payload and previous digest.</p></div><select value={filter} onChange={(event) => setFilter(event.target.value)}><option>All cases</option>{cases.map((item) => <option key={item.id}>{item.id}</option>)}</select></div><div className="audit-table-wrap"><table className="audit-table"><thead><tr><th>EVENT</th><th>CASE / SCOPE</th><th>ACTOR</th><th>TIME</th><th>EVENT HASH</th></tr></thead><tbody>{filtered.slice().reverse().map((event) => <tr key={`${event.sequence}-${event.hash}`}><td><span className="audit-event-name"><span className="audit-event-check"><Check size={12} /></span><span><strong>{event.event}</strong><small>{event.detail}</small></span></span></td><td>{event.caseId === 'SYSTEM' ? <span className="scope-label">System</span> : <button className="audit-case-link" onClick={() => onSelect(event.caseId)}>{event.caseId}</button>}</td><td>{event.actor}</td><td className="muted-cell">{new Date(event.timestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td><td><code className="hash-code">{event.hash.slice(0, 16)}…</code></td></tr>)}</tbody></table>{filtered.length === 0 && <div className="empty-state"><FileClock size={20} /><strong>No audit events yet</strong><span>Create or review a case to start its decision trace.</span></div>}</div><div className="audit-chain-footer"><Fingerprint size={14} /><span>{integrity.valid ? `Integrity verified across ${integrity.eventsChecked} events.` : `Hash-chain validation failed at sequence ${integrity.firstInvalidSequence}.`}</span><span className="chain-spacer" />Local ledger · changes are detectable, storage is not immutable</div></section>
  </>;
}

function FeedbackPage({ cases, analytics, onSelect }: { cases: CaseRecord[]; audit: AuditEvent[]; analytics: Analytics | null; onSelect: (id: string) => void }) {
  const outcomes = cases.flatMap((item) => (item.outcomes ?? []).filter((outcome) => outcome.approvalStatus === 'APPROVED').map((outcome) => ({ ...outcome, caseId: item.id, employee: item.employee, category: item.category, recommendation: outcome.engineDecision || item.decision })));
  const attribution = analytics?.errorAttribution ?? {};
  const stages = ['Evidence extraction', 'Conflict detection', 'Policy evaluation', 'Confidence calibration', 'Decision orchestration', 'Correct recommendation'];
  return <><PageHeading eyebrow="CONTINUOUS EVALUATION" title="Outcome feedback" description="Approved outcomes are split by case: calibration cases can adjust future confidence; holdout cases remain evaluation-only."><span className="feedback-status"><span className="pulse-dot" /> {analytics?.calibrationFeedbackCount ?? 0} calibration cases</span></PageHeading>
    <div className="feedback-summary-grid"><div className="panel feedback-summary"><span className="stat-icon blue"><CheckCheck size={18} /></span><small>OUTCOMES RECORDED</small><strong>{analytics?.feedbackCount ?? 0}</strong><span>Persisted reviewer outcomes</span></div><div className="panel feedback-summary"><span className="stat-icon green"><BadgeCheck size={18} /></span><small>RECOMMENDATION ACCURACY</small><strong>{analytics?.recommendationAccuracy == null ? '—' : `${analytics.recommendationAccuracy}%`}</strong><span>{analytics?.correctRecommendations ?? 0} correct · {analytics?.incorrectRecommendations ?? 0} corrected</span></div><div className="panel feedback-summary"><span className="stat-icon amber"><Activity size={18} /></span><small>CONFIDENCE SQUARED ERROR</small><strong>{analytics?.confidenceSquaredError == null ? '—' : analytics.confidenceSquaredError.toFixed(3)}</strong><span>Score-to-label mean squared error · descriptive</span></div></div>
    <div className="feedback-content-grid"><section className="panel feedback-table-panel"><PanelTitle title="Reviewer outcomes" subtitle="Final outcomes and captured engine-feedback records" /><div className="feedback-list">{outcomes.length ? outcomes.slice().reverse().map((outcome) => <button className="feedback-row" key={outcome.id} onClick={() => onSelect(outcome.caseId)}><span className={`feedback-outcome-icon ${outcome.recommendationCorrect ? '' : 'incorrect'}`}>{outcome.recommendationCorrect ? <CheckCheck size={16} /> : <AlertCircle size={16} />}</span><span className="feedback-row-copy"><strong>{outcome.employee} <i>·</i> {outcome.caseId}</strong><small>{outcome.category} · engine {outcome.recommendation.toLowerCase()} · actual {outcome.actualOutcome.toLowerCase()} · confidence {outcome.confidenceBefore}%</small>{outcome.notes && <small>Reviewer note: {outcome.notes}</small>}</span><span className="feedback-captured">{outcome.recommendationCorrect ? 'Confirmed' : outcome.errorAttribution}<Check size={12} /></span><ChevronRight size={15} /></button>) : <div className="feedback-empty"><UserRoundCheck size={21} /><strong>No reviewer outcomes yet</strong><span>Record a human decision on a case to begin measuring accuracy and calibration.</span></div>}</div></section>
      <section className="panel attribution-panel"><PanelTitle title="Error attribution & calibration" subtitle="Outcome history by processing stage" /><div className="attribution-list">{stages.map((stage, index) => { const count = attribution[stage] ?? 0; return <div className="attribution-row" key={stage}><div className="attribution-label"><span className={`attribution-index index-${index % 4}`}>0{index + 1}</span><strong>{stage}</strong><b>{count}</b></div><div className="attribution-bar"><i style={{ width: `${Math.min(100, count * 25)}%` }} /></div></div>; })}</div><div className="attribution-note"><Sparkles size={15} /><p>Confidence uses a bounded Bayesian adjustment from approved calibration-partition cases. Holdout cases and the current case are excluded; past decision traces are never rewritten.</p></div></section></div>
    <section className="panel calibration-panel"><PanelTitle title="Confidence score diagnostics" subtitle="Observed outcome correctness by score band · use the separate holdout panel for evaluation-only estimates" /><div className="calibration-bins">{(analytics?.confidenceBins ?? []).map((bin) => <div className="calibration-bin" key={bin.range}><div className="calibration-bin-head"><strong>{bin.range}</strong><span>{bin.count} cases</span></div><div className="calibration-track"><i style={{ width: `${bin.accuracy ?? 0}%` }} /></div><small>{bin.accuracy == null ? 'No labeled outcomes' : `${bin.accuracy}% observed accuracy`}</small></div>)}</div></section>
  </>;
}

function EvaluationLab({ cases, analytics, onSelect, onNew, onFeedback }: { cases: CaseRecord[]; analytics: Analytics | null; onSelect: (id: string) => void; onNew: () => void; onFeedback: () => void }) {
  const [benchmark, setBenchmark] = useState<EvaluationBenchmark | null>(null);
  const [benchmarkError, setBenchmarkError] = useState('');
  useEffect(() => {
    let active = true;
    api<EvaluationBenchmark>('/api/evaluation/benchmark').then((result) => { if (active) setBenchmark(result); })
      .catch((error) => { if (active) setBenchmarkError(error instanceof Error ? error.message : 'Could not load the synthetic benchmark.'); });
    return () => { active = false; };
  }, []);
  const matrix = analytics?.confusionMatrix;
  const sampleCount = analytics?.approvedOutcomeCases ?? 0;
  const calibrationCount = analytics?.calibrationFeedbackCount ?? 0;
  const holdoutCount = analytics?.holdoutFeedbackCount ?? 0;
  const riskCoverage = analytics?.holdoutRiskCoverage ?? [];
  const scenarios = [
    { title: 'Conflicting invoice totals', detail: 'Compare the amount claimed with the figure extracted from the source document.', item: cases.find((item) => item.conflicts?.some((conflict) => conflict.type.includes('amount') || conflict.type.includes('mismatch'))), icon: <AlertCircle size={16} />, tint: 'amber' },
    { title: 'Missing required evidence', detail: 'See how a missing invoice raises uncertainty and routes a case for review.', item: cases.find((item) => item.missing), icon: <FileText size={16} />, tint: 'violet' },
    { title: 'Possible duplicate', detail: 'Inspect invoice and vendor matching across the workspace evidence graph.', item: cases.find((item) => item.duplicate), icon: <Fingerprint size={16} />, tint: 'rose' },
    { title: 'Policy limit check', detail: 'Follow the active effective-dated policy rule from evidence to recommendation.', item: cases.find((item) => item.claimed > item.policyLimit), icon: <ShieldCheck size={16} />, tint: 'blue' },
    { title: 'Outcome learning loop', detail: 'Open a reviewed case and inspect its verified outcome and calibration eligibility.', item: cases.find((item) => item.outcomes?.some((outcome) => outcome.approvalStatus === 'APPROVED')), icon: <Sparkles size={16} />, tint: 'green', feedback: true },
  ];
  const categoryMetrics = analytics?.categoryMetrics ?? [];
  const monthlyMetrics = analytics?.monthlyMetrics ?? [];
  return <>
    <PageHeading eyebrow="MEASURE · REVIEW · IMPROVE" title="Evaluation lab" description="Track decision quality with case-separated calibration and held-out outcome monitoring."><span className="evaluation-sample-pill"><span className="pulse-dot" /> {calibrationCount} calibration · {holdoutCount} holdout</span></PageHeading>
    <section className="panel evaluation-intro"><div className="evaluation-intro-icon"><Gauge size={20} /></div><div><strong>Calibration and holdout cases are separated</strong><span>A stable case-ID split keeps holdout outcomes out of future confidence adjustments. Metrics use the latest approved outcome per case; overall observed accuracy remains descriptive.</span></div><span className="evaluation-model-chip">DETERMINISTIC POLICY ENGINE</span></section>
    <section className="panel evaluation-benchmark">
      <div className="evaluation-benchmark-head"><span className="evaluation-benchmark-mark"><GitBranch size={18} /></span><div><span className="eyebrow">SYNTHETIC REGRESSION CHECK</span><h2>Bundled scenario benchmark</h2><p>Checks whether the demonstration fixtures still produce their authored expected decisions.</p></div><span className={`evaluation-benchmark-score ${benchmark?.passCount === benchmark?.scenarioCount && (benchmark?.scenarioCount ?? 0) > 0 ? 'pass' : 'neutral'}`}>{benchmark ? `${benchmark.passCount} / ${benchmark.scenarioCount} match` : benchmarkError ? 'Unavailable' : 'Loading'}</span></div>
      {benchmark?.scenarios.length ? <div className="evaluation-benchmark-rows">{benchmark.scenarios.map((scenario) => <div className="evaluation-benchmark-row" key={scenario.caseId}><span className={`evaluation-benchmark-state ${scenario.passed ? 'pass' : 'fail'}`}>{scenario.passed ? <Check size={13} /> : <AlertCircle size={13} />}</span><button className="evaluation-benchmark-case" onClick={() => onSelect(scenario.caseId)}><strong>{scenario.scenario}</strong><small>{scenario.caseId} · inspect trace</small></button><span className="evaluation-benchmark-decision"><small>EXPECTED</small><DecisionPill value={scenario.expectedDecision as Decision} compact /></span><span className="evaluation-benchmark-decision"><small>ACTUAL</small><DecisionPill value={scenario.actualDecision as Decision} compact /></span></div>)}</div> : <div className="evaluation-benchmark-empty">{benchmarkError || (benchmark ? 'No bundled scenarios are visible for this account.' : 'Loading the authored demonstration checks…')}</div>}
      <div className="evaluation-benchmark-note"><Fingerprint size={14} /><span>{benchmark?.labelSource || 'Expected decisions are synthetic fixture labels.'} They are excluded from reviewer accuracy, outcome feedback, and confidence calibration; this is not an independent real-world performance benchmark.</span></div>
    </section>
    <div className="evaluation-metric-grid">
      <div className="panel evaluation-metric"><small>APPROVED OUTCOME CASES</small><strong>{sampleCount}</strong><span>{analytics?.feedbackCount ?? 0} approved records · latest per case shown</span></div>
      <div className="panel evaluation-metric"><small>OBSERVED ACCURACY</small><strong>{analytics?.recommendationAccuracy == null ? '—' : `${analytics.recommendationAccuracy}%`}</strong><span>{analytics?.correctRecommendations ?? 0} correct · {analytics?.incorrectRecommendations ?? 0} incorrect</span></div>
      <div className="panel evaluation-metric"><small>CONFIDENCE SQUARED ERROR</small><strong>{analytics?.confidenceSquaredError == null ? '—' : analytics.confidenceSquaredError.toFixed(3)}</strong><span>Mean squared distance from confidence/100 to the label</span></div>
      <div className="panel evaluation-metric"><small>HIGH-CONFIDENCE ERRORS</small><strong>{analytics?.highConfidenceErrorCount ?? 0}</strong><span>Incorrect recommendations at 80%+ confidence</span></div>
    </div>
    {sampleCount < 30 && <div className="evaluation-caveat"><AlertCircle size={15} /><span>{sampleCount === 0 ? 'No independently approved outcomes yet. Record and approve reviewer outcomes to populate quality metrics.' : `Early signal: ${sampleCount} approved cases are available. Treat these descriptive metrics as directional until the sample grows.`}</span></div>}
    <section className="panel evaluation-risk-panel"><div className="evaluation-section-heading compact"><div><span className="eyebrow">SELECTIVE DECISION MONITORING</span><h2>Held-out risk vs coverage</h2><p>Confidence is used as a ranking score; manual-review cases count as abstentions.</p></div><span className="evaluation-sample-pill">{holdoutCount} holdout cases</span></div>
      <div className="evaluation-risk-summary"><div><small>HOLDOUT ACCURACY</small><strong>{analytics?.holdoutAccuracy == null ? '—' : `${analytics.holdoutAccuracy}%`}</strong></div><div><small>ROUTED TO HUMAN REVIEW</small><strong>{analytics?.holdoutManualReviewCount ?? 0}</strong></div><div><small>TARGET SPLIT</small><strong>80 / 20</strong></div></div>
      <div className="evaluation-matrix-wrap"><table className="evaluation-matrix evaluation-risk-table"><thead><tr><th>MINIMUM SCORE</th><th>ELIGIBLE AUTO CASES</th><th>HOLDOUT COVERAGE</th><th>OBSERVED SELECTIVE RISK</th></tr></thead><tbody>{riskCoverage.map((row) => <tr key={row.minimumConfidence}><th>{row.minimumConfidence}%+</th><td>{row.autoDecisionCount} / {row.holdoutCaseCount}</td><td>{row.coverage == null ? '—' : `${row.coverage}%`}</td><td className={row.selectiveRisk !== null && row.selectiveRisk > 0 ? 'evaluation-error-cell' : ''}>{row.selectiveRisk == null ? '—' : `${row.selectiveRisk}% · ${row.errorCount} errors`}</td></tr>)}</tbody></table></div>
      {holdoutCount === 0 && <div className="evaluation-risk-empty"><Activity size={16} /><span>No approved cases have landed in the holdout partition yet. The synthetic scenario benchmark above remains separate.</span></div>}
      {holdoutCount > 0 && holdoutCount < 30 && <div className="evaluation-caveat evaluation-risk-caveat"><AlertCircle size={14} /><span>Only {holdoutCount} approved cases are in holdout. The measured risk is highly uncertain at this sample size.</span></div>}
      <div className="evaluation-risk-note"><Fingerprint size={14} /><span>Case-level SHA-256 partition v1 · 80% calibration / 20% holdout. This empirical curve reports observed tradeoffs only; it does not provide a formal risk guarantee, and small samples are unstable.</span></div>
    </section>
    <section className="evaluation-scenarios"><div className="evaluation-section-heading"><div><span className="eyebrow">GUIDED CASE WALKTHROUGH</span><h2>Decision scenarios</h2><p>Open a case to inspect the complete evidence-to-outcome path.</p></div><button className="button button-secondary button-small" onClick={onNew}><Plus size={14} /> Create scenario</button></div>
      <div className="evaluation-scenario-grid">{scenarios.map((scenario) => <article className="panel evaluation-scenario" key={scenario.title}><span className={`evaluation-scenario-icon ${scenario.tint}`}>{scenario.icon}</span><div className="evaluation-scenario-copy"><strong>{scenario.title}</strong><span>{scenario.detail}</span></div>{scenario.item ? <button className="evaluation-open-case" onClick={() => onSelect(scenario.item!.id)}><span>{scenario.item.id} · {scenario.item.decision}</span><ArrowUpRight size={15} /></button> : <button className="evaluation-open-case muted" onClick={scenario.feedback ? onFeedback : onNew}><span>{scenario.feedback ? 'View outcome feedback' : 'No matching case · create one'}</span><ArrowUpRight size={15} /></button>}</article>)}</div>
    </section>
    <div className="evaluation-analysis-grid">
      <section className="panel evaluation-analysis-panel"><div className="evaluation-section-heading compact"><div><span className="eyebrow">PREDICTION VS OUTCOME</span><h2>Decision matrix</h2><p>Binary recommendations compared with approved final outcomes.</p></div></div>
        <div className="evaluation-matrix-wrap"><table className="evaluation-matrix"><thead><tr><th>ENGINE RECOMMENDATION</th><th>ACTUAL · APPROVE</th><th>ACTUAL · REJECT</th></tr></thead><tbody><tr><th><DecisionPill value="APPROVE" compact /></th><td>{matrix?.approve.actualApprove ?? 0}</td><td className="evaluation-error-cell">{matrix?.approve.actualReject ?? 0}</td></tr><tr><th><DecisionPill value="REJECT" compact /></th><td className="evaluation-error-cell">{matrix?.reject.actualApprove ?? 0}</td><td>{matrix?.reject.actualReject ?? 0}</td></tr></tbody></table></div>
        <div className="evaluation-matrix-foot"><span>Binary recommendations <b>{matrix?.binaryRecommendationCount ?? 0}</b></span><span>Manual review routes <b>{matrix?.manualReviewCount ?? 0}</b></span></div>
      </section>
      <section className="panel evaluation-analysis-panel"><div className="evaluation-section-heading compact"><div><span className="eyebrow">ERROR ANALYSIS</span><h2>Observed by category</h2><p>Sample size and accuracy for reviewed decisions.</p></div></div>
        {categoryMetrics.length ? <div className="evaluation-category-list">{categoryMetrics.map((metric) => <div className="evaluation-category-row" key={metric.category}><div className="evaluation-category-head"><strong>{metric.category}</strong><span>{metric.sampleCount} labels · {metric.accuracy}%</span></div><div className="evaluation-progress"><i style={{ width: `${metric.accuracy}%` }} /></div><small>Mean confidence {metric.meanConfidence}% · squared error {metric.confidenceSquaredError.toFixed(3)}</small></div>)}</div> : <div className="evaluation-no-data"><Activity size={19} /><span>Category metrics appear after reviewer outcomes are approved.</span></div>}
      </section>
    </div>
    <section className="panel evaluation-trend-panel"><div className="evaluation-section-heading compact"><div><span className="eyebrow">MONITORING</span><h2>Quality trend</h2><p>Monthly approved outcomes · samples are shown beside each measure.</p></div></div>{monthlyMetrics.length ? <div className="evaluation-trend-list">{monthlyMetrics.map((metric) => <div className="evaluation-trend-row" key={metric.month}><strong>{new Date(`${metric.month}-01T00:00:00`).toLocaleDateString([], { month: 'short', year: 'numeric' })}</strong><div className="evaluation-progress"><i style={{ width: `${metric.accuracy}%` }} /></div><span>{metric.accuracy}%</span><small>{metric.sampleCount} cases · mean confidence {metric.meanConfidence}%</small></div>)}</div> : <div className="evaluation-no-data"><Activity size={19} /><span>A trend becomes visible after verified outcomes are recorded.</span></div>}<div className="evaluation-footnote"><Fingerprint size={14} /><span>Past traces remain unchanged. Only approved calibration-partition cases adjust future confidence; holdout cases stay out of that feedback loop. All metrics describe observed outcomes and do not claim formal risk guarantees.</span></div></section>
  </>;
}

function CreateModal({ policies, onClose, onSubmit, busy }: { policies: Policy[]; onClose: () => void; onSubmit: (form: HTMLFormElement) => void; busy: boolean }) {
  const [fileName, setFileName] = useState('');
  const [category, setCategory] = useState('Lodging');
  const activePolicy = policies.find((item) => item.category === category && item.status === 'APPROVED');
  const today = localDate();
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><form className="modal-card create-modal" onSubmit={(event) => { event.preventDefault(); onSubmit(event.currentTarget); }}><div className="modal-header"><div><span className="modal-icon"><Plus size={17} /></span><span><strong>Create reimbursement case</strong><small>Submit facts and source documents for an auditable review.</small></span></div><button type="button" className="modal-close" onClick={onClose}><X size={18} /></button></div><div className="modal-body"><label className="field-label">EMPLOYEE NAME<input name="employee" placeholder="e.g. Ananya Patel" required autoFocus /></label><div className="form-grid"><label className="field-label">CATEGORY<select name="category" value={category} onChange={(event) => setCategory(event.target.value)}><option>Lodging</option><option>Ground transport</option><option>Team meal</option><option>Air travel</option><option>Other</option></select></label><label className="field-label">DEPARTMENT<input name="department" placeholder="e.g. Product · Bengaluru" /></label></div><div className="form-grid three-fields"><label className="field-label">CLAIM AMOUNT (₹)<input name="claimed" type="number" min="1" step="0.01" placeholder="9400" required /></label><label className="field-label">INVOICE AMOUNT (₹)<input name="invoiceAmount" type="number" min="0" step="0.01" placeholder="Can extract from source" /></label><label className="field-label">ACTIVE POLICY LIMIT<input value={activePolicy ? money(activePolicy.maxAmount) : 'No active policy'} readOnly /><small className="field-hint">{activePolicy ? `${activePolicy.key} · v${activePolicy.version}` : 'Policy lookup required'}</small></label></div><div className="form-grid"><label className="field-label">VENDOR<input name="vendor" placeholder="e.g. The Fern Residency" /></label><label className="field-label">INVOICE NUMBER<input name="invoiceNo" placeholder="e.g. INV-88214" /></label></div><div className="form-grid"><label className="field-label">TRANSACTION DATE<input name="transactionDate" type="date" defaultValue={today} required /></label><label className="duplicate-check"><input type="checkbox" name="duplicate" /><span><strong>Flag a duplicate candidate</strong><small>Useful for manually escalated matches.</small></span></label><label className="duplicate-check"><input type="checkbox" name="submit" defaultChecked /><span><strong>Submit for decision analysis</strong><small>Turn this off to save a draft and submit later.</small></span></label></div><label className="file-drop"><input type="file" name="document" accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx,.json,.txt" onChange={(event) => setFileName(event.target.files?.[0]?.name ?? '')} /><Upload size={17} /><span><strong>{fileName || 'Attach an invoice or supporting file'}</strong><small>{fileName ? 'Uploaded to local storage and processed after case creation' : 'PDF, image, CSV, XLSX, JSON or text · max 15 MB'}</small></span><span className="browse-button">Browse</span></label><div className="demo-explainer"><Sparkles size={14} /><span>Structured rules drive the decision. PDF/CSV/XLSX text is extracted automatically; scanned-image OCR works when Tesseract is installed.</span></div></div><div className="modal-footer"><button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="button button-primary" disabled={busy || !activePolicy}><Sparkles size={15} /> {busy ? 'Creating and analyzing…' : 'Create & run decision checks'}</button></div></form></div>;
}

function ResolveModal({ item, onClose, onSubmit, busy }: { item: CaseRecord; onClose: () => void; onSubmit: (form: HTMLFormElement) => void; busy: boolean }) {
  const initialOutcome = item.decision === 'REJECT' ? 'REJECT' : 'APPROVE';
  const [outcome, setOutcome] = useState(initialOutcome);
  const [correct, setCorrect] = useState(true);
  const changeOutcome = (value: string) => { setOutcome(value); if (item.decision === 'APPROVE' || item.decision === 'REJECT') setCorrect(value === item.decision); };
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><form className="modal-card resolve-modal" onSubmit={(event) => { event.preventDefault(); onSubmit(event.currentTarget); }}><div className="modal-header"><div><span className="modal-icon amber"><UserRoundCheck size={17} /></span><span><strong>Record verified outcome</strong><small>{item.id} · recommendation confidence {item.confidence}%</small></span></div><button type="button" className="modal-close" onClick={onClose}><X size={18} /></button></div><div className="modal-body"><div className="original-recommendation"><span>ENGINE RECOMMENDATION</span><DecisionPill value={item.decision} /><span className="recommendation-confidence">{item.confidence}%</span></div><label className="field-label">ACTUAL REVIEWER DECISION<div className="radio-cards"><label><input type="radio" name="outcome" value="APPROVE" checked={outcome === 'APPROVE'} onChange={(event) => changeOutcome(event.target.value)} required /><span><Check size={15} /><strong>Approve</strong><small>Reimburse the claim</small></span></label><label><input type="radio" name="outcome" value="REJECT" checked={outcome === 'REJECT'} onChange={(event) => changeOutcome(event.target.value)} /><span><X size={15} /><strong>Reject</strong><small>Decline the claim</small></span></label></div></label><input type="hidden" name="correct" value={((item.decision === "APPROVE" || item.decision === "REJECT") ? outcome === item.decision : correct) ? "yes" : "no"} /><label className="duplicate-check feedback-confirm"><input type="checkbox" checked={(item.decision === "APPROVE" || item.decision === "REJECT") ? outcome === item.decision : correct} disabled={item.decision === "APPROVE" || item.decision === "REJECT"} onChange={(event) => setCorrect(event.target.checked)} /><span><strong>The original recommendation was correct</strong><small>{item.decision === 'MANUAL REVIEW' ? 'Confirms that routing this case to a person was the right decision.' : 'An override or incorrect outcome requires a second authorized reviewer.'}</small></span></label>{!correct && <label className="field-label">ERROR ATTRIBUTION<select name="stage" required><option value="">Choose the stage that caused the error</option><option>Evidence extraction</option><option>Conflict detection</option><option>Policy evaluation</option><option>Confidence calibration</option><option>Decision orchestration</option></select></label>}<label className="field-label">REVIEW NOTES <textarea name="notes" rows={3} maxLength={2000} placeholder="Record what evidence or policy led to the final outcome…" /></label><div className="demo-explainer"><Fingerprint size={14} /><span>Outcomes that override a binary recommendation or identify an error wait for another authorized person. Only approved feedback enters confidence calibration.</span></div></div><div className="modal-footer"><button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="button button-primary" disabled={busy}><CheckCheck size={15} /> {busy ? 'Saving outcome…' : 'Save outcome & feedback'}</button></div></form></div>;
}


function PolicyPage({ policies, history, currentUser, onEdit, onSimulate, onApprove }: { policies: Policy[]; history: Policy[]; currentUser: AuthUser; onEdit: (policy: Policy) => void; onSimulate: (policy: Policy) => Promise<PolicySimulation>; onApprove: (policy: Policy, reason: string) => Promise<void> }) {
  const [showHistory, setShowHistory] = useState(false);
  const [simulations, setSimulations] = useState<Record<string, PolicySimulation>>({});
  const [simulating, setSimulating] = useState('');
  const [approvalReason, setApprovalReason] = useState<Record<string,string>>({});
  useEffect(() => {
    for (const policy of policies.filter((item) => item.status === 'DRAFT')) {
      api<PolicySimulation>(`/api/policies/${policy.id}/simulation`).then((result) => setSimulations((items) => ({ ...items, [policy.id]: result }))).catch(() => undefined);
    }
  }, [policies]);
  const drafts = policies.filter((item) => item.status === 'DRAFT');
  const active = policies.filter((item) => item.status === 'APPROVED');
  const canApprove = ['Workspace Administrator','Approver','Policy Administrator'].includes(currentUser.role);
  const runSimulation = async (policy: Policy) => {
    setSimulating(policy.id);
    try { const result = await onSimulate(policy); setSimulations((items) => ({ ...items, [policy.id]: result })); }
    catch (error) { window.dispatchEvent(new CustomEvent('trustchain:notice', { detail: error instanceof Error ? error.message : 'Simulation failed.' })); }
    finally { setSimulating(''); }
  };
  return <><PageHeading eyebrow="GOVERNANCE & VERSION CONTROL" title="Policy library" description="Versioned rules pass a counterfactual impact check and a separate approval before they take effect."><span className="feedback-status"><ShieldCheck size={14} /> {active.length} active · {drafts.length} drafts</span></PageHeading>
    {drafts.length > 0 && <section className="policy-draft-section"><div className="section-kicker">CHANGE CONTROL · {drafts.length} AWAITING VALIDATION</div><div className="policy-library-grid">{drafts.map((policy) => { const simulation = simulations[policy.id]; const selfAuthored = policy.authoredById === currentUser.id; return <section className="panel policy-library-card policy-draft-card" key={policy.id}><div className="policy-library-head"><span className="policy-library-icon"><ShieldAlert size={17} /></span><span className="policy-version">v{policy.version} · DRAFT</span></div><div className="policy-key">{policy.key}</div><h3>{policy.name}</h3><p>{policy.category} · {policy.requiresInvoice ? 'invoice required' : 'invoice optional'}</p><div className="policy-library-limit"><small>PROPOSED MAXIMUM</small><strong>{money(policy.maxAmount)}</strong></div><div className="policy-library-meta"><span>Proposed effective <b>{policy.effectiveFrom}</b></span><span className="scope-label">Not active</span></div><p className="policy-library-note">{policy.note}</p><button className="button button-secondary policy-edit" onClick={() => void runSimulation(policy)} disabled={Boolean(simulating)}><Activity size={14} /> {simulating === policy.id ? 'Comparing cases…' : simulation ? 'Run simulation again' : 'Run what-if simulation'}</button>
      {simulation && <div className="policy-simulation-result"><div><strong>{simulation.decisionChangedCount} decision changes · {simulation.confidenceChangedCount} confidence shifts</strong><span>Compared against {simulation.caseCount} eligible case(s) · average confidence shift {simulation.averageConfidenceShift > 0 ? "+" : ""}{simulation.averageConfidenceShift} points · {formatTimestamp(simulation.testedAt)}</span></div>{simulation.changes.slice(0,5).map((change) => <p key={change.caseId}><b>{change.caseId}</b> · {change.before} → <strong>{change.after}</strong><small>Confidence {change.confidenceBefore}% → {change.confidenceAfter}% · {change.reason}</small></p>)}{simulation.changedCount > 5 && <small>+ {simulation.changedCount - 5} additional changes in the persisted simulation.</small>}<small>{simulation.method}</small></div>}
      {canApprove && <div className="policy-approval-controls"><label className="field-label">APPROVAL REASON<input value={approvalReason[policy.id] || ''} onChange={(event) => setApprovalReason((items) => ({...items,[policy.id]:event.target.value}))} minLength={5} placeholder="Business rationale for publishing" /></label><button className="button button-primary" disabled={!simulation || selfAuthored || (approvalReason[policy.id] || '').trim().length < 5} title={selfAuthored ? 'A different person must approve the draft.' : !simulation ? 'Run the what-if simulation first.' : ''} onClick={() => void onApprove(policy, approvalReason[policy.id])}><ShieldCheck size={14} /> {selfAuthored ? 'Awaiting different approver' : 'Approve & publish'}</button>{selfAuthored && <small>Two person control: the author cannot approve their own change.</small>}</div>}
    </section>; })}</div></section>}
    <div className="policy-library-grid">{active.map((policy) => <section className="panel policy-library-card" key={policy.id}><div className="policy-library-head"><span className="policy-library-icon"><ShieldCheck size={17} /></span><span className="policy-version">v{policy.version}</span></div><div className="policy-key">{policy.key}</div><h3>{policy.name}</h3><p>{policy.category} expenses · {policy.requiresInvoice ? 'invoice required' : 'invoice optional'}</p><div className="policy-library-limit"><small>MAXIMUM REIMBURSEMENT</small><strong>{money(policy.maxAmount)}</strong></div><div className="policy-library-meta"><span>Effective from <b>{policy.effectiveFrom}</b></span><span className="policy-active-dot"><i /> Active</span></div><div className="policy-library-note">{policy.note}</div>{['Workspace Administrator','Policy Administrator'].includes(currentUser.role) && <button className="button button-secondary policy-edit" onClick={() => onEdit(policy)}>Create next version <ArrowRight size={14} /></button>}</section>)}</div>
    <div className="policy-governance-note"><Fingerprint size={16} /><span>Simulation is counterfactual and never mutates cases. Publishing preserves prior policy versions and the exact policy snapshot stored in every earlier decision trace.</span></div><section className="panel policy-history-panel"><div className="policy-history-header"><div><h3>Version history</h3><p>{history.length} recorded versions · authorship and effective dates retained</p></div><button className="button button-secondary button-small" onClick={() => setShowHistory((value) => !value)}>{showHistory ? 'Hide history' : 'Show history'} <ChevronDown size={14} /></button></div>{showHistory && <div className="audit-table-wrap"><table className="audit-table"><thead><tr><th>POLICY / CATEGORY</th><th>VERSION</th><th>LIMIT</th><th>EFFECTIVE PERIOD</th><th>STATUS</th><th>AUTHORED / APPROVED</th></tr></thead><tbody>{history.map((policy) => <tr key={policy.id}><td><strong>{policy.key}</strong><small>{policy.category}</small></td><td>v{policy.version}</td><td className="amount-cell">{money(policy.maxAmount)}</td><td>{policy.effectiveFrom} → {policy.effectiveTo || 'current'}</td><td><span className="scope-label">{policy.status}</span></td><td>{policy.authoredBy || 'System'} / {policy.approvedBy || '—'}</td></tr>)}</tbody></table></div>}</section></>;
}


function ApprovalsPage({ approvals, busy, currentUser, onSelect, onDecide }: { approvals: PendingApproval[]; busy: boolean; currentUser: AuthUser; onSelect: (caseId: string) => void; onDecide: (approval: PendingApproval, action: 'APPROVE' | 'REJECT', reason: string) => void }) {
  const [reasons, setReasons] = useState<Record<string,string>>({});
  return <><PageHeading eyebrow="HUMAN OVERSIGHT · FOUR EYES" title="Independent approval queue" description="A second authorized person reviews recommendation overrides and attributed errors before feedback enters calibration." /><div className="approval-summary-row"><div className="panel approval-stat"><span className="stat-icon amber"><UserRoundCheck size={18} /></span><small>WAITING FOR REVIEW</small><strong>{approvals.length}</strong><span>Overrides and incorrect recommendations</span></div><div className="panel approval-stat"><span className="stat-icon"><ShieldCheck size={18} /></span><small>CALIBRATION CONTROL</small><strong>Approved only</strong><span>Unverified feedback does not change future confidence</span></div></div>
    <div className="approval-list">{approvals.map((item) => { const self = item.reviewerId === currentUser.id; const reason = reasons[item.id] || ''; return <section className="panel approval-card" key={item.id}><div className="approval-card-top"><span className="approval-id">{item.caseId}</span><span className="scope-label">Independent sign-off required</span><span className="approval-spacer" /><button className="text-action" onClick={() => onSelect(item.caseId)}>Open case <ArrowUpRight size={14} /></button></div><h3>{item.employee} · {item.category}</h3><div className="approval-facts"><span>Claim <b>{money(item.claimed)}</b></span><span>Engine <b>{item.engineDecision}</b></span><span>Proposed <b>{item.actualOutcome}</b></span><span>Confidence <b>{item.confidence}%</b></span><span>Reviewer <b>{item.reviewer}</b></span></div><p className="approval-notes">{item.notes || 'No reviewer note provided.'}</p>{self && <div className="auth-error approval-error"><AlertCircle size={15} />You submitted this outcome; another person must approve it.</div>}<label className="field-label">APPROVAL / REJECTION RATIONALE<input value={reason} onChange={(event) => setReasons((items) => ({...items,[item.id]:event.target.value}))} minLength={5} placeholder="Record your independent assessment" /></label><div className="approval-actions"><button className="button button-secondary" disabled={busy || self || reason.trim().length < 5} onClick={() => onDecide(item,'REJECT',reason)}>Reject & return to review</button><button className="button button-primary" disabled={busy || self || reason.trim().length < 5} onClick={() => onDecide(item,'APPROVE',reason)}><ShieldCheck size={14} /> Approve feedback</button></div></section>; })}{approvals.length === 0 && <div className="panel empty-state approval-empty"><BadgeCheck size={22} /><strong>Approval queue is clear</strong><span>High-risk overrides and incorrect recommendations appear here until a different authorized reviewer signs off.</span></div>}</div></>;
}

function WorkspaceAccessPage({ users, tokens, newSecret, busy, onCreateUser, onAddMember, onUpdateUser, onCreateToken, onRevokeToken, onCopySecret, onDismissSecret }: { users: WorkspaceUser[]; tokens: IntegrationToken[]; newSecret: string; busy: boolean; onCreateUser: (form: HTMLFormElement) => void; onAddMember: (form: HTMLFormElement) => void; onUpdateUser: (member: WorkspaceUser, change: Partial<Pick<WorkspaceUser,'role'|'active'>>) => void; onCreateToken: (form: HTMLFormElement) => void; onRevokeToken: (token: IntegrationToken) => void; onCopySecret: () => void; onDismissSecret: () => void }) {
  const roles = ['Submitter','Reviewer','Approver','Policy Administrator','Auditor','Workspace Administrator'];
  return <><PageHeading eyebrow="IDENTITY · WORKSPACE GOVERNANCE" title="Workspace access" description="Manage named users and scoped integration credentials. Changes are attributable and written to the audit ledger." /><div className="access-metrics"><div className="panel access-metric"><small>WORKSPACE MEMBERS</small><strong>{users.length}</strong><span>{users.filter((item) => item.active).length} active · {users.length - users.filter((item) => item.active).length} disabled</span></div><div className="panel access-metric"><small>ACTIVE INTEGRATION KEYS</small><strong>{tokens.filter((item) => !item.revokedAt).length}</strong><span>Submitter scope · revocable credentials</span></div><div className="panel access-metric"><small>SESSION SECURITY</small><strong>12 hours</strong><span>HttpOnly cookie · role checked on API requests</span></div></div>
    <div className="access-grid"><section className="panel access-panel"><PanelTitle title="Workspace members" subtitle="Role based permissions and account lifecycle" /><div className="access-table-wrap"><table className="access-table"><thead><tr><th>MEMBER</th><th>ROLE</th><th>STATUS</th><th>JOINED</th></tr></thead><tbody>{users.map((member) => <tr key={member.id}><td><strong>{member.name}</strong><small>{member.email}</small></td><td><select aria-label={`Role for ${member.name}`} value={member.role} onChange={(event) => void onUpdateUser(member,{role:event.target.value})}>{roles.map((role) => <option key={role}>{role}</option>)}</select></td><td><button className={`account-state-toggle ${member.active ? 'active' : ''}`} onClick={() => void onUpdateUser(member,{active:!member.active})}>{member.active ? 'Active · disable' : 'Disabled · enable'}</button></td><td>{new Date(member.createdAt).toLocaleDateString()}</td></tr>)}</tbody></table></div></section>
      <section className="panel access-panel"><PanelTitle title="Create workspace account" subtitle="Password must contain at least 12 characters" /><form className="access-create-form" onSubmit={(event) => {event.preventDefault();onCreateUser(event.currentTarget);}}><label className="field-label">FULL NAME<input name="name" minLength={2} maxLength={120} required placeholder="Reviewer name" /></label><label className="field-label">WORK EMAIL<input name="email" type="email" required placeholder="name@company.com" /></label><label className="field-label">ROLE<select name="role">{roles.map((role) => <option key={role}>{role}</option>)}</select></label><label className="field-label">TEMPORARY PASSWORD<input name="password" type="password" minLength={12} autoComplete="new-password" required /></label><button className="button button-primary" disabled={busy}><UsersRound size={14} /> Create account</button></form><div className="member-access-divider"><span>OR ADD AN EXISTING ACCOUNT</span></div><form className="access-create-form" onSubmit={(event) => {event.preventDefault();onAddMember(event.currentTarget);}}><label className="field-label">EXISTING ACCOUNT EMAIL<input name="email" type="email" autoComplete="email" required placeholder="person@company.com" /></label><label className="field-label">WORKSPACE ROLE<select name="role">{roles.map((role) => <option key={role}>{role}</option>)}</select></label><div className="member-access-note"><ShieldCheck size={14} /><span>Uses their existing sign-in. The selected role applies only to this workspace. No email is sent.</span></div><button className="button button-secondary" disabled={busy}><UserRoundCheck size={14} /> Add existing member</button></form></section></div>
    <section className="panel access-panel integration-panel"><div className="access-panel-heading"><PanelTitle title="Integration credentials" subtitle="Create scoped bearer tokens for idempotent case ingestion." /><span className="scope-label">Secrets shown once</span></div><form className="integration-token-form" onSubmit={(event) => {event.preventDefault();onCreateToken(event.currentTarget);}}><label className="field-label">INTEGRATION NAME<input name="name" minLength={3} required placeholder="e.g. Expense platform" /></label><button className="button button-primary" disabled={busy}><LockKeyhole size={14} /> Create token</button></form>{newSecret && <div className="integration-secret"><div><strong>Copy this token now</strong><code>{newSecret}</code><small>It is stored as a SHA-256 digest and cannot be retrieved after leaving this view.</small></div><button className="button button-secondary" onClick={onCopySecret}><FileText size={14} /> Copy token</button><button className="icon-button" onClick={onDismissSecret} aria-label="Hide token"><X size={15} /></button></div>}<div className="access-table-wrap"><table className="access-table"><thead><tr><th>INTEGRATION</th><th>TOKEN PREFIX</th><th>LAST USED</th><th>CREATED</th><th /></tr></thead><tbody>{tokens.map((token) => <tr key={token.id}><td><strong>{token.name}</strong><small>{token.revokedAt ? 'Revoked' : 'Active'}</small></td><td><code>{token.prefix}…</code></td><td>{token.lastUsedAt ? formatTimestamp(token.lastUsedAt) : 'Never'}</td><td>{formatTimestamp(token.createdAt)}</td><td>{!token.revokedAt && <button className="button button-danger button-small" disabled={busy} onClick={() => void onRevokeToken(token)}>Revoke</button>}</td></tr>)}</tbody></table>{tokens.length === 0 && <div className="source-empty">No integration credentials yet.</div>}</div><div className="integration-docs"><strong>Case ingestion endpoint</strong><code>POST /api/integrations/cases</code><span>Send <b>Authorization: Bearer &lt;token&gt;</b> and JSON with a unique <b>external_id</b>, employee, category, claimed amount, vendor and transaction date. Replayed external IDs return the original case instead of creating duplicates.</span></div></section></>;
}

function OutboundWebhooksPanel({ webhooks, deliveries, secret, busy, onCreate, onDisable, onRetry, onRefresh, onCopy, onDismiss }: { webhooks: OutboundWebhook[]; deliveries: WebhookDelivery[]; secret: string; busy: boolean; onCreate: (form: HTMLFormElement) => void; onDisable: (hook: OutboundWebhook) => void; onRetry: (delivery: WebhookDelivery) => void; onRefresh: () => void; onCopy: () => void; onDismiss: () => void }) {
  const eventTypes = ['case.created','decision.completed','review.recorded','outcome.approved','case.closed','case.reopened','policy.published'];
  return <section className="panel access-panel webhook-panel"><div className="webhook-panel-heading"><PanelTitle title="Signed outbound webhooks" subtitle="Push decision lifecycle events to trusted HTTPS services. Failed deliveries stay visible and can be retried." /><button className="button button-secondary button-small" onClick={onRefresh}><RefreshCw size={13} /> Refresh delivery status</button></div>
    <form className="webhook-create-form" onSubmit={(event) => { event.preventDefault(); onCreate(event.currentTarget); }}><label className="field-label">WEBHOOK NAME<input name="name" minLength={3} required placeholder="e.g. Risk monitoring service" /></label><label className="field-label">HTTPS ENDPOINT<input name="url" type="url" minLength={12} required placeholder="https://api.example.com/trustchain/events" /></label><fieldset className="webhook-events"><legend>SUBSCRIBE TO EVENTS</legend>{eventTypes.map((eventType) => <label key={eventType}><input type="checkbox" name="events" value={eventType} defaultChecked={eventType === 'decision.completed' || eventType === 'outcome.approved'} /><span>{eventType}</span></label>)}</fieldset><button className="button button-primary" disabled={busy}><Activity size={14} /> Create signed webhook</button></form>
    {secret && <div className="integration-secret webhook-secret"><div><strong>Copy this signing secret now</strong><code>{secret}</code><small>Requests include X-TrustChain-Signature: sha256=&lt;HMAC&gt;. The secret is stored locally and cannot be retrieved later.</small></div><button className="button button-secondary" onClick={onCopy}><FileText size={14} /> Copy secret</button><button className="icon-button" onClick={onDismiss} aria-label="Hide webhook secret"><X size={15} /></button></div>}
    <div className="webhook-list">{webhooks.map((hook) => <article className="webhook-row" key={hook.id}><div className="webhook-row-main"><span className={`webhook-state ${hook.active ? 'active' : ''}`} /><span><strong>{hook.name}</strong><small>{hook.url}</small><em>{hook.events.join(' · ')}</em></span></div><span className="webhook-delivery-count">{hook.deliveryCount} deliveries · {hook.failedCount} failed</span>{hook.active && <button className="button button-danger button-small" disabled={busy} onClick={() => void onDisable(hook)}>Disable</button>}</article>)}{webhooks.length === 0 && <div className="source-empty">No outbound webhook subscriptions configured.</div>}</div>
    <section className="webhook-deliveries"><div className="webhook-delivery-heading"><strong>Recent delivery attempts</strong><small>Payload signature and event id are included on each request.</small></div>{deliveries.slice(0,12).map((delivery) => <div className="webhook-delivery-row" key={delivery.id}><span className={`delivery-status delivery-${delivery.status.toLowerCase()}`}>{delivery.status}</span><span><strong>{delivery.eventType}</strong><small>{delivery.webhookName} · {formatTimestamp(delivery.updatedAt)} · {delivery.responseCode ? `HTTP ${delivery.responseCode}` : `attempt ${delivery.attempts}`}</small>{delivery.error && <small className="delivery-error">{delivery.error}</small>}</span>{delivery.status === 'FAILED' && <button className="text-action" onClick={() => void onRetry(delivery)}>Retry <RefreshCw size={12} /></button>}</div>)}{deliveries.length === 0 && <div className="source-empty">No webhook deliveries yet. Events are sent when matching case, decision, outcome or policy events occur.</div>}</section>
    <div className="integration-docs"><strong>Verify incoming webhook requests</strong><span>Calculate HMAC-SHA256 over the exact raw JSON body using the one-time signing secret. Compare the lowercase hex digest to the value after <code>sha256=</code> in <b>X-TrustChain-Signature</b>; use a constant-time comparison. Events are queued asynchronously, restricted to HTTPS public addresses, and redirects are not followed.</span></div>
  </section>;
}

function PolicyModal({ policy, onClose, onSubmit, busy }: { policy: Policy; onClose: () => void; onSubmit: (form: HTMLFormElement) => void; busy: boolean }) {
  const nextDay = new Date(`${policy.effectiveFrom}T00:00:00`);
  nextDay.setDate(nextDay.getDate() + 1);
  const minDate = localDate(nextDay) > localDate() ? localDate(nextDay) : localDate();
  const [dateValue, setDateValue] = useState(minDate);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><form className="modal-card resolve-modal" onSubmit={(event) => { event.preventDefault(); onSubmit(event.currentTarget); }}><div className="modal-header"><div><span className="modal-icon"><ShieldCheck size={17} /></span><span><strong>Draft {policy.key} v{policy.version + 1}</strong><small>Current approved version v{policy.version} · maximum {money(policy.maxAmount)}</small></span></div><button type="button" className="modal-close" onClick={onClose}><X size={18} /></button></div><div className="modal-body"><label className="field-label">NEW MAXIMUM (₹)<input name="maxAmount" type="number" min="1" max="10000000" step="0.01" defaultValue={policy.maxAmount} required /></label><label className="field-label">EFFECTIVE FROM<input name="effectiveFrom" type="date" min={minDate} value={dateValue} onChange={(event) => setDateValue(event.target.value)} required /></label><label className="duplicate-check"><input type="checkbox" name="requiresInvoice" defaultChecked={policy.requiresInvoice} /><span><strong>Invoice evidence is required</strong><small>Changes the evidence rule in the next policy version.</small></span></label><label className="field-label">CHANGE RATIONALE<textarea name="note" rows={3} minLength={5} maxLength={1000} required placeholder="Explain the business reason for this proposed change." /></label><div className="demo-explainer"><LockKeyhole size={14} /><span>This saves a draft only. Run a what-if simulation, then a different authorized person approves and publishes it.</span></div></div><div className="modal-footer"><button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="button button-primary" disabled={busy}><ShieldCheck size={15} /> {busy ? 'Saving draft…' : 'Save policy draft'}</button></div></form></div>;
}

function TraceStep({ icon, title, time, state }: { icon: React.ReactNode; title: string; time: string; state: string }) { return <div className={`trace-step ${state}`}><span className="trace-icon">{icon}</span><span><strong>{title}</strong><small>{time}</small></span></div>; }

export default App;
