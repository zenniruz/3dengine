import { bodyTemplate, retargetBodyDraft } from './bodyAnimation'
import type { BodyDraft, BodyEase, BodyPose } from './bodyAnimation'
import { role } from './rig'
import type { Motion } from './rig'

const easeValues: BodyEase[] = ['linear', 'in', 'out', 'in_out', 'hold']
const responseSchema = (jointIds: string[]) => ({
  type: 'object', additionalProperties: false, required: ['name', 'poses'],
  properties: {
    name: { type: 'string' },
    poses: {
      type: 'array', minItems: 2, items: {
        type: 'object', additionalProperties: false, required: ['frame', 'ease', 'hipsOffset', 'joints'],
        properties: {
          frame: { type: 'integer' },
          ease: { type: 'string', enum: easeValues },
          hipsOffset: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } },
          joints: { type: 'array', items: {
            type: 'object', additionalProperties: false, required: ['id', 'rotation'],
            properties: {
              id: { type: 'string', enum: jointIds },
              rotation: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } },
            },
          } },
        },
      },
    },
  },
})

export interface GenerateBodyOptions {
  apiKey: string
  model: string
  prompt: string
  frames: number
  signal?: AbortSignal
}
export interface GeneratedBody { draft: BodyDraft; motion: Motion; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } }

/** Direct, user-key OpenRouter request. Key is never persisted by this module. */
export async function generateBodyAnimation({ apiKey, model, prompt, frames, signal }: GenerateBodyOptions): Promise<GeneratedBody> {
  if (!apiKey.trim()) throw new Error('Enter your OpenRouter API key.')
  if (!model.trim()) throw new Error('Enter an OpenRouter model ID.')
  if (!prompt.trim()) throw new Error('Describe the body motion you want.')
  const template = bodyTemplate()
  const jointIds = template.map(b => role(b.name))
  const joints = template.map(bone => ({
    id: role(bone.name), parent: bone.parent < 0 ? null : role(template[bone.parent].name),
    position: bone.position,
    bone: bone.parent < 0 ? [0, 0, 0] : bone.position,
  }))
  const system = `You are a body-motion keyframe planner for Rigflow. Return only the requested JSON object. Generate BODY ONLY: do not animate props, grips, hand-object contact, or attachment. The rig is a canonical one-meter humanoid in a T-pose, +Y up, +Z forward, +X character-left. It runs at 24 fps. Angles are XYZ Euler degrees about fixed character axes relative to this canonical rest pose. Hips offsets are XYZ fractions of character height and must stay within 0.25. Every pose must explicitly include upperarm_l, forearm_l, upperarm_r, and forearm_r. Any other omitted joint means exactly rest for that pose; include the joint whenever it should move. Use only the listed joint IDs. Provide a pose at frame 0 and frame ${frames}. Keep angles in [-180, 180]. Use easing on each destination pose to shape the segment leading to it. Do not include prop tracks, contacts, or targets. If the requested action depends on a prop, create the closest body-only gesture and state this limitation in the name only if needed.`
  const user = JSON.stringify({
    task: { prompt, frames, fps: 24, loop: false, root_motion: 'in_place_by_default' },
    space: { up: '+Y', forward: '+Z', character_left: '+X', distance_unit: '1.0 = character height', angle_order: 'XYZ degrees' },
    rest_pose: 'Canonical T-pose, centered at X=0 and Z=0, grounded at Y=0.',
    joints,
    output_instructions: 'Plan anticipations, main action, follow-through and settle as useful. Return 2 to 12 poses. Put translation only in hipsOffset. Include complete arm rotation intent in every pose.',
  })
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST', signal,
    headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model.trim(), temperature: .4, max_tokens: 6000,
      provider: { require_parameters: true },
      response_format: { type: 'json_schema', json_schema: { name: 'rigflow_body_animation', strict: true, schema: responseSchema(jointIds) } },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  })
  const payload = await response.json().catch(() => null) as {
    error?: { message?: string }; choices?: { message?: { content?: string | { type?: string; text?: string }[] } }[];
    usage?: GeneratedBody['usage']
  } | null
  if (!response.ok) throw new Error(payload?.error?.message || `OpenRouter request failed (${response.status}).`)
  const content = payload?.choices?.[0]?.message?.content
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.map(part => part.text ?? '').join('') : ''
  if (!text) throw new Error('The model returned an empty response. Try again or choose another model.')
  let result: { name?: string; poses?: BodyPose[] }
  try { result = JSON.parse(text) as typeof result }
  catch { throw new Error('The model response was not valid JSON. Try again or use a model with structured-output support.') }
  const draft: BodyDraft = { name: result.name ?? 'AI Body Motion', frames, poses: result.poses ?? [] }
  const motion = retargetBodyDraft(template, draft)
  return { draft, motion, usage: payload?.usage }
}
