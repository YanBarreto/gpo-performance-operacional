# Publicar o GPO: servidor corporativo (Docker) atrás do NPM

```
operador (celular, 4G/Wi-Fi) ─┐
coordenação (painel)         ─┴─ HTTPS ─► NPM (TLS) ─► nginx do GPO (:8095) ─► API FastAPI ─► PostgreSQL local
                                                         └─ serve web/ (painel + /campo/)
```

**Fluxo único.** Tudo roda no servidor da empresa: o nginx serve o painel e o app de campo (`/campo/`) e faz proxy da API
(`/api/v1`); a API grava no **PostgreSQL local** (schemas `public` e `sistema`). Não há conexão com Supabase nem publicação em
GitHub Pages. O que foi desativado está em `obsoleto/` (veja `obsoleto/LEIA-ME.md`).

## Quem pode o quê
| | Operador (app de campo) | Administrador (painel) |
|---|---|---|
| Ler cadastros e apontamentos | sim | sim |
| Gravar apontamentos | sim | sim |
| Excluir apontamentos | só os próprios | sim |
| Alterar e excluir cadastros, ver histórico e exportar | não | sim |
| Criar/desativar contas | não | sim (aba *Cadastros › Usuários*) |

As regras são aplicadas **no servidor** (API e banco), não só na tela. Conta desativada perde o acesso na hora. O painel é restrito
aos perfis administrador e visualizador; o operador usa o app de campo.

## 1. Subir o ambiente
1. `copy .env.exemplo .env` e defina um `GPO_SEGREDO` forte (cifra os segredos salvos no banco).
2. `docker compose up -d` → painel em `http://servidor:8095`, e-mails de teste no Mailpit (`http://localhost:8097`), banco no
   Adminer (`:8096`).
3. **As migrações de `supabase/migrations/` são aplicadas automaticamente** pelo serviço `migracoes` a cada
   `docker compose up -d` (a pasta mantém esse nome por compatibilidade; o conteúdo é só SQL do banco do sistema).
   É um container one-shot: roda, aplica o que falta (registro em `public.migracoes`) e termina — **"Exited (0)" no
   `docker compose ps` é o normal**. A API só sobe depois dele. Log: `docker compose logs migracoes`.
   Para publicar uma atualização: `git pull && docker compose up -d`.
