# lomi Payment Integration Reference (Node + cURL + Frontend)

Reference implementation for teams that want to integrate lomi checkout with:

- Dynamic amount checkout sessions
- Price-led checkout sessions (`price_id`)
- Multi-item checkout sessions (`line_items`)
- Merchant webhook listener for `PAYMENT_SUCCEEDED` / `PAYMENT_FAILED`

This project is intentionally simple and framework-light:

- Backend: Node.js + Express
- Frontend: plain HTML/CSS/JS
- CLI examples: cURL scripts

---

## What this demonstrates

1. **Server-side checkout creation** (recommended): your app server calls `POST /checkout-sessions` using `x-api-key`.
2. **Simple frontend UX**: merchant collects checkout context (amount, email, selected price) then opens hosted checkout page in a new tab or inside an iframe embed area.
3. **Webhook verification**: verifies `X-Lomi-Signature` as HMAC SHA256 using your webhook verification token.
4. **Event handling pattern**: handles `PAYMENT_SUCCEEDED` and `PAYMENT_FAILED`.

> Note: card details are collected on the hosted lomi checkout page (PCI-safe pattern).  
> Your frontend in this repo collects order/payment context and creates sessions through your backend.

> The current `apps/api` integration surface is checkout-session based. It does not expose a public endpoint returning Stripe `client_secret` for a native Stripe Elements form in your frontend.

---

## Project structure

```txt
payment-integration-reference/
  frontend/
    index.html
    main.js
    styles.css
  server/
    index.js
  curl/
    create-dynamic-session.sh
    create-price-session.sh
    create-line-items-session.sh
    direct-lomi-checkout-session.sh
    send-signed-webhook.sh
  .env.example
  package.json
```

---

## Prerequisites

- Node.js 18+ (Node 20+ recommended)
- A valid lomi API key
- At least one existing `price_id` for price-led flows
- A public URL (for production webhook testing) or tunnel (ngrok/Cloudflare Tunnel) for local webhook testing

---

## Quick start

1. Install dependencies:

```bash
npm install
```

2. Create env file:

```bash
cp .env.example .env
```

3. Fill required env vars in `.env`:

```bash
PORT=4040
LOMI_BASE_URL=https://api.lomi.africa
LOMI_API_KEY=your-lomi-api-key
APP_BASE_URL=http://localhost:4040
LOMI_WEBHOOK_VERIFICATION_TOKEN=your-webhook-verification-token
```

4. Start server:

```bash
npm run dev
```

5. Open:

```txt
http://localhost:4040
```

---

## API endpoints in this reference app

### `POST /api/checkout/dynamic`

Creates a checkout session using a custom amount.

Example payload:

```json
{
  "amount": 10000,
  "currency_code": "XOF",
  "customer_email": "customer@example.com"
}
```

### `POST /api/checkout/price`

Creates a checkout session from an existing `price_id`.

Example payload:

```json
{
  "price_id": "your-price-id",
  "quantity": 1,
  "customer_email": "customer@example.com"
}
```

### `POST /api/checkout/line-items`

Creates a checkout session from multiple line items.

Example payload:

```json
{
  "currency_code": "XOF",
  "customer_email": "customer@example.com",
  "line_items": [
    { "price_id": "price-1", "quantity": 1 },
    { "price_id": "price-2", "quantity": 2 }
  ]
}
```

### `POST /api/webhooks/lomi`

Receives merchant webhook events and verifies:

- `X-Lomi-Signature`
- `X-Lomi-Event`

Expected event names include:

- `PAYMENT_SUCCEEDED`
- `PAYMENT_FAILED`

### `GET /api/webhooks/events`

Returns in-memory list of last received webhook events (for demo/debug).

---

## Embedded card form behavior in this repo

This reference now supports two display modes for the hosted checkout URL returned by lomi:

- **Open in new tab**
- **Embed in iframe** in the page ("Embedded Checkout Preview" section)

This gives teams an in-app embedded payment experience while still using hosted checkout sessions.

---

## cURL usage

Make scripts executable:

```bash
chmod +x curl/*.sh
```

Run dynamic flow:

```bash
./curl/create-dynamic-session.sh
```

Run price-led flow:

```bash
PRICE_ID=your-price-id ./curl/create-price-session.sh
```

Run line-items flow:

```bash
PRICE_ID_1=price-1 PRICE_ID_2=price-2 ./curl/create-line-items-session.sh
```

Run direct API call (without local backend):

```bash
LOMI_API_KEY=your-key ./curl/direct-lomi-checkout-session.sh
```

Send a signed local webhook for testing:

```bash
WEBHOOK_SECRET=your-webhook-verification-token ./curl/send-signed-webhook.sh
```

---

## Webhook setup checklist

1. Expose local app publicly (example with ngrok):

```bash
ngrok http 4040
```

2. Configure webhook destination in lomi dashboard/backoffice:

```txt
https://your-public-url/api/webhooks/lomi
```

3. Subscribe to:

- `PAYMENT_SUCCEEDED`
- `PAYMENT_FAILED`

4. Use the same verification token in:

- lomi webhook configuration
- `LOMI_WEBHOOK_VERIFICATION_TOKEN` in `.env`

---

## Security notes

- Never expose `LOMI_API_KEY` in browser code.
- Always create checkout sessions from backend.
- Always verify webhook signature.
- Use idempotent processing for webhook events in production (dedupe by webhook `id`).
- Persist webhook events in a database for audit/retries in real production integrations.

---

## Suggested next improvements

- Add persistent storage for orders and webhook event deduplication.
- Add unit tests for signature verification and request validation.
- Add Docker setup for one-command local boot.
- Add CI workflow to lint/test before merging.
