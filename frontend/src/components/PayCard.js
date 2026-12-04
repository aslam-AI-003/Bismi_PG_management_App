import React, { useState } from 'react';
import UpiPay from './UpiPay';
import { UPI_LINK_LIMIT } from '../payInfo';

const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

// One line with a copy button. Shows "Copied" for a moment.
function CopyRow({ label, value, shown }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(String(value)); }
    catch (e) { window.prompt(`Copy ${label}:`, String(value)); return; }
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <div className="pay-row">
      <span className="pay-label">{label}</span>
      <strong>{shown || value}</strong>
      <button type="button" className="btn-sm btn-secondary" onClick={copy}>{done ? '✓ Copied' : '📋 Copy'}</button>
    </div>
  );
}

// What the tenant pays with. Small bills: UPI QR and button. Big bills (above the UPI link limit):
// UPI ID typed by hand and bank transfer first, because payment links and gallery QR fail there.
function PayCard({ hostel, amount, note }) {
  const total = Number(amount) || 0;
  const big = total > UPI_LINK_LIMIT;
  const bank = hostel.bank;

  if (!hostel.upi_id && !bank) return <p className="empty-text">Payment details are not set up yet. Please ask the owner.</p>;

  return (
    <div className="pay-card">
      {!big && hostel.upi_id && (
        <UpiPay upiId={hostel.upi_id} name={hostel.name} mode={hostel.payment_qr_mode} qrImageUrl={hostel.payment_qr_url} amount={total} note={note} />
      )}

      {hostel.upi_id && (
        <div className="pay-section">
          <h4>💳 UPI ID {big ? '(kai-la type pannunga)' : '(vera valigal)'}</h4>
          <CopyRow label="UPI ID" value={hostel.upi_id} />
          {total > 0 && <CopyRow label="Amount" value={total} shown={money(total)} />}
          <p className="pay-hint">GPay / PhonePe / Paytm → <strong>Pay UPI ID or number</strong> → UPI ID paste → amount type → PIN.</p>
        </div>
      )}

      {bank && (
        <div className="pay-section">
          <h4>🏦 Bank transfer (IMPS / NEFT)</h4>
          <CopyRow label="Name" value={bank.account_name} />
          <CopyRow label="A/c number" value={bank.account_number} />
          <CopyRow label="IFSC" value={bank.ifsc} />
          {(bank.bank_name || bank.branch) && <div className="pay-row"><span className="pay-label">Bank</span><strong>{[bank.bank_name, bank.branch].filter(Boolean).join(', ')}</strong></div>}
          {total > 0 && <CopyRow label="Amount" value={total} shown={money(total)} />}
          <p className="pay-hint">Bank app-la <strong>Add beneficiary</strong> → indha details → IMPS (udane) illa NEFT.</p>
        </div>
      )}

      {big && hostel.upi_id && (
        <div className="pay-section">
          <details>
            <summary>📷 QR (vera phone-la irundhu scan pannunga)</summary>
            <UpiPay upiId={hostel.upi_id} name={hostel.name} mode={hostel.payment_qr_mode} qrImageUrl={hostel.payment_qr_url} amount={total} note={note} hideButton />
            <p className="pay-hint">Indha phone-la screenshot eduthu gallery-la scan pannaadheenga. {money(UPI_LINK_LIMIT)}-ku mela work aagaadhu.</p>
          </details>
        </div>
      )}
    </div>
  );
}

export default PayCard;
