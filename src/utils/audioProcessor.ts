import type { AudioEnhancementConfig } from '../types.ts';

export interface EnhancementGraphNodes {
  input: AudioNode;
  output: AudioNode;
}

export function buildAudioEnhancementChain(
  ctx: BaseAudioContext,
  config: AudioEnhancementConfig
): EnhancementGraphNodes {
  // 1. High-pass filter to remove 50/60Hz AC hum & low-frequency rumble
  const highPass = ctx.createBiquadFilter();
  highPass.type = 'highpass';
  highPass.frequency.value = 45 + (config.noiseReduction / 100) * 85; // 45Hz -> 130Hz
  highPass.Q.value = 0.707;

  // 2. Mud-reduction notch around 230Hz (classic vintage radio boxiness)
  const mudCut = ctx.createBiquadFilter();
  mudCut.type = 'peaking';
  mudCut.frequency.value = 230;
  mudCut.Q.value = 1.4;
  mudCut.gain.value = -(config.noiseReduction / 100) * 3.5;

  // 3. Low-pass filter to attenuate high-frequency tape hiss & static
  const lowPass = ctx.createBiquadFilter();
  lowPass.type = 'lowpass';
  lowPass.frequency.value = 16500 - (config.noiseReduction / 100) * 6500; // 16.5kHz -> 10kHz
  lowPass.Q.value = 0.707;

  // 4. Vocal clarity & presence boost around 3.2kHz
  const clarityBoost = ctx.createBiquadFilter();
  clarityBoost.type = 'peaking';
  clarityBoost.frequency.value = 3200;
  clarityBoost.Q.value = 1.1;
  clarityBoost.gain.value = (config.voiceClarity / 100) * 6.0;

  // 5. Warmth tone low-shelf around 150Hz for classic Egyptian studio richness
  const warmthShelf = ctx.createBiquadFilter();
  warmthShelf.type = 'lowshelf';
  warmthShelf.frequency.value = 150;
  warmthShelf.gain.value = (config.warmthTone / 100) * 3.5;

  // 6. Dynamics compressor to level dialogue peaks & quiet whispers
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -10 - (config.dynamicsCompression / 100) * 18; // -10dB -> -28dB
  compressor.knee.value = 18;
  compressor.ratio.value = 1.5 + (config.dynamicsCompression / 100) * 4.5; // 1.5:1 -> 6:1
  compressor.attack.value = 0.005;
  compressor.release.value = 0.18;

  // 7. Makeup gain
  const makeupGain = ctx.createGain();
  makeupGain.gain.value = 1 + (config.dynamicsCompression / 100) * 0.45;

  highPass.connect(mudCut);
  mudCut.connect(lowPass);
  lowPass.connect(clarityBoost);
  clarityBoost.connect(warmthShelf);
  warmthShelf.connect(compressor);
  compressor.connect(makeupGain);

  return {
    input: highPass,
    output: makeupGain,
  };
}

export async function renderEnhancedAudioBuffer(
  originalBuffer: AudioBuffer,
  config: AudioEnhancementConfig
): Promise<AudioBuffer> {
  const offlineCtx = new OfflineAudioContext(
    originalBuffer.numberOfChannels,
    originalBuffer.length,
    originalBuffer.sampleRate
  );

  const source = offlineCtx.createBufferSource();
  source.buffer = originalBuffer;

  const chain = buildAudioEnhancementChain(offlineCtx, config);
  source.connect(chain.input);
  chain.output.connect(offlineCtx.destination);
  source.start(0);

  const rendered = await offlineCtx.startRendering();

  if (config.normalizeLoudness) {
    let maxPeak = 0;
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const data = rendered.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        const abs = Math.abs(data[i]);
        if (abs > maxPeak) maxPeak = abs;
      }
    }
    if (maxPeak > 0.001) {
      const targetPeak = 0.89; // -1 dBFS
      const scale = targetPeak / maxPeak;
      for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
        const data = rendered.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
          data[i] = Math.max(-0.99, Math.min(0.99, data[i] * scale));
        }
      }
    }
  }

  return rendered;
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const format = 1; // PCM
  const bitDepth = 16;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataLength = buffer.length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  for (let i = 0; i < buffer.length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
