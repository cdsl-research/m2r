export interface DiscrepancyState {
  mEwma: number;
  samples: number[];
  sigmaDay: number;
}

export function updateEwma(prev: number | undefined, absError: number, alpha: number): number {
  if (!Number.isFinite(prev)) {
    return absError;
  }
  return alpha * absError + (1 - alpha) * (prev as number);
}

export function updateSamples(samples: number[] | undefined, newValue: number, limit: number): number[] {
  const next = Array.isArray(samples) ? [...samples, newValue] : [newValue];
  if (next.length > limit) {
    next.splice(0, next.length - limit);
  }
  return next;
}

export function computeSigmaDay(samples: number[]): number {
  if (samples.length === 0) {
    return 0.1;
  }
  const mean = samples.reduce((acc, value) => acc + value, 0) / samples.length;
  const variance = samples.reduce((acc, value) => acc + Math.pow(value - mean, 2), 0) / samples.length;
  const sigma = Math.sqrt(variance);
  return Number.isFinite(sigma) && sigma > 0 ? sigma : 0.1;
}

export function ensureFinite(value: number, fallback: number): number {
  return Number.isFinite(value) && !Number.isNaN(value) ? value : fallback;
}
