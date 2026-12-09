import type {
  AdapterContext,
  AdapterDescriptor,
  SpeechClip,
  VoiceCapabilities,
  VoiceInfo,
  VoiceProvider,
  VoiceSynthesizeRequest,
  VoiceTranscribeRequest,
  VoiceUsage,
  VoiceVerifyResult,
} from "@rakazo/adapter-kit";
import { deadlineSignal } from "@rakazo/core";
import WebSocket from "ws";
import {
  readVoiceAudio,
  readVoiceJson,
  requireOk,
  speechUploadName,
  verifyVoiceHttpGet,
  voiceLanguageHint,
  voiceRequestError,
} from "../../../voice/voice-http.js";
import type { VoiceProviderDefinition } from "../../../voice/voice-provider-descriptor.js";

const API = "https://api.openai.com/v1";
const REALTIME_WS = "wss://api.openai.com/v1/realtime";
const TTS_MODEL = "gpt-realtime-2.1-mini";
const STT_MODEL = "gpt-4o-mini-transcribe";

/** Voices supported by gpt-realtime-2.1-mini according to OpenAI Realtime API docs */
const REALTIME_SUPPORTED_VOICES = new Set([
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "verse",
]);

/**
 * Voice mappings for voices that are no longer supported in gpt-realtime-2.1-mini.
 * These voices were available in the deprecated gpt-4o-mini-tts model.
 */
const VOICE_MAPPINGS: Record<string, string> = {
  onyx: "echo", // Deep voice → Even voice
  nova: "coral", // Energetic voice → Bright voice
  fable: "verse", // Narrative voice → Expressive voice
  // The following voices are not deprecated but kept for reference
  cedar: "ballad",
  marin: "sage",
};

export const OPENAI_VOICES: VoiceInfo[] = [
  { id: "alloy", label: "Alloy", description: "Neutral" },
  { id: "ash", label: "Ash", description: "Clear" },
  { id: "ballad", label: "Ballad", description: "Warm" },
  { id: "cedar", label: "Cedar", description: "Mapped to Ballad" },
  { id: "coral", label: "Coral", description: "Bright" },
  { id: "echo", label: "Echo", description: "Even" },
  { id: "fable", label: "Fable", description: "Mapped to Verse (was Narrative)" },
  { id: "marin", label: "Marin", description: "Mapped to Sage" },
  { id: "onyx", label: "Onyx", description: "Mapped to Echo (was Deep)" },
  { id: "nova", label: "Nova", description: "Mapped to Coral (was Energetic)" },
  { id: "sage", label: "Sage", description: "Calm" },
  { id: "shimmer", label: "Shimmer", description: "Soft" },
  { id: "verse", label: "Verse", description: "Expressive" },
];

interface RealtimeEvent {
  type: string;
  event_id?: string;
  [key: string]: unknown;
}

interface AudioDelta {
  delta: string; // base64 encoded PCM16 audio
}

/**
 * Normalize text for comparison by removing punctuation, lowercasing,
 * and collapsing whitespace.
 */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Check if the transcript matches the requested text.
 * Returns true if they match after normalization.
 */
function transcriptMatches(transcript: string, requestedText: string): boolean {
  const normalizedTranscript = normalizeText(transcript);
  const normalizedRequested = normalizeText(requestedText);
  return normalizedTranscript === normalizedRequested;
}

/**
 * Encode PCM16 24kHz audio to MP3 using a simple approach.
 * This is a placeholder - in production you'd want to use a proper audio encoder.
 * For now, we'll wrap the PCM in a WAV container which most clients can play.
 */
function encodePcm16ToMp3(pcmData: Uint8Array): Uint8Array {
  // For now, we'll create a WAV file from the PCM data
  // WAV header for 24kHz, 16-bit, mono PCM
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmData.length;
  const fileSize = 36 + dataSize;

  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);

  // "RIFF" chunk descriptor
  view.setUint32(0, 0x52494646, false); // "RIFF"
  view.setUint32(4, fileSize, true); // File size - 8
  view.setUint32(8, 0x57415645, false); // "WAVE"

  // "fmt " sub-chunk
  view.setUint32(12, 0x666d7420, false); // "fmt "
  view.setUint32(16, 16, true); // Subchunk1Size (16 for PCM)
  view.setUint16(20, 1, true); // AudioFormat (1 = PCM)
  view.setUint16(22, numChannels, true); // NumChannels
  view.setUint32(24, sampleRate, true); // SampleRate
  view.setUint32(28, byteRate, true); // ByteRate
  view.setUint16(32, blockAlign, true); // BlockAlign
  view.setUint16(34, bitsPerSample, true); // BitsPerSample

  // "data" sub-chunk
  view.setUint32(36, 0x64617461, false); // "data"
  view.setUint32(40, dataSize, true); // Subchunk2Size

  // Combine header and PCM data
  const wavFile = new Uint8Array(header.length + pcmData.length);
  wavFile.set(header, 0);
  wavFile.set(pcmData, header.length);

  return wavFile;
}

