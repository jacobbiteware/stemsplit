/**
 * StemPlayer — Web Audio API engine + WaveSurfer waveform display.
 *
 * Architecture:
 *   • One AudioContext shared by all stems
 *   • Per stem: fetch ArrayBuffer once → clone for WaveSurfer display,
 *     decode original for AudioBufferSourceNode playback
 *   • AudioBufferSourceNode × 4 started in one synchronous block → perfect sync
 *   • GainNode per stem handles mute / solo / volume — never pause/resume
 *   • WaveSurfer is muted (setVolume 0) and used only for the waveform visual
 *   • requestAnimationFrame loop drives the seek bar and waveform cursors
 */

import { useEffect, useRef, useState, useCallback } from 'react'
import WaveSurfer from 'wavesurfer.js'

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000'

const STEM_META = [
  { key: 'vocals', label: 'Vocals', color: '#E8576A' },
  { key: 'drums',  label: 'Drums',  color: '#F5A623' },
  { key: 'bass',   label: 'Bass',   color: '#4A90E2' },
  { key: 'other',  label: 'Other',  color: '#5AC8C8' },
]

function fmt(secs) {
  if (!isFinite(secs) || secs < 0) return '0:00'
  const m = Math.floor(secs / 60)
  const s = Math.floor(secs % 60).toString().padStart(2, '0')
  return `${m}:${s}`
}

