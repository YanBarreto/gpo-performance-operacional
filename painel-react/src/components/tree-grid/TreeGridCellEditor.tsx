import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';

interface Props {
  value: string; label: string; options?: string[]; placeholder?: string;
  onCommit(value: string): boolean | void; onCancel(): void;
}

/** Editor de célula: Enter ou sair grava, Esc cancela */
export function TreeGridCellEditor({ value, label, options, placeholder, onCommit, onCancel }: Props) {
  const [v, setV] = useState(value);
  const el = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const closed = useRef(false);
  useEffect(() => { el.current?.focus({ preventScroll: true }); el.current?.select?.(); }, []);
  const commit = (next: string, leaving: boolean) => {
    if (closed.current) return;
    closed.current = true;
    if (onCommit(next) === false) {
      /* valor recusado: com Enter o editor continua aberto; ao sair, desiste */
      if (leaving) onCancel(); else { closed.current = false; el.current?.focus(); }
    }
  };
  const cancel = () => { if (!closed.current) { closed.current = true; onCancel(); } };
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); commit(v, false); }
    if (e.key === 'Escape') { e.preventDefault(); cancel(); }
  };
  const stop = (e: MouseEvent) => e.stopPropagation();
  if (options) return <select ref={el} className="kwt-editor" aria-label={label} value={v} onKeyDown={keys} onClick={stop} onDoubleClick={stop}
    onChange={e => { setV(e.target.value); commit(e.target.value, true); }} onBlur={cancel}>{options.map(o => <option key={o}>{o}</option>)}</select>;
  return <input ref={el} className="kwt-editor" aria-label={label} value={v} placeholder={placeholder} maxLength={80} onKeyDown={keys} onClick={stop} onDoubleClick={stop}
    onChange={e => setV(e.target.value)} onBlur={() => commit(v, true)} />;
}
