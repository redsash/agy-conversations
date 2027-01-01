export type ConversationStatus =
  | 'running'
  | 'active'
  | 'waiting'
  | 'paused'
  | 'experiment'
  | 'blocked'
  | 'done'
  | 'archived';

export type EdgeKind = 'handoff' | 'branch' | 'relates' | 'blocks' | 'spawned' | 'supersedes';

export type Priority = 'high' | 'normal' | 'low';

export interface NodePoint {
  x: number;
  y: number;
}

export interface NextItem {
  id: string;
  text: string;
  done: boolean;
  created_at?: string;
  completed_at?: string | null;
}

export interface DigestData {
  source_mtime: number;
  step_count: number;
  generated_at: string;
  model: string;
  one_liner: string;
  what_was_done: string[];
  whats_remaining: string[];
  suggested_next: string[];
  suggested_status: string;
  handoff_context: string;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: EdgeKind;
  label: string;
  source: 'manual' | 'native' | 'auto-ref' | 'auto-mention' | 'eng-log';
  created_at?: string;
}

export type EngLogStatus = 'logged' | 'queued' | 'failed' | 'appended' | 'skipped' | 'unlogged';

export interface EngLogBeliefRevision {
  assumed?: string;
  contradicted_by?: string;
  revised_model?: string;
}

export interface EngLogDeadEnd {
  hypothesis?: string;
  error_signature?: string;
  why_failed?: string;
}

export interface EngLogRuleCandidate {
  scope?: string;
  rule?: string;
  rationale?: string;
  globs?: string[];
}

export interface EngLogInfo {
  status: EngLogStatus;
  entry_id: string | null;
  entry_path: string | null;
  title: string | null;
  created_at: string | null;
  session_shape: string | null;
  outcome: string | null;
  confidence: string | null;
  shelf_life: string | null;
  superseded_by: string | null;
  friction: number | null;
  value: number | null;
  agent_impact: string | null;
  agent_failure_modes: string[];
  belief_revisions: EngLogBeliefRevision[];
  dead_ends: EngLogDeadEnd[];
  rule_candidates: EngLogRuleCandidate[];
  graduated_rules: EngLogRuleCandidate[];
  open_threads: string[];
  pending: {
    stub_file: string;
    updated_at: string | null;
    retry_count: number;
    last_error: string;
  } | null;
  processed: {
    status: string;
    detail: string;
    processed_at: string | null;
  } | null;
}

export interface EngLogThreadEntry {
  entry_id: string;
  entry_title: string;
  project_name: string;
  conversation_id: string;
  short_id: string;
  created_at: string;
  age_days: number;
  stale: boolean;
  text: string;
}

export interface DistillResponse {
  detail: ConversationDetail;
  distill: {
    status: string;
    logged?: Array<{ entry_id?: string; title?: string }>;
    appended?: Array<{ target_id?: string }>;
    skipped?: Array<{ id?: string; reason?: string }>;
    failed?: Array<{ id?: string; error?: string }>;
    [key: string]: unknown;
  };
}

export interface ConversationSummary {
  id: string;
  short_id: string;
  title: string;
  origins: string[];
  project_name: string;
  workspace_path: string;
  workspace_display: string;
  workspace_exists: boolean;
  git_branch: string;
  pinned: boolean;
  starred: boolean;
  archived: boolean;
  status: ConversationStatus;
  status_source: string;
  priority: Priority;
  tags: string[];
  summary: string;
  notes: string;
  next: NextItem[];
  open_next_count: number;
  last_modified_ts: number;
  last_modified_iso: string;
  age: string;
  step_count: number;
  user_turns: number;
  model_turns: number;
  tool_calls: number;
  input_tokens: number;
  cache_read_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cache_hit_pct: number;
  est_cost_usd: number;
  cache_saved_usd: number;
  unpriced_models: string[];
  models_used: Record<string, number>;
  last_model: string;
  last_context_tokens: number;
  context_pressure: 'low' | 'medium' | 'high';
  disk_bytes: number;
  artifacts: string[];
  is_empty: boolean;
  digest: DigestData | null;
  digest_state: 'fresh' | 'stale' | 'none';
  heuristic_done: string[];
  heuristic_remaining: string[];
  eng_log: EngLogInfo | null;
  in_degree: number;
  out_degree: number;
}

export interface TurnItem {
  role: 'user' | 'assistant';
  created_at: string;
  text: string;
}

export interface ConversationDetail extends ConversationSummary {
  first_user_prompt: string;
  last_user_prompt: string;
  last_assistant_reply: string;
  recent_turns: TurnItem[];
  incoming: GraphEdge[];
  outgoing: GraphEdge[];
  resume_command: string;
}

export interface NextQueueEntry {
  conversation_id: string;
  short_id: string;
  conversation_title: string;
  project_name: string;
  status: ConversationStatus;
  item: NextItem;
  suggested: boolean;
}

export interface ModelRates {
  input: number;
  cached: number;
  output: number;
}

export interface OverviewStats {
  total_conversations: number;
  all_conversations: number;
  running: number;
  waiting: number;
  open_next: number;
  total_cost_usd: number;
  total_tokens: number;
  total_disk_bytes: number;
  linked_conversations: number;
  total_edges: number;
  stale_digests: number;
  eng_log_available: boolean;
  eng_log_logged: number;
  eng_log_queued: number;
  eng_log_failed: number;
  eng_log_open_threads: number;
}

export interface OverviewResponse {
  generated_at: string;
  rates_source: string;
  pricing: Record<string, ModelRates>;
  projects: string[];
  models: string[];
  stats: OverviewStats;
  conversations: ConversationSummary[];
  edges: GraphEdge[];
  graph_layout: Record<string, NodePoint>;
  next_queue: NextQueueEntry[];
  eng_log_threads: EngLogThreadEntry[];
}

export interface SearchResult {
  conversation: ConversationSummary;
  score: number;
  snippets: string[];
  sources: string[];
}

export interface HandoffResponse {
  parent_id: string;
  kind: 'handoff' | 'branch';
  target_dir: string;
  model: string | null;
  brief: string;
  command: string;
}
