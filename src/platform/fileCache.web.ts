export const documentDirectory: string | null = '';

export const EncodingType = {
  UTF8: 'utf8',
  Base64: 'base64',
} as const;

export async function getInfoAsync(
  _fileUri: string,
  _options?: { md5?: boolean; size?: boolean },
): Promise<{ exists: boolean; uri: string; isDirectory: boolean }> {
  return { exists: false, uri: _fileUri, isDirectory: false };
}

export async function makeDirectoryAsync(
  _fileUri: string,
  _options?: { intermediates?: boolean },
): Promise<void> {}

export async function writeAsStringAsync(
  _fileUri: string,
  _contents: string,
  _options?: { encoding?: string },
): Promise<void> {}

export async function readDirectoryAsync(_fileUri: string): Promise<string[]> {
  return [];
}

export async function deleteAsync(
  _fileUri: string,
  _options?: { idempotent?: boolean },
): Promise<void> {}

export async function copyAsync(_options: { from: string; to: string }): Promise<void> {}
