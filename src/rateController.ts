import {controlConfig, RateLevel} from "./config";

export interface RateDecision {
  targetRate: RateLevel;
  previousRate: RateLevel;
  reason: string;
}

const rateOrder: RateLevel[] = ["LOW", "MEDIUM", "HIGH"];

function rateToIndex(rate: RateLevel): number {
  return rateOrder.indexOf(rate);
}

function clampToSafetyFloor(rate: RateLevel, safetyFloor: RateLevel): RateLevel {
  const targetIndex = rateToIndex(rate);
  const floorIndex = rateToIndex(safetyFloor);
  return rateOrder[Math.max(targetIndex, floorIndex)] ?? safetyFloor;
}

export function decideRate(
  sErr: number,
  previousRate: RateLevel,
  safetyFloor: RateLevel,
): RateDecision {
  const {thresholds} = controlConfig;
  let candidate: RateLevel;
  if (sErr < thresholds.escalateHigh) {
    candidate = "HIGH";
  } else if (sErr < thresholds.escalateMedium) {
    candidate = "MEDIUM";
  } else {
    candidate = "LOW";
  }

  // Apply hysteresis for downgrades
  if (previousRate === "HIGH" && sErr > thresholds.demoteFromHigh) {
    candidate = "MEDIUM";
  }
  if (previousRate === "MEDIUM" && sErr >= thresholds.demoteFromMedium) {
    candidate = "LOW";
  }

  const targetRate = clampToSafetyFloor(candidate, safetyFloor);
  let reason = "baseline-threshold";
  if (targetRate !== candidate) {
    reason = "safety-floor";
  } else if (targetRate !== previousRate) {
    reason = targetRate === "HIGH" ? "escalate" : "de-escalate";
  } else {
    reason = "hold";
  }

  return {
    targetRate,
    previousRate,
    reason,
  };
}
