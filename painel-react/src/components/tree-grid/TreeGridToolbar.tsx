import { useRef } from 'react';
import { ArrowDown, ArrowUp, ChevronsDownUp, ChevronsUpDown, Columns3, Download, IndentDecrease, IndentIncrease, Plus, Redo2, Search, Trash2, Undo2, Upload, type LucideIcon } from 'lucide-react';

interface Props {
  rootLabel: string; childLabel: string | null;
  canAct: boolean; canUndo: boolean; canRedo: boolean;
  query: string; typeFilter: string; typeFilters: { value: string; label: string }[];
  level: number; maxLevel: number; excel: boolean;
  on: {
    addRoot(): void; addChild(): void; remove(): void; outdent(): void; indent(): void; up(): void; down(): void;
    expand(): void; collapse(): void; level(n: number): void; undo(): void; redo(): void;
    query(v: string): void; typeFilter(v: string): void; columns(): void; importFile(f: File): void; exportFile(): void;
  };
}

function Tool({ icon: Icon, label, tip, onClick, disabled, text, danger }: { icon: LucideIcon; label: string; tip?: string; onClick(): void; disabled?: boolean; text?: boolean; danger?: boolean }) {
  return <button type="button" className={'kwt-tool' + (text ? ' com-texto' : '') + (danger ? ' danger' : '')} title={tip ?? label} aria-label={label} disabled={disabled} onClick={onClick}>
    <Icon size={16} aria-hidden="true" />{text && <span>{label}</span>}</button>;
}

export function TreeGridToolbar(p: Props) {
  const file = useRef<HTMLInputElement>(null);
  return <div className="kwt-barra" role="toolbar" aria-label="Ações da tabela">
    <div className="kwt-grupo">
      <button type="button" className="btn s p kwt-novo" data-kwt="raiz" onClick={p.on.addRoot}><Plus size={14} aria-hidden="true" />{p.rootLabel}</button>
      <button type="button" className="btn s kwt-novo" data-kwt="filho" onClick={p.on.addChild} disabled={!p.childLabel} title={p.childLabel ? 'Criar dentro do item selecionado (Insert)' : 'Selecione um item para criar dentro dele'}><Plus size={14} aria-hidden="true" />{p.childLabel ?? 'Novo item'}</button>
      <Tool icon={Trash2} label="Excluir" tip="Excluir (Delete)" danger disabled={!p.canAct} onClick={p.on.remove} />
    </div>
    <div className="kwt-grupo">
      <Tool icon={IndentDecrease} label="Elevar nível" tip="Elevar nível (Alt+Shift+←)" disabled={!p.canAct} onClick={p.on.outdent} />
      <Tool icon={IndentIncrease} label="Rebaixar nível" tip="Rebaixar nível (Alt+Shift+→)" disabled={!p.canAct} onClick={p.on.indent} />
      <Tool icon={ArrowUp} label="Mover para cima" tip="Mover para cima (Alt+↑)" disabled={!p.canAct} onClick={p.on.up} />
      <Tool icon={ArrowDown} label="Mover para baixo" tip="Mover para baixo (Alt+↓)" disabled={!p.canAct} onClick={p.on.down} />
    </div>
    <div className="kwt-grupo">
      <Tool icon={ChevronsUpDown} label="Expandir tudo" onClick={p.on.expand} />
      <Tool icon={ChevronsDownUp} label="Recolher tudo" onClick={p.on.collapse} />
      <select aria-label="Expandir até o nível" title="Expandir até o nível da EAP" value={p.level} onChange={e => p.on.level(+e.target.value)}>
        <option value={0}>Nível: livre</option>
        {Array.from({ length: p.maxLevel }, (_, i) => i + 1).map(n => <option key={n} value={n}>Até o nível {n}</option>)}
      </select>
    </div>
    <div className="kwt-grupo">
      <Tool icon={Undo2} label="Desfazer" tip="Desfazer (Ctrl+Z)" disabled={!p.canUndo} onClick={p.on.undo} />
      <Tool icon={Redo2} label="Refazer" tip="Refazer (Ctrl+Y)" disabled={!p.canRedo} onClick={p.on.redo} />
    </div>
    <div className="kwt-grupo kwt-busca">
      <label><Search size={14} aria-hidden="true" /><input type="search" value={p.query} placeholder="Pesquisar" aria-label="Pesquisar na tabela" onChange={e => p.on.query(e.target.value)} /></label>
      <select aria-label="Filtrar" value={p.typeFilter} onChange={e => p.on.typeFilter(e.target.value)}>
        <option value="">Todos os registros</option>
        {p.typeFilters.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
      </select>
    </div>
    <div className="kwt-grupo kwt-fim">
      <Tool icon={Columns3} label="Colunas" tip="Configurar colunas e altura das linhas" text onClick={p.on.columns} />
      {p.excel && <>
        <Tool icon={Upload} label="Importar" tip="Importar planilha Excel" text onClick={() => file.current?.click()} />
        <Tool icon={Download} label="Exportar" tip="Exportar para Excel" text onClick={p.on.exportFile} />
        <input ref={file} type="file" accept=".xlsx,.xlsm,.xls,.csv" hidden data-kwt="arquivo" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) p.on.importFile(f); }} />
      </>}
    </div>
  </div>;
}
