import cors from "cors";
import dayjs from "dayjs";
import express, {Request, Response} from "express";
import {logger, setGlobalOptions} from "firebase-functions";
import {onRequest} from "firebase-functions/https";
import {admin, db} from "./firebase";
import {controlConfig, RateLevel} from "./config";
import {computeSigmaDay, updateEwma, updateSamples} from "./discrepancy";
import {decideRate} from "./rateController";
import {fetchAndStoreForecast, getLatestForecast} from "./forecastService";

setGlobalOptions({region: "asia-northeast1", maxInstances: 10, memory: "256MiB"});

const app = express();
app.use(cors({origin: true}));
app.use(express.json());

const RATE_VALUES: RateLevel[] = ["LOW", "MEDIUM", "HIGH"];

function isRateLevel(value: unknown): value is RateLevel {
  return typeof value === "string" && RATE_VALUES.includes(value as RateLevel);
}

app.get("/health", async (_req: Request, res: Response) => {
  const forecast = await getLatestForecast();
  res.status(200).json({
    status: "ok",
    forecastC: forecast.forecastC,
    forecastTime: forecast.forecastTime?.toDate().toISOString?.(),
    region: "asia-northeast1",
  });
});

app.post("/v1/forecast/refresh", async (_req: Request, res: Response) => {
  try {
    const result = await fetchAndStoreForecast();
    res.status(200).json({status: "updated", ...result});
  } catch (error) {
    logger.error("Failed to refresh forecast", error);
    res.status(500).json({status: "error", message: (error as Error).message});
  }
});

app.post("/v1/measurements", async (req: Request, res: Response) => {
  const nodeId: string | undefined = req.body.nodeId ?? req.body.node_id;
  const observedRaw = req.body.observed_c ?? req.body.temperature;
  if (!nodeId || observedRaw === undefined) {
    res.status(400).json({error: "nodeId and observed_c are required"});
    return;
  }
  const observedC = Number(observedRaw);
  if (!Number.isFinite(observedC)) {
    res.status(400).json({error: "observed_c must be numeric"});
    return;
  }

  const measurementTs = req.body.ts ?? req.body.timestamp;
  const measuredAt = measurementTs ? dayjs(measurementTs).toDate() : new Date();
  const batteryV = req.body.battery_v ? Number(req.body.battery_v) : undefined;

  let forecastC = req.body.forecast_c !== undefined ? Number(req.body.forecast_c) : undefined;
  if (forecastC !== undefined && !Number.isFinite(forecastC)) {
    forecastC = undefined;
  }
  if (forecastC === undefined) {
    const latest = await getLatestForecast();
    if (latest.forecastC !== null) {
      forecastC = latest.forecastC;
    }
  }

  const controlRef = db.collection("controlStates").doc(nodeId);
  const existingSnap = await controlRef.get();
  const safetyFloor = controlConfig.safetyFloor;
  const existingTarget = existingSnap.data()?.targetRate;
  let previousRate: RateLevel = safetyFloor;
  if (isRateLevel(existingTarget)) {
    previousRate = existingTarget as RateLevel;
  }

  if (forecastC === undefined || !Number.isFinite(forecastC)) {
    const fallbackRate: RateLevel = previousRate ?? "MEDIUM";
    await controlRef.set({
      nodeId,
      targetRate: fallbackRate,
      lastUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
      mode: "FALLBACK",
      reason: "forecast-missing",
    }, {merge: true});

    res.status(202).json({
      nodeId,
      mode: "FALLBACK",
      targetRate: fallbackRate,
      message: "Forecast not available. Holding previous rate.",
    });
    return;
  }

  const absError = Math.abs(forecastC - observedC);
  const stateData = existingSnap.exists ? existingSnap.data() : {};
  const previousSamples: number[] = Array.isArray(stateData?.samples) ? stateData.samples as number[] : [];
  const updatedSamples = updateSamples(previousSamples, observedC, controlConfig.sampleLimit);
  const sigmaDay = computeSigmaDay(updatedSamples);
  const prevMEwma = typeof stateData?.mEwma === "number" ? stateData.mEwma as number : undefined;
  const mEwma = updateEwma(prevMEwma, absError, controlConfig.alpha);
  const r = mEwma / Math.max(sigmaDay, 0.1);
  const sErr = Math.exp(-r);

  const decision = decideRate(sErr, previousRate, safetyFloor);

  const responsePayload = {
    nodeId,
    measuredAt: measuredAt.toISOString(),
    forecastC,
    observedC,
    absError,
    sigmaDay,
    mEwma,
    sErr,
    targetRate: decision.targetRate,
    previousRate: decision.previousRate,
    safetyFloor,
    reason: decision.reason,
  };

  await controlRef.set({
    nodeId,
    targetRate: decision.targetRate,
    previousRate: decision.previousRate,
    mEwma,
    sigmaDay,
    samples: updatedSamples,
    sErr,
    lastObservedC: observedC,
    lastForecastC: forecastC,
    lastUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
    reason: decision.reason,
  }, {merge: true});

  await db.collection("measurements").add({
    nodeId,
    observedC,
    forecastC,
    absError,
    batteryV,
    sErr,
    targetRate: decision.targetRate,
    recordedAt: admin.firestore.Timestamp.fromDate(measuredAt),
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  await db.collection("scoreLogs").add({
    nodeId,
    mEwma,
    sigmaDay,
    sErr,
    targetRate: decision.targetRate,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  res.status(200).json(responsePayload);
});

app.get("/v1/control/current", async (req: Request, res: Response) => {
  const nodeId = req.query.nodeId?.toString();
  if (!nodeId) {
    res.status(400).json({error: "nodeId query parameter is required"});
    return;
  }
  const snap = await db.collection("controlStates").doc(nodeId).get();
  if (!snap.exists) {
    res.status(404).json({error: "control state not found"});
    return;
  }
  res.status(200).json({nodeId, ...snap.data()});
});

export const api = onRequest(app);
