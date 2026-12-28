/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type TaskProgressStatus = 'UNSTARTED' | 'LEARNING' | 'MASTERED' | 'PAUSED';
export type PracticeMode = 'PLANNED' | 'FREE';
export type HeatmapLevel = 0 | 1 | 2 | 3;

export interface TaskProgressRow {
  id: string;
  account_id: string;
  task_group_id: string;
  task_id: string;
  current_step_order: number;
  status: TaskProgressStatus;
  completed_review_rounds: number;
  next_due_date: string | null;
  first_failed_date: string | null;
  deferred_to_tail_date: string | null;
  deferred_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface DailyStudyStatRow {
  id: string;
  account_id: string;
  study_date: string;
  effective_study_sec: number;
  recent_heartbeat_batches: string[];
  attempt_count: number;
  planned_completed_count: number;
  planned_review_completed_count: number;
  planned_new_completed_count: number;
  extra_review_slots: number;
  extra_new_slots: number;
  all_planned_cleared: boolean;
  heatmap_level: HeatmapLevel;
  updated_at: Date;
}
