import { useMemo } from 'react';
import { rollup } from '../engines/rollup/rollup.engine';
import type { RollupRule } from '../engines/rollup/rollup.rules';
import type { TreeIndex } from '../types/tree.types';

export const useRollup = (ix: TreeIndex, rules: Record<string, RollupRule>) => useMemo(() => rollup(ix, rules), [ix, rules]);
