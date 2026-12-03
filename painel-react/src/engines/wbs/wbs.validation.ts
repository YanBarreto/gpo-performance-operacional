import type { TreeNode, TreeRules } from '../../types/tree.types';

export interface Issue { id: string; message: string }

/** Auditoria da estrutura gravada (útil depois de sincronizar alterações de outro computador) */
export function validateTree(nodes: readonly TreeNode[], rules?: TreeRules): Issue[] {
  const byId = new Map<string, TreeNode>();
  const issues: Issue[] = [];
  for (const n of nodes) {
    if (byId.has(n.id)) issues.push({ id: n.id, message: 'Identificador repetido.' });
    byId.set(n.id, n);
  }
  for (const n of nodes) {
    if (n.parentId === n.id) { issues.push({ id: n.id, message: 'O item é pai dele mesmo.' }); continue; }
    if (n.parentId && !byId.has(n.parentId)) { issues.push({ id: n.id, message: 'O item pai não existe.' }); continue; }
    const seen = new Set([n.id]);
    let p = n.parentId;
    while (p) {
      if (seen.has(p)) { issues.push({ id: n.id, message: 'Referência circular.' }); break; }
      seen.add(p);
      p = byId.get(p)?.parentId ?? null;
    }
    const why = rules && !n.virtual ? rules.canBeChild(n, n.parentId ? byId.get(n.parentId)! : null) : null;
    if (why) issues.push({ id: n.id, message: why });
  }
  return issues;
}