/**
 * Synthesize speech using OpenAI's Realtime API via WebSocket.
 * Includes transcript verification with up to 2 retries.
 */
async function synthesizeWithRealtime(
  request: VoiceSynthesizeRequest,
  context: AdapterContext,
): Promise<SpeechClip> {
  const signal = deadlineSignal(60_000, request.signal ?? context.signal);
  const model = request.model || TTS_MODEL;
  
  // Map voice if needed
  const requestedVoice = request.voiceId;
  const voice = VOICE_MAPPINGS[requestedVoice] || requestedVoice;

  let lastError: Error | undefined;
  const maxAttempts = 3; // Initial attempt + 2 retries

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const result = await synthesizeOnce(
        request.apiKey,
        model,
        voice,
        request.text,
        signal,
      );

      // Verify transcript matches the requested text
      if (result.transcript && !transcriptMatches(result.transcript, request.text)) {
        const error = new Error(
          `Speech transcript mismatch (attempt ${attempt + 1}/${maxAttempts}). ` +
            `Expected: "${request.text}", Got: "${result.transcript}"`,
        );
        lastError = error;
        
        if (attempt < maxAttempts - 1) {
          // Retry
          continue;
        }
        // Final attempt failed
        throw error;
      }

      // Success!
      return {
        ...(result.requestId ? { providerRequestId: result.requestId } : {}),
        bytes: result.audioBytes,
        mimeType: "audio/wav", // We're returning WAV format for now
      };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      
      // If this is the last attempt or not a transcript mismatch, throw
      if (attempt === maxAttempts - 1 || !lastError.message.includes("transcript mismatch")) {
        throw lastError;
      }
    }
  }

  throw lastError || new Error("Speech synthesis failed after all retries");
}

/**
 * Single synthesis attempt using the Realtime API.
 */
