import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { ChevronDown, ChevronUp, GripVertical, RotateCcw } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import {
  defaultLayout,
  dropIndex,
  fetchLayout,
  isDefaultLayout,
  moveWidget,
  moveWidgetTo,
  positionLabel,
  readStoredLayout,
  saveLayout,
  setWidgetVisible,
  writeStoredLayout,
  type OverviewLayout,
  type WidgetId,
} from "@/lib/dashboard-layout";
import { WIDGETS } from "./widgets";

/** Where the layout is kept: the signed-in account, this browser only, or a failed account save. */
export type LayoutStatus = "account" | "browser" | "saving" | "failed";

/**
 * Overview layout state. Starts from this browser's copy so the first paint is
 * already in the person's order, then applies the account copy when one exists.
 * Changes save to the account (staff only) and always to this browser.
 */
export function useOverviewLayout(remote: boolean) {
  const [layout, setLayout] = useState<OverviewLayout>(() => readStoredLayout() ?? defaultLayout());
  const [status, setStatus] = useState<LayoutStatus>(remote ? "account" : "browser");
  const touched = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (!remote) return;
    let live = true;
    fetchLayout().then((saved) => {
      // A change made while the request was in flight wins over the older account copy.
      if (!live || !saved || touched.current) return;
      setLayout(saved);
      writeStoredLayout(saved);
    });
    return () => {
      live = false;
    };
  }, [remote]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const update = useCallback((next: OverviewLayout) => {
    touched.current = true;
    setLayout(next);
    writeStoredLayout(next);
    if (!remote) return setStatus("browser");
    setStatus("saving");
    clearTimeout(timer.current);
    // Group quick changes, such as several moves in a row, into one save.
    timer.current = setTimeout(() => {
      saveLayout(next).then((ok) => setStatus(ok ? "account" : "failed"));
    }, 400);
  }, [remote]);
  const reset = useCallback(() => update(defaultLayout()), [update]);
  return { layout, update, reset, status };
}

const STATUS_TEXT: Record<LayoutStatus, string> = {
  account: "Saved to your account. It follows you to any browser.",
  browser: "Saved in this browser.",
  saving: "Saving...",
  failed: "Could not save to your account. Your layout is kept in this browser.",
};

export interface WidgetCustomizerProps {
  open: boolean;
  onClose: () => void;
  layout: OverviewLayout;
  onChange: (layout: OverviewLayout) => void;
  onReset: () => void;
  status: LayoutStatus;
  /** Widgets that cannot show for this person, with the reason. They can still be ordered. */
  unavailable?: Partial<Record<WidgetId, string>>;
}

export function WidgetCustomizer({ open, onClose, layout, onChange, onReset, status, unavailable = {} }: WidgetCustomizerProps) {
  const [dragging, setDragging] = useState<WidgetId | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const title = (id: WidgetId) => WIDGETS[id].title;

  const move = (id: WidgetId, step: -1 | 1) => {
    const next = moveWidget(layout, id, step);
    if (next === layout) return;
    onChange(next);
    setAnnouncement(title(id) + " moved to " + positionLabel(next, id) + ".");
    // At either end the pressed button turns disabled, so keep focus on the row's other arrow.
    const at = next.widgets.findIndex((w) => w.id === id);
    if (at === 0 || at === next.widgets.length - 1)
      requestAnimationFrame(() =>
        document.querySelector<HTMLButtonElement>(`[data-widget-row="${id}"] .cz-icon-btn:not(:disabled)`)?.focus());
  };
  const toggle = (id: WidgetId, visible: boolean) => {
    onChange(setWidgetVisible(layout, id, visible));
    setAnnouncement(title(id) + (visible ? " shown." : " hidden."));
  };
  const reset = () => {
    onReset();
    setAnnouncement("Layout reset to the default order with every widget shown.");
  };

  const over = (event: DragEvent<HTMLLIElement>, index: number) => {
    if (!dragging) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const box = event.currentTarget.getBoundingClientRect();
    setSlot(event.clientY < box.top + box.height / 2 ? index : index + 1);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    if (dragging !== null && slot !== null) {
      const next = moveWidgetTo(layout, dragging, dropIndex(layout, dragging, slot));
      if (next.widgets.some((w, i) => w.id !== layout.widgets[i].id)) {
        onChange(next);
        setAnnouncement(title(dragging) + " moved to " + positionLabel(next, dragging) + ".");
      }
    }
    setDragging(null);
    setSlot(null);
  };
  const end = () => {
    setDragging(null);
    setSlot(null);
  };

  const count = layout.widgets.length;
  return (
    <Sheet open={open} title="Customize Overview" onClose={onClose} footer={<>
      <button type="button" className="cz-secondary" onClick={reset} disabled={isDefaultLayout(layout)}>
        <RotateCcw size={14} aria-hidden="true" />Reset defaults
      </button>
      <button type="button" onClick={onClose}>Done</button>
    </>}>
      <div className="customizer" data-widget-customizer="">
        <p className="cz-intro">
          Show, hide and reorder widgets. Drag a row by its handle, or use the arrow buttons.
        </p>
        <p className="cz-status" data-layout-status={status}>{STATUS_TEXT[status]}</p>
        <p className="sr-only" aria-live="polite" role="status">{announcement}</p>
        <ul className="cz-list" onDragOver={(e) => dragging && e.preventDefault()} onDrop={drop}>
          {layout.widgets.map((entry, index) => {
            const meta = WIDGETS[entry.id];
            const Icon = meta.icon;
            const note = unavailable[entry.id];
            const switchId = "cz-switch-" + entry.id;
            return [
              slot === index && dragging && <li key={"drop-" + index} className="cz-drop" aria-hidden="true" />,
              <li key={entry.id} className="cz-row" data-widget-row={entry.id} data-visible={entry.visible ? "1" : "0"}
                data-dragging={dragging === entry.id ? "" : undefined}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", entry.id);
                  setDragging(entry.id);
                }}
                onDragOver={(event) => over(event, index)}
                onDragEnd={end}>
                <span className="cz-grip" aria-hidden="true" title="Drag to reorder"><GripVertical size={16} /></span>
                <span className="cz-icon" aria-hidden="true"><Icon size={16} /></span>
                <span className="cz-text">
                  <label htmlFor={switchId} className="cz-title">{meta.title}</label>
                  <span className="cz-desc">{note ?? meta.description}</span>
                </span>
                <button type="button" id={switchId} role="switch" aria-checked={entry.visible}
                  className="cz-switch" title={(entry.visible ? "Hide " : "Show ") + meta.title} onClick={() => toggle(entry.id, !entry.visible)}>
                  <span className="sr-only">{entry.visible ? "Shown" : "Hidden"}</span>
                </button>
                <span className="cz-moves">
                  <button type="button" className="cz-icon-btn" title={"Move " + meta.title + " up"} aria-label={"Move " + meta.title + " up"}
                    disabled={index === 0} onClick={() => move(entry.id, -1)}>
                    <ChevronUp size={16} aria-hidden="true" />
                  </button>
                  <button type="button" className="cz-icon-btn" title={"Move " + meta.title + " down"} aria-label={"Move " + meta.title + " down"}
                    disabled={index === count - 1} onClick={() => move(entry.id, 1)}>
                    <ChevronDown size={16} aria-hidden="true" />
                  </button>
                </span>
              </li>,
            ];
          })}
          {slot === count && dragging && <li key="drop-end" className="cz-drop" aria-hidden="true" />}
        </ul>
      </div>
    </Sheet>
  );
}

export default WidgetCustomizer;
