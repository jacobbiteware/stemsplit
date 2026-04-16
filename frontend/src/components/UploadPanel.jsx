import { useState, useRef, useEffect } from 'react'
import axios from 'axios'

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000'

const STEPS = [
  'Downloading audio…',
  'Separating stems — this may take 1–3 minutes on CPU…',
  'Almost done…',
]

export default function UploadPanel({ onSongReady }) {
  const [tab, setTab]           = useState('file')
  const [file, setFile]         = useState(null)
  const [youtubeUrl, setYoutubeUrl] = useState('')
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading]   = useState(false)
  const [stepIdx, setStepIdx]   = useState(0)
  const [error, setError]       = useState('')

  // YouTube sign-in flow
  const [authState, setAuthState] = useState(null) // null | {status, message}
  const [authPolling, setAuthPolling] = useState(false)
  const fileRef = useRef()
  const pollRef = useRef(null)

  // Poll auth status while sign-in is in progress
  useEffect(() => {
    if (!authPolling) return
    pollRef.current = setInterval(async () => {
      try {
        const res = await axios.get(`${API}/youtube-auth-status`)
        setAuthState(res.data)
        if (res.data.status === 'done' || res.data.status === 'error') {
          setAuthPolling(false)
          clearInterval(pollRef.current)
        }
      } catch {}
    }, 1500)
    return () => clearInterval(pollRef.current)
  }, [authPolling])

  const startYouTubeSignIn = async () => {
    setError('')
    setAuthState({ status: 'running', message: 'Opening browser…' })
    setAuthPolling(true)
    try {
      await axios.post(`${API}/youtube-auth-start`)
    } catch (e) {
      setAuthState({ status: 'error', message: e.message })
      setAuthPolling(false)
    }
  }

  // ── Drag-and-drop ─────────────────────────────────────────────────────────
  const handleDrop = (e) => {
    e.preventDefault()
    setDragging(false)
    const f = e.dataTransfer.files[0]
    if (f) setFile(f)
  }

  // ── Submit ────────────────────────────────────────────────────────────────
  const handleSubmit = async () => {
    setError('')
    setAuthState(null)
    setLoading(true)
    setStepIdx(0)

    const timer = setInterval(() => {
      setStepIdx((i) => Math.min(i + 1, STEPS.length - 1))
    }, 8000)

    try {
      let data
      if (tab === 'file') {
        if (!file) { setError('Please select a file.'); return }
        const form = new FormData()
        form.append('file', file)
        const res = await axios.post(`${API}/upload`, form)
        data = res.data
      } else {
        if (!youtubeUrl.trim()) { setError('Please enter a YouTube URL.'); return }
        const res = await axios.post(`${API}/youtube`, { url: youtubeUrl.trim() })
        data = res.data
      }
      onSongReady(data)
    } catch (err) {
      const detail = err?.response?.data?.detail || err.message || ''
      if (detail.includes('YOUTUBE_AUTH_REQUIRED')) {
        setError('YOUTUBE_AUTH')
      } else {
        setError(detail || 'Separation failed.')
      }
    } finally {
      clearInterval(timer)
      setLoading(false)
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <section className="bg-white/5 rounded-2xl p-6 border border-white/10">
      {/* Tabs */}
      <div className="flex gap-2 mb-6">
        {['file', 'youtube'].map((t) => (
          <button
            key={t}
            onClick={() => { setTab(t); setError(''); setAuthState(null) }}
            className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors ${
              tab === t
                ? 'bg-[#E8576A] text-white'
                : 'bg-white/10 text-white/60 hover:bg-white/15'
            }`}
          >
            {t === 'file' ? 'Upload File' : 'YouTube URL'}
          </button>
        ))}
      </div>

      {/* File upload */}
      {tab === 'file' && (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors ${
            dragging ? 'border-[#E8576A] bg-[#E8576A]/10' : 'border-white/20 hover:border-white/40'
          }`}
        >
          <input
            ref={fileRef}
            type="file"
            accept=".mp3,.wav,.flac,.m4a,.ogg"
            className="hidden"
            onChange={(e) => setFile(e.target.files[0])}
          />
          <p className="text-4xl mb-3">🎵</p>
          {file ? (
            <p className="text-white font-medium">{file.name}</p>
          ) : (
            <>
              <p className="text-white/70 font-medium">Drag &amp; drop or click to browse</p>
              <p className="text-white/30 text-sm mt-1">MP3, WAV, FLAC, M4A supported</p>
            </>
          )}
        </div>
      )}

      {/* YouTube URL */}
      {tab === 'youtube' && (
        <div className="space-y-3">
          <div className="flex gap-3">
            <input
              type="url"
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=…"
              className="flex-1 bg-white/10 border border-white/20 rounded-lg px-4 py-3 text-white placeholder-white/30 focus:outline-none focus:border-[#E8576A] transition-colors"
            />
            <button
              onClick={async () => {
                const text = await navigator.clipboard.readText()
                setYoutubeUrl(text)
              }}
              className="px-4 py-3 bg-white/10 hover:bg-white/15 rounded-lg text-sm text-white/70 transition-colors"
            >
              Paste
            </button>
          </div>

          {/* Sign-in panel — shown when auth is needed or in progress */}
          {(error === 'YOUTUBE_AUTH' || authState) && (
            <div className={`rounded-xl p-4 text-sm border space-y-3 ${
              authState?.status === 'done'
                ? 'bg-green-500/10 border-green-500/30'
                : 'bg-amber-500/10 border-amber-500/30'
            }`}>
              {/* Header */}
              {authState?.status !== 'done' && (
                <p className="text-amber-400 font-semibold">
                  YouTube needs a one-time sign-in
                </p>
              )}
              {authState?.status === 'done' && (
                <p className="text-green-400 font-semibold">YouTube connected!</p>
              )}

              {/* Status message while running */}
              {authState?.status === 'running' && (
                <div className="flex items-center gap-2 text-white/60">
                  <div className="w-3 h-3 border-2 border-amber-400 border-t-transparent rounded-full animate-spin flex-shrink-0" />
                  <span>{authState.message}</span>
                </div>
              )}

              {/* Error */}
              {authState?.status === 'error' && (
                <p className="text-red-400 text-xs">{authState.message}</p>
              )}

              {/* Instructions + button when not yet started */}
              {!authState && error === 'YOUTUBE_AUTH' && (
                <>
                  <p className="text-white/60">
                    Click below — a browser window will open. Sign into YouTube,
                    then close the window. StemSplit saves your session automatically.
                    You only need to do this once.
                  </p>
                  <button
                    onClick={startYouTubeSignIn}
                    className="w-full py-2 bg-amber-500 hover:bg-amber-400 text-black font-semibold rounded-lg transition-colors"
                  >
                    Open YouTube Sign-In
                  </button>
                </>
              )}

              {/* Retry after done */}
              {authState?.status === 'done' && (
                <p className="text-white/50 text-xs">
                  Press "Separate Stems" to try your YouTube link again.
                </p>
              )}

              {/* Retry sign-in if error */}
              {authState?.status === 'error' && (
                <button
                  onClick={startYouTubeSignIn}
                  className="w-full py-2 bg-amber-500/80 hover:bg-amber-500 text-black font-semibold rounded-lg transition-colors"
                >
                  Retry Sign-In
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Generic error */}
      {error && error !== 'YOUTUBE_AUTH' && (
        <p className="mt-3 text-[#E8576A] text-sm">{error}</p>
      )}

      {/* Loading */}
      {loading && (
        <div className="mt-5">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-4 h-4 border-2 border-[#E8576A] border-t-transparent rounded-full animate-spin" />
            <span className="text-white/70 text-sm">{STEPS[stepIdx]}</span>
          </div>
          <div className="h-1 bg-white/10 rounded-full overflow-hidden">
            <div className="h-full bg-[#E8576A] rounded-full animate-pulse w-3/4" />
          </div>
        </div>
      )}

      {/* Submit */}
      {!loading && (
        <button
          onClick={handleSubmit}
          disabled={loading}
          className="mt-5 w-full py-3 bg-[#E8576A] hover:bg-[#d44d5f] disabled:opacity-40 text-white font-semibold rounded-xl transition-colors"
        >
          Separate Stems
        </button>
      )}
    </section>
  )
}
