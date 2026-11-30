import React, { useState } from 'react';
import { downloadExport } from '../download';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function ExportPage({ apiUrl }) {
  const now = new Date();
  const [month, setMonth] = useState(MONTHS[now.getMonth()]);
  const [year, setYear] = useState(now.getFullYear());
  const [busy, setBusy] = useState('');

  const run = async (key, type, params) => {
    setBusy(key);
    try { await downloadExport(apiUrl, type, params); }
    catch (err) { alert('Download failed: ' + err.message); }
    setBusy('');
  };

  const Button = ({ id, type, params, label }) => (
    <button className="btn btn-primary" disabled={!!busy} onClick={() => run(id, type, params)}>
      {busy === id ? 'Preparing...' : label}
    </button>
  );

  return (
    <div className="page">
      <div className="page-header"><h2 className="page-title">📁 Export & Backup</h2></div>

      <div className="detail-card">
        <h3 className="section-title">💾 Full Backup</h3>
        <p style={{fontSize: '13px', color: '#666', marginBottom: '8px'}}>
          One Excel file with tenants, payments, expenses, electricity, rooms, beds, issues and settlements.
          Download it once a week. It contains Aadhaar and phone numbers, so keep it private.
        </p>
        <Button id="backup" type="backup" label="⬇️ Download Full Backup" />
      </div>

      <div className="detail-card">
        <h3 className="section-title">📊 Monthly Report</h3>
        <div className="form-row">
          <div className="form-group">
            <select value={month} onChange={e => setMonth(e.target.value)}>{MONTHS.map(m => <option key={m}>{m}</option>)}</select>
          </div>
          <div className="form-group">
            <input type="number" value={year} onChange={e => setYear(parseInt(e.target.value) || now.getFullYear())} />
          </div>
        </div>
        <div className="action-buttons">
          <Button id="monthly" type="monthly" params={{ month, year }} label="Monthly report (Excel)" />
          <Button id="payments-month" type="payments" params={{ month, year }} label="Payments of this month" />
        </div>
        <p style={{fontSize: '12px', color: '#666', marginTop: '8px'}}>For a PDF of the monthly report, open Reports and tap Print / Save PDF.</p>
      </div>

      <div className="detail-card">
        <h3 className="section-title">📋 All Data (Excel)</h3>
        <div className="action-buttons">
          <Button id="tenants" type="tenants" label="Tenants" />
          <Button id="payments" type="payments" label="All payments" />
          <Button id="expenses" type="expenses" label="Expenses" />
          <Button id="electricity" type="electricity" label="Electricity" />
        </div>
      </div>
    </div>
  );
}

export default ExportPage;
