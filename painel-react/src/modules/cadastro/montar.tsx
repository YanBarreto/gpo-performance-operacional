import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { TreeGrid } from '../../components/tree-grid/TreeGrid';
import { createGridStore } from '../../stores/treeGrid.store';
import { cadastroModule } from './cadastro.module';
import type { CadastroBridge, CadastroData } from './cadastro.types';

let host: HTMLDivElement | null = null, root: Root | null = null, stamp = 0;
let mod: ReturnType<typeof cadastroModule>;
const store = createGridStore('cadastro');

/** O painel chama a cada atualização; o elemento é reaproveitado, então seleção, rolagem e histórico continuam */
export function montarCadastro(slot: HTMLElement, bridge: CadastroBridge) {
  if (!host) { host = document.createElement('div'); root = createRoot(host); mod = cadastroModule(bridge); }
  slot.appendChild(host);
  flushSync(() => root!.render(<TreeGrid<CadastroData> mod={mod} useStore={store} stamp={++stamp} />));
}
