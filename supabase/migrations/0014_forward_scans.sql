-- Scans that belong to neither a student nor a kollel worker (e.g. the shul's cleaner, who is paid
-- through the bookkeeping system) are forwarded there. forwarded_at records when it accepted them.
alter table scans add column if not exists forwarded_at timestamptz;
create index if not exists scans_to_forward_idx on scans (scanned_at)
  where student_id is null and worker_id is null and forwarded_at is null;
