export function Density({ compact, change }: { compact: boolean; change: (next: boolean) => void }) {
  return <button type="button" aria-pressed={compact} onClick={() => change(!compact)}
    className="btn-secondary !w-auto !rounded-lg !px-3 !py-2 !text-sm aria-pressed:!bg-primary aria-pressed:!text-primary-foreground">
    Compact rows
  </button>;
}
