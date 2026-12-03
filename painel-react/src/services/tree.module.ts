import type { ReactNode } from 'react';
import type { DocOp, Result, TreeNode, TreeRow, TreeRules } from '../types/tree.types';
import type { RollupRule } from '../engines/rollup/rollup.rules';
import type { RollupValues } from '../engines/rollup/rollup.engine';

/** Persistência: o componente não sabe onde os registros ficam */
export interface TreeRepository<D> {
  read(): D;
  apply(ops: DocOp[]): void;
}

export interface CellContext<D> { data: D; row: TreeRow; values: RollupValues }

export interface GridColumn<D> {
  id: string;
  header: string;
  width: number;
  numeric?: boolean;
  /** texto da célula: serve para exibir, copiar e exportar */
  text(ctx: CellContext<D>): string;
  render?(ctx: CellContext<D>): ReactNode;
  /** devolve o editor da célula; null = protegida (calculada ou não se aplica) */
  editor?(node: TreeNode): { value: string; options?: string[] } | null;
  patch?(node: TreeNode, value: string): Partial<Pick<TreeNode, 'name' | 'type' | 'fields'>>;
}

export interface MenuAction { id: string; label: string; run(): void; danger?: boolean }

/** Tudo o que um módulo informa para usar o KW Tree Grid */
export interface TreeModule<D> {
  id: string;
  label: string;
  repository: TreeRepository<D>;
  rules: TreeRules;
  rollups: Record<string, RollupRule>;
  rollupsFor?(data: D, nodes: TreeNode[]): Record<string, RollupRule>;
  columns: GridColumn<D>[];
  toNodes(data: D): TreeNode[];
  /** valida a mudança pelas regras do negócio e a traduz em alterações de registros */
  toOps(data: D, before: TreeNode[], after: TreeNode[]): Result<DocOp[]>;
  newId(data: D, node: Omit<TreeNode, 'id'>, nodes: TreeNode[]): string;
  /** tipos que podem nascer dentro de `parent` (null = raiz) */
  childTypes(parent: TreeNode | null): string[];
  typeLabel(type: string): string;
  typeFilters: { value: string; label: string; match(node: TreeNode): boolean }[];
  openByDefault(node: TreeNode): boolean;
  tags?(ctx: CellContext<D>): { text: string; tone: 'warn' | 'bad' }[];
  actions?(data: D, node: TreeNode, nodes: TreeNode[], run: (next: (n: TreeNode[]) => Result<TreeNode[]>) => void): MenuAction[];
  excel?: {
    fileName: string;
    exportRows(data: D, rows: { node: TreeNode; wbs: string; level: number; values: RollupValues }[]): (string | number)[][];
    /** mescla a planilha na árvore atual */
    importRows(data: D, nodes: TreeNode[], rows: unknown[][]): Result<{ nodes: TreeNode[]; summary: string }>;
    load(): Promise<any>;
  };
  notify(message: string): void;
  confirm(message: string): boolean;
}
