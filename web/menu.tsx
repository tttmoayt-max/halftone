import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, type IconName } from "./icons.tsx";

export type Entry = false | undefined | { line: true } | { head: string }
  | { name: string; hint?: string; icon?: IconName; /** Shows a tick, or the space for one. */ on?: boolean; /** Stays open, for switches. */ stay?: boolean; bad?: boolean; run: () => void };

/** A button that opens a list of choices. Arrow keys, Escape and clicking elsewhere work the way they do in any menu. */
export function Menu(p: { label: string; class?: string; children: ComponentChildren; entries: () => Entry[]; /** Opens upward, and lines up with the button's right side. */ up?: boolean; end?: boolean; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Record<string, string>>({});
  const close = (back = true) => { setOpen(false); if (back) button.current?.focus(); };
  const show = () => {
    const b = button.current!.getBoundingClientRect(); // placed on the window itself, so nothing around it can cut it off
    const above = b.top - 16, below = innerHeight - b.bottom - 16, up = p.up ? above > 300 || above > below : below < 300 && above > below; // it may have been moved near an edge
    setPlace({
      ...(up ? { bottom: `${innerHeight - b.top + 6}px`, maxHeight: `${b.top - 16}px` } : { top: `${b.bottom + 6}px`, maxHeight: `${innerHeight - b.bottom - 16}px` }),
      ...(p.end ? { right: `${Math.max(8, innerWidth - b.right)}px` } : { left: `${Math.max(8, Math.min(b.left, innerWidth - 300))}px` }),
    });
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const at = list.current;
    at?.showPopover();
    (at?.querySelector<HTMLElement>('[aria-checked="true"]') ?? at?.querySelector<HTMLElement>("button"))?.focus();
    const away = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const gone = () => setOpen(false);
    addEventListener("pointerdown", away); addEventListener("resize", gone); addEventListener("blur", gone); // blur: a click inside an artifact
    return () => { removeEventListener("pointerdown", away); removeEventListener("resize", gone); removeEventListener("blur", gone); };
  }, [open]);
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return close(); }
    if (e.key === "Tab") return setOpen(false);
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...list.current!.querySelectorAll<HTMLElement>("button")], i = all.indexOf(document.activeElement as HTMLElement);
    all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
  };
  return (
    <span class="menu-root" ref={root}>
      <button type="button" ref={button} class={p.class} aria-label={p.label} title={p.label} aria-haspopup="menu" aria-expanded={open} disabled={p.disabled} onClick={() => (open ? close() : show())}>{p.children}</button>
      {open && <div class="menu-list" role="menu" aria-label={p.label} popover="manual" ref={list} style={place} onKeyDown={keys}>{p.entries().map((e, i) => !e ? null
        : "line" in e ? <hr key={i} /> : "head" in e ? <p key={i}>{e.head}</p>
          : <button type="button" key={i} role={e.on === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={e.on} class={e.bad ? "bad" : ""} onClick={() => { if (!e.stay) close(); e.run(); }}>
              {e.icon && <Icon name={e.icon} />}<span><b>{e.name}</b>{e.hint && <small>{e.hint}</small>}</span>{e.on && <Icon name="check" size={16} />}</button>)}</div>}
    </span>
  );
}
