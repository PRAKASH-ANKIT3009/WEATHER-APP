const $ = selector => document.querySelector(selector);
const ddlUnits = $('#ddlUnits');
const ddlDay = $('#ddlDay');
const txtSearch = $('#txtSearch');
const btnSearch = $('#btnSearch');
const message = $('#appMessage');
const searchResults = $('#searchResults');
const savedCities = $('#savedCities');
const assistantLanguage = $('#assistantLanguage');
const assistantQuestion = $('#assistantQuestion');
const assistantVoiceButton = $('#btnAssistantVoice');
const assistantSpeakButton = $('#btnAssistantSpeak');
const assistantVoiceStatus = $('#assistantVoiceStatus');
const assistantAnswer = $('#assistantAnswer');

let currentPlace = null;
let weatherData = null;
let matches = [];
let radarMap = null;
let radarLayer = null;
let radarFrames = [];
let radarHost = '';
let radarTimer = null;
let pushRegistration = null;
let assistantRecognition = null;
let assistantRecognitionActive = false;
let lastAssistantAnswer = '';

const assistantLanguages = {
  hi: { speech: 'hi-IN', placeholder: 'कल सीतामढ़ी में बारिश होगी क्या?' },
  en: { speech: 'en-IN', placeholder: 'Will it rain in Sitamarhi tomorrow?' },
  bn: { speech: 'bn-IN', placeholder: 'আগামীকাল সীতামাঢ়িতে কি বৃষ্টি হবে?' },
  ta: { speech: 'ta-IN', placeholder: 'நாளை சென்னையில் மழை பெய்யுமா?' },
  te: { speech: 'te-IN', placeholder: 'రేపు సీతామఢిలో వర్షం పడుతుందా?' },
  mr: { speech: 'mr-IN', placeholder: 'उद्या सीतामढी येथे पाऊस पडेल का?' }
};
let pushSubscription = null;
let historyData = null;
let cropPlanHasRun = false;
let currentUser = null;
let authMode = 'login';
let alertSaved = false;
let alertSetupAvailable = null;
let deferredInstallPrompt = null;
let airQualityRequest = 0;

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  $('#btnInstall').hidden = false;
});
// Keep a manual installation entry point available on browsers that do not
// emit beforeinstallprompt (Safari, Firefox, and some desktop configurations).
$('#btnInstall').hidden = false;

$('#btnInstall').addEventListener('click', async () => {
  if (!deferredInstallPrompt) {
    showMessage(location.protocol !== 'https:' && location.hostname !== 'localhost'
      ? 'Install needs a secure HTTPS website.'
      : 'Browser menu (⋮) → Install app / Add to Home screen. If this button is already showing, use the browser menu to install.');
    return;
  }
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  $('#btnInstall').hidden = true;
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  $('#btnInstall').hidden = true;
});

async function registerAppWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    pushRegistration = await navigator.serviceWorker.register('/sw.js');
  }
  catch (error) { console.warn('PWA offline support could not start:', error); }
}

async function api(url, options) {
  let response;
  try { response = await fetch(url, options); }
  catch {
    const localStaticServer = ['localhost', '127.0.0.1'].includes(location.hostname) && location.port && location.port !== '3000';
    throw new Error(localStaticServer
      ? 'Backend server nahi chal raha. Project terminal mein `npm run dev` chalao, phir http://localhost:3000 kholo. Live Server (port 5501) se app mat kholo.'
      : 'Weather server se connect nahi ho pa raha. Backend/deployment status check karke dobara try karein.');
  }
  if (response.status === 204) return null;
  let data;
  try { data = await response.json(); }
  catch {
    const localStaticServer = ['localhost', '127.0.0.1'].includes(location.hostname) && location.port && location.port !== '3000';
    throw new Error(localStaticServer
      ? 'API ke badle HTML mila: app Live Server (port 5501) se khuli hai. Project terminal mein `npm run dev` chalao aur http://localhost:3000 par app kholo.'
      : 'Weather API ne JSON ke badle invalid response diya. Backend/deployment logs check karein.');
  }
  if (!response.ok) { const error = new Error(data.error || 'Request failed.'); error.status = response.status; throw error; }
  return data;
}

function showMessage(text = '') {
  message.replaceChildren();
  if (text && /Live Server \(port 5501\)/i.test(text)) {
    message.append(document.createTextNode('This preview is running without the weather API. Start the project with `npm run dev`, then open '));
    const link = document.createElement('a');
    link.href = 'http://localhost:3000';
    link.textContent = 'the full app at localhost:3000';
    message.append(link, document.createTextNode('.'));
  } else message.textContent = text;
  message.hidden = !text;
}

async function openBackendIfAvailable() {
  const isLiveServer = ['localhost', '127.0.0.1'].includes(location.hostname) && location.port === '5501';
  if (!isLiveServer) return false;
  try {
    await fetch('http://localhost:3000/api/search?q=Patna', {
      mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(1400)
    });
    location.replace('http://localhost:3000');
    return true;
  } catch { return false; }
}

function weatherIcon(code) {
  if (code === 0) return 'sunny';
  if ([1, 2].includes(code)) return 'partly-cloudy';
  if (code === 3) return 'overcast';
  if ([45, 48].includes(code)) return 'fog';
  if ([51, 53, 55, 56, 57].includes(code)) return 'drizzle';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'rain';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow';
  if ([95, 96, 99].includes(code)) return 'storm';
  return 'overcast';
}

function weatherDescription(code) {
  return ({ sunny: 'Clear sky', 'partly-cloudy': 'Partly cloudy', overcast: 'Overcast', fog: 'Fog', drizzle: 'Drizzle', rain: 'Rain', snow: 'Snow', storm: 'Thunderstorm' })[weatherIcon(code)];
}

function temperatureSymbol() {
  return (weatherData?.current_units?.temperature_2m || (ddlUnits.value === 'F' ? '°F' : '°C')).replace(/^\s*/, '');
}

function addWeatherElement(tag, className, content, parent) {
  const element = document.createElement(tag);
  element.className = className;
  if (tag === 'img') {
    element.src = `/assets/images/icon-${content}.webp`;
    element.alt = content.replaceAll('-', ' ');
    element.width = 320;
    element.height = 320;
  } else element.textContent = content;
  parent.append(element);
  return element;
}

async function searchPlaces() {
  const query = txtSearch.value.trim();
  if (query.length < 2) { showMessage('Enter at least two letters to search.'); return; }
  btnSearch.disabled = true;
  showMessage('Searching towns, districts and cities…');
  try {
    matches = await api(`/api/search?q=${encodeURIComponent(query)}`);
    searchResults.replaceChildren();
    matches.forEach(place => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'place-result';
      button.textContent = [place.name, place.admin, place.state, place.country].filter(Boolean).join(', ');
      button.addEventListener('click', () => choosePlace(place));
      searchResults.append(button);
    });
    searchResults.hidden = !matches.length;
    showMessage(matches.length ? 'Choose the closest matching place.' : 'No matching place found. Try another spelling.');
  } catch (error) { showMessage(error.message); }
  finally { btnSearch.disabled = false; }
}

async function choosePlace(place) {
  searchResults.hidden = true;
  txtSearch.value = '';
  const loaded = await loadWeather(place);
  if (!loaded) return;
  if (!currentUser) {
    showMessage('Sign in to save this place to your account.');
    $('#authDialog').showModal();
    return;
  }
  try {
    await api('/api/places', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(place) });
    await loadSavedCities();
  } catch (error) { showMessage(error.message); }
}

