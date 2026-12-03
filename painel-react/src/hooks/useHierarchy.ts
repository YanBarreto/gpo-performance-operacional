import { useMemo } from 'react';
import { buildIndex } from '../engines/hierarchy/hierarchy.engine';
import { numberTree } from '../engines/wbs/wbs.numbering';
import type { TreeNode } from '../types/tree.types';

export function useHierarchy(nodes: TreeNode[]) {
  const ix = useMemo(() => buildIndex(nodes), [nodes]);
  const numbering = useMemo(() => numberTree(ix), [ix]);
  return { ix, numbering };
}
