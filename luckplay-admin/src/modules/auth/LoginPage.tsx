import { useState, type FormEvent } from 'react';
import { adminFetch, type MenuItem, type Operator } from '../../app/api';

interface LoginResponse {
  operator: Operator;
  perms: string[];
  menus: MenuItem[];
}

export function LoginPage({ onLoggedIn }: { onLoggedIn: (res: LoginResponse) => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await adminFetch<LoginResponse>('/api/v1/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      onLoggedIn(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 380, margin: '80px auto', padding: 24, border: '1px solid #e2e8f0', borderRadius: 12 }}>
      <h2 style={{ marginTop: 0 }}>Luckplay Admin · Zone 5 (:9443)</h2>
      <p style={{ color: '#64748b', fontSize: 13 }}>有状态 Opaque Session（HttpOnly Cookie · 3h 空闲 / 12h 绝对上限）</p>
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>用户名</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} required style={{ padding: 8 }} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>密码</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required style={{ padding: 8 }} />
        </label>
        {error && <div style={{ color: '#dc2626', fontSize: 13 }}>{error}</div>}
        <button type="submit" disabled={loading} style={{ padding: '10px 16px', cursor: 'pointer' }}>
          {loading ? '登录中...' : '登录管理台'}
        </button>
      </form>
    </div>
  );
}
