import { useEffect, useState, type ReactNode } from "react";
import { Activity, Building2, FileText, LockKeyhole, Server, ShieldCheck } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { TrustAccessRequestForm } from "@/components/trust-center/TrustAccessRequestForm";
import { formatDateTime } from "@/lib/format";
import { Chart } from "../components/Chart";
import "@/components/trust-center/public.css";
import "../uplift/risk-register/drill.css";

type Monitor = { state: string; checked: string | null };
type PublicDocument = { title: string; Statement: string; monitoring?: Monitor };
export type Status = {
  published?: boolean;
  requestsOnly?: boolean;
  restrictedTitles?: string[];
  subprocessors: string[];
  areas: (Monitor & { name: string })[];
  counts: Record<string, number>;
  updated: string | null;
  generatedAt?: string;
  snapshotState?: "Unavailable" | "Current" | "Expired";
  components: { name: string; status: string; source?: string }[];
};
const known = (value?: string) => value?.trim() && value.trim().toLowerCase() !== "unknown";
const healthy = (value: string) => /^(passing|operational|healthy|reachable)$/i.test(value.trim());

function Indicator({ value, label = "" }: { value: string; label?: string }) {
  return <span className="inline-flex items-center gap-2 text-sm">
    <span aria-hidden="true" className={"size-2 rounded-full " + (healthy(value) ? "bg-success" : "bg-warning")}/>
    {label + value}
  </span>;
}

function Category({ icon, title, value, detail, target }: { target:string; icon: ReactNode; title: string; value: string; detail: string }) {
  return <li><a href={(target === "documents-title" ? "?" : "") + "#"+target} title={detail} className="trust-category grid h-full !no-underline content-start gap-2 rounded-xl border border-border bg-card p-5 shadow-sm transition-[border-color,box-shadow,transform] hover:border-primary/50 hover:shadow-md motion-safe:hover:-translate-y-px focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
    <span aria-hidden="true" className="grid size-9 place-items-center rounded-lg bg-surface text-primary">{icon}</span>
    <span className="text-sm font-semibold">{title}</span>
    <span className="text-2xl font-semibold tabular-nums text-ink-primary">{value}</span>
    <span className="text-sm text-muted-foreground">{detail}</span>
    <span aria-hidden="true" className="text-xs font-semibold text-link">View</span>
  </a></li>;
}

