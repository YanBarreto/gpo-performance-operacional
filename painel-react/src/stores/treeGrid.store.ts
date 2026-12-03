import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { DocOp } from '../types/tree.types';

export type Density = 'compacta' | 'normal' | 'ampla';

export interface GridState {
  open: Record<string, boolean>;
  /** nível escolhido em "Expandir até"; 0 = cada nó segue o próprio estado */
  levelOpen: number;
  widths: Record<string, number>;
  order: string[];
  hidden: Record<string, boolean>;
  pinName: boolean;
  density: Density;
  selected: string[];
  focus: string | null;
  anchor: string | null;
  query: string;
  typeFilter: string;
  undo: DocOp[][];
  redo: DocOp[][];
  version: number;
  scrollTop: number;
  editing: { id: string; col: string } | null;
  /** linha nova ainda sem nome: nada é gravado antes de nomear */
  draft: { parentId: string | null; type: string; afterId: string | null } | null;
  set(patch: Partial<GridState> | ((s: GridState) => Partial<GridState>)): void;
}

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };

export function createGridStore(id: string) {
  return create<GridState>()(persist(set => ({
    open: {}, levelOpen: 0, widths: {}, order: [], hidden: {}, pinName: true, density: 'compacta',
    selected: [], focus: null, anchor: null, query: '', typeFilter: '', undo: [], redo: [], version: 0, scrollTop: 0, editing: null, draft: null,
    set: patch => set(patch as any),
  }), {
    name: 'kw-tree-grid:' + id,
    storage: createJSONStorage(() => typeof localStorage === 'undefined' ? memory() : localStorage),
    // só preferências de exibição ficam gravadas no navegador
    partialize: s => ({ open: s.open, levelOpen: s.levelOpen, widths: s.widths, order: s.order, hidden: s.hidden, pinName: s.pinName, density: s.density }) as GridState,
  }));
}
export type GridStore = ReturnType<typeof createGridStore>;
