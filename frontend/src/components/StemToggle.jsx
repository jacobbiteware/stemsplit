/**
 * Pill-style toggle button for a single stem.
 * Props:
 *   label    - display name (e.g. "Vocals")
 *   color    - hex accent color
 *   active   - boolean
 *   onToggle - () => void
 */
export default function StemToggle({ label, color, active, onToggle }) {
  return (
    <button
      onClick={onToggle}
      className="px-3 py-1 rounded-full text-xs font-semibold transition-all select-none"
      style={{
        backgroundColor: active ? color : 'rgba(255,255,255,0.08)',
        color: active ? '#fff' : 'rgba(255,255,255,0.4)',
        boxShadow: active ? `0 0 8px ${color}55` : 'none',
      }}
    >
      {label}
    </button>
  )
}
