export type AssignmentListStatus =
  | 'waiting'
  | 'in_progress'
  | 'review'
  | 'passed'
  | 'failed'
  | 'expired';

export function assignmentListStatus(input: {
  attemptStatus?: 'in_progress' | 'pending_review' | 'finished' | null;
  passed?: boolean;
  deadline?: Date | string | null;
  now?: Date;
}): AssignmentListStatus {
  if (input.attemptStatus === 'in_progress') return 'in_progress';
  if (input.attemptStatus === 'pending_review') return 'review';
  if (input.attemptStatus === 'finished') return input.passed ? 'passed' : 'failed';
  if (input.deadline) {
    const deadline = input.deadline instanceof Date ? input.deadline : new Date(input.deadline);
    if (!Number.isNaN(deadline.getTime()) && deadline.getTime() < (input.now ?? new Date()).getTime()) {
      return 'expired';
    }
  }
  return 'waiting';
}
