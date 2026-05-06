// routes/leases.js
// DocuSign envelope creation and status tracking
const express  = require('express');
const fs       = require('fs');
const path     = require('path');
const docusign = require('docusign-esign');
const { supabaseAdmin } = require('../config/supabase');
const { requireAuth }   = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// ── Authenticate with DocuSign using JWT Grant ──
async function getDocuSignClient() {
  const apiClient = new docusign.ApiClient();
  apiClient.setBasePath(process.env.DOCUSIGN_BASE_URL);

  const privateKey = fs.readFileSync(
    path.resolve(process.env.DOCUSIGN_PRIVATE_KEY_PATH)
  );

  const results = await apiClient.requestJWTUserToken(
    process.env.DOCUSIGN_INTEGRATION_KEY,
    process.env.DOCUSIGN_USER_ID,
    ['signature', 'impersonation'],
    privateKey,
    3600
  );

  apiClient.addDefaultHeader('Authorization', `Bearer ${results.body.access_token}`);
  return apiClient;
}

// ─────────────────────────────────────────────
// POST /api/leases/send
// Send a lease for signature via DocuSign
// ─────────────────────────────────────────────
router.post('/send', async (req, res) => {
  try {
    const { prospect_id, document_id, lease_start, lease_end, rent_amount } = req.body;

    if (!prospect_id || !document_id) {
      return res.status(400).json({ error: 'prospect_id and document_id are required.' });
    }

    // Fetch prospect and document
    const { data: prospect } = await supabaseAdmin
      .from('prospects')
      .select('*, properties(name)')
      .eq('id', prospect_id)
      .eq('company_id', req.user.company_id)
      .single();

    if (!prospect) return res.status(404).json({ error: 'Prospect not found.' });
    if (!prospect.email) return res.status(400).json({ error: 'Prospect has no email address.' });

    const { data: document } = await supabaseAdmin
      .from('documents')
      .select('*')
      .eq('id', document_id)
      .eq('company_id', req.user.company_id)
      .single();

    if (!document) return res.status(404).json({ error: 'Document not found.' });

    // Read the document file from storage
    // In production this comes from Supabase Storage
    // For now we use a placeholder PDF path
    const docPath = path.resolve('./uploads/', document.storage_path);
    const docBytes = fs.readFileSync(docPath);
    const docBase64 = docBytes.toString('base64');

    // ── Build DocuSign envelope ──
    const apiClient  = await getDocuSignClient();
    const envelopesApi = new docusign.EnvelopesApi(apiClient);

    const envelope = {
      emailSubject: `Please sign your lease — ${prospect.properties?.name || 'LeaseALead'}`,
      documents: [{
        documentBase64: docBase64,
        name:           document.name,
        fileExtension:  'pdf',
        documentId:     '1',
      }],
      recipients: {
        signers: [{
          email:         prospect.email,
          name:          `${prospect.first_name} ${prospect.last_name}`,
          recipientId:   '1',
          routingOrder:  '1',
          tabs: {
            signHereTabs: [{
              documentId:  '1',
              pageNumber:  '1',
              xPosition:   '200',
              yPosition:   '600',
            }],
            dateSignedTabs: [{
              documentId: '1',
              pageNumber:  '1',
              xPosition:   '400',
              yPosition:   '600',
            }],
          },
        }],
      },
      status: 'sent', // 'created' = draft, 'sent' = immediately sends email
    };

    const result = await envelopesApi.createEnvelope(
      process.env.DOCUSIGN_ACCOUNT_ID,
      { envelopeDefinition: envelope }
    );

    // ── Update document record with envelope ID ──
    await supabaseAdmin
      .from('documents')
      .update({
        docusign_envelope_id: result.envelopeId,
        docusign_status:      'sent',
        status:               'pending_signature',
      })
      .eq('id', document_id);

    // ── Move prospect to lease_out stage ──
    await supabaseAdmin
      .from('prospects')
      .update({ stage: 'lease_out' })
      .eq('id', prospect_id);

    // ── Log activity ──
    await supabaseAdmin.from('activities').insert({
      company_id:  req.user.company_id,
      prospect_id: prospect_id,
      user_id:     req.user.id,
      type:        'lease_sent',
      description: `Lease sent via DocuSign to ${prospect.first_name} ${prospect.last_name}`,
      metadata:    { envelope_id: result.envelopeId },
    });

    res.json({
      message:     'Lease sent for signature.',
      envelope_id: result.envelopeId,
    });

  } catch (err) {
    console.error('[leases/send]', err.message);
    res.status(500).json({ error: 'Failed to send lease — please try again.' });
  }
});

// ─────────────────────────────────────────────
// GET /api/leases/status/:envelope_id
// Check signing status of an envelope
// ─────────────────────────────────────────────
router.get('/status/:envelope_id', async (req, res) => {
  try {
    const apiClient    = await getDocuSignClient();
    const envelopesApi = new docusign.EnvelopesApi(apiClient);

    const envelope = await envelopesApi.getEnvelope(
      process.env.DOCUSIGN_ACCOUNT_ID,
      req.params.envelope_id
    );

    res.json({
      envelope_id: envelope.envelopeId,
      status:      envelope.status, // 'sent','delivered','completed','declined','voided'
      sent_at:     envelope.sentDateTime,
      completed_at: envelope.completedDateTime,
    });

  } catch (err) {
    console.error('[leases/status]', err.message);
    res.status(500).json({ error: 'Failed to check envelope status.' });
  }
});

// ─────────────────────────────────────────────
// POST /api/leases/void/:envelope_id
// Void (cancel) a sent envelope
// ─────────────────────────────────────────────
router.post('/void/:envelope_id', async (req, res) => {
  try {
    const apiClient    = await getDocuSignClient();
    const envelopesApi = new docusign.EnvelopesApi(apiClient);

    await envelopesApi.update(
      process.env.DOCUSIGN_ACCOUNT_ID,
      req.params.envelope_id,
      {
        envelope: {
          status:       'voided',
          voidedReason: req.body.reason || 'Voided by leasing agent',
        },
      }
    );

    // Update document status
    await supabaseAdmin
      .from('documents')
      .update({ docusign_status: 'voided', status: 'rejected' })
      .eq('docusign_envelope_id', req.params.envelope_id);

    res.json({ message: 'Envelope voided successfully.' });

  } catch (err) {
    console.error('[leases/void]', err.message);
    res.status(500).json({ error: 'Failed to void envelope.' });
  }
});

module.exports = router;
