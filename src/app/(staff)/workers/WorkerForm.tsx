import type { Worker } from "@/lib/workers";

export function WorkerForm({ action, worker, rate, today, canEdit }: {
  action: (fd: FormData) => Promise<void>;
  worker?: Worker;
  rate?: number;
  today: string;
  canEdit: boolean;
}) {
  return (
    <form action={action} className="card max-w-2xl space-y-4" autoComplete="off">
      {worker && <input type="hidden" name="id" value={worker.id} />}
      {worker && <input type="hidden" name="has_active" value="1" />}
      {worker && <input type="hidden" name="old_rate" value={rate ?? ""} />}
      <fieldset disabled={!canEdit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="first_name">First name</label>
            <input className="input" id="first_name" name="first_name" defaultValue={worker?.first_name} required dir="auto" />
          </div>
          <div>
            <label className="label" htmlFor="last_name">Last name</label>
            <input className="input" id="last_name" name="last_name" defaultValue={worker?.last_name} required dir="auto" />
          </div>
          <div>
            <label className="label" htmlFor="phone">Phone</label>
            <input className="input" id="phone" name="phone" type="tel" defaultValue={worker?.phone ?? ""} />
          </div>
          <div>
            <label className="label" htmlFor="email">Email (optional)</label>
            <input className="input" id="email" name="email" type="email" defaultValue={worker?.email ?? ""} />
          </div>
          <div>
            <label className="label" htmlFor="job">Job</label>
            <input className="input" id="job" name="job" defaultValue={worker?.job ?? "Cleaning"} />
          </div>
          <div>
            <label className="label" htmlFor="pin">Scanner ID</label>
            <input className="input font-mono" id="pin" name="pin" defaultValue={worker?.pin} inputMode="numeric" pattern="[1-9][0-9]{2,11}" required={!!worker}
              placeholder={worker ? undefined : "Leave empty: last 4 digits of the phone"} />
            <p className="mt-1 text-xs text-gray-500">His Employee ID in CrossChex. Can&apos;t start with 0.</p>
          </div>
          <div>
            <label className="label" htmlFor="hourly_rate">Pay per hour ($)</label>
            <input className="input" id="hourly_rate" name="hourly_rate" type="number" step="0.01" min="0" defaultValue={rate ?? ""} required />
          </div>
          {worker ? (
            <div>
              <label className="label" htmlFor="rate_from">New rate starts on</label>
              <input className="input" id="rate_from" name="rate_from" type="date" defaultValue={today} />
              <p className="mt-1 text-xs text-gray-500">Only used if you change the rate. Hours before this date keep the old rate.</p>
            </div>
          ) : (
            <div>
              <label className="label" htmlFor="start_date">Start date</label>
              <input className="input" id="start_date" name="start_date" type="date" defaultValue={today} />
            </div>
          )}
        </div>
        <div>
          <label className="label" htmlFor="notes">Notes</label>
          <textarea className="input" id="notes" name="notes" rows={2} defaultValue={worker?.notes ?? ""} dir="auto" />
        </div>
        {worker && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="active" defaultChecked={worker.active} /> Active
          </label>
        )}
        {canEdit && <button className="btn" type="submit">{worker ? "Save" : "Add worker"}</button>}
      </fieldset>
    </form>
  );
}
