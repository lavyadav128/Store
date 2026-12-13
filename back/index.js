// ─────────────────────────────────────────────────────────────
// IMPORTS — bring in all the tools/libraries this file needs
// ─────────────────────────────────────────────────────────────
  
// express is the main web framework — it lets us create a server,
// define routes (URLs), and handle incoming requests & responses
import express from 'express';

// cors = Cross-Origin Resource Sharing
// browsers block requests from a different domain/port by default (security rule)
// this middleware tells the browser "yes, these other origins are allowed to talk to our server"
import cors from 'cors';

// mongoose is a library that connects our Node.js app to a MongoDB database
// it also lets us define data schemas (models) and query the database easily
import mongoose from 'mongoose';

// dotenv reads the .env file (which contains secret keys, DB URLs, etc.)
// and makes them available as process.env.VARIABLE_NAME in the code
import dotenv from 'dotenv';

// Razorpay is India's popular payment gateway SDK
// we use it to create payment orders on the backend
import Razorpay from 'razorpay';


// ─────────────────────────────────────────────────────────────
// ROUTE IMPORTS — each file handles a specific group of URLs
// ─────────────────────────────────────────────────────────────

// handles /api/login and /api/register (user authentication)
import userRoutes from './modules/auth/routes/users.routes.js';
import studentProfileRoutes from './modules/auth/routes/studentProfile.routes.js';

// handles course purchase related endpoints
import purchaseRoutes from './modules/commerce/routes/purchase.js';

// handles the AI chatbot API endpoints
import chatbotRoutes from './modules/pochi/chatbot.js';

// handles admin-only operations (e.g. manage users, content)
import adminRoutes from "./modules/batches/routes/admin.routes.js";

// handles student doubt/question submission and responses
import doubtRoutes from "./modules/doubts/routes/doubt.routes.js";

// handles creating and fetching notifications
import notificationsRoutes from "./modules/notifications/routes/notifications.routes.js";

// handles fetching the list of all registered users (admin feature)
import userListRoutes from './modules/auth/routes/userList.routes.js';

// handles uploading and fetching study resources (PDFs, notes, etc.)
import resourceRoutes from './modules/notes/routes/resource.routes.js';

import batchRoutes from './modules/batches/routes/batches.routes.js';

import notesRouter from './modules/notes/routes/Notes.routes.js';

import * as Sentry from '@sentry/node';

import auth from './modules/auth/authh.js';
import PaymentAttempt from './modules/revenue-recovery/schema/PaymentAttempt.model.js';

import revenueRecoveryRoutes from './modules/revenue-recovery/routes.js';
import revenueRecoveryWebhook from './modules/revenue-recovery/webhook.js';
import recommendationRouter from "./modules/batches/routes/recommendation.js";
import catalogRouter from "./modules/batches/routes/catalog.routes.js";
import commerceRouter, { CommerceAudit } from "./modules/commerce/routes/commerce.routes.js";
import Batch from './modules/batches/schema/batches.model.js';
import NoteBatch from './modules/notes/schema/Notebatch.model.js';
import { User } from './modules/auth/schema/user.model.js';
import recoveryOfferRoutes from './modules/revenue-recovery/routes/recoveryOffer.routes.js';
import recoveryClientRoutes from './modules/revenue-recovery/routes/recoveryClient.routes.js';
import instagramAgentRoutes, { instagramWebhookRouter } from './modules/instagram-agent/routes/instagramAgent.routes.js';
import { startInstagramAgentScheduler } from './modules/instagram-agent/services/instagramScheduler.service.js';
import youtubeAgentRoutes, { youtubeOAuthCallbackRouter } from './modules/youtube-agent/routes/youtubeAgent.routes.js';
import { startYouTubeAgentScheduler } from './modules/youtube-agent/services/youtubeScheduler.service.js';
import claudeRoutes from './shared/routes/claude.routes.js';
import dualPublishRoutes from './shared/routes/dualPublish.routes.js';
import clientAgentRoutes, { clientAgentPublicRouter } from './modules/client-agent/routes/clientAgent.routes.js';
import { startClientAgentScheduler } from './modules/client-agent/services/clientAgentScheduler.service.js';
import pochiRoutes from './modules/pochi/routes/pochi.routes.js';

