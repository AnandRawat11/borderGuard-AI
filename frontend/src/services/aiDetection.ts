import * as tf from '@tensorflow/tfjs';
import * as cocoSsd from '@tensorflow-models/coco-ssd';

export type ClientDetectorStatus = 'idle' | 'loading' | 'ready' | 'unavailable';

let modelPromise: Promise<cocoSsd.ObjectDetection | null> | null = null;
let detectorStatus: ClientDetectorStatus = 'idle';

export function getCocoSsdStatus(): ClientDetectorStatus {
  return detectorStatus;
}

export async function loadCocoSsdModel(timeoutMs = 12000): Promise<cocoSsd.ObjectDetection | null> {
  if (!modelPromise) {
    detectorStatus = 'loading';
    modelPromise = (async () => {
      try {
        try {
          await tf.setBackend('webgl');
        } catch (e) {
          console.warn('[AI] WebGL backend initialization fallback:', e);
        }
        await tf.ready();
        const customModelUrl = ((import.meta as any).env?.VITE_TFJS_MODEL_URL as string | undefined)?.trim();
        const loadConfig: cocoSsd.ModelConfig = customModelUrl
          ? { base: 'mobilenet_v2', modelUrl: customModelUrl }
          : { base: 'mobilenet_v2' };
        const model = await Promise.race([
          cocoSsd.load(loadConfig),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('COCO-SSD model load timed out')), timeoutMs)
          ),
        ]);
        detectorStatus = 'ready';
        return model;
      } catch (err) {
        console.warn('[AI] COCO-SSD unavailable (will allow backend YOLO fallback):', err);
        detectorStatus = 'unavailable';
        modelPromise = null;
        return null;
      }
    })();
  }
  return modelPromise;
}
