import mongoose from 'mongoose';

const savedPlaceSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  country: { type: String, default: '', maxlength: 100 },
  admin: { type: String, default: '', maxlength: 100 },
  state: { type: String, default: '', maxlength: 100 },
  latitude: { type: Number, required: true, min: -90, max: 90 },
  longitude: { type: Number, required: true, min: -180, max: 180 }
}, { timestamps: true });

savedPlaceSchema.index({ owner: 1, latitude: 1, longitude: 1 }, { unique: true, name: 'owner_place_unique' });

export default mongoose.model('SavedPlace', savedPlaceSchema);