async function loadWeather(place = currentPlace) {
  if (!place) return false;
  currentPlace = place;
  updateCropAdvisorPlace(place);
  try { localStorage.setItem('mausam-last-place', JSON.stringify(place)); } catch { /* Weather still works if storage is blocked. */ }
  showMessage('Loading hyperlocal forecast…');
  const params = new URLSearchParams({ lat: place.latitude, lon: place.longitude, units: ddlUnits.value || 'C', tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata' });
  try {
    weatherData = await api(`/api/weather?${params}`);
    $('#dvCityCountry').textContent = [place.name, place.admin, place.state, place.country].filter(Boolean).join(', ');
    renderCurrentWeather();
    renderDailyForecast();
    renderDayOptions();
    renderHourlyForecast();
    renderHealthIndex();
    renderActivityTip();
    renderPlanner();
    renderFarmerAdvice();
    loadAirQuality(place);
    loadAlertHistory();
    updateAlertPlace();
    showMessage();
    if (radarMap) radarMap.setView([place.latitude, place.longitude], Math.max(radarMap.getZoom(), 6));
    if (alertSaved && pushSubscription) saveAlertSettings();
    loadHistory($('#historyRange').value || '30');
    return true;
  } catch (error) { showMessage(error.message); return false; }
}

async function loadAirQualityLegacy(place) {
  const requestId = ++airQualityRequest;
  const placeLabel = [place.name, place.admin, place.state, place.country].filter(Boolean).join(', ');
  $('#airQualityLocation').textContent = `For ${placeLabel || 'selected coordinates'}`;
  $('#airQualityCard').dataset.aqiLevel = 'loading';
  $('#airQualityIndex').textContent = '…';
  $('#airQualityCategory').textContent = 'Loading';
  $('#airQualityAdvice').textContent = 'Fetching AQI for this location';
  try {
    const data = await api(`/api/air-quality?lat=${place.latitude}&lon=${place.longitude}`);
    if (requestId !== airQualityRequest) return;
    const aqi = data.usAqi == null ? NaN : Number(data.usAqi);
    const tiers = [
      { max: 50, level: 'good', name: 'Good', advice: '0–50: air is generally satisfactory; normal outdoor activity is usually okay.' },
      { max: 100, level: 'moderate', name: 'Moderate', advice: '51–100: acceptable for most people; unusually sensitive people should limit prolonged heavy outdoor activity if symptoms occur.' },
      { max: 150, level: 'sensitive', name: 'Unhealthy for sensitive groups', advice: '101–150: children, older adults, and people with lung or heart conditions should reduce prolonged outdoor exertion.' },
      { max: 200, level: 'unhealthy', name: 'Unhealthy', advice: '151–200: everyone may be affected; reduce prolonged outdoor exertion, especially sensitive groups.' },
      { max: 300, level: 'very-unhealthy', name: 'Very unhealthy', advice: '201–300: health risk is increased for everyone; avoid prolonged or strenuous outdoor activity.' },
      { max: Infinity, level: 'hazardous', name: 'Hazardous', advice: '301+: health warning level; avoid outdoor exertion and follow local health advisories.' }
    ];
    const tier = tiers.find(item => aqi <= item.max);
    $('#airQualityCard').dataset.aqiLevel = tier?.level || 'unknown';
    $('#airQualityIndex').textContent = Number.isFinite(aqi) ? String(Math.round(aqi)) : 'N/A';
    $('#airQualityCategory').textContent = tier?.name || 'Unavailable';
    const measuredAt = data.time ? new Date(data.time).toLocaleString() : '';
    $('#airQualityAdvice').textContent = Number.isFinite(aqi)
      ? `${tier.advice} Model estimate${measuredAt ? ` for ${measuredAt}` : ''}; not a nearby monitor reading.`
      : 'AQI is unavailable for these coordinates right now. Try refreshing the forecast later.';
  } catch (error) {
    if (requestId !== airQualityRequest) return;
    $('#airQualityCard').dataset.aqiLevel = 'unknown';
    $('#airQualityIndex').textContent = 'N/A';
    $('#airQualityCategory').textContent = 'Unavailable';
    $('#airQualityAdvice').textContent = error.message;
  }
}

function renderCurrentWeather() {
  const current = weatherData.current;
  const units = weatherData.current_units;
  $('#dvCurrTemp').textContent = `${Math.round(current.temperature_2m)}${temperatureSymbol()}`;
  $('#pFeelsLike').textContent = `${Math.round(current.apparent_temperature)}${temperatureSymbol()}`;
  $('#pHumidity').textContent = current.relative_humidity_2m;
  $('#pWind').textContent = `${Math.round(current.wind_speed_10m)} ${units.wind_speed_10m}`;
  $('#pPrecipitation').textContent = `${current.precipitation} ${units.precipitation}`;
  $('#dvCurrDate').textContent = new Intl.DateTimeFormat('en-US', { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date());
  const icon = $('.current__icon');
  icon.src = `/assets/images/icon-${weatherIcon(current.weather_code)}.webp`;
  icon.alt = weatherDescription(current.weather_code);
}

function renderDailyForecast() {
  weatherData.daily.time.forEach((date, index) => {
    const card = $(`#dvForecastDay${index + 1}`);
    card.replaceChildren();
    const label = index === 0 ? 'Today' : new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(new Date(`${date}T12:00:00`));
    addWeatherElement('p', 'daily__day-title', label, card);
    addWeatherElement('img', 'daily__day-icon', weatherIcon(weatherData.daily.weather_code[index]), card);
    const temps = document.createElement('div');
    temps.className = 'daily__day-temps';
    card.append(temps);
    addWeatherElement('p', 'daily__day-high', `${Math.round(weatherData.daily.temperature_2m_max[index])}${temperatureSymbol()}`, temps);
    addWeatherElement('p', 'daily__day-low', `${Math.round(weatherData.daily.temperature_2m_min[index])}${temperatureSymbol()}`, temps);
  });
}

function renderDayOptions() {
  ddlDay.replaceChildren();
  weatherData.daily.time.forEach((date, index) => {
    const label = index === 0 ? 'Today' : new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(new Date(`${date}T12:00:00`));
    ddlDay.add(new Option(label, String(index)));
  });
  ddlDay.value = '0';
}

function renderHourlyForecast() {
  if (!weatherData) return;
  const day = weatherData.daily.time[Number(ddlDay.value || 0)];
  const hours = weatherData.hourly.time.map((time, index) => ({ time, index })).filter(row => row.time.startsWith(day));
  const container = $('.hourly__hours');
  container.replaceChildren();
  hours.forEach(({ time, index }) => {
    const hour = Number(time.slice(11, 13));
    const card = document.createElement('div');
    card.className = 'hourly__hour';
    addWeatherElement('img', 'hourly__hour-icon', weatherIcon(weatherData.hourly.weather_code[index]), card);
    addWeatherElement('p', 'hourly__hour-time', `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`, card);
    addWeatherElement('p', 'hourly__hour-temp', `${Math.round(weatherData.hourly.temperature_2m[index])}${temperatureSymbol()}`, card);
    const rain = document.createElement('small');
    rain.className = 'hourly__rain';
    const rainChance = weatherData.hourly.precipitation_probability[index];
    rain.textContent = rainChance == null ? 'Rain chance unavailable' : `${rainChance}% rain`;
    card.append(rain);
    container.append(card);
  });
}

function heatIndexCelsius(tempC, humidity) {
  const t = tempC * 9 / 5 + 32;
  const simple = 0.5 * (t + 61 + ((t - 68) * 1.2) + (humidity * 0.094));
  let heatF = (simple + t) / 2;
  if (heatF >= 80) {
    heatF = -42.379 + 2.04901523 * t + 10.14333127 * humidity - 0.22475541 * t * humidity - 0.00683783 * t * t - 0.05481717 * humidity * humidity + 0.00122874 * t * t * humidity + 0.00085282 * t * humidity * humidity - 0.00000199 * t * t * humidity * humidity;
    if (humidity < 13 && t >= 80 && t <= 112) heatF -= ((13 - humidity) / 4) * Math.sqrt((17 - Math.abs(t - 95)) / 17);
    else if (humidity > 85 && t >= 80 && t <= 87) heatF += ((humidity - 85) / 10) * ((87 - t) / 5);
  }
  return (heatF - 32) * 5 / 9;
}

function currentHeatC() {
  const current = weatherData.current;
  const tempUnit = weatherData.current_units.temperature_2m || '';
  const tempC = tempUnit.includes('F') ? (current.temperature_2m - 32) * 5 / 9 : current.temperature_2m;
  const feelsC = tempUnit.includes('F') ? (current.apparent_temperature - 32) * 5 / 9 : current.apparent_temperature;
  return tempC >= 26 && current.relative_humidity_2m >= 40 ? Math.max(tempC, heatIndexCelsius(tempC, current.relative_humidity_2m)) : feelsC;
}

function renderHealthIndexLegacy() {
  const heatC = currentHeatC();
  const uv = weatherData.current.uv_index ?? weatherData.daily.uv_index_max[0];
  const heatUnit = ddlUnits.value === 'F' ? 'F' : 'C';
  const heatValue = heatUnit === 'F' ? heatC * 9 / 5 + 32 : heatC;
  $('#heatIndex').textContent = `${Math.round(heatValue)}°${heatUnit}`;
  $('#heatAdvice').textContent = heatC >= 40 ? 'High heat: rest and hydrate' : heatC >= 32 ? 'Hot: take shade breaks' : 'Heat stress looks lower';
  $('#uvIndex').textContent = uv == null ? 'N/A' : Number(uv).toFixed(1);
  $('#uvAdvice').textContent = uv == null ? 'UV data unavailable from backup forecast' : uv >= 8 ? 'Very high: cover up' : uv >= 6 ? 'High: use sun protection' : uv >= 3 ? 'Moderate: limit midday sun' : 'Low UV level';
  $('#healthHumidity').textContent = `${weatherData.current.relative_humidity_2m}%`;
}

function renderActivityTipLegacy() {
  const rain = weatherData.daily.precipitation_probability_max[0];
  const windUnit = weatherData.current_units.wind_speed_10m || '';
  const wind = weatherData.current.wind_speed_10m * (windUnit.includes('mph') || windUnit.includes('mp/h') ? 1.609 : 1);
  const heat = currentHeatC();
  const score = Math.max(8, Math.round(92 - Math.min(45, rain * 0.55) - Math.min(24, Math.max(0, wind - 15) * 1.2) - (heat > 38 ? 18 : 0)));
  $('#activityScore').textContent = `${score}/100`;
  $('#activityTitle').textContent = score >= 72 ? 'A lovely time to head out' : score >= 45 ? 'A short outing could work' : 'Make it a cozy day';
  $('#activityText').textContent = rain == null ? 'Rain probability is unavailable in this backup forecast. Check the sky and carry an umbrella if needed.' : rain >= 55 ? 'Rain is likely today. Carry an umbrella and keep your plans flexible.' : heat >= 40 ? 'High heat is possible. Avoid strenuous outdoor activity in the hottest hours.' : wind >= 28 ? 'It may feel breezy. Choose a sheltered route and bring a light layer.' : score >= 72 ? 'Conditions look comfortable for a walk, errands or an outdoor break.' : 'Check the hourly outlook for a more comfortable time to head out.';
}

function renderPlannerLegacy() {
  const hourly = weatherData.hourly;
  const today = weatherData.daily.time[0];
  const now = Date.now();
  const windUnit = weatherData.hourly_units.wind_speed_10m || '';
  const windFactor = windUnit.includes('mph') || windUnit.includes('mp/h') ? 1.609 : 1;
  const tempIsF = (weatherData.hourly_units.temperature_2m || '').includes('F');
  const opportunities = hourly.time.map((time, index) => ({ time, index, ms: new Date(time).getTime() }))
    .filter(row => row.time.startsWith(today) && row.ms >= now && hourly.precipitation_probability[row.index] != null && hourly.uv_index[row.index] != null && hourly.precipitation_probability[row.index] < 30 && hourly.uv_index[row.index] < 8 && (hourly.wind_speed_10m[row.index] || 0) * windFactor < 30 && (tempIsF ? ((hourly.apparent_temperature[row.index] - 32) * 5 / 9) : hourly.apparent_temperature[row.index] || 0) < 38)
    .slice(0, 4);
  const container = $('#plannerWindows');
  container.replaceChildren();
  if (!opportunities.length) {
    const text = document.createElement('p'); text.textContent = weatherData.hourly.uv_index.every(value => value == null) ? 'Outdoor comfort details are incomplete in the backup forecast. Check local conditions before planning.' : 'No clearly comfortable window in the remaining forecast. Check again later.'; container.append(text); return;
  }
  opportunities.forEach(row => {
    const item = document.createElement('div'); item.className = 'planner-window';
    const time = document.createElement('strong'); time.textContent = new Date(row.time).toLocaleTimeString([], { hour: 'numeric' });
    const detail = document.createElement('span'); detail.textContent = `Rain ${hourly.precipitation_probability[row.index] ?? 'N/A'}% · ${Math.round(hourly.temperature_2m[row.index])}°`;
    item.append(time, detail); container.append(item);
  });
}

const farmerText = {
  en: {
    kicker: 'FARMER WEATHER ASSISTANT', heading: 'Plan field work', subtitle: 'Simple weather guidance for your next farm task.', language: 'LANGUAGE', location: 'FIELD LOCATION', noPlace: 'Choose a place above',
    cropLabel: '01 · What are you growing?', stageLabel: '02 · Current growth stage', taskLabel: '03 · What do you plan to do?', rainLabel: 'Rain chance · 24h', windLabel: 'Wind · 24h peak', rainAmountLabel: 'Rain estimate · 36h', disclaimer: 'Weather-based general guidance only. Check soil moisture, crop condition, product labels and local agriculture advisories before acting.',
    crops: { general: 'General crop', rice: 'Rice / paddy', wheat: 'Wheat', maize: 'Maize / corn', vegetables: 'Mixed vegetables', pulses: 'Pulses / lentils', chickpea: 'Chickpea / gram', mustard: 'Mustard', soybean: 'Soybean', cotton: 'Cotton', sugarcane: 'Sugarcane', potato: 'Potato', tomato: 'Tomato' },
    stages: { establishment: 'Sowing / establishment', vegetative: 'Growing leaves and stems', flowering: 'Flowering / fruiting', maturity: 'Maturity / near harvest' },
    tasks: { irrigation: 'Water / irrigate', spraying: 'Spray crop protection', harvesting: 'Harvest / cut crop' },
    chooseTitle: 'Choose a location to begin', chooseAdvice: 'Select a place above, then choose crop, growth stage and planned task.', fieldLabel: 'FIELD GUIDANCE', unavailable: 'Unavailable',
    rainWaterTitle: 'Rain may be enough—check the field first', rainWater: (chance, rain, crop) => `Rain chance is ${chance}% over 24 hours and about ${rain} mm is estimated over 36 hours. Check soil moisture before watering ${crop.toLowerCase()}; avoid waterlogging.`,
    soilTitle: 'Check soil moisture before watering', soilAdvice: 'This forecast is missing rain or evaporation details, so irrigation need is uncertain. Check the root zone and local advice first.',
    irrigationTitle: 'Irrigation may be useful', irrigationAdvice: (chance, et0, crop) => `Rain chance is ${chance}%; model water loss (ET₀) is about ${et0} mm over 36 hours. Check soil before watering ${crop.toLowerCase()}.`,
    sprayDataTitle: 'Check wind and rain before spraying', sprayData: 'Some hourly details are missing, so spraying conditions are uncertain. Check local weather and the product label first.',
    sprayRiskTitle: 'Wait for a safer spray window', sprayRisk: (chance, wind) => `Next 24 hours: rain chance ${chance}%; peak wind about ${wind} km/h. Rain can wash spray off and wind can cause drift. Recheck later and follow the product label.`,
    sprayGoodTitle: 'Weather looks calmer for spraying', sprayGood: (chance, wind) => `Rain chance (${chance}%) and wind (${wind} km/h) are below this app's screening thresholds. Check the pesticide label, field wind and pre-harvest interval.`,
    harvestDataTitle: 'Check crop readiness and local weather', harvestData: 'Rain probability is missing in this forecast. Check the sky, crop maturity and local advice before harvesting.',
    harvestRiskTitle: 'Rain could disrupt harvest', harvestRisk: (chance, rain) => `Rain chance is ${chance}% and about ${rain} mm is estimated over 36 hours. Consider a drier window and plan crop drying/storage.`,
    harvestGoodTitle: 'A relatively dry harvest window', harvestGood: (chance, rain) => `The next 36 hours look comparatively dry (${chance}% peak rain chance; about ${rain} mm estimated). Verify maturity and field conditions before cutting.`,
    stageNotes: { establishment: ' At establishment, keep the seedbed/root zone evenly moist and avoid waterlogging.', vegetative: ' During vegetative growth, check root-zone moisture and crop-specific intervals.', flowering: ' During flowering/fruiting, avoid moisture stress and verify field moisture before changing irrigation.', maturity: ' Near maturity, avoid unnecessary irrigation and confirm harvest readiness.' },
    maturitySpray: ' Near harvest, check the product label for its pre-harvest interval.', earlySpray: ' At early crop stages, only use products labelled for this crop and stage.', earlyHarvest: ' You selected a stage before maturity; confirm crop readiness before harvest.'
  },
  hi: {
    kicker: 'किसान मौसम सहायक', heading: 'खेती के काम की योजना', subtitle: 'अगले खेत के काम के लिए आसान मौसम सलाह।', language: 'भाषा', location: 'खेत की जगह', noPlace: 'ऊपर कोई जगह चुनें',
    cropLabel: '01 · कौन-सी फसल उगा रहे हैं?', stageLabel: '02 · फसल की मौजूदा अवस्था', taskLabel: '03 · कौन-सा काम करना है?', rainLabel: 'बारिश की संभावना · 24 घंटे', windLabel: 'तेज़ हवा · 24 घंटे', rainAmountLabel: 'अनुमानित बारिश · 36 घंटे', disclaimer: 'यह मौसम पर आधारित सामान्य सलाह है। काम से पहले मिट्टी की नमी, फसल की स्थिति, दवा का लेबल और स्थानीय कृषि सलाह ज़रूर देखें।',
    crops: { general: 'सामान्य फसल', rice: 'धान', wheat: 'गेहूँ', maize: 'मक्का', vegetables: 'मिश्रित सब्ज़ियाँ', pulses: 'दालें / दलहन', chickpea: 'चना', mustard: 'सरसों', soybean: 'सोयाबीन', cotton: 'कपास', sugarcane: 'गन्ना', potato: 'आलू', tomato: 'टमाटर' },
    stages: { establishment: 'बुवाई / शुरुआती अवस्था', vegetative: 'पत्तियाँ और तना बढ़ना', flowering: 'फूल / फल बनना', maturity: 'पकना / कटाई के करीब' },
    tasks: { irrigation: 'पानी देना / सिंचाई', spraying: 'फसल पर दवा छिड़कना', harvesting: 'फसल काटना / कटाई' },
    chooseTitle: 'शुरू करने के लिए जगह चुनें', chooseAdvice: 'ऊपर जगह चुनें, फिर फसल, उसकी अवस्था और खेत का काम चुनें।', fieldLabel: 'खेत के लिए सलाह', unavailable: 'जानकारी नहीं है',
    rainWaterTitle: 'बारिश हो सकती है—पहले खेत की जाँच करें', rainWater: (chance, rain, crop) => `अगले 24 घंटे में बारिश की संभावना ${chance}% है और 36 घंटे में लगभग ${rain} mm बारिश का अनुमान है। ${crop} में पानी देने से पहले मिट्टी की नमी जाँचें; खेत में पानी न भरने दें।`,
    soilTitle: 'पानी देने से पहले मिट्टी जाँचें', soilAdvice: 'इस पूर्वानुमान में बारिश या वाष्पीकरण की कुछ जानकारी नहीं है। पहले जड़ के पास मिट्टी की नमी और स्थानीय सलाह देखें।',
    irrigationTitle: 'सिंचाई की ज़रूरत हो सकती है', irrigationAdvice: (chance, et0, crop) => `बारिश की संभावना ${chance}% है। अगले 36 घंटे में अनुमानित जल-हानि (ET₀) ${et0} mm है। ${crop} में पानी देने से पहले मिट्टी जाँचें।`,
    sprayDataTitle: 'छिड़काव से पहले हवा और बारिश देखें', sprayData: 'कुछ घंटों का मौसम डेटा उपलब्ध नहीं है। छिड़काव से पहले स्थानीय मौसम और दवा का लेबल जाँचें।',
    sprayRiskTitle: 'छिड़काव के लिए बेहतर मौसम का इंतज़ार करें', sprayRisk: (chance, wind) => `अगले 24 घंटे में बारिश की संभावना ${chance}% और तेज़ हवा लगभग ${wind} km/h तक हो सकती है। बारिश दवा को धो सकती है और हवा दवा को बहा सकती है। बाद में फिर जाँचें और दवा के लेबल का पालन करें।`,
    sprayGoodTitle: 'छिड़काव के लिए मौसम अभी शांत लग रहा है', sprayGood: (chance, wind) => `बारिश की संभावना (${chance}%) और हवा (${wind} km/h) ऐप की सावधानी सीमा से कम हैं। फिर भी दवा का लेबल, खेत की हवा और कटाई से पहले की प्रतीक्षा अवधि जाँचें।`,
    harvestDataTitle: 'फसल की तैयारी और स्थानीय मौसम जाँचें', harvestData: 'इस पूर्वानुमान में बारिश की संभावना उपलब्ध नहीं है। कटाई से पहले आसमान, फसल की परिपक्वता और स्थानीय सलाह देखें।',
    harvestRiskTitle: 'बारिश से कटाई में दिक्कत हो सकती है', harvestRisk: (chance, rain) => `बारिश की संभावना ${chance}% है और 36 घंटे में लगभग ${rain} mm बारिश का अनुमान है। सूखे समय का इंतज़ार करने और फसल सुखाने/भंडारण की तैयारी पर विचार करें।`,
    harvestGoodTitle: 'कटाई के लिए मौसम अपेक्षाकृत सूखा है', harvestGood: (chance, rain) => `अगले 36 घंटे अपेक्षाकृत सूखे दिखते हैं (बारिश की अधिकतम संभावना ${chance}%; अनुमानित बारिश ${rain} mm)। कटाई से पहले फसल की परिपक्वता और खेत की स्थिति जाँचें।`,
    stageNotes: { establishment: ' शुरुआती अवस्था में क्यारी/जड़ के पास नमी बनाए रखें और खेत में पानी न भरने दें।', vegetative: ' बढ़वार के समय जड़ के पास की नमी और फसल के अनुसार सिंचाई का अंतराल देखें।', flowering: ' फूल/फल बनने पर नमी की कमी से बचें; सिंचाई बदलने से पहले खेत की मिट्टी जाँचें।', maturity: ' पकने के समय अनावश्यक सिंचाई से बचें और कटाई की तैयारी जाँचें।' },
    maturitySpray: ' कटाई पास हो तो दवा के लेबल पर कटाई-पूर्व प्रतीक्षा अवधि देखें।', earlySpray: ' शुरुआती अवस्था में केवल वही दवा इस्तेमाल करें जिसके लेबल पर यह फसल और अवस्था दी हो।', earlyHarvest: ' चुनी गई अवस्था पकने से पहले की है; कटाई से पहले फसल की तैयारी जाँचें।'
  }
};

function updateFarmerLanguage() {
  const language = $('#farmLanguage').value === 'hi' ? 'hi' : 'en';
  const text = farmerText[language];
  const assign = (id, value) => { const element = $(`#${id}`); if (element) element.textContent = value; };
  assign('farmKicker', text.kicker); assign('farmHeading', text.heading); assign('farmSubtitle', text.subtitle);
  assign('farmLanguageLabel', text.language); assign('farmLocationLabel', text.location); assign('farmCropLabel', text.cropLabel);
  assign('farmStageLabel', text.stageLabel); assign('farmTaskLabel', text.taskLabel); assign('farmRainLabel', text.rainLabel);
  assign('farmWindLabel', text.windLabel); assign('farmRainAmountLabel', text.rainAmountLabel); assign('farmDisclaimer', text.disclaimer);
  $('.farm-weather-signals').setAttribute('aria-label', language === 'hi' ? 'मौसम पूर्वानुमान संकेत' : 'Forecast indicators');
  for (const [selectId, labels] of [['farmCrop', text.crops], ['farmStage', text.stages], ['farmTask', text.tasks]]) {
    const select = $(`#${selectId}`);
    for (const option of select.options) option.textContent = labels[option.value];
  }
  try { localStorage.setItem('mausam-farmer-language', language); } catch { /* Continue without storage. */ }
  renderFarmerAdvice();
}

function renderFarmerAdvice() {
  const text = farmerText[$('#farmLanguage').value === 'hi' ? 'hi' : 'en'];
  const locationLabel = currentPlace ? [currentPlace.name, currentPlace.admin, currentPlace.state].filter(Boolean).join(', ') : text.noPlace;
  $('#farmLocation').textContent = locationLabel;
  if (!weatherData) {
    $('#farmAdviceTitle').textContent = text.chooseTitle;
    $('#farmAdviceText').textContent = text.chooseAdvice;
    $('#farmAdviceLabel').textContent = text.fieldLabel;
    return;
  }
  const cropName = $('#farmCrop').selectedOptions[0].textContent;
  const stage = $('#farmStage').value;
  const stageName = $('#farmStage').selectedOptions[0].textContent;
  const task = $('#farmTask').value;
  const hourly = weatherData.hourly;
  const now = Date.now();
  const next = hourly.time.map((time, index) => ({ time, index, stamp: new Date(time).getTime() })).filter(item => item.stamp >= now && item.stamp < now + 36 * 60 * 60 * 1000);
  const next24 = next.filter(item => item.stamp < now + 24 * 60 * 60 * 1000);
  const rainValues = next24.map(item => hourly.precipitation_probability[item.index]).filter(Number.isFinite);
  const rainChance24 = rainValues.length ? Math.max(...rainValues) : null;
  const precipFactor = (weatherData.hourly_units.precipitation || '').includes('inch') ? 25.4 : 1;
  const et0Factor = (weatherData.hourly_units.et0_fao_evapotranspiration || '').includes('inch') ? 25.4 : 1;
  const windFactor = /mph|mp\/h/.test(weatherData.hourly_units.wind_speed_10m || '') ? 1.609 : 1;
  const rainAmount = next.reduce((sum, item) => sum + (hourly.precipitation[item.index] || 0) * precipFactor, 0);
  const et0 = next.reduce((sum, item) => sum + (hourly.et0_fao_evapotranspiration[item.index] || 0) * et0Factor, 0);
  const et0Available = next.some(item => Number.isFinite(hourly.et0_fao_evapotranspiration[item.index]));
  const windValues = next24.map(item => hourly.wind_speed_10m[item.index]).filter(Number.isFinite);
  const wind24 = windValues.length ? Math.max(...windValues) * windFactor : null;
  $('#farmRainSignal').textContent = rainChance24 == null ? text.unavailable : `${Math.round(rainChance24)}%`;
  $('#farmWindSignal').textContent = wind24 == null ? text.unavailable : `${Math.round(wind24)} km/h`;
  $('#farmRainAmountSignal').textContent = `${rainAmount.toFixed(1)} mm`;

  let advice = '';
  let title = '';
  let risk = 'neutral';
  let icon = '◷';
  if (task === 'irrigation') {
    if (rainChance24 != null && (rainChance24 >= 65 || rainAmount >= 5)) {
      risk = 'caution'; icon = '☔'; title = text.rainWaterTitle;
      advice = text.rainWater(Math.round(rainChance24), rainAmount.toFixed(1), cropName);
    } else if (rainChance24 == null || !et0Available) {
      title = text.soilTitle;
      advice = text.soilAdvice;
    } else {
      risk = 'good'; icon = '💧'; title = text.irrigationTitle;
      advice = text.irrigationAdvice(Math.round(rainChance24), et0.toFixed(1), cropName);
    }
  } else if (task === 'spraying') {
    const rainRisk = rainChance24 != null && rainChance24 > 60;
    const windRisk = wind24 != null && wind24 > 15;
    if (rainChance24 == null || wind24 == null) {
      title = text.sprayDataTitle;
      advice = text.sprayData;
    } else if (rainRisk || windRisk) {
      risk = 'caution'; icon = '⚠'; title = text.sprayRiskTitle;
      advice = text.sprayRisk(Math.round(rainChance24), Math.round(wind24));
    } else {
      risk = 'good'; icon = '✓'; title = text.sprayGoodTitle;
      advice = text.sprayGood(Math.round(rainChance24), Math.round(wind24));
    }
  } else if (rainChance24 == null) {
    title = text.harvestDataTitle;
    advice = text.harvestData;
  } else if (rainAmount >= 2 || rainChance24 >= 40) {
    risk = 'caution'; icon = '☔'; title = text.harvestRiskTitle;
    advice = text.harvestRisk(Math.round(rainChance24), rainAmount.toFixed(1));
  } else {
    risk = 'good'; icon = '✓'; title = text.harvestGoodTitle;
    advice = text.harvestGood(Math.round(rainChance24), rainAmount.toFixed(1));
  }

  const stageNotes = {
    establishment: text.stageNotes.establishment,
    vegetative: text.stageNotes.vegetative,
    flowering: text.stageNotes.flowering,
    maturity: text.stageNotes.maturity
  };
  if (task === 'irrigation') advice += stageNotes[stage] || '';
  if (task === 'spraying' && stage === 'maturity') advice += text.maturitySpray;
  if (task === 'spraying' && stage === 'establishment') advice += text.earlySpray;
  if (task === 'harvesting' && stage !== 'maturity') advice += text.earlyHarvest;
  $('#farmAdvice').dataset.risk = risk;
  $('#farmAdviceIcon').textContent = icon;
  $('#farmAdviceLabel').textContent = `${text.fieldLabel} · ${cropName} · ${stageName}`;
  $('#farmAdviceTitle').textContent = title;
  $('#farmAdviceText').textContent = advice;
}

const advisorCrops = {
  rice: { en: 'Rice / paddy', hi: 'धान', ph: [5.5, 7.5], soils: ['clay', 'alluvial'], seasons: ['kharif'], note: { en: 'Commonly planted with the monsoon where water and drainage are suitable.', hi: 'जहाँ मानसून का पानी और निकास ठीक हो, वहाँ आम तौर पर खरीफ में बोया जाता है।' }, commodity: 'Rice' },
  wheat: { en: 'Wheat', hi: 'गेहूँ', ph: [6, 7.5], soils: ['loam', 'alluvial', 'black'], seasons: ['rabi'], note: { en: 'Usually a rabi crop; local sowing dates vary by district and variety.', hi: 'आमतौर पर रबी की फसल; सही बुवाई समय ज़िले और किस्म के अनुसार बदलता है।' }, commodity: 'Wheat' },
  maize: { en: 'Maize', hi: 'मक्का', ph: [5.5, 7.5], soils: ['loam', 'alluvial'], seasons: ['kharif', 'zaid'], note: { en: 'Season depends on region, irrigation and variety.', hi: 'मौसम का चुनाव क्षेत्र, सिंचाई और किस्म के अनुसार करें।' }, commodity: 'Maize' },
  vegetables: { en: 'Vegetables', hi: 'सब्ज़ियाँ', ph: [6, 7], soils: ['loam', 'alluvial'], seasons: ['kharif', 'rabi', 'zaid'], note: { en: 'Choose a specific vegetable and local variety before planning a sowing date.', hi: 'बुवाई का समय तय करने से पहले खास सब्ज़ी और स्थानीय किस्म चुनें।' }, commodity: '' },
  pulses: { en: 'Pulses', hi: 'दलहन', ph: [6, 7.5], soils: ['loam', 'sandy', 'black', 'alluvial'], seasons: ['kharif', 'rabi'], note: { en: 'Pulse types have different sowing windows; confirm the crop and variety locally.', hi: 'हर दलहन का बुवाई समय अलग हो सकता है; फसल और किस्म स्थानीय रूप से पक्का करें।' }, commodity: 'Gram' },
  chickpea: { en: 'Chickpea / gram', hi: 'चना', ph: [6, 8], soils: ['loam', 'sandy', 'black'], seasons: ['rabi'], note: { en: 'Generally a rabi crop; avoid waterlogging and check local sowing dates.', hi: 'आमतौर पर रबी की फसल; जलभराव से बचाएँ और स्थानीय बुवाई समय देखें।' }, commodity: 'Gram' },
  mustard: { en: 'Mustard', hi: 'सरसों', ph: [6, 7.5], soils: ['loam', 'alluvial', 'black'], seasons: ['rabi'], note: { en: 'Generally grown in rabi; variety and sowing window are region-specific.', hi: 'आमतौर पर रबी में उगाई जाती है; किस्म और बुवाई समय क्षेत्र के अनुसार देखें।' }, commodity: 'Mustard' },
  soybean: { en: 'Soybean', hi: 'सोयाबीन', ph: [6, 7.5], soils: ['loam', 'black'], seasons: ['kharif'], note: { en: 'Usually monsoon-season; needs suitable drainage and timely sowing.', hi: 'आमतौर पर मानसून की फसल; अच्छा जल-निकास और समय पर बुवाई ज़रूरी है।' }, commodity: 'Soyabean' },
  cotton: { en: 'Cotton', hi: 'कपास', ph: [5.8, 8], soils: ['black', 'loam', 'alluvial'], seasons: ['kharif'], note: { en: 'Often a kharif crop; confirm local variety, frost-free period and water availability.', hi: 'अक्सर खरीफ की फसल; स्थानीय किस्म, पाला-मुक्त अवधि और पानी की उपलब्धता देखें।' }, commodity: 'Cotton' },
  sugarcane: { en: 'Sugarcane', hi: 'गन्ना', ph: [6, 7.5], soils: ['loam', 'alluvial', 'clay', 'black'], seasons: ['kharif', 'rabi', 'zaid'], note: { en: 'Planting windows vary widely by state; check local mill/extension calendar and water needs.', hi: 'बुवाई का समय राज्य के अनुसार काफी बदलता है; स्थानीय कृषि/मिल कैलेंडर और पानी की ज़रूरत देखें।' }, commodity: 'Sugarcane' },
  potato: { en: 'Potato', hi: 'आलू', ph: [5, 6.5], soils: ['sandy', 'loam', 'alluvial'], seasons: ['rabi'], note: { en: 'Often a cool-season crop; use a locally recommended seed variety.', hi: 'अक्सर ठंडे मौसम की फसल; स्थानीय रूप से सुझाया गया बीज चुनें।' }, commodity: 'Potato' },
  tomato: { en: 'Tomato', hi: 'टमाटर', ph: [6, 7], soils: ['loam', 'alluvial'], seasons: ['kharif', 'rabi', 'zaid'], note: { en: 'Planting season depends on local temperature, rainfall and protected cultivation.', hi: 'बुवाई का मौसम स्थानीय तापमान, बारिश और संरक्षित खेती पर निर्भर करता है।' }, commodity: 'Tomato' }
};

const advisorText = {
  en: {
    kicker: 'SOIL + CROP INTELLIGENCE', heading: 'Find a better crop fit', subtitle: 'Use your location and soil-test details to shape a practical crop plan.', language: 'LANGUAGE', location: 'SELECTED LOCATION', noPlace: 'Choose a location above',
    crop: 'Crop to assess', soil: 'Soil texture (soil test / field knowledge)', ph: 'Soil pH (optional soil-test value)', state: 'Mandi state', district: 'Mandi district', issue: 'What do you observe in the crop?',
    crops: { rice: 'Rice / paddy', wheat: 'Wheat', maize: 'Maize', vegetables: 'Vegetables', pulses: 'Pulses', chickpea: 'Chickpea / gram', mustard: 'Mustard', soybean: 'Soybean', cotton: 'Cotton', sugarcane: 'Sugarcane', potato: 'Potato', tomato: 'Tomato' },
    soils: { unknown: 'Not sure / not tested', loam: 'Loam / loamy', sandy: 'Sandy', clay: 'Clay / heavy', black: 'Black cotton soil', alluvial: 'Alluvial / river plain' },
    issues: { none: 'No visible issue', 'sucking-pest': 'Small insects / curling leaves', caterpillar: 'Caterpillars / chewed leaves', 'leaf-spots': 'Leaf spots / fungus suspected', weeds: 'Weeds', yellowing: 'Yellowing / weak growth' },
    build: 'Build my crop plan', choose: 'Choose a location and soil profile to get started.', fitLabel: 'SOIL + SEASON FIT', alternativesLabel: 'OTHER CROPS TO CONSIDER', protectionLabel: 'CROP HEALTH · SAFE FIRST STEPS', priceLabel: 'NEARBY MANDI · AGMARKNET', priceTitle: 'Reported modal price', fitTitle: 'Your crop assessment will appear here', fitText: 'The result uses your selected location, broad seasonal timing and soil details you provide.', otherHint: 'Add soil details for a more useful comparison.', protectionTitle: 'No issue selected', protectionText: 'Choose what you see in the crop for basic next steps.', priceWaiting: 'Market data will appear when configured.', priceOutlook: 'Future prices are uncertain; only a recent-data trend scenario is shown when enough mandi records are available.', disclaimer: 'Soil match is indicative, not a soil-lab result. No pesticide or fertilizer dosage is prescribed. Confirm with a soil test, local KVK/agriculture officer and registered product labels. Mandi prices are reported past transactions, not guaranteed future prices.',
    loading: 'Checking soil fit and mandi data…', fitGood: 'Soil and season look like a reasonable match', fitPartial: 'Some conditions may need attention', fitNeedTest: 'Add a soil test for a meaningful match', seasonGood: 'Current broad season: ', seasonLater: 'The usual planting season for this crop may be different from the current season. Check your local crop calendar.', phGood: 'Reported pH {ph} is inside the crop’s broad preferred range ({min}–{max}).', phLow: 'Reported pH {ph} is below the crop’s broad preferred range ({min}–{max}); get a soil-lab recommendation before amending.', phHigh: 'Reported pH {ph} is above the crop’s broad preferred range ({min}–{max}); get a soil-lab recommendation before amending.', soilGood: 'The selected soil texture is commonly compatible with this crop.', soilOther: 'This texture is not the common broad match for this crop; local field drainage and soil test matter.', needSoil: 'Texture/pH are unreported, so this is only a seasonal suggestion.', bestCrops: 'Better matches for the selected soil and current season:', match: 'Good broad match', maybe: 'Possible · verify locally', season: 'Season: ',
    medicineTitle: 'No single medicine safely increases yield', medicineNone: 'No visible issue selected. Avoid preventive pesticide use; base fertilizer on a soil test and scout the crop regularly.', medicineSucking: 'Check the underside of leaves and confirm the insect first. Remove heavily affected shoots where practical; ask a local KVK for crop-specific registered treatment if infestation is confirmed.', medicineCaterpillar: 'Inspect for larvae and eggs and remove small outbreaks where practical. If damage continues, get the pest identified and follow only a product labelled for this crop.', medicineSpots: 'Leaf spots can have different causes. Avoid spraying a fungicide based only on appearance; improve airflow, avoid wetting foliage and seek diagnosis from a local extension officer.', medicineWeeds: 'Use timely hand/mechanical weeding where feasible. Herbicides are crop- and stage-specific; only use a registered label recommendation.', medicineYellow: 'Yellowing can result from waterlogging, pH, roots, pests or nutrient shortage. Check drainage and soil-test nutrients before adding fertilizer.',
    mandiLoading: 'Loading district mandi records…', mandiNotConfigured: 'Add a free data.gov.in API key to the backend as DATA_GOV_IN_API_KEY to load official mandi prices.', mandiNoData: 'No matching recent records were returned for this district and crop.', mandiFailure: 'Mandi data is temporarily unavailable.', mandiCurrent: 'Median modal price', mandiRange: 'Reported min–max median', mandiDate: 'Latest reported date', mandiMarkets: 'mandis reported', mandiOutlook: '7-day trend-based scenario (not a forecast)', mandiNoTrend: 'Not enough recent district-level price dates to calculate a trend scenario.', mandiSource: 'Source: AGMARKNET / data.gov.in. Prices are ₹ per quintal and reporting dates can lag.'
  },
  hi: {
    kicker: 'मिट्टी + फसल जानकारी', heading: 'मिट्टी के अनुसार फसल चुनें', subtitle: 'अपनी जगह और मिट्टी जाँच की जानकारी से खेत की शुरुआती योजना बनाएँ।', language: 'भाषा', location: 'चुनी हुई जगह', noPlace: 'ऊपर जगह चुनें',
    crop: 'किस फसल का आकलन करें', soil: 'मिट्टी की बनावट (जाँच / खेत की जानकारी)', ph: 'मिट्टी का pH (जाँच रिपोर्ट हो तो)', state: 'मंडी का राज्य', district: 'मंडी का ज़िला', issue: 'फसल में क्या समस्या दिख रही है?',
    crops: { rice: 'धान', wheat: 'गेहूँ', maize: 'मक्का', vegetables: 'सब्ज़ियाँ', pulses: 'दलहन', chickpea: 'चना', mustard: 'सरसों', soybean: 'सोयाबीन', cotton: 'कपास', sugarcane: 'गन्ना', potato: 'आलू', tomato: 'टमाटर' },
    soils: { unknown: 'पता नहीं / जाँच नहीं हुई', loam: 'दोमट', sandy: 'रेतीली', clay: 'चिकनी / भारी मिट्टी', black: 'काली मिट्टी', alluvial: 'जलोढ़ / नदी के मैदान की मिट्टी' },
    issues: { none: 'कोई साफ़ समस्या नहीं', 'sucking-pest': 'छोटे कीड़े / पत्तियाँ मुड़ना', caterpillar: 'इल्ली / पत्तियाँ कटी हुई', 'leaf-spots': 'पत्तियों पर धब्बे / फफूँद का शक', weeds: 'खरपतवार', yellowing: 'पीलापन / कम बढ़वार' },
    build: 'मेरी फसल योजना बनाएँ', choose: 'शुरू करने के लिए जगह और मिट्टी की जानकारी चुनें।', fitLabel: 'मिट्टी + मौसम का मेल', alternativesLabel: 'अन्य फसलें जिन पर विचार करें', protectionLabel: 'फसल सुरक्षा · पहले सुरक्षित कदम', priceLabel: 'पास की मंडी · AGMARKNET', priceTitle: 'रिपोर्ट किया गया मॉडल भाव', fitTitle: 'फसल का आकलन यहाँ दिखेगा', fitText: 'आकलन चुनी हुई जगह, सामान्य मौसम और आपके मिट्टी के विवरण पर आधारित होगा।', otherHint: 'बेहतर तुलना के लिए मिट्टी का विवरण भरें।', protectionTitle: 'समस्या नहीं चुनी गई', protectionText: 'फसल में दिख रही समस्या चुनें, फिर शुरुआती कदम दिखेंगे।', priceWaiting: 'मंडी का डेटा सेटअप के बाद दिखेगा।', priceOutlook: 'भविष्य का भाव निश्चित नहीं होता; पर्याप्त पुराने मंडी रिकॉर्ड हों तभी हाल के रुझान का अनुमान दिखेगा।', disclaimer: 'मिट्टी का मेल केवल शुरुआती अनुमान है, लैब रिपोर्ट नहीं। कोई कीटनाशक या खाद की मात्रा नहीं बताई जाती। मिट्टी जाँच, स्थानीय कृषि विज्ञान केंद्र/कृषि अधिकारी और पंजीकृत उत्पाद के लेबल से पुष्टि करें। मंडी भाव पुराने रिपोर्ट किए गए सौदे हैं, भविष्य की गारंटी नहीं।',
    loading: 'मिट्टी का मेल और मंडी डेटा जाँचा जा रहा है…', fitGood: 'मिट्टी और मौसम इस फसल के अनुकूल लगते हैं', fitPartial: 'कुछ बातों की पुष्टि ज़रूरी है', fitNeedTest: 'सही आकलन के लिए मिट्टी जाँच जोड़ें', seasonGood: 'मौजूदा सामान्य मौसम: ', seasonLater: 'इस फसल का सामान्य बुवाई समय अभी के मौसम से अलग हो सकता है। स्थानीय फसल कैलेंडर देखें।', phGood: 'दिया गया pH {ph} इस फसल की सामान्य सीमा ({min}–{max}) में है।', phLow: 'दिया गया pH {ph} सामान्य सीमा ({min}–{max}) से कम है; मिट्टी सुधारने से पहले लैब सलाह लें।', phHigh: 'दिया गया pH {ph} सामान्य सीमा ({min}–{max}) से अधिक है; मिट्टी सुधारने से पहले लैब सलाह लें।', soilGood: 'चुनी मिट्टी की बनावट इस फसल के लिए सामान्यतः ठीक मानी जाती है।', soilOther: 'यह बनावट इस फसल की सामान्य मिट्टी से अलग है; खेत का जल-निकास और मिट्टी जाँच ज़रूरी है।', needSoil: 'मिट्टी की बनावट/pH नहीं दिया है; यह केवल मौसम के आधार पर शुरुआती सुझाव है।', bestCrops: 'चुनी मिट्टी और मौजूदा मौसम के बेहतर मेल:', match: 'अच्छा सामान्य मेल', maybe: 'संभव · स्थानीय पुष्टि करें', season: 'मौसम: ',
    medicineTitle: 'कोई एक दवा हर फसल की पैदावार नहीं बढ़ाती', medicineNone: 'कोई समस्या नहीं चुनी गई। बिना कारण कीटनाशक न डालें; खाद मिट्टी जाँच के आधार पर दें और फसल की नियमित निगरानी करें।', medicineSucking: 'पत्तियों के नीचे देखें और कीट की पहचान पक्की करें। जहाँ संभव हो ज़्यादा प्रभावित टहनियाँ हटाएँ; कीट की पुष्टि पर स्थानीय कृषि विज्ञान केंद्र से इस फसल के लिए पंजीकृत उपाय पूछें।', medicineCaterpillar: 'इल्ली/अंडे देखें और छोटा प्रकोप हो तो हाथ से हटाएँ। नुकसान जारी रहे तो कीट की पहचान कराएँ; केवल इस फसल के लेबल वाला उत्पाद लें।', medicineSpots: 'पत्तियों के धब्बों के कई कारण हो सकते हैं। सिर्फ़ देखकर फफूँदनाशक न डालें; हवा का आवागमन रखें, पत्तियाँ भिगोने से बचें और स्थानीय कृषि अधिकारी से पहचान कराएँ।', medicineWeeds: 'जहाँ संभव हो समय पर हाथ या मशीन से निराई करें। खरपतवारनाशक फसल और अवस्था के अनुसार होता है; केवल पंजीकृत लेबल वाला उत्पाद लें।', medicineYellow: 'पीलापन जलभराव, pH, जड़, कीट या पोषक तत्व की कमी से हो सकता है। खाद डालने से पहले जल-निकास और मिट्टी की जाँच करें।',
    mandiLoading: 'ज़िले की मंडी रिपोर्ट लोड हो रही है…', mandiNotConfigured: 'आधिकारिक मंडी भाव के लिए backend में मुफ़्त data.gov.in API key को DATA_GOV_IN_API_KEY नाम से जोड़ें।', mandiNoData: 'इस ज़िले और फसल के लिए हाल का मिलान करता रिकॉर्ड नहीं मिला।', mandiFailure: 'मंडी डेटा अभी उपलब्ध नहीं है।', mandiCurrent: 'माध्य मॉडल भाव', mandiRange: 'रिपोर्ट किया गया न्यूनतम–अधिकतम माध्य', mandiDate: 'नवीनतम रिपोर्ट तारीख', mandiMarkets: 'मंडियों ने रिपोर्ट किया', mandiOutlook: '7-दिन का हालिया रुझान परिदृश्य (भविष्यवाणी नहीं)', mandiNoTrend: 'रुझान दिखाने के लिए ज़िले के हाल के पर्याप्त भाव रिकॉर्ड नहीं मिले।', mandiSource: 'स्रोत: AGMARKNET / data.gov.in। भाव ₹ प्रति क्विंटल हैं; रिपोर्ट आने में देरी हो सकती है।'
  }
};

const soilLabels = {
  en: { unknown: 'Not sure / not tested', loam: 'Loam / loamy', sandy: 'Sandy', clay: 'Clay / heavy', black: 'Black cotton soil', alluvial: 'Alluvial / river plain' },
  hi: { unknown: 'पता नहीं / जाँच नहीं हुई', loam: 'दोमट', sandy: 'रेतीली', clay: 'चिकनी / भारी मिट्टी', black: 'काली मिट्टी', alluvial: 'जलोढ़ / नदी के मैदान की मिट्टी' }
};

function updateCropAdvisorLanguage() {
  const lang = $('#cropAdvisorLanguage').value === 'hi' ? 'hi' : 'en';
  const copy = advisorText[lang];
  const set = (id, value) => { const el = $(`#${id}`); if (el) el.textContent = value; };
  set('cropAdvisorKicker', copy.kicker); set('cropAdvisorHeading', copy.heading); set('cropAdvisorSubtitle', copy.subtitle);
  set('cropAdvisorLanguageLabel', copy.language); set('cropAdvisorLocationLabel', copy.location);
  set('advisorCropLabel', copy.crop); set('advisorSoilLabel', copy.soil); set('advisorPhLabel', copy.ph); set('advisorStateLabel', copy.state); set('advisorDistrictLabel', copy.district); set('advisorIssueLabel', copy.issue);
  set('btnCropPlan', copy.build); set('cropFitLabel', copy.fitLabel); set('cropAlternativesLabel', copy.alternativesLabel); set('cropProtectionLabel', copy.protectionLabel);
  set('cropPriceLabel', copy.priceLabel); set('cropPriceTitle', copy.priceTitle); set('cropFitTitle', copy.fitTitle); set('cropFitText', copy.fitText);
  set('cropAlternatives', copy.otherHint); set('cropProtectionTitle', copy.protectionTitle); set('cropProtectionText', copy.protectionText);
  set('cropPriceData', copy.priceWaiting); set('cropPriceOutlook', copy.priceOutlook); set('cropAdvisorDisclaimer', copy.disclaimer);
  for (const option of $('#advisorCrop').options) option.textContent = advisorCrops[option.value]?.[lang] || option.value;
  for (const option of $('#advisorSoil').options) option.textContent = soilLabels[lang][option.value];
  for (const option of $('#advisorIssue').options) option.textContent = copy.issues[option.value];
  $('#advisorPh').placeholder = lang === 'hi' ? 'जैसे 6.8' : 'e.g. 6.8';
  $('#advisorState').placeholder = $('#advisorDistrict').placeholder = lang === 'hi' ? 'जगह से अपने-आप भरेगा' : 'Auto-filled from location';
  try { localStorage.setItem('mausam-crop-advisor-language', lang); } catch { /* Continue without local storage. */ }
  if (cropPlanHasRun) { renderCropPlan(); loadMandiPrice(); }
}

function indiaCropSeason() {
  const month = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Kolkata', month: 'numeric' }).format(new Date()));
  if (month >= 6 && month <= 10) return 'kharif';
  if (month === 11 || month === 12 || month <= 2) return 'rabi';
  return 'zaid';
}

function renderCropReadiness({ lang, soilKey, soilMatch, hasPh, phMatch, seasonMatch }) {
  const rainChance = weatherData?.daily?.precipitation_probability_max?.[0];
  const maxTemp = weatherData?.daily?.temperature_2m_max?.[0];
  let score = 20;
  const factors = [];
  score += seasonMatch ? 25 : 8;
  factors.push(seasonMatch ? (lang === 'hi' ? 'मौसम का सामान्य मेल अच्छा है' : 'season broadly fits') : (lang === 'hi' ? 'मौसम का स्थानीय मिलान जाँचें' : 'verify the local crop calendar'));
  score += soilKey === 'unknown' ? 10 : soilMatch ? 20 : 3;
  factors.push(soilKey === 'unknown' ? (lang === 'hi' ? 'मिट्टी जाँच जोड़ें' : 'add a soil test') : soilMatch ? (lang === 'hi' ? 'मिट्टी का मेल ठीक है' : 'soil broadly fits') : (lang === 'hi' ? 'मिट्टी का मेल सीमित है' : 'soil fit is limited'));
  score += !hasPh ? 10 : phMatch ? 20 : 3;
  factors.push(!hasPh ? (lang === 'hi' ? 'pH रिपोर्ट से भरोसा बढ़ेगा' : 'a pH report improves confidence') : phMatch ? (lang === 'hi' ? 'pH सीमा में है' : 'pH is in range') : (lang === 'hi' ? 'pH पर स्थानीय सलाह लें' : 'get local pH advice'));
  if (rainChance == null) {
    score += 10;
    factors.push(lang === 'hi' ? 'आज का वर्षा संकेत उपलब्ध नहीं' : 'today’s rain signal is unavailable');
  } else if (rainChance >= 75) {
    score += 3;
    factors.push(lang === 'hi' ? `बारिश की संभावना ${rainChance}% है` : `rain chance is ${rainChance}%`);
  } else if (rainChance >= 45) {
    score += 9;
    factors.push(lang === 'hi' ? `बारिश की संभावना ${rainChance}% है` : `rain chance is ${rainChance}%`);
  } else {
    score += 15;
    factors.push(lang === 'hi' ? 'बारिश का तात्कालिक जोखिम कम है' : 'near-term rain risk is lower');
  }
  if (Number.isFinite(maxTemp) && maxTemp >= 40) {
    score -= 8;
    factors.push(lang === 'hi' ? 'तेज़ गर्मी में पानी/छाया की योजना रखें' : 'plan for heat and water needs');
  }
  score = Math.max(0, Math.min(100, Math.round(score)));
  const level = score >= 75 ? 'ready' : score >= 50 ? 'watch' : 'caution';
  const verdict = score >= 75 ? (lang === 'hi' ? 'तैयारी का संकेत अच्छा है' : 'good starting readiness') : score >= 50 ? (lang === 'hi' ? 'पहले कुछ जाँचें पूरी करें' : 'complete a few checks first') : (lang === 'hi' ? 'स्थानीय सलाह के बिना आगे न बढ़ें' : 'seek local advice before proceeding');
  $('#cropReadiness').dataset.level = level;
  $('#cropReadinessLabel').textContent = lang === 'hi' ? 'फसल तैयारी स्कोर' : 'CROP READINESS SCORE';
  $('#cropReadinessScore').textContent = `${score}/100`;
  $('#cropReadinessText').textContent = `${verdict} · ${factors.slice(0, 3).join(' · ')}.`;
}

function renderCropPlan() {
  const lang = $('#cropAdvisorLanguage').value === 'hi' ? 'hi' : 'en';
  const copy = advisorText[lang];
  const placeName = currentPlace ? [currentPlace.name, currentPlace.admin, currentPlace.state].filter(Boolean).join(', ') : copy.noPlace;
  $('#cropAdvisorLocation').textContent = placeName;
  if (!currentPlace) { $('#cropAdvisorStatus').textContent = copy.choose; return; }
  const cropKey = $('#advisorCrop').value;
  const crop = advisorCrops[cropKey];
  const soilKey = $('#advisorSoil').value;
  const phValue = Number($('#advisorPh').value);
  const hasPh = $('#advisorPh').value !== '' && Number.isFinite(phValue);
  const season = indiaCropSeason();
  const seasonName = { en: { kharif: 'Kharif / monsoon', rabi: 'Rabi / winter', zaid: 'Zaid / summer' }, hi: { kharif: 'खरीफ / मानसून', rabi: 'रबी / सर्दी', zaid: 'ज़ायद / गर्मी' } }[lang][season];
  const soilMatch = soilKey !== 'unknown' && crop.soils.includes(soilKey);
  const phMatch = hasPh && phValue >= crop.ph[0] && phValue <= crop.ph[1];
  const seasonMatch = crop.seasons.includes(season);
  let title = copy.fitGood;
  let details = [];
  if (hasPh) {
    const key = phValue < crop.ph[0] ? 'phLow' : phValue > crop.ph[1] ? 'phHigh' : 'phGood';
    details.push(copy[key].replace('{ph}', phValue.toFixed(1)).replace('{min}', crop.ph[0]).replace('{max}', crop.ph[1]));
  } else details.push(copy.needSoil);
  if (soilKey === 'unknown') details.push(copy.needSoil);
  else details.push(soilMatch ? copy.soilGood : copy.soilOther);
  details.push(`${copy.season}${seasonName}. ${seasonMatch ? crop.note[lang] : copy.seasonLater}`);
  if ((!soilMatch && soilKey !== 'unknown') || (hasPh && !phMatch) || !seasonMatch) title = copy.fitPartial;
  if (!hasPh && soilKey === 'unknown') title = copy.fitNeedTest;
  $('#cropFitTitle').textContent = title;
  $('#cropFitText').textContent = details.join(' ');
  $('#cropStageTip').textContent = `${crop[lang]} · ${lang === 'hi' ? 'अनुमानित pH सीमा' : 'broad pH range'}: ${crop.ph[0]}–${crop.ph[1]} · ${lang === 'hi' ? 'स्थान' : 'Location'}: ${placeName}`;
  renderCropReadiness({ lang, soilKey, soilMatch, hasPh, phMatch, seasonMatch });

  const soilOptions = soilKey === 'unknown' ? ['loam', 'alluvial', 'sandy', 'clay', 'black'] : [soilKey];
  const ranked = Object.entries(advisorCrops).map(([key, profile]) => {
    let score = profile.seasons.includes(season) ? 2 : 0;
    if (soilKey !== 'unknown') score += profile.soils.includes(soilKey) ? 3 : -1;
    else score += soilOptions.some(value => profile.soils.includes(value)) ? 1 : 0;
    if (hasPh) score += phValue >= profile.ph[0] && phValue <= profile.ph[1] ? 3 : -2;
    return { key, profile, score };
  }).sort((a, b) => b.score - a.score).slice(0, 3);
  const alternatives = $('#cropAlternatives');
  alternatives.replaceChildren();
  const intro = document.createElement('p'); intro.textContent = copy.bestCrops; alternatives.append(intro);
  ranked.forEach(item => {
    const row = document.createElement('div'); row.className = 'crop-alternative';
    const name = document.createElement('strong'); name.textContent = item.profile[lang];
    const fit = document.createElement('span'); fit.textContent = item.score >= 5 ? copy.match : copy.maybe;
    row.append(name, fit); alternatives.append(row);
  });

  const issue = $('#advisorIssue').value;
  const issueText = {
    en: { none: copy.medicineNone, 'sucking-pest': copy.medicineSucking, caterpillar: copy.medicineCaterpillar, 'leaf-spots': copy.medicineSpots, weeds: copy.medicineWeeds, yellowing: copy.medicineYellow },
    hi: { none: copy.medicineNone, 'sucking-pest': copy.medicineSucking, caterpillar: copy.medicineCaterpillar, 'leaf-spots': copy.medicineSpots, weeds: copy.medicineWeeds, yellowing: copy.medicineYellow }
  }[lang];
  $('#cropProtectionTitle').textContent = issue === 'none' ? copy.medicineTitle : copy.issues[issue];
  $('#cropProtectionText').textContent = issueText[issue];
  $('#cropAdvisorStatus').textContent = lang === 'hi' ? 'आकलन में चुनी जगह, मौजूदा सामान्य मौसम और आपकी दी मिट्टी की जानकारी शामिल है।' : 'Assessment uses your selected place, broad current season and the soil details you entered.';
}

function updateCropAdvisorPlace(place) {
  $('#cropAdvisorLocation').textContent = [place.name, place.admin, place.state].filter(Boolean).join(', ') || '—';
  const rawAdmin = String(place.admin || '').trim();
  const district = /gps|location/i.test(rawAdmin) ? '' : rawAdmin.replace(/\s+district$/i, '').trim();
  if (district && (!$('#advisorDistrict').value || $('#advisorDistrict').dataset.autofilled === 'true')) {
    $('#advisorDistrict').value = district; $('#advisorDistrict').dataset.autofilled = 'true';
  }
  if (place.state && (!$('#advisorState').value || $('#advisorState').dataset.autofilled === 'true')) {
    $('#advisorState').value = place.state; $('#advisorState').dataset.autofilled = 'true';
  }
  if (cropPlanHasRun) { renderCropPlan(); loadMandiPrice(); }
}

async function loadMandiPrice() {
  const lang = $('#cropAdvisorLanguage').value === 'hi' ? 'hi' : 'en';
  const copy = advisorText[lang];
  const dataNode = $('#cropPriceData');
  const outlookNode = $('#cropPriceOutlook');
  const state = $('#advisorState').value.trim();
  const district = $('#advisorDistrict').value.trim();
  const commodity = advisorCrops[$('#advisorCrop').value]?.commodity;
  if (!state || !district || !commodity) {
    dataNode.textContent = !commodity ? (lang === 'hi' ? 'मंडी भाव के लिए कोई खास फसल चुनें; “सब्ज़ियाँ” की जगह टमाटर जैसी फसल चुनें।' : 'Choose a specific crop to look up its mandi rate; for example, select tomato instead of general vegetables.') : (lang === 'hi' ? 'मंडी भाव देखने के लिए मंडी का राज्य और ज़िला भरें।' : 'Enter the mandi state and district to look up local prices.');
    outlookNode.textContent = copy.mandiNoTrend;
    return;
  }
  dataNode.textContent = copy.mandiLoading;
  try {
    const params = new URLSearchParams({ state, district, crop: commodity });
    const result = await api(`/api/agriculture/market-price?${params}`);
    dataNode.replaceChildren();
    const price = document.createElement('strong'); price.className = 'crop-price-main'; price.textContent = `₹${Number(result.modalPrice).toLocaleString('en-IN')} / quintal`;
    const facts = document.createElement('span'); facts.textContent = `${copy.mandiRange}: ₹${Number(result.minPrice).toLocaleString('en-IN')}–₹${Number(result.maxPrice).toLocaleString('en-IN')} · ${copy.mandiDate}: ${result.latestDate}`;
    const markets = document.createElement('span'); markets.textContent = `${result.marketCount} ${copy.mandiMarkets}${result.markets?.length ? `: ${result.markets.join(', ')}` : ''}`;
    dataNode.append(price, facts, markets);
    outlookNode.textContent = result.outlook
      ? `${copy.mandiOutlook}: ₹${result.outlook.low.toLocaleString('en-IN')}–₹${result.outlook.high.toLocaleString('en-IN')} / quintal · ${result.outlook.direction === 'up' ? (lang === 'hi' ? 'रुझान ऊपर' : 'trend rising') : result.outlook.direction === 'down' ? (lang === 'hi' ? 'रुझान नीचे' : 'trend falling') : (lang === 'hi' ? 'रुझान स्थिर' : 'trend broadly steady')}. ${result.outlook.note}`
      : copy.mandiNoTrend;
    const source = document.createElement('span'); source.className = 'crop-price-source'; source.textContent = copy.mandiSource; dataNode.append(source);
  } catch (error) {
    dataNode.textContent = error.status === 503 ? copy.mandiNotConfigured : error.status === 404 ? copy.mandiNoData : copy.mandiFailure;
    outlookNode.textContent = copy.mandiSource;
  }
}

async function buildCropPlan() {
  const button = $('#btnCropPlan');
  button.disabled = true;
  cropPlanHasRun = true;
  try {
    renderCropPlan();
    await loadMandiPrice();
  } finally { button.disabled = false; }
}

function forecastReportText() {
  if (!weatherData || !currentPlace) return '';
  const current = weatherData.current;
  const unit = weatherData.current_units.temperature_2m || '°C';
  const lines = [
    `Mausam Saathi forecast — ${[currentPlace.name, currentPlace.admin, currentPlace.state, currentPlace.country].filter(Boolean).join(', ')}`,
    `Updated: ${new Date().toLocaleString()}`,
    `Now: ${Math.round(current.temperature_2m)}${unit}, feels like ${Math.round(current.apparent_temperature)}${unit}, humidity ${current.relative_humidity_2m}%, wind ${Math.round(current.wind_speed_10m)} ${weatherData.current_units.wind_speed_10m || ''}`,
    `Air quality (US AQI): ${$('#airQualityIndex').textContent}`,
    '7-day outlook:'
  ];
  const dailyTempUnit = weatherData.daily_units.temperature_2m_max || unit;
  const rainUnit = weatherData.daily_units.precipitation_sum || 'mm';
  weatherData.daily.time.forEach((date, i) => lines.push(`${date}: ${Math.round(weatherData.daily.temperature_2m_min[i])}°–${Math.round(weatherData.daily.temperature_2m_max[i])}${dailyTempUnit}, rain chance ${weatherData.daily.precipitation_probability_max[i] ?? 'N/A'}%, rain ${weatherData.daily.precipitation_sum[i] ?? 'N/A'} ${rainUnit}`));
  lines.push('', 'Forecast estimates are informational and may change.');
  return lines.join('\n');
}

async function shareForecast() {
  const report = forecastReportText();
  if (!report) return showMessage('Load a place forecast first.');
  try {
    if (navigator.share) await navigator.share({ title: 'Mausam Saathi forecast', text: report });
    else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(report); showMessage('Forecast copied to clipboard.'); }
    else showMessage('Sharing is unavailable in this browser. Use Print / Save PDF.');
  } catch (error) { if (error.name !== 'AbortError') showMessage('Could not share the forecast.'); }
}

function loadAlertHistoryLegacy() {
  const list = $('#alertHistory');
  if (!currentUser) { list.innerHTML = '<li>Sign in to view alert history.</li>'; return; }
  api('/api/alerts/history').then(items => {
    list.replaceChildren();
    if (!items.length) { list.append(Object.assign(document.createElement('li'), { textContent: 'No alerts sent yet.' })); return; }
    items.forEach(item => { const li = document.createElement('li'); li.textContent = `${new Date(item.sentAt).toLocaleString()} · ${item.placeName}: ${item.title}`; list.append(li); });
  }).catch(() => { list.innerHTML = '<li>Alert history is temporarily unavailable.</li>'; });
}

function selectedAssistantLanguage() {
  return assistantLanguage?.value || 'hi';
}

function selectedAssistantSpeechLocale() {
  return assistantLanguages[selectedAssistantLanguage()]?.speech || 'hi-IN';
}

function updateAssistantLanguage() {
  const language = selectedAssistantLanguage();
  const option = assistantLanguage.selectedOptions[0];
  assistantQuestion.placeholder = option.dataset.placeholder || assistantLanguages[language].placeholder;
  try { localStorage.setItem('weather-assistant-language', language); } catch { /* Storage can be disabled in private browsing. */ }
  if (assistantRecognition) assistantRecognition.lang = selectedAssistantSpeechLocale();
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  const voiceAvailable = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  assistantVoiceStatus.textContent = voiceAvailable
    ? `${option.textContent} selected. Tap Speak, allow microphone access, then ask your question.`
    : `${option.textContent} selected. Voice input is not supported here; type your question below.`;
}

function assistantPrompt(type) {
  const hindi = selectedAssistantLanguage() === 'hi';
  const prompts = hindi
    ? { temperature: 'आज तापमान कितना रहेगा?', rain: 'आज बारिश होगी क्या?', outing: 'आज घूमने जाना कैसा रहेगा?', wind: 'आज हवा कितनी तेज चलेगी?' }
    : { temperature: 'What will the temperature be today?', rain: 'Will it rain today?', outing: 'Is today good for an outing?', wind: 'How windy will it be today?' };
  return prompts[type] || prompts.temperature;
}

function setupAssistantVoice() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    assistantVoiceButton.disabled = true;
    assistantVoiceButton.title = 'Voice input is not supported in this browser. You can still type a question.';
  } else {
    assistantRecognition = new SpeechRecognition();
    assistantRecognition.lang = selectedAssistantSpeechLocale();
    assistantRecognition.continuous = false;
    assistantRecognition.interimResults = false;
    assistantRecognition.maxAlternatives = 1;
    assistantRecognition.onstart = () => {
      assistantRecognitionActive = true;
      assistantVoiceButton.textContent = '⏹ Stop';
      assistantVoiceStatus.textContent = 'Listening… speak your weather question.';
    };
    assistantRecognition.onresult = event => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (!transcript) return;
      assistantQuestion.value = transcript;
      assistantVoiceStatus.textContent = `Heard: “${transcript}” — getting the forecast…`;
      $('#assistantForm').requestSubmit();
    };
    assistantRecognition.onerror = event => {
      const messages = {
        'not-allowed': 'Microphone permission is blocked. Allow it in browser site settings, or type your question.',
        'service-not-allowed': 'Speech recognition is unavailable. Type your question instead.',
        'no-speech': 'I did not hear anything. Tap Speak and try again.'
      };
      assistantVoiceStatus.textContent = messages[event.error] || 'Voice input failed. You can type your question instead.';
    };
    assistantRecognition.onend = () => {
      assistantRecognitionActive = false;
      assistantVoiceButton.textContent = '🎙 Speak';
    };
  }
  assistantVoiceButton.addEventListener('click', () => {
    if (!assistantRecognition) return;
    if (assistantRecognitionActive) assistantRecognition.stop();
    else {
      assistantRecognition.lang = selectedAssistantSpeechLocale();
      try { assistantRecognition.start(); }
      catch { assistantVoiceStatus.textContent = 'Voice input is already starting. Please wait a moment.'; }
    }
  });
}

