@echo off
echo ============================================
echo   BI Dashboard - Conversational Analytics
echo ============================================
echo.

REM Start Backend
echo [1/2] Starting Backend on port 8000...
start "BI Backend" cmd /k "cd backend && (if not exist venv python -m venv venv) && call venv\Scripts\activate && pip install -r requirements.txt -q && (if exist .env.example copy .env.example .env) && uvicorn main:app --reload --host 0.0.0.0 --port 8000"

timeout /t 4 /nobreak >nul

REM Start Frontend
echo [2/2] Starting Frontend on port 3000...
start "BI Frontend" cmd /k "cd frontend && npm install --legacy-peer-deps && npm start"

echo.
echo ============================================
echo  Backend:  http://localhost:8000
echo  Frontend: http://localhost:3000
echo  API Docs: http://localhost:8000/docs
echo ============================================
echo.
echo IMPORTANT: Before starting, add your Gemini API key:
echo   1. Copy backend\.env.example to backend\.env
echo   2. Add GEMINI_API_KEY=your_key_here
echo   3. Get key at: https://aistudio.google.com/app/apikey
echo.
pause
