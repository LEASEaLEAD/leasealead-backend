// routes/webhooks.js
// Handles incoming webhooks from Stripe and DocuSign
const express = require('express');
const stripe  = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { supabaseAdmin } = require('../config/supabase');

const router = express.Router();

// ─────────────────────────────────────────────
// POST /webhooks/stripe
// Stripe sends events here when billing changes
// ─────────────────────────────────────────────
router.post('/stripe', async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error('[webhook/stripe] Signature verification failed:', err.message);
    return res.status(400).json({ error: 'Webhook signature invalid.' });
  }

  console.log(`[webhook/stripe] Event: ${event.type}`);

  try {
    switch (event.type) {

      // ── Subscription created or updated ──
      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const subscription = event.data.object;
        const companyId    = subscription.metadata.company_id;
        const plan         = subscription.metadata.plan || 'growth';

        if (companyId) {
          await supabaseAdmin
            .from('companies')
            .update({
              plan:                    plan,
              stripe_subscription_id:  subscription.id,
              subscription_status:     subscription.status,
            })
            .eq('id', companyId);
        }
        break;
      }

      // ── Subscription cancelled ──
      case 'customer.subscription.deleted': {
        const subscription = event.data.object;
        const companyId    = subscription.metadata.company_id;

        if (companyId) {
          await supabaseAdmin
            .from('companies')
            .update({
              plan:                'trial',
              subscription_status: 'cancelled',
            })
            .eq('id', companyId);
        }
        break;
      }

      // ── Payment succeeded ──
      case 'invoice.payment_succeeded': {
        console.log(`Payment succeeded: ${event.data.object.id}`);
        break;
      }

      // ── Payment failed ──
      case 'invoice.payment_failed': {
        const invoice   = event.data.object;
        const customerId = invoice.customer;

        const { data: company } = await supabaseAdmin
          .from('companies')
          .select('id')
          .eq('stripe_customer_id', customerId)
          .single();

        if (company) {
          await supabaseAdmin
            .from('companies')
            .update({ subscription_status: 'past_due' })
            .eq('id', company.id);
        }
        break;
      }

      default:
        console.log(`[webhook/stripe] Unhandled event: ${event.type}`);
    }

    res.json({ received: true });

  } catch (err) {
    console.error('[webhook/stripe] Handler error:', err.message);
    res.status(500).json({ error: 'Webhook handler failed.' });
  }
});

// ─────────────────────────────────────────────
// POST /webhooks/docusign
// DocuSign sends events when envelopes are signed
// ─────────────────────────────────────────────
router.post('/docusign', express.json(), async (req, res) => {
  try {
    const event = req.body;

    // DocuSign sends XML or JSON depending on version
    // Modern DocuSign sends JSON
    const envelopeId = event.envelopeId || event.data?.envelopeId;
    const status     = event.status     || event.data?.envelopeSummary?.status;

    if (!envelopeId) {
      return res.status(400).json({ error: 'Missing envelopeId.' });
    }

    console.log(`[webhook/docusign] Envelope ${envelopeId} → ${status}`);

    // Find the document with this envelope ID
    const { data: document } = await supabaseAdmin
      .from('documents')
      .select('*, prospects(id, first_name, last_name, company_id)')
      .eq('docusign_envelope_id', envelopeId)
      .single();

    if (!document) {
      return res.status(404).json({ error: 'No document found for this envelope.' });
    }

    if (status === 'completed') {
      // Lease signed — update document and prospect
      await supabaseAdmin
        .from('documents')
        .update({
          docusign_status: 'completed',
          status:          'signed',
          signed_at:       new Date().toISOString(),
        })
        .eq('docusign_envelope_id', envelopeId);

      // Move prospect to closed
      await supabaseAdmin
        .from('prospects')
        .update({ stage: 'closed' })
        .eq('id', document.prospects.id);

      // Log activity
      await supabaseAdmin.from('activities').insert({
        company_id:  document.prospects.company_id,
        prospect_id: document.prospects.id,
        type:        'lease_signed',
        description: `${document.prospects.first_name} ${document.prospects.last_name} signed the lease`,
        metadata:    { envelope_id: envelopeId },
      });

    } else if (status === 'declined') {
      await supabaseAdmin
        .from('documents')
        .update({ docusign_status: 'declined', status: 'rejected' })
        .eq('docusign_envelope_id', envelopeId);
    }

    res.json({ received: true });

  } catch (err) {
    console.error('[webhook/docusign]', err.message);
    res.status(500).json({ error: 'Webhook handler failed.' });
  }
});

module.exports = router;
