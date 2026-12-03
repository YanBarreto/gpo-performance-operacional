import { fail, ok, type Result, type TreeIndex, type TreeNode, type TreeRules } from '../../types/tree.types';
import { buildIndex, childrenOf, descendants, isDescendant, topLevel } from './hierarchy.engine';

/* Toda operação devolve uma lista nova; só os nós que mudaram são objetos novos. */

function apply(nodes: readonly TreeNode[], changes: Map<string, Partial<TreeNode>>): TreeNode[] {
  return nodes.map(n => {
    const c = changes.get(n.id);
    if (!c) return n;
    const same = (Object.keys(c) as (keyof TreeNode)[]).every(k => c[k] === n[k]);
    return same ? n : { ...n, ...c };
  });
}

/** grava a ordem 1..n dos irmãos na sequência informada */
function renumber(ids: string[], changes: Map<string, Partial<TreeNode>>) {
  ids.forEach((id, i) => changes.set(id, { ...changes.get(id), sortOrder: i + 1 }));
}

const realSiblings = (ix: TreeIndex, parentId: string | null) => childrenOf(ix, parentId).filter(id => !ix.byId.get(id)!.virtual);

/** Move os selecionados (com tudo o que está abaixo) para dentro de `parentId`, antes de `beforeId` (ou no fim) */
export function move(nodes: readonly TreeNode[], ids: Iterable<string>, parentId: string | null, beforeId: string | null, rules: TreeRules): Result<TreeNode[]> {
  const ix = buildIndex(nodes);
  const moving = topLevel(ix, ids);
  if (!moving.length) return fail('Selecione ao menos um item.');
  const parent = parentId ? ix.byId.get(parentId) : null;
  if (parent === undefined) return fail('O destino não existe mais.');
  for (const id of moving) {
    const node = ix.byId.get(id)!;
    if (node.virtual) return fail('Esta linha de agrupamento não pode ser movida.');
    if (parentId === id || (parentId && isDescendant(ix, parentId, id))) return fail('Um item não pode ficar dentro dele mesmo.');
    const why = rules.canBeChild(node, parent);
    if (why) return fail(why);
  }
  if (beforeId && moving.includes(beforeId)) return ok([...nodes]);
  const set = new Set(moving);
  const target = realSiblings(ix, parentId).filter(id => !set.has(id));
  const at = beforeId ? target.indexOf(beforeId) : -1;
  target.splice(at < 0 ? target.length : at, 0, ...moving);
  const changes = new Map<string, Partial<TreeNode>>();
  moving.forEach(id => changes.set(id, { parentId }));
  const before = realSiblings(ix, parentId);
  if (moving.some(id => ix.byId.get(id)!.parentId !== parentId) || before.join() !== target.join()) renumber(target, changes);
  return ok(apply(nodes, changes));
}

/** Rebaixa: cada selecionado vira o último filho do irmão imediatamente acima */
export function indent(nodes: readonly TreeNode[], ids: Iterable<string>, rules: TreeRules): Result<TreeNode[]> {
  let cur = [...nodes];
  const moving = topLevel(buildIndex(cur), ids);
  if (!moving.length) return fail('Selecione ao menos um item.');
  const set = new Set(moving);
  for (const id of moving) {
    const ix = buildIndex(cur);
    const node = ix.byId.get(id)!;
    const siblings = childrenOf(ix, node.parentId);
    let i = siblings.indexOf(id) - 1;
    while (i >= 0 && set.has(siblings[i])) i--;
    if (i < 0) return fail('Não há item acima, no mesmo nível, para receber este.');
    const r = move(cur, [id], siblings[i], null, rules);
    if (!r.ok) return r;
    cur = r.value;
  }
  return ok(cur);
}

