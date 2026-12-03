import type { TreeIndex } from '../../types/tree.types';
import { childrenOf } from '../hierarchy/hierarchy.engine';
import type { RollupRule } from './rollup.rules';

export type RollupValues = Record<string, number | null>;

interface Acc { value: number | null; num: number; den: number }

const valid = (v: number | null): v is number => v !== null && Number.isFinite(v);

/** Consolidação recursiva em uma passagem (O(n)), independente da tela */
export function rollup(ix: TreeIndex, rules: Record<string, RollupRule>): Map<string, RollupValues> {
  const order: string[] = [];
  const stack = [...childrenOf(ix, null)];
  while (stack.length) { const id = stack.pop()!; order.push(id); stack.push(...childrenOf(ix, id)); }
  const keys = Object.keys(rules);
  const acc = new Map<string, Record<string, Acc>>();
  const out = new Map<string, RollupValues>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const node = ix.byId.get(id)!;
    const kids = childrenOf(ix, id);
    const mine: Record<string, Acc> = {};
    const values: RollupValues = {};
    for (const key of keys) {
      const rule = rules[key];
      const a: Acc = { value: null, num: 0, den: 0 };
      if (rule.kind === 'descendants') {
        a.value = kids.reduce((t, k) => t + 1 + (acc.get(k)![key].value ?? 0), 0);
      } else if (rule.kind === 'weighted') {
        if (kids.length) for (const k of kids) { a.num += acc.get(k)![key].num; a.den += acc.get(k)![key].den; }
        else { const v = rule.value(node), w = rule.weight(node); if (valid(v) && valid(w) && w > 0) { a.num = v * w; a.den = w; } }
        a.value = a.den > 0 ? a.num / a.den : null;
      } else {
        const list = [rule.value(node), ...kids.map(k => acc.get(k)![key].value)].filter(valid);
        if (list.length) a.value = list.reduce((x, y) => rule.kind === 'sum' ? x + y : rule.kind === 'min' ? Math.min(x, y) : Math.max(x, y));
      }
      mine[key] = a;
      values[key] = a.value;
    }
    acc.set(id, mine);
    out.set(id, values);
  }
  return out;
}
