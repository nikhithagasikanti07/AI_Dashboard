from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
import pandas as pd
import numpy as np
import json
import os
import uuid
import io
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel
from pymongo import MongoClient
import google.generativeai as genai

app = FastAPI(title="BI Dashboard API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# MongoDB
MONGO_URL = os.getenv("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = os.getenv("DB_NAME", "bi_dashboard")

try:
    mongo_client = MongoClient(MONGO_URL, serverSelectionTimeoutMS=3000)
    mongo_client.server_info()
    db = mongo_client[DB_NAME]
    datasets_col = db["datasets"]
    queries_col = db["queries"]
    print("✅ MongoDB connected")
    USE_MONGO = True
except Exception as e:
    print(f"⚠️  MongoDB not available ({e}), using in-memory storage")
    USE_MONGO = False
    _memory_datasets = {}
    _memory_queries = {}

# Gemini AI
GEMINI_KEY = os.getenv("GEMINI_API_KEY", "")
gemini_model = None
if GEMINI_KEY:
    genai.configure(api_key=GEMINI_KEY)
    gemini_model = genai.GenerativeModel("gemini-1.5-flash")
    print("✅ Gemini AI configured")
else:
    print("⚠️  No GEMINI_API_KEY set — will use fallback chart generation")


# ─── MODELS ──────────────────────────────────────────────
class QueryRequest(BaseModel):
    prompt: str
    dataset_id: str
    session_id: Optional[str] = None


# ─── STORAGE HELPERS ─────────────────────────────────────
def save_dataset(ds: dict):
    if USE_MONGO:
        datasets_col.replace_one({"id": ds["id"]}, ds, upsert=True)
    else:
        _memory_datasets[ds["id"]] = ds

def get_dataset(dataset_id: str):
    if USE_MONGO:
        return datasets_col.find_one({"id": dataset_id}, {"_id": 0})
    return _memory_datasets.get(dataset_id)

def list_datasets():
    if USE_MONGO:
        return list(datasets_col.find({}, {"_id": 0, "data": 0}))
    return [{k: v for k, v in ds.items() if k != "data"} for ds in _memory_datasets.values()]

def save_query(q: dict):
    if USE_MONGO:
        queries_col.insert_one({**q, "_id": q["id"]})
    else:
        _memory_queries[q["id"]] = q

def get_session_queries(session_id: str):
    if USE_MONGO:
        return list(queries_col.find({"session_id": session_id}, {"_id": 0}).sort("created_at", 1))
    return [q for q in _memory_queries.values() if q.get("session_id") == session_id]


# ─── CHART GENERATION ────────────────────────────────────
def generate_charts_fallback(prompt: str, df: pd.DataFrame) -> dict:
    """Fallback chart generation without AI."""
    prompt_lower = prompt.lower()
    num_cols = df.select_dtypes(include=[np.number]).columns.tolist()
    str_cols = df.select_dtypes(include=["object"]).columns.tolist()
    all_cols = df.columns.tolist()
    
    charts = []
    
    # Detect chart type from prompt
    if "pie" in prompt_lower or "proportion" in prompt_lower or "distribution" in prompt_lower:
        chart_type = "pie"
    elif "line" in prompt_lower or "trend" in prompt_lower or "over time" in prompt_lower or "growth" in prompt_lower:
        chart_type = "line"
    elif "area" in prompt_lower or "cumulative" in prompt_lower:
        chart_type = "area"
    elif "scatter" in prompt_lower or "correlation" in prompt_lower:
        chart_type = "scatter"
    else:
        chart_type = "bar"
    
    # Pick x axis
    x_col = str_cols[0] if str_cols else all_cols[0]
    
    # Pick y axes
    y_cols = num_cols[:3] if num_cols else [all_cols[1]] if len(all_cols) > 1 else []
    
    if not y_cols:
        return {"charts": [], "interpretation": "No numeric columns found to visualize."}
    
    chart_data = []
    for _, row in df.iterrows():
        point = {x_col: str(row[x_col])}
        for y in y_cols:
            val = row[y]
            point[y] = float(val) if pd.notna(val) else 0
        chart_data.append(point)
    
    charts.append({
        "type": chart_type,
        "title": f"{', '.join(y_cols)} by {x_col}",
        "x_key": x_col,
        "y_keys": y_cols,
        "data": chart_data
    })
    
    # Summary stats for insight
    stats = []
    for col in y_cols:
        stats.append(f"{col}: avg={df[col].mean():.1f}, max={df[col].max():.1f}, min={df[col].min():.1f}")
    
    return {
        "charts": charts,
        "interpretation": f"Showing {', '.join(y_cols)} by {x_col}. " + " | ".join(stats)
    }


def generate_charts_gemini(prompt: str, df: pd.DataFrame, session_history: list) -> dict:
    """Use Gemini AI to generate charts."""
    
    # Build data context
    num_cols = df.select_dtypes(include=[np.number]).columns.tolist()
    str_cols = df.select_dtypes(include=["object"]).columns.tolist()
    sample = df.head(5).to_dict(orient="records")
    
    # Build history context
    history_str = ""
    if session_history:
        history_str = "\n\nPrevious queries in this session:\n"
        for h in session_history[-3:]:
            history_str += f"- User asked: {h.get('prompt', '')}\n"
    
    system_prompt = f"""You are a BI dashboard AI. Given a dataset and a user query, return a JSON config for charts.

Dataset info:
- Columns: {df.columns.tolist()}
- Numeric columns: {num_cols}
- Text/category columns: {str_cols}
- Row count: {len(df)}
- Sample rows: {json.dumps(sample, default=str)}
{history_str}

User query: "{prompt}"

Return ONLY valid JSON (no markdown, no explanation) in this exact format:
{{
  "charts": [
    {{
      "type": "bar|line|pie|area|scatter",
      "title": "Chart title",
      "x_key": "column_name_for_x_axis",
      "y_keys": ["col1", "col2"],
      "data": [
        {{"x_col_name": "value", "y_col1": 123, "y_col2": 456}},
        ...
      ]
    }}
  ],
  "interpretation": "2-3 sentence insight about the data"
}}

Rules:
- Use actual column names from the dataset
- For pie charts, use ONE y_key and ONE x_key (category)
- For scatter, x_key and y_keys[0] should both be numeric
- data array should have ALL rows from the dataset (up to 50 rows)
- interpretation should give business insight
- Generate 1-2 charts max
- Choose chart type intelligently based on the query
"""
    
    try:
        response = gemini_model.generate_content(system_prompt)
        text = response.text.strip()
        
        # Strip markdown fences if present
        if text.startswith("```"):
            text = text.split("```")[1]
            if text.startswith("json"):
                text = text[4:]
        text = text.strip()
        
        result = json.loads(text)
        return result
    except Exception as e:
        print(f"Gemini error: {e}")
        return generate_charts_fallback(prompt, df)


# ─── ENDPOINTS ───────────────────────────────────────────
@app.get("/api/datasets")
async def list_datasets_endpoint():
    return list_datasets()


@app.get("/api/dataset/{dataset_id}")
async def get_dataset_endpoint(dataset_id: str):
    ds = get_dataset(dataset_id)
    if not ds:
        raise HTTPException(404, "Dataset not found")
    return ds


@app.post("/api/upload-csv")
async def upload_csv(file: UploadFile = File(...)):
    try:
        content = await file.read()
        df = pd.read_csv(io.BytesIO(content))
        df.columns = [str(c).strip() for c in df.columns]
        
        # Replace NaN with None
        df = df.where(pd.notnull(df), None)
        
        dataset_id = str(uuid.uuid4())
        ds = {
            "id": dataset_id,
            "name": file.filename,
            "columns": df.columns.tolist(),
            "row_count": len(df),
            "data": df.to_dict(orient="records"),
            "uploaded_at": datetime.utcnow().isoformat()
        }
        save_dataset(ds)
        
        return {
            "id": dataset_id,
            "name": file.filename,
            "columns": df.columns.tolist(),
            "row_count": len(df),
            "uploaded_at": ds["uploaded_at"]
        }
    except Exception as e:
        raise HTTPException(500, f"Upload error: {str(e)}")


@app.post("/api/sample-dataset")
async def create_sample_dataset():
    sample_data = [
        {"Month": "Jan", "Revenue": 45000, "Expenses": 30000, "Profit": 15000, "Customers": 120, "Region": "East"},
        {"Month": "Feb", "Revenue": 52000, "Expenses": 32000, "Profit": 20000, "Customers": 138, "Region": "West"},
        {"Month": "Mar", "Revenue": 48000, "Expenses": 31000, "Profit": 17000, "Customers": 145, "Region": "East"},
        {"Month": "Apr", "Revenue": 61000, "Expenses": 34000, "Profit": 27000, "Customers": 162, "Region": "West"},
        {"Month": "May", "Revenue": 55000, "Expenses": 33000, "Profit": 22000, "Customers": 170, "Region": "East"},
        {"Month": "Jun", "Revenue": 67000, "Expenses": 36000, "Profit": 31000, "Customers": 185, "Region": "West"},
        {"Month": "Jul", "Revenue": 72000, "Expenses": 38000, "Profit": 34000, "Customers": 198, "Region": "East"},
        {"Month": "Aug", "Revenue": 68000, "Expenses": 37000, "Profit": 31000, "Customers": 210, "Region": "West"},
        {"Month": "Sep", "Revenue": 75000, "Expenses": 40000, "Profit": 35000, "Customers": 225, "Region": "East"},
        {"Month": "Oct", "Revenue": 80000, "Expenses": 42000, "Profit": 38000, "Customers": 240, "Region": "West"},
        {"Month": "Nov", "Revenue": 85000, "Expenses": 44000, "Profit": 41000, "Customers": 252, "Region": "East"},
        {"Month": "Dec", "Revenue": 92000, "Expenses": 45000, "Profit": 47000, "Customers": 268, "Region": "West"},
    ]
    
    df = pd.DataFrame(sample_data)
    dataset_id = "sample-dataset-2024"
    
    ds = {
        "id": dataset_id,
        "name": "Sample Sales Data 2024.csv",
        "columns": df.columns.tolist(),
        "row_count": len(df),
        "data": sample_data,
        "uploaded_at": datetime.utcnow().isoformat()
    }
    save_dataset(ds)
    
    return {
        "id": dataset_id,
        "name": ds["name"],
        "columns": df.columns.tolist(),
        "row_count": len(df),
        "uploaded_at": ds["uploaded_at"]
    }


@app.post("/api/query")
async def process_query(req: QueryRequest):
    ds = get_dataset(req.dataset_id)
    if not ds:
        raise HTTPException(404, "Dataset not found")
    
    df = pd.DataFrame(ds["data"])
    session_id = req.session_id or str(uuid.uuid4())
    
    # Get session history for context
    session_history = get_session_queries(session_id) if req.session_id else []
    
    try:
        if gemini_model:
            result = generate_charts_gemini(req.prompt, df, session_history)
        else:
            result = generate_charts_fallback(req.prompt, df)
    except Exception as e:
        result = generate_charts_fallback(req.prompt, df)
    
    query_id = str(uuid.uuid4())
    query_record = {
        "id": query_id,
        "session_id": session_id,
        "dataset_id": req.dataset_id,
        "prompt": req.prompt,
        "result": result,
        "created_at": datetime.utcnow().isoformat()
    }
    save_query(query_record)
    
    return {
        "query_id": query_id,
        "session_id": session_id,
        "charts": result.get("charts", []),
        "interpretation": result.get("interpretation", ""),
        "created_at": query_record["created_at"]
    }


@app.get("/api/session/{session_id}/history")
async def get_session_history(session_id: str):
    queries = get_session_queries(session_id)
    return [{"id": q["id"], "prompt": q["prompt"], "charts_count": len(q["result"].get("charts", [])), 
             "interpretation": q["result"].get("interpretation", ""), "created_at": q["created_at"]} 
            for q in queries]


@app.get("/api/dataset/{dataset_id}/export")
async def export_dataset(dataset_id: str):
    ds = get_dataset(dataset_id)
    if not ds:
        raise HTTPException(404, "Dataset not found")
    df = pd.DataFrame(ds["data"])
    output = io.StringIO()
    df.to_csv(output, index=False)
    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={ds['name']}"}
    )


@app.get("/health")
async def health():
    return {"status": "ok", "gemini": bool(gemini_model), "mongodb": USE_MONGO}


@app.get("/")
async def root():
    return {"message": "BI Dashboard API", "docs": "/docs"}
