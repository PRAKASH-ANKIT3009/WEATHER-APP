const $ = selector => document.querySelector(selector);
const ddlUnits = $('#ddlUnits');
const ddlDay = $('#ddlDay');
const txtSearch = $('#txtSearch');
const btnSearch = $('#btnSearch');
const message = $('#appMessage');
const searchResults = $('#searchResults');
const savedCities = $('#savedCities');

let currentPlace = null;
let weatherData = null;
let matches = [];
let radarMap = null;
let radarLayer = null;
let radarFrames = [];
let radarHost = '';
let radarTimer = null;
let pushRegistration = null;
let pushSubscription = null;
let historyData = null;
let currentUser = null;
let authMode = 'login';
let alertSaved = false;
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  $('#btnInstall').hidden = false;
});

$('#btnInstall').addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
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
  try { pushRegistration = await navigator.serviceWorker.register('/sw.js'); }
  catch (error) { console.warn('PWA offline support could not start:', error); }
}

async function api(url, options) {
  const response = await fetch(url, options);
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) { const error = new Error(data.error || 'Request failed.'); error.status = response.status; throw error; }
  return data;
}

function showMessage(text = '') {
  message.textContent = text;
  message.hidden = !text;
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
    updateAlertPlace();
    showMessage();
    if (radarMap) radarMap.setView([place.latitude, place.longitude], Math.max(radarMap.getZoom(), 6));
    loadHistory($('#historyRange').value || '30');
    return true;
  } catch (error) { showMessage(error.message); return false; }
}

