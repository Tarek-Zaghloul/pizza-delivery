# Forno Pizza Platform

A responsive pizza ordering and restaurant operations app. React/Vite serves the customer storefront and private admin console; an Express/Mongoose API owns identity, prices, orders and inventory. Payments use Razorpay test mode, email uses Nodemailer, and Socket.IO pushes order status changes to customers.

## Features

- Customer registration with email verification, login, logout, and password reset links.
- Pizza catalog and a five-step custom pizza builder. There are five bases and five sauces, selectable cheese, and multi-select vegetables.
- Server-calculated quotes, Razorpay order creation and signature verification, and transactional inventory deduction after confirmed payment.
- Customer order history and status progress, updated over Socket.IO with a 15-second polling fallback.
- Separate admin login, dashboard, order search/status management, stock add/remove/set controls, adjustment records, and scheduled low-stock email alerts with repeat suppression.
- Role authorization on API routes; public registration always creates a customer.

## Stack

- React 19, Vite, React Router, Axios, Lucide
- Node.js, Express 5, Mongoose, MongoDB
- JWT, bcryptjs, Helmet, express-rate-limit
- Razorpay Node SDK (test credentials only), Nodemailer, node-cron, Socket.IO

## Requirements

Node.js 20+ and npm, MongoDB (a replica set is required for transaction-backed payment fulfillment; MongoDB Atlas provides this), SMTP credentials for delivered email, and optionally Razorpay test credentials (without them the app uses a built-in demo payment screen). For development without SMTP, email messages are printed as previews in the server console.

## Install and configure

