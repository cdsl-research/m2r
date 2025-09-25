import {logger} from "firebase-functions";
import functions = require("firebase-functions");

export type RateLevel = "LOW" | "MEDIUM" | "HIGH";

const config = functions.config();

function parseNumber(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const weatherConfig = {
  apiKey: config.weather?.apikey ?? "",
  lat: parseNumber(config.weather?.lat, NaN),
  lon: parseNumber(config.weather?.lon, NaN),
  units: config.weather?.units ?? "metric",
};

export const controlConfig = {
  alpha: parseNumber(config.control?.alpha, 0.3),
  sampleLimit: Math.max(1, Math.floor(parseNumber(config.control?.sample_limit, 48))),
  safetyFloor: (config.control?.safety_floor ?? "LOW").toUpperCase() as RateLevel,
  thresholds: {
    escalateHigh: parseNumber(config.control?.escalate_high, 0.45),
    escalateMedium: parseNumber(config.control?.escalate_medium, 0.7),
    demoteFromHigh: parseNumber(config.control?.demote_from_high, 0.55),
    demoteFromMedium: parseNumber(config.control?.demote_from_medium, 0.8),
  },
};

export function ensureWeatherConfig(): void {
  if (!weatherConfig.apiKey) {
    logger.warn("weather.apikey is not set in functions config");
  }
  if (!Number.isFinite(weatherConfig.lat) || !Number.isFinite(weatherConfig.lon)) {
    logger.warn("weather.lat / weather.lon are not configured. Forecast refresh will fail without them.");
  }
}
