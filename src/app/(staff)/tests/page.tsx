import { loadRateHistory, ratesOn } from "@/lib/rates";
import { topicOf } from "@/lib/calendarDay";
import Link from "next/link";
import { AutoSelect } from "@/components/AutoSelect";
import { displayName } from "@/lib/names";
import { requireRole, STAFF, MANAGERS } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, getSettings, todayIn } from "@/lib/data";
import { Notice, PageTitle } from "@/components/Notice";
import { saveTestSheet } from "./actions";

export default async function TestsPage({ searchParams }: PageProps<"/tests">) {
  const me = await requireRole(...STAFF);
  const canEdit = MANAGERS.includes(me.role);
  const sp = await searchParams;
  const settings = await getSettings();
  const nowRates = ratesOn(todayIn(settings.timezone), settings, await loadRateHistory(await createClient()));
  const today = todayIn(settings.timezone);
  const supabase = await createClient();

  const { data: dates } = await supabase.from("calendar_days").select("day").eq("is_test_date", true).order("day", { ascending: false });
  const testDates = (dates ?? []).map((d) => d.day as string);
  const requested = typeof sp.date === "string" ? sp.date : undefined;
  const selected = requested && testDates.includes(requested) ? requested : testDates.find((d) => d <= today) ?? testDates[testDates.length - 1];

  if (!selected) {
    return (
      <>
        <PageTitle title="Test sheet" />
        <div className="card text-gray-600">
          No test dates yet. Mark a test date on the <Link className="text-brand-700 underline" href="/calendar">Calendar</Link> first.
        </div>
      </>
    );
  }

  const [{ data: students }, { data: takers }] = await Promise.all([
    supabase.from("students").select("id,first_name,last_name,pin,active").eq("active", true).order("last_name").order("first_name"),
    supabase.from("test_takers").select("student_id,source").eq("test_date", selected),
  ]);
  const took = new Map((takers ?? []).map((t) => [t.student_id as string, t.source as string]));
  const prevTest = testDates.find((d) => d < selected); // the list is newest first
  const { data: selectedDay } = await supabase.from("calendar_days").select("learning_topic,sync_topic").eq("day", selected).maybeSingle();
  const closesOn = addDay(selected, settings.test_claim_days ?? 0);
  const closed = today > closesOn;
  const locked = false; // the test sheet can always be changed; the window only limits test-finger scans

  return (
    <>
      <PageTitle title="Test sheet" description="Tick who took each test. Scanning the test finger ticks a student by itself.">
        <form action="/tests" className="flex items-center gap-2">
          <label className="text-sm font-semibold text-gray-700" htmlFor="test-date">Test</label>
          <AutoSelect
            id="test-date"
            name="date"
            defaultValue={selected}
            className="input w-auto min-w-64 py-2 text-base"
            options={testDates.map((d) => ({ value: d, label: formatDate(d, { year: "numeric" }) }))}
          />
        </form>
      </PageTitle>
      <Notice
        error={typeof sp.error === "string" ? sp.error : undefined}
        message={typeof sp.message === "string" ? sp.message : undefined}
      />
      <h2 className="mb-1 text-lg font-semibold" dir="rtl">בחינה: {formatDate(selected, { year: "numeric" })}</h2>
      {topicOf(selectedDay ?? undefined) && <p className="mb-2 text-base text-gray-800" dir="rtl">{topicOf(selectedDay ?? undefined)}</p>}
      <p className="mb-4 text-sm text-gray-600">
        This test decides the rate for the nights since the previous test{prevTest ? `, from ${formatDate(addDay(prevTest, 1))}` : ""} up to the test.
        Students ticked here get ${nowRates.test_rate} a night for those nights, and are paid for the test night without clocking in.
        Pay goes by full weeks: nights in the test&apos;s own week (the test night too) are paid with the next period.
        Everyone else gets ${nowRates.base_rate} and must clock in as usual.
        If those nights were already approved or paid, the difference is added as a <strong>test top-up</strong> on the next payroll.
      </p>
      <p className={`mb-4 text-sm ${closed ? "text-gray-600" : "text-green-800"}`}>
        {closed
          ? `Test-finger scans stopped counting for this test after ${formatDate(closesOn)}. You can still tick or untick anyone here.`
          : (settings.test_claim_days ?? 0) > 0
            ? `Open for claims until ${formatDate(closesOn)}. Students can also claim it by scanning their test finger until then. You can tick or untick anyone here at any time.`
            : "Claims are accepted only on the test night."}
      </p>
      <form key={selected} action={saveTestSheet} className="card space-y-4">
        <input type="hidden" name="date" value={selected} />
        <fieldset disabled={!canEdit || locked} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(students ?? []).map((s) => (
            <label key={s.id} className="flex items-center gap-2 rounded border border-gray-200 px-3 py-2 text-sm">
              <input type="checkbox" name="student" value={s.id} defaultChecked={took.has(s.id)} />
              <span dir="auto">{displayName(s.first_name, s.last_name)}</span>
              {took.get(s.id) === "scanner" && <span className="ml-auto text-xs text-gray-400">from scanner</span>}
            </label>
          ))}
        </fieldset>
        <p className="text-sm text-gray-600">{took.size} of {(students ?? []).length} took this test.</p>
        {canEdit && !locked && <button className="btn" type="submit">Save test sheet</button>}
      </form>
    </>
  );
}

function addDay(d: string, n: number) {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day + n)).toISOString().slice(0, 10);
}
