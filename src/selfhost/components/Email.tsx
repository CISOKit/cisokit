import { createContext, useContext, useEffect, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { api } from "../api";

export const EmailEnabled = createContext<boolean | undefined>(undefined);
function SetupLink() {
  return <small><a href="/help/email-setup">Email is not configured.</a> <a href="/help/email-setup">Email setup guide</a></small>;
}
export function EmailChoice({label,checked,onChange}:{label:string;checked:boolean;onChange:(value:boolean)=>void}) {
  const enabled = useContext(EmailEnabled);
  if (!enabled) return null;
  return <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked}
    onChange={e=>onChange(e.target.checked)}/>{label}</label>;
}

type Status = {configured:boolean;provider:string|null;fromDomain:string|null;missing:string[]};
const providers:Record<string,string> = {smtp:"SMTP",ses:"Amazon SES","microsoft-graph":"Microsoft Graph"};
export function EmailPanel({operatorMailbox}:{operatorMailbox:boolean}) {
  const [status,setStatus] = useState<Status>();
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  useEffect(()=>{ void api<Status>("email/status").then(setStatus,()=>setMessage("Could not load email settings.")); },[]);
  return <Surface as="section" data-email-panel="" className="grid min-w-0 gap-2 [overflow-wrap:anywhere]">
    <h2>Outbound email</h2>
    {status && <>{status.configured ? <>
      <p className="admin-panel"><a href="/help/email-setup">{providers[status.provider!]} from {status.fromDomain}.</a> <a href="/help/email-setup">Email setup guide</a></p>
      <form className="grid min-w-0 gap-3 sm:grid-cols-[1fr_auto] sm:items-end" onSubmit={async e=>{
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
        <label className="min-w-0">Test recipient{operatorMailbox && " (leave blank for the operator mailbox)"}
          <input className="w-full min-w-0" type="email" name="to" required={!operatorMailbox} maxLength={254}/></label>
        <button disabled={busy}>Send test email</button>
      </form>
    </> : <><SetupLink/>{status.provider && <small>Check {providers[status.provider]} settings in the API environment. Missing or invalid settings: {status.missing.join(", ")}</small>}
      {!status.provider && <small>Set EMAIL_PROVIDER to smtp, microsoft-graph or ses to enable delivery.</small>}</>}</>}
    <span role="status">{message}</span>
  </Surface>;
}

export function EmailBatch({access=false}:{access?:boolean}) {
  const enabled = useContext(EmailEnabled);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  if (!enabled) return null;
  return <div className="flex flex-wrap gap-2 items-center text-sm">
    <button type="button" disabled={busy} onClick={async()=>{
      setBusy(true);
      try {
        const {email} = await api<{email?:{attempted:number;sent:number;unresolved:number}}>(
          access ? "access/nudge" : "reminders/send",{sendEmail:true});
        setMessage(email ? (email.attempted ? email.sent+" of "+email.attempted+" emails accepted for delivery." :
          "No eligible recipients.") + (email.unresolved ? " Check "+email.unresolved+" unresolved assignments in People." : "") :
          "Email settings changed. Reload this page.");
      } catch { setMessage("Delivery could not be confirmed. Check provider records before retrying."); }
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
  return <main className="mx-auto max-w-lg p-4 sm:p-6"><Surface className="grid min-w-0 gap-4">
    <h1 className="text-xl font-semibold">Reset operator passphrase</h1>
    {enabled && !token && !done && <p>Enter the local operator email. For single sign-on, contact your identity provider.</p>}
    {enabled === false && <p>Self-service reset is unavailable. Contact your administrator.</p>}
    {enabled && !done && <form className="grid min-w-0 gap-4 [&_input]:mt-2 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:border-input [&_input]:p-2" onSubmit={async e=>{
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
      <button className="rounded-md bg-primary p-3 hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring font-semibold text-primary-foreground" disabled={busy}>{token ? "Change passphrase" : "Request reset link"}</button>
    </form>}
    <p role="status">{message}</p>
    {token && message && !done && <a className="underline" href="/reset-password">Request a new link</a>}
    <a className="underline" href="/">Back to sign in</a>
  </Surface></main>;
}
