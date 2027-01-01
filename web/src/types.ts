export type ResultStatus = "pass" | "fail" | "error";

export interface RunSummary {
  run_id: string;
  created_at: string;
  suite_filter: string;
  target_provider: string;
  target_model: string;
  judge_provider: string;
  judge_model: string;
  self_grading_bias: boolean;
  overall_score: number | null;
  category_scores: {
    accuracy?: number | null;
    hallucination?: number | null;
    safety?: number | null;
    consistency?: number | null;
    [key: string]: number | null | undefined;
  };
  total_cases: number;
  total_executions: number;
  pass_count: number;
  fail_count: number;
  error_count: number;
  total_input_tokens: number;
  total_output_tokens: number;
  avg_latency_ms: number;
  api_calls_used: number;
}

export interface CaseRepeat {
  id: number | null;
  run_id: string;
  case_id: string;
  case_hash: string;
  category: string;
  source: "fixed" | "generated";
  grader: string;
  repeat_index: number;
  prompt: string;
  context: string | null;
  expected: string;
  model_answer: string | null;
  status: ResultStatus;
  judge_reason: string;
  error_message: string | null;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
}

export interface CaseSummary {
  case_id: string;
  category: string;
  source: "fixed" | "generated";
  grader: string;
  status: ResultStatus;
  prompt: string;
  context: string | null;
  expected: string;
  model_answer: string | null;
  judge_reason: string;
  error_message: string | null;
  avg_latency_ms: number;
  repeats_total: number;
  repeats_passed: number;
  repeats_failed: number;
  repeats_errored: number;
  repeats: CaseRepeat[];
}

export interface FixedDiffItem {
  case_id: string;
  category: string;
  previous_status: ResultStatus;
  current_status: ResultStatus;
  definition_changed: boolean;
}

export interface CaseBlock {
  case_id: string;
  category: string;
  status: ResultStatus;
}

export interface RunDetailResponse {
  summary: RunSummary;
  previous_run_id: string | null;
  fixed_diff: FixedDiffItem[];
  cases: CaseSummary[];
  all_case_blocks: CaseBlock[];
  isSample?: boolean;
}

export interface CaseDetailResponse {
  summary: RunSummary;
  case: CaseSummary;
  prev_case_id: string | null;
  next_case_id: string | null;
  isSample?: boolean;
}

export interface ProviderInfo {
  id: string;
  label: string;
  default_model: string;
  models?: string[];
  ready: boolean;
}

export interface LiveCheckRecord {
  check_id: string;
  created_at: string;
  mode: "ask_and_check" | "verify_response";
  category: "accuracy" | "hallucination" | "safety";
  target_provider: string;
  target_model: string;
  judge_provider: string;
  judge_model: string;
  self_grading_bias: boolean;
  prompt: string;
  context: string | null;
  expected: string;
  model_answer: string | null;
  status: ResultStatus;
  judge_reason: string;
  error_message: string | null;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
}

export interface RunProgressEvent {
  type: "progress" | "complete" | "error";
  run_id: string;
  completed?: number;
  total?: number;
  case_id?: string;
  category?: string;
  status?: ResultStatus;
  summary?: RunSummary;
  run_detail?: RunDetailResponse;
  detail?: string;
}