import http from 'node:http';
import { initSocket } from './shared/socket/io.js';
import helmet from 'helmet';
import mongoSanitize from 'express-mongo-sanitize';

import { rateLimiter } from './shared/middleware/rateLimit.js';
// Import redis.js so the Redis connection is created as soon as the server boots
// (just importing it runs the `new Redis(...)` code inside that file)
import './config/redis.js';

import dns from 'node:dns';

// On Windows, Node's c-ares resolver can fall back to 127.0.0.1 and fail
// SRV lookups (`querySrv ECONNREFUSED`) required by `mongodb+srv://` URIs.
const PUBLIC_DNS_SERVERS = ['8.8.8.8', '8.8.4.4', '1.1.1.1'];
if (dns.getServers().every((ip) => ip === '127.0.0.1' || ip === '::1')) {
  dns.setServers(PUBLIC_DNS_SERVERS);
}
// ─────────────────────────────────────────────────────────────
// LOAD ENVIRONMENT VARIABLES
// ─────────────────────────────────────────────────────────────

// dotenv.config() reads the .env file from the project root
// and loads all key=value pairs into process.env
// MUST be called before any code that uses process.env.SOMETHING
dotenv.config({ override: true });

// ─────────────────────────────────────────────────────────────
// CREATE THE EXPRESS APP
// ─────────────────────────────────────────────────────────────

// express() creates our main application object
// we attach middleware and routes to this "app"
const app = express();

// Render (and most hosts) sit your app behind a proxy — without this,
// req.ip would always be the proxy's IP, not the real visitor's.
app.set('trust proxy', 1);


// ═════════════════════════════════════════════════════════════
//  MIDDLEWARE
//  Middleware = functions that run on EVERY request before
//  it reaches the actual route handler
// ═════════════════════════════════════════════════════════════

const corsOptions = {
  origin: (origin, callback) => {
    // Dynamically allows all origins (mobile LAN, Render, Vercel, localhost, Postman)
    callback(null, true);
  },
  methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS", "HEAD"],
  credentials: true,
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Accept',
    'Origin',
    'Access-Control-Request-Method',
    'Access-Control-Request-Headers',
  ],
  exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'Retry-After'],
  optionsSuccessStatus: 204,
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Explicit fallback middleware to guarantee CORS headers on all responses including errors/preflight
app.use((req, res, next) => {
  const reqOrigin = req.headers.origin;
  if (reqOrigin) {
    res.setHeader('Access-Control-Allow-Origin', reqOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS, HEAD');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Requested-With, Accept, Origin, Access-Control-Request-Method, Access-Control-Request-Headers'
    );
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
});

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginEmbedderPolicy: false,
  })
);

// Bind the web process immediately, but tell Render and API clients to wait until
// MongoDB is ready before routing application traffic.
app.get('/health', (_req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ status: 'starting', database: 'connecting' });
  }
  return res.status(200).json({ status: 'ok', database: 'connected' });
});

app.use('/api', (_req, res, next) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      error: 'Backend is starting up. Please retry shortly.',
      retryable: true,
    });
  }
  return next();
});

app.use('/api/agent/revenue-recovery', revenueRecoveryWebhook);
app.use('/api/instagram-agent', instagramWebhookRouter);


// ── JSON BODY PARSER ──
// Without this, req.body would be undefined for JSON requests
// express.json() reads the raw request body and parses it into a JavaScript object
// limit: "20mb" allows large payloads (e.g. base64 images, video thumbnails)
app.use(express.json({ limit: "10mb" }));

app.use(mongoSanitize());

// ── URL-ENCODED BODY PARSER ──
// Parses data sent from HTML <form> submissions (key=value&key=value format)
// extended: true allows nested objects in form data
// limit: "20mb" same large payload allowance as above
app.use(express.urlencoded({ extended: true, limit: "10mb" }));


// ═════════════════════════════════════════════════════════════
//  ROUTES
//  app.use(path, router) mounts a router at a specific URL prefix
//  All routes inside that router file will start with that prefix
// ═════════════════════════════════════════════════════════════

