import type { TreeIndex } from '../../types/tree.types';
import { childrenOf } from '../hierarchy/hierarchy.engine';

export interface WbsInfo { wbs: string; level: number }

/** Código EAP (1, 1.1, 1.1.1) e nível, derivados só da estrutura. Linhas virtuais não consomem número. */
export function numberTree(ix: TreeIndex): Map<string, WbsInfo> {
  const out = new Map<string, WbsInfo>();
  const stack: { id: string | null; wbs: string; level: number }[] = [{ id: null, wbs: '', level: 0 }];
  while (stack.length) {
    const p = stack.pop()!;
    let n = 0;
    for (const id of childrenOf(ix, p.id)) {
      const virtual = ix.byId.get(id)!.virtual;
      const wbs = virtual ? '' : (p.wbs ? p.wbs + '.' : '') + ++n;
      out.set(id, { wbs, level: p.level + 1 });
      stack.push({ id, wbs, level: p.level + 1 });
    }
  }
  return out;
}

export const compareWbs = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true });
