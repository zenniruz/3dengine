import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Bot, KeyRound, LoaderCircle, MessageSquare, Play, Sparkles, X } from 'lucide-react'
import type { Studio } from '../useStudio'
import { generateBodyAnimation } from '../studio/aiAnimation'
import type { GeneratedBody } from '../studio/aiAnimation'
import { IconButton } from './Controls'

export function AiBodyDialog({ s, onManual }: { s: Studio; onManual: () => void }) {
  const [apiKey, setApiKey] = useState('')
  const [modelChoice, setModelChoice] = useState('anthropic/claude-sonnet-5.5')
  const [customModel, setCustomModel] = useState('')
  const [effort, setEffort] = useState<'low' | 'medium' | 'high'>('medium')
  const model = modelChoice === 'custom' ? customModel : modelChoice
  const [frames, setFrames] = useState(72)
  const [prompt, setPrompt] = useState('')
  const [generated, setGenerated] = useState<GeneratedBody | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const projectRef = useRef(s.project)
  projectRef.current = s.project
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => { controller.current?.abort(); element.close() }
  }, [])

  async function generate() {
    setError(''); setGenerated(null)
    const before = s.project
    const abort = new AbortController(); controller.current = abort
    setWorking(true)
    try {
      const result = await generateBodyAnimation({ apiKey, model, prompt, frames, effort, signal: abort.signal })
      if (projectRef.current !== before) throw new Error('The project changed while generating. Please generate again for the current rig.')
      setGenerated(result)
    } catch (reason) {
      if (abort.signal.aborted) return
      setError(reason instanceof Error ? reason.message : 'Animation generation failed.')
    } finally {
      if (controller.current === abort) { controller.current = null; setWorking(false) }
    }
  }

  return <dialog ref={dialog} className="modal ai-modal" aria-label="Generate body animation"
    onCancel={e => { e.preventDefault(); if (!working) s.open(null) }}
    onClick={e => { if (e.target === dialog.current && !working) s.open(null) }}>
    <div className="modal-inner">
      <div className="modal-title"><h2><Sparkles size={18}/> New animation · AI body</h2>
        <IconButton icon={X} label="Close" disabled={working} onClick={() => s.open(null)} /></div>
      <div className="segments"><button aria-pressed onClick={() => {}}>AI body</button>
        <button onClick={onManual}>Manual keyframes</button></div>
      <p className="muted">Describe a body-only motion in plain language. Rigflow sends a text description of its canonical humanoid to OpenRouter, then converts the returned poses to your current rig. Prop/grip actions are not included yet.</p>
      <label className="form-label"><KeyRound size={14}/> OpenRouter API key
        <input type="password" autoComplete="off" spellCheck={false} placeholder="sk-or-v1-…" value={apiKey} onChange={e => setApiKey(e.target.value)} disabled={working}/>
      </label>
      <label className="inline-field">Model<select aria-label="OpenRouter model" value={modelChoice} onChange={e => setModelChoice(e.target.value)} disabled={working}>
        <option value="anthropic/claude-sonnet-5.5">Claude Sonnet 5.5 · anthropic/claude-sonnet-5.5</option>
        <option value="z-ai/glm-5.4">GLM 5.4 · z-ai/glm-5.4</option>
        <option value="custom">Custom OpenRouter model ID…</option>
      </select></label>
      {modelChoice === 'custom' && <label className="form-label">Custom model ID<input aria-label="Custom OpenRouter model ID" value={customModel} onChange={e => setCustomModel(e.target.value)} placeholder="provider/model" disabled={working}/></label>}
      <label className="inline-field">Reasoning effort<select aria-label="Reasoning effort" value={effort} onChange={e => setEffort(e.target.value as typeof effort)} disabled={working}>
        <option value="low">Low · faster/less reasoning</option><option value="medium">Medium</option><option value="high">High · deeper reasoning</option>
      </select></label>
      <label className="inline-field">Duration at 24 fps<input aria-label="Animation duration in frames" type="number" min={1} max={720} step={1} value={frames} onChange={e => setFrames(Math.max(1, Math.min(720, Number(e.target.value) || 1)))} disabled={working}/></label>
      <label className="form-label"><MessageSquare size={14}/> Describe the motion
        <textarea aria-label="Describe the body animation" rows={5} maxLength={1200} placeholder="For example: Wave hello with the right hand, pause, then lower the arm naturally. Keep the character in place." value={prompt} onChange={e => setPrompt(e.target.value)} disabled={working}/>
      </label>
      <div className="ai-disclaimer">Try: “Wave hello”, “Bow respectfully”, or “Crouch down and stand back up.” Your key stays in memory only while this dialog is open. Requests go directly from this browser to OpenRouter. The key is visible to this browser’s developer tools and is not protected from its user.</div>
      {error && <div className="modal-error" role="alert"><AlertTriangle size={15}/>{error}</div>}
      {working && <div className="ai-wait"><LoaderCircle size={18}/>Generating body motion…</div>}
      {generated && <div className="ai-result" role="status">
        <div><Bot size={16}/><strong>{generated.draft.name}</strong><span className="grow"/>{generated.draft.poses.length} poses</div>
        <p>{generated.draft.frames} frames · {generated.motion.tracks ? Object.keys(generated.motion.tracks).length : 0} retargeted joints
          {generated.usage?.total_tokens ? ` · ${generated.usage.total_tokens} tokens` : ''}
          {!generated.effortApplied ? ' · completed without the selected effort setting (unsupported by provider)' : ''}</p>
        <p className="muted">This body-only draft is ready. Add it to the timeline to play and edit it. Your existing clips are preserved.</p>
      </div>}
      <div className="actions">
        <button className="button" disabled={working} onClick={() => s.open(null)}>Cancel</button>
        <span className="grow"/>
        {generated ? <button className="button primary" onClick={() => s.addGeneratedClip(generated.motion)}><Play size={15}/>Add to timeline</button>
          : <button className="button primary" disabled={working || !apiKey.trim() || !model.trim() || !prompt.trim()} onClick={() => void generate()}>
            {working ? <LoaderCircle size={15}/> : <Sparkles size={15}/>}Generate body motion</button>}
      </div>
    </div>
  </dialog>
}
