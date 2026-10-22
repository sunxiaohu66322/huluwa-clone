@echo off
chcp 65001 >nul
title 微上微采集助手
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js，请先安装 Node.js 18 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)

rem 服务已在跑（18802 在监听）→ 只把界面打开，不重复启动，避免端口占用报错
netstat -ano | findstr /C:"127.0.0.1:18802" | findstr /I "LISTENING" >nul
if not errorlevel 1 (
  echo 服务已在运行，正在打开界面…
  start "" "http://127.0.0.1:18802/"
  exit /b 0
)

node app.js
if errorlevel 1 pause