async function synthesizeOnce(
  apiKey: string,
  model: string,
  voice: string,
  text: string,
  signal: AbortSignal,
): Promise<{ audioBytes: Uint8Array; transcript?: string; requestId?: string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${REALTIME_WS}?model=${model}`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "OpenAI-Beta": "realtime=v1",
      },
    });

    const audioChunks: Uint8Array[] = [];
    let transcript: string | undefined;
    let requestId: string | undefined;
    let sessionConfigured = false;
    let responseStarted = false;

    const cleanup = () => {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    };

    const timeoutHandle = setTimeout(() => {
      cleanup();
      reject(new Error("Realtime API synthesis timeout"));
    }, 60000);

    // Handle abort signal
    signal.addEventListener("abort", () => {
      cleanup();
      clearTimeout(timeoutHandle);
      reject(new Error("Speech synthesis aborted"));
    });

    ws.on("open", () => {
      // Configure the session for audio output
      const sessionUpdate = {
        type: "session.update",
        session: {
          modalities: ["text", "audio"],
          instructions: "You are a text-to-speech system. Speak the provided text exactly as written.",
          voice: voice,
          output_audio_format: "pcm16", // 24kHz PCM16
          turn_detection: null, // Disable turn detection for TTS
        },
      };
      ws.send(JSON.stringify(sessionUpdate));
    });

    ws.on("message", (data: Buffer) => {
      try {
        const event = JSON.parse(data.toString()) as RealtimeEvent;

        if (event.type === "session.updated") {
          sessionConfigured = true;
          
          // Now create a response with the text to speak
          const responseCreate = {
            type: "response.create",
            response: {
              modalities: ["audio"],
              instructions: `Speak this text exactly: ${text}`,
            },
          };
          ws.send(JSON.stringify(responseCreate));
        } else if (event.type === "response.audio.delta") {
          responseStarted = true;
          const delta = (event as RealtimeEvent & { delta?: string }).delta;
          if (delta) {
            // Decode base64 PCM16 audio
            const audioBuffer = Buffer.from(delta, "base64");
            audioChunks.push(new Uint8Array(audioBuffer));
          }
        } else if (event.type === "response.audio_transcript.delta") {
          const delta = (event as RealtimeEvent & { delta?: string }).delta;
          if (delta) {
            transcript = (transcript || "") + delta;
          }
        } else if (event.type === "response.done") {
          clearTimeout(timeoutHandle);
          cleanup();

          // Combine all audio chunks
          const totalLength = audioChunks.reduce((sum, chunk) => sum + chunk.length, 0);
          const combinedAudio = new Uint8Array(totalLength);
          let offset = 0;
          for (const chunk of audioChunks) {
            combinedAudio.set(chunk, offset);
            offset += chunk.length;
          }

          // Encode PCM to MP3 (or WAV for now)
          const encoded = encodePcm16ToMp3(combinedAudio);
          
          resolve({
            audioBytes: encoded,
            transcript,
            requestId: event.event_id,
          });
        } else if (event.type === "error") {
          clearTimeout(timeoutHandle);
          cleanup();
          const errorEvent = event as RealtimeEvent & { error?: { message?: string } };
          reject(new Error(errorEvent.error?.message || "Realtime API error"));
        }
      } catch (error) {
        clearTimeout(timeoutHandle);
        cleanup();
        reject(error);
      }
    });

    ws.on("error", (error) => {
      clearTimeout(timeoutHandle);
      cleanup();
      reject(error);
    });

    ws.on("close", () => {
      clearTimeout(timeoutHandle);
      if (!responseStarted) {
        reject(new Error("WebSocket closed before receiving audio"));
      }
    });
  });
}

export class OpenAIVoiceProvider implements VoiceProvider {
  describe(): AdapterDescriptor<VoiceCapabilities> {
    return {
      id: "openai",
      contractVersion: "1",
      adapterVersion: "0.2.0",
      capabilities: { catalog: true, synthesize: true, transcribe: true },
    };
  }

  async verify(apiKey: string, context: AdapterContext): Promise<VoiceVerifyResult> {
    return verifyVoiceHttpGet({
      url: `${API}/models`,
      headers: { authorization: `Bearer ${apiKey}` },
      signal: context.signal,
      provider: "OpenAI",
    });
  }

  async listVoices(_apiKey: string, _context: AdapterContext): Promise<VoiceInfo[]> {
    return OPENAI_VOICES;
  }

  async synthesize(request: VoiceSynthesizeRequest, context: AdapterContext): Promise<SpeechClip> {
    return synthesizeWithRealtime(request, context);
  }

  async transcribe(
    request: VoiceTranscribeRequest,
    context: AdapterContext,
  ): Promise<{ text: string; usage?: VoiceUsage; providerRequestId?: string }> {
    const form = new FormData();
    const model = request.model || STT_MODEL;
    form.set("model", model);
    if (model === "whisper-1") form.set("response_format", "verbose_json");
    const language = voiceLanguageHint(request.language);
    if (language?.length === 2) form.set("language", language);
    form.set(
      "file",
      new Blob([new Uint8Array(request.audio)], { type: request.mimeType || "audio/webm" }),
      speechUploadName(request.mimeType),
    );
    const res = await fetch(`${API}/audio/transcriptions`, {
      method: "POST",
      headers: { authorization: `Bearer ${request.apiKey}` },
      body: form,
      signal: deadlineSignal(60_000, request.signal ?? context.signal),
    });
    const body = await readVoiceJson(res, { requireValid: res.ok });
    if (!res.ok) throw voiceRequestError(res.status, "OpenAI", "transcribing", body);
    const result = body as {
      text?: unknown;
      duration?: number;
      usage?: {
        type?: string;
        total_tokens?: number;
        seconds?: number;
        input_tokens?: number;
        output_tokens?: number;
        input_token_details?: { audio_tokens?: number; text_tokens?: number };
      };
    } | null;
    const usage = result?.usage;
    const units =
      usage?.type === "tokens" ? usage.total_tokens : (usage?.seconds ?? result?.duration);
    return {
      ...(res.headers.get("x-request-id")
        ? { providerRequestId: res.headers.get("x-request-id")! }
        : {}),
      text: String(result?.text ?? "").trim(),
      ...(typeof units === "number" && Number.isFinite(units) && units >= 0
        ? {
            usage: {
              model,
              unit: usage?.type === "tokens" ? ("tokens" as const) : ("seconds" as const),
              units,
              ...(usage?.input_tokens !== undefined ? { inputTokens: usage.input_tokens } : {}),
              ...(usage?.output_tokens !== undefined ? { outputTokens: usage.output_tokens } : {}),
              ...(usage?.input_token_details?.audio_tokens !== undefined
                ? { inputAudioTokens: usage.input_token_details.audio_tokens }
                : {}),
              ...(usage?.input_token_details?.text_tokens !== undefined
                ? { inputTextTokens: usage.input_token_details.text_tokens }
                : {}),
            },
          }
        : {}),
    };
  }
}

export const openaiVoice: VoiceProviderDefinition = {
  transcriptionUsageUnit: (model) => (model === "whisper-1" ? "seconds" : undefined),
  catalog: {
    name: "OpenAI",
    description: "Realtime API for TTS plus Whisper-class transcription. Reuse an OpenAI key.",
    transcribe: true,
  },
  create: () => new OpenAIVoiceProvider(),
};
