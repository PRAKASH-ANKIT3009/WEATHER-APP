import { Router } from 'express';
import mongoose from 'mongoose';
import SavedPlace from './models/SavedPlace.js';
import AlertSubscription from './models/AlertSubscription.js';
import User from './models/User.js';
import { createSession, destroySession, hashPassword, requireAuth, verifyPassword } from './auth.js';

const router = Router();
const DAY_MS = 24 * 60 * 60 * 1000;
const INDIA_ZONE = 'Asia/Kolkata';

async function fetchJson(url) {
  let response;
  try {
    response = await fetch(url, { headers: { 'User-Agent': 'MausamSaathi/3.0' }, signal: AbortSignal.timeout(15000) });
  } catch (error) {
    const cause = error?.cause?.code ? ` (${error.cause.code})` : '';
    throw new Error(`Weather provider request failed: ${error?.message || 'network error'}${cause}`);
  }
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300).replace(/\s+/g, ' ');
    throw new Error(`Weather provider returned ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  return response.json();
}

function logProviderFailure(route, error) {
  console.error(`[provider:${route}] ${error?.message || 'Unknown provider error'}`);
}

function validCoordinates(latitude, longitude) {
  return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

function indiaDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: INDIA_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function shiftDate(dateString, days) {
  const date = new Date(`${dateString}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function seasonStart(today) {
  const [year, month] = today.split('-').map(Number);
  if (month === 12) return `${year}-12-01`;
  if (month <= 2) return `${year - 1}-12-01`;
  if (month <= 5) return `${year}-03-01`;
  if (month <= 9) return `${year}-06-01`;
  return `${year}-10-01`;
}

async function geocode(query) {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.search = new URLSearchParams({ name: query, count: '8', language: 'en', format: 'json' });
  const result = await fetchJson(url);
  return (result.results || []).map(place => ({
    name: place.name, country: place.country || '', admin: place.admin2 || place.admin1 || '',
    state: place.admin1 || '', latitude: place.latitude, longitude: place.longitude,
    population: place.population || null, elevation: place.elevation || null
  }));
}

function forecastUrl(latitude, longitude, units = 'C', days = 7) {
  const fahrenheit = units === 'F';
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(latitude), longitude: String(longitude), timezone: 'auto', forecast_days: String(days),
    temperature_unit: fahrenheit ? 'fahrenheit' : 'celsius', wind_speed_unit: fahrenheit ? 'mph' : 'kmh', precipitation_unit: fahrenheit ? 'inch' : 'mm',
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,precipitation,wind_speed_10m',
    hourly: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,precipitation_probability,rain,showers,weather_code,uv_index,thunderstorm_probability,wind_speed_10m,wind_gusts_10m,et0_fao_evapotranspiration',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,rain_sum,precipitation_probability_max,et0_fao_evapotranspiration,uv_index_max,wind_speed_10m_max,wind_gusts_10m_max'
  });
  return url;
}

router.get('/search', async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (query.length < 2) return res.status(400).json({ error: 'कम से कम 2 अक्षर लिखें। / Enter at least 2 letters.' });
  try { res.json(await geocode(query)); }
  catch (error) { logProviderFailure('search', error); res.status(502).json({ error: 'Place search is temporarily unavailable.' }); }
});

router.post('/auth/register', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
  try {
    const user = await User.create({ email, passwordHash: await hashPassword(password) });
    // Give the first account ownership of places and alerts saved before accounts existed.
    await Promise.all([
      SavedPlace.updateMany({ owner: { $exists: false } }, { $set: { owner: user._id } }),
      AlertSubscription.updateMany({ owner: { $exists: false } }, { $set: { owner: user._id } })
    ]);
    await createSession(user._id, res);
    res.set('Cache-Control', 'private, no-store').status(201).json({ user: { id: user.id, email: user.email } });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' });
    throw error;
  }
});

router.post('/auth/login', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password || email.length > 254 || password.length > 128) return res.status(400).json({ error: 'Enter your email and password.' });
  const user = await User.findOne({ email }).select('+passwordHash');
  if (!user || !(await verifyPassword(password, user.passwordHash))) return res.status(401).json({ error: 'Email or password is incorrect.' });
  await createSession(user._id, res);
  res.set('Cache-Control', 'private, no-store').json({ user: { id: user.id, email: user.email } });
});

router.get('/auth/me', requireAuth, (req, res) => res.json({ user: { id: req.user.id, email: req.user.email } }));
router.post('/auth/logout', requireAuth, async (req, res) => { await destroySession(req, res); res.status(204).end(); });

router.get('/weather', async (req, res) => {
  const latitude = Number(req.query.lat), longitude = Number(req.query.lon);
  if (!validCoordinates(latitude, longitude)) return res.status(400).json({ error: 'Valid coordinates are required.' });
  try {
    res.set('Cache-Control', 'public, max-age=300');
    res.json(await fetchJson(forecastUrl(latitude, longitude, req.query.units === 'F' ? 'F' : 'C')));
  } catch (error) { logProviderFailure('weather', error); res.status(502).json({ error: 'Weather data is temporarily unavailable.' }); }
});

