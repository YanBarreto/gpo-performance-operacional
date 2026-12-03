import { fail, ok, type Doc, type DocOp, type Result, type TreeNode } from '../types/tree.types';
import type { TreeModule } from './tree.module';

/** comparação estável de registros, sem depender da ordem das chaves */
export function sameDoc(a: Doc | null | undefined, b: Doc | null | undefined): boolean {
  const norm = (v: unknown): unknown => Array.isArray(v) ? v.map(norm)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as object).filter(([, x]) => x !== undefined).sort(([x], [y]) => x < y ? -1 : 1).map(([k, x]) => [k, norm(x)]))
    : v;
  return JSON.stringify(norm(a ?? null)) === JSON.stringify(norm(b ?? null));
}

export const invert = (ops: DocOp[]): DocOp[] => [...ops].reverse().map(o => ({ ...o, before: o.after, after: o.before }));

/** Executa uma operação sobre a árvore atual (lida na hora) e grava apenas o que mudou */
export function execute<D>(mod: TreeModule<D>, operation: (nodes: TreeNode[]) => Result<TreeNode[]>): Result<DocOp[]> {
  const data = mod.repository.read();
  const before = mod.toNodes(data);
  const next = operation(before);
  if (!next.ok) return next;
  const ops = mod.toOps(data, before, next.value);
  if (ops.ok && ops.value.length) mod.repository.apply(ops.value);
  return ops;
}

/**
 * Desfazer/refazer com controle de concorrência: só aplica se os registros continuam como a operação os deixou.
 * `current` lê o registro gravado agora.
 */
export function replay(ops: DocOp[], current: (store: string, id: string) => Doc | null, apply: (ops: DocOp[]) => void): Result<DocOp[]> {
  const stale = ops.find(o => !sameDoc(current(o.store, o.id), o.before));
  if (stale) return fail('Um dos registros foi alterado em outro lugar. Esta ação não pode mais ser desfeita ou refeita.');
  apply(ops);
  return ok(ops);
}
