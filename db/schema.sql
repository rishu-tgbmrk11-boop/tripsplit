-- TripSplit schema. Idempotent: safe to run on every deploy (npm run db:migrate).
-- Money is stored as integer minor units (paise). Times are timestamptz (UTC instants).

create table if not exists trips (
  id            text primary key,
  name          text not null,
  start_date    date not null,
  end_date      date not null,
  currency      text not null default 'INR',
  timezone      text not null default 'Asia/Kolkata',
  invite_code   text not null unique,
  status        text not null default 'active' check (status in ('active', 'closed')),
  closed_at     timestamptz,
  is_demo       boolean not null default false,
  budget_paise  bigint check (budget_paise is null or budget_paise > 0),
  rev           bigint not null default 1,          -- bumped by every change; clients poll it
  version       int not null default 1,             -- optimistic concurrency for trip settings
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists members (
  id          text primary key,
  trip_id     text not null references trips(id) on delete cascade,
  name        text not null,
  role        text not null default 'member' check (role in ('admin', 'member')),
  upi_id      text,
  joined_at   timestamptz,                          -- null = on the trip from the start (founding member)
  left_at     timestamptz,
  claimed     boolean not null default false,       -- false = added by an admin, nobody has claimed it yet
  sort_order  int not null,
  version     int not null default 1,
  created_at  timestamptz not null default now(),
  check (left_at is null or joined_at is null or left_at > joined_at)
);
create index if not exists members_trip_idx on members (trip_id);

-- One row per signed-in device. Only a SHA-256 hash of the token is stored.
create table if not exists sessions (
  token_hash   text primary key,
  member_id    text not null references members(id) on delete cascade,
  trip_id      text not null references trips(id) on delete cascade,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz
);
create index if not exists sessions_member_idx on sessions (member_id);

create table if not exists stops (
  id            text primary key,
  trip_id       text not null references trips(id) on delete cascade,
  name          text not null,
  position      text collate "C" not null,          -- fractional index: order = sort by position
  lat           double precision,
  lon           double precision,
  place_detail  text,
  arrive_at     timestamptz,
  depart_at     timestamptz,
  notes         text,
  version       int not null default 1,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    text,
  deleted_at    timestamptz
);
create index if not exists stops_trip_idx on stops (trip_id);

-- Travel mode for the journey between two stops, keyed by the pair, so inserting a stop in the
-- middle creates two new journeys and removing it brings the old one back.
create table if not exists legs (
  trip_id       text not null references trips(id) on delete cascade,
  from_stop_id  text not null,
  to_stop_id    text not null,
  mode          text not null,
  notes         text,
  version       int not null default 1,
  updated_at    timestamptz not null default now(),
  updated_by    text,
  primary key (from_stop_id, to_stop_id)
);
create index if not exists legs_trip_idx on legs (trip_id);

create table if not exists expenses (
  id                text primary key,
  trip_id           text not null references trips(id) on delete cascade,
  title             text not null,
  amount_paise      bigint not null check (amount_paise > 0),
  category          text not null,
  occurred_at       timestamptz not null,
  paid_by           text not null references members(id),
  split_type        text not null check (split_type in ('equal', 'exact', 'shares')),
  participant_mode  text not null default 'all' check (participant_mode in ('all', 'some')),
  participants      jsonb not null default '[]',
  exact_shares      jsonb,
  share_weights     jsonb,
  include_override  jsonb not null default '[]',
  is_planned        boolean not null default false,  -- fixed cost entered up front (hotel, tickets...)
  stop_id           text,
  notes             text,
  created_by        text,
  updated_by        text,
  version           int not null default 1,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz
);
create index if not exists expenses_trip_idx on expenses (trip_id);
-- Paid in another currency: the amount as paid (hundredths) and the rate the payer confirmed
-- (trip-currency units per 1 unit, x 1,000,000). amount_paise is the converted amount, and it is
-- the only amount the splits and balances use.
alter table expenses add column if not exists orig_amount bigint check (orig_amount > 0);
alter table expenses add column if not exists orig_currency text;
alter table expenses add column if not exists fx_rate_micro bigint check (fx_rate_micro > 0);

-- Settle-up payments between members ("Riya paid Aman ₹1,700").
create table if not exists transfers (
  id            text primary key,
  trip_id       text not null references trips(id) on delete cascade,
  from_member   text not null references members(id),
  to_member     text not null references members(id),
  amount_paise  bigint not null check (amount_paise > 0),
  occurred_at   timestamptz not null default now(),
  method        text not null default 'upi',
  note          text,
  created_by    text,
  created_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  check (from_member <> to_member)
);
create index if not exists transfers_trip_idx on transfers (trip_id);

create table if not exists activity (
  id          bigserial primary key,
  trip_id     text not null references trips(id) on delete cascade,
  member_id   text,
  kind        text not null,
  message     text not null,
  created_at  timestamptz not null default now()
);
create index if not exists activity_trip_idx on activity (trip_id, id desc);

-- Cache for the AI / curated stop guide, keyed by normalised place name.
create table if not exists guides (
  place_key   text primary key,
  data        jsonb not null,
  source      text not null,
  created_at  timestamptz not null default now()
);
