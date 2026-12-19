/**
 * Speech to text for app voice answers. The phone channel does not use this:
 * Twilio transcribes speech during the call.
 */
export interface Transcriber {
  readonly provider: string;
  transcribe(audio: Buffer, mimeType: string): Promise<string>;
}

export class TranscriptionUnavailableError extends Error {
  constructor() {
    super("Voice transcription is not configured on this server. Please type your answer.");
  }
}

export const noTranscriber: Transcriber = {
  provider: "none",
  async transcribe() {
    throw new TranscriptionUnavailableError();
  },
};

/** Deepgram pre-recorded transcription (https://developers.deepgram.com/reference/listen-file). */
export function createDeepgramTranscriber(apiKey: string, fetchImpl: typeof fetch = fetch): Transcriber {
  return {
    provider: "deepgram",
    async transcribe(audio, mimeType) {
      const url = new URL("https://api.deepgram.com/v1/listen");
      url.searchParams.set("model", "nova-3");
      url.searchParams.set("smart_format", "true");
      url.searchParams.set("numerals", "true");
      url.searchParams.set("language", "en-US");
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Token ${apiKey}`, "Content-Type": mimeType },
        body: new Uint8Array(audio),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`Deepgram returned ${res.status}`);
      const body = (await res.json()) as {
        results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
      };
      return body.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "";
    },
  };
}