export default function StemPlayer({ songData }) {
  // ── Audio engine refs (no re-renders needed) ────────────────────────────────
  const ctxRef        = useRef(null)   // AudioContext
  const buffersRef    = useRef({})     // key → AudioBuffer
  const gainNodesRef  = useRef({})     // key → GainNode
  const sourceNodesRef = useRef({})    // key → AudioBufferSourceNode (live only)
  const wavesurfsRef  = useRef({})     // key → WaveSurfer (display only)
  const containerRefs = useRef({})     // key → DOM div

  // Playback position tracking
  const ctxStartRef  = useRef(0)   // audioCtx.currentTime when play() last called
  const offsetRef    = useRef(0)   // audio-file offset in seconds at that moment
  const durationRef  = useRef(0)   // total audio duration
  const isPlayingRef = useRef(false)
  const rafRef       = useRef(null)

  // Mirrors of stem/solo state kept in sync — used inside RAF / audio callbacks
  // to avoid stale closure issues without needing extra useCallback deps.
  const stemStateRef  = useRef(null)
  const soloedRef     = useRef(null)

  // ── React state (UI only) ───────────────────────────────────────────────────
  const [loadedStems, setLoadedStems] = useState(new Set())
  const [playing,     setPlaying]     = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration,    setDuration]    = useState(0)
  const [stemState,   setStemState]   = useState(() =>
    Object.fromEntries(STEM_META.map(({ key }) => [key, { enabled: true, volume: 1 }]))
  )
  const [soloedStem, setSoloedStem] = useState(null)

  // Keep refs in sync with state
  useEffect(() => { stemStateRef.current = stemState }, [stemState])
  useEffect(() => { soloedRef.current = soloedStem },    [soloedStem])

  const allReady = STEM_META.every(({ key }) => loadedStems.has(key))

  // ── Gain helper ─────────────────────────────────────────────────────────────
  const applyGainFor = useCallback((key, stateSnap, soloSnap) => {
    const gn = gainNodesRef.current[key]
    if (!gn) return
    const { enabled, volume } = stateSnap[key]
    if (soloSnap && soloSnap !== key) { gn.gain.value = 0; return }
    gn.gain.value = enabled ? volume : 0
  }, [])

  const applyAllGains = useCallback((stateSnap, soloSnap) => {
    STEM_META.forEach(({ key }) => applyGainFor(key, stateSnap, soloSnap))
  }, [applyGainFor])

  // ── Stop all source nodes (does NOT reset offset) ───────────────────────────
  const stopSources = useCallback(() => {
    STEM_META.forEach(({ key }) => {
      try { sourceNodesRef.current[key]?.stop() } catch {}
      sourceNodesRef.current[key] = null
    })
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
    isPlayingRef.current = false
  }, [])

  // ── RAF loop ─────────────────────────────────────────────────────────────────
  const startRAF = useCallback(() => {
    const tick = () => {
      if (!isPlayingRef.current) return
      const ctx = ctxRef.current
      const elapsed = ctx.currentTime - ctxStartRef.current
      const pos = Math.min(offsetRef.current + elapsed, durationRef.current)

      setCurrentTime(pos)

      if (durationRef.current > 0) {
        const pct = pos / durationRef.current
        STEM_META.forEach(({ key }) => wavesurfsRef.current[key]?.seekTo(pct))
      }

      if (pos >= durationRef.current) {
        stopSources()
        offsetRef.current = 0
        setCurrentTime(0)
        setPlaying(false)
        STEM_META.forEach(({ key }) => wavesurfsRef.current[key]?.seekTo(0))
        return
      }

      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [stopSources])

  // ── Initialize on new song ───────────────────────────────────────────────────
  useEffect(() => {
    stopSources()
    Object.values(wavesurfsRef.current).forEach(ws => ws.destroy())
    wavesurfsRef.current = {}
    buffersRef.current   = {}
    gainNodesRef.current = {}
    offsetRef.current    = 0
    durationRef.current  = 0

    const initState = Object.fromEntries(STEM_META.map(({ key }) => [key, { enabled: true, volume: 1 }]))
    setStemState(initState)
    stemStateRef.current = initState
    setSoloedStem(null)
    soloedRef.current = null
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setLoadedStems(new Set())

    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    ctxRef.current = ctx

    // Create gain nodes immediately (volume=1 for all stems)
    STEM_META.forEach(({ key }) => {
      const gn = ctx.createGain()
      gn.gain.value = 1
      gn.connect(ctx.destination)
      gainNodesRef.current[key] = gn
    })

    // Load all stems in parallel
    Promise.all(
      STEM_META.map(async ({ key, color }) => {
        const url = `${API}/stream/${songData.song_id}/${key}`

        // Single fetch — clone buffer for WaveSurfer, decode original for Web Audio
        const response  = await fetch(url)
        const arrayBuf  = await response.arrayBuffer()
        const displayBuf = arrayBuf.slice(0)             // copy (decodeAudioData transfers)
        const audioBuf   = await ctx.decodeAudioData(arrayBuf)

        buffersRef.current[key] = audioBuf

        // Track max duration
        if (audioBuf.duration > durationRef.current) {
          durationRef.current = audioBuf.duration
          setDuration(audioBuf.duration)
        }

        // WaveSurfer — display only, muted
        const container = containerRefs.current[key]
        if (container) {
          const ws = WaveSurfer.create({
            container,
            waveColor:    `${color}55`,
            progressColor: color,
            cursorColor:  'rgba(255,255,255,0.5)',
            cursorWidth:  1,
            height:       60,
            barWidth:     2,
            barGap:       1,
            barRadius:    2,
            normalize:    true,
            interact:     false,
          })
          // Load from in-memory blob — no second network request
          const blob = new Blob([displayBuf], { type: 'audio/wav' })
          ws.loadBlob(blob)
          ws.on('ready', () => ws.setVolume(0))   // mute WaveSurfer's own output
          wavesurfsRef.current[key] = ws
        }

        setLoadedStems(prev => new Set([...prev, key]))
      })
    ).catch(err => console.error('Stem load error:', err))

    return () => {
      stopSources()
      Object.values(wavesurfsRef.current).forEach(ws => ws.destroy())
      ctx.close().catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songData.song_id])

  // ── Play ─────────────────────────────────────────────────────────────────────
  const play = useCallback(async () => {
    if (!allReady) return
    const ctx = ctxRef.current
    if (ctx.state === 'suspended') await ctx.resume()

    const startAt = ctx.currentTime
    ctxStartRef.current = startAt
    isPlayingRef.current = true

    // Start all 4 source nodes in the same synchronous block — guarantees sync
    STEM_META.forEach(({ key }) => {
      const src = ctx.createBufferSource()
      src.buffer = buffersRef.current[key]
      src.connect(gainNodesRef.current[key])
      src.start(startAt, offsetRef.current)
      sourceNodesRef.current[key] = src
    })

    setPlaying(true)
    startRAF()
  }, [allReady, startRAF])

  // ── Pause ─────────────────────────────────────────────────────────────────────
  const pause = useCallback(() => {
    const elapsed = ctxRef.current.currentTime - ctxStartRef.current
    offsetRef.current += elapsed
    stopSources()
    setPlaying(false)
  }, [stopSources])

  // ── Seek ──────────────────────────────────────────────────────────────────────
  const seek = useCallback((newTime) => {
    const wasPlaying = isPlayingRef.current

    // Stop running sources without updating offset yet
    STEM_META.forEach(({ key }) => {
      try { sourceNodesRef.current[key]?.stop() } catch {}
      sourceNodesRef.current[key] = null
    })
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
    isPlayingRef.current = false

    offsetRef.current = newTime
    setCurrentTime(newTime)

    if (durationRef.current > 0) {
      const pct = newTime / durationRef.current
      STEM_META.forEach(({ key }) => wavesurfsRef.current[key]?.seekTo(pct))
    }

    if (wasPlaying) {
      const ctx = ctxRef.current
      const startAt = ctx.currentTime
      ctxStartRef.current = startAt
      isPlayingRef.current = true
      STEM_META.forEach(({ key }) => {
        const src = ctx.createBufferSource()
        src.buffer = buffersRef.current[key]
        src.connect(gainNodesRef.current[key])
        src.start(startAt, newTime)
        sourceNodesRef.current[key] = src
      })
      startRAF()
    }
  }, [startRAF])

  // ── Toggle stem on/off ────────────────────────────────────────────────────────
  const toggleStem = useCallback((key) => {
    setStemState(prev => {
      const next = { ...prev, [key]: { ...prev[key], enabled: !prev[key].enabled } }
      stemStateRef.current = next
      applyGainFor(key, next, soloedRef.current)
      return next
    })
  }, [applyGainFor])

  // ── Volume slider ─────────────────────────────────────────────────────────────
  const handleVolume = useCallback((key, value) => {
    setStemState(prev => {
      const next = { ...prev, [key]: { ...prev[key], volume: value } }
      stemStateRef.current = next
      applyGainFor(key, next, soloedRef.current)
      return next
    })
  }, [applyGainFor])

  // ── Solo ──────────────────────────────────────────────────────────────────────
  const toggleSolo = useCallback((key) => {
    setSoloedStem(prev => {
      const next = prev === key ? null : key
      soloedRef.current = next
      applyAllGains(stemStateRef.current, next)
      return next
    })
  }, [applyAllGains])

  // ── Render ────────────────────────────────────────────────────────────────────
  return (
    <section className="bg-white/5 rounded-2xl p-6 border border-white/10 space-y-4">
      <h2 className="text-lg font-semibold text-white">
        Stems
        {!allReady && loadedStems.size > 0 && (
          <span className="ml-3 text-sm font-normal text-white/40">
            loading {loadedStems.size}/4…
          </span>
        )}
      </h2>

      {STEM_META.map(({ key, label, color }) => {
        const st       = stemState[key]
        const isSoloed = soloedStem === key
        const isActive = soloedStem ? isSoloed : st.enabled
        const isLoaded = loadedStems.has(key)

        return (
          <div key={key} className="space-y-1">
            {/* Controls row */}
            <div className="flex items-center gap-3">
              {/* Mute/unmute toggle pill */}
              <button
                onClick={() => toggleStem(key)}
                disabled={!!soloedStem}
                title={st.enabled ? 'Mute' : 'Unmute'}
                className="px-3 py-1 rounded-full text-xs font-semibold transition-all select-none disabled:cursor-not-allowed"
                style={{
                  minWidth: '4.5rem',
                  backgroundColor: isActive ? color : 'rgba(255,255,255,0.08)',
                  color:           isActive ? '#fff' : 'rgba(255,255,255,0.35)',
                  boxShadow:       isActive ? `0 0 8px ${color}44` : 'none',
                }}
              >
                {label}
              </button>

              {/* Solo */}
              <button
                onClick={() => toggleSolo(key)}
                title="Solo this stem"
                className={`w-6 h-6 rounded text-[10px] font-bold uppercase tracking-widest transition-colors flex items-center justify-center ${
                  isSoloed
                    ? 'bg-white text-black'
                    : 'bg-white/10 text-white/40 hover:bg-white/20'
                }`}
              >
                S
              </button>

              {/* Per-stem volume slider */}
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={st.volume}
                disabled={!st.enabled}
                onChange={e => handleVolume(key, parseFloat(e.target.value))}
                className="flex-1 h-1 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                style={{ accentColor: color }}
              />
              <span className="text-white/30 text-xs w-8 text-right tabular-nums">
                {Math.round(st.volume * 100)}%
              </span>
            </div>

            {/* Waveform */}
            <div className="relative rounded-lg overflow-hidden min-h-[60px] bg-white/[0.03]"
              style={{ opacity: isActive ? 1 : 0.25, transition: 'opacity 0.2s' }}
            >
              <div ref={el => (containerRefs.current[key] = el)} />
              {!isLoaded && (
                <div className="absolute inset-0 flex items-center justify-center gap-2">
                  <div
                    className="w-3.5 h-3.5 border-2 rounded-full animate-spin"
                    style={{ borderColor: `${color}30`, borderTopColor: color }}
                  />
                  <span className="text-white/25 text-xs">Loading {label}…</span>
                </div>
              )}
            </div>
          </div>
        )
      })}

      {/* ── Global playback bar ── */}
      <div className="pt-4 border-t border-white/10 space-y-3">
        {/* Seek */}
        <div className="flex items-center gap-3">
          <span className="text-white/40 text-xs w-10 tabular-nums">{fmt(currentTime)}</span>
          <input
            type="range"
            min={0}
            max={duration || 1}
            step={0.05}
            value={currentTime}
            disabled={!allReady}
            onChange={e => seek(parseFloat(e.target.value))}
            className="flex-1 h-1 accent-white disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
          />
          <span className="text-white/40 text-xs w-10 text-right tabular-nums">{fmt(duration)}</span>
        </div>

        {/* Play/pause */}
        <div className="flex items-center gap-4">
          <button
            onClick={playing ? pause : play}
            disabled={!allReady}
            className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-30 flex items-center justify-center text-white text-xl transition-colors"
          >
            {playing ? '⏸' : '▶'}
          </button>

          {!allReady && (
            <span className="text-white/30 text-sm animate-pulse">
              {loadedStems.size === 0 ? 'Loading stems…' : `${loadedStems.size} / 4 ready`}
            </span>
          )}
        </div>
      </div>
    </section>
  )
}
