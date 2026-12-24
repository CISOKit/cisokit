import { useState, type FormEvent } from "react";
import {
  checkAccessRequest,
  type AccessRequestBody,
  type AccessRequestInput,
} from "@/lib/trust-center/allowlist";

export interface TrustAccessRequestFormProps {
  /** Sends `POST /api/public/request`. Reject or throw to show a retry message. */
  onSubmit: (body: AccessRequestBody) => void | Promise<void>;
  /** Restricted document titles a visitor may ask for. Optional. */
  documents?: string[];
}

type Errors = Partial<Record<keyof AccessRequestInput, string>>;

function Field({
  name,
  label,
  error,
  type = "text",
  autoComplete,
  maxLength,
  required,
}: {
  name: keyof AccessRequestInput;
  label: string;
  error?: string;
  type?: string;
  autoComplete?: string;
  maxLength: number;
  required?: boolean;
}) {
  const id = "trust-request-" + name;
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        maxLength={maxLength}
        required={required}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? id + "-error" : undefined}
      />
      {error && <p id={id + "-error"}>{error}</p>}
    </div>
  );
}

/**
 * Public Trust Center access request: name, work email, company, reason and
 * the documents wanted. The response never says whether the email matched an
 * allowlist rule, so the form cannot be used to probe the customer list.
 */
export function TrustAccessRequestForm({ onSubmit, documents = [] }: TrustAccessRequestFormProps) {
  const [errors, setErrors] = useState<Errors>({});
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const picked = data.getAll("documents").filter((d): d is string => typeof d === "string");
    const read = (key: string) => {
      const value = data.get(key);
      return typeof value === "string" ? value : "";
    };
    const checked = checkAccessRequest({
      name: read("name"),
      email: read("email"),
      company: read("company"),
      reason: read("reason"),
      documents: picked.length ? picked.join(", ") : read("documents"),
    });
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    setState("sending");
    try {
      await onSubmit(checked.body);
      setState("sent");
    } catch {
      setState("failed");
    }
  }

  if (state === "sent") {
    return (
      <p role="status" data-trust-request-sent="">
        Request received. If your request is approved, the workspace administrator will send you a private access link.
      </p>
    );
  }

  return (
    <form onSubmit={submit} noValidate aria-label="Request access" data-trust-request-form="" className="space-y-2">
      <Field name="name" label="Name" autoComplete="name" maxLength={500} error={errors.name} />
      <Field
        name="email"
        label="Work email"
        type="email"
        autoComplete="email"
        maxLength={254}
        required
        error={errors.email}
      />
      <Field
        name="company"
        label="Company"
        autoComplete="organization"
        maxLength={200}
        required
        error={errors.company}
      />
      <div>
        <label htmlFor="trust-request-reason">Reason</label>
        <textarea id="trust-request-reason" name="reason" maxLength={2000} rows={3} />
        {errors.reason && <p>{errors.reason}</p>}
      </div>
      {documents.length > 0 ? (
        <fieldset>
          <legend>Documents</legend>
          {documents.map((title) => (
            <label key={title}>
              <input type="checkbox" name="documents" value={title} defaultChecked />
              {title}
            </label>
          ))}
        </fieldset>
      ) : (
        <Field name="documents" label="Documents wanted" maxLength={500} error={errors.documents} />
      )}
      {errors.documents && documents.length > 0 && <p>{errors.documents}</p>}
      <button type="submit" disabled={state === "sending"}>
        {state === "sending" ? "Sending" : "Request access"}
      </button>
      {state === "failed" && <p role="alert">The request did not go through. Try again in a minute.</p>}
    </form>
  );
}

export default TrustAccessRequestForm;
