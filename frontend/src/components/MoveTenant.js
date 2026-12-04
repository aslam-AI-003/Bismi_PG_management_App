import React, { useState, useEffect } from 'react';
import axios from 'axios';
import Modal from './Modal';

const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

// Move an active tenant to another empty bed, in the same room or a different one.
function MoveTenant({ apiUrl, tenantId, onClose, onDone }) {
  const [tenant, setTenant] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [vacant, setVacant] = useState([]);
  const [roomId, setRoomId] = useState('');
  const [bedId, setBedId] = useState('');
  const [useRoomRent, setUseRoomRent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      axios.get(`${apiUrl}/api/customers/${tenantId}`),
      axios.get(`${apiUrl}/api/rooms`),
      axios.get(`${apiUrl}/api/beds/vacant`)
    ]).then(([t, r, v]) => { setTenant(t.data); setRooms(r.data); setVacant(v.data); })
      .catch(err => setError(err.response?.data?.error || err.message));
  }, [apiUrl, tenantId]);

  if (!tenant) return <Modal onClose={onClose}>{error ? <p className="login-error">{error}</p> : <div className="loading">Loading...</div>}<button className="btn btn-secondary btn-full" onClick={onClose}>Close</button></Modal>;

  const roomsWithBeds = rooms.filter(r => r.status !== 'Under Maintenance' && vacant.some(b => b.room_id === r.id));
  const room = rooms.find(r => String(r.id) === String(roomId));
  const beds = vacant.filter(b => String(b.room_id) === String(roomId));
  const bed = beds.find(b => String(b.id) === String(bedId));
  const roomRent = Number(room?.rent_per_bed) || 0;
  const rentDiffers = roomRent > 0 && roomRent !== Number(tenant.monthly_rent);

  const move = async () => {
    setSaving(true);
    setError('');
    try {
      await axios.post(`${apiUrl}/api/customers/${tenantId}/move`, { bed_id: Number(bedId), use_room_rent: useRoomRent && rentDiffers });
      onDone();
    } catch (err) { setError(err.response?.data?.error || err.message); }
    setSaving(false);
  };

  return (
    <Modal onClose={saving ? () => {} : onClose}>
      <h3>🔁 Move {tenant.name}</h3>
      <p className="m-note">Ippo: <strong>{tenant.room_number || '-'} / {tenant.bed_number || '-'}</strong> | Rent {money(tenant.monthly_rent)}</p>

      <div className="form-group">
        <label>Pudhu room</label>
        <select value={roomId} onChange={e => { setRoomId(e.target.value); setBedId(''); setUseRoomRent(false); }}>
          <option value="">Select room...</option>
          {roomsWithBeds.map(r => <option key={r.id} value={r.id}>{r.room_number} ({vacant.filter(b => b.room_id === r.id).length} empty){r.rent_per_bed > 0 ? ` | ${money(r.rent_per_bed)}` : ''}</option>)}
        </select>
      </div>
      <div className="form-group">
        <label>Pudhu bed (kaali beds mattum)</label>
        <select value={bedId} onChange={e => setBedId(e.target.value)} disabled={!roomId}>
          <option value="">Select bed...</option>
          {beds.map(b => <option key={b.id} value={b.id}>{b.bed_number}</option>)}
        </select>
      </div>

      {bed && rentDiffers && (
        <div className="form-group">
          <label style={{display: 'flex', gap: '8px', fontWeight: 'normal'}}>
            <input type="radio" name="moverent" checked={!useRoomRent} onChange={() => setUseRoomRent(false)} /> Rent appadiye: <strong>{money(tenant.monthly_rent)}</strong>
          </label>
          <label style={{display: 'flex', gap: '8px', fontWeight: 'normal'}}>
            <input type="radio" name="moverent" checked={useRoomRent} onChange={() => setUseRoomRent(true)} /> {room.room_number} rent-ku maathu: <strong>{money(roomRent)}</strong>
          </label>
        </div>
      )}

      {bed && (
        <div className="calculation-box">
          <p><strong>{tenant.room_number} / {tenant.bed_number}</strong> → <strong>{room.room_number} / {bed.bed_number}</strong></p>
          <p>Rent: {money(useRoomRent && rentDiffers ? roomRent : tenant.monthly_rent)}</p>
        </div>
      )}
      <p className="m-note">Ippo create aana bills maaraadhu. Naduvula maathina proration illa, Bills page-la rent-ah neenga maathikkalaam.</p>

      {error && <div className="login-error">{error}</div>}
      <div className="action-buttons">
        <button className="btn btn-primary" onClick={move} disabled={!bedId || saving}>{saving ? 'Moving...' : 'Move tenant'}</button>
        <button className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
      </div>
    </Modal>
  );
}

export default MoveTenant;
