import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type AriaAttributes, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragMoveEvent } from '@dnd-kit/core';
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type Row } from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight, GripVertical, MoreHorizontal, Plus } from 'lucide-react';
import { move } from '../../engines/hierarchy/hierarchy.operations';
import { DRAFT, useTreeGrid } from '../../hooks/useTreeGrid';
import type { CellContext, GridColumn, MenuAction, TreeModule } from '../../services/tree.module';
import type { Density, GridStore } from '../../stores/treeGrid.store';
import type { TreeNode, TreeRow } from '../../types/tree.types';
import { TreeGridCellEditor } from './TreeGridCellEditor';
import { TreeGridColumnConfig } from './TreeGridColumnConfig';
import { TreeGridContextMenu } from './TreeGridContextMenu';
import { TreeGridToolbar } from './TreeGridToolbar';
import './treeGrid.css';

const HEIGHT: Record<Density, number> = { compacta: 24, normal: 30, ampla: 36 };
const INDENT = 22;
type Zone = 'before' | 'after' | 'inside';
interface Drop { id: string; zone: Zone }

export function TreeGrid<D>({ mod, useStore, stamp }: { mod: TreeModule<D>; useStore: GridStore; stamp: number }) {
  const g = useTreeGrid(mod, useStore, stamp);
  const { s, rows, ix, selected } = g;
  const rowH = HEIGHT[s.density];
  const main = mod.columns[0].id;
  const scroller = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(480);

  useLayoutEffect(() => {
    const el = scroller.current!;
    const measure = () => { if (!el.clientWidth) return; setWidth(el.clientWidth); setHeight(Math.max(280, window.innerHeight - Math.max(150, Math.min(el.getBoundingClientRect().top + window.scrollY, 330)) - 40)); };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el); window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  /* o painel reaproveita o elemento a cada atualização: mantém a rolagem */
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = useStore.getState().scrollTop; }, [stamp]);

  const ctx = (row: TreeRow): CellContext<D> => ({ data: g.data, row, values: g.values.get(row.node.id) ?? {} });

  const defs = useMemo<ColumnDef<TreeRow>[]>(() => [
    { id: 'wbs', header: 'EAP', size: 60, minSize: 48 },
    ...mod.columns.map(c => ({ id: c.id, header: c.header, size: c.width, minSize: 70 })),
    { id: 'acoes', header: '', size: 72, enableResizing: false },
  ], [mod]);
  const movable = mod.columns.slice(1).map(c => c.id);
  const order = [...s.order.filter(id => movable.includes(id)), ...movable.filter(id => !s.order.includes(id))];
  const columnOrder = ['wbs', main, ...order, 'acoes'];
  const table = useReactTable<TreeRow>({
    data: rows, columns: defs, getCoreRowModel: getCoreRowModel(), getRowId: r => r.node.id, columnResizeMode: 'onChange',
    state: { columnOrder, columnVisibility: Object.fromEntries(Object.entries(s.hidden).map(([k, v]) => [k, !v])), columnSizing: s.widths, columnPinning: { left: [], right: [] } },
    onColumnSizingChange: u => s.set(st => ({ widths: typeof u === 'function' ? u(st.widths) : u })),
  });
  const total = table.getTotalSize();
  /* a coluna do nome absorve a sobra de largura */
  const extra = Math.max(0, width - total);
  const sizeOf = (id: string, size: number) => size + (id === main ? extra : 0);
  const stickyOf = (id: string): CSSProperties => {
    if (id === 'acoes') return { position: 'sticky', right: 0, zIndex: 2 };
    if (!s.pinName || (id !== 'wbs' && id !== main)) return {};
    /* em tela estreita só a EAP fica presa: o nome fixo tomaria a largura toda */
    if (id !== 'wbs' && width < 620) return {};
    return { position: 'sticky', left: id === 'wbs' || s.hidden.wbs ? 0 : table.getColumn('wbs')!.getSize(), zIndex: 2 };
  };
  const leafIds = table.getVisibleLeafColumns().map(c => c.id);

  const model = table.getRowModel().rows;
  const virtual = useVirtualizer({ count: model.length, getScrollElement: () => scroller.current, estimateSize: () => rowH, overscan: 12, getItemKey: i => model[i].id });
  useEffect(() => { virtual.measure(); }, [rowH]);
  const draftAt = s.draft ? rows.findIndex(r => r.node.id === DRAFT) : -1;
  useEffect(() => { if (draftAt >= 0) virtual.scrollToIndex(draftAt); }, [draftAt]);

  const focusRow = (id: string, e?: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }) => {
    if (id === DRAFT) return;
    s.set(st => {
      if (e?.shiftKey && st.anchor) {
        const a = rows.findIndex(r => r.node.id === st.anchor), b = rows.findIndex(r => r.node.id === id);
        if (a >= 0 && b >= 0) return { focus: id, selected: rows.slice(Math.min(a, b), Math.max(a, b) + 1).map(r => r.node.id) };
      }
      if (e?.ctrlKey || e?.metaKey) return { focus: id, anchor: id, selected: st.selected.includes(id) ? st.selected.filter(x => x !== id) : [...st.selected, id] };
      return { focus: id, anchor: id, selected: [id] };
    });
  };
  const toGrid = () => scroller.current?.focus({ preventScroll: true });

  const focused = s.focus ? ix.byId.get(s.focus) ?? null : null;
  const childType = focused ? mod.childTypes(focused)[0] : undefined;
  const childLabel = (type: string) => (['cliente', 'Ativo', 'Equipamento'].includes(type) ? 'Novo ' : 'Nova ') + mod.typeLabel(type).toLowerCase();

  const edit = (id: string, col: string) => {
    const node = ix.byId.get(id), c = mod.columns.find(x => x.id === col);
    if (node && c?.editor?.(node)) s.set({ editing: { id, col }, draft: null });
  };

  function clipboardText() {
    const now = useStore.getState();
    const ids = new Set(now.selected.length ? now.selected : now.focus ? [now.focus] : []);
    const cols = leafIds.filter(id => id !== 'acoes');
    const lines = rows.filter(r => ids.has(r.node.id)).map(r => cols.map(id => id === 'wbs' ? r.wbs : mod.columns.find(x => x.id === id)!.text(ctx(r))).join('\t'));
    return [cols.map(id => String(defs.find(d => d.id === id)!.header)).join('\t'), ...lines].join('\n');
  }
  /* colar: uma linha por item; recuo (tabulações ou 2 espaços) cria níveis abaixo do item em foco */
  function paste(text: string) {
    const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim());
    if (!lines.length) return;
    const head = lines[0].split('\t');
    const fromGrid = head[0] === 'EAP';
    const parsed = (fromGrid ? lines.slice(1) : lines).map(l => {
      const cells = l.split('\t');
      if (fromGrid) return { depth: cells[0].split('.').length - 1, name: (cells[1] ?? '').trim(), type: cells[head.indexOf('Tipo')] ?? '' };
      const lead = cells.findIndex(c => c.trim());
      return { depth: lead + Math.floor((cells[lead].length - cells[lead].trimStart().length) / 2), name: cells[lead].trim(), type: (cells[lead + 1] ?? '').trim() };
    }).filter(x => x.name);
    if (!parsed.length) return;
    const min = Math.min(...parsed.map(x => x.depth));
    if (!mod.confirm(`Criar ${parsed.length} ${parsed.length === 1 ? 'item' : 'itens'} ${focused ? 'dentro de “' + focused.name + '”' : 'no primeiro nível'}?`)) return;
    const done = g.run(nodes => {
      let cur = nodes;
      const stack: (string | null)[] = [focused?.id ?? null];
      for (const p of parsed) {
        const depth = Math.min(p.depth - min, stack.length - 1);
        const parentId = stack[depth];
        const parent = parentId ? cur.find(n => n.id === parentId) ?? null : null;
        const types = mod.childTypes(parent);
        if (!types.length) return { ok: false, error: `Não é possível colar “${p.name}” neste nível.` };
        const type = types.find(t => mod.typeLabel(t).toLowerCase() === p.type.trim().toLowerCase()) ?? types[0];
        const draft = { parentId, sortOrder: 0, name: p.name, type, fields: {} };
        const node = { ...draft, id: mod.newId(mod.repository.read(), draft, cur) };
        const why = mod.rules.canBeChild(node, parent);
        if (why) return { ok: false, error: why };
        cur = [...cur, node];
        stack.length = depth + 1; stack.push(node.id);
      }
      return { ok: true, value: cur };
    });
    if (done && focused) g.setOpen([focused.id], true);
  }

  const actionsFor = (node: TreeNode): MenuAction[] => {
    const types = mod.childTypes(node);
    const kids = (ix.children.get(node.id) ?? []).length > 0;
    const list: MenuAction[] = [];
    if (!node.virtual) list.push({ id: 'edit', label: 'Editar nome (F2)', run: () => edit(node.id, main) });
    if (types.length) list.push({ id: 'child', label: childLabel(types[0]) + ' aqui', run: () => g.addChild(node.id) });
    list.push(...(mod.actions?.(g.data, node, g.nodes, g.run) ?? []));
    if (kids) list.push({ id: 'open', label: 'Expandir este ramo', run: () => g.expandUnder(node.id, true) }, { id: 'close', label: 'Recolher este ramo', run: () => g.expandUnder(node.id, false) });
    if (!node.virtual) list.push(
      { id: 'out', label: 'Elevar nível', run: g.commands.outdent }, { id: 'in', label: 'Rebaixar nível', run: g.commands.indent },
      { id: 'up', label: 'Mover para cima', run: g.commands.up }, { id: 'down', label: 'Mover para baixo', run: g.commands.down },
      { id: 'copy', label: 'Copiar linhas', run: () => { navigator.clipboard?.writeText(clipboardText()).then(() => mod.notify('Linhas copiadas.'), () => mod.notify('O navegador não permitiu copiar. Use Ctrl+C.')); } },
      { id: 'del', label: 'Excluir', danger: true, run: g.commands.remove });
    return list;
  };
  const openMenu = (id: string, x: number, y: number) => { if (id === DRAFT) return; if (!selected.has(id)) focusRow(id); else s.set({ focus: id }); setMenu({ x, y, id }); };
  const closeMenu = useCallback(() => setMenu(null), []);

  function keys(e: KeyboardEvent) {
    if (/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test((e.target as HTMLElement).tagName)) return;
    const i = rows.findIndex(r => r.node.id === s.focus);
    const go = (j: number) => { const k = Math.max(0, Math.min(rows.length - 1, j)); if (rows[k]) { focusRow(rows[k].node.id, { shiftKey: e.shiftKey }); virtual.scrollToIndex(k); } };
    const ctrl = e.ctrlKey || e.metaKey, k = e.key;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (ctrl && k.toLowerCase() === 'z') { done(); if (e.shiftKey) g.commands.redo(); else g.commands.undo(); return; }
    if (ctrl && k.toLowerCase() === 'y') { done(); g.commands.redo(); return; }
    if (ctrl && k.toLowerCase() === 'a') { done(); s.set({ selected: rows.filter(r => !r.node.virtual).map(r => r.node.id) }); return; }
    if (e.altKey && e.shiftKey && (k === 'ArrowRight' || k === 'ArrowLeft')) { done(); if (k === 'ArrowRight') g.commands.indent(); else g.commands.outdent(); return; }
    if (e.altKey && (k === 'ArrowUp' || k === 'ArrowDown')) { done(); if (k === 'ArrowUp') g.commands.up(); else g.commands.down(); return; }
    if (k === 'ArrowDown') { done(); go(i + 1); }
    else if (k === 'ArrowUp') { done(); go(i < 0 ? 0 : i - 1); }
    else if (k === 'Home') { done(); go(0); }
    else if (k === 'End') { done(); go(rows.length - 1); }
    else if (k === 'ArrowRight' && i >= 0) { done(); if (rows[i].hasChildren) { if (rows[i].open) go(i + 1); else g.setOpen([rows[i].node.id], true); } }
    else if (k === 'ArrowLeft' && i >= 0) { done(); if (rows[i].open) g.setOpen([rows[i].node.id], false); else if (rows[i].node.parentId) go(rows.findIndex(r => r.node.id === rows[i].node.parentId)); }
    else if ((k === 'F2' || k === 'Enter') && s.focus) { done(); edit(s.focus, main); }
    else if (k === 'Insert' && s.focus) { done(); g.addChild(s.focus); }
    else if (k === 'Delete') { done(); g.commands.remove(); }
    else if (k === 'Escape') { s.set({ selected: [], focus: null }); }
    else if ((k === 'ContextMenu' || (e.shiftKey && k === 'F10')) && s.focus) { done(); const el = scroller.current!.querySelector(`[data-id="${CSS.escape(s.focus)}"]`)?.getBoundingClientRect(); if (el) openMenu(s.focus, el.left + 120, el.bottom); }
  }

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const dragged = (id: string) => selected.has(id) ? [...selected] : [id];
  const dropFrom = (e: DragMoveEvent | DragEndEvent): Drop | null => {
    const over = e.over;
    if (!over || over.id === e.active.id) return null;
    const node = ix.byId.get(String(over.id));
    if (!node) return null;
    const y = (e.activatorEvent as PointerEvent).clientY + e.delta.y;
    const part = (y - over.rect.top) / over.rect.height;
    const fits = dragged(String(e.active.id)).every(id => { const n = ix.byId.get(id); return n && !mod.rules.canBeChild(n, node); });
    const zone: Zone = fits && (node.virtual || (part > 0.25 && part < 0.75)) ? 'inside' : part < 0.5 ? 'before' : 'after';
    return { id: node.id, zone };
  };
  function dragEnd(e: DragEndEvent) {
    const d = dropFrom(e);
    setDrop(null);
    if (!d) return;
    const target = ix.byId.get(d.id)!;
    const ids = dragged(String(e.active.id));
    const parentId = d.zone === 'inside' ? target.id : target.parentId;
    const before = d.zone === 'inside' ? null : d.zone === 'before' ? target.id : g.siblingsAfter(target.id);
    if (g.run(n => move(n, ids, parentId, before, mod.rules)) && d.zone === 'inside') g.setOpen([target.id], true);
  }

  async function importFile(file: File) {
    try {
      const X = await mod.excel!.load();
      const wb = X.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, blankrows: false });
      const now = mod.repository.read();
      const r = mod.excel!.importRows(now, mod.toNodes(now), sheet);
      if (!r.ok) { mod.notify(r.error); return; }
      if (mod.confirm(r.value.summary)) g.run(() => ({ ok: true, value: r.value.nodes }));
    } catch (err) { mod.notify('Não foi possível ler a planilha: ' + (err as Error).message); }
  }
  async function exportFile() {
    try {
      const X = await mod.excel!.load();
      const all = [...g.numbering.entries()].map(([id, n]) => ({ node: ix.byId.get(id)!, ...n, values: g.values.get(id) ?? {} }));
      const sorted = all.filter(x => x.wbs).sort((a, b) => a.wbs.localeCompare(b.wbs, 'pt-BR', { numeric: true }));
      const aoa = mod.excel!.exportRows(g.data, sorted);
      const sheet = X.utils.aoa_to_sheet(aoa);
      sheet['!cols'] = aoa[0].map((_, i) => ({ wch: i === 1 ? 44 : 18 }));
      const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, sheet, 'EAP');
      X.writeFile(wb, mod.excel!.fileName);
    } catch (err) { mod.notify('Não foi possível exportar: ' + (err as Error).message); }
  }

  const maxLevel = useMemo(() => { let m = 1; g.numbering.forEach(v => { if (v.level > m) m = v.level; }); return m; }, [g.numbering]);
  const acting = g.targets().some(id => !ix.byId.get(id)?.virtual);
  const gridWidth = total + extra;
  const realCount = g.nodes.filter(n => !n.virtual).length;

  const cell = (row: Row<TreeRow>, id: string): ReactNode => {
    const r = row.original, n = r.node;
    if (id === 'wbs') return <span className="kwt-wbs">{r.wbs}</span>;
    if (id === 'acoes') {
      if (n.id === DRAFT) return null;
      const types = mod.childTypes(n);
      return <>
        {types.length > 0 && <button type="button" tabIndex={-1} data-kwt="mais-filho" title={childLabel(types[0]) + ' aqui'} aria-label={childLabel(types[0]) + ' em ' + n.name} onClick={e => { e.stopPropagation(); g.addChild(n.id); }}><Plus size={15} /></button>}
        <button type="button" tabIndex={-1} data-kwt="menu" title="Mais ações" aria-label={'Mais ações de ' + n.name} aria-haspopup="menu" onClick={e => { e.stopPropagation(); const b = e.currentTarget.getBoundingClientRect(); openMenu(n.id, b.right - 220, b.bottom + 2); }}><MoreHorizontal size={15} /></button></>;
    }
    const c = mod.columns.find(x => x.id === id) as GridColumn<D>;
    let content: ReactNode;
    if (n.id === DRAFT) {
      const types = mod.childTypes(n.parentId ? ix.byId.get(n.parentId) ?? null : null);
      if (id === main) content = <TreeGridCellEditor key={DRAFT} value="" label="Nome do novo item" placeholder={'Nome (' + mod.typeLabel(n.type).toLowerCase() + '). Enter grava, Esc cancela'} onCommit={g.commitDraft} onCancel={() => { s.set({ draft: null }); toGrid(); }} />;
      else if (id === 'tipo') content = types.length > 1
        /* o foco continua no nome enquanto se escolhe o tipo */
        ? <span className="kwt-tipos">{types.map(t => <button key={t} type="button" aria-pressed={t === n.type} onMouseDown={e => e.preventDefault()} onClick={e => { e.stopPropagation(); s.set(st => ({ draft: st.draft && { ...st.draft, type: t } })); }}>{mod.typeLabel(t)}</button>)}</span>
        : mod.typeLabel(n.type);
      else content = null;
    } else if (s.editing?.id === n.id && s.editing.col === id) {
      const ed = c.editor!(n)!;
      content = <TreeGridCellEditor value={ed.value} options={ed.options} label={c.header + ' de ' + n.name}
        onCancel={() => { s.set({ editing: null }); toGrid(); }}
        onCommit={v => {
          const done = v.trim() === ed.value || g.run(list => ({ ok: true, value: list.map(x => x.id === n.id ? { ...x, ...c.patch!(x, v.trim()) } : x) }));
          if (done) { s.set({ editing: null }); toGrid(); }
          return done;
        }} />;
    } else content = c.render ? c.render(ctx(r)) : c.text(ctx(r));
    if (id !== main) return content;
    const tags = n.id === DRAFT ? [] : mod.tags?.(ctx(r)) ?? [];
    return <div className="kwt-nome" style={{ paddingLeft: (r.level - 1) * INDENT }}>
      <Grip id={n.id} disabled={!!n.virtual} name={n.name} />
      {r.hasChildren ? <button type="button" tabIndex={-1} className="kwt-tog" aria-label={(r.open ? 'Recolher ' : 'Expandir ') + n.name} onClick={e => { e.stopPropagation(); g.setOpen([n.id], !r.open); toGrid(); }}>{r.open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button> : <span className="kwt-folha" />}
      <span className="kwt-texto">{content}</span>
      {tags.map(t => <span key={t.text} className={'kwt-tag ' + t.tone}>{t.text}</span>)}
    </div>;
  };

  return <div className="kwt">
    <div className="kwt-topo">
      <TreeGridToolbar rootLabel={childLabel(mod.childTypes(null)[0])} childLabel={focused && childType ? childLabel(childType) : null}
        canAct={acting} canUndo={s.undo.length > 0} canRedo={s.redo.length > 0} query={s.query} typeFilter={s.typeFilter} typeFilters={mod.typeFilters}
        level={s.levelOpen} maxLevel={maxLevel} excel={!!mod.excel}
        on={{ addRoot: () => g.addChild(null), addChild: () => { if (focused) g.addChild(focused.id); }, remove: g.commands.remove, outdent: g.commands.outdent, indent: g.commands.indent, up: g.commands.up, down: g.commands.down,
          expand: () => g.expandAll(true), collapse: () => g.expandAll(false), level: n => s.set({ levelOpen: n }), undo: g.commands.undo, redo: g.commands.redo,
          query: v => s.set({ query: v }), typeFilter: v => s.set({ typeFilter: v }), columns: () => setColumnsOpen(v => !v), importFile, exportFile }} />
      {columnsOpen && <TreeGridColumnConfig density={s.density} onDensity={v => s.set({ density: v })} pinName={s.pinName} onClose={() => setColumnsOpen(false)}
        items={columnOrder.filter(id => id !== 'acoes').map(id => ({ id, header: String(defs.find(d => d.id === id)!.header), visible: !s.hidden[id], fixed: id === main }))}
        onVisible={(id, v) => s.set(st => ({ hidden: { ...st.hidden, [id]: !v } }))} onPin={v => s.set({ pinName: v })}
        onMove={(id, dir) => { const list = [...order]; const i = list.indexOf(id), j = i + dir; if (i < 0 || j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; s.set({ order: list }); }}
        onReset={() => s.set({ hidden: {}, order: [], widths: {}, pinName: true, density: 'compacta' })} />}
    </div>
    <DndContext sensors={sensors} onDragMove={e => setDrop(dropFrom(e))} onDragEnd={dragEnd} onDragCancel={() => setDrop(null)}>
      <div ref={scroller} className="kwt-rolagem" role="treegrid" aria-label={mod.label} aria-multiselectable="true" aria-rowcount={model.length} tabIndex={0}
        style={{ maxHeight: height }} onKeyDown={keys} onScroll={e => { const top = e.currentTarget.scrollTop; if (e.currentTarget.isConnected) s.set({ scrollTop: top }); }}
        onCopy={e => { if ((e.target as HTMLElement).tagName === 'INPUT') return; e.preventDefault(); e.clipboardData.setData('text/plain', clipboardText()); mod.notify('Linhas copiadas.'); }}
        onPaste={e => { if ((e.target as HTMLElement).tagName === 'INPUT') return; e.preventDefault(); paste(e.clipboardData.getData('text/plain')); }}>
        <div className="kwt-cab" role="row" style={{ width: gridWidth }}>
          {table.getHeaderGroups()[0].headers.map(h => <div key={h.id} role="columnheader" className={'kwt-c kwt-c-' + h.id + (mod.columns.find(x => x.id === h.id)?.numeric ? ' num' : '')} style={{ width: sizeOf(h.id, h.getSize()), ...stickyOf(h.id) }}>
            {h.id === 'acoes' ? <span className="sr">Ações</span> : flexRender(h.column.columnDef.header, h.getContext())}
            {h.column.getCanResize() && <span className="kwt-redim" role="separator" aria-orientation="vertical" onMouseDown={h.getResizeHandler()} onTouchStart={h.getResizeHandler()} onDoubleClick={() => h.column.resetSize()} />}
          </div>)}
        </div>
        <div style={{ height: virtual.getTotalSize(), width: gridWidth, position: 'relative' }} role="rowgroup">
          {virtual.getVirtualItems().map(v => {
            const row = model[v.index], r = row.original, n = r.node;
            return <Line key={row.id} id={n.id} top={v.start} height={rowH}
              className={'kwt-linha n' + Math.min(r.level, 4) + (n.type === 'grupo' ? ' grupo' : '') + (r.hasChildren ? ' resumo' : '') + (selected.has(n.id) ? ' sel' : '') + (s.focus === n.id ? ' foco' : '') + (drop?.id === n.id ? ' solta-' + drop.zone : '') + (n.id === DRAFT ? ' nova' : '')}
              attrs={{ 'aria-level': r.level, 'aria-selected': selected.has(n.id), 'aria-expanded': r.hasChildren ? r.open : undefined, 'aria-rowindex': v.index + 1 }}
              onClick={e => { focusRow(n.id, e); if (!(e.target as HTMLElement).closest('input,select,button')) toGrid(); }}
              onContextMenu={e => { e.preventDefault(); openMenu(n.id, e.clientX, e.clientY); }}>
              {row.getVisibleCells().map(c => {
                const col = c.column.id, def = mod.columns.find(x => x.id === col);
                const editable = n.id !== DRAFT && !!def?.editor?.(n);
                return <div key={col} role="gridcell" data-col={col} className={'kwt-c kwt-c-' + col + (def?.numeric ? ' num' : '') + (editable ? ' edita' : '')} style={{ width: sizeOf(col, c.column.getSize()), ...stickyOf(col) }}
                  onDoubleClick={() => { if (editable) edit(n.id, col); }}>{cell(row, col)}</div>;
              })}
            </Line>;
          })}
        </div>
        {!model.length && <p className="kwt-vazio">{g.filtering ? 'Nada encontrado. Limpe a pesquisa ou o filtro.' : 'Nenhum registro. Use o botão verde da barra para criar o primeiro.'}</p>}
      </div>
    </DndContext>
    <p className="kwt-rodape" aria-live="polite">{rows.filter(r => !r.node.virtual).length.toLocaleString('pt-BR')} de {realCount.toLocaleString('pt-BR')} registros à mostra{selected.size > 1 ? `, ${selected.size} selecionados` : ''}. Duplo clique edita, a alça arrasta e o botão direito abre o menu.</p>
    {menu && ix.byId.get(menu.id) && <TreeGridContextMenu x={menu.x} y={menu.y} actions={actionsFor(ix.byId.get(menu.id)!)} onClose={closeMenu} />}
  </div>;
}

function Grip({ id, disabled, name }: { id: string; disabled: boolean; name: string }) {
  const d = useDraggable({ id, disabled });
  return <span ref={d.setNodeRef} {...d.listeners} className={'kwt-alca' + (disabled ? ' off' : '')} title={disabled ? undefined : 'Arrastar ' + name} aria-hidden="true"><GripVertical size={14} /></span>;
}

function Line({ id, top, height, className, attrs, children, onClick, onContextMenu }: { id: string; top: number; height: number; className: string; attrs: AriaAttributes; children: ReactNode; onClick(e: MouseEvent): void; onContextMenu(e: MouseEvent): void }) {
  const d = useDroppable({ id, disabled: id === DRAFT });
  return <div ref={d.setNodeRef} role="row" data-id={id} className={className} {...attrs} style={{ top, height }} onClick={onClick} onContextMenu={onContextMenu}>{children}</div>;
}
