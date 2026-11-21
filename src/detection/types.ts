/**
 * Replaceable garment-detection boundary. The UI and ingestion pipeline depend ONLY on this interface,
 * so a real trained model can be dropped in later without touching screens or ingestion logic.
 */
export type DetectionStatus = 'MODEL_UNAVAILABLE' | 'NO_GARMENT_DETECTED' | 'DETECTION_COMPLETED';

export interface GarmentDetection {
  classId: number;
  className: string;
  confidence: number;
  bbox?: [number, number, number, number];
  maskPath?: string;
  attributes?: Record<string, string>;
}

export interface DetectionInput {
  imagePath: string;
  width?: number;
  height?: number;
}

export interface DetectionResult {
  status: DetectionStatus;
  detections: GarmentDetection[];
  provider: string;
  modelVersion: string | null;
}

export interface DetectionProvider {
  readonly id: string;
  detect(input: DetectionInput): Promise<DetectionResult>;
}

/** Internal status -> user-facing label. V1 placeholder shows NOT FOUND for MODEL_UNAVAILABLE. */
export function uiLabelForStatus(status: DetectionStatus): string {
  switch (status) {
    case 'MODEL_UNAVAILABLE':
      return 'NOT FOUND';
    case 'NO_GARMENT_DETECTED':
      return 'No garment detected';
    case 'DETECTION_COMPLETED':
      return 'Detected';
  }
}
