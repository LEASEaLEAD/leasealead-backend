// routes/admin.js
// Internal admin API — powers the admin dashboard
// Protected by ADMIN_API_KEY header
const express = require('express');
const { supabaseAdmin } = require('../config/supabase');
const { requireAdmin }  = require('../middleware/auth');

const router = express.Router();
router.use(requireAdmin);

// GET /api/admin/stats — dashboard overview numbers
router.get('/stats', async (req, res) => {
  try {
    const [companies, users, prospects, waitlist] = await Promise.all([
      supabaseAdmin.from('companies').select('id, plan, subscription_status', { count: 'exact' }),
      supabaseAdmin.from('users').select('id', { count: 'exact' }),
      supabaseAdmin.from('prospects').select('id, stage', { count: 'exact' }),
      supabaseAdmin.from('waitlist').select('id', { count: 'exact' }),
    ]);

    const planCounts = { trial: 0, starter: 0, growth: 0, enterprise: 0 };
    (companies.data || []).forEach(c => { if (planCounts[c.plan] !== undefined) planCounts[c.plan]++; });

    res.json({
      companies:  companies.count,
      users:      users.count,
      prospects:  prospects.count,
      waitlist:   waitlist.count,
      plans:      planCounts,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch stats.' });
  }
});

// GET /api/admin/companies — all companies
router.get('/companies', async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('companies')
      .select('*, users(id, first_name, last_name, role, last_login_at)')
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json({ companies: data });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch companies.' });
  }
});

// GET /api/admin/waitlist — waitlist signups
router.get('/waitlist', async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('waitlist')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json({ waitlist: data });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch waitlist.' });
  }
});

// PATCH /api/admin/companies/:id/plan — change a company's plan
router.patch('/companies/:id/plan', async (req, res) => {
  try {
    const { plan } = req.body;
    const validPlans = ['trial', 'starter', 'growth', 'enterprise'];
    if (!validPlans.includes(plan)) {
      return res.status(400).json({ error: 'Invalid plan.' });
    }

    const { data, error } = await supabaseAdmin
      .from('companies')
      .update({ plan })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ company: data, message: `Plan updated to ${plan}.` });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update plan.' });
  }
});

// POST /api/admin/waitlist/:id/invite — invite a waitlist member
router.post('/waitlist/:id/invite', async (req, res) => {
  try {
    await supabaseAdmin
      .from('waitlist')
      .update({ status: 'invited' })
      .eq('id', req.params.id);

    res.json({ message: 'Invite sent.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send invite.' });
  }
});

module.exports = router;
