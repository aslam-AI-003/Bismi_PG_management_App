import React, { useState, useEffect } from 'react';
import axios from 'axios';
import './styles.css';
import Login from './components/Login';
import TenantDashboard from './components/TenantDashboard';
import Dashboard from './components/Dashboard';
import Customers from './components/Customers';
import Rooms from './components/Rooms';
import Payments from './components/Payments';
import Expenses from './components/Expenses';
import Issues from './components/Issues';
import Reports from './components/Reports';
import TenantProfile from './components/TenantProfile';
import ChangePassword from './components/ChangePassword';
import PublicRooms from './components/PublicRooms';
import Billing from './components/Billing';
import ExportPage from './components/ExportPage';
import PaymentSettings from './components/PaymentSettings';
import ActivityLog from './components/ActivityLog';
import { clearSession } from './auth';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:3001';

function App() {
  const [role, setRole] = useState(null);
  const [tenant, setTenant] = useState(null);
  const [currentPage, setCurrentPage] = useState('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [viewProfileId, setViewProfileId] = useState(null);
  const [openIssues, setOpenIssues] = useState(0);
  const [mustChange, setMustChange] = useState(false);

  // Admin: number of open issues for the badge, refreshed every minute and when the page changes
  useEffect(() => {
    if (role !== 'admin' || mustChange) return undefined;
    const load = () => axios.get(`${API_URL}/api/issues/count`).then(r => setOpenIssues(r.data.open || 0)).catch(() => {});
    load();
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, [role, mustChange, currentPage]);

  useEffect(() => {
    const savedRole = localStorage.getItem('bismi_role');
    if (!localStorage.getItem('bismi_token')) return;
    if (savedRole === 'admin') {
      setRole('admin');
      setMustChange(localStorage.getItem('bismi_must_change') === '1');
    } else if (savedRole === 'tenant') {
      const savedTenant = localStorage.getItem('bismi_tenant');
      if (savedTenant) {
        setRole('tenant');
        setTenant(JSON.parse(savedTenant));
      }
    }
  }, []);

  const handleLogin = (userRole, tenantData) => {
    setRole(userRole);
    setTenant(tenantData);
    setMustChange(userRole === 'admin' && localStorage.getItem('bismi_must_change') === '1');
  };

  const handleLogout = () => {
    clearSession();
    setMustChange(false);
    setRole(null);
    setTenant(null);
    setCurrentPage('dashboard');
  };

  // Public rooms page: no login needed
  if (window.location.pathname.replace(/\/$/, '') === '/rooms') {
    return <PublicRooms apiUrl={API_URL} />;
  }

  // Show Login if not logged in
  if (!role) {
    return <Login apiUrl={API_URL} onLogin={handleLogin} />;
  }

  // Admin must set a new password before using the app
  if (role === 'admin' && mustChange) {
    return <ChangePassword apiUrl={API_URL} role="admin" forced onDone={() => setMustChange(false)} />;
  }

  // Show Tenant Dashboard
  if (role === 'tenant') {
    return <TenantDashboard apiUrl={API_URL} tenant={tenant} onLogout={handleLogout} />;
  }

  // Tenant Profile View
  if (viewProfileId) {
    return (
      <div className="app">
        <div className="main-content">
          <TenantProfile apiUrl={API_URL} tenantId={viewProfileId} onBack={() => setViewProfileId(null)} />
        </div>
      </div>
    );
  }

  // Admin Dashboard
  const renderPage = () => {
    switch(currentPage) {
      case 'dashboard': return <Dashboard apiUrl={API_URL} onNavigate={setCurrentPage} />;
      case 'customers': return <Customers apiUrl={API_URL} onViewProfile={setViewProfileId} />;
      case 'rooms': return <Rooms apiUrl={API_URL} />;
      case 'payments': return <Payments apiUrl={API_URL} />;
      case 'expenses': return <Expenses apiUrl={API_URL} />;
      case 'issues': return <Issues apiUrl={API_URL} />;
      case 'reports': return <Reports apiUrl={API_URL} />;
      case 'billing': return <Billing apiUrl={API_URL} />;
      case 'settings': return <PaymentSettings apiUrl={API_URL} />;
      case 'export': return <ExportPage apiUrl={API_URL} />;
      case 'activity': return <ActivityLog apiUrl={API_URL} />;
      default: return <Dashboard apiUrl={API_URL} onNavigate={setCurrentPage} />;
    }
  };

  return (
    <div className="app">
      {/* Header */}
      <div className="header">
        <button className="menu-btn" onClick={() => setSidebarOpen(true)}>☰{openIssues > 0 && <span style={{color: '#ff5252', fontSize: '12px', verticalAlign: 'super'}}> ●</span>}</button>
        <img src="/logo.png" alt="Logo" className="header-logo" />
        <h1>BISMI MEN'S PLAZA</h1>
        <span className="header-badge">Admin</span>
      </div>

      {/* Sidebar */}
      {sidebarOpen && <div className="overlay" onClick={() => setSidebarOpen(false)} />}
      <div className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <img src="/logo.png" alt="Logo" className="sidebar-logo" />
          <h2>BISMI MEN'S PLAZA</h2>
          <p className="sidebar-subtitle">Admin Panel</p>
        </div>
        {[
          { id: 'billing', icon: '🧾', label: 'Bills' },
          { id: 'dashboard', icon: '🏠', label: 'Dashboard' },
          { id: 'customers', icon: '👥', label: 'Tenants' },
          { id: 'rooms', icon: '🛏️', label: 'Rooms' },
          { id: 'payments', icon: '💰', label: 'Payments' },
          { id: 'expenses', icon: '📤', label: 'Expenses' },
          { id: 'issues', icon: '🎫', label: 'Issues' },
          { id: 'reports', icon: '📊', label: 'Reports' },
          { id: 'settings', icon: '⚙️', label: 'Payment Details' },
          { id: 'export', icon: '📁', label: 'Export & Backup' },
          { id: 'activity', icon: '📝', label: 'Activity Log' },
        ].map(item => (
          <button key={item.id} className={`nav-item ${currentPage === item.id ? 'active' : ''}`}
            onClick={() => { setCurrentPage(item.id); setSidebarOpen(false); }}>
            <span className="nav-icon">{item.icon}</span> {item.label}
            {item.id === 'issues' && openIssues > 0 && <span style={{marginLeft: 'auto', background: '#d32f2f', color: '#fff', borderRadius: '10px', padding: '1px 8px', fontSize: '12px'}}>{openIssues}</span>}
          </button>
        ))}
        <button className="nav-item" onClick={handleLogout}>
          <span className="nav-icon">🚪</span> Logout
        </button>
        <div className="sidebar-footer">
          <p className="developer-name">ASVEN Technology</p>
          <p>v2.0</p>
        </div>
      </div>

      {/* Watermark */}
      <div className="watermark"><img src="/logo.png" alt="" /></div>

      {/* Main Content */}
      <div className="main-content">
        {renderPage()}
      </div>

      {/* Bottom Nav */}
      <div className="bottom-nav">
        {[
          { id: 'dashboard', icon: '🏠', label: 'Dashboard' },
          { id: 'billing', icon: '🧾', label: 'Bills' },
          { id: 'customers', icon: '👥', label: 'Tenants' },
          { id: 'rooms', icon: '🛏️', label: 'Rooms' },
          { id: 'payments', icon: '💰', label: 'Payments' },
        ].map(item => (
          <button key={item.id} className={`bottom-nav-item ${currentPage === item.id ? 'active' : ''}`}
            onClick={() => setCurrentPage(item.id)}>
            <span className="bottom-nav-icon">{item.icon}</span>
            <span className="bottom-nav-label">{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default App;
