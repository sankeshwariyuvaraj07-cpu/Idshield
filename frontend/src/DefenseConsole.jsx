import { useEffect, useRef, useState } from 'react'
import { apiRequest, getApiBaseUrl } from './services/api'
import { supabase } from './services/supabase'
import './DefenseConsole.css'

const MAX_FILE_SIZE = 8 * 1024 * 1024
const ACCEPTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])

function formatBytes(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`
}

export default function DefenseConsole() {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [authMode, setAuthMode] = useState('login')
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState(null)
  const [consent, setConsent] = useState(false)
  const [report, setReport] = useState(null)
  const [message, setMessage] = useState('')
  const [reply, setReply] = useState('')
  const [error, setError] = useState('')
  const [apiStatus, setApiStatus] = useState('Checking')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authName, setAuthName] = useState('')
  const fileInput = useRef(null)

  useEffect(() => {
    let active = true
    const loadSession = async () => {
      if (!supabase) {
        setError('Sign-in is unavailable: configure the public Supabase URL and key.')
        return
      }
      const { data, error: sessionError } = await supabase.auth.getSession()
      if (sessionError) setError(sessionError.message)
      if (active) setSession(data?.session || null)
    }
    void loadSession()
    const { data: subscription } = supabase?.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setProfile(null)
    }) || { data: { subscription: null } }
    const controller = new AbortController()
    fetch(`${getApiBaseUrl().replace(/\/api\/?$/, '')}/healthz`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`API returned ${response.status}`)
        setApiStatus('Online')
      })
      .catch((healthError) => {
        if (healthError.name !== 'AbortError') setApiStatus('Unavailable')
      })
    return () => {
      active = false
      subscription?.unsubscribe()
      controller.abort()
    }
  }, [])

  useEffect(() => {
    if (!session) {
      return undefined
    }
    const controller = new AbortController()
    apiRequest('/me', { signal: controller.signal })
      .then(setProfile)
      .catch((profileError) => {
        if (!controller.signal.aborted) setError(profileError.message)
      })
    return () => controller.abort()
  }, [session])

  const chooseFile = (candidate) => {
    setError('')
    setReport(null)
    setConsent(false)
    if (!candidate) return
    if (candidate.size < 1 || candidate.size > MAX_FILE_SIZE) {
      setError('Choose a file up to 8 MB.')
      return
    }
    if (!ACCEPTED_TYPES.has(candidate.type)) {
      setError('Choose a PNG, JPG, WEBP, or PDF file.')
      return
    }
    setFile(candidate)
  }

  const authenticate = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (!supabase) throw new Error('Supabase authentication is not configured.')
      if (authMode === 'register') {
        const { error: signUpError } = await supabase.auth.signUp({
          email: authEmail,
          password: authPassword,
          options: { data: { full_name: authName } },
        })
        if (signUpError) throw signUpError
        setError('Account request sent. Check your email to confirm the account, then sign in.')
        setAuthMode('login')
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: authEmail,
          password: authPassword,
        })
        if (signInError) throw signInError
      }
    } catch (authError) {
      setError(authError.message || 'Authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  const analyzeDocument = async () => {
    if (!file || !session || !consent || busy) return
    setBusy(true)
    setError('')
    setReport(null)
    let documentId
    try {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
      const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
      const intent = await apiRequest('/documents/upload-intents', {
        method: 'POST',
        body: { name: file.name, size: file.size, mimeType: file.type, sha256, consentAccepted: true },
      })
      documentId = intent.documentId
      const { error: uploadError } = await supabase.storage
        .from(intent.bucket)
        .uploadToSignedUrl(intent.path, intent.token, file, { contentType: file.type, upsert: false })
      if (uploadError) throw uploadError
      const analysis = await apiRequest(`/documents/${documentId}/analyze`, { method: 'POST' })
      setReport({
        document: analysis.document,
        ocr: { status: analysis.ocr.status, wordCount: analysis.ocr.wordCount, confidence: analysis.ocr.confidence },
        duplicateCheck: analysis.duplicateCheck,
        imageReview: analysis.localModelReview,
        forgeryModel: analysis.model,
      })
      setFile(null)
      setConsent(false)
    } catch (analysisError) {
      setError(analysisError.message || 'The document could not be analyzed.')
      if (documentId) {
        try {
          await apiRequest(`/documents/${documentId}`, { method: 'DELETE' })
        } catch (deleteError) {
          setError(`${analysisError.message} The private upload also could not be deleted: ${deleteError.message}`)
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const askAssistant = async (event) => {
    event.preventDefault()
    if (!message.trim() || busy) return
    setBusy(true)
    setError('')
    setReply('')
    try {
      const result = await apiRequest('/assistant/chat', {
        method: 'POST',
        body: { message: message.trim(), history: [] },
      })
      setReply(result.reply)
      setMessage('')
    } catch (assistantError) {
      setError(assistantError.message || 'The assistant request failed.')
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    const { error: signOutError } = await supabase.auth.signOut()
    if (signOutError) setError(signOutError.message)
  }

  return (
    <main className="defense-console">
      <header className="dc-nav">
        <a className="dc-brand" href="#home"><span className="dc-shield">✓</span>ID<span>Shield</span></a>
        <nav aria-label="Main navigation">
          <a href="#home">Home</a><a href="#scanner">Scanner</a><a href="#assistant">AI assistant</a>
          <a href="#research">Research</a><a href="#contact">Contact</a>
        </nav>
        <div className="dc-account">
          <span className={`dc-status ${apiStatus === 'Online' ? 'online' : ''}`}>API {apiStatus}</span>
          {session
            ? <><span>{profile?.user?.email || session.user?.email}</span><button onClick={signOut}>Sign out</button></>
            : <a className="dc-button small" href="#account">Sign in</a>}
        </div>
      </header>

      <section className="dc-hero" id="home">
        <div className="dc-hero-copy">
          <span className="dc-eyebrow">Evidence-led identity defense</span>
          <h1>Review documents with <span>clear, bounded signals.</span></h1>
          <p>IDShield connects private document processing and an educational AI assistant. Results describe configured checks; they do not establish authenticity or replace an authorized reviewer.</p>
          <div className="dc-actions"><a className="dc-button" href="#scanner">Open screening studio</a><a className="dc-button secondary" href="#assistant">Ask the assistant</a></div>
          <div className="dc-metrics"><div><strong>SHA-256</strong><small>File integrity</small></div><div><strong>Private</strong><small>Signed-in uploads</small></div><div><strong>Human</strong><small>Review remains required</small></div></div>
        </div>
        <div className="dc-visual" aria-hidden="true"><div className="dc-orbit"><div className="dc-document"><i /><i /><i /><i /></div><div className="dc-check">✓</div></div><span className="dc-visual-label">Evidence first · decisions by people</span></div>
      </section>

      <section className="dc-section" id="scanner">
        <div className="dc-heading"><span className="dc-eyebrow">Secure screening</span><h2>Document review studio</h2><p>Sign in and confirm authorization before sending a supported file to private storage.</p></div>
        <div className="dc-grid">
          <article className="dc-card">
            <h3>Upload a document</h3>
            <p className="dc-muted">PNG, JPG, WEBP, or PDF · maximum 8 MB</p>
            <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,application/pdf" hidden onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = '' }} />
            <button type="button" className="dc-drop" onClick={() => fileInput.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); chooseFile(event.dataTransfer.files?.[0]) }}>
              <span className="dc-upload-icon">↑</span><strong>{file ? file.name : 'Choose or drop a file'}</strong>
              <small>{file ? formatBytes(file.size) : 'Your file is checked before upload.'}</small>
            </button>
            {file && <label className="dc-consent"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />I am authorized to submit this document and consent to private storage and OCR processing.</label>}
            <button className="dc-button" disabled={!session || !file || !consent || busy} onClick={analyzeDocument}>{busy ? 'Processing…' : 'Run document review'}</button>
            {!session && <p className="dc-muted">Sign in before uploading a real document.</p>}
            {error && <p className="dc-error" role="alert">{error}</p>}
          </article>
          <article className="dc-card dc-report">
            <h3>Analysis report</h3>
            {report ? <dl>
              <div><dt>File</dt><dd>{report.document.name}</dd></div>
              <div><dt>SHA-256</dt><dd>{report.document.sha256}</dd></div>
              <div><dt>OCR</dt><dd>{report.ocr.status} · {report.ocr.wordCount ?? 0} words</dd></div>
              <div><dt>Duplicate check</dt><dd>{report.duplicateCheck.status}</dd></div>
              <div><dt>Image review</dt><dd>{report.imageReview.status}</dd></div>
              <div><dt>Forgery classifier</dt><dd>{report.forgeryModel.status} — not configured</dd></div>
            </dl> : <p className="dc-muted">No review yet. Run a signed-in document review to see available signals here.</p>}
            <p className="dc-disclaimer">No authenticity verdict or issuer registry check is provided. Do not rely on prototype outputs for eligibility or identity decisions.</p>
          </article>
        </div>
      </section>

      <section className="dc-section dc-assistant" id="assistant">
        <div className="dc-heading"><span className="dc-eyebrow">Connected service</span><h2>IDShield AI assistant</h2><p>Ask about safe document-review practices and prototype limitations.</p></div>
        <article className="dc-card">
          <form onSubmit={askAssistant}><label htmlFor="dc-message">Question</label><textarea id="dc-message" value={message} onChange={(event) => setMessage(event.target.value)} maxLength={2000} placeholder="Ask a security or document-review question…" /><button className="dc-button" disabled={!session || !message.trim() || busy}>{busy ? 'Sending…' : 'Send to assistant'}</button></form>
          {reply && <div className="dc-reply" role="status"><strong>Assistant response</strong><p>{reply}</p></div>}
          {!session && <p className="dc-muted">Sign in to use the protected assistant API.</p>}
        </article>
      </section>

      <section className="dc-section" id="research">
        <div className="dc-heading"><span className="dc-eyebrow">System boundaries</span><h2>What the signals mean</h2></div>
        <div className="dc-grid three">
          <article className="dc-card"><h3>OCR</h3><p>Reads text from supported images. OCR output can be incomplete or incorrect and is not an issuer verification.</p></article>
          <article className="dc-card"><h3>File integrity</h3><p>SHA-256 compares uploaded bytes with the recorded fingerprint. It does not show whether a document is genuine.</p></article>
          <article className="dc-card"><h3>Human review</h3><p>No trained forgery classifier or issuer registry is configured. A qualified human must review any real decision.</p></article>
        </div>
      </section>

      <section className="dc-section" id="contact">
        <div className="dc-heading"><span className="dc-eyebrow">Support</span><h2>Contact IDShield</h2><p>Contact the project team about this prototype. Report intake is not connected to the backend.</p></div>
        <a className="dc-button" href="mailto:security@idshield.ai">Email security@idshield.ai</a>
      </section>

      {!session && <section className="dc-section" id="account">
        <div className="dc-heading"><span className="dc-eyebrow">Secure account</span><h2>{authMode === 'login' ? 'Sign in to continue' : 'Create an account'}</h2><p>Authentication uses the configured Supabase project; demo sign-in is disabled.</p></div>
        <form className="dc-card dc-auth" onSubmit={authenticate}>
          {authMode === 'register' && <label>Full name<input value={authName} onChange={(event) => setAuthName(event.target.value)} required /></label>}
          <label>Email<input type="email" autoComplete="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} required /></label>
          <label>Password<input type="password" autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} minLength={8} required /></label>
          <button className="dc-button" disabled={busy}>{authMode === 'login' ? 'Sign in' : 'Create account'}</button>
          <button type="button" className="dc-link" onClick={() => { setError(''); setAuthMode(authMode === 'login' ? 'register' : 'login') }}>{authMode === 'login' ? 'Create an account' : 'Back to sign in'}</button>
        </form>
      </section>}

      <footer className="dc-footer">IDShield · Prototype · automated signals are limited and require human review.</footer>
    </main>
  )
}
