class MicPcm extends AudioWorkletProcessor {
  constructor() {
    super()
    this.offset = 0
    this.chunk = new ArrayBuffer(3_200)
    this.pcm = new DataView(this.chunk)
  }

  process(inputs) {
    const channel = inputs[0]?.[0]
    if (!channel) return true
    for (const input of channel) {
      const sample = Math.max(-1, Math.min(1, input))
      this.pcm.setInt16(this.offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
      this.offset += 2
      if (this.offset === this.chunk.byteLength) {
        this.port.postMessage(this.chunk, [this.chunk])
        this.chunk = new ArrayBuffer(3_200)
        this.pcm = new DataView(this.chunk)
        this.offset = 0
      }
    }
    return true
  }
}

registerProcessor('mic-pcm', MicPcm)
