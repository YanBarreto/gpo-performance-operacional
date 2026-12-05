"""Cifra reversível para segredos guardados no banco (senha SMTP, client secret do Entra,
bind password do LDAP, senha da conta de serviço do Supabase).

A chave vem de GPO_SEGREDO: se o segredo do ambiente mudar, o que foi cifrado antes
deixa de abrir (ErroDeCifra) e o dado precisa ser cadastrado de novo.
"""
import base64
import hashlib
import os

from cryptography.fernet import Fernet, InvalidToken


class ErroDeCifra(Exception):
    """O valor não pôde ser decifrado (GPO_SEGREDO diferente do usado ao cifrar)."""


def _fernet() -> Fernet:
    segredo = os.environ.get("GPO_SEGREDO", "chave-local-de-teste").encode()
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(segredo).digest()))


def cifrar(texto: str) -> str:
    return _fernet().encrypt(texto.encode()).decode()


def decifrar(cifrado: str) -> str:
    try:
        return _fernet().decrypt(cifrado.encode()).decode()
    except InvalidToken as erro:
        raise ErroDeCifra("segredo diferente do usado para cifrar") from erro
