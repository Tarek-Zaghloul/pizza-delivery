// Confirms your Razorpay TEST keys work by creating a Rs.1 test order.
// Usage (from the server folder): npm run check:razorpay
import Razorpay from 'razorpay';

const id = process.env.RAZORPAY_KEY_ID || '';
const secret = process.env.RAZORPAY_KEY_SECRET || '';
if (!id || !secret) {
  console.error('Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in server/.env first.');
  process.exit(1);
}
if (!id.startsWith('rzp_test_')) {
  console.error('RAZORPAY_KEY_ID must be a TEST key (it starts with rzp_test_). Live keys must not be used here.');
  process.exit(1);
}
try {
  const rp = new Razorpay({ key_id: id, key_secret: secret });
  const order = await rp.orders.create({ amount: 100, currency: 'INR', receipt: `check_${Date.now()}` });
  console.log(`OK: your Razorpay test keys work (created test order ${order.id}).`);
} catch (e) {
  console.error('Razorpay rejected the request:', e?.error?.description || e.message);
  process.exit(1);
}
