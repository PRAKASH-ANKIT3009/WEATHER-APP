import WeatherCache from './models/WeatherCache.js';

const CACHE_MS = 3 * 60 * 60 * 1000;
const STALE_MS = 36 * 60 * 60 * 1000;
let openMeteoCooldownUntil = 0;

function cacheKey(latitude, longitude, units, timezone) {
  return `forecast:${latitude.toFixed(2)}:${longitude.toFixed(2)}:${units}:${timezone}`;
}

function localTime(isoTime, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(isoTime));
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}T${value.hour}:${value.minute}`;
}

function metSymbolCode(symbol = '') {
  const value = symbol.replace(/_(day|night|polartwilight)$/, '');
  if (value.startsWith('clearsky')) return 0;
  if (value.startsWith('fair') || value.startsWith('partlycloudy')) return 2;
  if (value.startsWith('cloudy')) return 3;
  if (value.startsWith('fog')) return 45;
  if (value.startsWith('sleet')) return 66;
  if (value.startsWith('snow')) return 71;
  if (value.startsWith('thunder')) return 95;
  if (value.startsWith('heavyrain')) return 65;
  if (value.startsWith('rain')) return 61;
  if (value.startsWith('lightrain')) return 51;
  return 3;
}

function toOpenMeteoShape(met, units, timezone) {
  const series = met?.properties?.timeseries;
  if (!Array.isArray(series) || series.length < 2) throw new Error('Backup weather provider returned no forecast.');
  const fahrenheit = units === 'F';
  const rows = series.map(item => {
    const details = item.data?.instant?.details || {};
    const period = item.data?.next_1_hours || item.data?.next_6_hours || item.data?.next_12_hours || {};
    const periodHours = item.data?.next_1_hours ? 1 : item.data?.next_6_hours ? 6 : item.data?.next_12_hours ? 12 : 1;
    const periodDetails = period.details || {};
    return {
      time: localTime(item.time, timezone),
      utcTime: item.time,
      temp: details.air_temperature == null ? null : fahrenheit ? details.air_temperature * 9 / 5 + 32 : details.air_temperature,
      humidity: details.relative_humidity ?? null,
      feels: (details.apparent_air_temperature ?? details.air_temperature) == null ? null : fahrenheit ? (details.apparent_air_temperature ?? details.air_temperature) * 9 / 5 + 32 : (details.apparent_air_temperature ?? details.air_temperature),
      wind: details.wind_speed != null ? details.wind_speed * (fahrenheit ? 2.23694 : 3.6) : null,
      gust: details.wind_speed_of_gust != null ? details.wind_speed_of_gust * (fahrenheit ? 2.23694 : 3.6) : null,
      code: metSymbolCode(period.summary?.symbol_code || item.data?.next_6_hours?.summary?.symbol_code || item.data?.next_12_hours?.summary?.symbol_code),
      precipitation: periodDetails.precipitation_amount != null ? periodDetails.precipitation_amount / periodHours / (fahrenheit ? 25.4 : 1) : 0,
      probability: periodDetails.probability_of_precipitation ?? null,
      thunder: periodDetails.probability_of_thunder ?? null
    };
  });
  const hourRows = rows.filter(row => row.temp != null);
  const dates = [...new Set(hourRows.map(row => row.time.slice(0, 10)))].slice(0, 7);
  if (!dates.length) throw new Error('Backup weather provider returned no usable forecast.');
  const daily = {
    time: dates,
    weather_code: [],
    temperature_2m_max: [],
    temperature_2m_min: [],
    precipitation_sum: [],
    rain_sum: [],
    precipitation_probability_max: [],
    et0_fao_evapotranspiration: [],
    uv_index_max: [],
    wind_speed_10m_max: [],
    wind_gusts_10m_max: []
  };
  for (const date of dates) {
    const hours = hourRows.filter(row => row.time.startsWith(date));
    daily.weather_code.push(hours[0]?.code ?? 3);
    daily.temperature_2m_max.push(Math.max(...hours.map(row => row.temp)));
    daily.temperature_2m_min.push(Math.min(...hours.map(row => row.temp)));
    daily.precipitation_sum.push(hours.reduce((sum, row) => sum + (row.precipitation || 0), 0));
    daily.rain_sum.push(daily.precipitation_sum.at(-1));
    const probs = hours.map(row => row.probability).filter(Number.isFinite);
    daily.precipitation_probability_max.push(probs.length ? Math.max(...probs) : null);
    daily.et0_fao_evapotranspiration.push(null);
    daily.uv_index_max.push(null);
    daily.wind_speed_10m_max.push(Math.max(0, ...hours.map(row => row.wind || 0)));
    daily.wind_gusts_10m_max.push(Math.max(0, ...hours.map(row => row.gust || 0)));
  }
  const now = Date.now();
  const currentRow = hourRows.reduce((closest, row) => Math.abs(Date.parse(row.utcTime) - now) < Math.abs(Date.parse(closest.utcTime) - now) ? row : closest, hourRows[0]);
  const hourly = {
    time: hourRows.map(row => row.time),
    temperature_2m: hourRows.map(row => row.temp),
    relative_humidity_2m: hourRows.map(row => row.humidity),
    apparent_temperature: hourRows.map(row => row.feels),
    precipitation: hourRows.map(row => row.precipitation),
    precipitation_probability: hourRows.map(row => row.probability),
    rain: hourRows.map(row => row.precipitation),
    showers: hourRows.map(() => 0),
    weather_code: hourRows.map(row => row.code),
    uv_index: hourRows.map(() => null),
    thunderstorm_probability: hourRows.map(row => row.thunder),
    wind_speed_10m: hourRows.map(row => row.wind),
    wind_gusts_10m: hourRows.map(row => row.gust),
    et0_fao_evapotranspiration: hourRows.map(() => null)
  };
  return {
    current: { temperature_2m: currentRow.temp, relative_humidity_2m: currentRow.humidity, apparent_temperature: currentRow.feels, weather_code: currentRow.code, precipitation: currentRow.precipitation, wind_speed_10m: currentRow.wind, uv_index: null },
    current_units: { temperature_2m: fahrenheit ? '°F' : '°C', relative_humidity_2m: '%', apparent_temperature: fahrenheit ? '°F' : '°C', weather_code: 'wmo code', precipitation: fahrenheit ? 'inch' : 'mm', wind_speed_10m: fahrenheit ? 'mp/h' : 'km/h', uv_index: '' },
    hourly,
    hourly_units: { time: 'iso8601', temperature_2m: fahrenheit ? '°F' : '°C', relative_humidity_2m: '%', apparent_temperature: fahrenheit ? '°F' : '°C', precipitation: fahrenheit ? 'inch' : 'mm', precipitation_probability: '%', rain: fahrenheit ? 'inch' : 'mm', showers: fahrenheit ? 'inch' : 'mm', weather_code: 'wmo code', uv_index: '', thunderstorm_probability: '%', wind_speed_10m: fahrenheit ? 'mp/h' : 'km/h', wind_gusts_10m: fahrenheit ? 'mp/h' : 'km/h', et0_fao_evapotranspiration: 'mm' },
    daily,
    daily_units: { time: 'iso8601', weather_code: 'wmo code', temperature_2m_max: fahrenheit ? '°F' : '°C', temperature_2m_min: fahrenheit ? '°F' : '°C', precipitation_sum: fahrenheit ? 'inch' : 'mm', rain_sum: fahrenheit ? 'inch' : 'mm', precipitation_probability_max: '%', et0_fao_evapotranspiration: 'mm', uv_index_max: '', wind_speed_10m_max: fahrenheit ? 'mp/h' : 'km/h', wind_gusts_10m_max: fahrenheit ? 'mp/h' : 'km/h' },
    timezone, timezone_abbreviation: timezone, utc_offset_seconds: 0, source: 'MET Norway backup forecast', backupProvider: true
  };
}

async function fetchOpenMeteo(latitude, longitude, units, timezone) {
  const fahrenheit = units === 'F';
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(latitude), longitude: String(longitude), timezone, forecast_days: '7',
    temperature_unit: fahrenheit ? 'fahrenheit' : 'celsius', wind_speed_unit: fahrenheit ? 'mph' : 'kmh', precipitation_unit: fahrenheit ? 'inch' : 'mm',
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,precipitation,wind_speed_10m,uv_index',
    hourly: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,precipitation_probability,rain,showers,weather_code,uv_index,thunderstorm_probability,wind_speed_10m,wind_gusts_10m,et0_fao_evapotranspiration',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,rain_sum,precipitation_probability_max,et0_fao_evapotranspiration,uv_index_max,wind_speed_10m_max,wind_gusts_10m_max'
  });
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Open-Meteo returned ${response.status}`);
  return response.json();
}

