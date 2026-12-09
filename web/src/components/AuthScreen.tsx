import React, { useState } from 'react';
import { Lock, ShieldCheck, UserPlus } from 'lucide-react';
import { api } from '../api';
import type { Site, ThemeAccent, ThemeMode, User } from '../types';
import { ThemeMenu } from './ThemeMenu';

interface AuthScreenProps {
  initialized: boolean;
  themeMode: ThemeMode;
  themeAccent: ThemeAccent;
  onChangeThemeMode: (m: ThemeMode) => void;
  onChangeThemeAccent: (a: ThemeAccent) => void;
  onAuthenticated: (user: User, sites: Site[]) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialized,
  themeMode,
  themeAccent,
  onChangeThemeMode,
  onChangeThemeAccent,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState(initialized ? '' : 'owner');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!initialized && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      if (!initialized) {
        const res = await api.setupOwner({
          username: username.trim(),
          display_name: displayName.trim() || username.trim(),
          password,
        });
        onAuthenticated(res.user, res.sites);
      } else {
        const res = await api.login({
          username: username.trim(),
          password,
        });
        onAuthenticated(res.user, res.sites);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-theme-corner">
        <ThemeMenu
          mode={themeMode}
          accent={themeAccent}
          onChangeMode={onChangeThemeMode}
          onChangeAccent={onChangeThemeAccent}
        />
      </div>

      <form className="auth-card" onSubmit={handleSubmit}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="brand-icon" style={{ width: 42, height: 42 }}>
            {initialized ? <Lock size={20} /> : <ShieldCheck size={22} />}
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: 20 }}>
              {initialized ? 'Sign In to MCUHive' : 'Set Up MCUHive Owner'}
            </h1>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
              {initialized
                ? 'Access your Raspberry Pi sites, maps, and controls'
                : 'Create the server owner account to manage sites, Picos, and users'}
            </div>
          </div>
        </div>

        {!initialized && (
          <div className="callout" style={{ fontSize: 12 }}>
            This first account becomes the <strong>Server Owner</strong> with full access to all
            sites, Wi-Fi provisioning settings, and user permission controls.
          </div>
        )}

        {error && <div className="callout error">{error}</div>}

        <div className="field">
          <label>Username</label>
          <input
            className="input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g., admin"
            autoComplete="username"
            required
            autoFocus
          />
        </div>

        {!initialized && (
          <div className="field">
            <label>Display Name</label>
            <input
              className="input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g., Alex (Owner)"
            />
          </div>
        )}

        <div className="field">
          <label>Password</label>
          <input
            type="password"
            className="input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 6 characters"
            autoComplete={initialized ? 'current-password' : 'new-password'}
            required
          />
        </div>

        {!initialized && (
          <div className="field">
            <label>Confirm Password</label>
            <input
              type="password"
              className="input"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              autoComplete="new-password"
              required
            />
          </div>
        )}

        <button type="submit" className="btn btn-primary" disabled={submitting} style={{ padding: '10px 14px' }}>
          {!initialized ? <UserPlus size={15} /> : <Lock size={15} />}
          {submitting
            ? initialized
              ? 'Signing in…'
              : 'Creating owner account…'
            : initialized
              ? 'Sign In'
              : 'Create Owner Account'}
        </button>
      </form>
    </div>
  );
};