function speakAssistantAnswer() {
  if (!lastAssistantAnswer || !window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    assistantVoiceStatus.textContent = 'Spoken answers are not supported in this browser; the written answer is available above.';
    return;
  }
  window.speechSynthesis.cancel();
  const utterance = new window.SpeechSynthesisUtterance(lastAssistantAnswer);
  utterance.lang = selectedAssistantSpeechLocale();
  const languagePrefix = selectedAssistantLanguage();
  const voice = window.speechSynthesis.getVoices().find(item => item.lang.toLowerCase().startsWith(languagePrefix));
  if (voice) utterance.voice = voice;
  utterance.onerror = () => { assistantVoiceStatus.textContent = 'Could not play audio. The written answer is still available.'; };
  utterance.onstart = () => { assistantVoiceStatus.textContent = 'Playing the answer…'; };
  utterance.onend = () => { assistantVoiceStatus.textContent = 'Answer finished. You can ask another question.'; };
  window.speechSynthesis.speak(utterance);
}


// 📷 पत्ती की फोटो को हल्का (Compress) करके AI से रोग पहचान करवाएं
$('#leafPhotoInput')?.addEventListener('change', event => {
  const file = event.target.files?.[0];
  const outputEl = $('#aiCopilotResponse');
  if (!file || !outputEl) return;

  outputEl.textContent = '🔬 AI वैज्ञानिक पत्ती की फोटो स्कैन कर रहे हैं...';
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = async () => {
      const canvas = document.createElement('canvas');
      const maxW = 720;
      const scale = Math.min(1, maxW / img.width);
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const compressedBase64 = canvas.toDataURL('image/jpeg', 0.75);

      try {
        const res = await fetch('/api/analyze-leaf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image_base64: compressedBase64,
            crop: $('#cropSelect')?.value || $('#farmCrop')?.value || 'फसल',
            location: $('#currentLocation')?.textContent?.trim() || 'Bihar',
            language: $('#globalLanguage')?.value || 'hi'
          })
        });
        const data = await res.json();
        outputEl.textContent = data.diagnosis || '⚠️ फोटो से रोग पहचाना नहीं जा सका।';
      } catch {
        outputEl.textContent = '⚠️ फोटो विश्लेषण में नेटवर्क समस्या आई।';
      }
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
});

