// routes/documents.js
const express = require('express');
const multer  = require('multer');
const path    = require('path');
const { supabaseAdmin } = require('../config/supabase');
const { requireAuth }   = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// ── File upload config ──
const upload = multer({
  dest: './uploads/temp/',
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB max
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('File type not allowed. Use PDF, DOC, DOCX, or images.'));
  },
});

// GET /api/documents — list all documents for company
router.get('/', async (req, res) => {
  try {
    const { prospect_id, type, status } = req.query;
    let query = supabaseAdmin
      .from('documents')
      .select('*, prospects(first_name, last_name)')
      .eq('company_id', req.user.company_id)
      .order('created_at', { ascending: false });

    if (prospect_id) query = query.eq('prospect_id', prospect_id);
    if (type)        query = query.eq('type', type);
    if (status)      query = query.eq('status', status);

    const { data, error } = await query;
    if (error) throw error;
    res.json({ documents: data });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch documents.' });
  }
});

// POST /api/documents/upload — upload a document
router.post('/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });

    const { prospect_id, type = 'other' } = req.body;
    const storagePath = `companies/${req.user.company_id}/${Date.now()}_${req.file.originalname}`;

    // In production: upload to Supabase Storage here
    // const { data: storageData } = await supabaseAdmin.storage
    //   .from('documents').upload(storagePath, fileBuffer);

    const { data, error } = await supabaseAdmin
      .from('documents')
      .insert({
        company_id:   req.user.company_id,
        prospect_id:  prospect_id || null,
        uploaded_by:  req.user.id,
        name:         req.file.originalname,
        type,
        storage_path: storagePath,
        file_size:    req.file.size,
        status:       'uploaded',
      })
      .select()
      .single();

    if (error) throw error;
    res.status(201).json({ document: data });
  } catch (err) {
    console.error('[documents/upload]', err.message);
    res.status(500).json({ error: err.message || 'Upload failed.' });
  }
});

// DELETE /api/documents/:id
router.delete('/:id', async (req, res) => {
  try {
    const { error } = await supabaseAdmin
      .from('documents')
      .delete()
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id);

    if (error) throw error;
    res.json({ message: 'Document deleted.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete document.' });
  }
});

module.exports = router;
