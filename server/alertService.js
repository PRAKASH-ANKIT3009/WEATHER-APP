import webpush from 'web-push';
import AlertSubscription from './models/AlertSubscription.js';
import { getWeatherForecast } from './weatherProvider.js';

let configured = false;

export function configurePush() {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    console.warn('Push alerts are disabled. Generate VAPID keys and add them to .env.');
    return false;
  }
  webpush.setVapidDetails(VAPID_SUBJECT || 'mailto:admin@example.com', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  configured = true;
  return true;
}

async function fetchHazard(subscription) {
  const forecast = await getWeatherForecast(subscription.latitude, subscription.longitude, 'C');
  const now = Date.now();
  const nextHours = forecast.hourly.time.map((time, index) => ({ time, index }))
    .filter(item => new Date(item.time).getTime() >= now && new Date(item.time).getTime() < now + 8 * 60 * 60 * 1000);
  for (const { time, index } of nextHours) {
    const rainChance = forecast.hourly.precipitation_probability[index] || 0;
    const rainMm = forecast.hourly.precipitation[index] || 0;
    const thunder = forecast.hourly.thunderstorm_probability?.[index] || 0;
    const weatherCode = forecast.hourly.weather_code?.[index] || 0;
    const gust = forecast.hourly.wind_gusts_10m?.[index] || 0;
    const temperature = forecast.hourly.temperature_2m[index] || 0;
    const humidity = forecast.hourly.relative_humidity_2m[index] || 0;
    let event = null;
    if (thunder >= 55 || [95, 96, 99].includes(weatherCode)) event = { kind: 'thunder', title: 'Thunderstorm risk', body: `${subscription.placeName}: thunderstorm conditions are forecast around ${time.slice(11, 16)} (model storm probability ${thunder}%).` };
    else if (rainChance >= subscription.rainThreshold && rainMm >= 5) event = { kind: 'rain', title: 'Heavy rain possible', body: `${subscription.placeName}: ${rainChance}% rain chance and about ${rainMm} mm around ${time.slice(11, 16)}.` };
    else if (gust >= 65) event = { kind: 'wind', title: 'Strong wind forecast', body: `${subscription.placeName}: wind gusts may reach ${Math.round(gust)} km/h around ${time.slice(11, 16)}.` };
    else if (temperature >= 40 && humidity >= 40) event = { kind: 'heat', title: 'High heat risk', body: `${subscription.placeName}: very hot and humid conditions are forecast. Avoid strenuous outdoor work.` };
    else if ([45, 48].includes(weatherCode)) event = { kind: 'fog', title: 'Dense fog risk', body: `${subscription.placeName}: fog conditions are forecast around ${time.slice(11, 16)}. Travel carefully and allow extra time.` };
    else if (temperature <= 4) event = { kind: 'cold', title: 'Cold wave risk', body: `${subscription.placeName}: temperatures may fall to around ${Math.round(temperature)}°C near ${time.slice(11, 16)}. Protect people, animals and sensitive crops.` };
    if (event) return { ...event, key: `${event.kind}:${time}` };
  }
  return null;
}

export async function dispatchAlerts() {
  if (!configured) return;
  const subscriptions = await AlertSubscription.find({ enabled: true });
  const forecastCache = new Map();
  for (const item of subscriptions) {
    try {
      const key = `${item.latitude.toFixed(3)},${item.longitude.toFixed(3)}`;
      let hazardPromise = forecastCache.get(key);
      if (!hazardPromise) { hazardPromise = fetchHazard(item); forecastCache.set(key, hazardPromise); }
      const hazard = await hazardPromise;
      if (!hazard || hazard.key === item.lastAlertKey) continue;
      await webpush.sendNotification({ endpoint: item.endpoint, keys: item.keys }, JSON.stringify({ ...hazard, url: '/' }), { TTL: 600, urgency: 'high' });
      item.lastAlertKey = hazard.key;
      item.alertHistory = [{ title: hazard.title, sentAt: new Date() }, ...(item.alertHistory || [])].slice(0, 10);
      await item.save();
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) await item.deleteOne();
      else console.error('Alert dispatch failed:', error.message);
    }
  }
}

export function startAlertMonitor() {
  if (!configured) return;
  const runSafely = () => dispatchAlerts().catch(error => console.error('Alert monitor failed:', error.message));
  setTimeout(runSafely, 20_000).unref();
  setInterval(runSafely, 60 * 60_000).unref();
}
