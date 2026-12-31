import { requireRole, MANAGERS } from "@/lib/auth";
import { PageTitle } from "@/components/Notice";
import { SheetScanner } from "./SheetScanner";

export const metadata = { title: "Scan sheets" };

export default async function ScanSheetsPage() {
  await requireRole(...MANAGERS);
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageTitle title="Scan sheets" />
      <p className="text-sm text-gray-600">
        Take a photo of each sheet the students gave back. Every night with a ✓ in its box is paid as a full night right away.
        Get the whole page in the photo, with all 4 black corner squares.
      </p>
      <SheetScanner />
    </div>
  );
}
