import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { generateBodyAnimation } from '../src/studio/aiAnimation'
test('OpenRouter body generation sends broadly compatible body-only request and converts the response', async () => {
  const arms = ['upperarm_l', 'forearm_l', 'upperarm_r', 'forearm_r']
    .map(id => ({ id, rotation: [0, 0, id === 'upperarm_r' ? 35 : 0] }))
  const result = { name: 'Hello wave', poses: [
    { frame: 0, ease: 'linear', hipsOffset: [0,0,0], joints: arms },
    { frame: 24, ease: 'in_out', hipsOffset: [0,.02,0], joints: arms },
  ] }
  const previous = globalThis.fetch
  let request: { headers: Headers; body: Record<string, any> } | undefined
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    request = { headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) }
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(result) } }], usage: { total_tokens: 321 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    const generated = await generateBodyAnimation({ apiKey: 'secret-test-key', model: 'provider/test', prompt: 'Wave hello', frames: 24, effort: 'high' })
    assert.equal(request?.headers.get('authorization'), 'Bearer secret-test-key')
    assert.equal(request?.body.model, 'provider/test')
    assert.deepEqual(request?.body.reasoning, { effort: 'high' })
    assert.equal('provider' in (request?.body ?? {}), false)
    assert.equal('response_format' in (request?.body ?? {}), false)
    assert.ok(request?.body.messages[1].content.includes('Wave hello'))
    assert.equal(generated.draft.name, 'Hello wave')
    assert.equal(generated.motion.frames, 24)
    assert.equal(generated.usage?.total_tokens, 321)
  } finally { globalThis.fetch = previous }
})

test('OpenRouter errors, invalid JSON and aborted requests are not accepted as clips', async () => {
  const previous = globalThis.fetch
  try {
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { message: 'Model unavailable' } }), { status: 400 })) as typeof fetch
    await assert.rejects(generateBodyAnimation({ apiKey: 'x', model: 'missing/model', prompt: 'Wave', frames: 24 }), /Model unavailable/)
    globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), { status: 200 })) as typeof fetch
    await assert.rejects(generateBodyAnimation({ apiKey: 'x', model: 'provider/model', prompt: 'Wave', frames: 24 }), /not valid JSON/)
    const joints = ['upperarm_l', 'forearm_l', 'upperarm_r', 'forearm_r'].map(id => ({ id, rotation: [0,0,0] }))
    const content = JSON.stringify({ name: 'Wave', poses: [
      { frame: 0, ease: 'linear', hipsOffset: [0,0,0], joints },
      { frame: 24, ease: 'linear', hipsOffset: [0,0,0], joints },
    ] })
    const sent: Record<string, any>[] = []; let attempt = 0
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body))); attempt++
      if (attempt === 1) return new Response(JSON.stringify({ error: { message: 'No endpoints found that can handle the requested parameters.' } }), { status: 404 })
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })
    }) as typeof fetch
    const fallback = await generateBodyAnimation({ apiKey: 'x', model: 'anthropic/claude-sonnet-5.5', prompt: 'Wave', frames: 24, effort: 'medium' })
    assert.equal(attempt, 2)
    assert.deepEqual(sent[0].reasoning, { effort: 'medium' })
    assert.equal('reasoning' in sent[1], false)
    assert.equal(fallback.effortApplied, false)
    const controller = new AbortController(); controller.abort()
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      throw new Error('Unexpected request')
    }) as typeof fetch
    await assert.rejects(generateBodyAnimation({ apiKey: 'x', model: 'provider/model', prompt: 'Wave', frames: 24, signal: controller.signal }))
  } finally { globalThis.fetch = previous }
})
