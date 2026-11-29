import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** The widest a sheet column gets narrow to before the sheet drops a column (CSS pixels), and the gap between columns. */
const MIN_COLUMN = 350;
const GAP = 24;
const MAX_COLUMNS = 5;

/**
 * How many columns the sheet gets at this window size: 1 on phones (tabs, in either orientation), then as many
 * columns of at least 350 pixels as fit, up to 5. A phone on its side (under 520 pixels tall) stays on tabs.
 */
export function columnsFor(width: number, height: number): number {
  if (width < 760 || (height < 520 && width < 1100)) return 1;
  return Math.max(2, Math.min(MAX_COLUMNS, Math.floor((width - 32 + GAP) / (MIN_COLUMN + GAP))));
}

/**
 * A phone on its side: one column, wider than tall, and too short for a top bar and a bottom tab bar (under 520
 * pixels tall). The sheet then gets a one-line top bar and its tabs in a rail down the left, so the content keeps
 * the height; the table view lays its panels over the map instead of beside it.
 */
export function sidewaysFor(width: number, height: number): boolean {
  return columnsFor(width, height) === 1 && width > height && height < 520;
}

/** The sheet's shape at this window size: how many columns, and whether it is a phone on its side. */
export function useSheetShape(): { cols: number; sideways: boolean } {
  const measure = () =>
    typeof window === "undefined"
      ? { cols: 1, sideways: false }
      : { cols: columnsFor(window.innerWidth, window.innerHeight), sideways: sidewaysFor(window.innerWidth, window.innerHeight) };
  const [shape, setShape] = useState(measure);
  useEffect(() => {
    const onResize = () => {
      const next = measure();
      setShape((s) => (s.cols === next.cols && s.sideways === next.sideways ? s : next));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return shape;
}

export interface SheetSection {
  id: string;
  label: string;
  node: ReactNode;
}

/**
 * Every section of the sheet side by side, packed into columns with no gaps under the short ones.
 *
 * Sections are placed in the order given (most used first), each into the column that is shortest so far, so the
 * first sections head the columns. The placement is worked out again only when the column count or `layoutKey`
 * changes (a different character, a new level), never while someone opens a feature or types, so nothing jumps
 * under their finger. Sections stay mounted in one list whatever the column count, so turning a tablet keeps an open
 * dialog or a half-filled form; the page's order follows the columns, top to bottom and left to right, for the
 * keyboard and screen readers.
 */
export function SheetColumns({ cols, sections, layoutKey }: { cols: number; sections: SheetSection[]; layoutKey: string }) {
  const grid = useRef<HTMLDivElement>(null);
  const key = `${cols}|${layoutKey}|${sections.map((s) => s.id).join(",")}`;
  const [placement, setPlacement] = useState<{ key: string; column: Record<string, number> } | null>(null);
  const current = placement?.key === key ? placement.column : null;

  const blocks = () => [...(grid.current?.children ?? [])] as HTMLElement[];

  // Work out the columns from the sections' heights (every column is the same width, so a height doesn't depend on
  // which column a section lands in).
  useLayoutEffect(() => {
    if (current) return;
    const heights = new Map(blocks().map((el) => [el.dataset.section!, el.offsetHeight]));
    const totals = Array.from({ length: cols }, () => 0);
    const column: Record<string, number> = {};
    for (const s of sections) {
      const shortest = totals.indexOf(Math.min(...totals));
      column[s.id] = shortest;
      totals[shortest]! += (heights.get(s.id) ?? 0) + GAP;
    }
    setPlacement({ key, column });
  });

  // Stack the sections in each column. All of them sit in the grid's one row, each pushed down by the sections above
  // it, so the row (and the page) is as tall as the tallest column. Heights change as features open and lists grow.
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el || !current) return;
    const stack = () => {
      const tops = Array.from({ length: cols }, () => 0);
      for (const block of blocks()) {
        const c = current[block.dataset.section!] ?? 0;
        block.style.marginTop = `${tops[c]}px`;
        tops[c]! += block.offsetHeight + GAP;
      }
    };
    stack();
    const observer = new ResizeObserver(stack);
    for (const block of blocks()) observer.observe(block);
    return () => observer.disconnect();
  }, [current, cols]);

  const ordered = current ? [...sections].sort((a, b) => current[a.id]! - current[b.id]!) : sections;
  return (
    <div ref={grid} className="sheet-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {ordered.map((s) => (
        <div
          key={s.id}
          data-section={s.id}
          className="sheet-block"
          role="region"
          aria-label={s.label}
          style={{ gridColumn: (current?.[s.id] ?? 0) + 1, visibility: current ? undefined : "hidden" }}
        >
          {s.node}
        </div>
      ))}
    </div>
  );
}
