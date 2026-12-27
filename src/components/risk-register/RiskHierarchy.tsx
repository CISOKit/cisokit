import { FileCheck2, GitBranch } from "lucide-react";
import { StatusChip } from "@/selfhost/components/StatusChip";
import { ancestorsOf, childrenOf, idList, lifecycleOf, type Row } from "@/selfhost/uplift/risk-register/register";

const LINK = "!inline !w-auto !border-0 !bg-transparent !p-0 text-sm !text-primary underline underline-offset-2";

/** Parent chain and child risks for one risk. Selecting one opens its drawer. */
export function RiskHierarchy({ risk, risks, open }: { risk: Row; risks: Row[]; open: (id: string) => void }) {
  const chain = ancestorsOf(risk, risks).reverse();
  const children = childrenOf(risk.id, risks);
  if (!chain.length && !children.length && !risk["Risk tier"]) return null;
  return <section aria-label="Risk hierarchy" className="grid gap-2" data-risk-hierarchy={children.length}>
    <h3 className="!m-0 inline-flex items-center gap-1.5 !text-sm !font-semibold"><GitBranch size={14} aria-hidden="true"/>Hierarchy</h3>
    {chain.length > 0 && <nav aria-label="Parent risks"><ol className="!m-0 flex list-none flex-wrap items-center gap-1 !p-0 text-sm">
      {chain.map(p => <li key={p.id} className="inline-flex items-center gap-1">
        <button type="button" className={LINK} onClick={() => open(p.id)}>{p.title}</button>
        {p["Risk tier"] && <span className="text-xs text-muted-foreground">({p["Risk tier"]})</span>}
        <span aria-hidden="true" className="text-muted-foreground">/</span>
      </li>)}
      <li className="font-medium">{risk.title}{risk["Risk tier"] ? " (" + risk["Risk tier"] + ")" : ""}</li>
    </ol></nav>}
    {!chain.length && <p className="!m-0 text-sm text-muted-foreground">{risk["Risk tier"] ? risk["Risk tier"] + " with no parent risk." : "No parent risk."}</p>}
    {children.length > 0 && <ul className="!m-0 grid list-none gap-1 !p-0" aria-label="Child risks">
      {children.map(c => <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={LINK} onClick={() => open(c.id)}>{c.title}</button>
        <StatusChip label={lifecycleOf(c)}/>
      </li>)}
    </ul>}
  </section>;
}

/** Evidence records linked directly to a risk. */
export function LinkedEvidence({ risk, evidence, base = "/evidence-vault" }: { risk: Row; evidence: Row[]; base?: string }) {
  const ids = idList(risk["Linked evidence"]);
  const byId = new Map(evidence.map(e => [e.id, e]));
  return <section aria-label="Linked evidence" className="grid gap-2" data-linked-evidence={ids.length}>
    <h3 className="!m-0 inline-flex items-center gap-1.5 !text-sm !font-semibold"><FileCheck2 size={14} aria-hidden="true"/>Linked evidence</h3>
    {ids.length ? <ul className="!m-0 flex list-none flex-wrap gap-2 !p-0">
      {ids.map(id => {
        const file = byId.get(id);
        return <li key={id}><a href={base + "#" + encodeURIComponent(id)} data-linked-evidence-item={id}
          className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-sm font-medium text-foreground no-underline hover:border-border-strong">
          <span className="max-w-[16rem] truncate">{file?.title || "Evidence not available"}</span>
          {file?.freshness && <StatusChip label={file.freshness}/>}
        </a></li>;
      })}
    </ul> : <p className="!m-0 text-sm text-muted-foreground">No evidence linked. Edit the risk to link supporting evidence.</p>}
  </section>;
}

export default RiskHierarchy;
