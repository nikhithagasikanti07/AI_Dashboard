import React, { useState, useRef, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useDropzone } from 'react-dropzone';
import { Toaster, toast } from 'sonner';
import {
  BarChart, Bar, LineChart, Line, PieChart, Pie, Cell,
  AreaChart, Area, ScatterChart, Scatter,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer
} from 'recharts';
import {
  BarChart2, Upload, Database, MessageSquare, Send, RefreshCw,
  Download, Table2, Clock, Trash2, X, TrendingUp, Users,
  DollarSign, Activity, ChevronLeft, ChevronRight, Sparkles, Bot
} from 'lucide-react';
import './App.css';

const API = process.env.REACT_APP_BACKEND_URL || 'http://localhost:8000';

// Vibrant color palette
const CHART_COLORS = [
  '#2563EB', '#16A34A', '#EA580C', '#9333EA',
  '#DC2626', '#0891B2', '#CA8A04', '#DB2777',
  '#059669', '#7C3AED', '#D97706', '#0284C7',
];

/* ══════════════════════════════════════════════════
   PIE DATA HELPER
   Groups small slices into "Others" so the chart
   never has more than MAX_PIE_SLICES segments.
══════════════════════════════════════════════════ */
const MAX_PIE_SLICES = 7;

function groupPieData(data, nameKey, valueKey) {
  if (!data || data.length === 0) return [];
  const sorted = [...data].sort((a, b) => (b[valueKey] || 0) - (a[valueKey] || 0));
  if (sorted.length <= MAX_PIE_SLICES) return sorted;
  const top    = sorted.slice(0, MAX_PIE_SLICES - 1);
  const rest   = sorted.slice(MAX_PIE_SLICES - 1);
  const others = rest.reduce((sum, d) => sum + (Number(d[valueKey]) || 0), 0);
  return [...top, { [nameKey]: 'Others', [valueKey]: others }];
}

/* ══════════════════════════════════════════════════
   QUERY GENERATOR
══════════════════════════════════════════════════ */
function generateQueries(dataset) {
  if (!dataset) return [
    'Monthly revenue trends', 'Customer growth', 'Revenue by region',
    'Compare revenue vs expenses', 'Profit by month', 'Revenue distribution pie chart',
    'Top months by profit', 'Expenses trend area chart', 'All metrics comparison',
  ];
  const cols    = dataset.columns || [];
  const data    = dataset.data    || [];
  const numCols = cols.filter(c => data[0] && typeof data[0][c] === 'number');
  const strCols = cols.filter(c => data[0] && typeof data[0][c] === 'string');
  const set     = new Set();

  set.add('Show summary statistics of all columns');
  set.add('Show missing values and data quality report');
  if (cols[0]) set.add(`Distribution of ${cols[0]}`);

  numCols.slice(0, 3).forEach(col => {
    set.add(`${col} distribution as bar chart`);
    set.add(`Average ${col} analysis`);
  });

  strCols.slice(0, 3).forEach(col => {
    const uniq = [...new Set(data.slice(0, 100).map(r => r[col]).filter(Boolean))];
    if (uniq.length <= 20) {
      set.add(`${col} breakdown as pie chart`);
      set.add(`Count by ${col}`);
    }
  });

  if (numCols.length >= 2) {
    set.add(`Compare ${numCols[0]} vs ${numCols[1]}`);
    set.add(`Correlation: ${numCols[0]} vs ${numCols[1]} scatter`);
  }
  if (strCols.length && numCols.length) {
    set.add(`${numCols[0]} by ${strCols[0]} bar chart`);
    set.add(`Average ${numCols[0]} per ${strCols[0]}`);
  }
  if (numCols.length >= 3) set.add(`Compare ${numCols[0]}, ${numCols[1]}, ${numCols[2]}`);
  set.add('Find outliers and anomalies');
  set.add('Top 10 rows by highest value');

  return [...set].slice(0, 18);
}

/* ══════════════════════════════════════════════════
   CUSTOM TOOLTIP
══════════════════════════════════════════════════ */
function CustomTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="custom-tooltip">
      {label && <p className="tooltip-label">{String(label)}</p>}
      {payload.map((p, i) => (
        <p key={i} className="tooltip-item" style={{ color: p.color || '#333' }}>
          <span className="tooltip-key">{p.name}:</span>{' '}
          <span className="tooltip-val">
            {typeof p.value === 'number' ? p.value.toLocaleString() : p.value}
          </span>
        </p>
      ))}
    </div>
  );
}

