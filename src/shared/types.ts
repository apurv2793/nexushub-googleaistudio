export type ThinkingLevelName = 'minimal' | 'low' | 'medium' | 'high';

export type GeminiModelId = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';

export type SeatMode = 'live' | 'manual';

export interface AISeat {
  id: string;
  name: string;
  shortLabel: string;
  color: string;
  roleStyle: string;
  systemPrompt: string;
  model: GeminiModelId;
  thinkingLevel: ThinkingLevelName;
  mode: SeatMode;
  laneId: string;
  enabled: boolean;
  fallbackSeatId: string | null;
  promoted: boolean;
  previousModel?: GeminiModelId | null;
  previousThinkingLevel?: ThinkingLevelName | null;
  lastExamScore: number | null;
  lastExamAt: string | null;
  updatedAt: string;
}

export type BlockKind =
  | 'ask'
  | 'askMany'
  | 'round'
  | 'check'
  | 'pause'
  | 'tally'
  | 'verdict';

export type SeesScope =
  | 'question'
  | 'last'
  | 'others-last'
  | 'all'
  | 'tally'
  | 'objections';

export type WhoSelector = 'all' | 'first' | 'drafters' | 'drafter' | 'others';

export interface RecipeField {
  name: string;
  label: string;
  placeholder?: string;
}

export interface RecipeBlock {
  id: string;
  kind: BlockKind;
  title: string;
  who?: WhoSelector[];
  sees?: SeesScope[];
  task?: string;
  ending?: 'ready' | 'sign' | 'vote';
  rule?: 'ready' | 'sign' | 'owner';
  of?: string;
  back?: string;
  max?: number;
  by?: 'owner' | 'judge' | 'vote' | 'accept';
  when?: 'objections';
  wordLimit?: number;
  drafts?: {
    threshold: number;
    min: number;
    max: number;
  };
}

export interface RecipeVersionSnapshot {
  version: number;
  savedAt: string;
  note: string;
  blocks: RecipeBlock[];
}

export interface Recipe {
  id: string;
  name: string;
  version: number;
  builtIn: boolean;
  blurb: string;
  fields: RecipeField[];
  blocks: RecipeBlock[];
  versionHistory: RecipeVersionSnapshot[];
  runsCount: number;
  avgRating: number | null;
  createdAt: string;
  updatedAt: string;
}

export type RunStatus =
  | 'queued'
  | 'running'
  | 'needs_you'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'stopped';

export interface ContextAttachment {
  id: string;
  kind: 'note' | 'file' | 'run' | 'project';
  label: string;
  content: string;
}

