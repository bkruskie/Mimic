/**
 * A panel that slides up over the screen: on phones from the bottom, on wide screens as a dialog. Escape closes it.
 * It takes focus when it opens, keeps Tab inside it while open, and gives focus back to what opened it on closing.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CloseIcon } from "../lib/icons";

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/** `wide`: on screens from 1100 pixels the dialog may grow to 960 pixels, for content laid out in columns. */
export function Drawer({ title, onClose, wide = false, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // What had focus before the drawer opened, read while rendering, before anything inside takes focus.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useEffect(() => {
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [opener]);
  const trap = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
    if (!items.length) return;
    // Wrap when nothing focusable lies beyond what has focus now in that direction (which may be the dialog
    // itself, or a heading focused after following a link).
    const at = document.activeElement;
    const after = (el: HTMLElement) => !!at && (at.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const before = (el: HTMLElement) => !!at && (at.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
    if (e.shiftKey && (at === dialog.current || !items.some(before))) {
      e.preventDefault();
      items[items.length - 1]!.focus();
    } else if (!e.shiftKey && at !== dialog.current && !items.some(after)) {
      e.preventDefault();
      items[0]!.focus();
    }
  };
  return (
    <div className="overlay" onClick={onClose}>
      <div className={wide ? "drawer drawer-wide" : "drawer"} ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} onKeyDown={trap}>
        <div className="drawer-head">
          <h2>{title}</h2>
          <button className="btn btn-quiet" style={{ padding: 6 }} aria-label="Close" onClick={onClose}>
            <CloseIcon width={22} height={22} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
