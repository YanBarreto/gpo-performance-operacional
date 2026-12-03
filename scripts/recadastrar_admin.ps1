# Cadastra (ou recadastra) um administrador do painel. Pode rodar quantas vezes precisar:
# se a matricula ja existe, troca a senha, reativa a conta e garante o papel de administrador.
# A chave service_role e a senha sao digitadas na hora (ocultas) e nao sao gravadas em arquivo.
$ErrorActionPreference = 'Stop'
$url     = 'https://wjmbdrtjjbagthmutopm.supabase.co'
$dominio = 'gpo.kwbrasil.com.br'

function Read-Oculto($texto) {
  $s = Read-Host $texto -AsSecureString
  [System.Net.NetworkCredential]::new('', $s).Password
}

$matricula = (Read-Host 'Matricula').Trim()
if ($matricula -notmatch '^[A-Za-z0-9._-]{3,30}$') { throw 'Matricula invalida (3 a 30 caracteres: letras, numeros, ponto, hifen).' }
$nome = (Read-Host 'Nome completo').Trim()
if (-not $nome) { throw 'Informe o nome.' }
$senha = Read-Oculto 'Nova senha (minimo 6 caracteres)'
if ($senha.Length -lt 6) { throw 'A senha precisa ter ao menos 6 caracteres.' }
if ($senha -cne (Read-Oculto 'Repita a senha')) { throw 'As senhas nao conferem.' }
$chave = (Read-Oculto 'Chave service_role (Supabase > Project Settings > API)').Trim()
if (-not $chave) { throw 'Informe a chave service_role.' }

$h = @{ apikey = $chave; Authorization = "Bearer $chave" }
function Invoke-Supabase($metodo, $caminho, $corpo, $extra = @{}) {
  $p = @{ Method = $metodo; Uri = "$url$caminho"; Headers = $h + $extra }
  if ($corpo) {
    $p.Body = [System.Text.Encoding]::UTF8.GetBytes(($corpo | ConvertTo-Json))
    $p.ContentType = 'application/json; charset=utf-8'
  }
  Invoke-RestMethod @p
}

$email = "$($matricula.ToLower())@$dominio"
$conta = $null
$pagina = 1
do {
  $lote = @((Invoke-Supabase GET "/auth/v1/admin/users?page=$pagina&per_page=200").users)
  $conta = $lote | Where-Object { $_.email -eq $email } | Select-Object -First 1
  $pagina++
} while (-not $conta -and $lote.Count -eq 200)

if ($conta) {
  $null = Invoke-Supabase PUT "/auth/v1/admin/users/$($conta.id)" @{ password = $senha; ban_duration = 'none' }
  $acao = 'recadastrado (senha trocada)'
} else {
  $conta = Invoke-Supabase POST '/auth/v1/admin/users' @{ email = $email; password = $senha; email_confirm = $true }
  $acao = 'criado'
}

$perfil = @{ user_id = $conta.id; matricula = $matricula; nome = $nome; papel = 'admin'; ativo = $true }
$null = Invoke-Supabase POST '/rest/v1/perfis?on_conflict=user_id' $perfil @{ Prefer = 'resolution=merge-duplicates,return=minimal' }

Write-Host "Administrador $acao. Entre no painel com a matricula $matricula."