async function fetchMetNorway(latitude, longitude, units, timezone) {
  const url = new URL('https://api.met.no/weatherapi/locationforecast/2.0/complete');
  url.search = new URLSearchParams({ lat: String(latitude), lon: String(longitude) });
  const response = await fetch(url, {
    headers: { 'User-Agent': 'MausamSaathi/3.0 (https://github.com/PRAKASH-ANKIT3009/WEATHER-APP)' },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`MET Norway returned ${response.status}`);
  return toOpenMeteoShape(await response.json(), units, timezone);
}

export async function getWeatherForecast(latitude, longitude, units = 'C', timezone = 'Asia/Kolkata') {
  const id = cacheKey(latitude, longitude, units, timezone);
  const cachedLatitude = Number(latitude.toFixed(2));
  const cachedLongitude = Number(longitude.toFixed(2));
  const now = Date.now();
  const cached = await WeatherCache.findById(id).lean();
  if (cached && now - cached.fetchedAt.getTime() < CACHE_MS) return { ...cached.payload, cacheStatus: 'fresh' };
  let failure;
  if (now >= openMeteoCooldownUntil) {
    try {
      const payload = await fetchOpenMeteo(cachedLatitude, cachedLongitude, units, timezone);
      await WeatherCache.findByIdAndUpdate(id, { _id: id, payload, provider: 'Open-Meteo', fetchedAt: new Date(), expiresAt: new Date(now + STALE_MS) }, { upsert: true, setDefaultsOnInsert: true }).catch(error => { if (error.code !== 11000) throw error; });
      return payload;
    } catch (error) {
      failure = error;
      if (/returned 429/.test(error.message)) {
        const dailyLimit = /daily|tomorrow|limit exceeded/i.test(error.message);
        openMeteoCooldownUntil = now + (dailyLimit ? 24 : 1) * 60 * 60_000;
      }
      console.error(`[provider:weather] ${error.message}; trying MET Norway fallback.`);
    }
  } else {
    failure = new Error('Open-Meteo is temporarily rate-limited; using the backup provider.');
    console.warn('[provider:weather] Open-Meteo cooldown is active; using MET Norway fallback.');
  }
  try {
    const payload = await fetchMetNorway(cachedLatitude, cachedLongitude, units, timezone);
    await WeatherCache.findByIdAndUpdate(id, { _id: id, payload, provider: 'MET Norway', fetchedAt: new Date(), expiresAt: new Date(now + STALE_MS) }, { upsert: true, setDefaultsOnInsert: true }).catch(error => { if (error.code !== 11000) throw error; });
    return payload;
  } catch (error) {
    console.error(`[provider:weather] ${error.message}`);
    if (cached && now - cached.fetchedAt.getTime() < STALE_MS) return { ...cached.payload, cacheStatus: 'stale' };
    throw failure || error;
  }
}
