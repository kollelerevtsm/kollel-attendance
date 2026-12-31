-- Printed tick sheets: each printed page has a QR code with its id, and remembers which night is on which row.
-- When a photo of the sheet is read, ticked nights are paid as a full night.
create table if not exists tick_sheets (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references students on delete cascade,
  period      text not null,
  page        int  not null default 1,
  rows        jsonb not null,           -- [{ "night": "2026-12-14", "box": true }, ...] in row order
  rows_key    text not null,            -- same print again → same sheet
  created_at  timestamptz not null default now(),
  scanned_at  timestamptz,
  scanned_by  uuid references auth.users,
  ticked      date[] not null default '{}',
  unique (student_id, period, page, rows_key)
);
alter table tick_sheets enable row level security;
drop policy if exists tick_sheets_staff on tick_sheets;
create policy tick_sheets_staff on tick_sheets for all using (is_staff()) with check (is_staff());
