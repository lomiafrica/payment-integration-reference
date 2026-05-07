const crypto = require("crypto");
const path = require("path");
const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");

dotenv.config();

const app = express();
const port = Number(process.env.PORT || 4040);
const lomiBaseUrl = process.env.LOMI_BASE_URL || "https://api.lomi.africa";
const lomiApiKey = process.env.LOMI_API_KEY;
const appBaseUrl = process.env.APP_BASE_URL || `http://localhost:${port}`;
const webhookVerificationToken = process.env.LOMI_WEBHOOK_VERIFICATION_TOKEN || "";

app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);
app.use(cors());
app.use(express.static(path.join(__dirname, "..", "frontend")));

const eventStore = [];
const MAX_EVENTS = 50;

function toNumber(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function normalizeCheckoutUrl(data) {
  if (!data || typeof data !== "object") return null;
  return data.url || data.checkout_url || data.checkout_page_url || data.redirect_url || null;
}

async function createCheckoutSession(payload) {
  if (!lomiApiKey) {
    throw new Error("LOMI_API_KEY is missing. Set it in .env.");
  }

  const response = await fetch(`${lomiBaseUrl}/checkout-sessions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": lomiApiKey,
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message = data?.message || "Failed to create checkout session";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }

  return data;
}

function buildCommonCheckoutFields(body) {
  const defaults = {
    success_url: `${appBaseUrl}/?status=success`,
    cancel_url: `${appBaseUrl}/?status=cancel`,
  };

  return {
    currency_code: body.currency_code || "XOF",
    customer_email: body.customer_email || undefined,
    customer_name: body.customer_name || undefined,
    customer_phone: body.customer_phone || undefined,
    title: body.title || undefined,
    description: body.description || undefined,
    metadata: body.metadata || undefined,
    success_url: body.success_url || defaults.success_url,
    cancel_url: body.cancel_url || defaults.cancel_url,
    allow_coupon_code: Boolean(body.allow_coupon_code),
    require_billing_address: Boolean(body.require_billing_address),
  };
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    lomi_base_url: lomiBaseUrl,
    configured: {
      lomi_api_key: Boolean(lomiApiKey),
      webhook_verification_token: Boolean(webhookVerificationToken),
    },
  });
});

app.post("/api/checkout/dynamic", async (req, res) => {
  try {
    const amount = toNumber(req.body.amount);
    if (!amount || amount <= 0) {
      return res.status(400).json({ error: "amount must be a positive number" });
    }

    const payload = {
      ...buildCommonCheckoutFields(req.body),
      amount,
    };

    const checkoutSession = await createCheckoutSession(payload);
    const checkoutUrl = normalizeCheckoutUrl(checkoutSession);
    return res.status(201).json({ mode: "dynamic", checkout_url: checkoutUrl, checkout_session: checkoutSession });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.post("/api/checkout/price", async (req, res) => {
  try {
    if (!req.body.price_id) {
      return res.status(400).json({ error: "price_id is required" });
    }

    const quantity = toNumber(req.body.quantity) || 1;
    const payload = {
      ...buildCommonCheckoutFields(req.body),
      price_id: req.body.price_id,
      quantity,
      allow_quantity: req.body.allow_quantity !== undefined ? Boolean(req.body.allow_quantity) : true,
    };

    const checkoutSession = await createCheckoutSession(payload);
    const checkoutUrl = normalizeCheckoutUrl(checkoutSession);
    return res.status(201).json({ mode: "price", checkout_url: checkoutUrl, checkout_session: checkoutSession });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.post("/api/checkout/line-items", async (req, res) => {
  try {
    if (!Array.isArray(req.body.line_items) || req.body.line_items.length === 0) {
      return res.status(400).json({ error: "line_items must be a non-empty array" });
    }

    const lineItems = req.body.line_items
      .map((item) => ({
        price_id: item.price_id,
        quantity: toNumber(item.quantity) || 1,
      }))
      .filter((item) => Boolean(item.price_id));

    if (lineItems.length === 0) {
      return res.status(400).json({ error: "Each line item requires a price_id" });
    }

    const payload = {
      ...buildCommonCheckoutFields(req.body),
      line_items: lineItems,
    };

    const checkoutSession = await createCheckoutSession(payload);
    const checkoutUrl = normalizeCheckoutUrl(checkoutSession);
    return res.status(201).json({ mode: "line_items", checkout_url: checkoutUrl, checkout_session: checkoutSession });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.post("/api/webhooks/lomi", (req, res) => {
  const signature = req.get("X-Lomi-Signature");
  const eventName = req.get("X-Lomi-Event");

  if (!signature) {
    return res.status(401).json({ ok: false, error: "Missing X-Lomi-Signature header" });
  }

  if (!webhookVerificationToken) {
    return res.status(500).json({
      ok: false,
      error: "LOMI_WEBHOOK_VERIFICATION_TOKEN is missing in .env",
    });
  }

  const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body));
  const expectedSignature = crypto
    .createHmac("sha256", webhookVerificationToken)
    .update(rawBody)
    .digest("hex");

  const signatureBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expectedSignature, "utf8");
  const isValid =
    signatureBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(signatureBuffer, expectedBuffer);

  if (!isValid) {
    return res.status(401).json({ ok: false, error: "Invalid signature" });
  }

  const payload = req.body;
  eventStore.unshift({
    received_at: new Date().toISOString(),
    event_header: eventName || null,
    event_body: payload.event || null,
    payload,
  });
  if (eventStore.length > MAX_EVENTS) {
    eventStore.length = MAX_EVENTS;
  }

  if (payload.event === "PAYMENT_SUCCEEDED") {
    console.log("[webhook] PAYMENT_SUCCEEDED", payload.data);
  } else if (payload.event === "PAYMENT_FAILED") {
    console.log("[webhook] PAYMENT_FAILED", payload.data);
  } else {
    console.log("[webhook] event", payload.event || eventName || "unknown");
  }

  return res.status(200).json({ ok: true });
});

app.get("/api/webhooks/events", (_req, res) => {
  res.json({ count: eventStore.length, events: eventStore });
});

app.listen(port, () => {
  console.log(`Payment reference server running on ${appBaseUrl}`);
  console.log(`Using lomi base URL: ${lomiBaseUrl}`);
});