1. Copy `server/.env.example` to `server/.env` and fill in `MONGODB_URI` and a long random `JWT_SECRET`.
2. Set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` before seeding. The seed script never creates an admin with a hard-coded password.
3. Optional: configure Razorpay `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` with **test-mode** keys (see "Razorpay setup" below). Do not use live keys in development. Without keys, the app runs in demo payment mode.
4. Configure SMTP values to deliver verification, reset, and low-stock emails. For Gmail, use `smtp.gmail.com`, port `587`, `SMTP_SECURE=false`, your Gmail address as `SMTP_USER` and `SMTP_FROM`, and a Google app password as `SMTP_PASS` (a regular Gmail password will not work). Low-stock recipients are managed in the admin dashboard and must verify their address. Until real credentials replace the placeholders, development prints email previews in the API terminal.
5. Install and seed:

```powershell
cd server
npm install
npm run seed
```

6. Start the API in one terminal:

```powershell
cd server
npm run dev
```

7. Start the frontend in another terminal:

```powershell
cd client
npm install
npm run dev
```

The customer site is at <http://localhost:5173>; the separate admin sign-in is at <http://localhost:5173/admin/login>. Change `FRONTEND_URL` if Vite uses a different origin. `VITE_API_URL` and `VITE_SOCKET_URL` may be set for non-local deployments; local Vite proxies `/api` and `/socket.io` to port 5000.

## Admin setup

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in the private server environment, then run `npm run seed`. The script hashes the password with bcrypt and upserts a verified admin. Admin accounts cannot be registered through the customer form. Keep the environment file out of source control.

## Payment modes

`PAYMENT_MODE` in `server/.env` controls checkout:

- **Demo** (`PAYMENT_MODE=demo`, or empty with no Razorpay keys outside production): checkout shows a clearly labelled simulated payment dialog. No Razorpay account, no real or test money. Ordering, stock deduction, order tracking and the admin pages work exactly as with real payments. Use it for demonstrations only.
- **Razorpay** (`PAYMENT_MODE=razorpay`, or empty with valid test keys): uses the real Razorpay Checkout in test mode, with server-side signature verification.

The API prints the active mode at startup. In production, demo mode is never selected implicitly; it must be requested with `PAYMENT_MODE=demo`.

## Razorpay setup (test mode)

1. Create a free account at razorpay.com and switch the dashboard to **Test Mode** (toggle at the top).
2. Open **Account & Settings > API Keys > Generate Test Key**. Copy the Key Id (starts with `rzp_test_`) and the Key Secret, which is shown only once.
3. Put them in `server/.env` as `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` (never commit that file) and restart the API.
4. Run `npm run check:razorpay` in the `server` folder. It creates a Rs.1 test order to confirm the keys work and refuses live keys.
5. Place an order in the app. In Razorpay Checkout use UPI `success@razorpay` (or `failure@razorpay` to test a failed payment), or a test card from Razorpay's test-card list with any future expiry and any CVV.

## Razorpay test flow

The frontend loads Razorpay Checkout. The API prices the order from MongoDB, creates a Razorpay order in INR, and saves a pending local order. The API verifies the payment HMAC signature before changing the order to `Order Received` and decrementing inventory in a MongoDB transaction. Cancelled/failed checkout does not consume stock. Use test credentials and test payment methods from Razorpay's test dashboard. A replica set is necessary for MongoDB transactions; a standalone local MongoDB process cannot complete payment fulfillment.

## Email setup (Gmail)

Verification, password-reset and low-stock emails are sent through SMTP. To send real email:

1. Use a Gmail account dedicated to this app and turn on 2-Step Verification.
2. In your Google account, open **Security > App passwords** and create a 16-character app password.
3. In `server/.env` (never committed), set `SMTP_USER` and `SMTP_FROM` to the Gmail address and `SMTP_PASS` to the app password. Keep `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587` and `SMTP_SECURE=false`.
4. Restart the API (the `.env` file is only read at startup), then check delivery with `npm run test:mail -- you@example.com` from the `server` folder.

When a customer registers, or requests a fresh link on the login page, they receive a verification email. Clicking its link verifies the account, sends a confirmation email, and signs them in automatically. For testing without real delivery, a free [Ethereal](https://ethereal.email) account can be used instead; its messages are only visible in the Ethereal inbox.

## Email and scheduled inventory checks

Verification and reset tokens are cryptographically random, stored only as SHA-256 hashes, and expire after one hour. Low-stock recipients are created and managed from **Admin → Overview**; each address must follow its verification link before it can receive alerts. In development without SMTP configured, email content is previewed in the API terminal so the link can be copied for local use. For Gmail, create an app password in your Google account's security settings and put it in `SMTP_PASS`; do not use your normal account password. A cron job checks every 15 minutes; each item is notified once while low. Restocking above threshold clears its notification flag so a later drop can send a new alert. Verifying a new recipient also resets current low-stock notification flags so the newly verified address receives alerts for items still below threshold.

## API overview

| Area | Endpoints |
| --- | --- |
| Auth | `POST /api/auth/register`, `/login`, `/admin/login`, `/verify-email`, `/forgot-password`, `/reset-password`; `GET /api/auth/me` |
| Catalog | `GET /api/pizzas`, `/api/inventory/options` |
| Orders | `POST /api/orders/quote`, `/checkout`, `/verify-payment`, `/failed`; `GET /api/orders`, `/api/orders/:id` |
| Admin | `GET /api/admin/summary`, `/inventory`, `/orders`, `/notification-recipients`; `POST/DELETE /api/admin/notification-recipients`, `POST /api/admin/notification-recipients/:id/resend`; `PATCH /api/admin/inventory/:id`, `/api/admin/orders/:id/status` |
| Notification verification | `POST /api/notifications/verify-email` |
| Health | `GET /api/health` |

All `/api/admin/*` routes require an admin JWT. Customer order reads are scoped to the signed-in customer. `order:update` Socket.IO messages are sent only to the authenticated user's room.

## Checks and troubleshooting

```powershell
cd server
npm run check
cd ..\client
npm run build
```

- **Database connection fails:** check that MongoDB is running, the URI is correct, and network access is enabled for Atlas.
- **Payment fulfillment reports transaction errors:** use Atlas or a local MongoDB replica set, not a standalone server.
- **No verification/reset email arrives:** configure SMTP; with SMTP unset in development, copy the generated link from the API console preview.
- **Razorpay checkout unavailable:** set valid Razorpay test keys and allow the checkout script to load.
- **Admin login rejected:** verify the configured admin email/password and rerun `npm run seed`.
- **Browser cannot reach the API:** run the API on port 5000, frontend on 5173, and match `FRONTEND_URL` to the frontend origin.

## Current boundaries

Checkout is INR-only. The payment-completion flow is protected by Razorpay signature verification; production deployments should also add Razorpay webhooks for asynchronous payment reconciliation and configure HTTPS, production SMTP, operational monitoring, and an explicit retention policy. The supplied seed contains catalog and stock data; live delivery address capture and geographic delivery fees are not part of this implementation.

## Managing the pizza menu (admin)

Admins can add, edit, hide and delete pizzas, and upload their photos, from **Admin → Menu** (`/admin/pizzas`). No code changes are needed.

- Images (JPG, PNG or WebP, up to 3 MB) are saved to `server/uploads/pizzas/` and served from `/uploads/...`. That folder is git-ignored.
- After pulling this change, run `npm install` in `server/` to install `multer`.
- Local disk is fine for development. On hosts with temporary disks (Render, Heroku, etc.) switch the storage helpers in `server/index.js` (the "Pizza image uploads" block) to cloud storage such as Cloudinary.
- A pizza that already has orders can be hidden but not deleted, so order history stays intact.
- API: `GET/POST /api/admin/pizzas`, `PUT/DELETE /api/admin/pizzas/:id` (admin token required; `multipart/form-data` with an `image` field).
