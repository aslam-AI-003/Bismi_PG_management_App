import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { printSettlementReceipt } from '../receipt';

const QUICK_REASONS = ['Damage', 'Cleaning', 'Notice period', 'Key lost'];
const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

// Admin checkout: shows deposit, unpaid dues and deductions, then settles and prints the receipt.
function Checkout({ apiUrl, customerId, onClose, onDone }) {
  const [preview, setPreview] = useState(null);
  const [deductions, setDeductions] = useState([]);
  const [refundMethod, setRefundMethod] = useState('Cash');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    axios.get(`${apiUrl}/api/customers/${customerId}/checkout-preview`)
      .then(res => setPreview(res.data))
      .catch(err => setError(err.response?.data?.error || 'Could not load details'));
  }, [apiUrl, customerId]);

  const addDeduction = (label = '') => setDeductions([...deductions, { label, amount: '' }]);
  const updateDeduction = (i, field, value) => setDeductions(deductions.map((d, idx) => idx === i ? { ...d, [field]: value } : d));
  const removeDeduction = (i) => setDeductions(deductions.filter((_, idx) => idx !== i));

  if (error && !preview) return <div className="form-card"><p className="login-error">{error}</p><button className="btn btn-secondary" onClick={onClose}>Back</button></div>;
  if (!preview) return <div className="loading">Loading...</div>;

  const validDeductions = deductions.filter(d => d.label.trim() && Number(d.amount) > 0).map(d => ({ label: d.label.trim(), amount: Number(d.amount) }));
  const deductionsTotal = validDeductions.reduce((s, d) => s + d.amount, 0);
  const charges = preview.dues_total + deductionsTotal;
  const refund = Math.max(0, preview.deposit - charges);
  const owed = Math.max(0, charges - preview.deposit);
  const blocked = preview.under_review_count > 0;

  const confirm = async () => {
    if (!window.confirm(`Check out ${preview.customer.name}? This cannot be undone.`)) return;
    setSaving(true);
    setError('');
    try {
      const res = await axios.post(`${apiUrl}/api/customers/${customerId}/checkout`, {
        deductions: validDeductions, refund_method: refundMethod, notes, check_out_date: date
      });
      setResult(res.data.settlement);
    } catch (err) { setError(err.response?.data?.error || err.message); }
    setSaving(false);
  };

  if (result) {
    return (
      <div className="form-card">
        <h3>✅ Checkout completed</h3>
        <p style={{margin: '8px 0'}}>{result.balance_due > 0 ? `Tenant must pay ${money(result.balance_due)}` : `Refund to tenant: ${money(result.refund_amount)}`}</p>
        <div className="action-buttons">
          <button className="btn btn-primary" onClick={() => printSettlementReceipt(result)}>🧾 Print / Save PDF</button>
          <button className="btn btn-secondary" onClick={onDone}>Done</button>
        </div>
      </div>
    );
  }

  return (
    <div className="form-card">
      <h3 style={{marginBottom: '8px'}}>🚪 Check Out: {preview.customer.name}</h3>
      <p style={{fontSize: '13px', color: '#666'}}>{preview.customer.room_number} | {preview.customer.bed_number}</p>

      {blocked && <p className="login-error">A payment screenshot is waiting for review. Mark it Paid or Unpaid in Payments first.</p>}

      <div className="detail-card" style={{margin: '12px 0'}}>
        <p><strong>Security deposit held:</strong> {money(preview.deposit)}</p>
        <p><strong>Unpaid rent / dues:</strong> {money(preview.dues_total)}</p>
        {preview.bills.map(b => <p key={b.id} style={{fontSize: '12px', color: '#666', margin: '2px 0 2px 12px'}}>{b.month} {b.year}: {money(b.amount)}</p>)}
      </div>

      <h4 style={{margin: '8px 0'}}>Deductions</h4>
      {deductions.map((d, i) => (
        <div key={i} className="form-row" style={{alignItems: 'center'}}>
          <div className="form-group"><input type="text" placeholder="Reason" value={d.label} onChange={e => updateDeduction(i, 'label', e.target.value)} /></div>
          <div className="form-group"><input type="number" min="0" placeholder="₹" value={d.amount} onChange={e => updateDeduction(i, 'amount', e.target.value)} /></div>
          <button type="button" className="btn-sm btn-danger" onClick={() => removeDeduction(i)}>✕</button>
        </div>
      ))}
      <div style={{display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px'}}>
        {QUICK_REASONS.map(r => <button key={r} type="button" className="btn-sm btn-secondary" onClick={() => addDeduction(r)}>+ {r}</button>)}
        <button type="button" className="btn-sm btn-secondary" onClick={() => addDeduction('')}>+ Other</button>
      </div>

      <div className="calculation-box">
        {owed > 0
          ? <p><strong>Tenant must pay: {money(owed)}</strong></p>
          : <p><strong>Refund to tenant: {money(refund)}</strong></p>}
        <p style={{fontSize: '12px'}}>{money(preview.deposit)} − {money(preview.dues_total)} dues − {money(deductionsTotal)} deductions</p>
      </div>

      <div className="form-row">
        <div className="form-group">
          <label>Check-out date</label>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} />
        </div>
        <div className="form-group">
          <label>Refund method</label>
          <select value={refundMethod} onChange={e => setRefundMethod(e.target.value)}>
            <option>Cash</option><option>UPI</option><option>Bank Transfer</option>
          </select>
        </div>
      </div>
      <div className="form-group">
        <label>Notes</label>
        <input type="text" placeholder="Optional" value={notes} onChange={e => setNotes(e.target.value)} />
      </div>

      {error && <div className="login-error">{error}</div>}
      <div className="action-buttons">
        <button className="btn btn-danger" onClick={confirm} disabled={saving || blocked}>{saving ? 'Saving...' : 'Confirm Checkout'}</button>
        <button className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
      </div>
    </div>
  );
}

export default Checkout;
