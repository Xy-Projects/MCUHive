import React, { useEffect, useRef, useState } from 'react';
import { Check, Contrast, Moon, Palette, Sun } from 'lucide-react';
import type { ThemeAccent, ThemeMode } from '../types';

const MODES: { id: ThemeMode; label: string; icon: React.ReactNode }[] = [
  { id: 'dark', label: 'Dark', icon: <Moon size={13} /> },
  { id: 'light', label: 'Light', icon: <Sun size={13} /> },
  { id: 'hc-dark', label: 'HC Black', icon: <Contrast size={13} /> },
  { id: 'hc-light', label: 'HC White', icon: <Contrast size={13} /> },
];

const ACCENTS: { id: ThemeAccent; label: string; hex: string }[] = [
  { id: 'red', label: 'Red', hex: '#ef4444' },
  { id: 'orange', label: 'Orange', hex: '#f97316' },
  { id: 'yellow', label: 'Yellow', hex: '#eab308' },
  { id: 'green', label: 'Green', hex: '#10b981' },
  { id: 'blue', label: 'Blue', hex: '#0ea5e9' },
  { id: 'purple', label: 'Purple', hex: '#a855f7' },
];

interface ThemeMenuProps {
  mode: ThemeMode;
  accent: ThemeAccent;
  onChangeMode: (mode: ThemeMode) => void;
  onChangeAccent: (accent: ThemeAccent) => void;
}

export const ThemeMenu: React.FC<ThemeMenuProps> = ({
  mode,
  accent,
  onChangeMode,
  onChangeAccent,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div className="theme-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => setOpen((o) => !o)}
        title="Customize light/dark/high-contrast mode and accent color"
      >
        <Palette size={14} />
        <span className="hide-lg-label">Theme</span>
      </button>

      {open && (
        <div className="theme-popover">
          <div>
            <div className="theme-section-label">Display Mode</div>
            <div className="mode-grid">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`mode-btn ${mode === m.id ? 'active' : ''}`}
                  onClick={() => onChangeMode(m.id)}
                >
                  {m.icon}
                  <span>{m.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="theme-section-label">Accent Color</div>
            <div className="swatch-grid">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className={`swatch-btn ${accent === a.id ? 'active' : ''}`}
                  style={{ background: a.hex }}
                  title={a.label}
                  aria-label={a.label}
                  onClick={() => onChangeAccent(a.id)}
                >
                  {accent === a.id && (
                    <Check size={14} color={a.id === 'yellow' ? '#090d14' : '#ffffff'} strokeWidth={3} />
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
