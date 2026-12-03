import { ArrowDown, ArrowUp } from 'lucide-react';
import type { Density } from '../../stores/treeGrid.store';

interface Item { id: string; header: string; visible: boolean; fixed: boolean }
interface Props { items: Item[]; pinName: boolean; density: Density; onDensity(v: Density): void; onVisible(id: string, v: boolean): void; onMove(id: string, dir: -1 | 1): void; onPin(v: boolean): void; onReset(): void; onClose(): void }

export function TreeGridColumnConfig({ items, density, onDensity, pinName, onVisible, onMove, onPin, onReset, onClose }: Props) {
  const free = items.filter(i => !i.fixed && i.id !== 'wbs');
  const wbs = items.find(i => i.id === 'wbs')!;
  return <div className="kwt-pop" role="dialog" aria-label="Configurar colunas" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onClose(); }}>
    <label className="kwt-check"><input type="checkbox" checked={pinName} onChange={e => onPin(e.target.checked)} />Fixar EAP e nome ao rolar</label>
    <ul>
      <li><label className="kwt-check"><input type="checkbox" checked={wbs.visible} onChange={e => onVisible('wbs', e.target.checked)} />{wbs.header}</label></li>
      {free.map((c, i) => <li key={c.id}>
        <label className="kwt-check"><input type="checkbox" checked={c.visible} onChange={e => onVisible(c.id, e.target.checked)} />{c.header}</label>
        <button type="button" title="Mover para a esquerda" aria-label={'Mover ' + c.header + ' para a esquerda'} disabled={i === 0} onClick={() => onMove(c.id, -1)}><ArrowUp size={14} /></button>
        <button type="button" title="Mover para a direita" aria-label={'Mover ' + c.header + ' para a direita'} disabled={i === free.length - 1} onClick={() => onMove(c.id, 1)}><ArrowDown size={14} /></button>
      </li>)}
    </ul>
    <label className="kwt-linhas">Altura das linhas
      <select value={density} onChange={e => onDensity(e.target.value as Density)}><option value="compacta">Compacta</option><option value="normal">Normal</option><option value="ampla">Ampla</option></select>
    </label>
    <div className="kwt-pop-acoes"><button type="button" className="btn s" onClick={onReset}>Restaurar padrão</button><button type="button" className="btn s p" onClick={onClose}>Concluir</button></div>
  </div>;
}
