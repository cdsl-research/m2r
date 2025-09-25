import axios from "axios";
import dayjs from "dayjs";
import {admin, db} from "./firebase";
import {ensureWeatherConfig, weatherConfig} from "./config";
import {logger} from "firebase-functions";

export interface ForecastSnapshot {
  forecastC: number;
  forecastTime: admin.firestore.Timestamp;
  fetchedAt: admin.firestore.FieldValue;
  provider: string;
  raw: unknown;
}

export async function fetchAndStoreForecast(): Promise<{forecastC: number; forecastTime: string;}> {
  ensureWeatherConfig();
  if (!weatherConfig.apiKey || !Number.isFinite(weatherConfig.lat) || !Number.isFinite(weatherConfig.lon)) {
    throw new Error("Missing weather configuration (apikey/lat/lon)");
  }

  const response = await axios.get("https://api.openweathermap.org/data/2.5/forecast", {
    params: {
      lat: weatherConfig.lat,
      lon: weatherConfig.lon,
      units: weatherConfig.units,
      cnt: 2,
      appid: weatherConfig.apiKey,
    },
    timeout: 10_000,
  });

  const firstEntry = response.data?.list?.[0];
  if (!firstEntry) {
    logger.warn("OpenWeatherMap response had no forecast entries", response.data);
    throw new Error("Forecast API returned no entries");
  }

  const forecastTemp: number = firstEntry.main?.temp;
  const forecastTime = dayjs.unix(firstEntry.dt).toDate();

  const snapshot: ForecastSnapshot = {
    forecastC: forecastTemp,
    forecastTime: admin.firestore.Timestamp.fromDate(forecastTime),
    fetchedAt: admin.firestore.FieldValue.serverTimestamp(),
    provider: "openweathermap",
    raw: firstEntry,
  };

  await db.collection("forecastSnapshots").doc("latest").set(snapshot, {merge: true});

  return {
    forecastC: forecastTemp,
    forecastTime: forecastTime.toISOString(),
  };
}

export interface LatestForecast {
  forecastC: number | null;
  forecastTime?: admin.firestore.Timestamp;
}

export async function getLatestForecast(): Promise<LatestForecast> {
  const snap = await db.collection("forecastSnapshots").doc("latest").get();
  if (!snap.exists) {
    return {forecastC: null};
  }
  const data = snap.data() as ForecastSnapshot;
  return {forecastC: data.forecastC ?? null, forecastTime: data.forecastTime};
}