/** Eleva: cada selecionado sobe um nível e fica logo depois do antigo pai */
export function outdent(nodes: readonly TreeNode[], ids: Iterable<string>, rules: TreeRules): Result<TreeNode[]> {
  let cur = [...nodes];
  const moving = topLevel(buildIndex(cur), ids);
  if (!moving.length) return fail('Selecione ao menos um item.');
  for (const id of moving.reverse()) {
    const ix = buildIndex(cur);
    const parent = ix.byId.get(ix.byId.get(id)!.parentId ?? '');
    if (!parent) return fail('Este item já está no primeiro nível.');
    const aunts = childrenOf(ix, parent.parentId);
    const r = move(cur, [id], parent.parentId, aunts[aunts.indexOf(parent.id) + 1] ?? null, rules);
    if (!r.ok) return r;
    cur = r.value;
  }
  return ok(cur);
}

/** Sobe ou desce entre os irmãos */
export function shift(nodes: readonly TreeNode[], ids: Iterable<string>, dir: -1 | 1): Result<TreeNode[]> {
  const ix = buildIndex(nodes);
  const moving = topLevel(ix, ids).filter(id => !ix.byId.get(id)!.virtual);
  if (!moving.length) return fail('Selecione ao menos um item.');
  const changes = new Map<string, Partial<TreeNode>>();
  const set = new Set(moving);
  for (const p of new Set(moving.map(id => ix.byId.get(id)!.parentId))) {
    const list = [...realSiblings(ix, p)];
    const order = dir < 0 ? list.map((_, i) => i) : list.map((_, i) => list.length - 1 - i);
    let changed = false;
    for (const i of order) {
      const j = i + dir;
      if (set.has(list[i]) && j >= 0 && j < list.length && !set.has(list[j])) { [list[i], list[j]] = [list[j], list[i]]; changed = true; }
    }
    if (changed) renumber(list, changes);
  }
  return changes.size ? ok(apply(nodes, changes)) : fail(dir < 0 ? 'Já é o primeiro do grupo.' : 'Já é o último do grupo.');
}

/** Acrescenta nós novos (o pai pode ser outro nó da mesma leva) */
export function insert(nodes: readonly TreeNode[], added: TreeNode[], rules: TreeRules, afterId: string | null = null): Result<TreeNode[]> {
  const all = [...nodes, ...added];
  const ix = buildIndex(all);
  for (const n of added) {
    if (nodes.some(x => x.id === n.id)) return fail('Já existe um registro com o mesmo identificador.');
    if (n.parentId && !ix.byId.has(n.parentId)) return fail('O destino não existe mais.');
    const why = rules.canBeChild(n, n.parentId ? ix.byId.get(n.parentId)! : null);
    if (why) return fail(why);
  }
  const old = buildIndex(nodes);
  const changes = new Map<string, Partial<TreeNode>>();
  for (const p of new Set(added.map(n => n.parentId))) {
    const fresh = added.filter(n => n.parentId === p).map(n => n.id);
    const list = [...realSiblings(old, p)];
    const at = afterId ? list.indexOf(afterId) : -1;
    list.splice(at < 0 ? list.length : at + 1, 0, ...fresh);
    // ordem por nome continua valendo enquanto ninguém reorganizou o grupo
    if (list.some(id => ix.byId.get(id)!.sortOrder > 0) || at >= 0) renumber(list, changes);
  }
  return ok(apply(all, changes));
}

/** Remove os selecionados e todos os descendentes */
export function remove(nodes: readonly TreeNode[], ids: Iterable<string>): Result<{ nodes: TreeNode[]; removed: TreeNode[] }> {
  const ix = buildIndex(nodes);
  const roots = topLevel(ix, ids).filter(id => !ix.byId.get(id)!.virtual);
  if (!roots.length) return fail('Selecione ao menos um item.');
  const removed = roots.flatMap(id => [ix.byId.get(id)!, ...descendants(ix, id)]);
  const gone = new Set(removed.map(n => n.id));
  return ok({ nodes: nodes.filter(n => !gone.has(n.id)), removed });
}

export function update(nodes: readonly TreeNode[], id: string, patch: Partial<Pick<TreeNode, 'name' | 'type' | 'fields'>>): Result<TreeNode[]> {
  if (!nodes.some(n => n.id === id && !n.virtual)) return fail('O registro não existe mais.');
  return ok(apply(nodes, new Map([[id, patch]])));
}
