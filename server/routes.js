import { Router } from 'express';
import mongoose from 'mongoose';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import SavedPlace from './models/SavedPlace.js';
import AlertSubscription from './models/AlertSubscription.js';
import User from './models/User.js';
import { createSession, destroySession, hashPassword, requireAuth, verifyPassword } from './auth.js';
import { getWeatherForecast } from './weatherProvider.js';
import { dispatchAlerts } from './alertService.js';
import { sendPasswordResetEmail } from './mailer.js';

const router = Router();
const mandiPriceCache = new Map();
const DAY_MS = 24 * 60 * 60 * 1000;
const INDIA_ZONE = 'Asia/Kolkata';
const ASSISTANT_TEXT = {
  en: {
    days: ['Today', 'Tomorrow', 'The day after tomorrow'],
    conditions: ['clear skies', 'partly cloudy', 'cloudy', 'fog', 'rain', 'thunderstorms', 'changing weather'],
    rain: (day, place, chance, amount) => `${day} in ${place}, the chance of rain is ${chance}%; the forecast shows about ${amount} mm.`,
    lowRain: (day, place, chance, amount) => `${day} in ${place}, rain is less likely (${chance}%); the forecast shows about ${amount} mm.`,
    noProbability: (day, place, condition) => `${day} in ${place}, rain probability is unavailable. The forecast indicates ${condition}.`,
    summary: (day, place, condition, min, max, chance) => `${day} in ${place}: ${condition}, with temperatures around ${min}°C to ${max}°C. Rain chance: ${chance}.`,
    storm: chance => ` Thunderstorm signal is up to ${chance}%.`,
    unavailable: 'unavailable',
    emptyQuestion: 'Type or say a weather question first.',
    locationError: 'Place search is temporarily unavailable.',
    forecastError: 'The forecast is temporarily unavailable. Please try again shortly.',
    notFound: place => `I couldn't find ${place}. Check the spelling or add its district/state.`,
    badPlace: 'Select a place first, or include a city name in your question.',
    noForecast: 'That date is outside the available forecast. Ask about today, tomorrow, or the day after tomorrow.'
  },
  hi: {
    days: ['आज', 'कल', 'परसों'],
    conditions: ['साफ़ आसमान', 'आंशिक बादल', 'बादल', 'कोहरा', 'बारिश', 'गरज-बिजली', 'बदलता मौसम'],
    rain: (day, place, chance, amount) => `${day} ${place} में बारिश की संभावना ${chance}% है; अनुमानित बारिश ${amount} mm है।`,
    lowRain: (day, place, chance, amount) => `${day} ${place} में बारिश की संभावना कम (${chance}%) है; अनुमानित बारिश ${amount} mm है।`,
    noProbability: (day, place, condition) => `${day} ${place} के लिए बारिश की संभावना उपलब्ध नहीं है। मौसम ${condition} रहने का अनुमान है।`,
    summary: (day, place, condition, min, max, chance) => `${day} ${place} का मौसम ${condition} रहेगा। तापमान लगभग ${min}°C से ${max}°C रहेगा। बारिश की संभावना ${chance} है।`,
    storm: chance => ` गरज-बिजली का संकेत ${chance}% तक है।`,
    unavailable: 'उपलब्ध नहीं',
    emptyQuestion: 'पहले मौसम से जुड़ा सवाल लिखें या बोलें।',
    locationError: 'जगह की खोज अभी उपलब्ध नहीं है।',
    forecastError: 'पूर्वानुमान अभी उपलब्ध नहीं है। थोड़ी देर बाद फिर कोशिश करें।',
    notFound: place => `${place} का स्थान नहीं मिला। वर्तनी जाँचें या जिला/राज्य जोड़ें।`,
    badPlace: 'पहले जगह चुनें या सवाल में शहर का नाम लिखें।',
    noForecast: 'उस तारीख का पूर्वानुमान उपलब्ध नहीं है। आज, कल या परसों के बारे में पूछें।'
  },
  bn: {
    days: ['আজ', 'আগামীকাল', 'পরশু'],
    conditions: ['পরিষ্কার আকাশ', 'আংশিক মেঘলা', 'মেঘলা', 'কুয়াশা', 'বৃষ্টি', 'বজ্রঝড়', 'পরিবর্তনশীল আবহাওয়া'],
    rain: (day, place, chance, amount) => `${day} ${place}-এ বৃষ্টির সম্ভাবনা ${chance}%; প্রায় ${amount} mm বৃষ্টি হতে পারে।`,
    lowRain: (day, place, chance, amount) => `${day} ${place}-এ বৃষ্টির সম্ভাবনা কম (${chance}%); প্রায় ${amount} mm বৃষ্টি হতে পারে।`,
    noProbability: (day, place, condition) => `${day} ${place}-এর বৃষ্টির সম্ভাবনা পাওয়া যায়নি। আবহাওয়া ${condition} থাকার ইঙ্গিত আছে।`,
    summary: (day, place, condition, min, max, chance) => `${day} ${place}-এর আবহাওয়া ${condition} থাকবে। তাপমাত্রা প্রায় ${min}°C–${max}°C; বৃষ্টির সম্ভাবনা ${chance}।`,
    storm: chance => ` বজ্রঝড়ের সংকেত ${chance}% পর্যন্ত।`,
    unavailable: 'পাওয়া যায়নি',
    emptyQuestion: 'আগে আবহাওয়া সম্পর্কে প্রশ্ন লিখুন বা বলুন।',
    locationError: 'স্থান অনুসন্ধান এখন উপলভ্য নয়।',
    forecastError: 'আবহাওয়ার পূর্বাভাস এখন পাওয়া যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।',
    notFound: place => `${place} স্থানটি পাওয়া যায়নি। বানান পরীক্ষা করুন বা জেলা/রাজ্য যোগ করুন।`,
    badPlace: 'আগে একটি স্থান বেছে নিন, অথবা প্রশ্নে শহরের নাম লিখুন।',
    noForecast: 'ওই দিনের পূর্বাভাস নেই। আজ, আগামীকাল বা পরশু সম্পর্কে জিজ্ঞাসা করুন।'
  },
  ta: {
    days: ['இன்று', 'நாளை', 'நாளை மறுநாள்'],
    conditions: ['தெளிவான வானம்', 'ஓரளவு மேகம்', 'மேகமூட்டம்', 'மூடுபனி', 'மழை', 'இடியுடன் கூடிய மழை', 'மாறும் வானிலை'],
    rain: (day, place, chance, amount) => `${day} ${place}-இல் மழை வாய்ப்பு ${chance}%; சுமார் ${amount} mm மழை எதிர்பார்க்கப்படுகிறது.`,
    lowRain: (day, place, chance, amount) => `${day} ${place}-இல் மழை வாய்ப்பு குறைவு (${chance}%); சுமார் ${amount} mm மழை கணிக்கப்பட்டுள்ளது.`,
    noProbability: (day, place, condition) => `${day} ${place}-க்கான மழை வாய்ப்பு கிடைக்கவில்லை. வானிலை ${condition} எனக் கணிக்கப்பட்டுள்ளது.`,
    summary: (day, place, condition, min, max, chance) => `${day} ${place}-இல் ${condition}. வெப்பநிலை ${min}°C முதல் ${max}°C வரை; மழை வாய்ப்பு ${chance}.`,
    storm: chance => ` இடியுடன் கூடிய மழை சிக்னல் ${chance}% வரை உள்ளது.`,
    unavailable: 'கிடைக்கவில்லை',
    emptyQuestion: 'முதலில் வானிலை கேள்வியைத் தட்டச்சு செய்யவும் அல்லது பேசவும்.',
    locationError: 'இடத் தேடல் தற்போது கிடைக்கவில்லை.',
    forecastError: 'வானிலை முன்னறிவிப்பு தற்போது கிடைக்கவில்லை. சிறிது நேரம் கழித்து முயற்சிக்கவும்.',
    notFound: place => `${place} இடம் கிடைக்கவில்லை. எழுத்துப்பிழையைச் சரிபார்க்கவும் அல்லது மாவட்டம்/மாநிலத்தைச் சேர்க்கவும்.`,
    badPlace: 'முதலில் ஓர் இடத்தைத் தேர்ந்தெடுக்கவும் அல்லது கேள்வியில் நகரத்தின் பெயரைச் சேர்க்கவும்.',
    noForecast: 'அந்த நாளுக்கான முன்னறிவிப்பு இல்லை. இன்று, நாளை அல்லது நாளை மறுநாள் பற்றிக் கேளுங்கள்.'
  },
  te: {
    days: ['ఈరోజు', 'రేపు', 'ఎల్లుండి'],
    conditions: ['ఆకాశం నిర్మలంగా', 'కొంత మేఘావృతం', 'మేఘావృతం', 'పొగమంచు', 'వర్షం', 'ఉరుములతో కూడిన వర్షం', 'మారే వాతావరణం'],
    rain: (day, place, chance, amount) => `${day} ${place}లో వర్షం వచ్చే అవకాశం ${chance}%; సుమారు ${amount} mm వర్షం ఉండవచ్చు.`,
    lowRain: (day, place, chance, amount) => `${day} ${place}లో వర్షం వచ్చే అవకాశం తక్కువ (${chance}%); సుమారు ${amount} mm వర్షం అంచనా.`,
    noProbability: (day, place, condition) => `${day} ${place}కు వర్ష సంభావ్యత అందుబాటులో లేదు. వాతావరణం ${condition}గా ఉండవచ్చు.`,
    summary: (day, place, condition, min, max, chance) => `${day} ${place}లో వాతావరణం ${condition}గా ఉంటుంది. ఉష్ణోగ్రత ${min}°C–${max}°C; వర్షం అవకాశం ${chance}.`,
    storm: chance => ` ఉరుముల సూచన ${chance}% వరకు ఉంది.`,
    unavailable: 'అందుబాటులో లేదు',
    emptyQuestion: 'ముందుగా వాతావరణ ప్రశ్నను టైప్ చేయండి లేదా చెప్పండి.',
    locationError: 'ప్రదేశం శోధన తాత్కాలికంగా అందుబాటులో లేదు.',
    forecastError: 'వాతావరణ సూచన తాత్కాలికంగా అందుబాటులో లేదు. కొద్దిసేపటి తర్వాత మళ్లీ ప్రయత్నించండి.',
    notFound: place => `${place} ప్రదేశం కనబడలేదు. స్పెల్లింగ్ సరిచూడండి లేదా జిల్లా/రాష్ట్రం జోడించండి.`,
    badPlace: 'ముందుగా ప్రదేశాన్ని ఎంచుకోండి లేదా ప్రశ్నలో నగరం పేరు రాయండి.',
    noForecast: 'ఆ తేదీకి సూచన అందుబాటులో లేదు. ఈరోజు, రేపు లేదా ఎల్లుండి గురించి అడగండి.'
  },
  mr: {
    days: ['आज', 'उद्या', 'परवा'],
    conditions: ['निरभ्र आकाश', 'अंशतः ढगाळ', 'ढगाळ', 'धुके', 'पाऊस', 'मेघगर्जना', 'बदलते हवामान'],
    rain: (day, place, chance, amount) => `${day} ${place} येथे पावसाची शक्यता ${chance}% आहे; अंदाजे ${amount} mm पाऊस अपेक्षित आहे.`,
    lowRain: (day, place, chance, amount) => `${day} ${place} येथे पावसाची शक्यता कमी (${chance}%) आहे; अंदाजे ${amount} mm पाऊस अपेक्षित आहे.`,
    noProbability: (day, place, condition) => `${day} ${place} येथील पावसाची शक्यता उपलब्ध नाही. हवामान ${condition} असेल.`,
    summary: (day, place, condition, min, max, chance) => `${day} ${place} येथील हवामान ${condition} असेल. तापमान ${min}°C ते ${max}°C; पावसाची शक्यता ${chance}.`,
    storm: chance => ` मेघगर्जनेचा संकेत ${chance}% पर्यंत आहे.`,
    unavailable: 'उपलब्ध नाही',
    emptyQuestion: 'आधी हवामानाचा प्रश्न लिहा किंवा बोला.',
    locationError: 'ठिकाण शोध सध्या उपलब्ध नाही.',
    forecastError: 'हवामानाचा अंदाज सध्या उपलब्ध नाही. थोड्या वेळाने पुन्हा प्रयत्न करा.',
    notFound: place => `${place} हे ठिकाण सापडले नाही. स्पेलिंग तपासा किंवा जिल्हा/राज्य जोडा.`,
    badPlace: 'आधी ठिकाण निवडा किंवा प्रश्नात शहराचे नाव लिहा.',
    noForecast: 'त्या तारखेचा अंदाज उपलब्ध नाही. आज, उद्या किंवा परवा याबद्दल विचारा.'
  }
};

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

