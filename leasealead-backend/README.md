# LeaseALead Backend API

Node.js + Express + Supabase backend for the LeaseALead platform.

## Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Set up environment variables
```bash
cp .env.example .env
# Edit .env and fill in all values
```

### 3. Set up Supabase database
- Create a project at supabase.com
- Go to SQL Editor → New Query
- Paste and run the contents of config/schema.sql

### 4. Set up DocuSign
- Create developer account at developers.docusign.com
- Create an app → get Integration Key and User ID
- Generate RSA keypair → save private key to config/docusign_private.key
- Grant consent: https://account-d.docusign.com/oauth/auth?response_type=code&scope=signature%20impersonation&client_id=YOUR_INTEGRATION_KEY&redirect_uri=https://leasealead.com

### 5. Set up Twilio
- Create account at twilio.com
- Get Account SID, Auth Token, and a phone number
- Add to .env

### 6. Set up Stripe
- Create account at stripe.com
- Create Products + Prices for each plan
- Add Price IDs to .env
- Set up webhook endpoint pointing to /webhooks/stripe

### 7. Run the server
```bash
# Development (with auto-reload)
npm run dev

# Production
npm start
```

## API Routes

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| POST | /api/auth/register | Create account | Public |
| POST | /api/auth/login | Login | Public |
| GET  | /api/auth/me | Current user | JWT |
| GET  | /api/prospects | List prospects | JWT |
| POST | /api/prospects | Add prospect | JWT |
| PATCH| /api/prospects/:id | Update prospect | JWT |
| DELETE | /api/prospects/:id | Remove prospect | JWT |
| POST | /api/leases/send | Send via DocuSign | JWT |
| GET  | /api/leases/status/:id | Envelope status | JWT |
| POST | /api/leases/void/:id | Void envelope | JWT |
| POST | /api/sms/send | Send SMS | JWT |
| GET  | /api/sms/history/:id | SMS history | JWT |
| POST | /api/billing/checkout | Stripe checkout | JWT + Owner |
| GET  | /api/billing/portal | Billing portal | JWT + Owner |
| GET  | /api/billing/status | Subscription status | JWT |
| POST | /webhooks/stripe | Stripe events | Stripe signature |
| POST | /webhooks/docusign | DocuSign events | Public |
| GET  | /api/admin/stats | Platform stats | Admin key |
| GET  | /api/admin/companies | All companies | Admin key |
| GET  | /api/admin/waitlist | Waitlist signups | Admin key |

## Deployment (Railway)

1. Push this folder to a GitHub repo
2. Go to railway.app → New Project → Deploy from GitHub
3. Add all environment variables from .env
4. Railway auto-detects Node.js and deploys
5. Get your Railway URL → set as API_URL in the frontend

## Folder Structure

```
leasealead-backend/
├── server.js              ← Entry point
├── package.json
├── .env.example           ← Copy to .env
├── config/
│   ├── supabase.js        ← DB client
│   ├── schema.sql         ← Run in Supabase SQL editor
│   └── docusign_private.key ← Add your DocuSign private key here
├── middleware/
│   └── auth.js            ← JWT verification
├── routes/
│   ├── auth.js            ← Register, login
│   ├── prospects.js       ← Pipeline management
│   ├── documents.js       ← File uploads
│   ├── leases.js          ← DocuSign integration
│   ├── sms.js             ← Twilio integration
│   ├── billing.js         ← Stripe integration
│   ├── admin.js           ← Admin dashboard API
│   └── webhooks.js        ← Stripe + DocuSign webhooks
└── uploads/               ← Temp file storage (use Supabase Storage in production)
```
