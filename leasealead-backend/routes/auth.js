// routes/auth.js
const express  = require('express');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { supabaseAdmin } = require('../config/supabase');
const { requireAuth }   = require('../middleware/auth');

const router = express.Router();

// ── Helper: generate JWT ──
function generateToken(user) {
  return jwt.sign(
    {
      id:         user.id,
      email:      user.email,
      company_id: user.company_id,
      role:       user.role,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
  );
}

// ─────────────────────────────────────────────
// POST /api/auth/register
// Creates company + owner user account
// ─────────────────────────────────────────────
router.post('/register', async (req, res) => {
  try {
    const { first_name, last_name, email, password, company_name } = req.body;

    if (!first_name || !last_name || !email || !password || !company_name) {
      return res.status(400).json({ error: 'All fields are required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    // Check email not already registered
    const { data: existing } = await supabaseAdmin
      .from('users')
      .select('id')
      .eq('email', email.toLowerCase())
      .single();

    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    // Hash password
    const password_hash = await bcrypt.hash(password, 12);

    // Create company first
    const { data: company, error: companyError } = await supabaseAdmin
      .from('companies')
      .insert({
        name:  company_name,
        email: email.toLowerCase(),
        plan:  'trial',
      })
      .select()
      .single();

    if (companyError) throw companyError;

    // Create owner user
    const { data: user, error: userError } = await supabaseAdmin
      .from('users')
      .insert({
        company_id:    company.id,
        email:         email.toLowerCase(),
        password_hash,
        first_name,
        last_name,
        role:          'owner',
      })
      .select()
      .single();

    if (userError) throw userError;

    const token = generateToken(user);

    res.status(201).json({
      message: 'Account created successfully.',
      token,
      user: {
        id:         user.id,
        email:      user.email,
        first_name: user.first_name,
        last_name:  user.last_name,
        role:       user.role,
        company:    { id: company.id, name: company.name, plan: company.plan },
      },
    });

  } catch (err) {
    console.error('[register]', err.message);
    res.status(500).json({ error: 'Registration failed — please try again.' });
  }
});

// ─────────────────────────────────────────────
// POST /api/auth/login
// ─────────────────────────────────────────────
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    // Find user
    const { data: user, error } = await supabaseAdmin
      .from('users')
      .select('*, companies(id, name, plan, trial_ends_at, subscription_status)')
      .eq('email', email.toLowerCase())
      .single();

    if (error || !user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (!user.is_active) {
      return res.status(403).json({ error: 'This account has been deactivated.' });
    }

    // Verify password
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    // Update last login
    await supabaseAdmin
      .from('users')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', user.id);

    const token = generateToken(user);

    res.json({
      token,
      user: {
        id:         user.id,
        email:      user.email,
        first_name: user.first_name,
        last_name:  user.last_name,
        role:       user.role,
        company:    user.companies,
      },
    });

  } catch (err) {
    console.error('[login]', err.message);
    res.status(500).json({ error: 'Login failed — please try again.' });
  }
});

// ─────────────────────────────────────────────
// GET /api/auth/me
// Returns current user info from token
// ─────────────────────────────────────────────
router.get('/me', requireAuth, async (req, res) => {
  try {
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('*, companies(id, name, plan, trial_ends_at, subscription_status)')
      .eq('id', req.user.id)
      .single();

    if (!user) return res.status(404).json({ error: 'User not found.' });

    res.json({
      id:         user.id,
      email:      user.email,
      first_name: user.first_name,
      last_name:  user.last_name,
      role:       user.role,
      company:    user.companies,
    });

  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch user.' });
  }
});

// ─────────────────────────────────────────────
// POST /api/auth/change-password
// ─────────────────────────────────────────────
router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const { current_password, new_password } = req.body;

    if (!current_password || !new_password) {
      return res.status(400).json({ error: 'Both passwords are required.' });
    }
    if (new_password.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }

    const { data: user } = await supabaseAdmin
      .from('users').select('password_hash').eq('id', req.user.id).single();

    const valid = await bcrypt.compare(current_password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const password_hash = await bcrypt.hash(new_password, 12);
    await supabaseAdmin.from('users').update({ password_hash }).eq('id', req.user.id);

    res.json({ message: 'Password updated successfully.' });

  } catch (err) {
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

module.exports = router;
