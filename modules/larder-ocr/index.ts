import { requireOptionalNativeModule } from 'expo-modules-core';

interface LarderOcrNativeModule {
  recognizeTextAsync: (imageUri: string) => Promise<string[]>;
}

const nativeModule = requireOptionalNativeModule<LarderOcrNativeModule>('LarderOcr');

export function isOnDeviceOcrAvailable(): boolean {
  return nativeModule !== null;
}

export async function recognizeTextFromImageAsync(imageUri: string): Promise<string[]> {
  if (!nativeModule) {
    throw new Error('On-device OCR is only available in the installed Android app.');
  }
  return nativeModule.recognizeTextAsync(imageUri);
}
