import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { getSettings, todayIn } from "@/lib/data";
import { Notice, PageTitle } from "@/components/Notice";
import { WorkerForm } from "../WorkerForm";
import { createWorker } from "../actions";

export default async function NewWorker({ searchParams }: PageProps<"/workers/new">) {
  await requireRole("admin", "payroll");
  const sp = await searchParams;
  const { timezone } = await getSettings();
  return (
    <>
      <PageTitle title="Add worker"><Link className="btn-secondary" href="/workers">Back</Link></PageTitle>
      <Notice error={typeof sp.error === "string" ? sp.error : undefined} />
      <WorkerForm action={createWorker} today={todayIn(timezone)} canEdit />
    </>
  );
}
