import React from 'react';
import { QRCodeSVG } from 'qrcode.react';

// upi://pay link. The QR holds the same link, so any UPI app opens with the payee and amount filled in.
export function upiLink({ upiId, name, amount, note }) {
  const parts = [`pa=${upiId}`, `pn=${encodeURIComponent(name || '')}`];
  if (Number(amount) > 0) parts.push(`am=${Number(amount)}`);
  parts.push('cu=INR');
  if (note) parts.push(`tn=${encodeURIComponent(note)}`);
  return `upi://pay?${parts.join('&')}`;
}

// QR code + UPI ID + Pay button. Without an amount it is a plain "scan to pay" QR.
function UpiPay({ upiId, name, amount, note, mode, qrImageUrl, hideButton }) {
  if (!upiId) {
    return <p className="empty-text">UPI payment is not set up yet. Please ask the owner.</p>;
  }
  const link = upiLink({ upiId, name, amount, note });
  const useImage = mode === 'image' && !!qrImageUrl;
  const copy = async () => {
    try { await navigator.clipboard.writeText(upiId); alert('UPI ID copied: ' + upiId); }
    catch (e) { window.prompt('Copy the UPI ID:', upiId); }
  };

  return (
    <div style={{textAlign: 'center', marginTop: '10px'}}>
      {useImage ? (
        <img src={qrImageUrl} alt="Payment QR" style={{maxWidth: '240px', width: '100%', borderRadius: '12px', border: '1px solid #e0e0e0'}} />
      ) : (
        <div style={{display: 'inline-block', background: '#fff', padding: '12px', borderRadius: '12px', border: '1px solid #e0e0e0'}}>
          <QRCodeSVG value={link} size={176} level="M" includeMargin={false} />
        </div>
      )}
      <p style={{margin: '8px 0 2px', fontSize: '13px', color: '#555'}}>Scan with any UPI app (GPay, PhonePe, Paytm)</p>
      {useImage && Number(amount) > 0 && (
        <p style={{margin: '4px 0', fontSize: '13px', color: '#b25e00', fontWeight: 'bold'}}>⚠ Pay exactly ₹{Number(amount).toLocaleString('en-IN')}. Indha QR-la amount fill aagaadhu.</p>
      )}
      {Number(amount) > 0 && <p style={{margin: '2px 0', fontWeight: 'bold', fontSize: '18px'}}>₹{Number(amount).toLocaleString('en-IN')}</p>}
      <p style={{margin: '2px 0 8px', fontSize: '13px'}}>UPI ID: <strong>{upiId}</strong> <button type="button" className="btn-sm btn-secondary" onClick={copy}>📋 Copy</button></p>
      {Number(amount) > 0 && !hideButton && (
        <a href={link} className="btn btn-pay btn-full">💳 Pay ₹{Number(amount).toLocaleString('en-IN')} via UPI app</a>
      )}
    </div>
  );
}

export default UpiPay;
