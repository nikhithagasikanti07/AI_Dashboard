#!/bin/bash
set -e
echo "🚀 Starting BI Dashboard Backend..."
cd "$(dirname "$0")/backend"

[ ! -d venv ] && python3 -m venv venv && echo "✅ Virtualenv created"
source venv/bin/activate

pip install -r requirements.txt -q
echo "✅ Dependencies installed"

[ ! -f .env ] && cp .env.example .env && echo "⚠️  Created .env from template — add your GEMINI_API_KEY!"

set -a; source .env; set +a

echo "✅ Backend starting → http://localhost:8000"
uvicorn main:app --reload --host 0.0.0.0 --port 8000