async function fetchAirQuality(url) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await fetchJson(url); }
    catch (error) {
      lastError = error;
      if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  throw lastError;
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

async function geocode(query, language = 'en') {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.search = new URLSearchParams({ name: query, count: '8', language, format: 'json' });
  const result = await fetchJson(url);
  return (result.results || []).map(place => ({
    name: place.name, country: place.country || '', admin: place.admin2 || place.admin1 || '',
    state: place.admin1 || '', latitude: place.latitude, longitude: place.longitude,
    population: place.population || null, elevation: place.elevation || null
  }));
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

router.post('/auth/password-reset/request', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  // Always return the same result, so this endpoint cannot reveal registered emails.
  const accepted = { message: 'If an account exists for this email, a password-reset link has been sent.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(202).json(accepted);
  const user = await User.findOne({ email }).select('+passwordResetTokenHash');
  if (!user) return res.status(202).json(accepted);
  const token = randomBytes(32).toString('base64url');
  user.passwordResetTokenHash = createHash('sha256').update(token).digest('hex');
  user.passwordResetExpiresAt = new Date(Date.now() + 20 * 60 * 1000);
  await user.save();
  const origin = String(process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const resetUrl = `${origin}/?reset=${encodeURIComponent(token)}`;
  try { await sendPasswordResetEmail({ to: user.email, resetUrl }); }
  catch (error) { console.error(`[auth] Password-reset email could not be sent: ${error.message}`); }
  res.status(202).json(accepted);
});

router.post('/auth/password-reset/confirm', async (req, res) => {
  const token = String(req.body?.token || '');
  const password = String(req.body?.password || '');
  if (token.length < 20 || token.length > 200) return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'Use a password between 8 and 128 characters.' });
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const user = await User.findOne({ passwordResetTokenHash: tokenHash, passwordResetExpiresAt: { $gt: new Date() } }).select('+passwordHash +passwordResetTokenHash');
  if (!user) return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' });
  user.passwordHash = await hashPassword(password);
  user.passwordResetTokenHash = undefined;
  user.passwordResetExpiresAt = undefined;
  await user.save();
  await mongoose.model('AuthSession').deleteMany({ user: user._id });
  await createSession(user._id, res);
  res.set('Cache-Control', 'private, no-store').json({ user: { id: user.id, email: user.email } });
});

router.patch('/auth/account', requireAuth, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const currentPassword = String(req.body?.currentPassword || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Enter a valid new email address.' });
  if (!currentPassword || currentPassword.length > 128) return res.status(400).json({ error: 'Enter your current password to update your email.' });

  const user = await User.findById(req.user.id).select('+passwordHash');
  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) return res.status(401).json({ error: 'Your current password is incorrect.' });
  if (user.email === email) return res.json({ user: { id: user.id, email: user.email }, message: 'This email is already connected to your account.' });

  try {
    user.email = email;
    await user.save();
    res.set('Cache-Control', 'private, no-store').json({ user: { id: user.id, email: user.email }, message: 'Your account email was updated.' });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'An account with this email already exists.' });
    throw error;
  }
});
router.get('/auth/me', requireAuth, (req, res) => res.json({ user: { id: req.user.id, email: req.user.email } }));
router.post('/auth/logout', requireAuth, async (req, res) => { await destroySession(req, res); res.status(204).end(); });

