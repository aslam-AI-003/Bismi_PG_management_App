import React, { useState } from 'react';
import axios from 'axios';
import PasswordInput from './PasswordInput';
import { setAuthToken } from '../auth';

// role: 'admin' (forced on first login, min 8 chars) or 'tenant' (optional, min 4 chars)
function ChangePassword({ apiUrl, role, forced, onDone, onCancel }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const minLen = role === 'admin' ? 8 : 4;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (next.length < minLen) return setError(`New password must be at least ${minLen} characters`);
    if (next !== confirm) return setError('Passwords do not match');
    setLoading(true);
    try {
      const res = await axios.post(`${apiUrl}/api/${role}/change-password`, { current_password: current, new_password: next });
      if (res.data.token) setAuthToken(res.data.token);
      localStorage.removeItem('bismi_must_change');
      onDone();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not change password');
    }
    setLoading(false);
  };

  const form = (
    <form className="login-form" onSubmit={submit}>
      <div className="login-field">
        <label>Current Password</label>
        <PasswordInput value={current} onChange={e => setCurrent(e.target.value)} required autoComplete="current-password" />
      </div>
      <div className="login-field">
        <label>New Password (min {minLen} characters)</label>
        <PasswordInput value={next} onChange={e => setNext(e.target.value)} required autoComplete="new-password" />
      </div>
      <div className="login-field">
        <label>Confirm New Password</label>
        <PasswordInput value={confirm} onChange={e => setConfirm(e.target.value)} required autoComplete="new-password" />
      </div>
      {error && <div className="login-error">{error}</div>}
      <button type="submit" className="login-btn" disabled={loading}>{loading ? 'Saving...' : 'Change Password'}</button>
      {onCancel && <button type="button" className="login-back" onClick={onCancel}>Cancel</button>}
    </form>
  );

  if (!forced) return <div className="form-card"><h3 style={{marginBottom: '12px'}}>🔑 Change Password</h3>{form}</div>;

  return (
    <div className="login-page">
      <div className="login-container">
        <img src="/logo.png" alt="Bismi" className="login-logo-img" />
        <h1 className="login-title">BISMI MEN'S PLAZA</h1>
        <h2 className="login-role-title">🔑 Set a New Password</h2>
        <p style={{textAlign: 'center', fontSize: '13px', margin: '0 0 12px'}}>For security, choose a new password before continuing.</p>
        {form}
      </div>
    </div>
  );
}

export default ChangePassword;
