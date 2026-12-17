-- A student counts as enrolled once the scanner has sent a scan with his ID; the same for his test finger.
alter table students add column if not exists test_finger_enrolled boolean not null default false;

create or replace function mark_fingerprint_enrolled() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.student_id is not null and new.source <> 'manual' then
    update students s
       set test_finger_enrolled = s.test_finger_enrolled or (s.test_pin is not null and ltrim(new.user_pin, '0') = s.test_pin),
           fingerprint_enrolled = s.fingerprint_enrolled or (ltrim(new.user_pin, '0') = ltrim(s.pin, '0'))
     where s.id = new.student_id;
  end if;
  return new;
end $$;

drop trigger if exists scans_mark_enrolled on scans;
create trigger scans_mark_enrolled after insert or update of student_id on scans
  for each row execute function mark_fingerprint_enrolled();

-- Everyone who already scanned.
update students s set fingerprint_enrolled = true
 where not s.fingerprint_enrolled
   and exists (select 1 from scans c where c.student_id = s.id and c.source <> 'manual' and ltrim(c.user_pin, '0') = ltrim(s.pin, '0'));
update students s set test_finger_enrolled = true
 where not s.test_finger_enrolled and s.test_pin is not null
   and exists (select 1 from scans c where c.student_id = s.id and c.source <> 'manual' and ltrim(c.user_pin, '0') = s.test_pin);
