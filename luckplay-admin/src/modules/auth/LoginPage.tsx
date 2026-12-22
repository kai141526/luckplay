import { useState, type FormEvent } from 'react';
import { adminFetch, type AuthSessionData } from '../../app/api';

export function LoginPage({ onLoggedIn }: { onLoggedIn: (res: AuthSessionData) => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await adminFetch<AuthSessionData>('/api/v1/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      onLoggedIn(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查账号密码');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="luka-login-page">
      <div className="luka-login-card">
        <div className="luka-login-brand">
          <img src="/assets/brands/luckplay-symbol-cobalt.svg" alt="Luckplay" />
          <div>
            <h1 className="luka-login-title">Luckplay Admin</h1>
            <span className="luka-brand-tag">Zone 5 · Internal :9443</span>
          </div>
        </div>
        <p className="luka-login-sub">
          有状态 Opaque Session（HttpOnly Cookie · 3h 空闲 / 12h 绝对上限），所有操作均受 RBAC 与授权站点范围隔离。
        </p>

        {error && <div className="luka-toast is-err">{error}</div>}

        <form onSubmit={handleSubmit} className="luka-form-grid">
          <label>
            <span>操作员账号</span>
            <input
              className="luka-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
            />
          </label>
          <label>
            <span>密码</span>
            <input
              className="luka-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <button type="submit" className="luka-btn primary" disabled={loading} style={{ width: '100%', marginTop: 4 }}>
            {loading ? '正在验证会话...' : '登录运营管理台'}
          </button>
        </form>
      </div>
    </div>
  );
}
