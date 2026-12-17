@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"
title MVB Bot - Minecraft Vida Boa

echo ============================================================
echo   MVB BOT - Minecraft Vida Boa (Discord Components V2)
echo ============================================================
echo.

REM --- 1) Node.js instalado? -------------------------------------------
where node >nul 2>nul
if errorlevel 1 (
  echo [ERRO] Node.js nao foi encontrado no PATH.
  echo        Instale o Node.js 20.18 ou superior em https://nodejs.org
  echo        e execute este arquivo novamente.
  echo.
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node -v') do set "NODE_VERSION=%%v"
echo [1/4] Node.js %NODE_VERSION% detectado.

REM --- 2) Dependencias -------------------------------------------------
if not exist "node_modules\discord.js" (
  echo [2/4] Instalando dependencias ^(npm install^)...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo [ERRO] Falha ao instalar as dependencias. Verifique sua conexao com a internet.
    pause
    exit /b 1
  )
) else (
  echo [2/4] Dependencias ja instaladas.
)

REM --- 3) Arquivo .env -------------------------------------------------
if not exist ".env" (
  echo [3/4] Arquivo .env nao encontrado. Criando a partir de .env.example...
  copy /Y ".env.example" ".env" >nul
  echo.
  echo [ACAO NECESSARIA] Preencha o arquivo .env que acabou de ser aberto:
  echo    - DISCORD_TOKEN      ^(token do bot no Developer Portal^)
  echo    - DISCORD_CLIENT_ID  ^(Application ID^)
  echo    - DISCORD_GUILD_ID   ^(ID do servidor - recomendado^)
  echo    - PANEL_CHANNEL_ID   ^(ID do canal do painel - opcional^)
  echo.
  echo Salve o arquivo e execute start.bat novamente.
  echo.
  start "" notepad ".env"
  pause
  exit /b 0
)

findstr /B /C:"DISCORD_TOKEN=" ".env" >nul
if errorlevel 1 (
  echo [ERRO] DISCORD_TOKEN nao encontrado no .env. Edite o arquivo e tente novamente.
  start "" notepad ".env"
  pause
  exit /b 1
)
echo [3/4] Configuracao .env encontrada.
echo [4/4] Iniciando o bot... ^(Ctrl+C para encerrar^)
echo.

REM --- 4) Executar ------------------------------------------------------
node src\index.js
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if not "%EXIT_CODE%"=="0" (
  echo [ERRO] O bot foi encerrado com codigo %EXIT_CODE%.
  echo        Leia as mensagens acima para identificar o problema.
  echo.
  pause
  exit /b %EXIT_CODE%
)
endlocal
exit /b 0
