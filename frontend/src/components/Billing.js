import React, { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const num = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };
const show = (n) => (n > 0 ? String(n) : '');

const dueText = (iso) => {
  if (!iso) return '10th';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

// One message for the PG WhatsApp group. The owner can edit it before sending.
const groupMessage = ({ hostel, month, year, dueDate }) =>
`🏠 *${hostel}*

Guys 🙏 *${month} ${year}* rent + EB update pannitten.
Ungaloda bill-ah inga check pannunga 👇

🔗 ${window.location.origin}
(Login: phone number + password. Mudhal thadavai-na password = phone number-oda last 4 digits)

📅 Last date: *${dueText(dueDate)}*
💳 Pay panni, app-laye payment screenshot upload pannidunga.

Edhaavadhu doubt-na enkitta kelunga. Thank you 🙏`;

// Owner types rent and EB for every active tenant (grouped by room), then saves all bills at once.
function Billing({ apiUrl }) {
  const now = new Date();
  const [month, setMonth] = useState(MONTHS[now.getMonth()]);
  const [year, setYear] = useState(now.getFullYear());
  const [data, setData] = useState(null);
  const [edits, setEdits] = useState({});          // customer_id -> { rent, eb } as typed
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [msg, setMsg] = useState('');
  const msgKeyRef = useRef(''); // month the group message was built for
  const [showMsg, setShowMsg] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const load = useCallback(async (m, y) => {
    setLoading(true);
    setError('');
    try {
      const res = await axios.get(`${apiUrl}/api/billing/${y}/${m}`);
      setData(res.data);
      const key = `${y}-${m}`;
      if (msgKeyRef.current !== key) {
        msgKeyRef.current = key;
        setMsg(groupMessage({ hostel: res.data.hostel_name, month: m, year: y, dueDate: res.data.due_date }));
      }
      const start = {};
      res.data.rooms.forEach(r => r.tenants.forEach(t => { start[t.customer_id] = { rent: show(t.rent), eb: show(t.eb) }; }));
      setEdits(start);
    } catch (err) { setError(err.response?.data?.error || err.message); }
    setLoading(false);
  }, [apiUrl]);

  useEffect(() => { load(month, year); }, [month, year, load]);

  const tenants = data ? data.rooms.flatMap(r => r.tenants) : [];
  const valueOf = (t) => edits[t.customer_id] || { rent: show(t.rent), eb: show(t.eb) };

  // A row needs saving if it has no bill yet (and something is typed) or an unlocked value changed
  const needsSave = (t) => {
    if (t.rent_locked && t.eb_locked) return false;
    const v = valueOf(t);
    const rent = num(v.rent), eb = num(v.eb);
    if (!t.has_bill) return rent > 0 || eb > 0;
    return (!t.rent_locked && rent !== t.rent) || (!t.eb_locked && eb !== t.eb);
  };
  const pending = tenants.filter(needsSave);
  const dirty = tenants.some(t => {
    const v = valueOf(t);
    return num(v.rent) !== t.rent || num(v.eb) !== t.eb;
  });

  const setField = (id, field, value) => {
    setNotice('');
    setEdits({ ...edits, [id]: { ...edits[id], [field]: value.replace(/[^\d]/g, '') } });
  };

  const goMonth = (delta) => {
    if (dirty && !window.confirm('You have unsaved changes. Leave without saving?')) return;
    const d = new Date(year, MONTHS.indexOf(month) + delta, 1);
    setMonth(MONTHS[d.getMonth()]);
    setYear(d.getFullYear());
  };

  const copyLast = () => {
    if (!window.confirm('Fill every unpaid row with last month\'s rent and EB?')) return;
    const next = { ...edits };
    tenants.forEach(t => {
      if (!t.last) return;
      next[t.customer_id] = {
        rent: t.rent_locked ? next[t.customer_id].rent : show(t.last.rent),
        eb: t.eb_locked ? next[t.customer_id].eb : show(t.last.eb)
      };
    });
    setEdits(next);
  };

  // Enter moves to the next box, like a spreadsheet
  const onEnter = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const boxes = [...document.querySelectorAll('[data-bill-input]:not([disabled])')];
    const next = boxes[boxes.indexOf(e.target) + 1];
    if (next) { next.focus(); next.select(); } else e.target.blur();
  };

  const save = async () => {
    const created = pending.filter(t => !t.has_bill).length;
    if (!window.confirm(`Save ${month} ${year} bills?\n${created} new, ${pending.length - created} changed.`)) return;
    setSaving(true);
    setError('');
    try {
      const rows = tenants.filter(t => !(t.rent_locked && t.eb_locked)).map(t => {
        const v = valueOf(t);
        return { customer_id: t.customer_id, rent: num(v.rent), eb: num(v.eb) };
      });
      const res = await axios.post(`${apiUrl}/api/billing/save`, { month, year, rows });
      const skipped = res.data.skipped.map(s => `${s.name || '#' + s.customer_id}: ${s.reason}`);
      await load(month, year);
      setNotice(`✅ ${res.data.created} created, ${res.data.updated} updated.${skipped.length ? '\n⚠ ' + skipped.join('\n⚠ ') : ''}`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) { setError(err.response?.data?.error || err.message); }
    setSaving(false);
  };

  const copyMsg = async () => {
    try { await navigator.clipboard.writeText(msg); alert('Message copied. Paste it in the PG group.'); }
    catch (e) { window.prompt('Copy this message:', msg); }
  };

  // Publish (tenants can now see the bills), then open WhatsApp so the owner picks the PG group and sends
  const publishAndShare = async (share) => {
    if (pending.length > 0) { alert('Save your changes first.'); return; }
    // Open the tab now (inside the tap) so the browser does not block it after the network call
    const tab = share ? window.open('about:blank', '_blank') : null;
    setPublishing(true);
    setError('');
    try {
      const res = data.counts.drafts > 0 ? await axios.post(`${apiUrl}/api/billing/publish`, { month, year }) : null;
      if (share) {
        const url = `https://wa.me/?text=${encodeURIComponent(msg)}`;
        if (tab) tab.location.href = url; else window.location.href = url;
      }
      if (res) setNotice(`✅ ${res.data.published} bills published. Tenants can see them now.`);
      await load(month, year);
    } catch (err) {
      if (tab) tab.close();
      setError(err.response?.data?.error || err.message);
    }
    setPublishing(false);
  };

  const totals = tenants.reduce((s, t) => {
    const v = valueOf(t);
    return { rent: s.rent + num(v.rent), eb: s.eb + num(v.eb) };
  }, { rent: 0, eb: 0 });

  const badge = (t) => {
    if (t.status === 'Paid') return <span className="bill-badge paid">✅ Paid</span>;
    if (t.status === 'Under Review') return <span className="bill-badge review">🔎 Review</span>;
    if (t.draft) return <span className="bill-badge">📝 Draft</span>;
    if (t.status === 'Pending') return t.seen
      ? <span className="bill-badge review">👁 Seen</span>
      : <span className="bill-badge">○ Not seen</span>;
    return null;
  };

  return (
    <div className="page">
      <h2 className="page-title">🧾 Bills</h2>
      <div className="bill-nav">
        <button onClick={() => goMonth(-1)}>◀</button>
        <strong>{month} {year}</strong>
        <button onClick={() => goMonth(1)}>▶</button>
      </div>
      <button className="btn btn-secondary btn-full" onClick={copyLast} disabled={!data} style={{marginBottom: '12px'}}>📋 Copy last month's amounts</button>

      {error && <div className="login-error" style={{marginBottom: '10px'}}>{error}</div>}
      {notice && <div className="calculation-box" style={{whiteSpace: 'pre-line', marginBottom: '10px'}}>{notice}</div>}
      {loading && <div className="loading">Loading...</div>}

      {!loading && data && data.rooms.length === 0 && <p className="empty-text">No active tenants</p>}

      {!loading && data && (data.counts.drafts > 0 || data.counts.published > 0) && (
        <div className="calculation-box" style={{marginBottom: '12px', background: data.counts.drafts > 0 ? '#fff8e1' : '#e8f5e9'}}>
          {data.counts.drafts > 0 ? (
            <p><strong>📣 {data.counts.drafts} bills ready.</strong> Tenants-ku innum theriyaadhu. Publish panna avanga login-la paarpaanga.</p>
          ) : (
            <p><strong>✅ Published.</strong> 👁 {data.counts.published - data.counts.unseen} of {data.counts.published} tenants bill-ah paathaanga.</p>
          )}
          <button className="btn-sm btn-secondary" style={{margin: '6px 0'}} onClick={() => setShowMsg(!showMsg)}>{showMsg ? 'Hide message' : '✏️ Group message paaru / maathu'}</button>
          {showMsg && <textarea value={msg} onChange={e => setMsg(e.target.value)} rows={11} style={{width: '100%', fontSize: '13px', boxSizing: 'border-box', marginBottom: '6px'}} />}
          <div className="action-buttons">
            <button className="btn btn-primary" disabled={publishing || pending.length > 0} onClick={() => publishAndShare(true)}>
              {publishing ? 'Please wait...' : data.counts.drafts > 0 ? '📣 Publish & share on WhatsApp' : '📱 Share message again'}
            </button>
            {data.counts.drafts > 0 && <button className="btn btn-secondary" disabled={publishing || pending.length > 0} onClick={() => publishAndShare(false)}>Publish only</button>}
            <button className="btn btn-secondary" onClick={copyMsg}>📋 Copy</button>
          </div>
          {pending.length > 0 && <p style={{fontSize: '12px', color: '#b25e00'}}>Munnadi keezha "Save bills" click pannunga.</p>}
        </div>
      )}

      {!loading && data && data.rooms.map(room => (
        <div key={room.room_id ?? 'none'} className="bill-room">
          <h3>🛏️ {room.room_number}</h3>
          {room.tenants.map(t => {
            const v = valueOf(t);
            const rent = num(v.rent), eb = num(v.eb);
            const rentChanged = !t.rent_locked && (t.has_bill ? rent !== t.rent : rent > 0);
            const ebChanged = !t.eb_locked && (t.has_bill ? eb !== t.eb : eb > 0);
            const bigEb = t.last && t.last.eb > 0 && eb > t.last.eb * 2;
            const odd = !t.rent_locked && rent > 0 && t.monthly_rent > 0 && rent !== t.monthly_rent;
            return (
              <div key={t.customer_id} className={`bill-row ${t.rent_locked && t.eb_locked ? 'locked' : ''}`}>
                <div className="bill-top">
                  <span className="bill-name">{t.name}</span>
                  <span style={{display: 'flex', gap: '6px', alignItems: 'center'}}>
                    {badge(t)}
                    {t.whatsapp_link && <a className="btn-sm btn-whatsapp" href={t.whatsapp_link} target="_blank" rel="noreferrer">📱 Remind</a>}
                  </span>
                </div>
                <div className="bill-fields">
                  <div className="bill-field">
                    <label>Rent {t.rent_locked && '🔒'}</label>
                    <input data-bill-input type="text" inputMode="numeric" value={v.rent} disabled={t.rent_locked} className={rentChanged ? 'changed' : ''}
                      onChange={e => setField(t.customer_id, 'rent', e.target.value)} onKeyDown={onEnter} onFocus={e => e.target.select()} />
                  </div>
                  <div className="bill-field">
                    <label>EB {t.eb_locked && '🔒'}</label>
                    <input data-bill-input type="text" inputMode="numeric" value={v.eb} disabled={t.eb_locked} className={ebChanged ? 'changed' : ''}
                      placeholder={t.last && t.last.eb > 0 ? String(t.last.eb) : ''}
                      onChange={e => setField(t.customer_id, 'eb', e.target.value)} onKeyDown={onEnter} onFocus={e => e.target.select()} />
                  </div>
                  <div className="bill-total">{money(rent + eb)}</div>
                </div>
                {bigEb && <div className="bill-hint warn">⚠ EB is more than double last month ({money(t.last.eb)})</div>}
                {odd && <div className="bill-hint warn">Usual rent is {money(t.monthly_rent)}</div>}
                {t.last && !bigEb && !odd && <div className="bill-hint">Last month: rent {money(t.last.rent)}{t.last.eb > 0 ? `, EB ${money(t.last.eb)}` : ''}</div>}
              </div>
            );
          })}
        </div>
      ))}

      {!loading && data && tenants.length > 0 && (
        <div className="bill-bar">
          <div className="sum">
            <span>{tenants.length} tenants</span>
            <span>Rent {money(totals.rent)} + EB {money(totals.eb)}</span>
            <strong>{money(totals.rent + totals.eb)}</strong>
          </div>
          <button className="btn btn-primary" onClick={save} disabled={saving || pending.length === 0}>
            {saving ? 'Saving...' : pending.length === 0 ? 'No changes to save' : `✅ Save bills (${pending.length})`}
          </button>
        </div>
      )}
    </div>
  );
}

export default Billing;