router.get('/radar', async (_req, res) => {
  try {
    const data = await fetchJson('https://api.rainviewer.com/public/weather-maps.json');
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ host: data.host, generated: data.generated, frames: (data.radar?.past || []).slice(-12) });
  } catch { res.status(502).json({ error: 'Radar frames are temporarily unavailable.' }); }
});

router.get('/history', async (req, res) => {
  const latitude = Number(req.query.lat), longitude = Number(req.query.lon);
  const period = String(req.query.period || '30');
  if (!validCoordinates(latitude, longitude) || !['7', '30', 'season'].includes(period)) return res.status(400).json({ error: 'Valid coordinates and history period are required.' });
  const today = indiaDate();
  const end = shiftDate(today, -5); // ERA5 archive is normally published with a few days' delay.
  let start;
  let comparisonStart;
  let comparisonEnd;
  if (period === 'season') {
    start = seasonStart(today);
    if (start > end) start = end;
    comparisonStart = shiftDate(start, -365);
    comparisonEnd = shiftDate(end, -365);
  } else {
    const length = Number(period);
    start = shiftDate(end, -(length - 1));
    comparisonEnd = shiftDate(start, -1);
    comparisonStart = shiftDate(comparisonEnd, -(length - 1));
  }
  const load = async (from, to) => {
    const url = new URL('https://archive-api.open-meteo.com/v1/archive');
    url.search = new URLSearchParams({
      latitude: String(latitude), longitude: String(longitude), start_date: from, end_date: to, timezone: 'auto',
      daily: 'temperature_2m_mean,temperature_2m_max,temperature_2m_min,precipitation_sum'
    });
    return fetchJson(url);
  };
  try {
    const [currentData, previousData] = await Promise.all([load(start, end), load(comparisonStart, comparisonEnd)]);
    const stats = (daily) => {
      const temps = (daily?.temperature_2m_mean || []).filter(Number.isFinite);
      const rain = (daily?.precipitation_sum || []).filter(Number.isFinite);
      return {
        meanTemperature: temps.length ? Math.round(temps.reduce((a, b) => a + b, 0) / temps.length * 10) / 10 : null,
        rainfall: Math.round(rain.reduce((a, b) => a + b, 0) * 10) / 10,
        rainDays: rain.filter(amount => amount >= 1).length
      };
    };
    res.set('Cache-Control', 'public, max-age=1800');
    res.json({ period, start, end, timezone: currentData.timezone, daily: currentData.daily, stats: stats(currentData.daily), comparison: stats(previousData.daily), comparisonStart, comparisonEnd, source: 'ERA5 reanalysis' });
  } catch { res.status(502).json({ error: 'Historical data is temporarily unavailable for this place.' }); }
});

router.post('/assistant', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'Apna sawaal likhein.' });
  const cleanup = question.toLowerCase()
    .replace(/\b(kal|aaj|parso|mein|me|par|ka|ki|ke|baarish|barish|rain|hogi|hoga|hogii|kya|weather|mausam|batao|bataiye|forecast|temperature|kitna|kitni|hai|hain|will|it|tomorrow|today|in|at|thand|thandi|garmi|garam|aandhi|toofan|hawa|kaisa|kaisi|rahega|rahegi|rahe|zyada|zyaada|kam)\b/g, ' ')
    .replace(/[?.,!]/g, ' ').trim();
  let place = req.body?.place;
  if (cleanup.length >= 2) {
    try {
      const found = await geocode(cleanup);
      if (!found.length) return res.json({ answer: `${cleanup} ka sahi location nahi mila. Kripya spelling ya district ka naam check karein.` });
      place = found[0];
    } catch { return res.status(502).json({ error: 'Location search is temporarily unavailable.' }); }
  }
  if (!place || !validCoordinates(Number(place.latitude), Number(place.longitude))) return res.status(400).json({ error: 'Pehle city select karein ya sawaal mein city ka naam likhein.' });
  const isDayAfterTomorrow = /\b(parso|day after tomorrow)\b/i.test(question);
  const isTomorrow = /\b(kal|tomorrow)\b/i.test(question);
  const dayIndex = isDayAfterTomorrow ? 2 : isTomorrow ? 1 : 0;
  try {
    const data = await fetchJson(forecastUrl(Number(place.latitude), Number(place.longitude), 'C', 7));
    const name = place.name || 'is jagah';
    const dayName = dayIndex === 0 ? 'Aaj' : dayIndex === 1 ? 'Kal' : 'Parso';
    const rainChance = data.daily.precipitation_probability_max?.[dayIndex] ?? 0;
    const rainfall = data.daily.precipitation_sum?.[dayIndex] ?? 0;
    const weather = data.daily.weather_code?.[dayIndex] ?? 0;
    const min = Math.round(data.daily.temperature_2m_min[dayIndex]);
    const max = Math.round(data.daily.temperature_2m_max[dayIndex]);
    const thunder = data.hourly.thunderstorm_probability || [];
    const date = data.daily.time[dayIndex];
    const thunderForDay = Math.max(0, ...thunder.filter((_value, index) => data.hourly.time[index].startsWith(date)));
    let answer;
    if (/baarish|barish|rain/i.test(question)) {
      answer = rainChance >= 50
        ? `${dayName} ${name} mein baarish ki sambhavana ${rainChance}% hai; model lagbhag ${rainfall} mm rain dikha raha hai.`
        : `${dayName} ${name} mein baarish ki sambhavana kam (${rainChance}%) hai; model lagbhag ${rainfall} mm rain dikha raha hai.`;
    } else {
      answer = `${dayName} ${name} ka forecast ${weatherDescription(weather)} hai. Temperature lagbhag ${min}°C se ${max}°C rahega; baarish ki sambhavana ${rainChance}% hai.`;
    }
    if (thunderForDay >= 40) answer += ` Garaj-bijli ka model signal ${thunderForDay}% tak hai.`;
    res.json({ answer, place, day: date, rainChance, rainfall, thunderstormProbability: thunderForDay, source: 'Open-Meteo forecast' });
  } catch { res.status(502).json({ error: 'Abhi forecast nahi mil pa raha. Thodi der baad poochhein.' }); }
});

