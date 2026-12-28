"use client";

import { useActionState } from "react";

import { deleteAnalysis } from "@/app/dashboard/actions";
import { getMessages, type Locale } from "@/lib/i18n";

export function DeleteAnalysisButton({
  id,
  locale = "en",
}: {
  id: string;
  locale?: Locale;
}) {
  const t = getMessages(locale);
  const [error, submit, pending] = useActionState(
    (_previous: string | null, form: FormData) => deleteAnalysis(form),
    null,
  );
  return (
    <form
      action={submit}
      onSubmit={(e) => {
        if (!confirm(t.analysis.deleteConfirm)) {
          e.preventDefault();
        }
      }}
    >
      <input type="hidden" name="id" value={id} />
      <button
        type="submit" disabled={pending}
        className="text-sm font-medium text-red-600 hover:text-red-500 dark:text-red-400"
      >
        {t.common.delete}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
