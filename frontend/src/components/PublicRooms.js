import React, { useState, useEffect } from 'react';
import axios from 'axios';

// Public page (no login) at /rooms: vacant beds, rent, photos and an "Enquire on WhatsApp" button.
function PublicRooms({ apiUrl }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [typeFilter, setTypeFilter] = useState('All');
  const [sharingFilter, setSharingFilter] = useState('All');

  useEffect(() => {
    axios.get(`${apiUrl}/api/public/rooms`)
      .then(res => setData(res.data))
      .catch(() => setError('Could not load rooms. Please try again.'));
  }, [apiUrl]);

  if (error) return <div className="pub-page"><div className="pub-wrap"><p className="login-error">{error}</p></div></div>;
  if (!data) return <div className="loading">Loading...</div>;

  const { hostel, rooms } = data;
  const types = ['All', ...new Set(rooms.map(r => r.room_type))];
  const sharings = ['All', ...[...new Set(rooms.map(r => r.sharing_type))].sort((a, b) => a - b)];
  const shown = rooms.filter(r => (typeFilter === 'All' || r.room_type === typeFilter) && (sharingFilter === 'All' || r.sharing_type === sharingFilter));
  const sharingLabel = (n) => (n === 1 ? 'Single' : `${n} Sharing`);

  const enquiryLink = (r) => {
    const price = Number(r.rent_per_bed) > 0 ? `, ₹${r.rent_per_bed}/month` : '';
    const msg = `Hi, I saw ${hostel.name} online. I'm interested in a bed in ${r.room_number} (${sharingLabel(r.sharing_type)}, ${r.room_type}${price}). Is it available? Please share the rent details.`;
    return `https://wa.me/91${hostel.phone}?text=${encodeURIComponent(msg)}`;
  };

  return (
    <div className="pub-page">
      <div className="pub-header">
        <img src="/logo.png" alt="" />
        <h1>{hostel.name}</h1>
        <p>{hostel.address || 'PG accommodation'} | Available rooms</p>
      </div>

      <div className="pub-wrap">
        <div className="pub-filters">
          {types.map(t => <button key={t} className={`pub-chip ${typeFilter === t ? 'active' : ''}`} onClick={() => setTypeFilter(t)}>{t}</button>)}
          {sharings.map(s => <button key={'s' + s} className={`pub-chip ${sharingFilter === s ? 'active' : ''}`} onClick={() => setSharingFilter(s)}>{s === 'All' ? 'Any sharing' : sharingLabel(s)}</button>)}
        </div>

        {shown.map(r => (
          <div key={r.id} className="pub-card">
            {r.photos.length > 0 ? (
              <div className="pub-photos">{r.photos.map(u => <img key={u} src={u} alt={r.room_number} loading="lazy" />)}</div>
            ) : <div className="pub-nophoto">🛏️</div>}
            <div className="pub-body">
              <div className="pub-title">
                <h3>{r.room_number}</h3>
                {Number(r.rent_per_bed) > 0
                  ? <span className="pub-rent">₹{Number(r.rent_per_bed).toLocaleString('en-IN')} <small>/ bed / month</small></span>
                  : <span className="pub-rent"><small>Ask for rent</small></span>}
              </div>
              <div className="pub-meta">
                <span className="pub-tag">{sharingLabel(r.sharing_type)}</span>
                <span className="pub-tag">{r.room_type}</span>
                <span className="pub-tag">Floor {r.floor}</span>
                <span className={`pub-tag ${r.vacant_beds === 1 ? 'warn' : ''}`}>{r.vacant_beds === 1 ? 'Only 1 bed left' : `${r.vacant_beds} beds available`}</span>
              </div>
              {hostel.phone && (
                <div className="pub-actions">
                  <a className="pub-wa" href={enquiryLink(r)} target="_blank" rel="noreferrer">📱 Enquire on WhatsApp</a>
                  <a className="pub-call" href={`tel:+91${hostel.phone}`}>📞 Call</a>
                </div>
              )}
            </div>
          </div>
        ))}
        {shown.length === 0 && <p className="empty-text">{rooms.length === 0 ? 'No beds available right now. Please check again soon.' : 'No rooms match this filter.'}</p>}

        <div className="pub-foot">Already staying here? <a href="/">Tenant login</a><br />Developed by ASVEN Technology</div>
      </div>
    </div>
  );
}

export default PublicRooms;
