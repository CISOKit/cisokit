/**
 * Admin controls use only the public configuration flags and safe status fields.
 * The API checks permissions and selects recipients for workspace notices.
 * The reset fragment stays in memory until the form is submitted.
 */
import { createContext, useContext, useEffect, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { api } from "../api";

export const EmailEnabled = createContext<boolean | undefined>(undefined);
function SetupLink() {
  return <small>Email is not configured. <a href="/help/email-setup">Email setup guide</a></small>;
}
export function EmailChoice({label,checked,onChange}:{label:string;checked:boolean;onChange:(value:boolean)=>void}) {
  const enabled = useContext(EmailEnabled);
  if (enabled === undefined) return null;
  return enabled ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked}
    onChange={e=>onChange(e.target.checked)}/>{label}</label> : <SetupLink/>;
}

type Status = {configured:boolean;provider:string|null;fromDomain:string|null;missing:string[]};
export function EmailPanel() {
  const [status,setStatus] = useState<Status>();
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  useEffect(()=>{ void api<Status>("email/status").then(setStatus,()=>setMessage("Could not load email settings.")); },[]);
  return <Surface as="section" className="grid gap-2">
    <h2>Outbound email</h2>
    {status && <>{status.configured ? <>
      <p>{status.provider} from {status.fromDomain}. <a href="/help/email-setup">Email setup guide</a></p>
      <form onSubmit={async e=>{
        e.preventDefault();
        const to = String(new FormData(e.currentTarget).get("to") || "");
        setBusy(true);
        try {
          const result = await api<{sent:boolean;outcome:string}>("email/test",to ? {to} : {});
          setMessage(result.sent ? "Test email accepted for delivery." : result.outcome === "rejected" ?
            "Enter a valid recipient or set LOCAL_OPERATOR_EMAIL." : "Delivery failed. Check the email setup guide.");
        } catch { setMessage("Could not send. Check settings or wait ten minutes before retrying."); }
        finally { setBusy(false); }
      }}>
        <label>Test recipient (defaults to the operator mailbox)<input type="email" name="to" maxLength={254}/></label>
        <button disabled={busy}>Send test email</button>
      </form>
    </> : <><SetupLink/><small>Missing or invalid settings: {status.missing.join(", ")}</small></>}</>}
    <span role="status">{message}</span>
  </Surface>;
}

export function EmailBatch({access=false}:{access?:boolean}) {
  const enabled = useContext(EmailEnabled);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  if (!enabled) return enabled === false ? <SetupLink/> : null;
  return <div className="flex gap-2 items-center text-sm">
    <button type="button" disabled={busy} onClick={async()=>{
      setBusy(true);
      try {
        const {email} = await api<{email?:{attempted:number;sent:number;unresolved:number}}>(
          access ? "access/nudge" : "reminders/send",{sendEmail:true});
        setMessage(email ? email.sent+" of "+email.attempted+" emails sent. Unresolved assignments: "+email.unresolved :
          "Email settings changed. Reload this page.");
      } catch { setMessage("Delivery could not be confirmed. Check the events register."); }
      finally { setBusy(false); }
    }}>{access ? "Email pending reviewers" : "Email overdue item owners"}</button>
    <span role="status">{message}</span>
  </div>;
}

export function ResetPassword({token}:{token:string}) {
  const [enabled,setEnabled] = useState<boolean>();
  const [message,setMessage] = useState("");
  const [done,setDone] = useState(false);
  const [busy,setBusy] = useState(false);
  useEffect(()=>{ void api<{passwordReset:boolean}>("config").then(c=>setEnabled(c.passwordReset),()=>setMessage("Unable to load sign-in settings.")); },[]);
  return <main className="mx-auto max-w-lg p-6"><Surface>
    <h1>Reset operator passphrase</h1>
    {enabled === false && <p>Self-service reset is unavailable. Contact your administrator.</p>}
    {enabled && !done && <form onSubmit={async e=>{
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      setBusy(true);
      try {
        if (token) await api("password-reset/confirm",{token,newPassword:data.get("password")});
        else await api("password-reset/request",{email:data.get("email")});
        setDone(true);
        setMessage(token ? "Passphrase changed. Sign in again." : "If the address matches, a private link will arrive shortly. It expires in 15 minutes.");
      } catch { setMessage("Unable to reset. Wait before retrying or request a new link."); }
      finally { setBusy(false); }
    }}>
      {token ? <label>New passphrase (24 to 512 characters)<input type="password" name="password" autoComplete="new-password" required minLength={24} maxLength={512}/></label> :
        <label>Operator email<input type="email" name="email" required maxLength={254}/></label>}
      <button disabled={busy}>{token ? "Change passphrase" : "Request reset link"}</button>
    </form>}
    <p role="status">{message}</p><a href="/">Back to sign in</a>
  </Surface></main>;
}
