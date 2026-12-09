"""Envio do e-mail com o código de acesso, na identidade visual da KW Brasil.

O SMTP salvo na tela (Configurações → Autenticação, parâmetros do provedor email_codigo)
tem precedência; sem host salvo, valem as variáveis SMTP_* do ambiente (no Docker, o
Mailpit). A senha fica cifrada em parametros.smtp.senha_cifrada.
"""
import os
import smtplib
from email.message import EmailMessage

import segredos

VERDE = "#004E35"
LARANJA = "#F2A73A"
FUNDO_AVISO = "#EEF5F1"
BORDA = "#D5E3DC"

_HTML = """\
<!doctype html>
<html lang="pt-BR">
<body style="margin:0;padding:0;background:#f4f4f4;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:16px 0;">
<tr><td align="center">
<table role="presentation" width="644" cellpadding="0" cellspacing="0" style="width:644px;max-width:96%;background:#ffffff;font-family:'Segoe UI',Arial,sans-serif;color:#333333;">
  <tr><td style="background:__VERDE__;padding:18px 24px;">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="background:#ffffff;border-radius:6px;padding:6px 12px;font:700 16px 'Segoe UI',Arial,sans-serif;color:#111111;">KW <span style="color:__LARANJA__;">BRASIL</span></td>
      <td style="padding-left:16px;">
        <div style="font:700 22px 'Segoe UI',Arial,sans-serif;color:#ffffff;">C&oacute;digo de acesso</div>
        <div style="font:13px 'Segoe UI',Arial,sans-serif;color:#CFE3DA;">GPO &bull; Performance Operacional &bull; KW Brasil</div>
      </td>
    </tr></table>
  </td></tr>
  <tr><td style="background:__LARANJA__;height:5px;font-size:0;line-height:0;">&nbsp;</td></tr>
  <tr><td style="padding:24px;">
    <p style="margin:0 0 14px;font-size:14px;line-height:1.5;">Ol&aacute;! Use o c&oacute;digo abaixo para entrar no <b style="color:__VERDE__;">GPO &middot; Performance Operacional</b>:</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr><td style="background:__FUNDO__;border-left:4px solid __LARANJA__;padding:16px;text-align:center;">
        <span style="font:700 34px/1 'Segoe UI',Arial,sans-serif;letter-spacing:10px;color:__VERDE__;">__CODIGO__</span>
      </td></tr>
    </table>
    <p style="margin:14px 0 0;font-size:14px;line-height:1.5;">O c&oacute;digo vale por <b style="color:__VERDE__;">__VALIDADE__ minutos</b> e s&oacute; funciona uma vez.</p>
    <p style="margin:10px 0 0;font-size:13px;line-height:1.5;color:#5F6B64;">Se voc&ecirc; n&atilde;o pediu este c&oacute;digo, ignore este e-mail: ningu&eacute;m entra sem ele.</p>
    <p style="margin:22px 0 0;font:700 14px 'Segoe UI',Arial,sans-serif;color:__VERDE__;">Equipe de TI | KW Brasil</p>
  </td></tr>
  <tr><td style="background:__LARANJA__;height:3px;font-size:0;line-height:0;">&nbsp;</td></tr>
  <tr><td style="background:__VERDE__;padding:12px 24px;font-size:12px;color:#ffffff;">D&uacute;vidas? <a href="mailto:suporte@kwbrasil.com.br" style="color:#ffffff;">suporte@kwbrasil.com.br</a></td></tr>
</table>
</td></tr>
</table>
</body>
</html>
"""

_TEXTO = """\
GPO · Performance Operacional — KW Brasil

Seu código de acesso: __CODIGO__

Ele vale por __VALIDADE__ minutos e só funciona uma vez.
Se você não pediu este código, ignore este e-mail.

Equipe de TI | KW Brasil — suporte@kwbrasil.com.br
"""


def parametros_smtp(parametros_provedor: dict) -> dict:
    """Servidor de envio em uso. Pode levantar segredos.ErroDeCifra (senha salva com outro segredo)."""
    smtp = dict(parametros_provedor.get("smtp") or {})
    if smtp.get("host"):   # configurado na tela: é o que vale
        return {
            "host": smtp["host"],
            "porta": int(smtp.get("porta") or 587),
            "starttls": bool(smtp.get("starttls", True)),
            "usuario": smtp.get("usuario") or "",
            "senha": segredos.decifrar(smtp["senha_cifrada"]) if smtp.get("senha_cifrada") else "",
            "remetente": smtp.get("remetente") or "",
            "origem": "tela",
        }
    return {
        "host": os.environ.get("SMTP_HOST") or "",
        "porta": int(os.environ.get("SMTP_PORTA") or 587),
        "starttls": (os.environ.get("SMTP_TLS") or "1") == "1",
        "usuario": os.environ.get("SMTP_USUARIO") or "",
        "senha": os.environ.get("SMTP_SENHA") or "",
        "remetente": os.environ.get("SMTP_REMETENTE") or "",
        "origem": "ambiente" if os.environ.get("SMTP_HOST") else "nenhuma",
    }


def _preencher(modelo: str, codigo: str, validade_min: int) -> str:
    return (modelo
            .replace("__VERDE__", VERDE).replace("__LARANJA__", LARANJA)
            .replace("__FUNDO__", FUNDO_AVISO).replace("__BORDA__", BORDA)
            .replace("__CODIGO__", codigo).replace("__VALIDADE__", str(validade_min)))


def _entregar(msg: EmailMessage, smtp: dict) -> None:
    with smtplib.SMTP(smtp["host"], smtp["porta"], timeout=15) as servidor:
        if smtp["starttls"]:
            servidor.starttls()
        if smtp["usuario"]:
            servidor.login(smtp["usuario"], smtp["senha"])
        servidor.send_message(msg)


def enviar_codigo(destinatario: str, codigo: str, validade_min: int, smtp: dict) -> None:
    msg = EmailMessage()
    msg["From"] = f"GPO · Performance Operacional <{smtp['remetente']}>"
    msg["To"] = destinatario
    msg["Subject"] = f"{codigo} é o seu código de acesso ao GPO"
    msg.set_content(_preencher(_TEXTO, codigo, validade_min))
    msg.add_alternative(_preencher(_HTML, codigo, validade_min), subtype="html")
    _entregar(msg, smtp)


def enviar_teste(destinatario: str, smtp: dict) -> None:
    """E-mail do botão "Enviar e-mail de teste" (Configurações → Autenticação)."""
    msg = EmailMessage()
    msg["From"] = f"GPO · Performance Operacional <{smtp['remetente']}>"
    msg["To"] = destinatario
    msg["Subject"] = "Teste do servidor de e-mail — GPO · Performance Operacional"
    msg.set_content("Este é um teste do servidor de e-mail configurado no GPO · Performance Operacional "
                    f"(servidor {smtp['host']}:{smtp['porta']}). Se você recebeu esta mensagem, o envio "
                    "do código de acesso vai funcionar.\n\nEquipe de TI | KW Brasil")
    _entregar(msg, smtp)
