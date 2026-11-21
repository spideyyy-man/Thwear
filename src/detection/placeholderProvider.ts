import type { DetectionProvider, DetectionResult } from './types';

/**
 * V1 placeholder. The real detection/segmentation model is not trained or integrated yet, so this
 * provider HONESTLY reports MODEL_UNAVAILABLE (surfaced as "NOT FOUND" in the UI) and returns zero
 * detections. It never fabricates a result. Swap for a real provider implementing DetectionProvider.
 */
export class PlaceholderDetectionProvider implements DetectionProvider {
  readonly id = 'placeholder-v1';

  async detect(): Promise<DetectionResult> {
    return {
      status: 'MODEL_UNAVAILABLE',
      detections: [],
      provider: this.id,
      modelVersion: null,
    };
  }
}
