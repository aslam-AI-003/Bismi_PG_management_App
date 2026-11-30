import React, { useState, useEffect } from 'react';
import axios from 'axios';

function Dashboard({ apiUrl, onNavigate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState(null);

  useEffect(() => {
    fetchDashboard();
    axios.get(`${apiUrl}/api/dashboard/analytics`).then(res => setAnalytics(res.data)).catch(err => console.error(err));
  }, []);

  const fetchDashboard = async () => {
    try {
      const res = await axios.get(`${apiUrl}/api/dashboard`);
      setData(res.data);
    } catch (err) {
      console.error('Dashboard fetch error:', err);
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <div className="loading">Loading...</div>;

  return (
    <div className="dashboard">
      <h2 className="page-title">Dashboard</h2>
      
      <div className="stats-grid">
        <div className="stat-card blue" onClick={() => onNavigate('rooms')}>
          <div className="stat-icon">🛏️</div>
          <div className="stat-info">
            <span className="stat-number">{data?.totalBeds || 0}</span>
            <span className="stat-label">Total Beds</span>
          </div>
        </div>

        <div className="stat-card green" onClick={() => onNavigate('customers')}>
          <div className="stat-icon">👥</div>
          <div className="stat-info">
            <span className="stat-number">{data?.occupiedBeds || 0}</span>
            <span className="stat-label">Occupied</span>
          </div>
        </div>

        <div className="stat-card orange">
          <div className="stat-icon">🏠</div>
          <div className="stat-info">
            <span className="stat-number">{data?.vacantBeds || 0}</span>
            <span className="stat-label">Vacant Beds</span>
          </div>
        </div>

        <div className="stat-card purple" onClick={() => onNavigate('customers')}>
          <div className="stat-icon">👤</div>
          <div className="stat-info">
            <span className="stat-number">{data?.activeCustomers || 0}</span>
            <span className="stat-label">Active Tenants</span>
          </div>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card income" onClick={() => onNavigate('payments')}>
          <div className="stat-icon">💰</div>
          <div className="stat-info">
            <span className="stat-number">₹{data?.monthlyIncome || 0}</span>
            <span className="stat-label">Monthly Income</span>
          </div>
        </div>

        <div className="stat-card expense" onClick={() => onNavigate('expenses')}>
          <div className="stat-icon">📉</div>
          <div className="stat-info">
            <span className="stat-number">₹{data?.monthlyExpense || 0}</span>
            <span className="stat-label">Monthly Expense</span>
          </div>
        </div>

        <div className="stat-card pending" onClick={() => onNavigate('payments')}>
          <div className="stat-icon">⏳</div>
          <div className="stat-info">
            <span className="stat-number">₹{data?.pendingPayments || 0}</span>
            <span className="stat-label">Pending</span>
          </div>
        </div>

        <div className="stat-card rate">
          <div className="stat-icon">📊</div>
          <div className="stat-info">
            <span className="stat-number">{data?.occupancyRate || 0}%</span>
            <span className="stat-label">Occupancy Rate</span>
          </div>
        </div>
      </div>

      {analytics && (() => {
        const { trend, defaulters, total_overdue } = analytics;
        const maxMoney = Math.max(1, ...trend.map(t => Math.max(t.income, t.expense)));
        const short = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
        return (
          <>
            <div className="chart-card">
              <h3>💰 Income vs Expense</h3>
              <p className="chart-sub">Last 6 months. Income = rent paid for that month.</p>
              <div className="chart-bars">
                {trend.map(t => (
                  <div key={t.label + t.year} className="chart-col">
                    <div className="chart-pair">
                      <div className="chart-bar income" style={{height: `${(t.income / maxMoney) * 100}%`}}>{t.income > 0 && <span>{short(t.income)}</span>}</div>
                      <div className="chart-bar expense" style={{height: `${(t.expense / maxMoney) * 100}%`}}>{t.expense > 0 && <span>{short(t.expense)}</span>}</div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="chart-labels">{trend.map(t => <div key={t.label + t.year}>{t.label}</div>)}</div>
              <div className="chart-legend"><span><i style={{background: '#2e9e5b'}} />Income</span><span><i style={{background: '#e57373'}} />Expense</span></div>
            </div>

            <div className="chart-card">
              <h3>📈 Occupancy</h3>
              <p className="chart-sub">Estimated from check-in and check-out dates, at month end.</p>
              <div className="chart-bars">
                {trend.map(t => (
                  <div key={t.label + t.year} className="chart-col">
                    <div className="chart-pair">
                      <div className="chart-bar occ" style={{height: `${t.occupancy}%`}}><span>{t.occupancy}%</span></div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="chart-labels">{trend.map(t => <div key={t.label + t.year}>{t.label}</div>)}</div>
            </div>

            <div className="chart-card">
              <h3>⚠️ Defaulters {defaulters.length > 0 && <span style={{color: '#d32f2f'}}>({defaulters.length} | ₹{total_overdue})</span>}</h3>
              <p className="chart-sub">Tenants with rent unpaid after the due date.</p>
              {defaulters.length === 0 && <p className="empty-text">No one is overdue 🎉</p>}
              {defaulters.map(d => (
                <div key={d.customer_id} className="defaulter">
                  <div>
                    <strong>{d.name}</strong> <span style={{color: '#666'}}>{d.room}</span>
                    <small>{d.months.join(', ')} | {d.max_days_overdue} days overdue</small>
                  </div>
                  <div style={{textAlign: 'right'}}>
                    <div className="due">₹{d.total_due}</div>
                    {d.whatsapp_link && <a className="btn-sm btn-whatsapp" href={d.whatsapp_link} target="_blank" rel="noreferrer">📱 Remind</a>}
                  </div>
                </div>
              ))}
            </div>
          </>
        );
      })()}

      <div className="quick-actions">
        <h3>Quick Actions</h3>
        <div className="action-grid">
          <button className="action-btn" onClick={() => onNavigate('customers')}>
            <span>➕</span> Add Tenant
          </button>
          <button className="action-btn" onClick={() => onNavigate('payments')}>
            <span>💳</span> Record Payment
          </button>
          <button className="action-btn" onClick={() => onNavigate('electricity')}>
            <span>⚡</span> Meter Reading
          </button>
          <button className="action-btn" onClick={() => onNavigate('expenses')}>
            <span>📝</span> Add Expense
          </button>
        </div>
      </div>
    </div>
  );
}

export default Dashboard;
