import 'dotenv/config';
import express from 'express';
import mongoose from 'mongoose';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import apiRoutes from './server/routes.js';
import { configurePush, startAlertMonitor } from './server/alertService.js';
import SavedPlace from './server/models/SavedPlace.js';
import User from './server/models/User.js';
import AuthSession from './server/models/AuthSession.js';
import AlertSubscription from './server/models/AlertSubscription.js';
import WeatherCache from './server/models/WeatherCache.js';

const app = express();
const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 3000;

app.disable('x-powered-by');
app.use(express.json({ limit: '6mb' }));

app.post('/api/kisan-copilot', async (req, res) => {
  try {
    const aiUrl = process.env.AI_AGENT_URL || 'http://127.0.0.1:8000';
    const response = await fetch(`${aiUrl}/api/kisan-copilot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body)
    });
    const data = await response.json();
    res.json(data);
  } catch (error) {
    console.error('AI Copilot Proxy Error:', error);
    res.status(500).json({ error: 'AI Co-Pilot server is waking up, please try again.' });
  }
});

app.post('/api/tts', async (req, res) => {
  try {
    const aiUrl = process.env.AI_AGENT_URL || 'http://127.0.0.1:8000';
    const response = await fetch(`${aiUrl}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body)
    });
    if (!response.ok) throw new Error('TTS failed');
    res.setHeader('Content-Type', 'audio/mpeg');
    const buffer = Buffer.from(await response.arrayBuffer());
    res.send(buffer);
  } catch (error) {
    res.status(500).json({ error: 'Natural TTS unavailable' });
  }
});


app.post('/api/analyze-leaf', async (req, res) => {
  try {
    const aiUrl = process.env.AI_AGENT_URL || 'http://127.0.0.1:8000';
    const response = await fetch(`${aiUrl}/api/analyze-leaf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body)
    });
    const data = await response.json();
    res.json(data);
  } catch (error) {
    res.status(500).json({ diagnosis: '⚠️ Leaf Scan सर्वर अभी उपलब्ध नहीं है।' });
  }
});

app.post('/api/whatsapp-subscribe', async (req, res) => {
  const { phone, location, crop } = req.body || {};
  const cleaned = String(phone || '').trim().replace(/[\s\-()]/g, '');
  if (!/^\+?[1-9]\d{6,14}$/.test(cleaned)) {
    return res.status(400).json({ error: 'कृपया देश कोड के साथ सही WhatsApp नंबर डालें (उदा: +919876543210 या +14155552671)।' });
  }
  const formattedPhone = cleaned.startsWith('+') ? cleaned : `+91${cleaned}`;
  console.log(`WhatsApp Alert Subscribed: ${formattedPhone} | ${location} | ${crop}`);
  res.json({
    ok: true,
    message: `✅ ${formattedPhone} पर ${location || 'आपके क्षेत्र'} के लिए भारी बारिश और मौसम WhatsApp अलर्ट सक्रिय कर दिया गया है!`
  });
});



app.use('/api', apiRoutes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

app.get('/', (_req, res) => res.sendFile(path.join(root, 'index.html')));
app.get('/style.css', (_req, res) => res.sendFile(path.join(root, 'style.css')));
app.get('/script.js', (_req, res) => res.sendFile(path.join(root, 'script.js')));
app.get('/sw.js', (_req, res) => res.sendFile(path.join(root, 'sw.js')));
app.get('/manifest.webmanifest', (_req, res) => res.sendFile(path.join(root, 'manifest.webmanifest')));
app.use('/assets', express.static(path.join(root, 'assets')));

async function start() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is missing. Copy .env.example to .env and set your MongoDB connection string.');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  console.log('Connected to MongoDB');
  // Replace the old global place index with a per-account unique index.
  await SavedPlace.createCollection().catch(error => { if (error.code !== 48) throw error; });
  const indexes = await SavedPlace.collection.indexes();
  if (indexes.some(index => index.name === 'latitude_1_longitude_1')) await SavedPlace.collection.dropIndex('latitude_1_longitude_1');
  await SavedPlace.collection.createIndex({ owner: 1, latitude: 1, longitude: 1 }, { unique: true, name: 'owner_place_unique' });
  await Promise.all([User.init(), AuthSession.init(), AlertSubscription.init(), WeatherCache.init()]);
  configurePush();
  startAlertMonitor();
  app.listen(port, () => console.log(`Mausam Saathi running at http://localhost:${port}`));
}

start().catch(error => {
  console.error(`Startup failed: ${error.message}`);
  process.exitCode = 1;
});
