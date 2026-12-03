import { z } from 'zod';

export const nameSchema = z.string().trim().min(1, 'Informe o nome.').max(80, 'Use no máximo 80 caracteres.');

/** linha lida de uma planilha ou colada da área de transferência */
export const importRowSchema = z.object({
  wbs: z.string().trim().regex(/^\d+(\.\d+)*$/, 'Código EAP inválido'),
  name: nameSchema,
  type: z.string().trim().max(20).default(''),
  group: z.string().trim().max(80).default(''),
});
export type ImportRow = z.infer<typeof importRowSchema>;