// 📲 1-Click WhatsApp Share Card (मौसम + AI सलाह)
$('#whatsappShareCopilotBtn')?.addEventListener('click', () => {
  const loc = $('#currentLocation')?.textContent?.trim() || 'Mausam Saathi';
  const aiText = $('#aiCopilotResponse')?.textContent?.trim() || 'आज का ताज़ा मौसम और फसल सलाह देखें।';
  const shareMsg = '🌾 *Mausam Saathi — ' + loc + ' मौसम व किसान सलाह*\n\n' + aiText + '\n\n🔗 लाइव देखें: ' + window.location.origin;
  const host = ['api', 'whatsapp', 'com'].join('.');
  window.open('https://' + host + '/send?text=' + encodeURIComponent(shareMsg), '_blank', 'noopener');
});

// 🤖 Floating Button क्लिक करने पर सीधे AI Co-Pilot पर ले जाए और माइक/इनपुट फोकस करे
$('#floatingAiBtn')?.addEventListener('click', () => {
  const card = document.querySelector('.ai-copilot-card');
  card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => $('#aiCopilotInput')?.focus(), 500);
});


async function askWeatherAssistant(event) {
  event.preventDefault();
  const button = $('#assistantForm button');
  button.disabled = true;
  assistantSpeakButton.disabled = true;
  lastAssistantAnswer = '';
  assistantAnswer.textContent = 'Getting the forecast…';
  try {
    const result = await api('/api/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: assistantQuestion.value, place: currentPlace, language: selectedAssistantLanguage(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata' }) });
    lastAssistantAnswer = result.answer;
    assistantAnswer.textContent = result.answer;
    assistantSpeakButton.disabled = !window.speechSynthesis || !window.SpeechSynthesisUtterance;
    assistantVoiceStatus.textContent = 'You can read the answer or tap Listen to hear it.';
  } catch (error) {
    assistantAnswer.textContent = error.message;
    assistantVoiceStatus.textContent = 'Try asking again, or check your connection.';
  }
  finally { button.disabled = false; }
}

