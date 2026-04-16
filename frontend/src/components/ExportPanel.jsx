import { useState } from 'react'
import axios from 'axios'

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000'

const ALL_STEMS = ['vocals', 'drums', 'bass', 'other']

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export default function ExportPanel({ songData }) {
  const { song_id } = songData
  const [checked, setChecked] = useState(
    Object.fromEntries(ALL_STEMS.map((s) => [s, true]))
  )
  const [downloading, setDownloading] = useState(false)
  const [progress, setProgress] = useState('')

  const toggle = (stem) =>
    setChecked((prev) => ({ ...prev, [stem]: !prev[stem] }))

  const setPreset = (stems) => {
    const next = Object.fromEntries(ALL_STEMS.map((s) => [s, stems.includes(s)]))
    setChecked(next)
  }

  const exportMix = async () => {
    const selected = ALL_STEMS.filter((s) => checked[s])
    if (!selected.length) { alert('Select at least one stem.'); return }

    setDownloading(true)
    setProgress('Mixing stems…')
    try {
      const res = await axios.post(
        `${API}/export-mix/${song_id}`,
        { stems: selected },
        { responseType: 'blob' }
      )
      const filename = `${song_id}_${selected.join('_')}.wav`
      downloadBlob(res.data, filename)
      setProgress('Done!')
    } catch (e) {
      setProgress('Export failed: ' + (e.message || 'unknown error'))
    } finally {
      setDownloading(false)
    }
  }

  const exportAll = async () => {
    setDownloading(true)
    for (const stem of ALL_STEMS) {
      setProgress(`Downloading ${stem}…`)
      try {
        const res = await axios.get(`${API}/export/${song_id}/${stem}`, {
          responseType: 'blob',
        })
        downloadBlob(res.data, `${song_id}_${stem}.wav`)
      } catch (e) {
        setProgress(`Failed on ${stem}: ${e.message}`)
      }
    }
    setProgress('All stems downloaded!')
    setDownloading(false)
  }

  return (
    <section className="bg-white/5 rounded-2xl p-6 border border-white/10">
      <h2 className="text-lg font-semibold text-white mb-4">Export</h2>

      {/* Preset buttons */}
      <div className="flex flex-wrap gap-2 mb-5">
        <button
          onClick={() => setPreset(ALL_STEMS)}
          className="px-3 py-1.5 bg-white/10 hover:bg-white/15 rounded-lg text-sm text-white/70 transition-colors"
        >
          Full Song
        </button>
        <button
          onClick={() => setPreset(['vocals'])}
          className="px-3 py-1.5 bg-[#E8576A]/20 hover:bg-[#E8576A]/30 rounded-lg text-sm text-[#E8576A] transition-colors"
        >
          Vocals Only
        </button>
        <button
          onClick={() => setPreset(['drums', 'bass', 'other'])}
          className="px-3 py-1.5 bg-white/10 hover:bg-white/15 rounded-lg text-sm text-white/70 transition-colors"
        >
          Instrumental (no vocals)
        </button>
      </div>

      {/* Checkboxes */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
        {[
          { key: 'vocals', label: 'Vocals', color: '#E8576A' },
          { key: 'drums',  label: 'Drums',  color: '#F5A623' },
          { key: 'bass',   label: 'Bass',   color: '#4A90E2' },
          { key: 'other',  label: 'Other',  color: '#5AC8C8' },
        ].map(({ key, label, color }) => (
          <label
            key={key}
            className="flex items-center gap-2 cursor-pointer select-none"
          >
            <input
              type="checkbox"
              checked={checked[key]}
              onChange={() => toggle(key)}
              className="w-4 h-4 rounded"
              style={{ accentColor: color }}
            />
            <span className="text-sm" style={{ color: checked[key] ? color : 'rgba(255,255,255,0.4)' }}>
              {label}
            </span>
          </label>
        ))}
      </div>

      {/* Action buttons */}
      <div className="flex flex-wrap gap-3 items-center">
        <button
          onClick={exportMix}
          disabled={downloading}
          className="px-5 py-2.5 bg-[#E8576A] hover:bg-[#d44d5f] disabled:opacity-40 text-white font-semibold rounded-xl transition-colors"
        >
          Export Selected
        </button>
        <button
          onClick={exportAll}
          disabled={downloading}
          className="px-5 py-2.5 bg-white/10 hover:bg-white/15 disabled:opacity-40 text-white/80 font-semibold rounded-xl transition-colors"
        >
          Export All Stems Individually
        </button>

        {progress && (
          <span className="text-white/50 text-sm">{progress}</span>
        )}
      </div>
    </section>
  )
}