router.get('/weather', async (req, res) => {
  const latitude = Number(req.query.lat), longitude = Number(req.query.lon);
  if (!validCoordinates(latitude, longitude)) return res.status(400).json({ error: 'Valid coordinates are required.' });
  const timezone = String(req.query.tz || 'Asia/Kolkata').slice(0, 64);
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); } catch { return res.status(400).json({ error: 'A valid timezone is required.' }); }
  try {
    res.set('Cache-Control', 'public, max-age=300');
    const forecast = await getWeatherForecast(latitude, longitude, req.query.units === 'F' ? 'F' : 'C', timezone);
    if (forecast.backupProvider || forecast.cacheStatus === 'stale') res.set('X-Weather-Source', forecast.source || forecast.cacheStatus);
    res.json(forecast);
  } catch (error) {
    logProviderFailure('weather', error);
    const limited = /429|rate.?limit/i.test(error?.message || '');
    res.status(502).json({ error: limited ? 'Weather provider has temporarily limited requests. Wait a little and retry; cached forecasts may still be available.' : 'Weather data is temporarily unavailable.' });
  }
});

router.get('/air-quality', async (req, res) => {
  const latitude = Number(req.query.lat), longitude = Number(req.query.lon);
  if (!validCoordinates(latitude, longitude)) return res.status(400).json({ error: 'Valid coordinates are required.' });
  const token = String(process.env.WAQI_TOKEN || '').trim();
  if (!token) return res.status(503).json({ error: 'Live AQI is not configured yet. Add WAQI_TOKEN to the backend environment and redeploy.' });

  // The token stays on the server. Do not move this request to browser JavaScript.
  const url = new URL(`https://api.waqi.info/feed/geo:${latitude};${longitude}/`);
  url.searchParams.set('token', token);
  try {
    const data = await fetchAirQuality(url);
    if (data.status !== 'ok' || !data.data) {
      const detail = String(data.data || data.reason || '').slice(0, 160);
      throw new Error(`WAQI returned ${data.status || 'an invalid response'}${detail ? `: ${detail}` : ''}`);
    }
    const station = data.data.city || {};
    const attributions = Array.isArray(data.data.attributions)
      ? data.data.attributions.map(item => ({ name: String(item?.name || '').slice(0, 120), url: String(item?.url || '').slice(0, 300) })).filter(item => item.name)
      : [];
    const value = {
      usAqi: data.data.aqi ?? null,
      pm25: data.data.iaqi?.pm25?.v ?? null,
      pm10: data.data.iaqi?.pm10?.v ?? null,
      time: data.data.time?.s ?? null,
      stationName: String(station.name || 'Nearest available monitoring station').slice(0, 180),
      stationUrl: String(station.url || '').slice(0, 300),
      attributions,
      source: 'WAQI / AQICN'
    };
    // AQI is live station data: do not serve it from a long-lived cache.
    res.set('Cache-Control', 'no-store').json(value);
  } catch (error) {
    logProviderFailure('air-quality', error);
    res.status(502).json({ error: 'Live AQI data is temporarily unavailable. Please retry in a few minutes.' });
  }
});