export function TrustPublic({ status, company, documents, restrictedTitles = [] }: {
  status?: Status | null; company?: string; documents?: PublicDocument[]; restrictedTitles?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [published, setPublished] = useState<PublicDocument[]>();
  const [failed, setFailed] = useState(false);
  const sample = typeof location !== "undefined" && location.pathname.startsWith("/sample/");
  useEffect(() => {
    if (documents) return;
    let active = true;
    // Use only the server's public projection, even in an administrator session.
    import("../api").then(({ api }) => api<PublicDocument[]>("public"))
      .then(rows => { if (active) setPublished(rows); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [documents]);
  // The operator makes the statements on this page. Never present the software provider as the organization.
  const named = company?.trim() || "";
  const organization = named || "This organization";
  const areas = status?.areas?.filter(area => known(area.state)) ?? [];
  const services = (status?.components ?? []).map(component =>
    sample || component.source?.trim() ? component : { ...component, status: "Unknown" });
  const unreported = services.filter(service => !known(service.status)).length;
  const counts = Object.entries(status?.counts ?? {}).filter(([name, count]) => known(name) && Number.isSafeInteger(count) && count > 0);
  const linked = counts.reduce((total, [, count]) => total + count, 0);
  const loaded = documents ?? published;
  const rows = loaded ?? [];
  const selected = typeof location === "undefined" ? "" : new URLSearchParams(location.search).get("monitoring");
  const monitoring = counts.find(([label]) => label === selected)?.[0];
  const shown = monitoring ? rows.filter(doc => doc.monitoring?.state === (monitoring === "Not yet tested" ? "Not tested" : monitoring)) : rows;
  // Show restricted titles and a count only when the server supplies the list.
  const restricted = status?.restrictedTitles ?? restrictedTitles;
  const reported = services.length - unreported;
  const subprocessors = status?.subprocessors ?? [];
  const request = !sample && (() => setOpen(true));
  const categories = [
    { target:"documents-title", count: rows.length, icon: <FileText size={18}/>, title: "Published statements", value: String(rows.length),
      detail: "Public security statements below." },
    { target:"request-documents-title", count: restricted.length, icon: <LockKeyhole size={18}/>, title: "Confidential reports", value: String(restricted.length),
      detail: "Shared with approved readers who accept a confidentiality agreement." },
    { target:"published-status", count: linked, icon: <Activity size={18}/>, title: "Linked controls", value: String(linked),
      detail: "Distinct controls linked to public statements, including untested controls." },
    { target:"service-status-title", count: services.length, icon: <Server size={18}/>, title: "Status coverage", value: reported + "/" + services.length,
      detail: "Components with a known result, including failures." },
    { target:"subprocessors", count: subprocessors.length, icon: <Building2 size={18}/>, title: "Subprocessors", value: String(subprocessors.length),
      detail: "Listed at the end of this page." },
  ].filter(c => c.count > 0);
  if (status?.published === false && !status.requestsOnly) return <section data-public-trust=""><h1>Trust Center</h1>
    <p role="status">This page is currently unpublished.</p></section>;
  return <div data-public-trust="" className="space-y-10">
    <header className="flex flex-wrap items-center gap-3 border-b border-border pb-5">
      <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground"><ShieldCheck size={22}/></span>
      <span className="text-xl font-semibold text-ink-primary">{organization}</span>
      <span className="rounded-full bg-surface px-3 py-1 text-sm font-medium">Trust Center</span>
      {request && <button type="button" className="ml-auto !w-auto !rounded-lg !border !border-primary !bg-primary !px-4 !py-2 !font-semibold !text-primary-foreground"
        onClick={request}>Request Access</button>}
    </header>
    {status?.requestsOnly ? <section className="grid gap-3 rounded-xl border border-border bg-card p-6">
      <h1>Request document access</h1>
      <p>No statements have been published. You can send a request for the organization to review.</p>
    </section> : <>
    <section className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <div className="trust-hero space-y-5 rounded-2xl bg-surface p-6 sm:p-10">
        <h1 data-page-header="">Security and compliance readiness</h1>
        <p className="max-w-xl text-lg">Review available statements and local check results for your security assessment.</p>
      </div>
      <div className="grid content-start gap-4">
      <section aria-labelledby="service-status-title" className="grid content-start gap-3 rounded-2xl border border-border bg-card p-6 shadow-sm">
        <h2 id="service-status-title" className="text-lg font-semibold">Service status</h2>
        <p className="!m-0 text-sm">
          {services.length ? reported + " of " + services.length + " components have a recorded result. " : "Status unavailable. "}
          Local checks cannot establish external availability or uptime.
        </p>
        {status?.generatedAt && <p className="!m-0 text-xs text-muted-foreground">
          Results as of {formatDateTime(status.generatedAt)}. <a href="/public">Refresh results</a>
        </p>}
        {sample && <p className="!m-0 text-sm text-muted-foreground">Recorded sample, not live monitoring.</p>}
        {!!services.length && <ul className="!m-0 divide-y divide-border !p-0">
          {services.map(service => <li className="flex items-center justify-between gap-3 py-2.5 text-sm" key={service.name}>
            <span>{service.name}{service.source && <small className="block text-muted-foreground">{service.source}</small>}</span>
            <Indicator value={service.status || "Unknown"}/>
          </li>)}
        </ul>}
        {status?.snapshotState && <p className="!m-0 text-xs text-muted-foreground">
          Evidence snapshot &middot; {status.snapshotState}{status.updated && " / " + formatDateTime(status.updated)}.
          {" "}Only snapshots under five minutes old contribute results.
        </p>}
      </section>
      <section aria-labelledby="request-documents-title" className="grid content-start gap-2 rounded-2xl border border-border bg-card p-6 shadow-sm">
        <span aria-hidden="true" className="grid size-9 place-items-center rounded-lg bg-surface text-primary"><LockKeyhole size={18}/></span>
        <h2 id="request-documents-title" className="!m-0 text-lg font-semibold">Confidential documents</h2>
        <p className="!m-0 text-sm text-muted-foreground">
          {restricted.length
            ? restricted.length + " " + (restricted.length === 1 ? "report is" : "reports are") + " shared with approved readers who accept a confidentiality agreement."
            : "You can ask the operator about document access. Availability depends on approval."}
        </p>

      </section>
      </div>
    </section>
    <section className="space-y-4" aria-labelledby="control-categories-title">
      <div className="grid gap-1">
        <h2 id="control-categories-title">Control categories</h2>
        <p className="!m-0 text-sm text-muted-foreground">Public statements and available check results{sample ? " (recorded sample)" : ""}.</p>
      </div>
      {loaded && !categories.length && <p>No categories available.</p>}
      <ul className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
        {categories.map(c => <Category target={c.target} key={c.title} icon={c.icon} title={c.title} value={c.value} detail={c.detail}/>)}
      </ul>
      {!!counts.length && <div id="published-status"><Chart title="Published control status" counts={Object.fromEntries(counts)}
        tooltip hrefFor={name => "?monitoring=" + encodeURIComponent(name) + "#documents-title"}/></div>}
      {!!areas.length && <table data-public-areas="" className="block w-full" aria-label="Published control status">
        <tbody>{areas.map(area => <tr key={area.name}>
          <th scope="row">{area.name}</th>
          <td><Indicator value={area.state}/></td>
          <td className="text-sm text-muted-foreground">{area.checked ? "Checked " + area.checked : "No check yet"}</td>
        </tr>)}</tbody>
      </table>}
    </section>
    <section className="space-y-4" aria-labelledby="documents-title">
      <h2 id="documents-title">Documents</h2>
      {loaded && !rows.length && <p role="status">No public statements are available.</p>}
      {loaded && monitoring && <p role="status">{shown.length} matching statements for {monitoring}. <a href="?#documents-title">Show all documents</a></p>}
      {!failed && !documents && !published && <p role="status">Loading published documents...</p>}
      {failed && !published && !documents && <p role="alert">Published documents could not be loaded. Reload to retry.</p>}
      <ul className="grid gap-3 md:grid-cols-2">
        {shown.map((doc, i) => <li key={i} className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-success-soft text-success"><FileText size={18}/></span>
          <div className="grid min-w-0 flex-1 gap-1 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{doc.title}</span>
              <span className="rounded-full border border-success/30 bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">Public</span>
            </div>
            <details><summary className="cursor-pointer text-sm text-link">Read statement</summary>
              <p className="text-sm">{doc.Statement}</p>
            </details>
            {doc.monitoring && known(doc.monitoring.state) && <span>
              <Indicator label="Monitoring: " value={doc.monitoring.state}/>
              {doc.monitoring.checked && <span className="text-sm text-muted-foreground"> · Checked {doc.monitoring.checked}</span>}
            </span>}
          </div>
        </li>)}
        {!monitoring && restricted.map((title,index) =>
          <li key={index} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
            <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface text-muted-foreground"><LockKeyhole size={18}/></span>
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="font-semibold">{title}</span>
              <span className="text-sm text-muted-foreground">Confidentiality agreement required</span>
            </div>
            {request && <button type="button" onClick={request}
              className="!w-auto !rounded-lg !border !border-border-strong !bg-card !px-3 !py-1.5 !text-sm !font-semibold !text-foreground hover:!bg-surface">Request</button>}
          </li>)}
      </ul>
    </section>
    {!!subprocessors.length && <section className="space-y-3"><h2 id="subprocessors">Subprocessors</h2>
      <ul className="flex flex-wrap gap-2">{subprocessors.map((name, i) =>
        <li key={i} className="rounded-full border border-border bg-card px-3 py-1 text-sm">{name}</li>)}</ul>
    </section>}
    </>}
    <footer data-compliance-disclaimer="" className="grid gap-2 border-t border-border py-6 text-sm text-muted-foreground">
      <p className="!m-0" data-operator-statement="">Statements on this page are made by {named || "the organization that runs this workspace"}. CISOKit provides the software only. It has not reviewed these statements and does not vouch for them.</p>
      <p className="!m-0">CISOKit is a readiness and evidence workflow tool, not legal advice, an accredited audit, or a formal certification.</p>
    </footer>
    <Sheet variant="dialog" open={open} title="Request Access" onClose={() => setOpen(false)}>
      <p>Approved readers must accept a confidentiality agreement before viewing restricted documents.</p>
      <TrustAccessRequestForm documents={restricted} onSubmit={async body => {
        const { api } = await import("../api");
        const receipt = await api<{ok:boolean}>("public/request", body);
        if (receipt?.ok !== true) throw new Error();
      }}/>
    </Sheet>
  </div>;
}
