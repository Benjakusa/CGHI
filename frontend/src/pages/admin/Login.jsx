import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, API_BASE } from '../../context/AuthContext';
import { erpFetch } from '../../lib/erpApi';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [setupData, setSetupData] = useState(null);
  const [recoveryCodesIssued, setRecoveryCodesIssued] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { login, refreshBootstrap, pending2fa, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (isAuthenticated && !recoveryCodesIssued) {
      navigate('/erp', { replace: true });
    }
  }, [isAuthenticated, recoveryCodesIssued, navigate]);

  useEffect(() => {
    if (pending2fa.required && pending2fa.enrollmentRequired && !setupData) {
      erpFetch('/api/erp/auth/2fa/setup', { method: 'POST' })
        .then((data) => setSetupData(data))
        .catch((err) => setError(err.message));
    }
  }, [pending2fa.required, pending2fa.enrollmentRequired, setupData]);

  async function handlePasswordSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');

      if (data.requires2fa) {
        await login(data.token, data.admin, {
          requires2fa: true,
          enrollmentRequired: data.enrollmentRequired,
        });
        return;
      }

      await login(data.token, data.admin);
      navigate('/erp');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifySetup(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await erpFetch('/api/erp/auth/2fa/verify-setup', {
        method: 'POST',
        body: { code: totpCode },
      });
      localStorage.setItem('cghi_token', data.token);
      setRecoveryCodesIssued(data.recoveryCodes || []);
      await refreshBootstrap(data.token);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleVerify2fa(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = recoveryMode ? '/api/erp/auth/2fa/recovery' : '/api/erp/auth/2fa/verify';
      const body = recoveryMode ? { recoveryCode } : { code: totpCode };
      const data = await erpFetch(endpoint, { method: 'POST', body });
      await login(data.token, data.user);
      navigate('/erp');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Navbar />
      <main style={{ minHeight: '65vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '40px 20px', backgroundColor: 'var(--surface)' }}>
        <div style={{ background: '#ffffff', padding: '36px', borderRadius: '10px', boxShadow: 'var(--shadow)', width: '100%', maxWidth: '460px' }}>
          <h1 style={{ fontSize: 'var(--fs-h1)', marginBottom: '8px', textAlign: 'center' }}>CGP ERP Sign In</h1>
          <p style={{ textAlign: 'center', color: 'var(--ink-muted)', marginBottom: '24px' }}>
            Unified Enterprise Resource Planning & CMS Workspace
          </p>

          {error && (
            <div style={{ background: '#fef2f2', border: '1px solid #b42318', color: '#7f1d1d', padding: '12px', borderRadius: '6px', marginBottom: '20px', fontSize: 'var(--fs-small)' }}>
              <i className="bi bi-exclamation-circle-fill" style={{ marginRight: '8px' }} aria-hidden="true" />
              {error}
            </div>
          )}

          {recoveryCodesIssued ? (
            <div>
              <h2 style={{ fontSize: 'var(--fs-h3)', marginBottom: '8px' }}>Save Your Recovery Codes</h2>
              <p style={{ fontSize: 'var(--fs-small)', color: 'var(--ink-muted)', marginBottom: '12px' }}>
                Store these single-use recovery codes safely. Each code works once if you lose access to your authenticator app.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', padding: '12px', background: '#f8fafc', border: '1px solid var(--border)', borderRadius: '6px', fontFamily: 'var(--mono)', fontSize: '0.85rem', marginBottom: '20px' }}>
                {recoveryCodesIssued.map((c) => <div key={c}>{c}</div>)}
              </div>
              <button
                type="button"
                className="btn-primary"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => navigate('/erp')}
              >
                Continue to CGP ERP
              </button>
            </div>
          ) : pending2fa.required && pending2fa.enrollmentRequired ? (
            <form onSubmit={handleVerifySetup}>
              <h2 style={{ fontSize: 'var(--fs-h3)', marginBottom: '8px' }}>Authenticator Setup Required</h2>
              <p style={{ fontSize: 'var(--fs-small)', color: 'var(--ink-muted)', marginBottom: '14px' }}>
                Scan this QR code with Google Authenticator or Microsoft Authenticator, then enter the 6-digit code to activate 2FA.
              </p>
              {setupData?.qrDataUrl && (
                <div style={{ textAlign: 'center', marginBottom: '12px' }}>
                  <img src={setupData.qrDataUrl} alt="TOTP 2FA QR Code" style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '8px', background: '#ffffff' }} />
                  <div style={{ fontFamily: 'var(--mono)', fontSize: '0.78rem', marginTop: '6px', wordBreak: 'break-all' }}>
                    Manual Key: {setupData.manualKey}
                  </div>
                </div>
              )}
              <div style={{ marginBottom: '20px' }}>
                <label style={{ display: 'block', marginBottom: '6px', fontSize: 'var(--fs-small)', fontWeight: 'var(--fw-semibold)' }}>
                  6-Digit Verification Code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  style={{ width: '100%', padding: '12px', border: '1px solid var(--border)', borderRadius: '6px', fontFamily: 'var(--mono)', letterSpacing: '0.2em' }}
                  placeholder="123456"
                />
              </div>
              <button type="submit" className="btn-primary" style={{ width: '100%', justifyContent: 'center' }} disabled={loading}>
                {loading ? 'Verifying…' : 'Enable 2FA & Sign In'}
              </button>
              <button type="button" onClick={logout} style={{ marginTop: '10px', width: '100%', background: 'none', border: 'none', color: 'var(--brand)', cursor: 'pointer', padding: '6px' }}>
                Use another account
              </button>
            </form>
          ) : pending2fa.required ? (
            <form onSubmit={handleVerify2fa}>
              <h2 style={{ fontSize: 'var(--fs-h3)', marginBottom: '8px' }}>Two-Factor Verification</h2>
              <p style={{ fontSize: 'var(--fs-small)', color: 'var(--ink-muted)', marginBottom: '16px' }}>
                {recoveryMode
                  ? 'Enter one of your single-use recovery codes.'
                  : 'Enter the 6-digit code from your authenticator app.'}
              </p>
              {recoveryMode ? (
                <div style={{ marginBottom: '20px' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontSize: 'var(--fs-small)', fontWeight: 'var(--fw-semibold)' }}>
                    Recovery Code
                  </label>
                  <input
                    type="text"
                    required
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    style={{ width: '100%', padding: '12px', border: '1px solid var(--border)', borderRadius: '6px', fontFamily: 'var(--mono)' }}
                    placeholder="XXXXX-XXXXX"
                  />
                </div>
              ) : (
                <div style={{ marginBottom: '20px' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontSize: 'var(--fs-small)', fontWeight: 'var(--fw-semibold)' }}>
                    Authenticator Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    style={{ width: '100%', padding: '12px', border: '1px solid var(--border)', borderRadius: '6px', fontFamily: 'var(--mono)', letterSpacing: '0.2em' }}
                    placeholder="123456"
                  />
                </div>
              )}
              <button type="submit" className="btn-primary" style={{ width: '100%', justifyContent: 'center' }} disabled={loading}>
                {loading ? 'Verifying…' : 'Verify & Continue'}
              </button>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '12px', fontSize: '0.85rem' }}>
                <button type="button" onClick={() => setRecoveryMode((m) => !m)} style={{ background: 'none', border: 'none', color: 'var(--brand)', cursor: 'pointer' }}>
                  {recoveryMode ? 'Use authenticator code' : 'Use recovery code'}
                </button>
                <button type="button" onClick={logout} style={{ background: 'none', border: 'none', color: 'var(--ink-muted)', cursor: 'pointer' }}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handlePasswordSubmit}>
              <div style={{ marginBottom: '18px' }}>
                <label style={{ display: 'block', marginBottom: '6px', fontSize: 'var(--fs-small)', fontWeight: 'var(--fw-semibold)' }}>Email Address</label>
                <input
                  type="email"
                  name="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  style={{ width: '100%', padding: '12px', border: '1px solid var(--border)', borderRadius: '6px' }}
                  placeholder="staff@cghpi.org"
                />
              </div>

              <div style={{ marginBottom: '24px' }}>
                <label style={{ display: 'block', marginBottom: '6px', fontSize: 'var(--fs-small)', fontWeight: 'var(--fw-semibold)' }}>Password</label>
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  style={{ width: '100%', padding: '12px', border: '1px solid var(--border)', borderRadius: '6px' }}
                  placeholder="••••••••"
                />
              </div>

              <button type="submit" className="btn-primary" style={{ width: '100%', justifyContent: 'center' }} disabled={loading}>
                {loading ? (
                  <span><i className="bi bi-hourglass-split" style={{ marginRight: '8px' }} aria-hidden="true" />Authenticating…</span>
                ) : (
                  <span><i className="bi bi-box-arrow-in-right" style={{ marginRight: '8px' }} aria-hidden="true" />Sign In</span>
                )}
              </button>
            </form>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
}