/* ══════════════════════════════════════════════════
   CHART RENDERER
   Fixes:
   • Pie: groups into max 7 slices, no inline labels,
     clean external legend only
   • Bar/Line/Area: angled X-axis for long labels,
     truncated tick text
   • All: readable axis, proper margins
══════════════════════════════════════════════════ */
function ChartRenderer({ chart }) {
  const { type, x_key, y_keys = [], data = [] } = chart;

  // Common axis styles
  const axStyle   = { fill: '#888', fontSize: 11, fontFamily: 'Inter' };
  const gridStyle = { stroke: '#F0F0F0', strokeDasharray: '3 3' };
  const tickFmt   = v => {
    if (typeof v === 'number') return v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v;
    if (typeof v === 'string' && v.length > 12) return v.slice(0, 11) + '…';
    return v;
  };

  const chartProps = {
    data,
    margin: { top: 8, right: 24, left: 0, bottom: 60 },
  };

  // Decide if X labels need angle (more than 6 items or long text)
  const needsAngle = data.length > 6 || data.some(d => String(d[x_key] || '').length > 8);
  const xAxisProps = {
    dataKey: x_key,
    tick: { ...axStyle, textAnchor: needsAngle ? 'end' : 'middle' },
    angle: needsAngle ? -35 : 0,
    height: needsAngle ? 60 : 40,
    interval: 0,
    tickFormatter: v => (typeof v === 'string' && v.length > 14 ? v.slice(0, 13) + '…' : v),
  };

  /* ── PIE ──────────────────────────────────────── */
  if (type === 'pie') {
    const nameKey  = x_key;
    const valueKey = y_keys[0] || 'value';
    const grouped  = groupPieData(data, nameKey, valueKey);

    // Build custom legend
    const renderLegend = () => (
      <div className="pie-legend">
        {grouped.map((entry, i) => (
          <div key={i} className="pie-legend-item">
            <span className="pie-legend-dot" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
            <span className="pie-legend-label">{entry[nameKey]}</span>
            <span className="pie-legend-pct">
              {(() => {
                const total = grouped.reduce((s, d) => s + (Number(d[valueKey]) || 0), 0);
                return total ? `${((Number(entry[valueKey]) / total) * 100).toFixed(1)}%` : '';
              })()}
            </span>
          </div>
        ))}
      </div>
    );

    return (
      <div className="pie-wrap">
        <ResponsiveContainer width="100%" height={260}>
          <PieChart margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
            <Pie
              data={grouped}
              dataKey={valueKey}
              nameKey={nameKey}
              cx="50%" cy="50%"
              outerRadius={110}
              innerRadius={42}
              paddingAngle={2}
              label={false}
            >
              {grouped.map((_, i) => (
                <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} stroke="#fff" strokeWidth={2} />
              ))}
            </Pie>
            <Tooltip
              formatter={(value, name) => [value.toLocaleString(), name]}
              contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #E5E7EB' }}
            />
          </PieChart>
        </ResponsiveContainer>
        {renderLegend()}
      </div>
    );
  }

  /* ── SCATTER ──────────────────────────────────── */
  if (type === 'scatter') {
    return (
      <ResponsiveContainer width="100%" height={300}>
        <ScatterChart margin={{ top: 8, right: 24, left: 0, bottom: 20 }}>
          <CartesianGrid {...gridStyle} />
          <XAxis dataKey={y_keys[0] || x_key} type="number" tick={axStyle} name={y_keys[0] || x_key} tickFormatter={tickFmt} />
          <YAxis dataKey={y_keys[1] || y_keys[0]} type="number" tick={axStyle} tickFormatter={tickFmt} />
          <Tooltip content={<CustomTooltip />} cursor={{ strokeDasharray: '3 3' }} />
          <Scatter data={data} fill={CHART_COLORS[0]} opacity={0.75} />
        </ScatterChart>
      </ResponsiveContainer>
    );
  }

  /* ── LINE ─────────────────────────────────────── */
  if (type === 'line') {
    return (
      <ResponsiveContainer width="100%" height={300}>
        <LineChart {...chartProps}>
          <CartesianGrid {...gridStyle} />
          <XAxis {...xAxisProps} />
          <YAxis tick={axStyle} tickFormatter={tickFmt} width={52} />
          <Tooltip content={<CustomTooltip />} />
          <Legend wrapperStyle={{ paddingTop: 12, fontSize: 12 }} />
          {y_keys.map((k, i) => (
            <Line key={k} type="monotone" dataKey={k}
              stroke={CHART_COLORS[i % CHART_COLORS.length]}
              strokeWidth={2.5} dot={{ r: 4 }} activeDot={{ r: 6 }} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    );
  }

  /* ── AREA ─────────────────────────────────────── */
  if (type === 'area') {
    return (
      <ResponsiveContainer width="100%" height={300}>
        <AreaChart {...chartProps}>
          <defs>
            {y_keys.map((k, i) => (
              <linearGradient key={k} id={`ag${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%"  stopColor={CHART_COLORS[i % CHART_COLORS.length]} stopOpacity={0.2} />
                <stop offset="95%" stopColor={CHART_COLORS[i % CHART_COLORS.length]} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid {...gridStyle} />
          <XAxis {...xAxisProps} />
          <YAxis tick={axStyle} tickFormatter={tickFmt} width={52} />
          <Tooltip content={<CustomTooltip />} />
          <Legend wrapperStyle={{ paddingTop: 12, fontSize: 12 }} />
          {y_keys.map((k, i) => (
            <Area key={k} type="monotone" dataKey={k}
              stroke={CHART_COLORS[i % CHART_COLORS.length]}
              strokeWidth={2.5} fill={`url(#ag${i})`} />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    );
  }

  /* ── BAR (default) ────────────────────────────── */
  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart {...chartProps}>
        <CartesianGrid {...gridStyle} />
        <XAxis {...xAxisProps} />
        <YAxis tick={axStyle} tickFormatter={tickFmt} width={52} />
        <Tooltip content={<CustomTooltip />} />
        <Legend wrapperStyle={{ paddingTop: 12, fontSize: 12 }} />
        {y_keys.map((k, i) => (
          <Bar key={k} dataKey={k}
            fill={CHART_COLORS[i % CHART_COLORS.length]}
            radius={[4, 4, 0, 0]} maxBarSize={56} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

/* ══════════════════════════════════════════════════
   UPLOAD MODAL
══════════════════════════════════════════════════ */
function UploadModal({ onClose, onUploaded }) {
  const [uploading, setUploading] = useState(false);
  const [file, setFile]           = useState(null);
  const onDrop = useCallback(f => f[0] && setFile(f[0]), []);
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop, accept: { 'text/csv': ['.csv'] }, maxFiles: 1,
  });

  const handleUpload = async () => {
    if (!file) return;
    setUploading(true);
    const form = new FormData();
    form.append('file', file);
    try {
      const res = await axios.post(`${API}/api/upload-csv`, form);
      toast.success(`"${res.data.name}" uploaded — ${res.data.row_count} rows`);
      onUploaded(res.data); onClose();
    } catch (e) {
      toast.error('Upload failed: ' + (e.response?.data?.detail || e.message));
    } finally { setUploading(false); }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">Upload Dataset</h3>
          <button className="btn btn-ghost icon-btn" onClick={onClose}><X size={16} /></button>
        </div>
        <div {...getRootProps()} className={`dropzone ${isDragActive ? 'drag' : ''}`}>
          <input {...getInputProps()} />
          <Upload size={32} color={isDragActive ? '#1a1a2e' : '#AAAAAA'} />
          <p className="dropzone-text">
            {isDragActive ? 'Drop the file here' : 'Drag & drop a CSV, or click to browse'}
          </p>
          <p className="dropzone-sub">Supports .csv files up to 50MB</p>
        </div>
        {file && (
          <div className="file-preview">
            <Database size={14} />
            <span className="file-preview-name">{file.name}</span>
            <span className="file-preview-size">{(file.size / 1024).toFixed(1)} KB</span>
          </div>
        )}
        <button onClick={handleUpload} disabled={!file || uploading}
          className="btn btn-primary btn-block mt-16">
          {uploading
            ? <><RefreshCw size={14} className="spin" /> Uploading…</>
            : <><Upload size={14} /> Upload Dataset</>}
        </button>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   DATA PREVIEW TAB
══════════════════════════════════════════════════ */
function DataPreviewTab({ dataset }) {
  const [page, setPage] = useState(0);
  const PER_PAGE = 20;

  if (!dataset) return (
    <div className="empty-state">
      <div className="empty-icon"><Database size={22} color="#AAAAAA" /></div>
      <p className="empty-title">No dataset loaded</p>
      <p className="empty-sub">Load a dataset to preview rows and columns here</p>
    </div>
  );

  const rows       = dataset.data    || [];
  const cols       = dataset.columns || [];
  const totalPages = Math.ceil(rows.length / PER_PAGE);
  const pageRows   = rows.slice(page * PER_PAGE, (page + 1) * PER_PAGE);

  return (
    <div className="preview-wrap">
      {/* Stat cards */}
      <div className="stats-grid">
        {[
          { icon: <Database size={15} />,  label: 'Dataset',    value: dataset.name },
          { icon: <Table2 size={15} />,    label: 'Total Rows', value: dataset.row_count?.toLocaleString() },
          { icon: <BarChart2 size={15} />, label: 'Columns',    value: cols.length },
          { icon: <Clock size={15} />,     label: 'Uploaded',   value: new Date(dataset.uploaded_at).toLocaleDateString() },
        ].map((c, i) => (
          <div key={i} className="stat-card">
            <div className="stat-icon">{c.icon}</div>
            <div>
              <p className="stat-label">{c.label}</p>
              <p className="stat-value">{c.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Column list */}
      <div className="card">
        <div className="card-header">
          <h4 className="card-title">Columns ({cols.length})</h4>
          <button onClick={() => window.open(`${API}/api/dataset/${dataset.id}/export`, '_blank')}
            className="btn btn-outline btn-sm">
            <Download size={12} /> Export CSV
          </button>
        </div>
        <div className="col-pills">
          {cols.map((col, i) => <span key={i} className="col-pill">{col}</span>)}
        </div>
      </div>

      {/* Table */}
      <div className="card">
        <h4 className="card-title mb-16">Data Table</h4>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th className="row-num-th">#</th>
                {cols.map(col => <th key={col}>{col}</th>)}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row, i) => (
                <tr key={i}>
                  <td className="row-num">{page * PER_PAGE + i + 1}</td>
                  {cols.map(col => (
                    <td key={col}>
                      {row[col] == null
                        ? <span className="null-val">null</span>
                        : String(row[col])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="pagination">
            <button onClick={() => setPage(p => Math.max(0, p - 1))}
              disabled={page === 0} className="btn btn-outline btn-sm">
              <ChevronLeft size={13} /> Prev
            </button>
            <span className="page-info">Page {page + 1} / {totalPages}</span>
            <button onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}
              disabled={page === totalPages - 1} className="btn btn-outline btn-sm">
              Next <ChevronRight size={13} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   CHAT HISTORY TAB
══════════════════════════════════════════════════ */
function ChatHistoryTab({ messages, onClear }) {
  const bottomRef = useRef(null);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  if (!messages.length) return (
    <div className="empty-state">
      <div className="empty-icon"><MessageSquare size={22} color="#AAAAAA" /></div>
      <p className="empty-title">No history yet</p>
      <p className="empty-sub">Ask a question to get started</p>
    </div>
  );

  return (
    <div>
      <div className="flex-end mb-16">
        <button onClick={onClear} className="btn btn-outline btn-sm danger-text">
          <Trash2 size={12} /> Clear History
        </button>
      </div>
      <div className="history-wrap">
        {messages.map((msg, i) => (
          <div key={i} className={`hist-row ${msg.role === 'user' ? 'user' : ''}`}>
            <div className={`hist-avatar ${msg.role === 'user' ? 'user-av' : ''}`}>
              {msg.role === 'user' ? '👤' : '🤖'}
            </div>
            <div>
              <div className={`hist-bubble ${msg.role === 'user' ? 'user' : 'bot'}`}>
                {msg.content}
              </div>
              <div className="hist-meta">
                <span className="hist-time">{msg.time}</span>
                {msg.chartsCount > 0 && (
                  <span className="hist-badge">📊 {msg.chartsCount} chart{msg.chartsCount > 1 ? 's' : ''}</span>
                )}
              </div>
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   CHATBOT PANEL
══════════════════════════════════════════════════ */
function ChatbotPanel({ dataset, sessionId, onChartGenerated, onClose }) {
  const welcome = dataset
    ? `Hi! I'm your data assistant 👋\n\nLoaded: ${dataset.name} — ${dataset.row_count?.toLocaleString()} rows, ${dataset.columns?.length} columns.\n\nAsk me anything — I'll generate charts and insights instantly.`
    : `Hi! Please load a dataset first using Load Sample or Upload CSV, then I can answer any question about your data.`;

  const [msgs,    setMsgs]    = useState([{ role: 'bot', text: welcome }]);
  const [input,   setInput]   = useState('');
  const [thinking,setThinking]= useState(false);
  const bottomRef = useRef(null);
  const inputRef  = useRef(null);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs]);
  useEffect(() => { setTimeout(() => inputRef.current?.focus(), 100); }, []);

  const sendMessage = async (text) => {
    const msg = (text || input).trim();
    if (!msg || thinking) return;
    if (!dataset) {
      setMsgs(m => [...m,
        { role: 'user', text: msg },
        { role: 'bot',  text: '⚠️ Please load a dataset first — click Load Sample or Upload CSV in the header.' }
      ]);
      setInput('');
      return;
    }
    setInput('');
    setMsgs(m => [...m, { role: 'user', text: msg }]);
    setThinking(true);
    try {
      const res    = await axios.post(`${API}/api/query`, { prompt: msg, dataset_id: dataset.id, session_id: sessionId });
      const charts = res.data.charts || [];
      const text2  = res.data.interpretation || 'Done! Charts are ready.';
      setMsgs(m => [...m, { role: 'bot', text: text2, charts }]);
      if (charts.length > 0) onChartGenerated(charts, text2);
    } catch (e) {
      setMsgs(m => [...m, { role: 'bot', text: '❌ Error: ' + (e.response?.data?.detail || e.message) }]);
    } finally { setThinking(false); }
  };

  const suggestions = dataset ? generateQueries(dataset).slice(0, 5) : [];

  return (
    <div className="chat-window">
      {/* Header */}
      <div className="chat-header">
        <div className="chat-header-info">
          <div className="chat-avatar"><Bot size={17} color="#fff" /></div>
          <div>
            <p className="chat-header-name">Data Assistant</p>
            <p className="chat-header-status">
              {dataset
                ? `${dataset.name} · ${dataset.row_count?.toLocaleString()} rows`
                : 'No dataset loaded'}
            </p>
          </div>
        </div>
        <button className="chat-close" onClick={onClose}><X size={14} /></button>
      </div>

      {/* Messages */}
      <div className="chat-messages">
        {msgs.map((m, i) => (
          <div key={i} className={`chat-msg-row ${m.role === 'user' ? 'user' : ''}`}>
            {m.role === 'bot' && <div className="chat-msg-avatar">🤖</div>}
            <div>
              <div className={`chat-bubble ${m.role}`}>
                {m.text.split('\n').map((line, j) => (
                  <React.Fragment key={j}>{line}{j < m.text.split('\n').length - 1 && <br />}</React.Fragment>
                ))}
              </div>
              {m.charts?.length > 0 && (
                <div className="chat-chart-badge">
                  ✅ {m.charts.length} chart{m.charts.length > 1 ? 's' : ''} ready on Dashboard
                </div>
              )}
            </div>
          </div>
        ))}
        {thinking && (
          <div className="chat-msg-row">
            <div className="chat-msg-avatar">🤖</div>
            <div className="chat-bubble bot">
              <div className="typing-dots">
                <span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" />
              </div>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Suggestions */}
      {suggestions.length > 0 && msgs.length <= 1 && (
        <div className="chat-suggestions">
          {suggestions.map((q, i) => (
            <button key={i} className="chat-suggestion-btn" onClick={() => sendMessage(q)}>{q}</button>
          ))}
        </div>
      )}

      {/* Input */}
      <div className="chat-input-row">
        <input
          ref={inputRef}
          className="chat-input"
          placeholder="Ask anything about your data…"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } }}
          disabled={thinking}
        />
        <button className="chat-send-btn" onClick={() => sendMessage()} disabled={!input.trim() || thinking}>
          {thinking ? <RefreshCw size={15} className="spin" /> : <Send size={15} />}
        </button>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   MAIN APP
══════════════════════════════════════════════════ */
export default function App() {
  const [activeTab,      setActiveTab]      = useState('dashboard');
  const [dataset,        setDataset]        = useState(null);
  const [charts,         setCharts]         = useState([]);
  const [interpretation, setInterpretation] = useState('');
  const [query,          setQuery]          = useState('');
  const [loading,        setLoading]        = useState(false);
  const [sessionId]                         = useState(() => 'sess-' + Date.now());
  const [messages,       setMessages]       = useState([]);
  const [showUpload,     setShowUpload]     = useState(false);
  const [showChatbot,    setShowChatbot]    = useState(false);
  const [sampleQueries,  setSampleQueries]  = useState(generateQueries(null));
  const inputRef = useRef(null);

  useEffect(() => { setSampleQueries(generateQueries(dataset)); }, [dataset]);

  const kpis = React.useMemo(() => {
    if (!dataset?.data?.length) return [];
    const last    = dataset.data[dataset.data.length - 1];
    const numCols = dataset.columns.filter(c => typeof dataset.data[0][c] === 'number').slice(0, 4);
    const icons   = [<DollarSign size={16} />, <TrendingUp size={16} />, <Users size={16} />, <Activity size={16} />];
    const colors  = ['#2563EB', '#16A34A', '#EA580C', '#9333EA'];
    const bgs     = ['#EFF6FF', '#F0FDF4', '#FFF7ED', '#FAF5FF'];
    return numCols.map((col, i) => ({ col, last: last[col], icon: icons[i], color: colors[i], bg: bgs[i] }));
  }, [dataset]);

  const loadSample = async () => {
    try {
      const res  = await axios.post(`${API}/api/sample-dataset`);
      const full = await axios.get(`${API}/api/dataset/${res.data.id}`);
      setDataset(full.data);
      toast.success('Sample dataset loaded — 12 months of sales data');
    } catch (e) { toast.error('Failed: ' + (e.response?.data?.detail || e.message)); }
  };

  const handleUploaded = async (info) => {
    try {
      const full = await axios.get(`${API}/api/dataset/${info.id}`);
      setDataset(full.data);
    } catch { setDataset({ ...info, data: [] }); }
    setActiveTab('data');
  };

  const submitQuery = async (q) => {
    const prompt = (typeof q === 'string' ? q : query).trim();
    if (!prompt) return;
    if (!dataset) { toast.error('Load a dataset first'); return; }
    if (loading)  return;
    setQuery(''); setLoading(true);
    setMessages(prev => [...prev, {
      role: 'user', content: prompt,
      time: new Date().toLocaleTimeString(), chartsCount: 0,
    }]);
    try {
      const res = await axios.post(`${API}/api/query`, { prompt, dataset_id: dataset.id, session_id: sessionId });
      setCharts(res.data.charts || []);
      setInterpretation(res.data.interpretation || '');
      setActiveTab('dashboard');
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: res.data.interpretation || 'Charts generated.',
        time: new Date().toLocaleTimeString(),
        chartsCount: res.data.charts?.length || 0,
      }]);
      toast.success(`${res.data.charts?.length || 0} chart(s) generated`);
    } catch (e) {
      toast.error('Query failed: ' + (e.response?.data?.detail || e.message));
      setMessages(prev => [...prev, {
        role: 'assistant', content: 'Query failed — please try again.',
        time: new Date().toLocaleTimeString(), chartsCount: 0,
      }]);
    } finally { setLoading(false); }
  };

  const handleChatChart = (newCharts, insight) => {
    setCharts(newCharts); setInterpretation(insight); setActiveTab('dashboard');
  };

  const TABS = [
    { id: 'dashboard', label: 'Dashboard',    icon: <BarChart2 size={13} /> },
    { id: 'data',      label: 'Data Preview', icon: <Table2 size={13} /> },
    { id: 'history',
      label: `Chat History${messages.length ? ` (${messages.length})` : ''}`,
      icon: <MessageSquare size={13} />, badge: messages.length },
  ];

  return (
    <div className="app-wrapper">
      <Toaster position="top-right" richColors />
      {showUpload  && <UploadModal onClose={() => setShowUpload(false)}  onUploaded={handleUploaded} />}
      {showChatbot && (
        <ChatbotPanel dataset={dataset} sessionId={sessionId}
          onChartGenerated={handleChatChart} onClose={() => setShowChatbot(false)} />
      )}

      {/* ── HEADER ─────────────────────────────────── */}
      <header className="header">
        <div className="header-inner">
          <div className="logo">
            <div className="logo-icon"><BarChart2 size={17} color="#fff" /></div>
            <span className="logo-text">BI Dashboard</span>
            {dataset && <span className="dataset-chip">{dataset.name}</span>}
          </div>
          <div className="header-actions">
            <button onClick={() => setShowUpload(true)} className="btn btn-outline">
              <Upload size={13} /> Upload CSV
            </button>
            <button onClick={loadSample} className="btn btn-primary">
              <Sparkles size={13} /> Load Sample
            </button>
          </div>
        </div>
      </header>

      {/* ── MAIN ───────────────────────────────────── */}
      <div className="main-content">

        {/* Search bar */}
        <div className="search-wrap">
          <input
            ref={inputRef}
            className="search-input"
            placeholder="Ask anything about your data… e.g. 'Show price by town as a bar chart'"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitQuery(); } }}
            disabled={loading}
          />
          <button className="search-btn" onClick={() => submitQuery()} disabled={!query.trim() || loading}>
            {loading ? <RefreshCw size={16} className="spin" /> : <Send size={16} />}
          </button>
        </div>

        {/* Query pills */}
        <div className="pills-wrap">
          {sampleQueries.map((q, i) => (
            <button key={i} className="pill" onClick={() => submitQuery(q)} disabled={loading}>{q}</button>
          ))}
        </div>

        {/* Tabs */}
        <div className="tabs-row">
          {TABS.map(tab => (
            <button key={tab.id} className={`tab-btn ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}>
              {tab.icon} {tab.label}
              {tab.badge > 0 && <span className="tab-badge">{tab.badge}</span>}
            </button>
          ))}
        </div>

        {/* ── DASHBOARD ─────────────────────────────── */}
        {activeTab === 'dashboard' && (
          <div>
            {/* KPI cards */}
            {kpis.length > 0 && (
              <div className="kpi-grid">
                {kpis.map((kpi, i) => (
                  <div key={i} className="kpi-card">
                    <div className="kpi-icon" style={{ background: kpi.bg, color: kpi.color }}>{kpi.icon}</div>
                    <div>
                      <p className="kpi-label">{kpi.col}</p>
                      <p className="kpi-value" style={{ color: kpi.color }}>
                        {kpi.last >= 1000
                          ? `${(kpi.last / 1000).toFixed(1)}k`
                          : kpi.last?.toLocaleString()}
                      </p>
                      <p className="kpi-sub">Latest value</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* AI Insight */}
            {interpretation && (
              <div className="insight-box">
                <div className="insight-label"><Sparkles size={12} /> AI Insight</div>
                <p className="insight-text">{interpretation}</p>
              </div>
            )}

            {/* Loading */}
            {loading && (
              <div className="loading-state">
                <RefreshCw size={32} className="spin" color="#888" />
                <p className="loading-text">Analyzing your data…</p>
              </div>
            )}

            {/* Charts grid */}
            {!loading && charts.length > 0 && (
              <div className="charts-grid">
                {charts.map((chart, i) => (
                  <div key={i} className="chart-card">
                    <h4 className="chart-title">{chart.title}</h4>
                    <span className="chart-type-label">{chart.type} chart</span>
                    <ChartRenderer chart={chart} />
                  </div>
                ))}
              </div>
            )}

            {/* Empty — dataset loaded, no query */}
            {!loading && !charts.length && dataset && (
              <div className="empty-state">
                <div className="empty-icon"><BarChart2 size={22} color="#AAAAAA" /></div>
                <p className="empty-title">Ready to visualize</p>
                <p className="empty-sub">Type a question in the search bar or click any pill below</p>
              </div>
            )}

            {/* Empty — no dataset */}
            {!loading && !dataset && (
              <div className="empty-state">
                <div className="empty-icon"><Database size={22} color="#AAAAAA" /></div>
                <p className="empty-title">No dataset loaded</p>
                <p className="empty-sub">
                  Click <strong>Load Sample</strong> for demo data, or{' '}
                  <strong>Upload CSV</strong> to use your own file
                </p>
                <div className="empty-actions">
                  <button onClick={loadSample}            className="btn btn-primary"><Sparkles size={13} /> Load Sample</button>
                  <button onClick={() => setShowUpload(true)} className="btn btn-outline"><Upload size={13} /> Upload CSV</button>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'data'    && <DataPreviewTab  dataset={dataset} />}
        {activeTab === 'history' && <ChatHistoryTab  messages={messages} onClear={() => setMessages([])} />}
      </div>

      {/* ── CHATBOT FAB ──────────────────────────────── */}
      {!showChatbot && (
        <button className="chat-fab" onClick={() => setShowChatbot(true)}>
          <Bot size={24} />
          {messages.length > 0 && (
            <span className="chat-fab-badge">{messages.length}</span>
          )}
        </button>
      )}
    </div>
  );
}