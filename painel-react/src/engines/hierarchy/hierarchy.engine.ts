import type { TreeIndex, TreeNode } from '../../types/tree.types';

export const compareNodes = (a: TreeNode, b: TreeNode) =>
  Number(!!a.virtual) - Number(!!b.virtual) ||
  (a.sortOrder || Number.MAX_SAFE_INTEGER) - (b.sortOrder || Number.MAX_SAFE_INTEGER) ||
  a.name.localeCompare(b.name, 'pt-BR', { numeric: true });

/** Monta os índices da árvore. Pai inexistente ou ciclo nunca fazem um registro sumir: ele vai para a raiz. */
export function buildIndex(nodes: readonly TreeNode[]): TreeIndex {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const parentOf = new Map<string, string | null>();
  const safe = new Set<string>();
  for (const n of nodes) parentOf.set(n.id, n.parentId && n.parentId !== n.id && byId.has(n.parentId) ? n.parentId : null);
  for (const n of nodes) {
    const path = new Set<string>();
    let id: string | null = n.id;
    while (id && !safe.has(id)) {
      if (path.has(id)) { parentOf.set(id, null); break; }
      path.add(id);
      id = parentOf.get(id) ?? null;
    }
    path.forEach(p => safe.add(p));
  }
  const lists = new Map<string | null, TreeNode[]>();
  for (const n of nodes) {
    const p = parentOf.get(n.id) ?? null;
    const list = lists.get(p);
    if (list) list.push(n); else lists.set(p, [n]);
  }
  const children = new Map<string | null, string[]>();
  lists.forEach((list, p) => children.set(p, list.sort(compareNodes).map(n => n.id)));
  return { byId, children };
}

export const childrenOf = (ix: TreeIndex, id: string | null) => ix.children.get(id) ?? [];

export function ancestors(ix: TreeIndex, id: string): TreeNode[] {
  const out: TreeNode[] = [];
  const seen = new Set([id]);
  let node = ix.byId.get(id);
  while (node?.parentId && !seen.has(node.parentId)) {
    seen.add(node.parentId);
    node = ix.byId.get(node.parentId);
    if (node) out.push(node);
  }
  return out;
}

/** Descendentes em pré-ordem (sem recursão: aguenta qualquer profundidade) */
export function descendants(ix: TreeIndex, id: string): TreeNode[] {
  const out: TreeNode[] = [];
  const stack = [...childrenOf(ix, id)].reverse();
  while (stack.length) {
    const cur = stack.pop()!;
    out.push(ix.byId.get(cur)!);
    const kids = childrenOf(ix, cur);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}

export const isDescendant = (ix: TreeIndex, id: string, ofId: string) => ancestors(ix, id).some(a => a.id === ofId);

/** Da seleção, fica só quem não tem um ancestral também selecionado, na ordem da árvore */
export function topLevel(ix: TreeIndex, ids: Iterable<string>): string[] {
  const set = new Set(ids);
  const out: string[] = [];
  const stack = [...childrenOf(ix, null)].reverse();
  while (stack.length) {
    const cur = stack.pop()!;
    if (set.has(cur)) { out.push(cur); continue; }
    const kids = childrenOf(ix, cur);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}
