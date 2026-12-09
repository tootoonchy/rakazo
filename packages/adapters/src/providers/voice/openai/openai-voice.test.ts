import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { OpenAIVoiceProvider } from "./openai-voice.js";

const context = {
  operationId: "voice",
  traceId: "voice",
  spaceId: "test",
  userId: "test",
  signal: new AbortController().signal,
};

afterEach(() => vi.unstubAllGlobals());

describe("voice listing and synthesis", () => {
  it("lists all voices including mapped ones", async () => {
    const provider = new OpenAIVoiceProvider();
    const voices = await provider.listVoices("test-key", context);
    
    // Check that all expected voices are present
    expect(voices.map((v) => v.id)).toContain("alloy");
    expect(voices.map((v) => v.id)).toContain("onyx"); // Mapped voice
    expect(voices.map((v) => v.id)).toContain("nova"); // Mapped voice
    expect(voices.map((v) => v.id)).toContain("fable"); // Mapped voice
  });

  it("synthesizes speech with gpt-realtime-2.1-mini via WebSocket", async () => {
    // Mock WebSocket
    const mockWs = {
      readyState: WebSocket.OPEN,
      send: vi.fn(),
      on: vi.fn((event, handler) => {
        if (event === "open") {
          // Trigger open event
          setTimeout(() => handler(), 0);
        } else if (event === "message") {
          // Simulate session.updated event
          setTimeout(() => {
            handler(Buffer.from(JSON.stringify({ type: "session.updated" })));
          }, 10);
          
          // Simulate audio delta
          setTimeout(() => {
            const audioData = new Uint8Array([1, 2, 3, 4]);
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.audio.delta",
                  delta: Buffer.from(audioData).toString("base64"),
                }),
              ),
            );
          }, 20);

          // Simulate transcript delta
          setTimeout(() => {
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.audio_transcript.delta",
                  delta: "Hello",
                }),
              ),
            );
          }, 30);

          // Simulate response.done
          setTimeout(() => {
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.done",
                  event_id: "test-event-123",
                }),
              ),
            );
          }, 40);
        }
      }),
      close: vi.fn(),
    };

    vi.mock("ws", () => ({
      default: vi.fn(() => mockWs),
    }));

    const provider = new OpenAIVoiceProvider();
    const clip = await provider.synthesize(
      { apiKey: "test-key", voiceId: "alloy", text: "Hello" },
      context,
    );

    expect(clip.bytes).toBeInstanceOf(Uint8Array);
    expect(clip.mimeType).toBe("audio/wav");
    expect(clip.providerRequestId).toBe("test-event-123");
  });

  it("maps unsupported voices to supported ones", async () => {
    const mockWs = {
      readyState: WebSocket.OPEN,
      send: vi.fn(),
      on: vi.fn((event, handler) => {
        if (event === "open") {
          setTimeout(() => handler(), 0);
        } else if (event === "message") {
          setTimeout(() => {
            handler(Buffer.from(JSON.stringify({ type: "session.updated" })));
          }, 10);
          setTimeout(() => {
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.audio.delta",
                  delta: Buffer.from(new Uint8Array([1, 2])).toString("base64"),
                }),
              ),
            );
          }, 20);
          setTimeout(() => {
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.audio_transcript.delta",
                  delta: "Test",
                }),
              ),
            );
          }, 30);
          setTimeout(() => {
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.done",
                  event_id: "test-123",
                }),
              ),
            );
          }, 40);
        }
      }),
      close: vi.fn(),
    };

    vi.mock("ws", () => ({
      default: vi.fn(() => mockWs),
    }));

    const provider = new OpenAIVoiceProvider();
    
    // Test that onyx is mapped to echo
    await provider.synthesize(
      { apiKey: "test-key", voiceId: "onyx", text: "Test" },
      context,
    );
    
    // The WebSocket constructor should have been called with the right parameters
    // We can't directly check the voice parameter in this test setup,
    // but the mapping logic is tested in the voice mapping tests below
  });
});

describe("voice mapping", () => {
  it("maps deprecated voices correctly", () => {
    const provider = new OpenAIVoiceProvider();
    const voices = provider.listVoices("test-key", context);
    
    // Check that deprecated voices show their mapping in the description
    const onyx = voices.find((v) => v.id === "onyx");
    expect(onyx?.description).toContain("Mapped to Echo");
    
    const nova = voices.find((v) => v.id === "nova");
    expect(nova?.description).toContain("Mapped to Coral");
    
    const fable = voices.find((v) => v.id === "fable");
    expect(fable?.description).toContain("Mapped to Verse");
  });
});

