import dns from 'node:dns';
dns.setServers(['1.1.1.1', '8.8.8.8']);
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import User from './models/User.js';
import Pizza from './models/Pizza.js';
import Inventory from './models/Inventory.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '.env') });

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI before seeding.');
  await mongoose.connect(process.env.MONGODB_URI);
  const data = JSON.parse(await fs.readFile(path.join(here, 'pizza_platform_seed.json'), 'utf8'));
  const adjustments = { base: 0, sauce: 0, cheese: 1.5, vegetable: 0.5 };
  const items = data.inventory.map(x => ({
    ...x,
    name: x.name.replace('JalapeÃ±os', 'Jalapeños'),
    priceAdjustment: adjustments[x.category] || 0,
    description: `Fresh ${x.name.toLowerCase()} prepared for your pizza.`
  }));
  const images = [
    'photo-1579751626657-72bc17010498',
    'photo-1571407970349-bc81e7e96d47',
    'photo-1571066811602-716837d681de',
    'photo-1604382355076-af4b0eb60143',
    'photo-1513104890138-7c749659a591'
  ];
  const pizzas = data.pizzas.map((x, i) => ({
    ...x,
    image: `https://images.unsplash.com/${images[i % images.length]}?auto=format&fit=crop&w=900&q=85`
  }));
  await Pizza.bulkWrite(pizzas.map(p => ({ updateOne: { filter: { name: p.name }, update: { $set: p }, upsert: true } })));
  await Inventory.bulkWrite(items.map(({ quantity, ...i }) => ({ updateOne: { filter: { name: i.name }, update: { $set: i, $setOnInsert: { quantity } }, upsert: true } })));
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (email && password) {
    const hash = await bcrypt.hash(password, 12);
    await User.findOneAndUpdate(
      { email: email.toLowerCase() },
      { name: process.env.ADMIN_NAME || 'Pizza House Admin', email: email.toLowerCase(), password: hash, role: 'admin', emailVerified: true },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    console.log(`Seeded administrator: ${email}`);
  } else {
    console.log('ADMIN_EMAIL/ADMIN_PASSWORD not set; skipped administrator creation.');
  }
  console.log(`Seeded ${data.pizzas.length} pizzas and ${items.length} inventory items.`);
  await mongoose.disconnect();
};

run().catch(e => {
  console.error('Seed failed:', e.message);
  process.exitCode = 1;
});