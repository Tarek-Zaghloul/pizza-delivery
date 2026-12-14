// Sends one test email so you can confirm your SMTP settings work.
// Usage (from the server folder): npm run test:mail -- someone@example.com
import { sendMail } from '../services/mail.js';

const to = process.argv[2];
if (!to) {
  console.error('Usage: npm run test:mail -- recipient@example.com');
  process.exit(1);
}
const user = process.env.SMTP_USER || '';
if (!user || /^YOUR_/i.test(user) || /^YOUR_/i.test(process.env.SMTP_PASS || '')) {
  console.error('SMTP_USER / SMTP_PASS are not set in server/.env yet, so nothing can be sent.');
  process.exit(1);
}
try {
  await sendMail(to, 'Forno test email', '<p>If you can read this, your Forno email settings work.</p>');
  console.log(`Sent. Check the inbox (and spam folder) of ${to}.`);
} catch (e) {
  console.error('Sending failed:', e.message);
  process.exit(1);
}
