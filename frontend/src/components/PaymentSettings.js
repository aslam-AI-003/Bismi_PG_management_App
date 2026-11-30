import React, { useState, useEffect } from 'react';
import axios from 'axios';
import UpiPay from './UpiPay';

const FIELDS = ['upi_id', 'payment_phone', 'owner_phone', 'hostel_name', 'hostel_address'];

// Owner edits the UPI ID, phone numbers and hostel name without a developer.
function PaymentSettings({ apiUrl }) {
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    axios.get(`${apiUrl}/api/settings`).then(res => {
      const values = Object.fromEntries(FIELDS.map(k => [k, res.data[k] || '']));
      setForm(values);
      setSaved(values);
    }).catch(err => setError(err.response?.data?.error || err.message));
  }, [apiUrl]);

  if (!form) return error ? <div className="login-error">{error}</div> : <div className="loading">Loading...</div>;

  const changed = FIELDS.filter(k => form[k] !== saved[k]);
  const set = (k, v) => { setMessage(''); setForm({ ...form, [k]: v }); };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const body = Object.fromEntries(changed.map(k => [k, form[k].trim()]));
      await axios.put(`${apiUrl}/api/settings`, body);
      const next = { ...form, ...Object.fromEntries(Object.entries(body)) };
      setForm(next);
      setSaved(next);
      setMessage('✅ Saved. Tenants will see the new details.');
    } catch (err) { setError(err.response?.data?.error || err.message); }
    setSaving(false);
  };

  return (
    <div className="page">
      <h2 className="page-title">⚙️ Payment Details</h2>

      <div className="form-card">
        <div className="form-group">
          <label>UPI ID *</label>
          <input type="text" value={form.upi_id} onChange={e => set('upi_id', e.target.value.trim())} placeholder="name@oksbi" autoCapitalize="none" />
          <span className="form-help">Tenants pay to this UPI ID. Check the QR below by scanning it with your own phone: your name should appear.</span>
        </div>
        <div className="form-row">
          <div className="form-group">
            <label>Payment phone</label>
            <input type="tel" value={form.payment_phone} onChange={e => set('payment_phone', e.target.value)} placeholder="10 digit number" />
          </div>
          <div className="form-group">
            <label>WhatsApp number (enquiries)</label>
            <input type="tel" value={form.owner_phone} onChange={e => set('owner_phone', e.target.value)} placeholder="10 digit number" />
          </div>
        </div>
        <div className="form-group">
          <label>Hostel name</label>
          <input type="text" value={form.hostel_name} onChange={e => set('hostel_name', e.target.value)} />
        </div>
        <div className="form-group">
          <label>Address (shown on the public rooms page)</label>
          <input type="text" value={form.hostel_address} onChange={e => set('hostel_address', e.target.value)} />
        </div>
        {error && <div className="login-error">{error}</div>}
        {message && <div className="calculation-box">{message}</div>}
        <button className="btn btn-primary btn-full" onClick={save} disabled={saving || changed.length === 0}>
          {saving ? 'Saving...' : changed.length === 0 ? 'No changes' : 'Save details'}
        </button>
      </div>

      <div className="detail-card">
        <h3 className="section-title">QR preview</h3>
        <p style={{fontSize: '12px', color: '#666'}}>This is the QR tenants see (with their bill amount filled in). Scan it with GPay or PhonePe now to confirm it opens the right account.</p>
        <UpiPay upiId={saved.upi_id} name={saved.hostel_name} />
      </div>
    </div>
  );
}

export default PaymentSettings;
