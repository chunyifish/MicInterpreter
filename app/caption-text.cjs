const textUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent'

async function requestCaptionText({ key, instruction, input, signal, maxOutputTokens, requireComplete = false }) {
  const response = await fetch(textUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    signal: AbortSignal.any([signal, AbortSignal.timeout(2300)]),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instruction }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens, thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false } },
    }),
  })
  if (!response.ok) return ''
  const result = await response.json()
  const candidate = result.candidates?.[0]
  if (requireComplete && candidate?.finishReason && candidate.finishReason !== 'STOP') return ''
  return candidate?.content?.parts
    ?.filter((part) => !part.thought && typeof part.text === 'string')
    .map((part) => part.text).join('').trim().slice(0, 650) || ''
}

module.exports = { requestCaptionText }
