# -*- coding: utf-8 -*-
"""Gera o hash PBKDF2-SHA256 de uma senha, no formato aceito por sistema.usuarios.senha_hash.

Uso:  python gerar_hash_senha.py            (pede a senha sem mostrar na tela)
      python gerar_hash_senha.py "Senha"    (passa a senha como argumento)

Para trocar a senha do admin:
  UPDATE sistema.usuarios SET senha_hash = '<hash gerado>' WHERE email = 'admin';
"""
import base64
import getpass
import hashlib
import secrets
import sys

senha = sys.argv[1] if len(sys.argv) > 1 else getpass.getpass("Senha: ")
if not senha:
    sys.exit("Informe uma senha.")
salt = secrets.token_bytes(16)
derivado = hashlib.pbkdf2_hmac("sha256", senha.encode(), salt, 600000)
print("pbkdf2_sha256$600000$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(derivado).decode())
