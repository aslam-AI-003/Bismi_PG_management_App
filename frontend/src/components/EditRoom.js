import React, { useState } from 'react';
import axios from 'axios';
import Modal from './Modal';
import MoveTenant from './MoveTenant';

const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

// Edit every detail of a room: name, floor, type, number of beds, rent, status, note.
// Save first shows a summary (nothing is written yet), then Confirm saves.
function EditRoom({ apiUrl, room, onCancel, onSaved }) {
  const [form, setForm] = useState({
    room_number: room.room_number, floor: room.floor, room_type: room.room_type,
    beds: room.beds.length, rent_per_bed: room.rent_per_bed || 0,
    status: room.status || 'Available', maintenance_note: room.maintenance_note || ''
  });
  const [plan, setPlan] = useState(null);       // preview from the server
  const [ticked, setTicked] = useState({});     // tenants whose rent follows the new room rent
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [moveTenantId, setMoveTenantId] = useState(null);

  const set = (k, v) => setForm({ ...form, [k]: v });
  const body = () => ({ ...form, floor: Number(form.floor), rent_per_bed: Number(form.rent_per_bed), beds: Number(form.beds) });

  const review = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await axios.post(`${apiUrl}/api/rooms/${room.id}/plan`, body());
      const p = res.data;
      if (p.errors.length === 0 && p.blockers.length === 0 && p.changes.length === 0 && !p.beds.add.length && !p.beds.remove.length && !p.rent) {
        setError('Edhuvum maaralaa.');
      } else {
        setTicked(Object.fromEntries((p.rent?.tenants || []).map(t => [t.id, t.follows])));
        setPlan(p);
      }
    } catch (err) { setError(err.response?.data?.error || err.message); }
    setBusy(false);
  };

  const save = async (applyRent) => {
    setBusy(true);
    setError('');
    try {
      const ids = applyRent ? Object.keys(ticked).filter(id => ticked[id]).map(Number) : [];
      const res = await axios.put(`${apiUrl}/api/rooms/${room.id}`, { ...body(), apply_rent_to: ids });
      onSaved(res.data);
    } catch (err) {
      setPlan(null);
      setError(err.response?.data?.error || err.message);
    }
    setBusy(false);
  };

  return (
    <div className="form-card">
      <h3 style={{marginBottom: '12px'}}>✏️ Edit {room.room_number}</h3>

      <div className="form-group">
        <label>Room name / number *</label>
        <input type="text" value={form.room_number} onChange={e => set('room_number', e.target.value)} />
      </div>
      <div className="form-row">
        <div className="form-group">
          <label>Floor</label>
          <input type="number" min="0" value={form.floor} onChange={e => set('floor', e.target.value)} />
        </div>
        <div className="form-group">
          <label>Type</label>
          <select value={form.room_type} onChange={e => set('room_type', e.target.value)}>
            <option>Non-AC</option><option>AC</option><option>Semi-AC</option>
          </select>
        </div>
      </div>

      <div className="form-group">
        <label>Beds (sharing)</label>
        <div className="stepper">
          <button type="button" onClick={() => set('beds', Math.max(1, Number(form.beds) - 1))}>−</button>
          <strong>{form.beds}</strong>
          <button type="button" onClick={() => set('beds', Math.min(20, Number(form.beds) + 1))}>+</button>
          <span style={{fontSize: '12px', color: '#666'}}>ippo {room.beds.length} beds irukku</span>
        </div>
      </div>

      <div className="form-row">
        <div className="form-group">
          <label>Rent per bed (₹)</label>
          <input type="number" min="0" value={form.rent_per_bed} onChange={e => set('rent_per_bed', e.target.value)} />
        </div>
        <div className="form-group">
          <label>Status</label>
          <select value={form.status} onChange={e => set('status', e.target.value)}>
            <option>Available</option><option>Under Maintenance</option>
          </select>
        </div>
      </div>
      <div className="form-group">
        <label>Note</label>
        <textarea value={form.maintenance_note} onChange={e => set('maintenance_note', e.target.value)} placeholder="Any notes..." />
      </div>

      {error && <div className="login-error">{error}</div>}
      <div className="action-buttons">
        <button className="btn btn-primary" onClick={review} disabled={busy}>{busy ? 'Please wait...' : 'Save'}</button>
        <button className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>

      {/* Popup: validation problems or tenants standing in the way */}
      {plan && !plan.ok && (
        <Modal onClose={() => setPlan(null)}>
          <h3>⚠ Save panna mudiyala</h3>
          {plan.errors.map((e, i) => <div key={i} className="m-warn">{e}</div>)}
          {plan.blockers.length > 0 && (
            <>
              <div className="m-warn">{form.beds} beds-ku kuraikka kaali beds podhala. Indha tenants irukkaanga:</div>
              {plan.blockers.map(b => (
                <div key={b.bed_id} className="m-row">
                  <span><strong>{b.tenant?.name || 'Tenant'}</strong><br /><small>{b.bed_number}{b.tenant?.phone ? ` | ${b.tenant.phone}` : ''}</small></span>
                  {b.tenant && <button className="btn-sm btn-primary" onClick={() => setMoveTenantId(b.tenant.id)}>🔁 Move</button>}
                </div>
              ))}
              <p className="m-note">Avangala vera bed-ku Move pannunga, illa Check out pannunga. Aprom thirumba Save pannunga.</p>
            </>
          )}
          <button className="btn btn-secondary btn-full" onClick={() => setPlan(null)}>OK</button>
        </Modal>
      )}

      {/* Popup: summary and confirm */}
      {plan && plan.ok && (
        <Modal onClose={() => !busy && setPlan(null)}>
          <h3>Confirm pannunga</h3>
          {plan.changes.map((c, i) => <div key={i} className="m-row">{c}</div>)}
          {plan.beds.add.length > 0 && <div className="m-row">➕ Pudhu beds: {plan.beds.add.join(', ')}</div>}
          {plan.beds.remove.length > 0 && <div className="m-row">➖ Kaali beds remove aagum: {plan.beds.remove.join(', ')}</div>}
          {plan.renames.length > 0 && <div className="m-row">✏ {plan.renames.length} bed(s) peyar maarum ({plan.renames[0].from} → {plan.renames[0].to}{plan.renames.length > 1 ? ', ...' : ''})</div>}

          {plan.rent && (
            <>
              <div className="m-row"><strong>Rent: {money(plan.rent.from)} → {money(plan.rent.to)}</strong></div>
              {plan.rent.tenants.length > 0 ? (
                <>
                  <p className="m-note">Ippo irukkura tenants-kum maathanuma? Tick panna avanga rent maarum. Room rent-ah follow pannuravanga mattum munnadiye tick-la irukkum.</p>
                  {plan.rent.tenants.map(t => (
                    <label key={t.id} className="m-row" style={{cursor: 'pointer'}}>
                      <span><input type="checkbox" checked={!!ticked[t.id]} onChange={e => setTicked({ ...ticked, [t.id]: e.target.checked })} /> {t.name}</span>
                      <span>{money(t.from)} → {t.follows || ticked[t.id] ? money(t.to) : <em>{money(t.from)} (custom)</em>}</span>
                    </label>
                  ))}
                  <p className="m-note">Ippo create aana bills maaraadhu. Adutha bill-la pudhu rent varum.</p>
                </>
              ) : <p className="m-note">Ippo tenants illa. Pudhu tenants-ku indha rent varum.</p>}
            </>
          )}

          {error && <div className="login-error">{error}</div>}
          <div className="action-buttons">
            {plan.rent && plan.rent.tenants.length > 0 ? (
              <>
                <button className="btn btn-primary" onClick={() => save(true)} disabled={busy}>{busy ? 'Saving...' : `Save (${Object.values(ticked).filter(Boolean).length} tenants-ku rent maathu)`}</button>
                <button className="btn btn-secondary" onClick={() => save(false)} disabled={busy}>Pudhu tenants mattum</button>
              </>
            ) : (
              <button className="btn btn-primary" onClick={() => save(false)} disabled={busy}>{busy ? 'Saving...' : 'Confirm & Save'}</button>
            )}
            <button className="btn btn-secondary" onClick={() => setPlan(null)} disabled={busy}>Back</button>
          </div>
        </Modal>
      )}

      {moveTenantId && (
        <MoveTenant apiUrl={apiUrl} tenantId={moveTenantId} onClose={() => setMoveTenantId(null)}
          onDone={() => { setMoveTenantId(null); setPlan(null); onSaved({ refreshOnly: true }); }} />
      )}
    </div>
  );
}

export default EditRoom;
