import { useEffect, useMemo, useState } from 'react';
import { childrenOf, descendants, topLevel } from '../engines/hierarchy/hierarchy.engine';
import * as op from '../engines/hierarchy/hierarchy.operations';
import { flatten, plain } from '../engines/wbs/wbs.engine';
import { execute, invert, replay } from '../services/tree.service';
import type { TreeModule } from '../services/tree.module';
import type { GridStore } from '../stores/treeGrid.store';
import type { Doc, Result, TreeNode, TreeRow } from '../types/tree.types';
import { useHierarchy } from './useHierarchy';
import { useRollup } from './useRollup';

export const DRAFT = '~novo';

export function useTreeGrid<D>(mod: TreeModule<D>, useStore: GridStore, stamp: number) {
  const s = useStore();
  const data = useMemo(() => mod.repository.read(), [mod, stamp, s.version]);
  const nodes = useMemo(() => mod.toNodes(data), [mod, data]);
  const { ix, numbering } = useHierarchy(nodes);
  const rules = useMemo(() => mod.rollupsFor ? mod.rollupsFor(data, nodes) : mod.rollups, [mod, data, nodes]);
  const values = useRollup(ix, rules);

  /* pesquisa com atraso, para não refiltrar a cada tecla */
  const [query, setQuery] = useState(s.query);
  useEffect(() => { const t = setTimeout(() => setQuery(s.query), 150); return () => clearTimeout(t); }, [s.query]);

  const isOpen = (node: TreeNode, level: number) => s.levelOpen ? level < s.levelOpen : s.open[node.id] ?? mod.openByDefault(node);
  const match = useMemo(() => {
    const q = plain(query.trim()), f = mod.typeFilters.find(x => x.value === s.typeFilter);
    if (!q && !f) return null;
    return (n: TreeNode) => (!f || f.match(n)) && (!q || plain(n.name + ' ' + mod.typeLabel(n.type) + ' ' + Object.values(n.fields).join(' ')).includes(q));
  }, [mod, query, s.typeFilter]);

  const rows = useMemo(() => {
    const list = flatten(ix, numbering, { isOpen, match });
    const d = s.draft;
    if (!d) return list;
    const node: TreeNode = { id: DRAFT, parentId: d.parentId, sortOrder: 0, name: '', type: d.type, fields: {}, virtual: true };
    const after = d.afterId ?? d.parentId;
    let at = after ? list.findIndex(r => r.node.id === after) : -1;
    const level = d.parentId ? (numbering.get(d.parentId)?.level ?? 0) + 1 : 1;
    if (at < 0) at = list.length - 1; else { const base = list[at].level; while (at + 1 < list.length && list[at + 1].level > base) at++; }
    const row: TreeRow = { node, level, wbs: '', hasChildren: false, open: false };
    return [...list.slice(0, at + 1), row, ...list.slice(at + 1)];
  }, [ix, numbering, match, s.open, s.levelOpen, s.draft, mod]);

  /* só continua selecionado o que ainda existe */
  const selected = useMemo(() => new Set(s.selected.filter(id => ix.byId.has(id))), [s.selected, ix]);
  const targets = () => selected.size ? [...selected] : s.focus && ix.byId.has(s.focus) ? [s.focus] : [];

  const report = (r: Result<unknown>) => { if (!r.ok) mod.notify(r.error); return r.ok; };
  /** executa, grava e guarda no histórico */
  function run(operation: (n: TreeNode[]) => Result<TreeNode[]>): boolean {
    const r = execute(mod, operation);
    if (!r.ok) { mod.notify(r.error); return false; }
    if (r.value.length) s.set(st => ({ undo: [...st.undo.slice(-99), r.value], redo: [], version: st.version + 1 }));
    return true;
  }
  function history(dir: 'undo' | 'redo') {
    const stack = useStore.getState()[dir];
    const last = stack[stack.length - 1];
    if (!last) { mod.notify(dir === 'undo' ? 'Nada para desfazer.' : 'Nada para refazer.'); return; }
    const cur = mod.repository.read() as unknown as Record<string, Doc[]>;
    const ops = dir === 'undo' ? invert(last) : last;
    const r = replay(ops, (store, id) => cur[store]?.find(d => d.id === id) ?? null, x => mod.repository.apply(x));
    if (!report(r)) { s.set(st => ({ undo: [], redo: [], version: st.version + 1 })); return; }
    s.set(st => ({
      undo: dir === 'undo' ? st.undo.slice(0, -1) : [...st.undo, last],
      redo: dir === 'redo' ? st.redo.slice(0, -1) : [...st.redo, last],
      version: st.version + 1,
    }));
  }

  /** abrir e fechar: sair do "expandir até o nível" preserva o que está na tela */
  function setOpen(ids: string[], open: boolean) {
    s.set(st => {
      const next = { ...st.open };
      if (st.levelOpen) for (const n of nodes) next[n.id] = (numbering.get(n.id)?.level ?? 1) < st.levelOpen;
      ids.forEach(id => { next[id] = open; });
      return { open: next, levelOpen: 0 };
    });
  }
  const expandAll = (open: boolean) => setOpen(nodes.map(n => n.id), open);
  const expandUnder = (id: string, open: boolean) => setOpen([id, ...descendants(ix, id).map(n => n.id)], open);

  function addChild(parentId: string | null, type?: string, afterId: string | null = null) {
    const parent = parentId ? ix.byId.get(parentId) ?? null : null;
    const types = mod.childTypes(parent);
    if (!types.length) { mod.notify('Não é possível criar itens aqui.'); return; }
    if (parentId) setOpen([parentId], true);
    s.set({ draft: { parentId, type: type && types.includes(type) ? type : types[0], afterId }, editing: null, query: '', typeFilter: '' });
  }
  function commitDraft(name: string): boolean {
    const d = useStore.getState().draft;
    if (!d) return true;
    if (!name.trim()) { s.set({ draft: null }); return true; }
    let id = '';
    const done = run(list => {
      const base = { parentId: d.parentId, sortOrder: 0, name: name.trim(), type: d.type, fields: {} };
      id = mod.newId(mod.repository.read(), base, list);
      return op.insert(list, [{ ...base, id }], mod.rules, d.afterId);
    });
    if (done) s.set({ draft: null, selected: [id], focus: id, anchor: id });
    return done;
  }
  function removeSelected() {
    const ids = topLevel(ix, targets()).filter(id => !ix.byId.get(id)!.virtual);
    if (!ids.length) { mod.notify('Selecione ao menos um item.'); return; }
    const trial = op.remove(nodes, ids);
    if (!trial.ok) { mod.notify(trial.error); return; }
    /* a validação vem antes da pergunta: não se confirma o que será recusado */
    const check = mod.toOps(data, nodes, trial.value.nodes);
    if (!check.ok) { mod.notify(check.error); return; }
    const below = trial.value.removed.length - ids.length;
    const what = ids.length === 1 ? `“${ix.byId.get(ids[0])!.name}”` : `${ids.length} itens`;
    if (!mod.confirm(`Excluir ${what}${below ? ` e ${below} ${below === 1 ? 'item' : 'itens'} abaixo` : ''}? É possível desfazer (Ctrl+Z) enquanto a página não for recarregada.`)) return;
    if (run(list => { const r = op.remove(list, ids); return r.ok ? { ok: true, value: r.value.nodes } : r; })) s.set({ selected: [], focus: null });
  }
  const commands = {
    indent: () => {
      const t = targets();
      if (!run(n => op.indent(n, t, mod.rules))) return;
      const now = mod.toNodes(mod.repository.read());
      setOpen(t.map(id => now.find(x => x.id === id)?.parentId).filter((x): x is string => !!x), true);
    },
    outdent: () => run(n => op.outdent(n, targets(), mod.rules)),
    up: () => run(n => op.shift(n, targets(), -1)),
    down: () => run(n => op.shift(n, targets(), 1)),
    remove: removeSelected,
    undo: () => history('undo'),
    redo: () => history('redo'),
  };
  const siblingsAfter = (id: string) => { const n = ix.byId.get(id)!; const list = childrenOf(ix, n.parentId); return list[list.indexOf(id) + 1] ?? null; };

  return { s, data, nodes, ix, numbering, values, rows, selected, targets, run, setOpen, expandAll, expandUnder, addChild, commitDraft, commands, siblingsAfter, filtering: !!match };
}