router.get('/agriculture/market-price', async (req, res) => {
  const state = String(req.query.state || '').trim().slice(0, 80);
  const district = String(req.query.district || '').trim().slice(0, 80);
  const crop = String(req.query.crop || '').trim().slice(0, 60);
  if (!state || !district || !crop) return res.status(400).json({ error: 'State, district and crop are required for a local mandi lookup.' });
  if (!process.env.DATA_GOV_IN_API_KEY) return res.status(503).json({ error: 'Mandi prices need a free data.gov.in API key. Add DATA_GOV_IN_API_KEY to the backend environment and restart/redeploy.' });
  const cacheKey = `${state.toLowerCase()}|${district.toLowerCase()}|${crop.toLowerCase()}`;
  const cached = mandiPriceCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 30 * 60_000) return res.json(cached.value);
  const url = new URL('https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070');
  url.search = new URLSearchParams({
    'api-key': process.env.DATA_GOV_IN_API_KEY, format: 'json', limit: '1000',
    'filters[state]': state, 'filters[commodity]': crop, 'sort[arrival_date]': 'desc'
  });
  try {
    const response = await fetchJson(url);
    const clean = value => String(value || '').toLowerCase().replace(/district|\b(dt|dist)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    const wantedDistrict = clean(district);
    const rows = (response.records || []).filter(row => {
      const rowDistrict = clean(row.district);
      return rowDistrict && (rowDistrict === wantedDistrict || rowDistrict.includes(wantedDistrict) || wantedDistrict.includes(rowDistrict)) && Number(row.modal_price) > 0;
    });
    if (!rows.length) return res.status(404).json({ error: `No recent ${crop} mandi records found for ${district}, ${state}. Try the district name used by AGMARKNET.` });
    const parseDate = raw => {
      const value = String(raw || '');
      const dmy = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
      return dmy ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : value.slice(0, 10);
    };
    const dates = rows.map(row => parseDate(row.arrival_date)).filter(Boolean).sort();
    const latestDate = dates.at(-1);
    const latestRows = rows.filter(row => parseDate(row.arrival_date) === latestDate);
    const median = values => {
      const nums = values.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
      return nums.length ? (nums.length % 2 ? nums[(nums.length - 1) / 2] : (nums[nums.length / 2 - 1] + nums[nums.length / 2]) / 2) : null;
    };
    const daily = new Map();
    for (const row of rows) {
      const date = parseDate(row.arrival_date);
      const group = daily.get(date) || [];
      group.push(Number(row.modal_price));
      daily.set(date, group);
    }
    const series = [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, prices]) => ({ date, price: median(prices) })).filter(item => item.price != null).slice(-14);
    let outlook = null;
    if (series.length >= 3) {
      const origin = Date.parse(`${series[0].date}T00:00:00Z`);
      const points = series.map(item => ({ x: (Date.parse(`${item.date}T00:00:00Z`) - origin) / 86_400_000, y: item.price }));
      const meanX = points.reduce((sum, p) => sum + p.x, 0) / points.length;
      const meanY = points.reduce((sum, p) => sum + p.y, 0) / points.length;
      const denom = points.reduce((sum, p) => sum + (p.x - meanX) ** 2, 0);
      const slope = denom ? points.reduce((sum, p) => sum + (p.x - meanX) * (p.y - meanY), 0) / denom : 0;
      const currentX = points.at(-1).x;
      const projected = Math.max(0, meanY + slope * (currentX + 7 - meanX));
      const residual = Math.sqrt(points.reduce((sum, p) => sum + (p.y - (meanY + slope * (p.x - meanX))) ** 2, 0) / points.length);
      outlook = { days: 7, low: Math.max(0, Math.round(projected - residual)), high: Math.round(projected + residual), direction: slope > 1 ? 'up' : slope < -1 ? 'down' : 'stable', dataPoints: series.length, note: 'Simple recent-trend scenario, not a guaranteed or official price forecast.' };
    }
    const value = {
      state, district, crop, latestDate,
      modalPrice: Math.round(median(latestRows.map(row => row.modal_price))),
      minPrice: Math.round(median(latestRows.map(row => row.min_price))),
      maxPrice: Math.round(median(latestRows.map(row => row.max_price))),
      marketCount: new Set(latestRows.map(row => row.market).filter(Boolean)).size,
      markets: [...new Set(latestRows.map(row => row.market).filter(Boolean))].slice(0, 5),
      outlook, source: 'AGMARKNET via data.gov.in', unit: '₹/quintal'
    };
    mandiPriceCache.set(cacheKey, { at: Date.now(), value });
    if (mandiPriceCache.size > 250) mandiPriceCache.delete(mandiPriceCache.keys().next().value);
    res.set('Cache-Control', 'public, max-age=1800').json(value);
  } catch (error) {
    logProviderFailure('mandi-price', error);
    res.status(502).json({ error: 'Official mandi price data is temporarily unavailable. Try again later.' });
  }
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

