/* Configuração do GPO. O painel e o app de campo falam só com a API corporativa do próprio servidor (/api/v1),
   atrás do nginx/NPM: não há conexão direta com Supabase nem publicação em GitHub Pages.
   (A configuração antiga, com url/anonKey do Supabase, está em obsoleto/.) */
window.GPO_CONFIG = {
  modoApi: true,
  /* o painel e o app de campo só sincronizam quando há um "servidor" configurado: aqui é o próprio site (a API fica em /api/v1) */
  url: location.origin
};
