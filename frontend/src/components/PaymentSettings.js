import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import PayCard from './PayCard';
import { readUpiFromQr } from '../qrScan';
import { compressImage } from '../imageUtils';

const FIELDS = ['upi_id', 'payment_phone', 'owner_phone', 'hostel_name', 'hostel_address', 'payment_qr_mode',
  'bank_account_name', 'bank_account_number', 'bank_ifsc', 'bank_name', 'bank_branch', 'bank_show'];

// Owner edits the UPI ID, phone numbers, hostel name and the QR tenants see, without a developer.
function PaymentSettings({ apiUrl }) {
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [qrUrl, setQrUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [qrError, setQrError] = useState('');
  const [qrMessage, setQrMessage] = useState('');
  const [acctConfirm, setAcctConfirm] = useState('');   // typed twice to catch a wrong digit
  const [previewAmount, setPreviewAmount] = useState(4300);

  const load = useCallback(async () => {
    try {
      const res = await axios.get(`${apiUrl}/api/settings`);
      const values = Object.fromEntries(FIELDS.map(k => [k, res.data[k] || '']));
      if (values.payment_qr_mode !== 'image') values.payment_qr_mode = 'auto';
      if (values.bank_show !== 'true') values.bank_show = 'false';
      setAcctConfirm(values.bank_account_number);
      setForm(values);
      setSaved(values);
      setQrUrl(res.data.payment_qr_url || '');
    } catch (err) { setError(err.response?.data?.error || err.message); }
  }, [apiUrl]);

  useEffect(() => { load(); }, [load]);

  if (!form) return error ? <div className="login-error">{error}</div> : <div className="loading">Loading...</div>;

  const changed = FIELDS.filter(k => form[k] !== saved[k]);
  const set = (k, v) => { setMessage(''); setForm({ ...form, [k]: v }); };

  const save = async () => {
    setError('');
    if (form.bank_account_number !== saved.bank_account_number && form.bank_account_number !== acctConfirm) {
      setError('Account number rendu idathulayum same-ah irukkanum. Thirumba paarunga.');
      return;
    }
    if (form.bank_show === 'true' && (!form.bank_account_number || !form.bank_ifsc || !form.bank_account_name)) {
      setError('Bank transfer kaattanum-na account holder name, account number, IFSC moonum venum.');
      return;
    }
    setSaving(true);
    try {
      const body = Object.fromEntries(changed.map(k => [k, form[k].trim()]));
      const res = await axios.put(`${apiUrl}/api/settings`, body);
      await load();
      setMessage(res.data.qr_cleared
        ? '✅ Saved. UPI ID maathinadhaala pazhaya QR image remove aachu. Pudhu UPI ID-oda QR-ah thirumba upload pannunga.'
        : '✅ Saved. Tenants will see the new details.');
    } catch (err) { setError(err.response?.data?.error || err.message); }
    setSaving(false);
  };

  // Pick a QR image, read the UPI ID inside it, and upload only when it matches the saved UPI ID
  const uploadQr = () => {
    setQrError('');
    setQrMessage('');
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      setQrBusy(true);
      try {
        if (!saved.upi_id) throw new Error('Munnadi mela UPI ID type panni Save pannunga. Appuram QR upload pannunga.');
        const info = await readUpiFromQr(file);
        if (info.upiId.toLowerCase() !== saved.upi_id.toLowerCase()) {
          throw new Error(`⚠ Upload block aachu. QR-la irukkura UPI ID "${info.upiId}", neenga save panna UPI ID "${saved.upi_id}". Rendum same-ah irukkanum. QR sariya, illa UPI ID sariyaanu paarunga.`);
        }
        const upload = file.size > 1.5 * 1024 * 1024 ? await compressImage(file, 1600, 0.92) : file;
        const formData = new FormData();
        formData.append('qr', upload);
        await axios.post(`${apiUrl}/api/settings/payment-qr`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
        await load();
        setQrMessage(`✅ QR upload aachu. QR-la irukkura UPI ID (${info.upiId}) match aagudhu${info.name ? `, peyar: ${info.name}` : ''}. Tenants ippo indha QR-ah paarpaanga.`);
      } catch (err) { setQrError(err.response?.data?.error || err.message); }
      setQrBusy(false);
    };
    input.click();
  };

  const removeQr = async () => {
    if (!window.confirm('QR image-ah remove pannanuma? Auto QR-ku maarum.')) return;
    setQrBusy(true);
    try {
      await axios.post(`${apiUrl}/api/settings/payment-qr/remove`);
      await load();
      setQrMessage('QR image remove aachu. Ippo Auto QR kaattum.');
    } catch (err) { setQrError(err.response?.data?.error || err.message); }
    setQrBusy(false);
  };

  return (
    <div className="page">
      <h2 className="page-title">⚙️ Payment Details</h2>

      <div className="form-card">
        <div className="form-group">
          <label>UPI ID *</label>
          <input type="text" value={form.upi_id} onChange={e => set('upi_id', e.target.value.trim())} placeholder="name@oksbi" autoCapitalize="none" />
          <span className="form-help">Tenants pay to this UPI ID.{qrUrl && form.upi_id !== saved.upi_id ? ' ⚠ UPI ID maathina, upload panna QR image remove aagum.' : ''}</span>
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

        <div className="pay-section" style={{marginTop: '4px'}}>
          <h4>🏦 Bank account (IMPS / NEFT)</h4>
          <p className="pay-hint" style={{marginBottom: '8px'}}>UPI-la ₹2,000-ku mela anupa mudiyaadhavangalukku. Tenants login-la mattum paarpaanga. Save panna munnadi unga account-lendhu <strong>₹1 transfer panni</strong> details sariyaanu check pannunga.</p>
          <div className="form-group">
            <label>Account holder name (bank-la irukkura padi)</label>
            <input type="text" value={form.bank_account_name} onChange={e => set('bank_account_name', e.target.value)} />
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>Account number</label>
              <input type="text" inputMode="numeric" value={form.bank_account_number} onChange={e => set('bank_account_number', e.target.value.replace(/[^\d]/g, ''))} />
            </div>
            <div className="form-group">
              <label>Account number (thirumba)</label>
              <input type="text" inputMode="numeric" value={acctConfirm} onChange={e => setAcctConfirm(e.target.value.replace(/[^\d]/g, ''))} />
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>IFSC</label>
              <input type="text" value={form.bank_ifsc} onChange={e => set('bank_ifsc', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="HSBC0600002" maxLength={11} autoCapitalize="characters" />
            </div>
            <div className="form-group">
              <label>Bank</label>
              <input type="text" value={form.bank_name} onChange={e => set('bank_name', e.target.value)} placeholder="HSBC" />
            </div>
          </div>
          <div className="form-group">
            <label>Branch</label>
            <input type="text" value={form.bank_branch} onChange={e => set('bank_branch', e.target.value)} placeholder="Teynampet" />
          </div>
          <label style={{display: 'flex', gap: '8px', fontWeight: 'normal', margin: '6px 0 12px'}}>
            <input type="checkbox" checked={form.bank_show === 'true'} onChange={e => set('bank_show', e.target.checked ? 'true' : 'false')} />
            <span>Tenants-ku bank transfer details kaattu</span>
          </label>
        </div>
        <div className="form-group">
          <label>QR code tenants see</label>
          <label style={{display: 'flex', gap: '8px', alignItems: 'flex-start', fontWeight: 'normal', margin: '6px 0'}}>
            <input type="radio" name="qrmode" checked={form.payment_qr_mode === 'auto'} onChange={() => set('payment_qr_mode', 'auto')} />
            <span><strong>Auto QR</strong> (recommended). UPI ID-lendhu, bill amount-oda. Tenant amount type panna vendaam.</span>
          </label>
          <label style={{display: 'flex', gap: '8px', alignItems: 'flex-start', fontWeight: 'normal', margin: '6px 0', opacity: qrUrl ? 1 : 0.6}}>
            <input type="radio" name="qrmode" disabled={!qrUrl} checked={form.payment_qr_mode === 'image'} onChange={() => set('payment_qr_mode', 'image')} />
            <span><strong>Naan upload panna QR image</strong> (unga GPay / PhonePe QR). Peyar, logo theriyum, aana tenant amount type pannanum.{!qrUrl && ' Keezha upload pannunga.'}</span>
          </label>
        </div>

        {error && <div className="login-error">{error}</div>}
        {message && <div className="calculation-box">{message}</div>}
        <button className="btn btn-primary btn-full" onClick={save} disabled={saving || changed.length === 0}>
          {saving ? 'Saving...' : changed.length === 0 ? 'No changes' : 'Save details'}
        </button>
      </div>

      <div className="detail-card">
        <h3 className="section-title">📷 My QR image</h3>
        <p style={{fontSize: '12px', color: '#666', marginBottom: '8px'}}>
          GPay / PhonePe-la irundhu "Scan to pay" QR-oda screenshot upload pannunga. App QR-ulla UPI ID-ya padichi, mela save panna UPI ID-oda match aagudhaanu paarkum. Match aagala-na upload aagaadhu.
        </p>
        {qrUrl && <img src={qrUrl} alt="Your QR" style={{maxWidth: '180px', borderRadius: '10px', border: '1px solid #ddd', display: 'block', marginBottom: '8px'}} />}
        {qrError && <div className="login-error" style={{marginBottom: '8px'}}>{qrError}</div>}
        {qrMessage && <div className="calculation-box" style={{marginBottom: '8px'}}>{qrMessage}</div>}
        <div className="action-buttons">
          <button className="btn btn-secondary" onClick={uploadQr} disabled={qrBusy}>{qrBusy ? 'Please wait...' : qrUrl ? '📷 QR maathu' : '📷 QR upload pannu'}</button>
          {qrUrl && <button className="btn btn-danger" onClick={removeQr} disabled={qrBusy}>Remove</button>}
        </div>
      </div>

      <div className="detail-card">
        <h3 className="section-title">Tenant ippadi paarpaanga</h3>
        <p style={{fontSize: '12px', color: '#666'}}>Saved settings padi. Bill amount maathi paarunga: ₹2,000 varai UPI QR + button, adhukku mela UPI ID + bank transfer mudhala.</p>
        <div style={{display: 'flex', gap: '8px', margin: '8px 0'}}>
          {[1500, 4300].map(a => <button key={a} className={`filter-tab ${previewAmount === a ? 'active' : ''}`} onClick={() => setPreviewAmount(a)}>₹{a.toLocaleString('en-IN')}</button>)}
        </div>
        {saved.bank_show !== 'true' && <p className="m-warn" style={{margin: '4px 0'}}>Bank transfer ippo tenants-ku kaattala ("Tenants-ku bank transfer details kaattu" tick pannitu Save pannunga).</p>}
        <PayCard
          hostel={{
            name: saved.hostel_name, upi_id: saved.upi_id, payment_qr_mode: saved.payment_qr_mode, payment_qr_url: qrUrl,
            bank: saved.bank_show === 'true' && saved.bank_account_number && saved.bank_ifsc && saved.bank_account_name
              ? { account_name: saved.bank_account_name, account_number: saved.bank_account_number, ifsc: saved.bank_ifsc, bank_name: saved.bank_name, branch: saved.bank_branch }
              : null
          }}
          amount={previewAmount}
          note="Preview"
        />
      </div>
    </div>
  );
}

export default PaymentSettings;
