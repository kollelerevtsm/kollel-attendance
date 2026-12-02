-- Start dates were filled in from the database's clock (UTC), so a student added in the evening
-- got tomorrow's date and his first night was skipped. Use New York time, and fix existing students.

alter table students alter column start_date set default (now() at time zone 'America/New_York')::date;

update students
   set start_date = (created_at at time zone 'America/New_York')::date
 where start_date > (created_at at time zone 'America/New_York')::date
   and start_date = (created_at at time zone 'UTC')::date;

do $$ begin
  if exists (select 1 from information_schema.tables where table_name = 'workers') then
    alter table workers alter column start_date set default (now() at time zone 'America/New_York')::date;
  end if;
end $$;
