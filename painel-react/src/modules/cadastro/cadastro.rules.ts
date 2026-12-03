import type { TreeNode, TreeRules } from '../../types/tree.types';

export const SEM_CLIENTE = '~sem-cliente';
export const TIPOS_ITEM = ['Subárea', 'Ativo', 'Equipamento'];
export const isItem = (type: string) => !['cliente', 'area', 'grupo'].includes(type);

/** cliente › área › subárea, ativo ou equipamento (os itens podem se encadear em quantos níveis for preciso) */
export const cadastroRules: TreeRules = {
  canBeChild(node: TreeNode, parent: TreeNode | null) {
    if (node.type === 'cliente') return parent ? 'Cliente fica sempre no primeiro nível.' : null;
    if (node.type === 'area') {
      if (parent?.type === 'cliente') return null;
      if (parent?.type === 'grupo' && node.parentId === parent.id) return null;
      return 'Uma área só pode ficar dentro de um cliente.';
    }
    if (parent && (parent.type === 'area' || isItem(parent.type))) return null;
    return 'Subáreas, ativos e equipamentos ficam dentro de uma área.';
  },
};
