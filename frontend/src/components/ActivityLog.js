import React, { useState, useEffect } from 'react';
import axios from 'axios';

const FILTERS = [['', 'All'], ['admin', 'Admin'], ['tenant', 'Tenants'], ['cron', 'System'], ['unknown', 'Failed logins']];
const ICON = { admin: '🧑‍💼', tenant: '👤', cron: '⏰', unknown: '⚠️' };

// Who did what, newest first.
function ActivityLog({ apiUrl }) {
  const [rows, setRows] = useState([]);
  const [role, setRole] = useState('');
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async (reset, before) => {
    setLoading(true);
    try {
      const res = await axios.get(`${apiUrl}/api/audit`, { params: { limit: 50, role: role || undefined, before } });
      setRows(reset ? res.data.rows : [...rows, ...res.data.rows]);
      setNextBefore(res.data.next_before);
      setError('');
    } catch (err) { setError(err.response?.data?.error || err.message); }
    setLoading(false);
  };

  useEffect(() => { load(true); }, [role]);

  const when = (ts) => new Date(ts).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });

  return (
    <div className="page">
      <div className="page-header"><h2 className="page-title">📝 Activity Log</h2></div>
      <div className="filter-tabs">
        {FILTERS.map(([value, label]) => (
          <button key={label} className={`filter-tab ${role === value ? 'active' : ''}`} onClick={() => setRole(value)}>{label}</button>
        ))}
      </div>

      {error && <div className="login-error">{error}</div>}
      <div className="list">
        {rows.map(r => (
          <div key={r.id} className="list-item">
            <div className="list-item-left">
              <div className="list-avatar">{ICON[r.actor_role] || '•'}</div>
              <div>
                <strong style={{fontSize: '14px'}}>{r.action}</strong>
                <span className="list-subtitle">{r.actor_name || r.actor_role} | {when(r.created_at)}{r.ip ? ` | ${r.ip}` : ''}</span>
              </div>
            </div>
          </div>
        ))}
        {!loading && rows.length === 0 && <p className="empty-text">No activity yet</p>}
      </div>
      {loading && <div className="loading">Loading...</div>}
      {nextBefore && !loading && <button className="btn btn-secondary btn-full" onClick={() => load(false, nextBefore)}>Load more</button>}
    </div>
  );
}

export default ActivityLog;
