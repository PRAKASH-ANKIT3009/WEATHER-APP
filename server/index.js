import 'dotenv/config';
import express from 'express';
import mongoose from 'mongoose';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import apiRoutes from './routes.js';
import SavedPlace from './models/SavedPlace.js';
import User from './models/User.js';
import AuthSession from './models/AuthSession.js';
import AlertSubscription from './models/AlertSubscription.js';

const app = express();
const port = Number(process.env.PORT) || 3000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const clientBuild = path.join(root, 'dist');

app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use('/api', apiRoutes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

async function start() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is missing. Copy .env.example to .env and set your MongoDB connection string.');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  console.log('Connected to MongoDB');
  await SavedPlace.createCollection().catch(error => { if (error.code !== 48) throw error; });
  const indexes = await SavedPlace.collection.indexes();
  if (indexes.some(index => index.name === 'latitude_1_longitude_1')) await SavedPlace.collection.dropIndex('latitude_1_longitude_1');
  await SavedPlace.collection.createIndex({ owner: 1, latitude: 1, longitude: 1 }, { unique: true, name: 'owner_place_unique' });
  await Promise.all([User.init(), AuthSession.init(), AlertSubscription.init()]);
  if (fs.existsSync(clientBuild)) {
    app.use(express.static(clientBuild));
    app.get(/.*/, (_req, res) => res.sendFile(path.join(clientBuild, 'index.html')));
  }
  app.listen(port, () => console.log(`Weather app API running at http://localhost:${port}`));
}

start().catch(error => {
  console.error(`Startup failed: ${error.message}`);
  process.exitCode = 1;
});
