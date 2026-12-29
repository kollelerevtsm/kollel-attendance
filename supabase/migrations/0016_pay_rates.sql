-- Rates by date: from each date on, a regular night pays base_rate and a night after the test pays test_rate.
-- Nights before the first date use the rates in Settings.
create table if not exists pay_rates (
  effective_from date primary key,
  base_rate      numeric(8,2) not null check (base_rate >= 0),
  test_rate      numeric(8,2) not null check (test_rate >= 0),
  created_by     uuid references auth.users,
  created_at     timestamptz not null default now()
);
alter table pay_rates enable row level security;
drop policy if exists pay_rates_read on pay_rates;
drop policy if exists pay_rates_write on pay_rates;
create policy pay_rates_read on pay_rates for select using (auth.uid() is not null);
create policy pay_rates_write on pay_rates for all
  using (current_app_role() in ('admin', 'principal')) with check (current_app_role() in ('admin', 'principal'));
