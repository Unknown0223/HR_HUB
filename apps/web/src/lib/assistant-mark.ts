export type AssistantMarkState = 'idle' | 'working' | 'waiting' | 'done' | 'error';

/** Avatar motion follows the assistant lifecycle: failure first, then a needed answer, work, and done. */
export function assistantMarkState(input: {
  pending?: boolean;
  waiting?: boolean;
  failed?: boolean;
  done?: boolean;
}): AssistantMarkState {
  if (input.failed) return 'error';
  if (input.waiting) return 'waiting';
  if (input.pending) return 'working';
  if (input.done) return 'done';
  return 'idle';
}
