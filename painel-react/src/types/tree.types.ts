/** Tipos do KW Tree Grid. O motor só conhece nós (lista de adjacência); cada módulo traduz seus registros para eles. */
export interface TreeNode {
  id: string;
  parentId: string | null;
  /** posição entre os irmãos (0 = ainda sem posição gravada: ordena por nome) */
  sortOrder: number;
  name: string;
  type: string;
  fields: Record<string, string>;
  /** linha de agrupamento criada pela tela: não é gravada, não recebe código EAP e não se move */
  virtual?: boolean;
}

export interface TreeIndex {
  byId: Map<string, TreeNode>;
  /** filhos de cada pai, já ordenados; a raiz usa a chave null */
  children: Map<string | null, string[]>;
}

export interface TreeRow {
  node: TreeNode;
  level: number;
  wbs: string;
  hasChildren: boolean;
  open: boolean;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
export const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
export const fail = (error: string): Result<never> => ({ ok: false, error });

export interface TreeRules {
  /** null = permitido; texto = motivo da recusa */
  canBeChild(node: TreeNode, parent: TreeNode | null): string | null;
}

export type Doc = { id: string } & Record<string, unknown>;
/** Alteração de um registro: é o que se grava, desfaz e refaz */
export interface DocOp { store: string; id: string; before: Doc | null; after: Doc | null }
