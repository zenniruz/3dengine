import { useEffect, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { ChevronDown, ChevronRight, Check } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { limit } from '../studio/rig'

interface IconProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string; icon: LucideIcon; active?: boolean; size?: number
}
export function IconButton({ icon: Glyph, label, active, size = 16, className = '', ...props }: IconProps) {
  return <button type="button" className={`icon-button ${active ? 'active' : ''} ${className}`}
    title={label} aria-label={label} aria-pressed={active} {...props}><Glyph size={size} /></button>
}
export function Toggle({ label, value, change, disabled }: { label: string; value: boolean; change: () => void; disabled?: boolean }) {
  return <button className="toggle-row" role="switch" aria-checked={value} disabled={disabled} onClick={change}>
    {label}<span className="switch"><span /></span>
  </button>
}
export function Section({ title, action, children, collapsed = false }: { title: string; action?: ReactNode; children: ReactNode; collapsed?: boolean }) {
  const [fold, set] = useState(collapsed)
  return <section className="section">
    <div className="section-head"><button onClick={() => set(!fold)} aria-expanded={!fold}>
      {fold ? <ChevronRight size={14} /> : <ChevronDown size={14} />}{title}</button>{action}</div>
    {!fold && <div className="section-body">{children}</div>}
  </section>
}
export function Field({ value, onCommit, label, step = .01, min = -1000000, max = 1000000, decimals = 2, disabled = false }:
  { value: number; onCommit: (n: number) => void; label: string; step?: number; min?: number; max?: number; decimals?: number; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null)
  const cancelled = useRef(false)
  const display = (Math.abs(value) < 10 ** -decimals / 2 ? 0 : value).toFixed(decimals)
  return <input className="number" aria-label={label} disabled={disabled} inputMode="decimal" value={draft ?? display}
    onFocus={e => { cancelled.current = false; setDraft(display); e.target.select() }}
    onChange={e => setDraft(e.target.value)} onKeyDown={e => {
      if (e.key === 'Escape') { cancelled.current = true; e.currentTarget.blur() }
      if (e.key === 'Enter') e.currentTarget.blur()
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setDraft(limit((Number(draft) || 0) + (e.key === 'ArrowDown' ? -1 : 1) * step * (e.shiftKey ? 10 : 1), min, max).toFixed(decimals))
      }
    }} onBlur={() => {
      if (!cancelled.current && draft?.trim() && draft !== display && Number.isFinite(Number(draft))) {
        onCommit(limit(Number(Number(draft).toFixed(decimals)), min, max))
      }
      setDraft(null)
    }} />
}
export function Range({ label, value, min, max, change, suffix = '' }: { label: string; value: number; change: (v: number) => void; min: number; max: number; suffix?: string }) {
  const progress = `${100 * (value - min) / (max - min)}%`
  return <label className="range"><span>{label}<output>{value}{suffix}</output></span>
    <input aria-label={label} type="range" min={min} max={max} value={value} onChange={e => change(e.target.valueAsNumber)}
      style={{ background: `linear-gradient(to right,var(--accent) ${progress},var(--line) ${progress})` }} /></label>
}
export function Select({ label, children, value, onChange, disabled }: { label: string; children: ReactNode; value: number | string; onChange: (value: string) => void; disabled?: boolean }) {
  return <div className="select"><select aria-label={label} value={value} onChange={e => onChange(e.target.value)} disabled={disabled}>{children}</select><ChevronDown size={13} /></div>
}
export function Menu({ label, children, options, className = '' }: { label: string; children: ReactNode; className?: string;
  options: { name: string; active?: boolean; icon?: LucideIcon; action: () => void }[] }) {
  const [open, set] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const hide = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) set(false) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') set(false) }
    window.addEventListener('pointerdown', hide); window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('pointerdown', hide); window.removeEventListener('keydown', escape) }
  }, [open])
  return <div ref={root} className={`menu ${className}`}>
    <button type="button" className="menu-toggle" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => set(!open)}>
      {children}<ChevronDown size={14} /></button>
    {open && <div className="menu-list" role="menu">{options.map(({ name, active, icon: Glyph, action }, i) =>
      <button role="menuitem" className={active ? 'chosen' : ''} key={i} onClick={() => { set(false); action() }}>
        {Glyph && <Glyph size={15} />}<span>{name}</span>{active && <Check size={15} />}</button>)}</div>}
  </div>
}
