import mongoose from 'mongoose';

const alertSubscriptionSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  endpoint: { type: String, required: true, unique: true },
  keys: {
    p256dh: { type: String, required: true },
    auth: { type: String, required: true }
  },
  placeName: { type: String, required: true, maxlength: 120 },
  latitude: { type: Number, required: true, min: -90, max: 90 },
  longitude: { type: Number, required: true, min: -180, max: 180 },
  rainThreshold: { type: Number, default: 75, min: 30, max: 100 },
  lastAlertKey: { type: String, default: '' },
  alertHistory: { type: [{ title: String, sentAt: Date }], default: [] },
  enabled: { type: Boolean, default: true }
}, { timestamps: true });

export default mongoose.model('AlertSubscription', alertSubscriptionSchema);
