import { renderVideoPlayerFrame } from './canvasArtEngine.ts';

export interface VideoExportParams {
  enhancedBuffer: AudioBuffer;
  backdropImage: HTMLImageElement | null;
  seriesTitle: string;
  episodeNumber: number;
  episodeTitle: string;
  channelName: string;
  isEnhanced: boolean;
  onProgress: (percent: number, elapsedSec: number, totalSec: number) => void;
  abortSignal?: AbortSignal;
}

export interface VideoExportResult {
  videoBlob: Blob;
  videoUrl: string;
  mimeType: string;
  extension: string;
  durationSeconds: number;
}

export async function exportEpisodeVideo(params: VideoExportParams): Promise<VideoExportResult> {
  const {
    enhancedBuffer,
    backdropImage,
    seriesTitle,
    episodeNumber,
    episodeTitle,
    channelName,
    isEnhanced,
    onProgress,
    abortSignal,
  } = params;

  const width = 1280;
  const height = 720;
  const offscreenCanvas = document.createElement('canvas');
  offscreenCanvas.width = width;
  offscreenCanvas.height = height;
  const ctx = offscreenCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر تهيئة محرك الرسم لإنشاء الفيديو.');
  }

  const audioCtx = new AudioContext();
  await audioCtx.resume();

  const source = audioCtx.createBufferSource();
  source.buffer = enhancedBuffer;

  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.78;

  const dest = audioCtx.createMediaStreamDestination();

  source.connect(analyser);
  analyser.connect(dest);

  const canvasStream = offscreenCanvas.captureStream(30);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const preferredMimes = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const selectedMime =
    preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const recorder = new MediaRecorder(combinedStream, {
    mimeType: selectedMime,
    videoBitsPerSecond: 3_500_000,
    audioBitsPerSecond: 192_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      chunks.push(e.data);
    }
  };

  const duration = enhancedBuffer.duration;
  const freqData = new Uint8Array(analyser.frequencyBinCount);

  return new Promise<VideoExportResult>((resolve, reject) => {
    let rafId = 0;
    let startTimestamp = 0;
    let stopped = false;

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      try {
        source.stop();
      } catch {
        // ignore already stopped
      }
      audioCtx.close().catch(() => {});
    };

    const handleAbort = () => {
      if (stopped) return;
      stopped = true;
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
      cleanup();
      reject(new Error('تم إلغاء عملية إنشاء الفيديو.'));
    };

    if (abortSignal) {
      if (abortSignal.aborted) {
        handleAbort();
        return;
      }
      abortSignal.addEventListener('abort', handleAbort, { once: true });
    }

    recorder.onstop = () => {
      if (stopped) return;
      stopped = true;
      cleanup();
      const videoBlob = new Blob(chunks, { type: selectedMime });
      const videoUrl = URL.createObjectURL(videoBlob);
      onProgress(100, duration, duration);
      resolve({
        videoBlob,
        videoUrl,
        mimeType: selectedMime,
        extension: 'webm',
        durationSeconds: duration,
      });
    };

    recorder.onerror = () => {
      if (stopped) return;
      stopped = true;
      cleanup();
      reject(new Error('حدث خطأ أثناء تسجيل ملف الفيديو.'));
    };

    const drawLoop = (now: number) => {
      if (stopped) return;
      if (!startTimestamp) startTimestamp = now;
      const elapsed = Math.min(duration, (now - startTimestamp) / 1000);
      analyser.getByteFrequencyData(freqData);

      renderVideoPlayerFrame(ctx, width, height, {
        backdropImage,
        seriesTitle,
        episodeNumber,
        episodeTitle,
        channelName,
        currentTime: elapsed,
        duration,
        frequencyData: freqData,
        isEnhanced,
      });

      const pct = duration > 0 ? Math.min(99, Math.round((elapsed / duration) * 100)) : 99;
      onProgress(pct, elapsed, duration);

      if (elapsed < duration) {
        rafId = requestAnimationFrame(drawLoop);
      }
    };

    source.onended = () => {
      if (!stopped && recorder.state === 'recording') {
        setTimeout(() => {
          if (recorder.state === 'recording') {
            recorder.stop();
          }
        }, 150);
      }
    };

    recorder.start(250);
    source.start(0);
    rafId = requestAnimationFrame(drawLoop);
  });
}