function normalizePlaceQuery(query, language) {
  const suffixes = {
    bn: ['তে', 'এ'],
    ta: ['யில்', 'இல்', 'க்கு'],
    te: ['లో', 'కు'],
    mr: ['मध्ये']
  }[language] || [];
  return query.split(/\s+/).map(token => {
    for (const suffix of suffixes) {
      if (token.length > suffix.length + 2 && token.endsWith(suffix)) return token.slice(0, -suffix.length);
    }
    return token;
  }).join(' ').trim();
}

function assistantIntent(question) {
  if (/baarish|barish|rain|rainfall|बारिश|वर्षा|बरसात|বৃষ্টি|மழை|వర్షం|వాన|पाऊस/i.test(question)) return 'rain';
  if (/temperature|temp|degree|degrees|celsius|fahrenheit|तापमान|डिग्री|ताप|গরম|তাপমাত্রা|வெப்ப|ఉష్ణోగ్రత|तापमान/i.test(question)) return 'temperature';
  if (/humidity|nami|नमी|आर्द्रता|humidity|আর্দ্রতা|ஈரப்பதம்|తేమ/i.test(question)) return 'humidity';
  if (/wind|hawa|havaa|hawae|हवा|आंधी|तूफान|ঝড়|காற்று|గాలి|वारा/i.test(question)) return 'wind';
  if (/ghum|ghoom|tour|trip|travel|outing|picnic|walk|exercise|plan|jaana|jana|jaane|visit|bahar|outside|घूम|घुम|यात्रा|ट्रिप|प्लान|जाना|बाहर/i.test(question)) return 'outing';
  return 'summary';
}