function renderCurrentWeather() {
  const current = weatherData.current;
  const units = weatherData.current_units;
  $('#dvCurrTemp').textContent = Math.round(current.temperature_2m);
  $('#pFeelsLike').textContent = Math.round(current.apparent_temperature);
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
    addWeatherElement('p', 'daily__day-high', `${Math.round(weatherData.daily.temperature_2m_max[index])}°`, temps);
    addWeatherElement('p', 'daily__day-low', `${Math.round(weatherData.daily.temperature_2m_min[index])}°`, temps);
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
    addWeatherElement('p', 'hourly__hour-temp', `${Math.round(weatherData.hourly.temperature_2m[index])}°`, card);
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

function renderHealthIndex() {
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

function renderActivityTip() {
  const rain = weatherData.daily.precipitation_probability_max[0];
  const windUnit = weatherData.current_units.wind_speed_10m || '';
  const wind = weatherData.current.wind_speed_10m * (windUnit.includes('mph') || windUnit.includes('mp/h') ? 1.609 : 1);
  const heat = currentHeatC();
  const score = Math.max(8, Math.round(92 - Math.min(45, rain * 0.55) - Math.min(24, Math.max(0, wind - 15) * 1.2) - (heat > 38 ? 18 : 0)));
  $('#activityScore').textContent = `${score}/100`;
  $('#activityTitle').textContent = score >= 72 ? 'A lovely time to head out' : score >= 45 ? 'A short outing could work' : 'Make it a cozy day';
  $('#activityText').textContent = rain == null ? 'Rain probability is unavailable in this backup forecast. Check the sky and carry an umbrella if needed.' : rain >= 55 ? 'Rain is likely today. Carry an umbrella and keep your plans flexible.' : heat >= 40 ? 'High heat is possible. Avoid strenuous outdoor activity in the hottest hours.' : wind >= 28 ? 'It may feel breezy. Choose a sheltered route and bring a light layer.' : score >= 72 ? 'Conditions look comfortable for a walk, errands or an outdoor break.' : 'Check the hourly outlook for a more comfortable time to head out.';
}

function renderPlanner() {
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

function renderFarmerAdvice() {
  if (!weatherData) return;
  const crop = $('#farmCrop').value;
  const task = $('#farmTask').value;
  const hourly = weatherData.hourly;
  const next = hourly.time.map((time, index) => ({ time, index })).filter(item => new Date(item.time).getTime() >= Date.now()).slice(0, 36);
  const rainChanceValues = next.map(item => hourly.precipitation_probability[item.index]).filter(Number.isFinite);
  const rainChance = rainChanceValues.length ? Math.max(...rainChanceValues) : null;
  const precipFactor = (weatherData.hourly_units.precipitation || '').includes('inch') ? 25.4 : 1;
  const et0Factor = (weatherData.hourly_units.et0_fao_evapotranspiration || '').includes('inch') ? 25.4 : 1;
  const windFactor = ((weatherData.hourly_units.wind_speed_10m || '').includes('mph') || (weatherData.hourly_units.wind_speed_10m || '').includes('mp/h')) ? 1.609 : 1;
  const rainAmount = next.reduce((sum, item) => sum + (hourly.precipitation[item.index] || 0) * precipFactor, 0);
  const et0 = next.reduce((sum, item) => sum + (hourly.et0_fao_evapotranspiration[item.index] || 0) * et0Factor, 0);
  const et0Available = next.some(item => Number.isFinite(hourly.et0_fao_evapotranspiration[item.index]));
  const wind = Math.max(0, ...next.map(item => (hourly.wind_speed_10m[item.index] || 0) * windFactor));
  const next24 = next.slice(0, 24);
  const rainChance24Values = next24.map(item => hourly.precipitation_probability[item.index]).filter(Number.isFinite);
  const rainChance24 = rainChance24Values.length ? Math.max(...rainChance24Values) : null;
  const wind24 = Math.max(0, ...next24.map(item => (hourly.wind_speed_10m[item.index] || 0) * windFactor));
  let advice;
  if (task === 'irrigation') {
    advice = rainAmount >= 5 || rainChance >= 65
      ? `Rain is possible (${rainChance == null ? 'probability unavailable' : `${rainChance}%`}, model total about ${rainAmount.toFixed(1)} mm). Consider checking the field before irrigating ${crop === 'general' ? 'the crop' : crop}.`
      : rainChance == null || !et0Available ? `Rain probability or ET₀ is unavailable in this backup forecast. Check soil moisture and local advisories before irrigating ${crop === 'general' ? 'the crop' : crop}.` : `Forecast rain is low (${rainChance}%). Model ET₀ is about ${et0.toFixed(1)} mm over the next 36 hours; check soil moisture before planning irrigation.`;
  } else if (task === 'spraying') {
    const rainRisk = rainChance24 != null && rainChance24 > 60;
    const windRisk = wind24 > 15;
    advice = rainChance24 == null
      ? `Rain probability is unavailable. Wind may reach ${Math.round(wind24)} km/h; check local conditions and the product label before spraying.`
      : rainRisk && windRisk
        ? `Avoid spraying for now: next-24-hour rain chance is ${rainChance24}% and wind may reach ${Math.round(wind24)} km/h. Rain may wash spray off and wind may cause drift; recheck later and follow the product label.`
        : rainRisk
          ? `Consider postponing spraying: next-24-hour rain chance is ${rainChance24}%, which may wash spray off. Wind is about ${Math.round(wind24)} km/h; recheck the forecast and product label.`
          : windRisk
            ? `Consider postponing spraying: wind may reach ${Math.round(wind24)} km/h in the next 24 hours and can cause spray drift. Rain chance is ${rainChance24}%; follow the product label.`
            : `Next-24-hour rain chance (${rainChance24}%) and wind (${Math.round(wind24)} km/h) are below the app's spray-risk thresholds. Check crop conditions and the product label before spraying.`;
  } else {
    advice = rainChance == null ? 'Rain probability is unavailable in this backup forecast. Check local conditions and crop readiness before harvesting.' : rainAmount >= 2 || rainChance >= 40
      ? `Rain is possible (${rainChance == null ? 'probability unavailable' : `${rainChance}%`}, about ${rainAmount.toFixed(1)} mm). Consider delaying harvest or drying until a drier window.`
      : `The next 36-hour outlook is comparatively dry. Check crop maturity and local field conditions before harvesting.`;
  }
  $('#farmAdvice').textContent = advice;
}

async function askHindiAssistant(event) {
  event.preventDefault();
  const button = $('#assistantForm button');
  button.disabled = true;
  $('#assistantAnswer').textContent = 'Forecast dekh raha hoon…';
  try {
    const result = await api('/api/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: $('#assistantQuestion').value, place: currentPlace, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata' }) });
    $('#assistantAnswer').textContent = result.answer;
  } catch (error) { $('#assistantAnswer').textContent = error.message; }
  finally { button.disabled = false; }
}

async function loadHistory(period) {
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

function updateAlertPlace() {
  const button = $('#btnAlerts');
  $('#alertPlace').textContent = currentPlace ? `Alerts for ${currentPlace.name}, ${currentPlace.country || 'selected location'}` : 'Select a location first.';
  button.disabled = !currentUser || !currentPlace || !pushRegistration;
}

function renderAccount(user) {
  currentUser = user;
  $('#authStatus').textContent = user ? user.email : 'Save places to your account';
  $('#btnAuth').hidden = Boolean(user);
  $('#btnLogout').hidden = !user;
  updateAlertPlace();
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
  $('#authMessage').textContent = registering ? 'Use at least 8 characters for your password.' : '';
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

async function setupPush() {
  const status = $('#alertStatus');
  try {
    if (!currentUser) { status.textContent = 'Sign in to save alerts for your account.'; updateAlertPlace(); return; }
    const config = await api('/api/alerts/config');
    if (!config.enabled) { status.textContent = 'To activate push: run npm run generate:vapid, add both keys to .env, then restart the server.'; return; }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { status.textContent = 'This browser does not support background push notifications.'; return; }
    pushRegistration ||= await navigator.serviceWorker.register('/sw.js');
    const browserSubscription = await pushRegistration.pushManager.getSubscription();
    alertSaved = false;
    pushSubscription = null;
    if (browserSubscription) {
      const ownership = await api(`/api/alerts/status?endpoint=${encodeURIComponent(browserSubscription.endpoint)}`);
      if (ownership.enabled) { pushSubscription = browserSubscription; alertSaved = true; }
    }
    if (alertSaved) { $('#btnAlerts').textContent = 'Disable alerts'; status.textContent = 'Alerts are enabled for this account and browser.'; }
    else { $('#btnAlerts').textContent = 'Enable alerts for this place'; status.textContent = 'Browser permission is required. Alerts are forecast-based, not official warnings.'; }
    updateAlertPlace();
  } catch (error) { status.textContent = error.message; }
}

async function toggleAlerts() {
  const button = $('#btnAlerts');
  button.disabled = true;
  try {
    if (alertSaved && pushSubscription) {
      await api('/api/alerts', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: pushSubscription.endpoint }) });
      await pushSubscription.unsubscribe();
      pushSubscription = null;
      alertSaved = false;
      button.textContent = 'Enable alerts for this place';
      $('#alertStatus').textContent = 'Alerts disabled for this browser.';
    } else {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Browser notification permission was not granted.');
      pushSubscription = await pushRegistration.pushManager.getSubscription();
      if (!pushSubscription) pushSubscription = await pushRegistration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToBytes((await api('/api/alerts/config')).publicKey) });
      const result = await api('/api/alerts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: pushSubscription, place: currentPlace, rainThreshold: Number($('#alertThreshold').value) }) });
      alertSaved = true;
      button.textContent = 'Disable alerts';
      $('#alertStatus').textContent = `Forecast alerts enabled for ${result.placeName}.`;
    }
  } catch (error) { $('#alertStatus').textContent = error.message; }
  finally { updateAlertPlace(); }
}

async function loadRadar() {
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

function showRadarFrame(index) {
  const frame = radarFrames[index];
  if (!frame || !radarMap) return;
  if (radarLayer) radarMap.removeLayer(radarLayer);
  const template = `${radarHost}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`;
  radarLayer = L.tileLayer(template, { opacity: .62, maxNativeZoom: 7, maxZoom: 7, attribution: '<a href="https://www.rainviewer.com/">RainViewer</a>' }).addTo(radarMap);
  $('#radarFrame').value = String(index);
  $('#radarTime').textContent = new Date(frame.time * 1000).toLocaleString([], { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' });
}

function toggleRadarPlay() {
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

btnSearch.addEventListener('click', searchPlaces);
txtSearch.addEventListener('keydown', event => { if (event.key === 'Enter') searchPlaces(); if (event.key === 'Escape') searchResults.hidden = true; });
$('#btnLocate').addEventListener('click', useMyLocation);
ddlUnits.addEventListener('change', () => { if (currentPlace) loadWeather(); });
ddlDay.addEventListener('change', renderHourlyForecast);
$('#farmCrop').addEventListener('change', renderFarmerAdvice);
$('#farmTask').addEventListener('change', renderFarmerAdvice);
$('#assistantForm').addEventListener('submit', askHindiAssistant);
$('#historyRange').addEventListener('change', event => loadHistory(event.target.value));
$('#btnAlerts').addEventListener('click', toggleAlerts);
$('#btnRadarRefresh').addEventListener('click', loadRadar);
$('#radarFrame').addEventListener('input', event => showRadarFrame(Number(event.target.value)));
$('#btnRadarPlay').addEventListener('click', toggleRadarPlay);
$('#btnAuth').addEventListener('click', () => { setAuthMode('login'); $('#authDialog').showModal(); $('#authEmail').focus(); });
$('#authClose').addEventListener('click', () => $('#authDialog').close());
$('#authMode').addEventListener('click', () => setAuthMode(authMode === 'login' ? 'register' : 'login'));
$('#authForm').addEventListener('submit', submitAuth);
$('#btnLogout').addEventListener('click', logout);
window.addEventListener('resize', drawHistoryChart);

(async function startApp() {
  await registerAppWorker();
  await loadAccount();
  setupPush();
  loadRadar();
  const places = await loadSavedCities();
  if (places[0]) await loadWeather(places[0]);
  else {
    try {
      const defaults = await api('/api/search?q=Patna');
      if (defaults[0]) await loadWeather(defaults[0]);
    } catch (error) { showMessage(error.message); }
  }
})();
