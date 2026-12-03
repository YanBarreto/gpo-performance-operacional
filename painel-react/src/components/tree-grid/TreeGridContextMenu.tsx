import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { MenuAction } from '../../services/tree.module';

export function TreeGridContextMenu({ x, y, actions, onClose }: { x: number; y: number; actions: MenuAction[]; onClose(): void }) {
  const el = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const r = el.current!.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
    el.current!.querySelector('button')?.focus({ preventScroll: true });
  }, [x, y]);
  useEffect(() => {
    const out = (e: Event) => { if (!el.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener('pointerdown', out, true);
    window.addEventListener('resize', onClose);
    return () => { document.removeEventListener('pointerdown', out, true); window.removeEventListener('resize', onClose); };
  }, [onClose]);
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation();
    const items = [...el.current!.querySelectorAll('button')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') onClose();
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  };
  return <div ref={el} className="kwt-menu" role="menu" style={pos} onKeyDown={keys} onContextMenu={e => e.preventDefault()}>
    {actions.map(a => <button key={a.id} type="button" role="menuitem" className={a.danger ? 'danger' : ''} onClick={() => { onClose(); a.run(); }}>{a.label}</button>)}
  </div>;
}
