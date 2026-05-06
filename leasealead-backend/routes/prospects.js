// routes/prospects.js
const express = require('express');
const { supabaseAdmin } = require('../config/supabase');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth); // All prospect routes require login

// ─────────────────────────────────────────────
// GET /api/prospects
// Get all prospects for the company
// ─────────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { stage, property_id, agent_id, search } = req.query;

    let query = supabaseAdmin
      .from('prospects')
      .select(`
        *,
        properties(id, name),
        users!prospects_agent_id_fkey(id, first_name, last_name)
      `)
      .eq('company_id', req.user.company_id)
      .order('created_at', { ascending: false });

    if (stage)       query = query.eq('stage', stage);
    if (property_id) query = query.eq('property_id', property_id);
    if (agent_id)    query = query.eq('agent_id', agent_id);
    if (search) {
      query = query.or(
        `first_name.ilike.%${search}%,last_name.ilike.%${search}%,email.ilike.%${search}%`
      );
    }

    const { data, error } = await query;
    if (error) throw error;

    res.json({ prospects: data });

  } catch (err) {
    console.error('[prospects GET]', err.message);
    res.status(500).json({ error: 'Failed to fetch prospects.' });
  }
});

// ─────────────────────────────────────────────
// POST /api/prospects
// Add a new prospect to the pipeline
// ─────────────────────────────────────────────
router.post('/', async (req, res) => {
  try {
    const {
      first_name, last_name, email, phone,
      property_id, agent_id, unit, rent_amount,
      source, move_in_date, notes,
    } = req.body;

    if (!first_name || !last_name) {
      return res.status(400).json({ error: 'First and last name are required.' });
    }

    const { data, error } = await supabaseAdmin
      .from('prospects')
      .insert({
        company_id: req.user.company_id,
        property_id: property_id || null,
        agent_id:    agent_id || req.user.id,
        first_name,
        last_name,
        email:       email || null,
        phone:       phone || null,
        unit:        unit  || null,
        rent_amount: rent_amount || null,
        source:      source || 'manual',
        move_in_date: move_in_date || null,
        notes:       notes || null,
        stage:       'new',
      })
      .select()
      .single();

    if (error) throw error;

    // Log activity
    await supabaseAdmin.from('activities').insert({
      company_id:  req.user.company_id,
      prospect_id: data.id,
      user_id:     req.user.id,
      type:        'prospect_added',
      description: `${first_name} ${last_name} added to pipeline`,
      metadata:    { source, unit },
    });

    res.status(201).json({ prospect: data });

  } catch (err) {
    console.error('[prospects POST]', err.message);
    res.status(500).json({ error: 'Failed to add prospect.' });
  }
});

// ─────────────────────────────────────────────
// GET /api/prospects/:id
// ─────────────────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('prospects')
      .select(`
        *,
        properties(id, name, address),
        users!prospects_agent_id_fkey(id, first_name, last_name, email),
        documents(*),
        activities(*, users(first_name, last_name))
      `)
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id)
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Prospect not found.' });
    }

    res.json({ prospect: data });

  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch prospect.' });
  }
});

// ─────────────────────────────────────────────
// PATCH /api/prospects/:id
// Update prospect (stage change, notes, etc.)
// ─────────────────────────────────────────────
router.patch('/:id', async (req, res) => {
  try {
    const allowed = [
      'first_name','last_name','email','phone','unit',
      'rent_amount','stage','notes','agent_id','property_id','move_in_date',
    ];

    const updates = {};
    allowed.forEach(field => {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    });

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update.' });
    }

    // Verify prospect belongs to this company
    const { data: existing } = await supabaseAdmin
      .from('prospects')
      .select('id, stage, first_name, last_name')
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id)
      .single();

    if (!existing) return res.status(404).json({ error: 'Prospect not found.' });

    const { data, error } = await supabaseAdmin
      .from('prospects')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;

    // Log stage changes
    if (updates.stage && updates.stage !== existing.stage) {
      await supabaseAdmin.from('activities').insert({
        company_id:  req.user.company_id,
        prospect_id: req.params.id,
        user_id:     req.user.id,
        type:        'stage_changed',
        description: `${existing.first_name} ${existing.last_name} moved to ${updates.stage}`,
        metadata:    { from: existing.stage, to: updates.stage },
      });
    }

    res.json({ prospect: data });

  } catch (err) {
    console.error('[prospects PATCH]', err.message);
    res.status(500).json({ error: 'Failed to update prospect.' });
  }
});

// ─────────────────────────────────────────────
// DELETE /api/prospects/:id
// Managers and owners only
// ─────────────────────────────────────────────
router.delete('/:id', requireRole('owner', 'manager'), async (req, res) => {
  try {
    const { error } = await supabaseAdmin
      .from('prospects')
      .delete()
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id);

    if (error) throw error;
    res.json({ message: 'Prospect removed.' });

  } catch (err) {
    res.status(500).json({ error: 'Failed to delete prospect.' });
  }
});

// ─────────────────────────────────────────────
// GET /api/prospects/:id/portal
// Tenant-facing portal data (no auth required — uses portal_token)
// ─────────────────────────────────────────────
router.get('/:token/portal', async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('prospects')
      .select('id, first_name, last_name, unit, rent_amount, stage, properties(name)')
      .eq('portal_token', req.params.token)
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Portal link is invalid or has expired.' });
    }

    // Mark portal as opened
    await supabaseAdmin
      .from('prospects')
      .update({ portal_opened_at: new Date().toISOString() })
      .eq('portal_token', req.params.token);

    res.json({ prospect: data });

  } catch (err) {
    res.status(500).json({ error: 'Failed to load portal.' });
  }
});

module.exports = router;
