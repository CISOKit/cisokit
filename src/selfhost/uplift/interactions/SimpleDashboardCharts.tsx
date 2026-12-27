import { useId, useState } from "react";
import { Chart } from "@/selfhost/components/Chart";
import { DataTable } from "@/components/ui/DataTable";
import { StatusChip } from "@/selfhost/components/StatusChip";

// Adapt the area progress disclosure to local record counts and the existing chart links.
export function StatusBreakdown({ title, counts, hrefFor }: {
  title: string; counts: Record<string, number>; hrefFor: (name: string) => string;
}) {
  const [showTable, setShowTable] = useState(false);
  const id = useId();
  const rows = Object.entries(counts);
  const total = rows.reduce((sum, [, count]) => sum + count, 0);
  return <div className="min-w-0 space-y-2">
    <Chart title={title} counts={counts} tooltip hrefFor={hrefFor}/>
    <p className="text-sm text-muted-foreground">Shares use all {total} records before table filters. Select a status to see its records.</p>
    <button type="button" className="btn-secondary min-h-11 !w-auto" aria-expanded={showTable}
      aria-controls={id} onClick={() => setShowTable(!showTable)}>
      {showTable ? "Hide data table" : "Show data table"}
    </button>
    <div id={id} hidden={!showTable}>
      {showTable && <DataTable label={title + " details"} rows={rows} rowKey={row => row[0]} columns={[
        {label: "Status", sortValue: row => row[0], render: ([name]) => <a href={hrefFor(name)}><StatusChip label={name}/></a>},
        {label: "Records", sortValue: row => row[1], render: row => row[1]},
        {label: "Share", sortValue: row => row[1], render: row => total ? (100 * row[1] / total).toFixed(1) + "%" : "0%"},
      ]}/>}
    </div>
  </div>;
}
