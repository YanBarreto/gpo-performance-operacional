import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import Historico from './Historico.jsx';
import Mapa from './Mapa.jsx';
import { receber } from './mapaStore.js';
import './painel.css';

/* O painel HTML calcula os dados (mesmos filtros e regras) e chama montar…() a cada atualização.
   Cada tela reaproveita o próprio elemento, então abas escolhidas e gráficos não reiniciam. */
function tela(Componente, classe) {
  let host = null, root = null;
  return (alvo, dados, acoes) => {
    if (!host) { host = document.createElement('div'); host.className = classe; root = createRoot(host); }
    alvo.appendChild(host);
    flushSync(() => root.render(<Componente d={dados} acoes={acoes} />));
  };
}
export const montarHistorico = tela(Historico, 'hr');   // usa as classes do design system do próprio index.html

/* mapa da planta em ECharts: mesmas mensagens do mapa antigo */
export const montarMapa = tela(({ acoes }) => <Mapa acoes={acoes} />, 'hm');
export const mapaMsg = receber;

/* KW Tree Grid & WBS Engine (TypeScript): cadastro de clientes, áreas, subáreas e ativos */
export { montarCadastro } from './modules/cadastro/montar.tsx';