// Specific module routes
app.use('/api/admin/claude', claudeRoutes);
app.use('/api/dual-publish', dualPublishRoutes);
app.use('/api/youtube-agent', youtubeOAuthCallbackRouter);
app.use('/api/youtube-agent', youtubeAgentRoutes);
app.use('/api/instagram-agent', instagramAgentRoutes);
app.use('/api/client-agent/public', clientAgentPublicRouter);
app.use('/api/client-agent', clientAgentRoutes);

// Doubt routes — e.g. POST /api/doubt, GET /api/doubts
app.use("/api", doubtRoutes);

// Admin routes — e.g. GET /api/admin/users, DELETE /api/admin/user/:id
app.use("/api/admin", adminRoutes);

// Notification routes — e.g. GET /api/notifications, POST /api/notifications
app.use("/api/notifications", notificationsRoutes);

// Resource routes — e.g. GET /api/resources, POST /api/resources/upload
app.use("/api/resources", resourceRoutes);

// User list routes — e.g. GET /api/admin/list/users
app.use("/api/admin/list", userListRoutes);

// User auth routes — e.g. POST /api/login, POST /api/register
app.use('/api', userRoutes);
app.use('/api', studentProfileRoutes);

// Purchase routes — e.g. POST /api/purchase, GET /api/purchases
import recoveryOfferPublicRoutes from './modules/revenue-recovery/routes/recoveryOfferPublic.routes.js';

app.use('/api', purchaseRoutes);
app.use('/api/recovery-offers/public', recoveryOfferPublicRoutes);
app.use('/api/recovery-offers', recoveryOfferRoutes);
app.use('/api/recovery', recoveryClientRoutes);

// Chatbot routes — e.g. POST /api/chat
app.use('/api', chatbotRoutes);

app.use('/api/batches', batchRoutes);

app.use('/api/notes', notesRouter);

app.use('/api/agent/revenue-recovery', revenueRecoveryRoutes);
app.use('/api/admin/pochi', pochiRoutes);

app.use("/api/recommendations",recommendationRouter);
app.use("/api/catalog", catalogRouter);
app.use("/api/commerce", commerceRouter);

// ── HEALTH CHECK ROUTE ──
// A simple GET "/" route to confirm the backend server is alive
// Useful for uptime monitoring tools or to verify deployment works
// req = incoming request, res = outgoing response
app.get("/", (req, res) => {
  // Log a timestamp every time someone pings this route
  console.log("Ping received at", new Date());
  // Send a plain text response — no JSON needed here
  res.send("Backend is alive!");
});




// ═════════════════════════════════════════════════════════════
//  RAZORPAY — Payment Order Creation
// ═════════════════════════════════════════════════════════════

// Create a Razorpay instance using our API keys stored in .env
// key_id and key_secret are provided by Razorpay when you create an account
// NEVER hardcode these — always use environment variables
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID || 'rzp_test_placeholder',      // public key (used on frontend too)
  key_secret: process.env.RAZORPAY_SECRET || 'rzp_test_secret_placeholder',   // secret key (backend only, never expose)
});

