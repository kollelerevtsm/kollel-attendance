-- Workers (e.g. cleaning): clock in and out on the fingerprint scanner, paid by the hour, own payroll.

create table if not exists workers (
  id          uuid primary key default gen_random_uuid(),
  first_name  text not null,
  last_name   text not null,
  phone       text,
  email       text,
  job         text not null default 'Cleaning',
  pin         text not null unique check (pin ~ '^[1-9][0-9]{2,11}$'), -- his employee ID on the scanner
  active      boolean not null default true,
  start_date  date not null default current_date,
  notes       text,
  created_at  timestamptz not null default now()
);

-- Hourly rate, with history: a new rate applies from its date on, so past hours keep the rate they were worked at.
create table if not exists worker_rates (
  worker_id      uuid not null references workers on delete cascade,
  effective_from date not null,
  hourly_rate    numeric(8,2) not null check (hourly_rate >= 0),
  primary key (worker_id, effective_from)
);

-- What was paid: by check or cash.
create table if not exists worker_payments (
  id            uuid primary key default gen_random_uuid(),
  worker_id     uuid not null references workers on delete cascade,
  paid_on       date not null,
  amount        numeric(10,2) not null check (amount > 0),
  method        text not null check (method in ('check', 'cash')),
  check_number  text,
  period_start  date,
  period_end    date,
  hours         numeric(8,2),
  note          text,
  created_by    uuid references auth.users,
  created_at    timestamptz not null default now(),
  check (method = 'cash' or check_number is not null)
);
create index if not exists worker_payments_worker_idx on worker_payments (worker_id, paid_on);

alter table scans add column if not exists worker_id uuid references workers on delete set null;
create index if not exists scans_worker_idx on scans (worker_id, scanned_at);

alter table settings add column if not exists worker_pay_period text not null default 'weekly'
  check (worker_pay_period in ('weekly', 'biweekly', 'monthly'));

alter table workers         enable row level security;
alter table worker_rates    enable row level security;
alter table worker_payments enable row level security;

drop policy if exists workers_read on workers;
drop policy if exists workers_write on workers;
drop policy if exists worker_rates_read on worker_rates;
drop policy if exists worker_rates_write on worker_rates;
drop policy if exists worker_payments_read on worker_payments;
drop policy if exists worker_payments_write on worker_payments;

create policy workers_read  on workers for select using (is_staff());
create policy workers_write on workers for all
  using (current_app_role() in ('admin', 'payroll')) with check (current_app_role() in ('admin', 'payroll'));
create policy worker_rates_read  on worker_rates for select using (is_staff());
create policy worker_rates_write on worker_rates for all
  using (current_app_role() in ('admin', 'payroll')) with check (current_app_role() in ('admin', 'payroll'));
create policy worker_payments_read  on worker_payments for select using (is_staff());
create policy worker_payments_write on worker_payments for all
  using (current_app_role() in ('admin', 'payroll')) with check (current_app_role() in ('admin', 'payroll'));

-- Scans already saved with a worker's ID (before he was added) are linked to him.
create or replace function link_worker_scans() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update scans set worker_id = new.id where worker_id is null and student_id is null and ltrim(user_pin, '0') = new.pin;
  return new;
end $$;
drop trigger if exists workers_link_scans on workers;
create trigger workers_link_scans after insert or update of pin on workers for each row execute function link_worker_scans();
