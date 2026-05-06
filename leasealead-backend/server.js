// ─────────────────────────────────────────────
// LeaseALead API Server
// ─────────────────────────────────────────────
require('dotenv').config();

const express    = require('express');
const cors       = require('cors');
const helmet     = require('helmet');
const rateLimit  = require('express-rate-limit');

const authRoutes      = require('./routes/auth');
const prospectsRoutes = require('./routes/prospects');
const documentsRoutes = require('./routes/documents');
const leasesRoutes    = require('./routes/leases');
const smsRoutes       = require('./routes/sms');
const billingRoutes   = require('./routes/billing');
const adminRoutes     = require('./routes/admin');
const webhookRoutes   = require('./routes/webhooks');

const app  = express();
const PORT = process.env.PORT || 3001;

// ── Security headers ──
app.use(helmet());

// ── CORS ──
const allowedOrigins = [
  process.env.FRONTEND_URL,
  process.env.ADMIN_URL,
  'http://localhost:3000',
  'http://localhost:3001',
];
app.use(cors({
  origin: function(origin, callback) {
    // Allow requests with no origin (mobile apps, Postman, etc.)
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
}));

// ── Stripe webhooks need raw body — must be before express.json() ──
app.use('/webhooks/stripe', express.raw({ type: 'application/json' }));

// ── Body parsing ──
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// ── Rate limiting ──
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  message: { error: 'Too many requests — please try again in 15 minutes.' },
});
app.use('/api/', limiter);

// Stricter limit on auth endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many login attempts — please try again in 15 minutes.' },
});
app.use('/api/auth/', authLimiter);

// ── Health check ──
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'LeaseALead API',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
  });
});

// ── Routes ──
app.use('/api/auth',      authRoutes);
app.use('/api/prospects', prospectsRoutes);
app.use('/api/documents', documentsRoutes);
app.use('/api/leases',    leasesRoutes);
app.use('/api/sms',       smsRoutes);
app.use('/api/billing',   billingRoutes);
app.use('/api/admin',     adminRoutes);
app.use('/webhooks',      webhookRoutes);

// ── 404 handler ──
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

// ── Global error handler ──
app.use((err, req, res, next) => {
  console.error('[Error]', err.message);
  const status = err.status || 500;
  res.status(status).json({
    error: process.env.NODE_ENV === 'production'
      ? 'Something went wrong — please try again.'
      : err.message,
  });
});

app.listen(PORT, () => {
  console.log(`\n🚀 LeaseALead API running on port ${PORT}`);
  console.log(`   Environment: ${process.env.NODE_ENV}`);
  console.log(`   Health check: http://localhost:${PORT}/health\n`);
});

module.exports = app;
