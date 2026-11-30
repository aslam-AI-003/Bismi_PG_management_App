// Keeps the login token on every axios request and signs the user out when the session expires.
import axios from 'axios';

const KEYS = ['bismi_role', 'bismi_token', 'bismi_tenant', 'bismi_must_change'];

export function setAuthToken(token) {
  if (token) {
    axios.defaults.headers.common.Authorization = `Bearer ${token}`;
    localStorage.setItem('bismi_token', token);
  } else {
    delete axios.defaults.headers.common.Authorization;
    localStorage.removeItem('bismi_token');
  }
}

export function clearSession() {
  KEYS.forEach(k => localStorage.removeItem(k));
  delete axios.defaults.headers.common.Authorization;
}

const saved = localStorage.getItem('bismi_token');
if (saved) setAuthToken(saved);

axios.interceptors.response.use(
  res => res,
  err => {
    const url = err.config?.url || '';
    const isAuthCall = url.includes('/login') || url.includes('change-password');
    if (err.response?.status === 401 && !isAuthCall && localStorage.getItem('bismi_token')) {
      clearSession();
      window.location.reload();
    }
    return Promise.reject(err);
  }
);
