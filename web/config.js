/* Configuração pública do GPO. A chave "anon" é pública por desenho (as regras de acesso do banco protegem os dados).
   No GitHub Pages este arquivo é gerado no deploy a partir das variáveis SUPABASE_URL e SUPABASE_ANON_KEY do repositório. */
window.GPO_CONFIG = {
  // modoApi: o app de campo entra e grava pela API corporativa (conta no PostgreSQL local),
  // sem tocar o Supabase. As chaves abaixo ficam só para o código legado (modo direto/GitHub Pages).
  modoApi: true,
  url: 'https://wjmbdrtjjbagthmutopm.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndqbWJkcnRqamJhZ3RobXV0b3BtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5OTM3MDIsImV4cCI6MjExMTU2OTcwMn0.VbIII4Jn4luo3eFTSzwOE6IRv_VRBWCGALRWnYdGSVk',
  emailDominio: ''
};
