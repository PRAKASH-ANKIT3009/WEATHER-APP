import mongoose from 'mongoose';

const weatherCacheSchema = new mongoose.Schema({
  _id: { type: String },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  provider: { type: String, required: true },
  fetchedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, expires: 0 }
}, { versionKey: false });

export default mongoose.model('WeatherCache', weatherCacheSchema);
