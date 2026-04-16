import { useState } from 'react'
import UploadPanel from './components/UploadPanel.jsx'
import StemPlayer from './components/StemPlayer.jsx'
import ExportPanel from './components/ExportPanel.jsx'

export default function App() {
  // songData = { song_id, stems: { vocals: url, drums: url, bass: url, other: url } }
  const [songData, setSongData] = useState(null)

  return (
    <div className="min-h-screen bg-[#0f0f0f] flex flex-col">
      {/* Header */}
      <header className="px-8 py-6 border-b border-white/5">
        <div className="max-w-5xl mx-auto">
          <h1 className="text-3xl font-bold tracking-tight text-white">
            Stem<span className="text-[#E8576A]">Split</span>
          </h1>
          <p className="text-sm text-white/40 mt-1">
            AI-powered stem separator — isolate vocals, drums, bass &amp; more
          </p>
        </div>
      </header>

      {/* Main content */}
      <main className="flex-1 px-8 py-8 max-w-5xl mx-auto w-full space-y-8">
        <UploadPanel onSongReady={setSongData} />

        {songData && (
          <>
            <StemPlayer songData={songData} />
            <ExportPanel songData={songData} />
          </>
        )}
      </main>

      <footer className="text-center text-white/20 text-xs py-4">
        Powered by Demucs · htdemucs model
      </footer>
    </div>
  )
}
