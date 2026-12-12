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

/** Eyes stay forward until the cursor enters the approach radius, then they turn toward it. */
export function assistantEyeLook(input: {
  centerX: number;
  centerY: number;
  pointerX: number;
  pointerY: number;
  radius: number;
}): { x: number; y: number; looking: boolean } {
  const dx = input.pointerX - input.centerX;
  const dy = input.pointerY - input.centerY;
  const dist = Math.hypot(dx, dy);
  if (dist > input.radius || dist === 0) return { x: 0, y: 0, looking: dist === 0 && input.radius > 0 };
  const reach = Math.min(1, dist / Math.max(18, input.radius * 0.35));
  return { x: (dx / dist) * reach, y: (dy / dist) * reach, looking: true };
}

const IDLE_GLANCES = [0.55, -0.48, 0.28, -0.34, 0.62];

/** Idle eyes look left or right and hold. They do not travel up or down. */
export function assistantIdleGlance(step: number): { x: number; y: number } {
  const x = IDLE_GLANCES[((step % IDLE_GLANCES.length) + IDLE_GLANCES.length) % IDLE_GLANCES.length];
  return { x, y: 0 };
}
