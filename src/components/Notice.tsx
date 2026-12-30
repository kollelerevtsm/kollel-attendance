export function Notice({ error, message }: { error?: string; message?: string }) {
  if (error) {
    return <div role="alert" className="mb-5 rounded-lg border-l-4 border-red-600 bg-red-50 px-4 py-3 text-[15px] text-red-900">{error}</div>;
  }
  if (message) {
    return <div role="status" className="mb-5 rounded-lg border-l-4 border-brand-700 bg-brand-50 px-4 py-3 text-[15px] text-brand-800">{message}</div>;
  }
  return null;
}

/** Page heading, with an optional one-line "what this page is for" and the page's main actions on the right. */
export function PageTitle({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
      <div className="min-w-0">
        <h1 className="text-[28px] font-bold leading-tight text-leather-900" dir="auto">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[15px] text-gray-600">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
