-- A test now pays for the nights before it (from the night after the previous test through the test night).
-- Test takers are paid on the test night without clocking in, and test-finger scans count for a week.
update settings set test_night_attendance = false, test_claim_days = greatest(coalesce(test_claim_days, 0), 7) where id = 1;

-- A test ticked after its nights were approved or paid: the difference is paid once, as a top-up, on a later payroll.
create table if not exists test_topups (
  student_id    uuid not null references students on delete cascade,
  night         date not null,
  amount        numeric(8,2) not null,
  pay_period_id uuid not null references pay_periods on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (student_id, night)
);
alter table payments add column if not exists topup_amount numeric(10,2) not null default 0;
alter table payments add column if not exists topup_nights int not null default 0;

alter table test_topups enable row level security;
drop policy if exists test_topups_read on test_topups;
drop policy if exists test_topups_write on test_topups;
create policy test_topups_read on test_topups for select using (is_staff());
create policy test_topups_write on test_topups for all
  using (current_app_role() in ('admin', 'payroll')) with check (current_app_role() in ('admin', 'payroll'));

-- Top-ups only for nights from the day this change is made on, so periods paid under the old rule aren't paid again.
alter table settings add column if not exists topups_from date default (now() at time zone 'America/New_York')::date;
