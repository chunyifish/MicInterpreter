const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { test } = require('node:test')
const { connectTranslation } = require('../app/translation.cjs')

class FakeSocket extends EventEmitter {
  readyState = 1
  bufferedAmount = 0
  sent = []
  addEventListener(event, callback) { this.on(event, callback) }
  send(value) { this.sent.push(JSON.parse(value)) }
  close() { this.readyState = 3; this.emit('close', { code: 1000 }) }
  reply(value) { this.emit('message', { data: JSON.stringify(value) }) }
}

test('waits for setup and exchanges microphone PCM, source text, translated text and voice', () => {
  const socket = new FakeSocket()
  const updates = []
  const session = connectTranslation({
    apiKey: 'fixture', language: 'zh-Hant', terms: 'SOIL 保留英文', notify: (update) => updates.push(update),
    openSocket(url) {
      assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com')
      return socket
    },
  })
  try {
    socket.emit('open')
    const [{ setup }] = socket.sent
    assert.equal(setup.model, 'models/gemini-4-live-translate')
    assert.deepEqual(setup.generationConfig.translationConfig, {
      targetLanguageCode: 'zh-Hant',
      echoTargetLanguage: true,
    })
    assert.deepEqual(setup.inputAudioTranscription, {})
    assert.deepEqual(setup.outputAudioTranscription, {})
    assert.match(setup.systemInstruction.parts[0].text, /SOIL 保留英文/)
    for (let index = 0; index < 24; index += 1) {
      session.send(new Uint8Array(3_200).fill(index).buffer)
    }
    assert.equal(socket.sent.length, 1)
    socket.reply({ setupComplete: {} })
    const preReadyAudio = socket.sent.slice(1).map(({ realtimeInput }) => Buffer.from(realtimeInput.audio.data, 'base64')[0])
    assert.deepEqual(preReadyAudio, Array.from({ length: 20 }, (_, index) => index + 4))
    session.send(new ArrayBuffer(3_200))
    const { audio } = socket.sent.at(-1).realtimeInput
    assert.equal(audio.mimeType, 'audio/pcm;rate=16000')
    assert.equal(Buffer.from(audio.data, 'base64').length, 3_200)
    socket.reply({
      serverContent: {
        inputTranscription: { text: 'Good morning.', finished: true },
        outputTranscription: { text: '早安。', finished: true },
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AQACAA==' } }] },
      },
    })
    assert.deepEqual(updates, [
      { type: 'ready' },
      { type: 'caption', lane: 'source', text: 'Good morning.', end: true },
      { type: 'caption', lane: 'target', text: '早安。', end: true },
      { type: 'audio', data: 'AQACAA==' },
    ])
    session.stop()
    socket.reply({ serverContent: { outputTranscription: { text: '已停止' } } })
    assert.equal(updates.length, 4)
    assert.equal(socket.readyState, 3)
  } finally {
    session.stop()
  }
})
