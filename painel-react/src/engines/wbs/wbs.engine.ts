import type { TreeIndex, TreeNode, TreeRow } from '../../types/tree.types';
import { ancestors, childrenOf, descendants } from '../hierarchy/hierarchy.engine';
import type { WbsInfo } from './wbs.numbering';

export const plain = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export interface FlattenOptions {
  isOpen(node: TreeNode, level: number): boolean;
  /** quando informado, mostra o que casa, quem está acima (contexto) e quem está abaixo */
  match?: ((node: TreeNode) => boolean) | null;
}

/** Linhas visíveis, na ordem da árvore */
export function flatten(ix: TreeIndex, numbering: Map<string, WbsInfo>, opt: FlattenOptions): TreeRow[] {
  let keep: Set<string> | null = null;
  let path: Set<string> | null = null;
  if (opt.match) {
    keep = new Set(); path = new Set();
    for (const n of ix.byId.values()) {
      if (!opt.match(n)) continue;
      keep.add(n.id);
      for (const a of ancestors(ix, n.id)) { keep.add(a.id); path.add(a.id); }
      for (const d of descendants(ix, n.id)) keep.add(d.id);
    }
  }
  const rows: TreeRow[] = [];
  const stack = [...childrenOf(ix, null)].reverse();
  while (stack.length) {
    const id = stack.pop()!;
    if (keep && !keep.has(id)) continue;
    const node = ix.byId.get(id)!;
    const info = numbering.get(id)!;
    const kids = childrenOf(ix, id);
    const open = kids.length > 0 && (path ? path.has(id) || opt.isOpen(node, info.level) : opt.isOpen(node, info.level));
    rows.push({ node, level: info.level, wbs: info.wbs, hasChildren: kids.length > 0, open });
    if (open) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return rows;
}
