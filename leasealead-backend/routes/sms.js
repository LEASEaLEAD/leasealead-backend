// routes/sms.js
// Twilio SMS — prospect nudges and reminders
const express = require('express');
const twilio  = require('twilio');
const { supabaseAdmin } = require('../config/supabase');
const { requireAuth }   = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// ── Twilio client ──
const twilioClient = twilio(
  process.env.TWILIO_ACCOUNT_SID,
  process.env.TWILIO_AUTH_TOKEN
);

// ── Pre-built message templates ──
const TEMPLATES = {
  viewing_reminder: (name, property, time) =>
    `Hi ${name}, just a reminder about your viewing at ${property} tomorrow at ${time}. Reply to confirm or call us to reschedule.`,

  portal_nudge: (name) =>
    `Hi ${name}, your LeaseALead application is almost complete — just a few documents still needed. Complete it here: {{portal_link}}`,

  lease_reminder: (name, days) =>
    `Hi ${name}, your lease agreement has been waiting for your signature for ${days} day${days > 1 ? 's' : ''}. Please sign at your earliest convenience.`,

  welcome: (name, property) =>
    `Hi ${name}, welcome! Your tenant portal for ${property} is ready. We'll send you a link shortly.`,

  custom: (message) => message,
};

// ─────────────────────────────────────────────
// POST /api/sms/send
// Send an SMS to a prospect
// ─────────────────────────────────────────────
router.post('/send', async (req, res) => {
  try {
    const { prospect_id, template, custom_message, variables = {} } = req.body;

    if (!prospect_id || !template) {
      return res.status(400).json({ error: 'prospect_id and template are required.' });
    }

    // Fetch prospect
    const { data: prospect } = await supabaseAdmin
      .from('prospects')
      .select('*, properties(name)')
      .eq('id', prospect_id)
      .eq('company_id', req.user.company_id)
      .single();

    if (!prospect) return res.status(404).json({ error: 'Prospect not found.' });
    if (!prospect.phone) return res.status(400).json({ error: 'Prospect has no phone number.' });

    // Build message from template
    let message;
    const name = prospect.first_name;
    const property = prospect.properties?.name || 'your property';

    switch (template) {
      case 'viewing_reminder':
        message = TEMPLATES.viewing_reminder(name, property, variables.time || 'scheduled time');
        break;
      case 'portal_nudge':
        const portalLink = `https://leasealead.com/portal/${prospect.portal_token}`;
        message = TEMPLATES.portal_nudge(name).replace('{{portal_link}}', portalLink);
        break;
      case 'lease_reminder':
        message = TEMPLATES.lease_reminder(name, variables.days || 1);
        break;
      case 'welcome':
        message = TEMPLATES.welcome(name, property);
        break;
      case 'custom':
        if (!custom_message) {
          return res.status(400).json({ error: 'custom_message is required for custom template.' });
        }
        message = TEMPLATES.custom(custom_message);
        break;
      default:
        return res.status(400).json({ error: `Unknown template: ${template}` });
    }

    // Send via Twilio
    const twilioMessage = await twilioClient.messages.create({
      body: message,
      from: process.env.TWILIO_PHONE_NUMBER,
      to:   prospect.phone,
    });

    // Log to database
    await supabaseAdmin.from('sms_messages').insert({
      company_id:  req.user.company_id,
      prospect_id: prospect_id,
      sent_by:     req.user.id,
      to_number:   prospect.phone,
      message:     message,
      twilio_sid:  twilioMessage.sid,
      status:      twilioMessage.status,
    });

    // Log activity
    await supabaseAdmin.from('activities').insert({
      company_id:  req.user.company_id,
      prospect_id: prospect_id,
      user_id:     req.user.id,
      type:        'sms_sent',
      description: `SMS reminder sent to ${prospect.first_name} ${prospect.last_name}`,
      metadata:    { template, twilio_sid: twilioMessage.sid },
    });

    res.json({
      message:    'SMS sent successfully.',
      twilio_sid: twilioMessage.sid,
      status:     twilioMessage.status,
    });

  } catch (err) {
    console.error('[sms/send]', err.message);

    if (err.code === 21211) {
      return res.status(400).json({ error: 'Invalid phone number format.' });
    }
    if (err.code === 21608) {
      return res.status(400).json({ error: 'This number cannot receive SMS messages.' });
    }

    res.status(500).json({ error: 'Failed to send SMS — please try again.' });
  }
});

// ─────────────────────────────────────────────
// GET /api/sms/history/:prospect_id
// Get SMS history for a prospect
// ─────────────────────────────────────────────
router.get('/history/:prospect_id', async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('sms_messages')
      .select('*, users!sms_messages_sent_by_fkey(first_name, last_name)')
      .eq('prospect_id', req.params.prospect_id)
      .eq('company_id', req.user.company_id)
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json({ messages: data });

  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch SMS history.' });
  }
});

// ─────────────────────────────────────────────
// POST /api/sms/bulk-reminder
// Send lease reminder to all unsigned prospects
// Managers and owners only
// ─────────────────────────────────────────────
router.post('/bulk-reminder', async (req, res) => {
  try {
    const { days_threshold = 2 } = req.body;

    // Find all prospects with lease out for more than threshold days
    const threshold = new Date();
    threshold.setDate(threshold.getDate() - days_threshold);

    const { data: prospects } = await supabaseAdmin
      .from('prospects')
      .select('*, properties(name)')
      .eq('company_id', req.user.company_id)
      .eq('stage', 'lease_out')
      .not('phone', 'is', null)
      .lt('updated_at', threshold.toISOString());

    if (!prospects || prospects.length === 0) {
      return res.json({ message: 'No prospects need reminders right now.', sent: 0 });
    }

    const results = [];
    for (const prospect of prospects) {
      try {
        const days = Math.floor(
          (Date.now() - new Date(prospect.updated_at).getTime()) / (1000 * 60 * 60 * 24)
        );
        const message = TEMPLATES.lease_reminder(prospect.first_name, days);

        const twilioMsg = await twilioClient.messages.create({
          body: message,
          from: process.env.TWILIO_PHONE_NUMBER,
          to:   prospect.phone,
        });

        await supabaseAdmin.from('sms_messages').insert({
          company_id:  req.user.company_id,
          prospect_id: prospect.id,
          sent_by:     req.user.id,
          to_number:   prospect.phone,
          message,
          twilio_sid:  twilioMsg.sid,
          status:      twilioMsg.status,
        });

        results.push({ id: prospect.id, name: `${prospect.first_name} ${prospect.last_name}`, status: 'sent' });
      } catch (smsErr) {
        results.push({ id: prospect.id, name: `${prospect.first_name} ${prospect.last_name}`, status: 'failed', error: smsErr.message });
      }
    }

    res.json({ message: `Bulk reminders sent.`, sent: results.filter(r => r.status === 'sent').length, results });

  } catch (err) {
    console.error('[sms/bulk]', err.message);
    res.status(500).json({ error: 'Bulk reminder failed.' });
  }
});

module.exports = router;
