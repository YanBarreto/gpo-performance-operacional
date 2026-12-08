"""Arquivo de cadastros (dados/cadastros.json): a fonte das listas do app de campo e do painel.

O arquivo guarda, por cadastro (areas, subareas, clientes, contratos, disciplinas, responsaveis,
impactos, rotinas, categorias, config), a lista de registros. Ele é a fonte dos dados:
- ao subir a API, e sempre que o arquivo for alterado à mão, o conteúdo é importado para
  public.docs (que é o que o app de campo baixa pela sincronização): registro novo ou
  diferente é gravado, registro que saiu do arquivo é marcado como excluído;
- o que o painel cadastra, altera ou exclui (sync_push de administrador) é gravado de volta
  no arquivo, na hora, para o arquivo e o banco nunca divergirem;
- os apontamentos NÃO ficam no arquivo (são dados do dia a dia, só no banco).
Sem o arquivo, ele é criado a partir do banco. Um cadastro que vier vazio no arquivo não apaga
o que há no banco (evita perder tudo por um arquivo editado errado).
"""
import json
import logging
import os
import threading

import bd

log = logging.getLogger("gpo.cadastros")

ARQUIVO = os.environ.get("GPO_CADASTROS_ARQUIVO", "/dados/cadastros.json")
FORA_DO_ARQUIVO = ("apontamentos",)
USUARIO = "arquivo cadastros.json"

_trava = threading.RLock()
_visto = None   # (mtime_ns, tamanho) do arquivo na última importação/gravação


def _assinatura():
    try:
        s = os.stat(ARQUIVO)
        return (s.st_mtime_ns, s.st_size)
    except OSError:
        return None


def _ler_arquivo() -> dict | None:
    try:
        with open(ARQUIVO, encoding="utf-8") as f:
            dados = json.load(f)
    except FileNotFoundError:
        return None
    if not isinstance(dados, dict):
        raise ValueError("o arquivo de cadastros precisa ser um objeto {cadastro: [registros]}")
    for loja, lista in dados.items():
        if loja in FORA_DO_ARQUIVO:
            continue
        if not isinstance(lista, list) or any(not isinstance(r, dict) or not r.get("id") for r in lista):
            raise ValueError(f'"{loja}" precisa ser uma lista de registros com "id"')
    return dados


def exportar() -> bool:
    """Banco → arquivo (depois de o painel gravar). Devolve True se o arquivo mudou."""
    global _visto
    with _trava, bd.pool.connection() as con:
        linhas = con.execute(
            "SELECT store, id, data FROM public.docs WHERE NOT deleted AND store <> ALL(%s) "
            "ORDER BY store, id", (list(FORA_DO_ARQUIVO),)).fetchall()
        conteudo: dict[str, list] = {}
        for r in linhas:
            conteudo.setdefault(r["store"], []).append(r["data"])
        texto = json.dumps(conteudo, ensure_ascii=False, indent=1) + "\n"
        try:
            with open(ARQUIVO, encoding="utf-8") as f:
                if f.read() == texto:
                    _visto = _assinatura()
                    return False
        except FileNotFoundError:
            os.makedirs(os.path.dirname(ARQUIVO) or ".", exist_ok=True)
        tmp = ARQUIVO + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(texto)
        os.replace(tmp, ARQUIVO)
        _visto = _assinatura()
        return True


def importar() -> dict:
    """Arquivo → banco. Devolve o resumo {gravados, excluidos}."""
    global _visto
    with _trava:
        dados = _ler_arquivo()
        if dados is None:
            exportar()   # primeira vez: o banco vira o arquivo
            return {"gravados": 0, "excluidos": 0, "criado": True}
        gravados = excluidos = 0
        with bd.pool.connection() as con:
            with con.transaction():
                for loja, lista in dados.items():
                    if loja in FORA_DO_ARQUIVO:
                        continue
                    if not lista:
                        log.warning("cadastros.json: %s vazio; o que há no banco foi mantido", loja)
                        continue
                    for reg in lista:
                        cur = con.execute(
                            "INSERT INTO public.docs (store, id, data, deleted, usuario) "
                            "VALUES (%s, %s, %s::jsonb, false, %s) "
                            "ON CONFLICT (store, id) DO UPDATE SET data = EXCLUDED.data, deleted = false, "
                            "  rev = nextval('docs_rev_seq'), atualizado = now(), usuario = EXCLUDED.usuario "
                            "WHERE public.docs.deleted OR public.docs.data IS DISTINCT FROM EXCLUDED.data",
                            (loja, reg["id"], json.dumps(reg, ensure_ascii=False), USUARIO))
                        gravados += cur.rowcount
                    cur = con.execute(
                        "UPDATE public.docs SET data = NULL, deleted = true, rev = nextval('docs_rev_seq'), "
                        "atualizado = now(), usuario = %s WHERE store = %s AND NOT deleted AND id <> ALL(%s)",
                        (USUARIO, loja, [r["id"] for r in lista]))
                    excluidos += cur.rowcount
        _visto = _assinatura()
        if gravados or excluidos:
            log.info("cadastros.json importado: %s gravados, %s excluídos", gravados, excluidos)
        return {"gravados": gravados, "excluidos": excluidos}


def sincronizar():
    """Chamada antes de a API servir os cadastros: se o arquivo mudou por fora, importa."""
    global _visto
    if _assinatura() != _visto:
        try:
            importar()
        except Exception:   # arquivo com erro de edição não derruba o app: segue o que está no banco
            _visto = _assinatura()   # não tenta de novo até o arquivo mudar outra vez
            log.exception("cadastros.json não foi importado; mantido o conteúdo do banco")


def espelhar():
    """Depois de o painel gravar cadastros no banco: reflete no arquivo."""
    try:
        exportar()
    except Exception:
        log.exception("não consegui gravar %s", ARQUIVO)
