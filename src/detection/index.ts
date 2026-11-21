import type { DetectionProvider } from './types';
import { PlaceholderDetectionProvider } from './placeholderProvider';

export * from './types';
export { PlaceholderDetectionProvider } from './placeholderProvider';

/**
 * Single place that chooses the active provider. Today: placeholder. Later: return the real model
 * provider here (or select by a preference / remote flag) with no changes required elsewhere.
 */
let active: DetectionProvider = new PlaceholderDetectionProvider();

export function getDetectionProvider(): DetectionProvider {
  return active;
}

export function setDetectionProvider(provider: DetectionProvider): void {
  active = provider;
}
