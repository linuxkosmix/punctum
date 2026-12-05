/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
const forecasts = new Map();

async function request(fetcher, url) {
  const response = await fetcher(url.href, { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" });
  if (!response.ok) { throw new Error("Сервис погоды недоступен. Попробуйте позже."); }
  return response.json();
}

export async function findCities(name, fetcher) {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.search = new URLSearchParams({ name, count: "5", language: "ru", format: "json" });
  const data = await request(fetcher, url);
  return (Array.isArray(data.results) ? data.results : []).filter(city =>
    typeof city?.name === "string" && city.name.trim() && Number.isFinite(city.latitude) && Math.abs(city.latitude) <= 90 && Number.isFinite(city.longitude) && Math.abs(city.longitude) <= 180
  ).map(city => ({ name: [city.name, city.admin1, city.country].filter(value => typeof value === "string" && value).join(", ").slice(0, 120), latitude: city.latitude, longitude: city.longitude }));
}

export async function getWeather(location, fetcher, now = Date.now()) {
  const key = `${location.latitude},${location.longitude}`;
  const cached = forecasts.get(key);
  if (cached?.expires > now) { return cached.promise; }
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({ latitude: location.latitude, longitude: location.longitude, current: "temperature_2m,weather_code,is_day", daily: "temperature_2m_max,temperature_2m_min", timezone: "auto", forecast_days: "1" });
  const promise = request(fetcher, url).then(data => {
    const temperature = data.current?.temperature_2m;
    const high = data.daily?.temperature_2m_max?.[0];
    const low = data.daily?.temperature_2m_min?.[0];
    if (![temperature, high, low].every(Number.isFinite)) { throw new Error("Не удалось получить прогноз. Попробуйте позже."); }
    const code = data.current.weather_code;
    const icon = code === 0 ? (data.current.is_day ? "☀" : "☾") : code <= 3 ? "☁" : code <= 48 ? "≋" : code >= 95 ? "ϟ" : (code >= 71 && code <= 77) || code === 85 || code === 86 ? "❄" : "☂";
    return { temperature: Math.round(temperature), high: Math.round(high), low: Math.round(low), icon };
  });
  if (forecasts.size >= 16) { forecasts.delete(forecasts.keys().next().value); }
  forecasts.set(key, { promise, expires: now + 15 * 60 * 1000 });
  try { return await promise; }
  catch (error) { if (forecasts.get(key)?.promise === promise) { forecasts.delete(key); } throw error; }
}
