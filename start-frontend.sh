#!/bin/bash
echo "🚀 Starting BI Dashboard Frontend..."
cd "$(dirname "$0")/frontend"
npm install --legacy-peer-deps
echo "✅ Frontend starting → http://localhost:3000"
npm start
