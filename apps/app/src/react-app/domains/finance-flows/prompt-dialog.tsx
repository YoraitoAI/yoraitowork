import { useEffect, useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";

export type PromptField = {
  name: string;
  label: string;
  placeholder?: string;
  defaultValue?: string;
  /** Shown under the field. */
  hint?: string;
  /** A person cannot continue while a required field is empty. */
  required?: boolean;
  /** Use a multi-line box (for example JSON). */
  multiline?: boolean;
};

const fieldClass = "w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30";

/**
 * Asks for a few values. The desktop app has no window.prompt (it returns nothing and shows nothing), so anything that
 * needs typed input uses this dialog instead. It is a plain overlay so it behaves the same everywhere.
 */
export function PromptDialog(props: {
  open: boolean;
  title: string;
  description?: string;
  fields: PromptField[];
  submitLabel: string;
  busy?: boolean;
  /** Return a plain-language problem to keep the dialog open and show it, or nothing to close. */
  onSubmit: (values: Record<string, string>) => string | void | Promise<string | void>;
  onCancel: () => void;
}) {
  const { open, fields, onCancel } = props;
  const titleId = useId();
  const [values, setValues] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (!open) return;
    setValues(Object.fromEntries(fields.map((field) => [field.name, field.defaultValue ?? ""])));
    setProblem("");
  }, [open, fields]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onCancel(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  const missing = fields.find((field) => field.required && !(values[field.name] ?? "").trim());

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (missing) { setProblem(`${missing.label} is required.`); return; }
    const result = await props.onSubmit(Object.fromEntries(fields.map((field) => [field.name, (values[field.name] ?? "").trim()])));
    if (typeof result === "string" && result) setProblem(result);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" data-prompt-dialog onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <form role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={(event) => void submit(event)} className="w-full max-w-md space-y-4 rounded-xl border border-border bg-background p-5 shadow-xl">
        <div className="space-y-1">
          <h2 id={titleId} className="text-base font-semibold">{props.title}</h2>
          {props.description ? <p className="text-sm text-muted-foreground">{props.description}</p> : null}
        </div>
        <div className="space-y-3">
          {fields.map((field) => (
            <label key={field.name} className="block space-y-1 text-sm">
              <span className="font-medium">{field.label}{field.required ? "" : " (optional)"}</span>
              {field.multiline ? (
                <textarea
                  aria-label={field.label}
                  className={`${fieldClass} min-h-20 py-2 font-mono text-xs`}
                  value={values[field.name] ?? ""}
                  placeholder={field.placeholder}
                  onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))}
                />
              ) : (
                <input
                  aria-label={field.label}
                  className={`${fieldClass} h-9`}
                  value={values[field.name] ?? ""}
                  placeholder={field.placeholder}
                  autoFocus={field === fields[0]}
                  onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))}
                />
              )}
              {field.hint ? <span className="block text-xs text-muted-foreground">{field.hint}</span> : null}
            </label>
          ))}
        </div>
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={props.busy}>Cancel</Button>
          <Button type="submit" disabled={props.busy}>{props.submitLabel}</Button>
        </div>
      </form>
    </div>
  );
}
