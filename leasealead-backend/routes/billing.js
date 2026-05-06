// routes/billing.js
// Stripe subscription management
const express = require('express');
const stripe  = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { supabaseAdmin } = require('../config/supabase');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// ── Plan to Stripe Price ID mapping ──
const PRICE_IDS = {
  starter_monthly:    process.env.STRIPE_PRICE_STARTER_MONTHLY,
  starter_annual:     process.env.STRIPE_PRICE_STARTER_ANNUAL,
  growth_monthly:     process.env.STRIPE_PRICE_GROWTH_MONTHLY,
  growth_annual:      process.env.STRIPE_PRICE_GROWTH_ANNUAL,
  enterprise_monthly: process.env.STRIPE_PRICE_ENTERPRISE_MONTHLY,
  enterprise_annual:  process.env.STRIPE_PRICE_ENTERPRISE_ANNUAL,
};

// ─────────────────────────────────────────────
// POST /api/billing/checkout
// Create Stripe checkout session to subscribe
// ─────────────────────────────────────────────
router.post('/checkout', requireAuth, requireRole('owner'), async (req, res) => {
  try {
    const { plan, billing_cycle = 'monthly' } = req.body;
    const priceKey = `${plan}_${billing_cycle}`;
    const priceId  = PRICE_IDS[priceKey];

    if (!priceId) {
      return res.status(400).json({ error: `Invalid plan: ${plan} ${billing_cycle}` });
    }

    // Fetch company
    const { data: company } = await supabaseAdmin
      .from('companies')
      .select('*')
      .eq('id', req.user.company_id)
      .single();

    // Get or create Stripe customer
    let customerId = company.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: company.email,
        name:  company.name,
        metadata: { company_id: company.id },
      });
      customerId = customer.id;

      await supabaseAdmin
        .from('companies')
        .update({ stripe_customer_id: customerId })
        .eq('id', company.id);
    }

    // Create checkout session
    const session = await stripe.checkout.sessions.create({
      customer:   customerId,
      mode:       'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${process.env.FRONTEND_URL}/app?upgraded=1`,
      cancel_url:  `${process.env.FRONTEND_URL}/app?billing=cancelled`,
      subscription_data: {
        trial_period_days: company.plan === 'trial' ? 7 : undefined,
        metadata: { company_id: company.id, plan },
      },
    });

    res.json({ checkout_url: session.url });

  } catch (err) {
    console.error('[billing/checkout]', err.message);
    res.status(500).json({ error: 'Failed to create checkout session.' });
  }
});

// ─────────────────────────────────────────────
// GET /api/billing/portal
// Stripe customer portal — manage subscription
// ─────────────────────────────────────────────
router.get('/portal', requireAuth, requireRole('owner'), async (req, res) => {
  try {
    const { data: company } = await supabaseAdmin
      .from('companies')
      .select('stripe_customer_id')
      .eq('id', req.user.company_id)
      .single();

    if (!company.stripe_customer_id) {
      return res.status(400).json({ error: 'No active subscription found.' });
    }

    const session = await stripe.billingPortal.sessions.create({
      customer:   company.stripe_customer_id,
      return_url: `${process.env.FRONTEND_URL}/app?settings=billing`,
    });

    res.json({ portal_url: session.url });

  } catch (err) {
    console.error('[billing/portal]', err.message);
    res.status(500).json({ error: 'Failed to open billing portal.' });
  }
});

// ─────────────────────────────────────────────
// GET /api/billing/status
// Get current subscription status
// ─────────────────────────────────────────────
router.get('/status', requireAuth, async (req, res) => {
  try {
    const { data: company } = await supabaseAdmin
      .from('companies')
      .select('plan, trial_ends_at, subscription_status, stripe_subscription_id')
      .eq('id', req.user.company_id)
      .single();

    const trialEndsAt = new Date(company.trial_ends_at);
    const daysLeft = Math.max(0, Math.ceil((trialEndsAt - Date.now()) / (1000 * 60 * 60 * 24)));

    res.json({
      plan:                company.plan,
      status:              company.subscription_status,
      trial_ends_at:       company.trial_ends_at,
      trial_days_remaining: company.plan === 'trial' ? daysLeft : null,
    });

  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch billing status.' });
  }
});

module.exports = router;