function assistantAnswer({ language, intent, dayName, placeName, min, max, rainChance, rainfall, wind, humidity, thunder, condition, currentTemperature }) {
  const rain = rainChance == null ? '—' : `${rainChance}%`;
  if (language === 'hi') {
    if (intent === 'temperature') return `${dayName} ${placeName} में तापमान लगभग ${min}°C से ${max}°C रहेगा${currentTemperature != null ? `। अभी करीब ${Math.round(currentTemperature)}°C है` : ''}।`;
    if (intent === 'humidity') return `${dayName} ${placeName} में औसत नमी करीब ${humidity ?? '—'}% रहने का अनुमान है। तापमान ${min}°C से ${max}°C के बीच रह सकता है।`;
    if (intent === 'wind') return `${dayName} ${placeName} में हवा की अधिकतम रफ्तार करीब ${wind ?? '—'} km/h रह सकती है${thunder >= 40 ? ` और गरज-बिजली का संकेत ${thunder}% तक है` : ''}।`;
    if (intent === 'outing') {
      const unsafe = (rainChance ?? 0) >= 60 || rainfall >= 5 || thunder >= 40 || (wind ?? 0) >= 35;
      const caution = !unsafe && ((rainChance ?? 0) >= 30 || rainfall >= 1 || (wind ?? 0) >= 25 || max >= 37);
      const verdict = unsafe ? 'घूमने का प्लान टालना या indoor रखना बेहतर रहेगा' : caution ? 'घूमने जा सकते हैं, लेकिन थोड़ा सावधान रहना बेहतर होगा' : 'घूमने का प्लान अच्छा रहेगा';
      return `${dayName} ${placeName} में ${verdict}। तापमान ${min}°C–${max}°C, बारिश की संभावना ${rain}, अनुमानित बारिश ${rainfall} mm और हवा ${wind ?? '—'} km/h तक रह सकती है।`;
    }
    return `${dayName} ${placeName} में ${condition} रहने का अनुमान है। तापमान ${min}°C–${max}°C, बारिश की संभावना ${rain} और अनुमानित बारिश ${rainfall} mm है।`;
  }
  if (intent === 'temperature') return `${dayName} in ${placeName}: about ${min}°C to ${max}°C${currentTemperature != null ? `, currently near ${Math.round(currentTemperature)}°C` : ''}.`;
  if (intent === 'humidity') return `${dayName} in ${placeName}, average humidity is expected to be around ${humidity ?? '—'}%, with temperatures near ${min}°C to ${max}°C.`;
  if (intent === 'wind') return `${dayName} in ${placeName}, wind may reach about ${wind ?? '—'} km/h${thunder >= 40 ? `, with a ${thunder}% thunderstorm signal` : ''}.`;
  if (intent === 'outing') {
    const unsafe = (rainChance ?? 0) >= 60 || rainfall >= 5 || thunder >= 40 || (wind ?? 0) >= 35;
    const caution = !unsafe && ((rainChance ?? 0) >= 30 || rainfall >= 1 || (wind ?? 0) >= 25 || max >= 37);
    const verdict = unsafe ? 'postponing or choosing an indoor plan is better' : caution ? 'an outing is possible, but take precautions' : 'it looks good for an outing';
    return `${dayName} in ${placeName}, ${verdict}. Temperature: ${min}°C–${max}°C; rain chance: ${rain}; expected rain: ${rainfall} mm; wind: up to ${wind ?? '—'} km/h.`;
  }
  return `${dayName} in ${placeName}: ${condition}, ${min}°C–${max}°C, rain chance ${rain}, and around ${rainfall} mm of rain.`;
}

