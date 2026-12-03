/* formatação usada nas telas em React */
export const pct = v => v == null || isNaN(v) ? '–' : (v * 100).toFixed(1).replace('.', ',') + '%';
export const num = (v, d = 1) => v == null || isNaN(v) ? '–' : v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
