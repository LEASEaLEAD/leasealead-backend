-- ─────────────────────────────────────────────
-- LeaseALead — Supabase Database Schema
-- Run this in: Supabase → SQL Editor → New query
-- ─────────────────────────────────────────────

-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- ── COMPANIES (one per LeaseALead customer account) ──
create table companies (
  id              uuid default uuid_generate_v4() primary key,
  name            text not null,
  email           text not null unique,
  plan            text not null default 'trial'
                  check (plan in ('trial','starter','growth','enterprise')),
  trial_ends_at   timestamptz default (now() + interval '7 days'),
  stripe_customer_id text,
  stripe_subscription_id text,
  subscription_status text default 'trialing',
  created_at      timestamptz default now(),
  updated_at      timestamptz default now()
);

-- ── USERS (agents and managers within a company) ──
create table users (
  id              uuid default uuid_generate_v4() primary key,
  company_id      uuid references companies(id) on delete cascade,
  email           text not null unique,
  password_hash   text not null,
  first_name      text not null,
  last_name       text not null,
  role            text not null default 'agent'
                  check (role in ('owner','manager','agent')),
  is_active       boolean default true,
  last_login_at   timestamptz,
  created_at      timestamptz default now()
);

-- ── PROPERTIES (managed by a company) ──
create table properties (
  id              uuid default uuid_generate_v4() primary key,
  company_id      uuid references companies(id) on delete cascade,
  name            text not null,
  address         text,
  city            text,
  state           text,
  zip             text,
  total_units     integer default 0,
  is_active       boolean default true,
  created_at      timestamptz default now()
);

-- ── PROSPECTS (leasing pipeline) ──
create table prospects (
  id              uuid default uuid_generate_v4() primary key,
  company_id      uuid references companies(id) on delete cascade,
  property_id     uuid references properties(id) on delete set null,
  agent_id        uuid references users(id) on delete set null,
  first_name      text not null,
  last_name       text not null,
  email           text,
  phone           text,
  unit            text,
  rent_amount     numeric(10,2),
  stage           text not null default 'new'
                  check (stage in ('new','viewing','applied','lease_out','closed','lost')),
  source          text,
  notes           text,
  move_in_date    date,
  portal_token    uuid default uuid_generate_v4(),
  portal_opened_at timestamptz,
  portal_completed_at timestamptz,
  created_at      timestamptz default now(),
  updated_at      timestamptz default now()
);

-- ── DOCUMENTS ──
create table documents (
  id              uuid default uuid_generate_v4() primary key,
  company_id      uuid references companies(id) on delete cascade,
  prospect_id     uuid references prospects(id) on delete cascade,
  uploaded_by     uuid references users(id) on delete set null,
  name            text not null,
  type            text not null
                  check (type in ('lease','id','payslip','bank','application','template','other')),
  storage_path    text,
  file_size       integer,
  status          text default 'uploaded'
                  check (status in ('uploaded','pending_signature','signed','rejected')),
  docusign_envelope_id text,
  docusign_status text,
  signed_at       timestamptz,
  created_at      timestamptz default now()
);

-- ── PROSPECT ACTIVITIES (timeline/audit log) ──
create table activities (
  id              uuid default uuid_generate_v4() primary key,
  company_id      uuid references companies(id) on delete cascade,
  prospect_id     uuid references prospects(id) on delete cascade,
  user_id         uuid references users(id) on delete set null,
  type            text not null,
  description     text not null,
  metadata        jsonb,
  created_at      timestamptz default now()
);

-- ── SMS MESSAGES (Twilio log) ──
create table sms_messages (
  id              uuid default uuid_generate_v4() primary key,
  company_id      uuid references companies(id) on delete cascade,
  prospect_id     uuid references prospects(id) on delete cascade,
  sent_by         uuid references users(id) on delete set null,
  to_number       text not null,
  message         text not null,
  twilio_sid      text,
  status          text default 'sent',
  created_at      timestamptz default now()
);

-- ── WAITLIST (from marketing site) ──
create table waitlist (
  id              uuid default uuid_generate_v4() primary key,
  first_name      text not null,
  last_name       text not null,
  email           text not null unique,
  company         text,
  properties      text,
  team_size       text,
  source          text default 'leasealead.com',
  status          text default 'waiting'
                  check (status in ('waiting','invited','converted')),
  created_at      timestamptz default now()
);

-- ── INDEXES for performance ──
create index idx_prospects_company    on prospects(company_id);
create index idx_prospects_stage      on prospects(stage);
create index idx_prospects_property   on prospects(property_id);
create index idx_prospects_agent      on prospects(agent_id);
create index idx_documents_prospect   on documents(prospect_id);
create index idx_activities_prospect  on activities(prospect_id);
create index idx_users_company        on users(company_id);
create index idx_properties_company   on properties(company_id);

-- ── ROW LEVEL SECURITY ──
-- Users can only see data belonging to their company

alter table companies  enable row level security;
alter table users      enable row level security;
alter table properties enable row level security;
alter table prospects  enable row level security;
alter table documents  enable row level security;
alter table activities enable row level security;
alter table sms_messages enable row level security;

-- ── AUTO-UPDATE updated_at timestamps ──
create or replace function update_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create trigger set_updated_at_companies
  before update on companies
  for each row execute function update_updated_at();

create trigger set_updated_at_prospects
  before update on prospects
  for each row execute function update_updated_at();