router.post('/assistant', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  const language = ['en', 'hi', 'bn', 'ta', 'te', 'mr'].includes(req.body?.language) ? req.body.language : 'hi';
  const copy = ASSISTANT_TEXT[language];
  if (!question) return res.status(400).json({ error: copy.emptyQuestion });
  const localizedWords = {
    bn: 'আজ আগামীকাল কাল পরশু আবহাওয়া আবহাওয়া বৃষ্টি বৃষ্টির বৃষ্টিপাত হবে হবে কি তে এ এর মধ্যে কেমন তাপমাত্রা বলুন জানাও কত',
    ta: 'இன்று நாளை மறுநாள் நாளை வானிலை மழை பெய்யுமா பெய்யும் இல் பற்றி எப்படி வெப்பநிலை சொல்லுங்கள் கூறுங்கள் என்ன',
    te: 'ఈరోజు ఈ రోజు రేపు ఎల్లుండి వాతావరణం వర్షం వాన పడుతుందా పడుతుంది లో గురించి ఎలా ఉష్ణోగ్రత చెప్పండి ఎంత',
    mr: 'आज उद्या परवा हवामान पाऊस पडेल मध्ये येथे काय कसे कशी तापमान सांगा किती'
  };
  const stopWords = new Set((
    'kal aaj parso tomorrow today day after mein me par ka ki ke ko se kya hogi hoga hoge hai hain ho weather mausam forecast temperature temp degree degrees celsius fahrenheit baarish barish rain rainfall pani batao bataiye bata dena kitna kitni kaisa kaisi rahega rahegi rahe chance thand thandi garmi garam aandhi toofan hawa tez zyada zyaada kam ghumne ghoomne ghum jana jaane jaa travel trip tour outing picnic walk exercise plan visit bahar outside good bad acha accha achhi kharab will it be is there in at please tell me ' +
    'कल आज परसों में मे पर का की के को से क्या होगी होगा होंगे है हैं मौसम पूर्वानुमान तापमान डिग्री बारिश वर्षा बरसात पानी बताओ बताइए बताना कितना कितनी कैसा कैसी रहेगा रहेगी रहेंगे संभावना अगले दिन तेज हवा आंधी तूफान ठंड ठंडी गर्मी गर्म गरम ज्यादा अधिक कम पड़ेगी पड़ेगा मिलेगी मिलेगा घूमने घूम जाना जाएँ यात्रा ट्रिप प्लान बाहर अच्छा अच्छी खराब ' +
    (localizedWords[language] || '')
  ).toLowerCase().split(/\s+/));
  for (const word of 'the a an what where when how like of for city town district state tell me please'.split(/\s+/)) stopWords.add(word);
  const tokens = question.toLowerCase().replace(/[?.,!।;:]/g, ' ').split(/\s+/).filter(Boolean);
  const cleanup = tokens.filter(token => !stopWords.has(token)).join(' ').trim();
  let place = req.body?.place;
  if (cleanup.length >= 2) {
    try {
      let found = await geocode(cleanup, language);
      const normalizedPlace = normalizePlaceQuery(cleanup, language);
      if (!found.length && normalizedPlace !== cleanup) found = await geocode(normalizedPlace, language);
      if (!found.length) found = await geocode(normalizedPlace, 'en');
      if (!found.length) return res.json({ answer: copy.notFound(cleanup) });
      place = found[0];
    } catch { return res.status(502).json({ error: copy.locationError }); }
  }
  if (!place || !validCoordinates(Number(place.latitude), Number(place.longitude))) return res.status(400).json({ error: copy.badPlace });
  const dayAfterTokens = {
    en: ['day', 'after', 'tomorrow'], hi: ['parso', 'परसों'], bn: ['পরশু'],
    ta: ['நாளை', 'மறுநாள்'], te: ['ఎల్లుండి'], mr: ['परवा']
  }[language] || [];
  const tomorrowTokens = {
    en: ['tomorrow'], hi: ['kal', 'कल'], bn: ['আগামীকাল', 'কাল'],
    ta: ['நாளை'], te: ['రేపు'], mr: ['उद्या']
  }[language] || [];
  const isDayAfterTomorrow = dayAfterTokens.length > 1
    ? dayAfterTokens.every(token => tokens.includes(token))
    : tokens.some(token => dayAfterTokens.includes(token));
  const isTomorrow = tokens.some(token => tomorrowTokens.includes(token));
  const dayIndex = isDayAfterTomorrow ? 2 : isTomorrow ? 1 : 0;
  try {
    const timezone = String(req.body?.timezone || 'Asia/Kolkata').slice(0, 64);
    const data = await getWeatherForecast(Number(place.latitude), Number(place.longitude), 'C', timezone);
    const name = place.name || '';
    const dayName = copy.days[dayIndex];
    const rainChance = data.daily.precipitation_probability_max?.[dayIndex] ?? null;
    const rainfall = data.daily.precipitation_sum?.[dayIndex] ?? 0;
    const weather = data.daily.weather_code?.[dayIndex] ?? 0;
    const minValue = data.daily.temperature_2m_min?.[dayIndex];
    const maxValue = data.daily.temperature_2m_max?.[dayIndex];
    if (minValue == null || maxValue == null) return res.status(502).json({ error: copy.noForecast });
    const min = Math.round(minValue);
    const max = Math.round(maxValue);
    const thunder = data.hourly.thunderstorm_probability || [];
    const date = data.daily.time[dayIndex];
    const thunderForDay = Math.max(0, ...thunder.filter((_value, index) => data.hourly.time[index].startsWith(date)));
    const intent = assistantIntent(question);
    const conditions = copy.conditions;
    const condition = [0, 1].includes(weather) ? conditions[0] : weather === 2 ? conditions[1] : weather === 3 ? conditions[2] : [45, 48].includes(weather) ? conditions[3] : [95, 96, 99].includes(weather) ? conditions[5] : [51, 53, 55, 61, 63, 65, 80, 81, 82].includes(weather) ? conditions[4] : conditions[6];
    const placeName = name || place.admin || place.country || '';
    const dayHours = data.hourly.time.reduce((indices, time, index) => time.startsWith(date) ? [...indices, index] : indices, []);
    const values = field => dayHours.map(index => data.hourly[field]?.[index]).filter(Number.isFinite);
    const averageHumidity = values('relative_humidity_2m');
    const humidity = averageHumidity.length ? Math.round(averageHumidity.reduce((sum, value) => sum + value, 0) / averageHumidity.length) : null;
    const winds = values('wind_speed_10m');
    const wind = winds.length ? Math.round(Math.max(...winds)) : Math.round(data.daily.wind_speed_10m_max?.[dayIndex] ?? 0);
    let answer = assistantAnswer({ language, intent, dayName, placeName, min, max, rainChance, rainfall, wind, humidity, thunder: thunderForDay, condition, currentTemperature: dayIndex === 0 ? data.current?.temperature_2m : null });
    if (intent === 'rain' && rainChance != null) answer = rainChance >= 50 ? copy.rain(dayName, placeName, rainChance, rainfall) : copy.lowRain(dayName, placeName, rainChance, rainfall);
    if (thunderForDay >= 40 && intent !== 'wind') answer += copy.storm(thunderForDay);
    res.json({ answer, intent, place, day: date, rainChance, rainfall, humidity, wind, thunderstormProbability: thunderForDay, source: data.source || 'Open-Meteo forecast' });
  } catch { res.status(502).json({ error: copy.forecastError }); }
});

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
router.post('/alerts/dispatch', async (req, res) => {
  const secret = process.env.ALERT_CRON_SECRET || '';
  const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!secret || token.length !== secret.length || !timingSafeEqual(Buffer.from(token), Buffer.from(secret))) return res.status(401).json({ error: 'Unauthorized.' });
  await dispatchAlerts();
  res.json({ ok: true });
});
router.use('/alerts', requireAuth);
router.get('/alerts/status', async (req, res) => {
  const endpoint = String(req.query.endpoint || '');
  const enabled = endpoint ? Boolean(await AlertSubscription.exists({ endpoint, owner: req.user._id, enabled: true })) : false;
  res.json({ enabled });
});
router.get('/alerts/history', async (req, res) => {
  const subscriptions = await AlertSubscription.find({ owner: req.user._id }).select('placeName alertHistory').lean();
  res.json(subscriptions.flatMap(item => (item.alertHistory || []).map(alert => ({ ...alert, placeName: item.placeName }))).sort((a, b) => new Date(b.sentAt) - new Date(a.sentAt)).slice(0, 10));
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
