"use client";

import { useActionState, useState } from "react";

import { deleteResume } from "@/app/dashboard/resumes/actions";
import { Button } from "@/components/ui/Button";
import { getMessages, type Locale } from "@/lib/i18n";

export function DeleteResumeButton({
  resumeId,
  locale = "en",
}: {
  resumeId: string;
  locale?: Locale;
}) {
  const [confirming, setConfirming] = useState(false);
  const t = getMessages(locale);
  const [error, submit, pending] = useActionState(
    (_previous: string | null, form: FormData) => deleteResume(form),
    null,
  );

  if (!confirming) {
    return (
      <Button variant="ghost" type="button" onClick={() => setConfirming(true)}>
        {t.resumes.deleteButton}
      </Button>
    );
  }

  return (
    <form action={submit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="resumeId" value={resumeId} />
      <span className="text-sm text-slate-500 dark:text-slate-400">
        {t.resumes.deleteConfirm}
      </span>
      <Button variant="danger" type="submit" disabled={pending}>
        {t.common.delete}
      </Button>
      <Button variant="ghost" type="button" onClick={() => setConfirming(false)}>
        {t.common.cancel}
      </Button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
