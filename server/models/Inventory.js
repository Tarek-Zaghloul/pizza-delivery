import mongoose from 'mongoose';

const inventorySchema = new mongoose.Schema({
  name: { type: String, required: true },
  category: { type: String, enum: ['base','sauce','cheese','vegetable'], required: true },
  description: { type: String, default: '' },
  quantity: { type: Number, required: true, min: 0, max: 1000000 },
  priceAdjustment: { type: Number, default: 0, min: 0 },
  lowStockThreshold: { type: Number, default: 10, min: 0, max: 1000000 },
  unit: { type: String, default: 'units' },
  active: { type: Boolean, default: true },
  lowStockNotified: { type: Boolean, default: false }
}, { timestamps: true });

export default mongoose.model('Inventory', inventorySchema);