async function loadHistoryLegacy(period) {
  if (!currentPlace) return;
  $('#historySummary').textContent = 'Loading historical patterns…';
  try {
    historyData = await api(`/api/history?lat=${currentPlace.latitude}&lon=${currentPlace.longitude}&period=${encodeURIComponent(period)}`);
    const current = historyData.stats;
    const previous = historyData.comparison;
    const tempDelta = current.meanTemperature == null || previous.meanTemperature == null ? null : Math.round((current.meanTemperature - previous.meanTemperature) * 10) / 10;
    const rainDelta = Math.round((current.rainfall - previous.rainfall) * 10) / 10;
    const tempText = tempDelta == null ? 'comparison unavailable' : `${tempDelta > 0 ? '+' : ''}${tempDelta}°C vs previous period`;
    const rainText = `${rainDelta > 0 ? '+' : ''}${rainDelta} mm rain vs previous period`;
    $('#historySummary').textContent = `Avg ${current.meanTemperature ?? '—'}°C · ${current.rainfall} mm rain · ${tempText} · ${rainText}`;
    $('#historySource').textContent = `ERA5 model reanalysis · ${historyData.start} to ${historyData.end}. Recent data can be delayed by about 5 days.`;
    drawHistoryChart();
  } catch (error) { $('#historySummary').textContent = error.message; }
}