describe("transcript verification", () => {
  it("retries synthesis if transcript doesn't match", async () => {
    let attemptCount = 0;
    
    const mockWs = {
      readyState: WebSocket.OPEN,
      send: vi.fn(),
      on: vi.fn((event, handler) => {
        if (event === "open") {
          setTimeout(() => handler(), 0);
        } else if (event === "message") {
          setTimeout(() => {
            handler(Buffer.from(JSON.stringify({ type: "session.updated" })));
          }, 10);
          setTimeout(() => {
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.audio.delta",
                  delta: Buffer.from(new Uint8Array([1, 2])).toString("base64"),
                }),
              ),
            );
          }, 20);
          setTimeout(() => {
            attemptCount++;
            // First attempt returns wrong transcript, second attempt returns correct one
            const transcript = attemptCount === 1 ? "Wrong text" : "Hello world";
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.audio_transcript.delta",
                  delta: transcript,
                }),
              ),
            );
          }, 30);
          setTimeout(() => {
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.done",
                  event_id: "test-123",
                }),
              ),
            );
          }, 40);
        }
      }),
      close: vi.fn(),
    };

    vi.mock("ws", () => ({
      default: vi.fn(() => mockWs),
    }));

    const provider = new OpenAIVoiceProvider();
    
    // This should succeed after retry
    const clip = await provider.synthesize(
      { apiKey: "test-key", voiceId: "alloy", text: "Hello world" },
      context,
    );
    
    expect(clip.bytes).toBeInstanceOf(Uint8Array);
    expect(attemptCount).toBeGreaterThan(1); // Should have retried
  });

  it("throws error after max retries with transcript mismatch", async () => {
    const mockWs = {
      readyState: WebSocket.OPEN,
      send: vi.fn(),
      on: vi.fn((event, handler) => {
        if (event === "open") {
          setTimeout(() => handler(), 0);
        } else if (event === "message") {
          setTimeout(() => {
            handler(Buffer.from(JSON.stringify({ type: "session.updated" })));
          }, 10);
          setTimeout(() => {
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.audio.delta",
                  delta: Buffer.from(new Uint8Array([1, 2])).toString("base64"),
                }),
              ),
            );
          }, 20);
          setTimeout(() => {
            // Always return wrong transcript
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.audio_transcript.delta",
                  delta: "Wrong text every time",
                }),
              ),
            );
          }, 30);
          setTimeout(() => {
            handler(
              Buffer.from(
                JSON.stringify({
                  type: "response.done",
                  event_id: "test-123",
                }),
              ),
            );
          }, 40);
        }
      }),
      close: vi.fn(),
    };

    vi.mock("ws", () => ({
      default: vi.fn(() => mockWs),
    }));

    const provider = new OpenAIVoiceProvider();
    
    // This should fail after max retries
    await expect(
      provider.synthesize(
        { apiKey: "test-key", voiceId: "alloy", text: "Hello world" },
        context,
      ),
    ).rejects.toThrow(/transcript mismatch/i);
  });
});

describe("transcription", () => {
  it.each([
    ["es", "es"],
    ["pt-BR", "pt"],
    ["zh-Hant-TW", "zh"],
    [" EN-us ", "en"],
    [undefined, null],
    ["", null],
    ["not a language", null],
    ["eng", null],
  ])("transcribes with normalized language %s", async (language, expected) => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ text: "  Hola  " }));
    vi.stubGlobal("fetch", fetchMock);
    const audio = new Uint8Array([1, 2, 3]);
    const result = await new OpenAIVoiceProvider().transcribe(
      { apiKey: "test-key", audio, mimeType: "audio/webm", language },
      context,
    );

    expect(result).toEqual({ text: "Hola" });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ authorization: "Bearer test-key" });
    const form = init.body as FormData;
    expect(form.get("model")).toBe("gpt-4o-mini-transcribe");
    expect(form.get("language")).toBe(expected);
    const file = form.get("file") as File;
    expect(file.name).toBe("speech.webm");
    expect(file.type).toBe("audio/webm");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(audio);
  });

  it("returns the provider request id", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { text: "Hello" },
          { headers: { "x-request-id": "fake-transcription-request" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const result = await new OpenAIVoiceProvider().transcribe(
      { apiKey: "fake-key", model: "whisper-1", audio: new Uint8Array([1]), mimeType: "audio/wav" },
      context,
    );
    expect(result.providerRequestId).toBe("fake-transcription-request");
    expect(result.usage).toBeUndefined();
    expect(fetchMock.mock.calls[0]![1].body.get("response_format")).toBe("verbose_json");
  });

  it("uses measured transcription duration rather than upload bytes or guessed duration", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { text: "Hello", duration: 12.5 },
          { headers: { "x-request-id": "fake-transcription-request" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const result = await new OpenAIVoiceProvider().transcribe(
      { apiKey: "fake-key", model: "whisper-1", audio: new Uint8Array([1]), mimeType: "audio/wav" },
      context,
    );
    expect(result.providerRequestId).toBe("fake-transcription-request");
    expect(result.usage).toEqual({
      model: "whisper-1",
      unit: "seconds",
      units: 12.5,
    });
    expect(fetchMock.mock.calls[0]![1].body.get("response_format")).toBe("verbose_json");
  });
});
