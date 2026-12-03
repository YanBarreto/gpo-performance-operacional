import type { TreeNode } from '../../types/tree.types';

/** Regra de consolidação de um indicador. Cada nó informa só o que é dele; o motor soma de baixo para cima. */
export type RollupRule =
  | { kind: 'sum' | 'min' | 'max'; value(node: TreeNode): number | null }
  /** média ponderada: sem peso (ou peso zero) o registro não entra */
  | { kind: 'weighted'; value(node: TreeNode): number | null; weight(node: TreeNode): number | null }
  /** quantidade de registros abaixo */
  | { kind: 'descendants' };