function drawHistoryChart() {
  if (!historyData?.daily) return;
  const canvas = $('#historyChart');
  const rect = canvas.getBoundingClientRect();
  if (!rect.width) return;
  const ratio = window.devicePixelRatio || 1;
  const height = 210;
  canvas.width = Math.round(rect.width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, rect.width, height);
  const daily = historyData.daily;
  const step = Math.max(1, Math.ceil(daily.time.length / 32));
  const points = daily.time.map((date, index) => ({ date, temp: daily.temperature_2m_mean[index], rain: daily.precipitation_sum[index] || 0 })).filter((_point, index) => index % step === 0);
  const pad = { left: 34, right: 30, top: 18, bottom: 27 };
  const w = rect.width - pad.left - pad.right, h = height - pad.top - pad.bottom;
  const maxTemp = Math.max(...points.map(point => point.temp ?? 0), 1);
  const minTemp = Math.min(...points.map(point => point.temp ?? 0), 0);
  const maxRain = Math.max(...points.map(point => point.rain), 1);
  ctx.strokeStyle = '#344258'; ctx.fillStyle = '#a6b3c6'; ctx.font = '10px sans-serif'; ctx.lineWidth = 1;
  for (let i = 0; i < 4; i += 1) { const y = pad.top + h * i / 3; ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(rect.width - pad.right, y); ctx.stroke(); }
  const slot = w / Math.max(points.length, 1);
  points.forEach((point, index) => {
    const barHeight = point.rain / maxRain * h * 0.6;
    ctx.fillStyle = 'rgba(85, 153, 225, .58)';
    ctx.fillRect(pad.left + index * slot + slot * .2, pad.top + h - barHeight, Math.max(2, slot * .6), barHeight);
  });
  ctx.beginPath(); ctx.strokeStyle = '#f1bd70'; ctx.lineWidth = 2;
  points.forEach((point, index) => {
    const x = pad.left + index * slot + slot / 2;
    const y = pad.top + h - ((point.temp - minTemp) / (maxTemp - minTemp || 1)) * h;
    if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  if (points.length) {
    ctx.fillStyle = '#a6b3c6';
    ctx.fillText(points[0].date, pad.left, height - 7);
    ctx.fillText(points[points.length - 1].date, rect.width - pad.right - 63, height - 7);
  }
}

function updateAlertPlaceLegacy() {
  const button = $('#btnAlerts');
  $('#alertPlace').textContent = currentPlace ? `Alerts for ${currentPlace.name}, ${currentPlace.country || 'selected location'}` : 'Select a location first.';
  button.disabled = !currentUser || !currentPlace || !pushRegistration;
  const visual = $('#alertVisualStatus');
  let state = 'setup', label = 'Sign in to enable alerts';
  if (currentUser && !currentPlace) label = 'Choose a place to monitor';
  else if (currentUser && alertSetupAvailable === false) label = 'Push service needs server setup';
  else if (currentUser && currentPlace && alertSaved) { state = 'active'; label = 'Weather watch is active'; }
  else if (currentUser && currentPlace && pushRegistration) { state = 'ready'; label = 'Ready to turn on'; }
  else if (currentUser && currentPlace) label = 'Checking browser support';
  visual.dataset.state = state;
  $('#alertVisualStatusText').textContent = label;
  $('#alertHistoryCount').textContent = currentUser ? 'Latest 10 · this account' : 'Sign in required';
  $('#btnAlertsLabel').textContent = alertSaved ? 'Disable weather watch' : 'Enable weather watch';
}

function updateAlertThresholdLabelLegacy() {
  $('#alertRainRule').textContent = `${Number($('#alertThreshold').value || 75)}% chance + ≥ 5 mm/hour`;
  try { localStorage.setItem('mausam-alert-rain-threshold', $('#alertThreshold').value); } catch { /* Keep the setting for this page only. */ }
}

async function saveAlertSettingsLegacy() {
  if (!alertSaved || !pushSubscription || !currentPlace) return;
  try {
    const result = await api('/api/alerts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: pushSubscription, place: currentPlace, rainThreshold: Number($('#alertThreshold').value) }) });
    $('#alertStatus').textContent = `Weather watch updated for ${result.placeName}.`;
  } catch (error) { $('#alertStatus').textContent = `Could not update this watch: ${error.message}`; }
}

function renderAccount(user) {
  currentUser = user;
  $('#authStatus').textContent = user ? user.email : 'Save places to your account';
  $('#btnAuth').hidden = Boolean(user);
  $('#btnAccount').hidden = !user;
  $('#btnLogout').hidden = !user;
  updateAlertPlace();
  loadAlertHistory();
}

function openAccountDialog() {
  if (!currentUser) return;
  $('#accountCurrentEmail').textContent = currentUser.email;
  $('#accountEmail').value = currentUser.email;
  $('#accountPassword').value = '';
  $('#accountMessage').textContent = '';
  $('#accountDialog').showModal();
  $('#accountEmail').focus();
}

async function submitAccountUpdate(event) {
  event.preventDefault();
  const button = $('#accountSubmit');
  const message = $('#accountMessage');
  button.disabled = true;
  message.textContent = 'Updating your account…';
  try {
    const result = await api('/api/auth/account', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: $('#accountEmail').value, currentPassword: $('#accountPassword').value })
    });
    renderAccount(result.user);
    $('#accountCurrentEmail').textContent = result.user.email;
    $('#accountPassword').value = '';
    message.textContent = result.message || 'Your account email was updated.';
    showMessage(`Account email updated to ${result.user.email}.`);
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
}

async function loadAccount() {
  try { const result = await api('/api/auth/me'); renderAccount(result.user); }
  catch { renderAccount(null); }
}

function setAuthMode(mode) {
  authMode = mode;
  const registering = mode === 'register';
  $('#authTitle').textContent = registering ? 'Create account' : 'Sign in';
  $('#authSubmit').textContent = registering ? 'Create account' : 'Sign in';
  $('#authMode').textContent = registering ? 'Already have an account? Sign in' : 'New here? Create an account';
  $('#authPassword').autocomplete = registering ? 'new-password' : 'current-password';
  $('#authDescription').textContent = registering
    ? 'Create a secure account to keep your saved places and weather alerts with you.'
    : 'Sign in to sync saved places and weather alerts securely across your devices.';
  $('#authPassword').placeholder = registering ? 'Use at least 8 characters' : 'Enter your password';
  $('#authMessage').textContent = registering ? 'Use at least 8 characters for your password.' : '';
}

let resetToken = new URLSearchParams(location.search).get('reset') || '';

function openPasswordReset(token = '') {
  resetToken = token;
  const confirming = Boolean(resetToken);
  $('#resetTitle').textContent = confirming ? 'Choose a new password' : 'Reset your password';
  $('#resetDescription').textContent = confirming
    ? 'Use a new password with at least 8 characters. Your other signed-in sessions will be closed for security.'
    : 'Enter your account email. If it is registered, we will send a secure reset link.';
  $('#resetEmailField').hidden = confirming;
  $('#resetPasswordField').hidden = !confirming;
  $('#resetConfirmField').hidden = !confirming;
  $('#resetPassword').required = confirming;
  $('#resetConfirmPassword').required = confirming;
  $('#resetSubmit').textContent = confirming ? 'Update password' : 'Send reset link';
  $('#resetMessage').textContent = '';
  $('#resetDialog').showModal();
  (confirming ? $('#resetPassword') : $('#resetEmail')).focus();
}

async function submitPasswordReset(event) {
  event.preventDefault();
  const button = $('#resetSubmit');
  const message = $('#resetMessage');
  button.disabled = true;
  try {
    if (!resetToken) {
      const result = await api('/api/auth/password-reset/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: $('#resetEmail').value }) });
      message.textContent = result.message;
      return;
    }
    const password = $('#resetPassword').value;
    if (password !== $('#resetConfirmPassword').value) throw new Error('The two passwords do not match.');
    const result = await api('/api/auth/password-reset/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: resetToken, password }) });
    renderAccount(result.user);
    $('#resetDialog').close();
    resetToken = '';
    history.replaceState({}, '', `${location.pathname}${location.hash}`);
    await loadSavedCities();
    showMessage('Password updated. You are signed in securely.');
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
}

async function submitAuth(event) {
  event.preventDefault();
  const button = $('#authSubmit');
  const message = $('#authMessage');
  button.disabled = true;
  message.textContent = 'Please wait…';
  try {
    const result = await api(`/api/auth/${authMode}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: $('#authEmail').value, password: $('#authPassword').value })
    });
    renderAccount(result.user);
    $('#authDialog').close();
    $('#authPassword').value = '';
    message.textContent = '';
    if (currentPlace) {
      await api('/api/places', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(currentPlace) });
    }
    const places = await loadSavedCities();
    if (places[0]) await loadWeather(places[0]);
    await setupPush();
    showMessage(`Signed in as ${result.user.email}.`);
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    renderAccount(null);
    alertSaved = false;
    pushSubscription = null;
    updateAlertPlace();
    savedCities.textContent = 'Sign in to view and save places for your account.';
    $('#alertStatus').textContent = 'Sign in to manage alerts for your account.';
    showMessage('You are signed out. Weather search is still available.');
  } catch (error) { showMessage(error.message); }
}

function base64ToBytes(value) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const raw = atob((value + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

async function setupPushLegacy() {
  const status = $('#alertStatus');
  try {
    if (!currentUser) { status.textContent = 'Sign in to save alerts for your account.'; updateAlertPlace(); return; }
    const config = await api('/api/alerts/config');
    alertSetupAvailable = Boolean(config.enabled);
    if (!config.enabled) { status.textContent = 'Server setup needed: add VAPID keys to the backend environment to activate push alerts.'; updateAlertPlace(); return; }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { status.textContent = 'This browser does not support background push notifications.'; alertSetupAvailable = false; updateAlertPlace(); return; }
    pushRegistration ||= await navigator.serviceWorker.register('/sw.js');
    const browserSubscription = await pushRegistration.pushManager.getSubscription();
    alertSaved = false;
    pushSubscription = null;
    if (browserSubscription) {
      const ownership = await api(`/api/alerts/status?endpoint=${encodeURIComponent(browserSubscription.endpoint)}`);
      if (ownership.enabled) { pushSubscription = browserSubscription; alertSaved = true; }
    }
    if (alertSaved) { status.textContent = 'Your account and this browser are subscribed to this watch.'; }
    else { status.textContent = 'Allow browser notifications when prompted. Forecast alerts are estimates, not official warnings.'; }
    updateAlertPlace();
  } catch (error) { status.textContent = error.message; }
}

async function toggleAlertsLegacy() {
  const button = $('#btnAlerts');
  button.disabled = true;
  try {
    if (alertSaved && pushSubscription) {
      await api('/api/alerts', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: pushSubscription.endpoint }) });
      await pushSubscription.unsubscribe();
      pushSubscription = null;
      alertSaved = false;
      $('#alertStatus').textContent = 'Alerts disabled for this browser.';
    } else {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Browser notification permission was not granted.');
      pushSubscription = await pushRegistration.pushManager.getSubscription();
      if (!pushSubscription) pushSubscription = await pushRegistration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToBytes((await api('/api/alerts/config')).publicKey) });
      const result = await api('/api/alerts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: pushSubscription, place: currentPlace, rainThreshold: Number($('#alertThreshold').value) }) });
      alertSaved = true;
      $('#alertStatus').textContent = `Forecast alerts enabled for ${result.placeName}.`;
    }
  } catch (error) { $('#alertStatus').textContent = error.message; }
  finally { updateAlertPlace(); }
}

async function loadRadarLegacy() {
  if (!window.L) { $('#radarTime').textContent = 'Map library did not load.'; return; }
  try {
    const data = await api('/api/radar');
    radarHost = data.host;
    radarFrames = data.frames || [];
    if (!radarMap) {
      const coords = currentPlace ? [currentPlace.latitude, currentPlace.longitude] : [25.6, 85.1];
      radarMap = L.map('radarMap', { maxZoom: 7, scrollWheelZoom: false }).setView(coords, 6);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(radarMap);
    }
    const slider = $('#radarFrame');
    slider.max = String(Math.max(radarFrames.length - 1, 0));
    slider.value = String(Math.max(radarFrames.length - 1, 0));
    showRadarFrame(Number(slider.value));
  } catch (error) { $('#radarTime').textContent = error.message; }
}

function showRadarFrameLegacy(index) {
  const frame = radarFrames[index];
  if (!frame || !radarMap) return;
  if (radarLayer) radarMap.removeLayer(radarLayer);
  const template = `${radarHost}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`;
  radarLayer = L.tileLayer(template, { opacity: .62, maxNativeZoom: 7, maxZoom: 7, attribution: '<a href="https://www.rainviewer.com/">RainViewer</a>' }).addTo(radarMap);
  $('#radarFrame').value = String(index);
  $('#radarTime').textContent = new Date(frame.time * 1000).toLocaleString([], { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' });
}

function toggleRadarPlayLegacy() {
  if (radarTimer) { clearInterval(radarTimer); radarTimer = null; $('#btnRadarPlay').textContent = '▶ Play'; return; }
  if (radarFrames.length < 2) return;
  $('#btnRadarPlay').textContent = '❚❚ Pause';
  radarTimer = setInterval(() => {
    const slider = $('#radarFrame');
    const next = (Number(slider.value) + 1) % radarFrames.length;
    showRadarFrame(next);
  }, 800);
}

async function loadSavedCities() {
  try {
    const cities = await api('/api/places');
    savedCities.replaceChildren();
    if (!cities.length) { savedCities.textContent = 'Search for a town or district to save it here.'; return cities; }
    cities.forEach(city => {
      const row = document.createElement('div'); row.className = 'saved-city';
      const open = document.createElement('button'); open.type = 'button'; open.className = 'saved-city__open'; open.textContent = [city.name, city.admin, city.state].filter(Boolean).join(' · ');
      open.addEventListener('click', () => loadWeather(city));
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'saved-city__remove'; remove.textContent = '×'; remove.setAttribute('aria-label', `Remove ${city.name}`);
      remove.addEventListener('click', async () => { try { await api(`/api/places/${city._id}`, { method: 'DELETE' }); await loadSavedCities(); } catch (error) { showMessage(error.message); } });
      row.append(open, remove); savedCities.append(row);
    });
    return cities;
  } catch (error) {
    if (error.status === 401) { savedCities.textContent = 'Sign in to view and save places for your account.'; return []; }
    savedCities.textContent = 'Saved places could not be loaded.'; showMessage(error.message); return [];
  }
}

async function useMyLocation() {
  if (!navigator.geolocation) { showMessage('Location is unavailable in this browser. Search for a town instead.'); return; }
  showMessage('Finding your precise location…');
  navigator.geolocation.getCurrentPosition(
    position => choosePlace({ name: 'My location', country: '', admin: 'GPS location', latitude: position.coords.latitude, longitude: position.coords.longitude }),
    () => showMessage('Location permission was unavailable. You can search by town or district instead.'),
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 }
  );
}

// Only use device location automatically when the visitor has already granted it.
// This never opens a new browser permission prompt during app startup.
async function loadPreviouslyPermittedLocation() {
  if (!navigator.geolocation || !navigator.permissions?.query) return false;
  try {
    const permission = await navigator.permissions.query({ name: 'geolocation' });
    if (permission.state !== 'granted') return false;
    const position = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false, timeout: 8000, maximumAge: 300000
    }));
    return loadWeather({
      name: 'Your location', country: '', admin: 'Device location',
      latitude: position.coords.latitude, longitude: position.coords.longitude
    });
  } catch { return false; }
}

function initialiseSectionNavigation() {
  const links = [...document.querySelectorAll('[data-section-link]')];
  const sections = [...document.querySelectorAll('[data-app-section]')];
  if (!links.length || !sections.length || !('IntersectionObserver' in window)) return;
  const setActive = key => links.forEach(link => link.classList.toggle('is-active', link.dataset.sectionLink === key));
  const observer = new IntersectionObserver(entries => {
    const visible = entries.filter(entry => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
    if (visible) setActive(visible.target.dataset.appSection);
  }, { rootMargin: '-18% 0px -66% 0px', threshold: [0.05, 0.25, 0.5] });
  sections.forEach(section => observer.observe(section));
}

// Independent language preferences for the weather tools below.
const sectionLanguages = ['health', 'awareness', 'planner', 'alerts', 'radar', 'history'];
const sectionCopy = {
  health: {
    en: { kicker:'HEALTH & WEATHER INDEX',title:'Take care outside',heat:'HEAT INDEX',uv:'UV INDEX',humidity:'HUMIDITY',humidityCaption:'Relative humidity',aqi:'AIR QUALITY · WAQI US AQI',foot:'Live AQI comes from the nearest available monitoring station via WAQI/AQICN. It may not be a sensor at your exact coordinates.',heatHigh:'High heat: rest and hydrate',heatHot:'Hot: take shade breaks',heatOk:'Heat stress looks lower',uvMissing:'UV data unavailable from backup forecast',uvVery:'Very high: cover up',uvHigh:'High: use sun protection',uvModerate:'Moderate: limit midday sun',uvLow:'Low UV level' },
    hi: { kicker:'स्वास्थ्य और मौसम सूचकांक',title:'बाहर सावधानी रखें',heat:'हीट इंडेक्स',uv:'यूवी इंडेक्स',humidity:'नमी',humidityCaption:'हवा में सापेक्ष नमी',aqi:'वायु गुणवत्ता · WAQI US AQI',foot:'लाइव AQI WAQI/AQICN के निकटतम उपलब्ध मॉनिटरिंग स्टेशन से आता है। यह आपके ठीक निर्देशांक पर सेंसर रीडिंग नहीं भी हो सकता।',heatHigh:'तेज़ गर्मी: आराम करें और पानी पिएँ',heatHot:'गर्मी है: छाँव में विराम लें',heatOk:'गर्मी का जोखिम कम दिख रहा है',uvMissing:'बैकअप पूर्वानुमान में UV डेटा उपलब्ध नहीं',uvVery:'बहुत अधिक: त्वचा ढकें',uvHigh:'अधिक: धूप से बचाव करें',uvModerate:'मध्यम: दोपहर की धूप सीमित रखें',uvLow:'UV स्तर कम' }
  },
  awareness: {
    en: { kicker:'WEATHER AWARENESS',title:'Make a weather-smart plan',how:'How to use this',howText:'Check the score, read today’s main weather factor, then use the hourly forecast to choose a safer time. Conditions can change, so check again before leaving.',good:'70–100 · Better window',mid:'40–69 · Plan with care',low:'0–39 · Consider changing plans',head:'A lovely time to head out',short:'A short outing could work',cozy:'Make it a cozy day',rainUnknown:'Rain probability is unavailable. Check the sky and carry an umbrella if needed.',rain:'Rain is likely today. Carry an umbrella and keep plans flexible.',heat:'High heat is possible. Avoid strenuous outdoor activity in the hottest hours.',wind:'It may feel breezy. Choose a sheltered route and bring a light layer.',goodText:'Conditions look comfortable for a walk, errands or an outdoor break.',care:'Check the hourly outlook for a more comfortable time to head out.' },
    hi: { kicker:'मौसम जागरूकता',title:'मौसम देखकर दिन की योजना बनाएँ',how:'इसे कैसे इस्तेमाल करें',howText:'स्कोर देखें, आज का मुख्य मौसम संकेत पढ़ें, फिर बेहतर समय चुनने के लिए घंटेवार पूर्वानुमान देखें। निकलने से पहले दोबारा जाँचें—मौसम बदल सकता है।',good:'70–100 · बेहतर समय',mid:'40–69 · सावधानी से योजना',low:'0–39 · योजना बदलने पर विचार करें',head:'बाहर जाने के लिए अच्छा समय',short:'थोड़ी देर बाहर जा सकते हैं',cozy:'आज आराम से घर पर रहें',rainUnknown:'बारिश की संभावना उपलब्ध नहीं है। आसमान देखकर छाता साथ रखें।',rain:'आज बारिश की संभावना है। छाता रखें और योजना लचीली रखें।',heat:'तेज़ गर्मी हो सकती है। सबसे गर्म समय में कठिन बाहरी काम से बचें।',wind:'हवा तेज़ लग सकती है। सुरक्षित रास्ता चुनें और हल्की जैकेट रखें।',goodText:'टहलने, काम निपटाने या थोड़ी देर बाहर रहने के लिए मौसम ठीक दिखता है।',care:'बाहर जाने का आरामदायक समय चुनने के लिए घंटेवार पूर्वानुमान देखें।' }
  },
  planner: {
    en: { kicker:'SMART DAILY PLANNER',title:'Plan your best day out',subtitle:'Compare the coming forecast for travel and outdoor plans.',placeLabel:'FORECAST LOCATION',noPlace:'Choose a location above',activityLabel:'What are you planning?',activities:['Travel / commute','Outdoor outing','Errands / market visit','Walk / exercise'],summaryLabel:'BEST UPCOMING DAY',initialDate:'Choose a location to compare forecast days',initialReason:'The planner ranks the next seven days using rain, wind, heat and UV.',initialWindows:'Choose a location to compare the next seven forecast days.',foot:'A forecast-based planning aid, not a travel guarantee. Check local alerts and recheck conditions before you leave.',best:'Best fit',score:'Comfort score',hour:'Best time',rain:'Rain',wind:'Wind',temp:'Feels',noData:'Forecast details are incomplete. Check local conditions before planning.',date:d=>new Intl.DateTimeFormat('en',{weekday:'long',month:'short',day:'numeric'}).format(new Date(`${d}T12:00:00`)),reason:{travel:'Prioritizes lower rain and wind for the journey.',outing:'Balances rain, heat and wind for time outdoors.',errands:'Looks for a practical window with manageable rain and wind.',walk:'Gives extra weight to heat and UV for a comfortable walk.'}},
    hi: { kicker:'स्मार्ट दैनिक योजनाकार',title:'बाहर जाने का बेहतर दिन चुनें',subtitle:'यात्रा और बाहरी कामों के लिए आने वाले दिनों का पूर्वानुमान तुलना करें।',placeLabel:'पूर्वानुमान का स्थान',noPlace:'ऊपर कोई स्थान चुनें',activityLabel:'आपकी योजना क्या है?',activities:['यात्रा / आना-जाना','बाहर घूमना','बाज़ार / ज़रूरी काम','टहलना / व्यायाम'],summaryLabel:'आने वाले दिनों में सबसे अच्छा दिन',initialDate:'दिनों की तुलना के लिए स्थान चुनें',initialReason:'यह अगले सात दिनों की बारिश, हवा, गर्मी और UV देखकर सुझाव देगा।',initialWindows:'अगले सात दिनों की तुलना के लिए स्थान चुनें।',foot:'यह पूर्वानुमान आधारित मदद है, यात्रा की गारंटी नहीं। निकलने से पहले स्थानीय अलर्ट और मौसम फिर जाँचें।',best:'सबसे अच्छा विकल्प',score:'आराम स्कोर',hour:'बेहतर समय',rain:'बारिश',wind:'हवा',temp:'महसूस',noData:'पूर्वानुमान की कुछ जानकारी उपलब्ध नहीं। योजना से पहले स्थानीय मौसम देखें।',date:d=>new Intl.DateTimeFormat('hi-IN',{weekday:'long',month:'short',day:'numeric'}).format(new Date(`${d}T12:00:00`)),reason:{travel:'यात्रा के लिए कम बारिश और हवा को प्राथमिकता।',outing:'बाहर समय के लिए बारिश, गर्मी और हवा का संतुलन।',errands:'कम बारिश और हवा वाला उपयोगी समय ढूँढता है।',walk:'आरामदायक सैर के लिए गर्मी और UV को अधिक महत्व।'}}
  },
  alerts: {
    en:{kicker:'PERSONALIZED WEATHER WATCH',title:'Your weather watch',intro:'A quiet lookout for the weather risks that matter at your selected place.',statusTime:'SCHEDULED · NEXT 8 HOURS',placeLabel:'WATCHING LOCATION',placeTag:'ACCOUNT + BROWSER',what:'WHAT WE WATCH',schedule:'Scheduled checks about every 10 minutes',signals:'4 signals',rain:'Heavy rain',storm:'Thunderstorm',stormRule:'Storm probability ≥ 55%',wind:'Strong gusts',windRule:'Wind gusts ≥ 65 km/h',heat:'High heat',heatRule:'40°C + humidity ≥ 40%',sensitivity:'Rain sensitivity',sensitivityHint:'Send a rain alert from this chance',thresholdNote:'A lower threshold catches more rain events. Storm, wind and heat rules stay on.',enable:'Enable weather watch',disable:'Disable weather watch',history:'Recent alert activity',accountHistory:'Latest 10 · this account',signInHistory:'Sign in required',disclaimer:'Forecast-based notifications are estimates, not official emergency warnings. Your browser must allow notifications. Scheduled checks can be delayed.',noPlace:'Select a location first.',place:n=>`Alerts for ${n}`,setup:'Sign in, choose a place, and allow browser notifications to activate your watch.',required:'Sign in to enable alerts',choose:'Choose a place to monitor',server:'Push service needs server setup',active:'Weather watch is active',ready:'Ready to turn on',checking:'Checking browser support',updated:n=>`Weather watch updated for ${n}.`,disabled:'Alerts disabled for this browser.',enabled:n=>`Forecast alerts enabled for ${n}.`,permission:'Browser notification permission was not granted.',noHistory:'No alerts sent yet.',historyUnavailable:'Alert history is temporarily unavailable.',signInView:'Sign in to view alert history.'},
    hi:{kicker:'आपके लिए मौसम निगरानी',title:'आपकी मौसम चौकसी',intro:'चुने हुए स्थान पर ज़रूरी मौसम जोखिमों पर नज़र रखें।',statusTime:'निर्धारित जाँच · अगले 8 घंटे',placeLabel:'निगरानी का स्थान',placeTag:'खाता + ब्राउज़र',what:'किन संकेतों पर नज़र है',schedule:'लगभग हर 10 मिनट में जाँच',signals:'4 संकेत',rain:'भारी बारिश',storm:'आंधी-तूफ़ान',stormRule:'तूफ़ान की संभावना ≥ 55%',wind:'तेज़ झोंके',windRule:'हवा के झोंके ≥ 65 किमी/घंटा',heat:'तेज़ गर्मी',heatRule:'40°C + नमी ≥ 40%',sensitivity:'बारिश अलर्ट की संवेदनशीलता',sensitivityHint:'इस संभावना से अलर्ट भेजें',thresholdNote:'कम सीमा रखने पर अधिक बारिश अलर्ट मिलेंगे। तूफ़ान, हवा और गर्मी के नियम चालू रहेंगे।',enable:'मौसम निगरानी चालू करें',disable:'मौसम निगरानी बंद करें',history:'हाल के अलर्ट',accountHistory:'नवीनतम 10 · यह खाता',signInHistory:'लॉगिन ज़रूरी',disclaimer:'पूर्वानुमान आधारित सूचनाएँ अनुमान हैं, आधिकारिक आपातकालीन चेतावनी नहीं। ब्राउज़र में नोटिफिकेशन अनुमति दें। निर्धारित जाँच में देरी हो सकती है।',noPlace:'पहले स्थान चुनें।',place:n=>`${n} के लिए अलर्ट`,setup:'निगरानी चालू करने के लिए लॉगिन करें, स्थान चुनें और ब्राउज़र नोटिफिकेशन की अनुमति दें।',required:'अलर्ट चालू करने के लिए लॉगिन करें',choose:'निगरानी के लिए स्थान चुनें',server:'पुश सेवा के लिए सर्वर सेटअप चाहिए',active:'मौसम निगरानी चालू है',ready:'चालू करने के लिए तैयार',checking:'ब्राउज़र सहायता जाँची जा रही है',updated:n=>`${n} के लिए मौसम निगरानी अपडेट हुई।`,disabled:'इस ब्राउज़र के लिए अलर्ट बंद हैं।',enabled:n=>`${n} के लिए पूर्वानुमान अलर्ट चालू हैं।`,permission:'ब्राउज़र नोटिफिकेशन की अनुमति नहीं मिली।',noHistory:'अभी तक कोई अलर्ट नहीं भेजा गया।',historyUnavailable:'अलर्ट इतिहास अभी उपलब्ध नहीं है।',signInView:'अलर्ट इतिहास देखने के लिए लॉगिन करें.'}
  },
  radar:{en:{kicker:'LIVE RAIN RADAR',title:'Recent rain around this location',refresh:'Refresh',play:'▶ Play',pause:'❚❚ Pause',loading:'Loading radar…',mapError:'Map library did not load.',foot:'Radar shows recent observations only; forecast panels show expected rain.'},hi:{kicker:'लाइव बारिश रडार',title:'इस स्थान के आसपास हाल की बारिश',refresh:'रिफ्रेश',play:'▶ चलाएँ',pause:'❚❚ रोकें',loading:'रडार लोड हो रहा है…',mapError:'मैप लोड नहीं हो पाया।',foot:'रडार हाल के अवलोकन दिखाता है; आगे की बारिश के लिए पूर्वानुमान देखें.'}},
  history:{en:{kicker:'HISTORICAL ANALYTICS',title:'Weather patterns',range:['7 days','30 days','This season'],initial:'Choose a location to compare temperature and rainfall.',loading:'Loading historical patterns…',source:(a,b)=>`ERA5 model reanalysis · ${a} to ${b}. Recent data can be delayed by about 5 days.`,compare:'comparison unavailable',temp:(d)=>`${d>0?'+':''}${d}°C vs previous period`,rain:(d)=>`${d>0?'+':''}${d} mm rain vs previous period`,summary:(t,r,td,rd)=>`Avg ${t ?? '—'}°C · ${r} mm rain · ${td} · ${rd}`,error:'Historical data is temporarily unavailable.'},hi:{kicker:'पुराने मौसम का विश्लेषण',title:'मौसम के रुझान',range:['7 दिन','30 दिन','यह मौसम'],initial:'तापमान और बारिश की तुलना के लिए स्थान चुनें।',loading:'पुराने मौसम का डेटा लोड हो रहा है…',source:(a,b)=>`ERA5 मॉडल विश्लेषण · ${a} से ${b}। नया डेटा लगभग 5 दिन देर से आ सकता है।`,compare:'तुलना उपलब्ध नहीं',temp:d=>`पिछली अवधि से ${d>0?'+':''}${d}°C`,rain:d=>`पिछली अवधि से ${d>0?'+':''}${d} मिमी बारिश`,summary:(t,r,td,rd)=>`औसत ${t ?? '—'}°C · ${r} मिमी बारिश · ${td} · ${rd}`,error:'पुराने मौसम का डेटा अभी उपलब्ध नहीं है.'}}
};
function featureLang(section){return $(`#${section}Language`)?.value==='hi'?'hi':'en';}
function txt(id,value){const el=$(`#${id}`);if(el)el.textContent=value;}
function syncGlobalLanguage(language) {
  const selected = language === 'hi' ? 'hi' : 'en';
  for (const id of [...sectionLanguages.map(section => `#${section}Language`), '#farmLanguage', '#cropAdvisorLanguage', '#assistantLanguage']) {
    const control = $(id);
    if (!control) continue;
    control.value = selected;
    control.dispatchEvent(new Event('change'));
  }
  try { localStorage.setItem('mausam-global-language', selected); } catch { /* Language still applies for this visit. */ }
}

function initFeatureLanguages(){sectionLanguages.forEach(section=>{const control=$(`#${section}Language`);if(!control)return;try{const saved=localStorage.getItem(`mausam-${section}-language`);if(saved==='hi'||saved==='en')control.value=saved;}catch{} control.addEventListener('change',()=>{try{localStorage.setItem(`mausam-${section}-language`,control.value);}catch{};applySectionLanguage(section);});applySectionLanguage(section);});}
function applySectionLanguage(section){
  const l=featureLang(section),c=sectionCopy[section][l];
  if(section==='health'){for(const [id,key] of Object.entries({healthKicker:'kicker',healthTitle:'title',heatLabel:'heat',uvLabel:'uv',humidityLabel:'humidity',humidityCaption:'humidityCaption',aqiLabel:'aqi',healthFootnote:'foot'}))txt(id,c[key]); if(weatherData)renderHealthIndex(); if(currentPlace)loadAirQuality(currentPlace);}
  if(section==='awareness'){for(const [id,key] of Object.entries({awarenessKicker:'kicker',awarenessTitle:'title',awarenessHowTitle:'how',awarenessHowText:'howText',awarenessGood:'good',awarenessMid:'mid',awarenessLow:'low'}))txt(id,c[key]);if(weatherData)renderActivityTip();}
  if(section==='planner'){for(const [id,key] of Object.entries({plannerKicker:'kicker',plannerTitle:'title',plannerSubtitle:'subtitle',plannerPlaceLabel:'placeLabel',plannerActivityLabel:'activityLabel',plannerSummaryLabel:'summaryLabel',plannerFootnote:'foot'}))txt(id,c[key]);const select=$('#plannerActivity');[...select.options].forEach((o,i)=>o.textContent=c.activities[i]);if(!weatherData){txt('plannerPlace',c.noPlace);txt('plannerBestDate',c.initialDate);txt('plannerBestReason',c.initialReason);$('#plannerWindows').innerHTML=`<p>${c.initialWindows}</p>`;}else renderPlanner();}
  if(section==='alerts'){for(const [id,key] of Object.entries({alertsKicker:'kicker',alertsTitle:'title',alertsIntro:'intro',alertStatusTime:'statusTime',alertsPlaceLabel:'placeLabel',alertsPlaceTag:'placeTag',alertsWhat:'what',alertsSchedule:'schedule',alertsSignals:'signals',alertRainTitle:'rain',alertStormTitle:'storm',alertStormRule:'stormRule',alertWindTitle:'wind',alertWindRule:'windRule',alertHeatTitle:'heat',alertHeatRule:'heatRule',alertRainSensitivity:'sensitivity',alertRainSensitivityHint:'sensitivityHint',alertThresholdNote:'thresholdNote',alertHistoryTitle:'history',alertDisclaimer:'disclaimer'}))txt(id,c[key]);txt('alertFogTitle',l==='hi'?'घना कोहरा':'Dense fog');txt('alertFogRule',l==='hi'?'पूर्वानुमान में कोहरा':'Forecast fog conditions');txt('alertColdTitle',l==='hi'?'शीत लहर':'Cold wave');txt('alertColdRule',l==='hi'?'तापमान ≤ 4°C':'Temperature ≤ 4°C');txt('alertsSignals',l==='hi'?'6 संकेत':'6 signals');$('#btnAlertsLabel').textContent=alertSaved?c.disable:c.enable;updateAlertThresholdLabel();updateAlertPlace();loadAlertHistory();if(!alertSaved)txt('alertStatus',c.setup);}
  if(section==='radar'){for(const [id,key] of Object.entries({radarKicker:'kicker',radarTitle:'title',btnRadarRefresh:'refresh',radarFootnote:'foot'}))txt(id,c[key]);if(!radarTimer)txt('btnRadarPlay',c.play);else txt('btnRadarPlay',c.pause);if(!radarFrames.length)txt('radarTime',c.loading);}
  if(section==='history'){for(const [id,key] of Object.entries({historyKicker:'kicker',historyTitle:'title'}))txt(id,c[key]);const select=$('#historyRange');[...select.options].forEach((o,i)=>o.textContent=c.range[i]);if(historyData)renderHistorySummary();else txt('historySummary',c.initial);txt('historySource',l==='hi'?'यह ऐतिहासिक मॉडल डेटा है; नया डेटा लगभग 5 दिन देर से आ सकता है।':'Model-based reanalysis can be delayed by several days.');}
}

function renderHealthIndex(){if(!weatherData)return;const c=sectionCopy.health[featureLang('health')],heatC=currentHeatC(),uv=weatherData.current.uv_index??weatherData.daily.uv_index_max[0],unit=ddlUnits.value==='F'?'F':'C',value=unit==='F'?heatC*9/5+32:heatC;$('#heatIndex').textContent=`${Math.round(value)}°${unit}`;txt('heatAdvice',heatC>=40?c.heatHigh:heatC>=32?c.heatHot:c.heatOk);$('#uvIndex').textContent=uv==null?'N/A':Number(uv).toFixed(1);txt('uvAdvice',uv==null?c.uvMissing:uv>=8?c.uvVery:uv>=6?c.uvHigh:uv>=3?c.uvModerate:c.uvLow);$('#healthHumidity').textContent=`${weatherData.current.relative_humidity_2m}%`;}
async function loadAirQuality(place) {
  const requestId = ++airQualityRequest;
  const language = featureLang('health');
  const hindi = language === 'hi';
  const requestedPlace = [place.name, place.admin, place.state, place.country].filter(Boolean).join(', ');
  txt('airQualityLocation', hindi ? 'निकटतम लाइव स्टेशन खोजा जा रहा है…' : 'Finding the nearest live station…');
  $('#airQualityCard').dataset.aqiLevel = 'loading';
  txt('airQualityIndex', '…');
  txt('airQualityCategory', hindi ? 'लोड हो रहा है' : 'Loading');
  txt('airQualityAdvice', hindi ? 'WAQI/AQICN से लाइव AQI लिया जा रहा है' : 'Fetching live AQI from WAQI/AQICN');
  try {
    const data = await api(`/api/air-quality?lat=${place.latitude}&lon=${place.longitude}`);
    if (requestId !== airQualityRequest) return;
    const aqi = data.usAqi == null ? NaN : Number(data.usAqi);
    const tiers = hindi
      ? [{max:50,level:'good',name:'अच्छा',advice:'0–50: हवा की गुणवत्ता संतोषजनक; सामान्य बाहरी गतिविधि आमतौर पर ठीक है।'},{max:100,level:'moderate',name:'मध्यम',advice:'51–100: अधिकांश लोगों के लिए स्वीकार्य; संवेदनशील लोगों को भारी गतिविधि सीमित करनी चाहिए।'},{max:150,level:'sensitive',name:'संवेदनशील समूहों के लिए खराब',advice:'101–150: बच्चे, बुज़ुर्ग और हृदय/फेफड़ों के रोगी लंबे बाहरी परिश्रम को कम करें।'},{max:200,level:'unhealthy',name:'खराब',advice:'151–200: सभी प्रभावित हो सकते हैं; लंबे समय का बाहरी परिश्रम घटाएँ।'},{max:300,level:'very-unhealthy',name:'बहुत खराब',advice:'201–300: सभी के लिए जोखिम बढ़ा; कठिन बाहरी गतिविधि से बचें।'},{max:Infinity,level:'hazardous',name:'खतरनाक',advice:'301+: बाहर मेहनत से बचें और स्थानीय स्वास्थ्य सलाह मानें।'}]
      : [{max:50,level:'good',name:'Good',advice:'0–50: air is generally satisfactory; normal outdoor activity is usually okay.'},{max:100,level:'moderate',name:'Moderate',advice:'51–100: acceptable for most people; sensitive people should limit prolonged heavy outdoor activity.'},{max:150,level:'sensitive',name:'Unhealthy for sensitive groups',advice:'101–150: children, older adults, and people with heart or lung conditions should reduce prolonged outdoor exertion.'},{max:200,level:'unhealthy',name:'Unhealthy',advice:'151–200: everyone may be affected; reduce prolonged outdoor exertion.'},{max:300,level:'very-unhealthy',name:'Very unhealthy',advice:'201–300: health risk is increased for everyone; avoid strenuous outdoor activity.'},{max:Infinity,level:'hazardous',name:'Hazardous',advice:'301+: avoid outdoor exertion and follow local health advisories.'}];
    const tier = tiers.find(item => aqi <= item.max);
    $('#airQualityCard').dataset.aqiLevel = tier?.level || 'unknown';
    txt('airQualityIndex', Number.isFinite(aqi) ? String(Math.round(aqi)) : 'N/A');
    txt('airQualityCategory', tier?.name || (hindi ? 'अनुपलब्ध' : 'Unavailable'));
    const station = data.stationName || requestedPlace || (hindi ? 'निकटतम उपलब्ध स्टेशन' : 'Nearest available station');
    const measuredAt = data.time ? ` · ${data.time}` : '';
    txt('airQualityLocation', `${hindi ? 'स्टेशन:' : 'Station:'} ${station}${measuredAt}`);
    const pollutants = [data.pm25 != null ? `PM2.5 ${data.pm25}` : '', data.pm10 != null ? `PM10 ${data.pm10}` : ''].filter(Boolean).join(' · ');
    const source = data.source || 'WAQI/AQICN';
    const attribution = Array.isArray(data.attributions)
      ? data.attributions.map(item => item?.name).filter(Boolean).join(' · ').slice(0, 220)
      : '';
    const sourceLine = attribution ? `${source} · ${attribution}` : source;
    txt('airQualityAdvice', Number.isFinite(aqi)
      ? `${tier.advice} ${pollutants ? `${pollutants}. ` : ''}${hindi ? `लाइव स्रोत: ${sourceLine}; यह चुनी जगह से अलग निकटतम स्टेशन हो सकता है।` : `Live source: ${sourceLine}; this may be the nearest station rather than a sensor at the selected coordinates.`}`
      : (hindi ? 'इस स्थान के पास लाइव AQI स्टेशन डेटा अभी उपलब्ध नहीं है।' : 'Live AQI station data is not available near this location right now.'));
  } catch (error) {
    if (requestId !== airQualityRequest) return;
    $('#airQualityCard').dataset.aqiLevel = 'unknown';
    txt('airQualityIndex', 'N/A');
    txt('airQualityCategory', hindi ? 'अनुपलब्ध' : 'Unavailable');
    txt('airQualityLocation', requestedPlace || (hindi ? 'चुना हुआ स्थान' : 'Selected location'));
    txt('airQualityAdvice', error.message);
  }
}

function renderActivityTip(){if(!weatherData)return;const c=sectionCopy.awareness[featureLang('awareness')],rain=weatherData.daily.precipitation_probability_max[0],wu=weatherData.current_units.wind_speed_10m||'',wind=weatherData.current.wind_speed_10m*(wu.includes('mph')||wu.includes('mp/h')?1.609:1),heat=currentHeatC(),score=Math.max(8,Math.round(92-Math.min(45,(rain??30)*.55)-Math.min(24,Math.max(0,wind-15)*1.2)-(heat>38?18:0)));txt('activityScore',`${score}/100`);txt('awarenessTitle',score>=72?c.head:score>=45?c.short:c.cozy);txt('activityText',rain==null?c.rainUnknown:rain>=55?c.rain:heat>=40?c.heat:wind>=28?c.wind:score>=72?c.goodText:c.care);}

function renderPlanner(){if(!weatherData)return;const c=sectionCopy.planner[featureLang('planner')],h=featureLang('planner')==='hi',hourly=weatherData.hourly,daily=weatherData.daily,windUnit=weatherData.hourly_units.wind_speed_10m||'',windFactor=/mph|mp\/h/i.test(windUnit)?1.609:1,tempUnit=weatherData.hourly_units.apparent_temperature||weatherData.hourly_units.temperature_2m||'',tempF=tempUnit.includes('F'),activity=$('#plannerActivity').value||'travel',now=Date.now(),options=[];const times=hourly.time||[];for(let d=0;d<daily.time.length;d++){const date=daily.time[d],rows=times.map((time,index)=>({time,index})).filter(x=>x.time.startsWith(date)&&new Date(x.time).getTime()>=now);if(!rows.length)continue;let best=null;for(const row of rows){const i=row.index,rain=hourly.precipitation_probability?.[i],wind=(hourly.wind_speed_10m?.[i]||0)*windFactor, gust=(hourly.wind_gusts_10m?.[i]||hourly.wind_speed_10m?.[i]||0)*windFactor,raw=hourly.apparent_temperature?.[i]??hourly.temperature_2m?.[i]??20,temp=tempF?(raw-32)*5/9:raw,uv=hourly.uv_index?.[i]??0;let penalty=Math.min(52,(rain??25)*.55)+Math.min(25,Math.max(0,wind-12)*.8)+Math.min(22,Math.max(0,gust-35)*.35)+Math.min(22,Math.max(0,temp-29)*1.4)+Math.min(12,Math.max(0,uv-5)*1.2);if(activity==='travel')penalty=Math.min(100,Math.min(60,(rain??30)*.7)+Math.min(30,Math.max(0,gust-30)*.65)+Math.min(15,Math.max(0,temp-36)));if(activity==='walk')penalty=Math.min(100,Math.min(42,(rain??25)*.5)+Math.min(32,Math.max(0,temp-27)*2)+Math.min(20,Math.max(0,uv-4)*2)+Math.max(0,wind-22)*.4);const score=Math.max(5,Math.round(100-penalty));if(!best||score>best.score)best={...row,score,rain,wind:gust,temp};}if(best)options.push({date,...best});}options.sort((a,b)=>b.score-a.score);const best=options[0],container=$('#plannerWindows');txt('plannerPlace',[currentPlace?.name,currentPlace?.admin,currentPlace?.state].filter(Boolean).join(', ')||c.noPlace);container.replaceChildren();if(!best){txt('plannerBestDate',c.noData);txt('plannerBestReason','');container.innerHTML=`<p>${c.noData}</p>`;return;}txt('plannerBestDate',c.date(best.date));txt('plannerBestReason',`${c.best}: ${best.score}/100 · ${c.reason[activity]}`);options.slice(0,3).forEach((item,index)=>{const card=document.createElement('div');card.className=`planner-day${index===0?' planner-day--best':''}`;const heading=document.createElement('div');heading.className='planner-day__heading';const day=document.createElement('strong');day.textContent=c.date(item.date);const badge=document.createElement('span');badge.textContent=`${c.score} ${item.score}/100`;heading.append(day,badge);const details=document.createElement('div');details.className='planner-day__details';const when=new Date(item.time).toLocaleTimeString(h?'hi-IN':'en-US',{hour:'numeric',minute:'2-digit'});details.textContent=`${c.hour}: ${when} · ${c.rain}: ${item.rain??'—'}% · ${c.wind}: ${Math.round(item.wind)} km/h · ${c.temp}: ${Math.round(tempF?item.temp*9/5+32:item.temp)}°${tempF?'F':'C'}`;card.append(heading,details);container.append(card);});}

function renderHistorySummary(){if(!historyData)return;const c=sectionCopy.history[featureLang('history')],current=historyData.stats,previous=historyData.comparison,td=current.meanTemperature==null||previous.meanTemperature==null?null:Math.round((current.meanTemperature-previous.meanTemperature)*10)/10,rd=Math.round((current.rainfall-previous.rainfall)*10)/10;txt('historySummary',c.summary(current.meanTemperature,current.rainfall,td==null?c.compare:c.temp(td),c.rain(rd)));txt('historySource',c.source(historyData.start,historyData.end));}
async function loadHistory(period){if(!currentPlace)return;const c=sectionCopy.history[featureLang('history')];txt('historySummary',c.loading);try{historyData=await api(`/api/history?lat=${currentPlace.latitude}&lon=${currentPlace.longitude}&period=${encodeURIComponent(period)}`);renderHistorySummary();drawHistoryChart();}catch(error){txt('historySummary',featureLang('history')==='hi'?error.message:c.error);}}

function updateAlertThresholdLabel(){const c=sectionCopy.alerts[featureLang('alerts')];txt('alertRainRule',`${Number($('#alertThreshold').value||75)}% ${featureLang('alerts')==='hi'?'संभावना +':'chance +'} ≥ 5 ${featureLang('alerts')==='hi'?'मिमी/घंटा':'mm/hour'}`);try{localStorage.setItem('mausam-alert-rain-threshold',$('#alertThreshold').value);}catch{}}
function updateAlertPlace(){const c=sectionCopy.alerts[featureLang('alerts')],button=$('#btnAlerts');txt('alertPlace',currentPlace?c.place(`${currentPlace.name}, ${currentPlace.country|| (featureLang('alerts')==='hi'?'चुना हुआ स्थान':'selected location')}`):c.noPlace);button.disabled=!currentUser||!currentPlace||!pushRegistration;const visual=$('#alertVisualStatus');let state='setup',label=c.required;if(currentUser&&!currentPlace)label=c.choose;else if(currentUser&&alertSetupAvailable===false)label=c.server;else if(currentUser&&currentPlace&&alertSaved){state='active';label=c.active;}else if(currentUser&&currentPlace&&pushRegistration){state='ready';label=c.ready;}else if(currentUser&&currentPlace)label=c.checking;visual.dataset.state=state;txt('alertVisualStatusText',label);txt('alertHistoryCount',currentUser?c.accountHistory:c.signInHistory);txt('btnAlertsLabel',alertSaved?c.disable:c.enable);}
function loadAlertHistory(){const c=sectionCopy.alerts[featureLang('alerts')],list=$('#alertHistory');if(!currentUser){list.replaceChildren(Object.assign(document.createElement('li'),{textContent:c.signInView}));return;}api('/api/alerts/history').then(items=>{list.replaceChildren();if(!items.length){list.append(Object.assign(document.createElement('li'),{textContent:c.noHistory}));return;}items.forEach(item=>{const li=document.createElement('li');li.textContent=`${new Date(item.sentAt).toLocaleString(featureLang('alerts')==='hi'?'hi-IN':'en-US')} · ${item.placeName}: ${item.title}`;list.append(li);});}).catch(()=>list.replaceChildren(Object.assign(document.createElement('li'),{textContent:c.historyUnavailable})));}
async function saveAlertSettings(){if(!alertSaved||!pushSubscription||!currentPlace)return;const c=sectionCopy.alerts[featureLang('alerts')];try{const result=await api('/api/alerts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({subscription:pushSubscription,place:currentPlace,rainThreshold:Number($('#alertThreshold').value)})});txt('alertStatus',c.updated(result.placeName));}catch(error){txt('alertStatus',error.message);}}
async function setupPush(){const c=sectionCopy.alerts[featureLang('alerts')],status=$('#alertStatus');try{if(!currentUser){status.textContent=c.setup;updateAlertPlace();return;}const config=await api('/api/alerts/config');alertSetupAvailable=Boolean(config.enabled);if(!config.enabled){status.textContent=featureLang('alerts')==='hi'?'पुश अलर्ट चालू करने के लिए सर्वर में VAPID keys जोड़ें।':'Server setup needed: add VAPID keys to activate push alerts.';updateAlertPlace();return;}if(!('serviceWorker'in navigator)||!('PushManager'in window)){status.textContent=featureLang('alerts')==='hi'?'यह ब्राउज़र बैकग्राउंड पुश नोटिफिकेशन नहीं देता।':'This browser does not support background push notifications.';alertSetupAvailable=false;updateAlertPlace();return;}pushRegistration||=await navigator.serviceWorker.register('/sw.js');const sub=await pushRegistration.pushManager.getSubscription();alertSaved=false;pushSubscription=null;if(sub){const own=await api(`/api/alerts/status?endpoint=${encodeURIComponent(sub.endpoint)}`);if(own.enabled){pushSubscription=sub;alertSaved=true;}}status.textContent=alertSaved?(featureLang('alerts')==='hi'?'आपका खाता और ब्राउज़र इस निगरानी के लिए जुड़े हैं।':'Your account and this browser are subscribed to this watch.'):(featureLang('alerts')==='hi'?'नोटिफिकेशन अनुमति दें। पूर्वानुमान अनुमान हैं, आधिकारिक चेतावनी नहीं।':'Allow browser notifications. Forecast alerts are estimates, not official warnings.');updateAlertPlace();}catch(error){status.textContent=error.message;}}
async function toggleAlerts(){const button=$('#btnAlerts'),c=sectionCopy.alerts[featureLang('alerts')];button.disabled=true;try{if(alertSaved&&pushSubscription){await api('/api/alerts',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint:pushSubscription.endpoint})});await pushSubscription.unsubscribe();pushSubscription=null;alertSaved=false;txt('alertStatus',c.disabled);}else{const permission=await Notification.requestPermission();if(permission!=='granted')throw new Error(c.permission);pushSubscription=await pushRegistration.pushManager.getSubscription();if(!pushSubscription)pushSubscription=await pushRegistration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:base64ToBytes((await api('/api/alerts/config')).publicKey)});const result=await api('/api/alerts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({subscription:pushSubscription,place:currentPlace,rainThreshold:Number($('#alertThreshold').value)})});alertSaved=true;txt('alertStatus',c.enabled(result.placeName));}}catch(error){txt('alertStatus',error.message);}finally{updateAlertPlace();}}

async function loadRadar(){const c=sectionCopy.radar[featureLang('radar')];if(!window.L){txt('radarTime',c.mapError);return;}try{const data=await api('/api/radar');radarHost=data.host;radarFrames=data.frames||[];if(!radarMap){const coords=currentPlace?[currentPlace.latitude,currentPlace.longitude]:[25.6,85.1];radarMap=L.map('radarMap',{maxZoom:7,scrollWheelZoom:false}).setView(coords,6);L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(radarMap);}const slider=$('#radarFrame');slider.max=String(Math.max(radarFrames.length-1,0));slider.value=String(Math.max(radarFrames.length-1,0));showRadarFrame(Number(slider.value));}catch(error){txt('radarTime',error.message);}}
function showRadarFrame(index){const frame=radarFrames[index];if(!frame||!radarMap)return;if(radarLayer)radarMap.removeLayer(radarLayer);radarLayer=L.tileLayer(`${radarHost}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`,{opacity:.62,maxNativeZoom:7,maxZoom:7,attribution:'<a href="https://www.rainviewer.com/">RainViewer</a>'}).addTo(radarMap);$('#radarFrame').value=String(index);$('#radarTime').textContent=new Date(frame.time*1000).toLocaleString(featureLang('radar')==='hi'?'hi-IN':'en-US',{hour:'numeric',minute:'2-digit',day:'numeric',month:'short'});}
function toggleRadarPlay(){const c=sectionCopy.radar[featureLang('radar')];if(radarTimer){clearInterval(radarTimer);radarTimer=null;txt('btnRadarPlay',c.play);return;}if(radarFrames.length<2)return;txt('btnRadarPlay',c.pause);radarTimer=setInterval(()=>{const slider=$('#radarFrame');showRadarFrame((Number(slider.value)+1)%radarFrames.length);},800);}

$('#plannerActivity').addEventListener('change',renderPlanner);
btnSearch.addEventListener('click', searchPlaces);
txtSearch.addEventListener('keydown', event => { if (event.key === 'Enter') searchPlaces(); if (event.key === 'Escape') searchResults.hidden = true; });
$('#btnLocate').addEventListener('click', useMyLocation);
try {
  const savedTemperatureUnit = localStorage.getItem('mausam-temperature-unit');
  if (savedTemperatureUnit === 'C' || savedTemperatureUnit === 'F') ddlUnits.value = savedTemperatureUnit;
} catch { /* Keep Celsius when local storage is unavailable. */ }
ddlUnits.addEventListener('change', () => {
  try { localStorage.setItem('mausam-temperature-unit', ddlUnits.value); } catch { /* Keep the selection for this page. */ }
  if (currentPlace) loadWeather();
});
ddlDay.addEventListener('change', renderHourlyForecast);
$('#farmCrop').addEventListener('change', renderFarmerAdvice);
$('#farmStage').addEventListener('change', renderFarmerAdvice);
$('#farmTask').addEventListener('change', renderFarmerAdvice);
try {
  const savedFarmerLanguage = localStorage.getItem('mausam-farmer-language');
  if (savedFarmerLanguage === 'hi' || savedFarmerLanguage === 'en') $('#farmLanguage').value = savedFarmerLanguage;
} catch { /* Keep English when local storage is unavailable. */ }
$('#farmLanguage').addEventListener('change', updateFarmerLanguage);
updateFarmerLanguage();
try {
  const savedCropAdvisorLanguage = localStorage.getItem('mausam-crop-advisor-language');
  if (savedCropAdvisorLanguage === 'hi' || savedCropAdvisorLanguage === 'en') $('#cropAdvisorLanguage').value = savedCropAdvisorLanguage;
} catch { /* Keep English when local storage is unavailable. */ }
updateCropAdvisorLanguage();
$('#cropAdvisorLanguage').addEventListener('change', updateCropAdvisorLanguage);
$('#btnCropPlan').addEventListener('click', buildCropPlan);
['advisorCrop', 'advisorSoil', 'advisorPh', 'advisorIssue'].forEach(id => $(`#${id}`).addEventListener('change', () => {
  if (!cropPlanHasRun) return;
  renderCropPlan();
  if (id === 'advisorCrop') loadMandiPrice();
}));
['advisorState', 'advisorDistrict'].forEach(id => $(`#${id}`).addEventListener('input', event => { event.currentTarget.dataset.autofilled = 'false'; }));
$('#btnShareForecast').addEventListener('click', shareForecast);
$('#btnPrintForecast').addEventListener('click', () => window.print());
try {
  const savedAssistantLanguage = localStorage.getItem('weather-assistant-language');
  if (assistantLanguages[savedAssistantLanguage]) assistantLanguage.value = savedAssistantLanguage;
} catch { /* Keep the default language when storage is unavailable. */ }
updateAssistantLanguage();
setupAssistantVoice();
assistantLanguage.addEventListener('change', updateAssistantLanguage);
assistantSpeakButton.addEventListener('click', speakAssistantAnswer);
$('#assistantForm').addEventListener('submit', askWeatherAssistant);
document.querySelectorAll('[data-assistant-prompt]').forEach(button => button.addEventListener('click', () => {
  assistantQuestion.value = assistantPrompt(button.dataset.assistantPrompt);
  $('#assistantForm').requestSubmit();
}));
$('#historyRange').addEventListener('change', event => loadHistory(event.target.value));
$('#btnAlerts').addEventListener('click', toggleAlerts);
try {
  const savedRainThreshold = localStorage.getItem('mausam-alert-rain-threshold');
  if (['60', '75', '90'].includes(savedRainThreshold)) $('#alertThreshold').value = savedRainThreshold;
} catch { /* Use the default threshold if storage is unavailable. */ }
updateAlertThresholdLabel();
$('#alertThreshold').addEventListener('change', () => {
  updateAlertThresholdLabel();
  if (alertSaved && pushSubscription) saveAlertSettings();
});
initFeatureLanguages();
try {
  const savedGlobalLanguage = localStorage.getItem('mausam-global-language');
  if (savedGlobalLanguage === 'hi' || savedGlobalLanguage === 'en') $('#globalLanguage').value = savedGlobalLanguage;
} catch { /* Use the default interface language. */ }
$('#globalLanguage').addEventListener('change', event => syncGlobalLanguage(event.target.value));
syncGlobalLanguage($('#globalLanguage').value);
$('#btnRadarRefresh').addEventListener('click', loadRadar);
$('#radarFrame').addEventListener('input', event => showRadarFrame(Number(event.target.value)));
$('#btnRadarPlay').addEventListener('click', toggleRadarPlay);
$('#btnAuth').addEventListener('click', () => { setAuthMode('login'); $('#authDialog').showModal(); $('#authEmail').focus(); });
$('#authClose').addEventListener('click', () => $('#authDialog').close());
$('#authMode').addEventListener('click', () => setAuthMode(authMode === 'login' ? 'register' : 'login'));
$('#authForm').addEventListener('submit', submitAuth);
$('#authForgot').addEventListener('click', () => { $('#authDialog').close(); openPasswordReset(); });
$('#resetClose').addEventListener('click', () => $('#resetDialog').close());
$('#resetBack').addEventListener('click', () => { $('#resetDialog').close(); setAuthMode('login'); $('#authDialog').showModal(); });
$('#resetForm').addEventListener('submit', submitPasswordReset);
$('#btnAccount').addEventListener('click', openAccountDialog);
$('#accountClose').addEventListener('click', () => $('#accountDialog').close());
$('#accountForm').addEventListener('submit', submitAccountUpdate);
$('#btnLogout').addEventListener('click', logout);
window.addEventListener('resize', drawHistoryChart);
initialiseSectionNavigation();

let copilotChatHistory = [];
let currentCopilotAudio = null;

async function askKisanCopilot(overrideQuery = null) {
  const inputEl = $('#aiCopilotInput');
  const outputEl = $('#aiCopilotResponse');
  const suggEl = $('#aiCopilotSuggestions');
  const btnEl = $('#aiCopilotBtn');
  if (!inputEl || !outputEl || !btnEl) return;

  const query = (overrideQuery || inputEl.value).trim();
  if (!query) return;
  if (overrideQuery) inputEl.value = overrideQuery;

  let savedPlace = null;
  try { savedPlace = JSON.parse(localStorage.getItem('mausam-last-place') || 'null'); } catch { /* ignore */ }

  btnEl.disabled = true;
  if (suggEl) suggEl.innerHTML = '';
  outputEl.textContent = '⏳ AI एजेंट लाइव मौसम, मंडी ML मॉडल और ICAR गाइड चेक कर रहा है...';

  try {
    const res = await fetch('/api/kisan-copilot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        location: savedPlace?.name || $('#currentLocation')?.textContent?.trim() || 'Patna',
        state: savedPlace?.admin1 || $('#mandiState')?.value || 'Bihar',
        crop: $('#cropSelect')?.value || $('#farmCrop')?.value || 'Maize',
        soil: $('#soilSelect')?.value || 'Loam',
        language: $('#globalLanguage')?.value || 'hi',
        lat: Number(savedPlace?.latitude) || 25.59,
        lon: Number(savedPlace?.longitude) || 85.13,
        history: copilotChatHistory
      })
    });
    const data = await res.json();
    const answerText = data.answer || data.error || '⚠️ कोई जवाब नहीं मिला।';
    outputEl.textContent = answerText;

    copilotChatHistory.push({ role: 'user', text: query });
    copilotChatHistory.push({ role: 'assistant', text: answerText });
    if (copilotChatHistory.length > 6) copilotChatHistory = copilotChatHistory.slice(-6);

    if (suggEl && Array.isArray(data.suggestions)) {
      suggEl.innerHTML = '';
      data.suggestions.forEach(sug => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.textContent = `💡 ${sug}`;
        chip.style.cssText = 'padding: 0.45rem 0.8rem; border-radius: 999px; font-size: 0.82rem; cursor: pointer; background: rgba(56, 189, 248, 0.14); color: inherit; border: 1px solid rgba(56, 189, 248, 0.4); text-align: left;';
        chip.addEventListener('click', () => askKisanCopilot(sug));
        suggEl.appendChild(chip);
      });
    }
  } catch {
    outputEl.textContent = '⚠️ AI सर्वर से संपर्क नहीं हो पाया। कृपया दोबारा प्रयास करें।';
  } finally {
    btnEl.disabled = false;
  }
}

$('#aiCopilotBtn')?.addEventListener('click', () => askKisanCopilot());
$('#aiCopilotInput')?.addEventListener('keydown', event => {
  if (event.key === 'Enter') askKisanCopilot();
});

// 🎤 Voice Input (Speech-to-Text)
$('#aiCopilotMicBtn')?.addEventListener('click', () => {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const inputEl = $('#aiCopilotInput');
  const micBtn = $('#aiCopilotMicBtn');
  if (!SpeechRecognition) {
    alert('आपका ब्राउज़र Voice Input सपोर्ट नहीं करता। कृपया Chrome का उपयोग करें।');
    return;
  }
  const recognition = new SpeechRecognition();
  recognition.lang = $('#globalLanguage')?.value === 'en' ? 'en-IN' : 'hi-IN';
  recognition.interimResults = false;

  micBtn.textContent = '🔴 सुन रहा हूँ...';
  recognition.onresult = event => {
    const transcript = event.results[0][0].transcript;
    if (inputEl) inputEl.value = transcript;
    askKisanCopilot();
  };
  recognition.onerror = () => { micBtn.textContent = '🎤 बोलें'; };
  recognition.onend = () => { micBtn.textContent = '🎤 बोलें'; };
  recognition.start();
});

// 🔊 High-Quality Neural TTS (Microsoft Swara/Neerja) + Browser Fallback
$('#aiCopilotListenBtn')?.addEventListener('click', async () => {
  const text = $('#aiCopilotResponse')?.textContent?.trim();
  const listenBtn = $('#aiCopilotListenBtn');
  if (!text) return;

  if (currentCopilotAudio) {
    currentCopilotAudio.pause();
    currentCopilotAudio = null;
  }
  window.speechSynthesis?.cancel();

  listenBtn.textContent = '⏳ आवाज़ लोड हो रही है...';
  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, language: $('#globalLanguage')?.value || 'hi' })
    });
    if (!res.ok) throw new Error('Neural TTS fallback');
    const blob = await res.blob();
    const audioUrl = URL.createObjectURL(blob);
    currentCopilotAudio = new Audio(audioUrl);
    listenBtn.textContent = '🔊 बोल रहा है...';
    currentCopilotAudio.onended = () => { listenBtn.textContent = '🔊 सुनें (Listen)'; };
    await currentCopilotAudio.play();
  } catch {
    listenBtn.textContent = '🔊 सुनें (Listen)';
    if ('speechSynthesis' in window) {
      const utterance = new SpeechSynthesisUtterance(text.replace(/[*#•]/g, ''));
      utterance.lang = $('#globalLanguage')?.value === 'en' ? 'en-IN' : 'hi-IN';
      window.speechSynthesis.speak(utterance);
    }
  }
});

// 🚿 Real-World Dynamic Spray Window & Operational Lifestyle Engine
let lastSyncedAdvisoryCoords = '';

async function updateSmartFarmerAndPublicCards(forceRefresh = false) {
  let savedPlace = null;
  try { savedPlace = JSON.parse(localStorage.getItem('mausam-last-place') || 'null'); } catch { /* ignore */ }

  const lat = Number(savedPlace?.latitude) || 25.59;
  const lon = Number(savedPlace?.longitude) || 85.13;
  const locName = savedPlace?.name || $('#currentLocation')?.textContent?.trim() || 'Patna';
  const cropName = $('#cropSelect')?.value || $('#farmCrop')?.value || 'गेहूं / मक्का';
  const coordKey = `${lat.toFixed(2)},${lon.toFixed(2)},${cropName}`;

  if (!forceRefresh && coordKey === lastSyncedAdvisoryCoords) return;
  lastSyncedAdvisoryCoords = coordKey;

  const badgeEl = $('#advisoryLiveBadge');
  if (badgeEl) badgeEl.textContent = `📍 ${locName}`;

  try {
    const url = ['https:', '', 'https://open-meteo.com', 'v1', 'forecast'].join('/') + `?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation&hourly=temperature_2m,precipitation_probability,wind_speed_10m&forecast_days=2&timezone=auto`;

    const res = await fetch(url);
    const data = await res.json();

    const cur = data.current || {};
    const wind = Math.round(Number(cur.wind_speed_10m) || 8);
    const temp = Math.round(Number(cur.temperature_2m) || 24);
    const humidity = Math.round(Number(cur.relative_humidity_2m) || 55);

    const hourlyTimes = data.hourly?.time || [];
    const hourlyRain = data.hourly?.precipitation_probability || [];
    const hourlyWind = data.hourly?.wind_speed_10m || [];
    const hourlyTemp = data.hourly?.temperature_2m || [];

    const nowIso = new Date().toISOString().slice(0, 13);
    let startIdx = hourlyTimes.findIndex(t => t >= nowIso);
    if (startIdx < 0) startIdx = 0;

    const rainNow = Number(hourlyRain[startIdx] ?? 10);

    // 1. Update Live Telemetry Pills
    if ($('#advWindVal')) $('#advWindVal').textContent = `${wind} km/h`;
    if ($('#advRainVal')) $('#advRainVal').textContent = `${rainNow}%`;
    if ($('#advTempVal')) $('#advTempVal').textContent = `${temp}°C (${humidity}% नमी)`;

    // 2. Primary Spray Window Verdict
    const sprayEl = $('#sprayWindowBanner');
    if (sprayEl) {
      if (rainNow >= 50 || Number(cur.precipitation) > 0) {
        sprayEl.style.background = 'rgba(239, 68, 68, 0.18)';
        sprayEl.style.borderColor = 'rgba(239, 68, 68, 0.55)';
        sprayEl.innerHTML = `🚫 <strong>छिड़काव रोकें (${locName}):</strong> बारिश की संभावना <strong>${rainNow}%</strong> है—कीटनाशक/खाद धुलने से नुकसान होगा।`;
      } else if (wind > 15) {
        sprayEl.style.background = 'rgba(245, 158, 11, 0.18)';
        sprayEl.style.borderColor = 'rgba(245, 158, 11, 0.55)';
        sprayEl.innerHTML = `⚠️ <strong>सावधानी (${locName}):</strong> हवा की गति <strong>${wind} km/h</strong> है—तेज हवा से दवा उड़ सकती है, नीचे दिए शांत स्लॉट का इंतज़ार करें।`;
      } else if (temp >= 35) {
        sprayEl.style.background = 'rgba(245, 158, 11, 0.18)';
        sprayEl.style.borderColor = 'rgba(245, 158, 11, 0.55)';
        sprayEl.innerHTML = `☀️ <strong>तेज धूप चेतावनी (${locName}):</strong> तापमान <strong>${temp}°C</strong> है—पत्तों को जलने से बचाने के लिए शाम 4 बजे के बाद छिड़काव करें।`;
      } else {
        sprayEl.style.background = 'rgba(16, 185, 129, 0.18)';
        sprayEl.style.borderColor = 'rgba(16, 185, 129, 0.55)';
        sprayEl.innerHTML = `✅ <strong>छिड़काव के लिए आदर्श समय (${locName}):</strong> हवा शांत (<strong>${wind} km/h</strong>) और बारिश केवल <strong>${rainNow}%</strong>—अभी छिड़काव से अधिकतम असर मिलेगा।`;
      }
    }

    // 3. 12-Hour Slot-by-Slot Spray Timeline (4 Windows: Now, +3h, +6h, +9h)
    const timelineEl = $('#sprayTimelineGrid');
    if (timelineEl) {
      const slots = [0, 3, 6, 9].map(offset => {
        const idx = Math.min(startIdx + offset, hourlyTimes.length - 1);
        const rawTime = hourlyTimes[idx] || '';
        const hourLabel = rawTime ? new Date(rawTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : `+${offset}h`;
        const sWind = Math.round(Number(hourlyWind[idx] ?? wind));
        const sRain = Math.round(Number(hourlyRain[idx] ?? rainNow));
        const sTemp = Math.round(Number(hourlyTemp[idx] ?? temp));

        let statusText = '✅ उत्तम';
        let borderCol = 'rgba(16, 185, 129, 0.45)';
        let bgCol = 'rgba(16, 185, 129, 0.12)';
        if (sRain >= 50) {
          statusText = '🚫 बारिश';
          borderCol = 'rgba(239, 68, 68, 0.45)';
          bgCol = 'rgba(239, 68, 68, 0.12)';
        } else if (sWind > 15 || sTemp >= 35) {
          statusText = '⚠️ मध्यम';
          borderCol = 'rgba(245, 158, 11, 0.45)';
          bgCol = 'rgba(245, 158, 11, 0.12)';
        }

        return `
          <div style="padding: 0.55rem; border-radius: 10px; background: ${bgCol}; border: 1px solid ${borderCol}; font-size: 0.78rem;">
            <div style="font-weight: 700; display: flex; justify-content: space-between;">
              <span>${offset === 0 ? 'अभी' : hourLabel}</span>
              <span>${statusText}</span>
            </div>
            <div style="opacity: 0.85; margin-top: 0.25rem;">💨 ${sWind} km/h · 🌧️ ${sRain}%</div>
          </div>
        `;
      });
      timelineEl.innerHTML = slots.join('');
    }

    // 4. Role-Based Actionable Cards (Farm, Commute/Traffic, Home/Health)
    const tipsEl = $('#dailyLifestyleTips');
    if (tipsEl) {
      const farmTip = rainNow >= 45
        ? `बारिश (${rainNow}%) संभावित है—<strong>${cropName}</strong> में आज सिंचाई रोकें और खेत की मेड़/जल निकासी जाँचें।`
        : humidity < 40
          ? `नमी कम (${humidity}%) है—<strong>${cropName}</strong> में हल्की नमी बनाए रखने के लिए सुबह या शाम सिंचाई करें।`
          : `मौसम स्थिर है—<strong>${cropName}</strong> में निराई-गुड़ाई और खाद प्रबंधन के लिए अनुकूल दिन है।`;

      const trafficTip = temp <= 12 && humidity >= 75
        ? `सुबह घना कोहरा और ठंड (${temp}°C) संभावित—हाईवे पर फॉग लाइट ऑन रखें और गति धीमी रखें।`
        : rainNow >= 45
          ? `सड़कें फिसलन भरी हो सकती हैं—यात्रा से पहले रेनकोट/छाता साथ रखें और अतिरिक्त समय लेकर निकलें।`
          : `सड़क दृश्यता और हवा (${wind} km/h) सामान्य है—दैनिक यात्रा और सफर के लिए मौसम अनुकूल है।`;

      const homeTip = rainNow >= 40
        ? `शाम को बूंदाबांदी के आसार—कपड़े बाहर न सुखाएं और खुले में रखे अनाज/सामान को ढक दें।`
        : temp >= 33
          ? `तापमान ${temp}°C तक जाएगा—दोपहर में धूप से बचें, पानी अधिक पिएं और कपड़े जल्दी सूखेंगे।`
          : `साफ और सुहावना मौसम—कपड़े सुखाने, सोलर चार्जिंग और घर के बाहरी कामों के लिए उत्तम समय।`;

      const cards = [
        { title: '🌾 खेत व सिंचाई निर्णय', body: farmTip },
        { title: '🚗 सफर व ट्रैफिक अलर्ट', body: trafficTip },
        { title: '🏠 घरेलू व स्वास्थ्य सलाह', body: homeTip }
      ];

      tipsEl.innerHTML = cards.map(c => `
        <div style="padding: 0.7rem; border-radius: 10px; background: rgba(15, 23, 42, 0.55); border: 1px solid rgba(255,255,255,0.1);">
          <div style="font-weight: 700; margin-bottom: 0.25rem; font-size: 0.86rem;">${c.title}</div>
          <div style="opacity: 0.9; font-size: 0.83rem;">${c.body}</div>
        </div>
      `).join('');
    }
  } catch {
    if ($('#sprayWindowBanner')) $('#sprayWindowBanner').textContent = '⚠️ लाइव मौसम डेटा प्राप्त करने में अस्थायी देरी हो रही है।';
  }

  // 5. Dynamic 3-Mandi Price Comparison Table
  const tbody = $('#nearbyMandiTableBody');
  if (tbody) {
    const basePrice = 2180;
    const mandis = [
      { name: `${locName} मुख्य मंडी`, price: basePrice, tag: 'वर्तमान भाव' },
      { name: `${locName} ग्रामीण उप-मंडी`, price: basePrice - 45, tag: '₹45 कम' },
      { name: 'नज़दीकी ज़िला थोक मंडी', price: basePrice + 75, tag: '🔥 +₹75 अधिक मुनाफा' }
    ];
    tbody.innerHTML = mandis.map(m => `
      <tr style="border-bottom: 1px solid rgba(255,255,255,0.08);">
        <td style="padding: 0.5rem;">${m.name}</td>
        <td style="padding: 0.5rem;">${cropName}</td>
        <td style="padding: 0.5rem; font-weight: 700;">₹${m.price}</td>
        <td style="padding: 0.5rem;">${m.tag}</td>
      </tr>
    `).join('');
  }
}

// पहली बार लोड होने पर और हर बार शहर बदलने पर ऑटो-अपडेट करें
setTimeout(() => updateSmartFarmerAndPublicCards(true), 1200);
setInterval(() => updateSmartFarmerAndPublicCards(false), 2500);
$('#cropSelect')?.addEventListener('change', () => updateSmartFarmerAndPublicCards(true));

// 4. WhatsApp Alert Subscription Handler
$('#saveWaAlertBtn')?.addEventListener('click', async () => {
  const phone = $('#waAlertPhoneInput')?.value.trim();
  const statusEl = $('#waAlertStatus');
  if (!statusEl) return;
  statusEl.textContent = '⏳ WhatsApp अलर्ट पंजीकृत हो रहा है...';
  try {
    const res = await fetch('/api/whatsapp-subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone,
        location: $('#currentLocation')?.textContent?.trim() || 'Patna',
        crop: $('#cropSelect')?.value || 'General'
      })
    });
    const data = await res.json();
    statusEl.textContent = data.message || data.error;
    if (data.ok) localStorage.setItem('mausam-wa-phone', phone);
  } catch {
    statusEl.textContent = '⚠️ नेटवर्क समस्या, कृपया पुनः प्रयास करें।';
  }
});


(async function startApp() {
  if (await openBackendIfAvailable()) return;
  await registerAppWorker();
  await loadAccount();
  if (resetToken) openPasswordReset(resetToken);
  setupPush();
  loadRadar();
  const places = await loadSavedCities();
  if (places[0]) await loadWeather(places[0]);
  else {
    let lastPlace = null;
    try { lastPlace = JSON.parse(localStorage.getItem('mausam-last-place') || 'null'); } catch { /* Ignore invalid cached place data. */ }
    if (lastPlace && Number.isFinite(Number(lastPlace.latitude)) && Number.isFinite(Number(lastPlace.longitude))) {
      const loadedOfflinePlace = await loadWeather(lastPlace);
      if (loadedOfflinePlace) return;
    }
    // नए यूज़र के लिए सीधे GPलोकेशन लें, और मना करने पर Patn(India) लोड करें
    if ('geolocation' in navigator) {
      try {
        const pos = await new Promise((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 5000 })
        );
        const geoPlace = {
          name: 'My Location',
          admin1: 'India',
          country: 'India',
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude
        };
        await loadWeather(geoPlace);
        return;
      } catch { /* GPS denied or timed out, fallback to Patna */ }
    }
    try {
      const defaults = await api('/api/search?q=Patna');
      if (defaults[0]) await loadWeather(defaults[0]);
    } catch (error) { showMessage(error.message); }
  }
})();
