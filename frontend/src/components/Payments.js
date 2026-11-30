import React, { useState, useEffect } from 'react';
import axios from 'axios';

function Payments({ apiUrl }) {
  const [payments, setPayments] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [reminderError, setReminderError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [filter, setFilter] = useState('All');
  const [form, setForm] = useState({
    customer_id: '', amount: '', rent_amount: '', eb_amount: '', payment_type: 'Rent + EB',
    payment_method: 'Cash', payment_date: new Date().toISOString().split('T')[0],
    month: new Date().toLocaleString('default', { month: 'long' }),
    year: new Date().getFullYear(), status: 'Paid', notes: ''
  });

  useEffect(() => { fetchPayments(); fetchCustomers(); fetchReminders(); }, []);

  const fetchPayments = async () => {
    try {
      const res = await axios.get(`${apiUrl}/api/payments`);
      setPayments(res.data);
    } catch (err) { console.error(err); }
  };

  const fetchReminders = async () => {
    try {
      const res = await axios.get(`${apiUrl}/api/reminders/pending`);
      setReminders(res.data);
      setReminderError('');
    } catch (err) {
      console.error(err);
      setReminderError(err.response?.data?.error || err.message);
    }
  };

  // Open WhatsApp with the ready message, then remember it so the tenant isn't reminded again too soon
  const sendReminder = async (r) => {
    window.open(r.whatsapp_link, '_blank');
    try {
      await axios.post(`${apiUrl}/api/payments/${r.payment_id}/reminded`);
      fetchReminders();
    } catch (err) { console.error(err); }
  };

  const stageLabel = (r) => {
    if (r.stage === 'overdue') return `🔴 ${r.days} days overdue`;
    if (r.stage === 'due') return '⚠️ Due today';
    return `⏰ Due in ${Math.abs(r.days)} days`;
  };

  const fetchCustomers = async () => {
    try {
      const res = await axios.get(`${apiUrl}/api/customers`);
      setCustomers(res.data.filter(c => c.status === 'Active'));
    } catch (err) { console.error(err); }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const rent = parseFloat(form.rent_amount) || 0;
      const eb = parseFloat(form.eb_amount) || 0;
      const totalAmount = parseFloat(form.amount) || (rent + eb);
      
      await axios.post(`${apiUrl}/api/payments`, {
        ...form,
        amount: totalAmount,
        notes: `Rent: ₹${rent}, EB: ₹${eb}${form.notes ? ' | ' + form.notes : ''}`
      });
      setShowForm(false);
      setForm({
        customer_id: '', amount: '', rent_amount: '', eb_amount: '', payment_type: 'Rent + EB',
        payment_method: 'Cash', payment_date: new Date().toISOString().split('T')[0],
        month: new Date().toLocaleString('default', { month: 'long' }),
        year: new Date().getFullYear(), status: 'Paid', notes: ''
      });
      fetchPayments();
    } catch (err) { alert('Error: ' + (err.response?.data?.error || err.message)); }
  };

  const markAsPaid = async (id) => {
    try {
      await axios.put(`${apiUrl}/api/payments/${id}`, {
        status: 'Paid',
        payment_method: 'Cash',
        payment_date: new Date().toISOString().split('T')[0]
      });
      fetchPayments();
    } catch (err) { alert('Error updating payment'); }
  };

  const reviewPayment = async (id, action) => {
    const label = action === 'paid' ? 'Mark this payment as PAID?' : 'Mark as UNPAID? The screenshot will be removed from this bill.';
    if (!window.confirm(label)) return;
    try {
      await axios.post(`${apiUrl}/api/payments/${id}/review`, { action });
      fetchPayments();
    } catch (err) { alert('Error: ' + (err.response?.data?.error || err.message)); }
  };

  const deletePayment = async (id) => {
    if (window.confirm('Delete this payment record?')) {
      try {
        await axios.delete(`${apiUrl}/api/payments/${id}`);
        fetchPayments();
      } catch (err) { alert('Error deleting payment'); }
    }
  };

  const sendWhatsAppReminder = (payment) => {
    const rentMatch = payment.notes?.match(/Rent: ₹(\d+)/);
    const ebMatch = payment.notes?.match(/EB: ₹(\d+)/);
    const rent = rentMatch ? rentMatch[1] : payment.amount;
    const eb = ebMatch ? ebMatch[1] : '0';
    
    const message = `Hi ${payment.customer_name},\n\n🏠 *BISMI MEN'S PLAZA*\n📅 ${payment.month} ${payment.year}\n\nUnga rent innum pay aagala. Yen innum pay pannala? 🙏\n\n💰 Rent: ₹${rent}\n⚡ EB Charge: ₹${eb}\n━━━━━━━━━━━━\n📊 *Total Due: ₹${payment.amount}*\n\n💳 UPI: 9894092449@jupiteraxis\n📱 Phone: 9894092449\n\nPay panni, app-la payment screenshot upload pannidunga.\nThank you!`;
    
    const cleanPhone = payment.customer_phone?.replace(/\D/g, '') || '';
    window.open(`https://wa.me/91${cleanPhone}?text=${encodeURIComponent(message)}`, '_blank');
    axios.post(`${apiUrl}/api/payments/${payment.id}/reminded`).then(fetchReminders).catch(() => {});
  };

  const generateMonthlyRent = async () => {
    const month = form.month;
    const year = form.year;
    if (window.confirm(`Generate rent for ${month} ${year} for all active tenants?`)) {
      try {
        const res = await axios.post(`${apiUrl}/api/payments/generate-rent`, { month, year });
        alert(res.data.message);
        fetchPayments();
      } catch (err) { alert('Error generating rent'); }
    }
  };

  const filteredPayments = payments.filter(p => {
    if (filter === 'All') return true;
    if (filter === 'Paid') return p.status === 'Paid';
    if (filter === 'Pending') return p.status === 'Pending';
    if (filter === 'Review') return p.status === 'Under Review';
    return true;
  });

  const totalPaid = payments.filter(p => p.status === 'Paid').reduce((s, p) => s + p.amount, 0);
  const totalPending = payments.filter(p => p.status !== 'Paid').reduce((s, p) => s + p.amount, 0);
  const reviewCount = payments.filter(p => p.status === 'Under Review').length;

  const selectedCustomer = customers.find(c => c.id === parseInt(form.customer_id));

  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title">Payments</h2>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}>+ Add</button>
      </div>

      {/* Summary */}
      <div className="payment-summary">
        <div className="summary-item green">
          <span>Collected</span>
          <strong>₹{totalPaid}</strong>
        </div>
        <div className="summary-item orange">
          <span>Pending</span>
          <strong>₹{totalPending}</strong>
        </div>
      </div>

      {/* Action Buttons */}
      <div style={{display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap'}}>
        <button className="btn btn-secondary" onClick={generateMonthlyRent}>
          🔄 Generate Monthly Rent
        </button>
      </div>

      {showForm && (
        <form className="form-card" onSubmit={handleSubmit}>
          <div className="form-group">
            <label>Select Tenant *</label>
            <select value={form.customer_id} onChange={e => {
              const cust = customers.find(c => c.id === parseInt(e.target.value));
              setForm({...form, customer_id: e.target.value, rent_amount: cust?.monthly_rent || ''});
            }} required>
              <option value="">Select tenant...</option>
              {customers.map(c => (
                <option key={c.id} value={c.id}>{c.name} - {c.room_number}</option>
              ))}
            </select>
          </div>

          {selectedCustomer && (
            <div className="calculation-box">
              <p>🛏️ {selectedCustomer.room_number} | Monthly Rent: ₹{selectedCustomer.monthly_rent}</p>
            </div>
          )}

          <div className="form-row">
            <div className="form-group">
              <label>Rent Amount (₹)</label>
              <input type="number" placeholder="Enter rent" value={form.rent_amount} onChange={e => {
                const rent = parseFloat(e.target.value) || 0;
                const eb = parseFloat(form.eb_amount) || 0;
                setForm({...form, rent_amount: e.target.value, amount: rent + eb});
              }} />
            </div>
            <div className="form-group">
              <label>EB Amount (₹)</label>
              <input type="number" placeholder="Electricity charge" value={form.eb_amount} onChange={e => {
                const eb = parseFloat(e.target.value) || 0;
                const rent = parseFloat(form.rent_amount) || 0;
                setForm({...form, eb_amount: e.target.value, amount: rent + eb});
              }} />
            </div>
          </div>

          <div className="form-group">
            <label>Total Amount (₹) *</label>
            <input type="number" placeholder="Total amount (auto-calculated or manual)" value={form.amount} onChange={e => setForm({...form, amount: e.target.value})} required />
            <span className="form-help">Auto-calculated from Rent + EB, or enter manually</span>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Month</label>
              <select value={form.month} onChange={e => setForm({...form, month: e.target.value})}>
                {['January','February','March','April','May','June','July','August','September','October','November','December'].map(m => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Year</label>
              <input type="number" value={form.year} onChange={e => setForm({...form, year: parseInt(e.target.value)})} />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Payment Method</label>
              <select value={form.payment_method} onChange={e => setForm({...form, payment_method: e.target.value})}>
                <option>Cash</option>
                <option>UPI</option>
                <option>GPay</option>
                <option>PhonePe</option>
                <option>Bank Transfer</option>
              </select>
            </div>
            <div className="form-group">
              <label>Status</label>
              <select value={form.status} onChange={e => setForm({...form, status: e.target.value})}>
                <option>Paid</option>
                <option>Pending</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label>Payment Date</label>
            <input type="date" value={form.payment_date} onChange={e => setForm({...form, payment_date: e.target.value})} />
          </div>

          <div className="form-group">
            <label>Notes</label>
            <input type="text" placeholder="Optional notes" value={form.notes} onChange={e => setForm({...form, notes: e.target.value})} />
          </div>

          <button type="submit" className="btn btn-primary btn-full">Record Payment</button>
        </form>
      )}

      {reminderError && (
        <div className="login-error" style={{marginBottom: '12px'}}>Could not load reminders: {reminderError}</div>
      )}

      {/* Today's WhatsApp reminders */}
      {reminders.length > 0 && (
        <div className="form-card" style={{marginBottom: '12px'}}>
          <h3 style={{marginBottom: '8px'}}>📱 Reminders to send ({reminders.length})</h3>
          {reminders.map(r => (
            <div key={r.payment_id} style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderTop: '1px solid #eee'}}>
              <div>
                <strong>{r.name}</strong> <span style={{color: '#666'}}>{r.room}</span>
                <div style={{fontSize: '12px', color: r.stage === 'overdue' ? '#d32f2f' : '#f57c00'}}>
                  {stageLabel(r)} | {r.month} | ₹{r.amount}{r.reminder_count > 0 ? ` | sent ${r.reminder_count}x` : ''}
                </div>
              </div>
              <button className="btn-sm btn-whatsapp" onClick={() => sendReminder(r)}>Send</button>
            </div>
          ))}
        </div>
      )}

      {/* Filter */}
      <div className="filter-tabs">
        {['All', 'Paid', 'Pending', 'Review'].map(f => (
          <button key={f} className={`filter-tab ${filter === f ? 'active' : ''}`} onClick={() => setFilter(f)}>
            {f === 'Review' ? `📎 Review${reviewCount ? ` (${reviewCount})` : ''}` : f}
          </button>
        ))}
      </div>

      {/* Payment List */}
      <div className="list">
        {filteredPayments.map(p => (
          <div key={p.id} className="list-item">
            <div className="list-item-left">
              <div className="list-avatar">{p.status === 'Paid' ? '✅' : p.status === 'Under Review' ? '📎' : '⏳'}</div>
              <div>
                <strong>{p.customer_name}</strong>
                <span className="list-subtitle">{p.room_number} | {p.month} {p.year}</span>
                {p.notes && <span className="list-subtitle">{p.notes}</span>}
                {p.proof_url && (
                  <a href={p.proof_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="list-subtitle" style={{color: '#1976d2'}}>
                    📎 View payment screenshot
                  </a>
                )}
              </div>
            </div>
            <div className="list-item-right">
              <span className="amount">₹{p.amount}</span>
              <span className={`badge ${p.status === 'Paid' ? 'badge-green' : 'badge-orange'}`}>{p.status}</span>
              <div className="payment-actions">
                {p.status === 'Pending' && (
                  <button className="btn-sm btn-green" onClick={(e) => { e.stopPropagation(); markAsPaid(p.id); }}>✓ Paid</button>
                )}
                {p.status === 'Under Review' && (
                  <>
                    <button className="btn-sm btn-green" onClick={(e) => { e.stopPropagation(); reviewPayment(p.id, 'paid'); }}>✓ Paid</button>
                    <button className="btn-sm btn-danger" onClick={(e) => { e.stopPropagation(); reviewPayment(p.id, 'unpaid'); }}>✗ Unpaid</button>
                  </>
                )}
                {p.status === 'Pending' && (
                  <button className="btn-sm btn-whatsapp" onClick={(e) => { e.stopPropagation(); sendWhatsAppReminder(p); }}>📱</button>
                )}
                <button className="btn-sm btn-danger" onClick={(e) => { e.stopPropagation(); deletePayment(p.id); }}>🗑️</button>
              </div>
            </div>
          </div>
        ))}
        {filteredPayments.length === 0 && <p className="empty-text">No payments found</p>}
      </div>
    </div>
  );
}

export default Payments;
