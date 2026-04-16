const { app, BrowserWindow, shell } = require('electron')
const path = require('path')
const { spawn } = require('child_process')
const http = require('http')
const fs = require('fs')

const isDev = !app.isPackaged
const BACKEND_PORT = 8000
const FRONTEND_URL = isDev
  ? 'http://localhost:5173'
  : `file://${path.join(__dirname, '../frontend/dist/index.html')}`

let mainWindow = null
let backendProcess = null

// ── Backend launcher ──────────────────────────────────────────────────────────

function getBackendExecutable() {
  if (isDev) {
    // In dev, run the Python module directly
    return null
  }
  // In production, the PyInstaller binary is placed in extraResources/backend/
  const ext = process.platform === 'win32' ? '.exe' : ''
  return path.join(process.resourcesPath, 'backend', `stemsplit-backend${ext}`)
}

function startBackend() {
  const backendExe = getBackendExecutable()

  if (isDev) {
    // Start via uvicorn in dev mode
    const backendDir = path.join(__dirname, '../backend')
    backendProcess = spawn('python', ['-m', 'uvicorn', 'main:app', '--port', String(BACKEND_PORT)], {
      cwd: backendDir,
      stdio: 'pipe',
      shell: true,
    })
  } else {
    if (!fs.existsSync(backendExe)) {
      console.error('Backend binary not found:', backendExe)
      return
    }
    backendProcess = spawn(backendExe, ['--port', String(BACKEND_PORT)], {
      stdio: 'pipe',
    })
  }

  backendProcess.stdout?.on('data', (d) => console.log('[backend]', d.toString()))
  backendProcess.stderr?.on('data', (d) => console.error('[backend]', d.toString()))
  backendProcess.on('error', (err) => console.error('Backend spawn error:', err))
}

function stopBackend() {
  if (backendProcess) {
    backendProcess.kill()
    backendProcess = null
  }
}

// ── Poll until backend responds ────────────────────────────────────────────────

function waitForBackend(retries = 30, delayMs = 1000) {
  return new Promise((resolve, reject) => {
    let attempts = 0
    const check = () => {
      http.get(`http://localhost:${BACKEND_PORT}/docs`, (res) => {
        if (res.statusCode < 500) resolve()
        else retry()
      }).on('error', retry)
    }
    const retry = () => {
      attempts++
      if (attempts >= retries) {
        reject(new Error('Backend did not start in time.'))
      } else {
        setTimeout(check, delayMs)
      }
    }
    check()
  })
}

// ── Window ────────────────────────────────────────────────────────────────────

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0f0f0f',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  // Open external links in the system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (!isDev) {
    // Show a loading screen while backend starts
    mainWindow.loadURL('data:text/html,<html style="background:#0f0f0f;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh"><p>Starting backend…</p></html>')
    try {
      await waitForBackend()
    } catch (e) {
      console.error(e)
    }
  }

  mainWindow.loadURL(
    isDev
      ? FRONTEND_URL
      : `file://${path.join(__dirname, '../frontend/dist/index.html')}`
  )

  if (isDev) {
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  }
}

// ── App lifecycle ─────────────────────────────────────────────────────────────

app.whenReady().then(() => {
  startBackend()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  stopBackend()
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', stopBackend)
