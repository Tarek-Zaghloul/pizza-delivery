import mongoose from 'mongoose';

const notificationRecipientSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  active: { type: Boolean, default: false },
  verifiedAt: { type: Date, default: null },
  verificationTokenHash: { type: String, select: false },
  verificationExpiresAt: { type: Date, select: false }
}, { timestamps: true });

export default mongoose.model('NotificationRecipient', notificationRecipientSchema);