4. Entre como `admin` e, em **Configurações**:
   - **Matrículas (PSuite)**: confira a URL, cole o token de login, teste, busque as pessoas no efetivo e **selecione quem terá
     acesso ao /campo/** (a conta de operador é criada/reativada na hora; revogar desativa). Senha padrão do primeiro acesso:
     matrícula + primeiro nome, em minúsculas; o app obriga a trocá-la.
   - **Backup do sistema**: gere o `.gpobak` (configurações + segredos, cifrado por senha) para levar o ambiente a outro servidor.
   - **Autenticação**: configure SMTP, LDAP e/ou Entra ID e teste pelos botões.
   - **Usuários do painel** (Cadastros › Usuários): precadastre os e-mails (administrador / operador / visualizador).
   - **Migração legada**: envie a planilha `TD 1 Am KW ROT ArcelorMittal_CE 2026` (.xlsx) e importe para o banco (transacional,
     idempotente por fonte, com log na tela).
5. Troque a senha padrão do `admin`: `python backend/api/gerar_hash_senha.py` e
   `UPDATE sistema.usuarios SET senha_hash = '<hash>' WHERE email = 'admin';`.

| Forma de entrada | O que é |
|---|---|
| Senha do administrador | Conta local `admin` (hash PBKDF2-SHA256 em `sistema.usuarios`) |
| Rede corporativa (LDAP/AD) | Usuário e senha do domínio, validados no controlador de domínio |
| Código por e-mail | Código de 6 dígitos por SMTP, 10 min, uso único |
| Microsoft (Entra ID) | OIDC com a conta corporativa |
| Matrícula + senha (app de campo) | Conta de operador no PostgreSQL local |

## 2. Usar
1. Entre no painel e libere o acesso dos operadores em **Configurações › Matrículas (PSuite)**.
2. Passe aos operadores o endereço `https://SEU-DOMINIO/campo/`. No celular: abrir o endereço › menu do navegador ›
   **Adicionar à tela inicial**. Com HTTPS o app instala e **abre sem sinal**; o primeiro login precisa de internet.

## 3. Atrás do Nginx Proxy Manager (NPM) e redes lentas (4G, satélite/Starlink, CGNAT)

```
celular (4G/Starlink, CGNAT) ──HTTPS──► NPM (TLS, certificado) ──HTTP──► nginx do GPO (:8095) ──► API
```

O `docker/web/nginx.conf` já vem preparado para esse desenho. O que ele faz, e por quê:

| Ajuste | Motivo |
|---|---|
| `set_real_ip_from` (redes privadas) + `real_ip_header X-Forwarded-For` + `real_ip_recursive on` | Enxerga o IP real de quem chegou pelo NPM e descarta um `X-Forwarded-For` forjado pelo cliente. A API (`_ip`) e a auditoria gravam o IP verdadeiro, não o do NPM. |
| `map` de `X-Forwarded-Proto` | O GPO sabe que o acesso original foi `https`, mesmo falando HTTP com o NPM. |
| `gzip_proxied any` (+ `gzip_http_version 1.0`) | **Sem isso o nginx não comprime pedidos que vêm de proxy** (cabeçalho `Via`). O HTML do app cai de 178 KB para ~54 KB. |
| `Cache-Control: no-cache` (em vez de `no-store`) + ETag | O navegador revalida e recebe `304` (0 byte) quando nada mudou; `no-store` obrigava a baixar tudo a cada abertura. |
| `no-store` só em `/api/` | Respostas de sessão/dados nunca ficam em cache de navegador ou de proxy. |
| `application/manifest+json` | O nginx servia `.webmanifest` como `application/octet-stream`; o navegador pode não tratar o app como instalável. |
| `client_body_timeout`/`send_timeout` 120 s, `proxy_read_timeout` 120 s, `proxy_connect_timeout` 5 s | Tolera upload/download lento, mas falha rápido se a API estiver fora. |
| `log_format gpo` (IP real, `rt=` tempo total, `urt=` tempo da API, `ce=` compressão) | Um cliente lento aparece como `rt` alto com `urt` baixo: o gargalo está na rede do usuário, não no servidor. |

### Configuração do proxy host no NPM
- **Details**: *Scheme* `http`; *Forward Hostname/IP* = IP da máquina onde roda o Docker; *Forward Port* `8095`.
  **Cache Assets: desligado** (o nginx do GPO já controla o cache; o do NPM guardaria `sw.js`/`index.html` por mais tempo que o desejado).
  *Block Common Exploits*: pode ficar ligado. *Websockets*: não é necessário.
- **SSL**: certificado Let's Encrypt, **Force SSL**, **HTTP/2** ligado (HSTS opcional). Se a sua versão do NPM oferecer **HTTP/3 (QUIC)**, ligue: ele se recupera melhor de perda de pacotes (4G/satélite).
- **Advanced** (campo *Custom Nginx Configuration*):
  ```
  proxy_connect_timeout 10s;
  proxy_send_timeout    120s;
  proxy_read_timeout    120s;
  send_timeout          120s;
  client_body_timeout   120s;
  client_max_body_size  40m;
  keepalive_timeout     30s;
  ```
  `keepalive_timeout 30s`: o CGNAT de operadoras 4G e Starlink descarta o mapeamento de conexões ociosas (costuma ser de 30 a 120 s). Se o servidor mantiver a conexão aberta por mais tempo, o celular reaproveita uma conexão que já morreu e a requisição fica pendurada. Fechar antes do prazo da operadora obriga o celular a abrir uma conexão nova.
  O NPM já envia `X-Forwarded-For`, `X-Forwarded-Proto` e `X-Real-IP`; não precisa repetir. **Não ative compressão extra no NPM**: o GPO já comprime e o NPM repassa a resposta como veio.
- **Não aplique limite de requisições, fail2ban ou lista de bloqueio por IP no NPM para este host.** Em CGNAT (operadoras 4G e Starlink) centenas de pessoas compartilham o mesmo IP público; bloquear um IP bloqueia todas. O próprio GPO limita por *matrícula* (5 erros em 5 min).
- No `.env`, com HTTPS pelo NPM como única entrada: `GPO_COOKIE_SEGURO=1`. Atenção: com isso o cookie de sessão só é aceito por `https://`; quem abrir `http://IP:8095` direto não consegue entrar. Se precisar manter o acesso interno por HTTP, deixe `0`.
- Para só o NPM alcançar a porta do GPO, publique-a apenas no IP da máquina que o NPM usa (`GPO_WEB_ENDERECO=<ip>` no `.env`) ou restrinja a porta `8095` no firewall do host à origem do NPM. O `real_ip` confia em `X-Forwarded-For` vindo de rede privada.

### O que o app de campo faz com rede ruim (`web/gpo-supabase.js`, `web/campo/`)
- Cada chamada tem limite de **30 s sem receber nenhum byte** (e teto de 3 min): conexão "meio aberta" deixa de travar a sincronização; download lento mas vivo não é cortado.
- Falhas seguidas espaçam as tentativas (20 s, 40 s, 80 s, até 2 min). Ação do usuário, volta do sinal e novo registro tentam na hora.
- A tela mostra a **causa**: *tempo esgotado*, *sem conexão*, *HTTP 5xx* ou *resposta de proxy*. Um `403`/`502` em HTML (NPM, operadora) **não** encerra a sessão do operador; só um erro JSON da própria API encerra.
- O service worker abre o app pela cópia guardada se a rede não responder em **3,5 s** (ou devolver 5xx) e atualiza a cópia em segundo plano. Ele nunca guarda respostas de `/api/`.
- Os dados continuam salvos no aparelho e seguem sozinhos quando a conexão volta.

### Como conferir que está tudo certo
```
# comprimido, com rótulos corretos (deve mostrar Content-Encoding: gzip e Vary: Accept-Encoding)
curl -sI -H "Accept-Encoding: gzip" https://SEU-DOMINIO/campo/
curl -sI https://SEU-DOMINIO/campo/manifest.webmanifest        # Content-Type: application/manifest+json
curl -sI -H 'If-None-Match: <ETag recebido>' https://SEU-DOMINIO/campo/   # HTTP 304
docker compose logs -f web      # IP real do usuário (não o do NPM), rt= alto = rede lenta do cliente, ce=gzip
```
Se um usuário relatar erro, peça a hora aproximada e procure no log do `web` pelo IP dele: se a requisição **nem aparece**, o problema está no caminho (DNS, NPM, operadora); se aparece com `rt` alto e `urt` baixo, é a rede dele. Em tráfego 4G/satélite que passa por VPN/túnel até o NPM, confirme também o **MTU/MSS** (sintoma típico: respostas pequenas funcionam e as grandes travam); reduza o MTU do túnel (ex.: 1400) ou faça *MSS clamping*.

## Rotina
| Tarefa | Como |
|---|---|
| Atualizar o app/painel | Editar `web/` (o nginx serve a pasta montada; o navegador revalida por ETag) e, para a API, `docker compose restart api` |
| Alterar o banco | Novo arquivo em `supabase/migrations/` e aplicar com o `psql` do passo 3 |
| Backup | **Configurações › Backup do sistema** e `docker exec gpo-performance-banco-1 pg_dump -U gpo gpo > gpo.sql` com frequência |
| Excel / Power BI | Conector PostgreSQL ao banco local (porta `GPO_DB_PORTA`, padrão 5441, só no próprio servidor) |
| Testes | `cd tests && npm install && npm test` (regras de acesso e precisão) · `cd painel-react && npm test` |

## Segurança, em resumo
- Sessão em cookie HttpOnly (SameSite=Lax); com HTTPS, `GPO_COOKIE_SEGURO=1`.
- Senhas com PBKDF2-SHA256; segredos de integração cifrados no banco (Fernet, chave `GPO_SEGREDO`).
- Bloqueio após 5 falhas em 5 minutos (por matrícula, não por IP) e auditoria em `sistema.auditoria`.
- Operadores nunca leem histórico, exportação nem lista de contas, e não alteram cadastros (testado em `tests/rls.test.mjs`).

## Limites conhecidos
- A senha de um operador só é trocada por um administrador (não há "esqueci minha senha" automático).
- O banco é local: faça backup. Não há réplica fora do servidor.