function weatherDescription(code) {
  if ([0, 1].includes(code)) return 'saaf aasmaan';
  if ([2, 3].includes(code)) return 'baadal';
  if ([45, 48].includes(code)) return 'kohra';
  if ([51, 53, 55, 61, 63, 65, 80, 81, 82].includes(code)) return 'baarish';
  if ([95, 96, 99].includes(code)) return 'garaj-bijli';
  return 'badalta mausam';
}

router.use('/places', requireAuth);
router.get('/places', async (req, res) => {
  res.json(await SavedPlace.find({ owner: req.user._id }).sort({ createdAt: -1 }).lean());
});

router.post('/places', async (req, res) => {
  const { name, country = '', admin = '', state = '', latitude, longitude } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || !validCoordinates(latitude, longitude)) return res.status(400).json({ error: 'A place name and valid coordinates are required.' });
  try {
    const place = await SavedPlace.findOneAndUpdate(
      { owner: req.user._id, latitude, longitude },
      { $setOnInsert: { owner: req.user._id, name: name.trim().slice(0, 100), country: String(country).slice(0, 100), admin: String(admin).slice(0, 100), state: String(state).slice(0, 100), latitude, longitude } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
    res.status(201).json(place);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'This place is already saved.' });
    throw error;
  }
});

router.delete('/places/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid saved place id.' });
  const place = await SavedPlace.findOneAndDelete({ _id: req.params.id, owner: req.user._id });
  if (!place) return res.status(404).json({ error: 'Saved place was not found.' });
  res.status(204).end();
});

router.get('/alerts/config', (_req, res) => res.json({ enabled: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY), publicKey: process.env.VAPID_PUBLIC_KEY || '' }));
router.use('/alerts', requireAuth);
router.get('/alerts/status', async (req, res) => {
  const endpoint = String(req.query.endpoint || '');
  const enabled = endpoint ? Boolean(await AlertSubscription.exists({ endpoint, owner: req.user._id, enabled: true })) : false;
  res.json({ enabled });
});
router.post('/alerts', async (req, res) => {
  const { subscription, place, rainThreshold = 75 } = req.body || {};
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return res.status(503).json({ error: 'Push alerts need VAPID keys. Run npm run generate:vapid and add the keys to .env.' });
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth || !place?.name || !validCoordinates(Number(place.latitude), Number(place.longitude))) return res.status(400).json({ error: 'Browser subscription and a valid place are required.' });
  const threshold = Math.min(100, Math.max(30, Number(rainThreshold) || 75));
  const saved = await AlertSubscription.findOneAndUpdate(
    { endpoint: subscription.endpoint },
    { $set: { owner: req.user._id, endpoint: subscription.endpoint, keys: subscription.keys, placeName: String(place.name).slice(0, 120), latitude: Number(place.latitude), longitude: Number(place.longitude), rainThreshold: threshold, enabled: true } },
    { new: true, upsert: true, runValidators: true }
  );
  res.status(201).json({ enabled: true, placeName: saved.placeName });
});
router.delete('/alerts', async (req, res) => {
  const endpoint = String(req.body?.endpoint || '');
  if (!endpoint) return res.status(400).json({ error: 'Push endpoint is required.' });
  await AlertSubscription.deleteOne({ endpoint, owner: req.user._id });
  res.status(204).end();
});

export default router;
