import type { Doc, DocOp } from '../../types/tree.types';

export interface CadastroData {
  clientes: Doc[]; areas: Doc[]; subareas: Doc[]; contratos: Doc[]; rotinas: Doc[]; impactos: Doc[]; apontamentos: Doc[];
}

/** Funções que o painel (HTML) oferece ao módulo */
export interface CadastroBridge {
  read(): CadastroData;
  apply(ops: DocOp[]): void;
  /** cliente de uma área sem o campo gravado */
  clienteDaArea(area: Doc): string;
  novaRotina(areaId: string): Doc;
  /** situação da área na planta do cliente: 'No mapa', 'Fora do mapa', 'Planta em imagem', 'Sem planta' ou 'Verificando' */
  plantaArea(cliente: Doc | null, nomeArea: string): string;
  planta(cliente: Doc): string;
  abrirFicha(clienteId: string): void;
  abrirRotina(areaId: string): void;
  avisar(message: string): void;
  confirmar(message: string): boolean;
  planilha(): Promise<any>;
}
