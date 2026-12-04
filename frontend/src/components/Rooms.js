import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { compressImage } from '../imageUtils';
import EditRoom from './EditRoom';
import MoveTenant from './MoveTenant';
import Modal from './Modal';

const EMPTY_FORM = { room_number: '', floor: 1, room_type: 'Non-AC', sharing_type: 2, total_beds: 2, rent_per_bed: 0 };

function Rooms({ apiUrl }) {
  const [rooms, setRooms] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editKey, setEditKey] = useState(0);            // remounts the edit form after a tenant was moved
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [loading, setLoading] = useState(false);
  const [moveTenantId, setMoveTenantId] = useState(null);
  const [blocked, setBlocked] = useState(null);         // tenants standing in the way of deleting a room
  const [form, setForm] = useState(EMPTY_FORM);

  useEffect(() => { fetchRooms(); }, []);

  const fetchRooms = async () => {
    try {
      const res = await axios.get(`${apiUrl}/api/rooms`);
      setRooms(res.data);
    } catch (err) { console.error(err); }
  };

  const loadRoom = async (id) => {
    const res = await axios.get(`${apiUrl}/api/rooms/${id}`);
    setSelectedRoom(res.data);
    return res.data;
  };

  const viewRoom = async (id) => {
    try { await loadRoom(id); } catch (err) { console.error(err); }
  };

  // Refresh the open room and the list so every screen shows the new names, beds and counts
  const refreshAll = async () => {
    if (selectedRoom) { try { await loadRoom(selectedRoom.id); } catch (e) { setSelectedRoom(null); } }
    fetchRooms();
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    try {
      await axios.post(`${apiUrl}/api/rooms`, form);
      alert('Room added successfully!');
      setShowForm(false);
      setForm(EMPTY_FORM);
      fetchRooms();
    } catch (err) { alert('Error: ' + (err.response?.data?.error || err.message)); }
    setLoading(false);
  };

  const onEditSaved = async (result) => {
    if (result && result.refreshOnly) {            // a tenant was moved while editing: reload the form with fresh data
      await refreshAll();
      setEditKey(k => k + 1);
      return;
    }
    await refreshAll();
    setEditing(false);
    alert('Room updated successfully!' + (result && result.rent_applied ? `\nRent updated for ${result.rent_applied} tenant(s).` : ''));
  };

  const deleteRoom = async () => {
    const occupied = selectedRoom.beds.filter(b => b.customer_id);
    if (occupied.length === 0 && !window.confirm(`${selectedRoom.room_number} and its ${selectedRoom.beds.length} empty bed(s) will be deleted. Continue?`)) return;
    try {
      await axios.delete(`${apiUrl}/api/rooms/${selectedRoom.id}`);
      setSelectedRoom(null);
      fetchRooms();
      alert('Room deleted.');
    } catch (err) {
      if (err.response?.status === 409 && err.response.data.tenants) setBlocked(err.response.data);
      else alert('Error deleting room: ' + (err.response?.data?.error || err.message));
    }
  };

  const renameBed = async (bed) => {
    const name = window.prompt('Bed name', bed.bed_number);
    if (name === null || name.trim() === '' || name.trim() === bed.bed_number) return;
    try {
      await axios.put(`${apiUrl}/api/beds/${bed.id}`, { bed_number: name.trim() });
      await refreshAll();
    } catch (err) { alert('Error: ' + (err.response?.data?.error || err.message)); }
  };

  const removeBed = async (bed) => {
    if (!window.confirm(`Remove empty bed "${bed.bed_number}"? The room will have one bed less.`)) return;
    try {
      await axios.delete(`${apiUrl}/api/beds/${bed.id}`);
      await refreshAll();
    } catch (err) { alert('Error: ' + (err.response?.data?.error || err.message)); }
  };

  const addPhoto = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async (e) => {
      const picked = e.target.files[0];
      if (!picked) return;
      try {
        const formData = new FormData();
        formData.append('photo', await compressImage(picked));
        const res = await axios.post(`${apiUrl}/api/rooms/${selectedRoom.id}/photos`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
        setSelectedRoom({ ...selectedRoom, photos: res.data.photos });
      } catch (err) { alert('Upload failed: ' + (err.response?.data?.error || err.message)); }
    };
    input.click();
  };

  const removePhoto = async (url) => {
    if (!window.confirm('Remove this photo?')) return;
    try {
      const res = await axios.post(`${apiUrl}/api/rooms/${selectedRoom.id}/photos/remove`, { url });
      setSelectedRoom({ ...selectedRoom, photos: res.data.photos });
    } catch (err) { alert('Error: ' + (err.response?.data?.error || err.message)); }
  };

  const copyPublicLink = async () => {
    const link = `${window.location.origin}/rooms`;
    try { await navigator.clipboard.writeText(link); alert('Link copied:\n' + link); }
    catch (e) { window.prompt('Copy this link:', link); }
  };

  const moveModal = moveTenantId && (
    <MoveTenant apiUrl={apiUrl} tenantId={moveTenantId} onClose={() => setMoveTenantId(null)}
      onDone={async () => { setMoveTenantId(null); setBlocked(null); await refreshAll(); }} />
  );

  // ---------- Edit view ----------
  if (selectedRoom && editing) {
    return (
      <div className="page">
        <div className="page-header">
          <button className="back-btn" onClick={() => setEditing(false)}>← Cancel</button>
          <h2>Edit: {selectedRoom.room_number}</h2>
        </div>
        <EditRoom key={editKey} apiUrl={apiUrl} room={selectedRoom} onCancel={() => setEditing(false)} onSaved={onEditSaved} />
      </div>
    );
  }

  // ---------- Room detail ----------
  if (selectedRoom) {
    return (
      <div className="page">
        <div className="page-header">
          <button className="back-btn" onClick={() => setSelectedRoom(null)}>← Back</button>
          <h2>{selectedRoom.room_number}</h2>
        </div>
        <div className="detail-card">
          <p><strong>Room Name:</strong> {selectedRoom.room_number}</p>
          <p><strong>Floor:</strong> {selectedRoom.floor}</p>
          <p><strong>Type:</strong> {selectedRoom.room_type}</p>
          <p><strong>Sharing:</strong> {selectedRoom.sharing_type} sharing ({selectedRoom.beds.length} beds)</p>
          <p><strong>Rent/Bed:</strong> ₹{selectedRoom.rent_per_bed || 0}</p>
          <p><strong>Status:</strong> <span className={`badge ${selectedRoom.status === 'Available' ? 'badge-green' : 'badge-red'}`}>{selectedRoom.status || 'Available'}</span></p>
          {selectedRoom.maintenance_note && <p><strong>Note:</strong> {selectedRoom.maintenance_note}</p>}
        </div>

        <div className="action-buttons">
          <button className="btn btn-primary" onClick={() => { setEditKey(k => k + 1); setEditing(true); }}>✏️ Edit Room</button>
          <button className="btn btn-danger" onClick={deleteRoom}>🗑️ Delete</button>
        </div>

        <h3 className="section-title">Photos (shown on the public rooms page)</h3>
        <div className="detail-card">
          <div style={{display: 'flex', gap: '8px', flexWrap: 'wrap'}}>
            {(selectedRoom.photos || []).map(u => (
              <div key={u} style={{position: 'relative'}}>
                <img src={u} alt="" style={{width: '96px', height: '72px', objectFit: 'cover', borderRadius: '6px'}} />
                <button className="btn-sm btn-danger" onClick={() => removePhoto(u)} style={{position: 'absolute', top: 2, right: 2, padding: '0 6px'}}>✕</button>
              </div>
            ))}
            {(selectedRoom.photos || []).length === 0 && <p className="empty-text">No photos yet</p>}
          </div>
          {(selectedRoom.photos || []).length < 6 && (
            <button className="btn btn-secondary" onClick={addPhoto} style={{marginTop: '8px'}}>📷 Add Photo</button>
          )}
        </div>

        <h3 className="section-title">Beds</h3>
        <div className="beds-grid">
          {selectedRoom.beds.map(bed => (
            <div key={bed.id} className={`bed-card ${bed.status === 'Occupied' ? 'occupied' : 'vacant'}`}>
              <span className="bed-icon">{bed.status === 'Occupied' ? '🧑' : '🛏️'}</span>
              <span className="bed-name">{bed.bed_number}</span>
              {bed.customer_name && <span className="bed-customer">{bed.customer_name}</span>}
              {bed.customer_phone && <span className="bed-phone">{bed.customer_phone}</span>}
              <div style={{display: 'flex', gap: '4px', marginTop: '6px', justifyContent: 'center', flexWrap: 'wrap'}}>
                <button className="btn-sm btn-secondary" onClick={() => renameBed(bed)}>✏</button>
                {bed.customer_id
                  ? <button className="btn-sm btn-primary" onClick={() => setMoveTenantId(bed.customer_id)}>🔁 Move</button>
                  : <button className="btn-sm btn-danger" onClick={() => removeBed(bed)}>🗑</button>}
              </div>
            </div>
          ))}
        </div>

        {moveModal}
        {blocked && (
          <Modal onClose={() => setBlocked(null)}>
            <h3>🚫 {selectedRoom.room_number} delete panna mudiyaadhu</h3>
            <div className="m-warn">{blocked.error}</div>
            {blocked.tenants.map(t => (
              <div key={t.id} className="m-row">
                <span><strong>{t.name}</strong><br /><small>{t.bed_number || '-'}{t.phone ? ` | ${t.phone}` : ''}</small></span>
                <button className="btn-sm btn-primary" onClick={() => setMoveTenantId(t.id)}>🔁 Move</button>
              </div>
            ))}
            <p className="m-note">Ellaarayum vera room/bed-ku Move pannunga, illa Tenants page-la Check out pannunga. Aprom delete pannalaam.</p>
            <button className="btn btn-secondary btn-full" onClick={() => setBlocked(null)}>OK</button>
          </Modal>
        )}
      </div>
    );
  }

  // ---------- Room list ----------
  return (
    <div className="page">
      <div className="page-header">
        <h2 className="page-title">Rooms ({rooms.length})</h2>
        <div style={{display: 'flex', gap: '8px'}}>
          <button className="btn btn-secondary" onClick={copyPublicLink}>🔗 Share Link</button>
          <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}>+ Add Room</button>
        </div>
      </div>

      {showForm && (
        <form className="form-card" onSubmit={handleAdd}>
          <div className="form-group">
            <label>Room Name / Number *</label>
            <input type="text" placeholder="e.g. Room A, 101, Ground Floor Room" value={form.room_number} onChange={e => setForm({...form, room_number: e.target.value})} required />
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>Floor Number</label>
              <input type="number" placeholder="e.g. 1, 2, 3" value={form.floor} onChange={e => setForm({...form, floor: parseInt(e.target.value) || 1})} min="0" />
            </div>
            <div className="form-group">
              <label>Room Type</label>
              <select value={form.room_type} onChange={e => setForm({...form, room_type: e.target.value})}>
                <option>Non-AC</option>
                <option>AC</option>
                <option>Semi-AC</option>
              </select>
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>Sharing Type</label>
              <select value={form.sharing_type} onChange={e => setForm({...form, sharing_type: parseInt(e.target.value), total_beds: parseInt(e.target.value)})}>
                <option value={1}>Single</option>
                <option value={2}>2 Sharing</option>
                <option value={3}>3 Sharing</option>
                <option value={4}>4 Sharing</option>
                <option value={5}>5 Sharing</option>
                <option value={6}>6 Sharing</option>
                <option value={8}>8 Sharing</option>
              </select>
            </div>
            <div className="form-group">
              <label>Rent per Bed (₹)</label>
              <input type="number" placeholder="Monthly rent" value={form.rent_per_bed} onChange={e => setForm({...form, rent_per_bed: parseFloat(e.target.value) || 0})} />
            </div>
          </div>
          <button type="submit" className="btn btn-primary btn-full" disabled={loading}>
            {loading ? 'Adding...' : 'Add Room'}
          </button>
        </form>
      )}

      <div className="rooms-grid">
        {rooms.map(room => (
          <div key={room.id} className="room-card" onClick={() => viewRoom(room.id)}>
            <div className="room-header">
              <h3>{room.room_number}</h3>
              <span className={`badge ${room.occupied_beds >= room.total_beds ? 'badge-red' : 'badge-green'}`}>
                {room.occupied_beds >= room.total_beds ? 'Full' : 'Available'}
              </span>
            </div>
            <div className="room-info">
              <span>Floor {room.floor} | {room.sharing_type} Sharing | {room.room_type}</span>
              <span className="room-occupancy">
                🛏️ {room.occupied_beds}/{room.total_beds} beds
              </span>
            </div>
            {room.rent_per_bed > 0 && <span className="room-rent">₹{room.rent_per_bed}/bed</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

export default Rooms;