export interface TurnRecord {
  id: string;
  runId: string;
  stepIndex: number;
  stepKey: string;
  blockId: string;
  round: number;
  seatId: string;
  seatName: string;
  model: string;
  thinkingLevel: string;
  mode: SeatMode;
  promptPreview: string;
  output: string;
  status: 'pending' | 'streaming' | 'awaiting_manual' | 'done' | 'error';
  readySignal?: 'READY' | 'NOT YET' | null;
  acceptedPoints?: string[];
  voteTargetSeatId?: string | null;
  amendmentText?: string | null;
  signDecision?: 'yes' | 'objection' | 'no' | null;
  signObjection?: string | null;
  durationMs: number | null;
  tokenEstimate: number | null;
  error?: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface StepExecution {
  stepIndex: number;
  stepKey: string;
  blockId: string;
  blockKind: BlockKind;
  title: string;
  round: number;
  status: 'pending' | 'running' | 'waiting_human' | 'done' | 'skipped' | 'error';
  summary?: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface TreatyPoint {
  id: string;
  text: string;
  acceptedBy: string[];
  proposedBy?: string;
  keptInWinner?: boolean;
}

export interface TreatyAmendment {
  seatId: string;
  seatName: string;
  amendment: string;
  reason: string;
  decision?: 'ACCEPT' | 'REJECT' | null;
  drafterReason?: string | null;
}

export interface TreatyState {
  standoffRounds: number;
  ceasefireReached: boolean;
  ceasefireForced: boolean;
  acceptedPoints: TreatyPoint[];
  drafterSeatIds: string[];
  votes: Record<string, string>; // voterSeatId -> draftSeatId
  tieDraftSeatIds: string[];
  winningDrafterSeatId: string | null;
  winningDraftText: string | null;
  amendments: TreatyAmendment[];
  revisedTreatyText: string | null;
  signatures: Record<string, { sign: 'yes' | 'objection' | 'no'; objection: string }>;
  finalTreatyText: string | null;
}

export interface HumanGate {
  kind: 'verdict' | 'pause' | 'tie_vote' | 'accept_treaty' | 'manual_turn';
  stepKey: string;
  prompt: string;
  seatId?: string;
  turnId?: string;
  options?: Array<{ id: string; label: string }>;
}

export type TaskPriority = 'High' | 'Medium' | 'Low';

export interface RunRecord {
  id: string;
  title: string;
  projectId: string | null;
  planCardId: string | null;
  recipeId: string;
  recipeName: string;
  recipeVersion: number;
  question: string;
  fieldValues: Record<string, string>;
  contextItems: ContextAttachment[];
  seatIds: string[];
  promptOverrides: Record<string, string>;
  status: RunStatus;
  priority?: TaskPriority;
  currentStepIndex: number;
  currentRound: number;
  steps: StepExecution[];
  turns: TurnRecord[];
  treatyState: TreatyState | null;
  humanGate: HumanGate | null;
  verdictText: string | null;
  verdictWinnerSeatId: string | null;
  ownerNotes: Array<{ stepKey: string; note: string; at: string }>;
  rating: number | null;
  kept: boolean;
  archived: boolean;
  deletedAt: string | null;
  parentRunId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export type PlannedThreadState = 'planned' | 'ready' | 'running' | 'finished';

export interface PlannedThread {
  id: string;
  name: string;
  goal: string;
  recipeId: string;
  seatIds: string[];
  dependsOn: string[];
  runId: string | null;
  finished: boolean;
}

export interface ProjectNote {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  productId: string | null;
  goal: string;
  definitionOfDone: string;
  deadline: string;
  brief: string;
  defaultRecipeId: string;
  defaultSeatIds: string[];
  notes: ProjectNote[];
  plannedThreads: PlannedThread[];
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type MemoryCategory = 'Project' | 'Tool' | 'Research' | 'Architecture' | 'Security';

export interface MemoryLesson {
  id: string;
  sourceRunId: string | null;
  sourceRunTitle: string | null;
  category: MemoryCategory;
  title: string;
  insight: string;
  tags: string[];
  status: 'draft' | 'kept' | 'dismissed';
  createdAt: string;
  updatedAt: string;
}

export interface ProductUseCase {
  id: string;
  key: string;
  label: string;
  description: string;
  stage: 'planned' | 'trial' | 'live';
  primarySeatId: string;
  fallbackSeatId: string | null;
  recipeId: string;
  pipelineSteps: string[];
  dataRule: string;
}

export interface ContractTestCase {
  id: string;
  name: string;
  prompt: string;
  passCriterion: string;
  lastPassed: boolean | null;
  lastScore: number | null;
  lastReason: string | null;
  lastRunAt: string | null;
}

export interface PublishedApi {
  id: string;
  productId: string;
  useCaseId: string | null;
  slug: string;
  name: string;
  recipeId: string;
  seatIds: string[];
  keyPrefix: string | null;
  hasKey: boolean;
  paused: boolean;
  rateLimitPerMin: number;
  maxConcurrent: number;
  activeRequests: number;
  totalCalls: number;
  contractTests: ContractTestCase[];
  createdAt: string;
  updatedAt: string;
}

export interface ApiRequestLog {
  id: string;
  apiId: string;
  slug: string;
  endpoint: string;
  dryRun: boolean;
  status: 'running' | 'completed' | 'failed';
  promptPreview: string;
  responsePreview: string;
  durationMs: number | null;
  createdAt: string;
}

export interface ProductRecord {
  id: string;
  name: string;
  color: string;
  what: string;
  locked: boolean;
  hideAnswers: boolean;
  paused: boolean;
  custom: boolean;
  rules: string[];
  useCases: ProductUseCase[];
  createdAt: string;
  updatedAt: string;
}

export interface ExamCase {
  id: string;
  prompt: string;
  rubric: string;
}

export interface ExamSuite {
  id: string;
  productId: string;
  name: string;
  description: string;
  passThreshold: number;
  cases: ExamCase[];
}

export interface ExamCaseResult {
  caseId: string;
  prompt: string;
  answer: string;
  score: number;
  passed: boolean;
  rationale: string;
  durationMs: number;
}

export interface ExamRun {
  id: string;
  suiteId: string;
  suiteName: string;
  seatId: string;
  seatName: string;
  model: GeminiModelId;
  thinkingLevel: ThinkingLevelName;
  status: 'running' | 'completed' | 'failed';
  averageScore: number | null;
  passed: boolean | null;
  results: ExamCaseResult[];
  promoted: boolean;
  error?: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ToolbeltScout {
  id: string;
  name: string;
  topic: string;
  cadence: 'manual' | 'daily' | 'weekly';
  trustedSources: string[];
  guardrail: string;
  seatId: string;
  lastRunAt: string | null;
  createdAt: string;
}

export interface InboxItem {
  id: string;
  scoutId: string | null;
  scoutName: string;
  title: string;
  summary: string;
  keyTakeaways: string[];
  status: 'unread' | 'promoted' | 'dismissed';
  createdAt: string;
}

export interface CreatorTemplate {
  id: string;
  name: string;
  category: 'system-prompt' | 'rubric' | 'checklist' | 'persona';
  description: string;
  content: string;
  updatedAt: string;
}

export interface MachineLane {
  id: string;
  name: string;
  kind: 'cloud-gemini' | 'local-node';
  location: string;
  status: 'online' | 'quiet' | 'unconnected';
  maxConcurrent: number;
  memoryFloorGb: number | null;
  measuredTempC: number | null;
  measuredVramGb: number | null;
  quietHours: string;
  notes: string;
}

export interface QueueItem {
  id: string;
  runId: string;
  runTitle: string;
  laneId: string;
  seatName: string;
  stepTitle: string;
  priority: number;
  priorityLevel?: TaskPriority;
  status: 'queued' | 'running' | 'paused';
  enqueuedAt: string;
}

export type OrchestrationTaskStatus = 'Queued' | 'Processing' | 'Completed' | 'Failed';

export interface OrchestrationTask {
  id: string;
  runId: string;
  queueId: string | null;
  title: string;
  recipeName: string;
  laneId: string;
  seatSummary: string;
  currentStepTitle: string;
  completedSteps: number;
  totalSteps: number;
  progressPct: number;
  status: OrchestrationTaskStatus;
  rawRunStatus: RunStatus;
  priority: number;
  priorityLevel: TaskPriority;
  updatedAt: string;
}

export interface ThroughputBucket {
  bucketStart: string;
  label: string;
  completed: number;
  failed: number;
}

export interface ThroughputSummary {
  buckets: ThroughputBucket[];
  totalCompleted: number;
  totalFailed: number;
  successRatePct: number | null;
}

export interface BulkOperationResult {
  action: 'pause' | 'resume' | 'cancel';
  updatedIds: string[];
  skippedIds: string[];
  undoToken: string | null;
}

export interface NeedsYouItem {
  id: string;
  kind: 'run_gate' | 'exam_promote' | 'missing_key' | 'inbox_unread' | 'run_failed';
  severity: 'blocking' | 'attention';
  title: string;
  subtitle: string;
  sourceLabel: string;
  targetView: string;
  targetId?: string;
  createdAt: string;
}

export interface WorkspaceSettings {
  theme: 'dark' | 'light';
  density: 'comfortable' | 'compact';
  reducedMotion: boolean;
  defaultRecipeId: string;
  defaultSeatIds: string[];
  autoExtractLessons: boolean;
  quietHoursEnabled: boolean;
  quietHoursWindow: string;
  enforceHonestyContract: boolean;
}