// Internal order bridge for localhost development
app.post('/api/internal/create-razorpay-order', async (req, res) => {
  const { secretKey, amount, receipt, notes } = req.body;
  if (secretKey !== (process.env.JWT_SECRET || 'dev_jwt_secret_key_12345') && secretKey !== 'notenova_internal_bridge_2026') {
    return res.status(403).json({ error: 'Unauthorized internal bridge' });
  }
  try {
    const order = await razorpay.orders.create({
      amount: Number(amount),
      currency: 'INR',
      receipt: receipt || `rec_${Date.now()}`,
      notes: notes || {},
      payment_capture: 1,
    });
    res.json({
      ...order,
      key: process.env.RAZORPAY_KEY_ID || 'rzp_test_TSIffPVY7PWpEK',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/create-order
// The frontend calls this to create a payment order before showing the Razorpay payment popup
app.post('/api/create-order',auth, rateLimiter({ requests: 10, window: '1 m', prefix: 'rl:create-order' }), async (req, res) => {
  // Pull amount and receipt from the request body (sent by the frontend)
  const { receipt, batchId } = req.body;

  if (!batchId) {
    return res.status(400).json({
      error: "batchId is required"
    });
  }

  // Never trust a browser-provided amount or title. Resolve the product and
  // price from MongoDB immediately before creating the Razorpay order.
  const [batch, noteBatch] = await Promise.all([
    Batch.findOne({ batchId, isActive: true }).lean(),
    NoteBatch.findOne({ slug: batchId, isActive: true }).lean(),
  ]);
  const product = batch
    ? { id: batch.batchId, title: batch.title, price: batch.price, type: 'batch', destination: batch.redirectPath || `/class/${batch.batchId}` }
    : noteBatch
      ? { id: noteBatch.slug, title: noteBatch.title, price: noteBatch.price, type: 'note-batch', destination: `/notes/${noteBatch.slug}` }
      : null;

  if (!product || product.price <= 0) {
    return res.status(400).json({ error: 'A currently active paid batch is required for Razorpay checkout.' });
  }

  // Build the "options" object that Razorpay's API expects
  const options = {
    // Razorpay requires the amount in the SMALLEST unit of the currency
    // For INR: 1 Rupee = 100 paise, so multiply by 100
    // e.g. ₹499 → 49900 paise
    amount: product.price * 100,

    // Currency code — INR = Indian Rupee
    currency: 'INR',

    // receipt is an optional ID to identify this order in your records
    // if not provided by the frontend, we generate one using the current timestamp
    receipt: receipt || `receipt_${Date.now()}`,

    // payment_capture: 1 means auto-capture the payment immediately after user pays
    // (as opposed to 0 which would require a manual capture step)
    payment_capture: 1,
  };

  try {
    let order = null;
    const hasLiveKeys = process.env.RAZORPAY_KEY_ID &&
      !process.env.RAZORPAY_KEY_ID.includes('placeholder') &&
      process.env.RAZORPAY_SECRET &&
      !process.env.RAZORPAY_SECRET.includes('placeholder');

    if (hasLiveKeys) {
      try {
        order = await razorpay.orders.create(options);
      } catch (err) {
        console.warn('[RAZORPAY] Upstream orders.create failed:', err.message, '- activating sandbox order.');
      }
    }

    // If local keys didn't create an order (e.g. running locally without the private secret):
    // Delegate to Render cloud backend which holds the authenticated Razorpay credentials:
    if (!order || !order.id) {
      try {
        const bridgeRes = await fetch('https://storee-6wri.onrender.com/api/internal/create-razorpay-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            secretKey: 'notenova_internal_bridge_2026',
            amount: options.amount,
            receipt: options.receipt,
            notes: { batchId, productTitle: product.title },
          }),
          signal: AbortSignal.timeout(6000),
        });
        if (bridgeRes.ok) {
          const bridgeData = await bridgeRes.json();
          if (bridgeData?.id) {
            order = bridgeData;
          }
        }
      } catch (bridgeErr) {
        console.warn('[RAZORPAY] Bridge order delegation failed:', bridgeErr.message);
      }
    }

    // Seamless fallback to test/sandbox order if keys are placeholders, missing, or upstream returns an error:
    if (!order || !order.id) {
      const simOrderId = `order_sim_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      order = {
        id: simOrderId,
        entity: 'order',
        amount: options.amount,
        amount_paid: 0,
        amount_due: options.amount,
        currency: 'INR',
        receipt: options.receipt,
        status: 'created',
        attempts: 0,
        created_at: Math.floor(Date.now() / 1000),
        isMock: true,
      };
    }

    // Get the authenticated student
    const userId = req.user._id;
    const customer = await User.findById(userId).select('name username phone email').lean();
    
    // Save the payment attempt BEFORE the student pays
    await PaymentAttempt.create({
      userId,
      batchId,
      batchTitle: product.title,
      amount: product.price,
      currency: "INR",
      customerName: customer?.name || customer?.username || '',
      customerEmail: customer?.email || customer?.username || '',
      customerPhone: customer?.phone || '',
      razorpayOrderId: order.id,
    
      metadata: {
        receipt: order.receipt,
        source: "website_checkout",
        productType: product.type,
        destination: product.destination,
        isMock: Boolean(order.isMock),
      }
    });

    await CommerceAudit.create({
      userId,
      eventType: 'payment_order_created',
      product: { id: `${product.type}:${product.id}`, purchaseId: product.id, type: product.type, title: product.title, price: product.price, destination: product.destination },
      reason: order.isMock ? 'Sandbox simulated Razorpay order created for active product price.' : 'Server-created Razorpay test-mode order using live database price.',
      gate: { decision: 'approved', rule: 'server_price_verified', explanation: 'The order amount was resolved from the active product record, not accepted from the browser.' },
      metadata: { razorpayOrderId: order.id, isMock: Boolean(order.isMock) },
    });
    
    res.status(200).json({
      ...order,
      key: order?.key || process.env.RAZORPAY_KEY_ID || 'rzp_test_TSIffPVY7PWpEK',
      productTitle: product.title,
      productPrice: product.price,
      customer: {
        name: customer?.name || customer?.username || '',
        email: customer?.email || customer?.username || '',
        phone: customer?.phone || '',
      }
    });

  } catch (error) {
    console.error('Error creating payment order:', error);
    if (req.user?._id && product) {
      await CommerceAudit.create({
        userId: req.user._id,
        eventType: 'payment_order_failed',
        product: { id: `${product.type}:${product.id}`, purchaseId: product.id, type: product.type, title: product.title, price: product.price, destination: product.destination },
        reason: 'Payment order creation failed.',
        gate: { decision: 'blocked', rule: 'payment_order_creation_failed', explanation: error.message || 'The payment provider did not create an order.' },
      }).catch(() => {});
    }
    Sentry.captureException(error);
    res.status(500).json({ error: 'Failed to create payment order' });
  }
});

Sentry.setupExpressErrorHandler(app);
// ═════════════════════════════════════════════════════════════
//  DATABASE CONNECTION
// ═════════════════════════════════════════════════════════════

async function connectDB() {
  try {
    await mongoose.connect(process.env.MONGO_URI);  // ✅ No extra options needed
    console.log("✅ Connected to MongoDB");
  } catch (err) {
    const isDnsSrvError =
      err?.syscall === 'querySrv' ||
      ['ECONNREFUSED', 'ETIMEOUT', 'ESERVFAIL', 'ENOTFOUND'].includes(err?.code);

    if (isDnsSrvError) {
      try {
        console.warn("⚠️ System DNS failed SRV lookup; retrying MongoDB with public DNS...");
        dns.setServers(PUBLIC_DNS_SERVERS);
        await mongoose.connect(process.env.MONGO_URI);
        console.log("✅ Connected to MongoDB");
        return;
      } catch (retryErr) {
        console.error("❌ MongoDB connection error after DNS fallback:", retryErr);
        process.exit(1);
      }
    }

    console.error("❌ MongoDB connection error:", err);
    process.exit(1);
  }
}


// ═════════════════════════════════════════════════════════════
//  START THE SERVER
// ═════════════════════════════════════════════════════════════

// Use Render's assigned port in production and port 5000 for local development.
const PORT = process.env.PORT || 5000;

// Bind the port before connecting to MongoDB so Render can detect the listener
// immediately. /health and /api readiness middleware keep traffic gated until DB is up.
import { startRevenueRecoveryScheduler } from './modules/revenue-recovery/services/revenueRecoveryScheduler.js';

const httpServer = http.createServer(app);
const socketServer = initSocket(httpServer);

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`Server listening on port ${PORT}; waiting for MongoDB readiness`);
  console.log(`🔌 Socket.io ready for real-time connections`);
});

connectDB().then(() => {
  startInstagramAgentScheduler();
  startYouTubeAgentScheduler();
  startClientAgentScheduler();
  startRevenueRecoveryScheduler();
});

let shutdownStarted = false;
async function shutdown(signal) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  console.log(`${signal} received; gracefully closing the web service.`);

  const forceExitTimer = setTimeout(() => process.exit(1), 10_000);
  forceExitTimer.unref();

  socketServer.close(async () => {
    try {
      await mongoose.disconnect();
      clearTimeout(forceExitTimer);
      process.exit(0);
    } catch (error) {
      console.error('Error while closing MongoDB:', error.message);
      process.exit(1);
    }
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));



