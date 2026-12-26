'use client';

import { GoogleGenAI, InteractionWebRTCTransport } from '@google/genai';
import { AudioLines, Mic, MicOff, PhoneOff, Sparkles, Wrench } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  apiFetch,
  type GuardrailEvent,
  type ShownDishCard,
  type ShownRestaurantCard,
  type ToolTraceEntry,
} from '@/lib/api';

export interface LiveToolUiPayload {
  toolTraceEntry: ToolTraceEntry;
  dishCards: ShownDishCard[];
  restaurantCards: ShownRestaurantCard[];
  previewCard?: any;
  placedOrder?: any;
  guardrailEvents: GuardrailEvent[];
}

interface LiveVoiceBarProps {
  onTranscriptFinal: (role: 'user' | 'assistant', text: string) => void;
  onToolExecuted: (payload: LiveToolUiPayload) => void;
  onCommerceRefresh: () => Promise<void>;
  onClose: () => void;
}

type CallPhase = 'idle' | 'connecting' | 'live' | 'error';

export function LiveVoiceBar({
  onTranscriptFinal,
  onToolExecuted,
  onCommerceRefresh,
  onClose,
}: LiveVoiceBarProps) {
  const [phase, setPhase] = useState<CallPhase>('idle');
  const [muted, setMuted] = useState(false);
  const [statusNote, setStatusNote] = useState('Click Start to talk naturally with Genie in English or Hinglish');
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [liveUserCaption, setLiveUserCaption] = useState('');
  const [liveModelCaption, setLiveModelCaption] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sessionRef = useRef<any>(null);
  const transportRef = useRef<InteractionWebRTCTransport | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeRef = useRef(false);

  const cleanupMedia = useCallback(async (completeSession: boolean) => {
    activeRef.current = false;
    const sess = sessionRef.current;
    sessionRef.current = null;
    if (sess) {
      try {
        if (completeSession && typeof sess.complete === 'function') {
          await sess.complete();
        } else if (typeof sess.detach === 'function') {
          sess.detach();
        }
      } catch {
        // ignore close errors
      }
    }
    transportRef.current = null;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      void cleanupMedia(true);
    };
  }, [cleanupMedia]);

  const startCall = useCallback(async () => {
    if (phase === 'connecting' || phase === 'live') return;
    setErrorText(null);
    setPhase('connecting');
    setStatusNote('Requesting microphone & minting ephemeral Gemini Live token...');

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone access requires a modern browser on localhost or HTTPS.');
      }

      const mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = mediaStream;

      // 1. Server creates gemini-live-1 interaction & mints interaction-scoped ephemeral auth_token
      const sessionInfo = await apiFetch<{
        interactionId: string;
        authToken: string;
        model: string;
        voice: string;
      }>('/api/live/session', { method: 'POST' });

      setStatusNote(`Connecting WebRTC audio (${sessionInfo.model} · Voice: ${sessionInfo.voice})...`);

      // 2. Connect browser directly to Gemini Live via WebRTC using ephemeral token ONLY (no API key in browser!)
      const clientAi = new GoogleGenAI({
        apiKey: sessionInfo.authToken,
        apiVersion: 'v1beta',
      });

      const transport = new InteractionWebRTCTransport({
        mediaStream,
        audioElement: audioRef.current ?? undefined,
      });
      transportRef.current = transport;

      const session = await clientAi.interactions.connect(
        sessionInfo.interactionId,
        { transport, api_version: 'v1beta' },
        { timeout: 30_000 },
      );
      sessionRef.current = session;
      activeRef.current = true;
      setPhase('live');
      setMuted(false);
      setStatusNote('Connected — speak naturally (barge-in supported)');

      // 3. Process live DataChannel events (rolling transcripts + MCP function calls!)
      const transcripts = new Map<string, { source: 'user' | 'model'; text: string }>();

      (async () => {
        try {
          for await (const rawEvent of session.receive()) {
            if (!activeRef.current) break;
            const ev = rawEvent as Record<string, any>;
            const type = String(ev.event_type ?? '');

            if (type === 'output.transcript.start' || type === 'output.transcript.delta') {
              const tid = String(ev.transcript_id ?? ev.source ?? 'default');
              const src: 'user' | 'model' = ev.source === 'user' ? 'user' : 'model';
              const chunk = String(ev.text ?? ev.delta ?? '');
              const prev = transcripts.get(tid) ?? { source: src, text: '' };
              const nextText =
                ev.transcription_type === 'final' && chunk
                  ? chunk
                  : prev.text + chunk;
              transcripts.set(tid, { source: src, text: nextText });
              if (src === 'user') setLiveUserCaption(nextText);
              else setLiveModelCaption(nextText);
            } else if (type === 'output.transcript.stop') {
              const tid = String(ev.transcript_id ?? ev.source ?? 'default');
              const finished = transcripts.get(tid);
              const finalText = String(ev.text ?? finished?.text ?? '').trim();
              const src: 'user' | 'model' =
                ev.source === 'user' || finished?.source === 'user' ? 'user' : 'model';
              transcripts.delete(tid);
              if (finalText) {
                onTranscriptFinal(src === 'user' ? 'user' : 'assistant', finalText);
              }
              if (src === 'user') setLiveUserCaption('');
              else setLiveModelCaption('');
            } else if (type === 'output.interrupted') {
              setStatusNote('Interrupted — listening to you...');
              setLiveModelCaption('');
            } else if (type === 'interaction.status_update') {
              const st = String(ev.status ?? '');
              if (st === 'in_progress') setStatusNote('Genie is responding...');
              else if (st === 'idle') setStatusNote('Listening — speak naturally');
            } else if (type === 'function_call') {
              const callId = String(ev.call_id ?? ev.id ?? '');
              const name = String(ev.name ?? '');
              const args =
                ev.arguments && typeof ev.arguments === 'object'
                  ? (ev.arguments as Record<string, unknown>)
                  : {};
              if (!name) continue;

              setActiveTool(name);
              setStatusNote(`Running verified MCP tool: ${name}...`);

              try {
                const toolRes = await apiFetch<{
                  ok: boolean;
                  isError: boolean;
                  latencyMs: number;
                  summary: string;
                  result: Record<string, unknown>;
                  dishCards: ShownDishCard[];
                  restaurantCards: ShownRestaurantCard[];
                  previewCard?: any;
                  placedOrder?: any;
                  guardrailEvents: GuardrailEvent[];
                }>('/api/live/tool', {
                  method: 'POST',
                  body: JSON.stringify({ toolName: name, args }),
                });

                onToolExecuted({
                  toolTraceEntry: {
                    toolName: name,
                    args,
                    ok: toolRes.ok,
                    latencyMs: toolRes.latencyMs,
                    summary: toolRes.summary,
                    guardrailCode: toolRes.guardrailEvents?.[0]?.code,
                    rawResult: toolRes.result,
                  },
                  dishCards: toolRes.dishCards ?? [],
                  restaurantCards: toolRes.restaurantCards ?? [],
                  previewCard: toolRes.previewCard,
                  placedOrder: toolRes.placedOrder,
                  guardrailEvents: toolRes.guardrailEvents ?? [],
                });

                await onCommerceRefresh();

                await session.send({
                  event_type: 'function_result',
                  call_id: callId,
                  name,
                  is_error: toolRes.isError,
                  result: JSON.stringify(toolRes.result),
                });
              } catch (toolErr: any) {
                await session.send({
                  event_type: 'function_result',
                  call_id: callId,
                  name,
                  is_error: true,
                  result: JSON.stringify({
                    ok: false,
                    message: toolErr?.message || 'MCP tool call failed.',
                  }),
                });
              } finally {
                setActiveTool(null);
                setStatusNote('Listening — speak naturally');
              }
            } else if (type === 'interaction.requires_reconnection') {
              setStatusNote('Reconnecting voice stream...');
              try {
                session.detach();
                const reconnected = await clientAi.interactions.connect(
                  sessionInfo.interactionId,
                  { transport, api_version: 'v1beta' },
                  { timeout: 20_000 },
                );
                sessionRef.current = reconnected;
                setStatusNote('Reconnected — listening');
              } catch {
                setErrorText('Live connection dropped. Click Start to reconnect.');
                setPhase('error');
                break;
              }
            } else if (type === 'error') {
              const msg = String(ev.error?.message ?? ev.message ?? 'Gemini Live returned an error.');
              setErrorText(msg);
              setPhase('error');
              break;
            }
          }
        } catch (loopErr: any) {
          if (activeRef.current) {
            setErrorText(loopErr?.message || 'Live voice session ended unexpectedly.');
            setPhase('error');
          }
        }
      })();
    } catch (err: any) {
      await cleanupMedia(false);
      setErrorText(err?.message || 'Could not start live voice session.');
      setPhase('error');
    }
  }, [phase, cleanupMedia, onTranscriptFinal, onToolExecuted, onCommerceRefresh]);

  function handleToggleMute() {
    const next = !muted;
    setMuted(next);
    const t = transportRef.current as any;
    if (t && typeof t.setAudioEnabled === 'function') {
      t.setAudioEnabled(!next);
    } else if (streamRef.current) {
      for (const track of streamRef.current.getAudioTracks()) {
        track.enabled = !next;
      }
    }
  }

  async function handleEndCall() {
    await cleanupMedia(true);
    setPhase('idle');
    setActiveTool(null);
    setLiveUserCaption('');
    setLiveModelCaption('');
    setStatusNote('Call ended');
    onClose();
  }

  return (
    <div className="shrink-0 border-b border-white/10 bg-[var(--surface-header)] px-4 py-3 text-[#fdf9f3]">
      {/* Hidden audio element for remote WebRTC speaker track */}
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className={`relative flex h-9 w-9 items-center justify-center rounded-full ${
              phase === 'live'
                ? 'bg-[var(--accent)] text-white shadow-sm'
                : 'bg-white/10 text-[#ffab86]'
            }`}
          >
            {phase === 'live' && (
              <span className="absolute inset-0 animate-ping rounded-full bg-[var(--accent)]/40" />
            )}
            <AudioLines className="relative h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold tracking-wide text-[#fdf9f3]">
                Genie Live Voice
              </span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-[#f5d5a7]">
                gemini-live-1 · WebRTC
              </span>
              {activeTool && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/30 px-2 py-0.5 font-mono text-[10px] text-[#ffd4c2]">
                  <Wrench className="h-2.5 w-2.5" />
                  {activeTool}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[#c7b9a7]">{statusNote}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {phase === 'idle' || phase === 'error' ? (
            <>
              <button
                type="button"
                onClick={() => void startCall()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--accent-hover)]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Start Live Call
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-[#d6c9b8] hover:bg-white/10"
              >
                Close
              </button>
            </>
          ) : phase === 'connecting' ? (
            <button
              type="button"
              onClick={() => void handleEndCall()}
              className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-[#d6c9b8] hover:bg-white/10"
            >
              Cancel
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleToggleMute}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  muted
                    ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                    : 'border-white/15 bg-white/10 text-white hover:bg-white/15'
                }`}
              >
                {muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                {muted ? 'Unmute' : 'Mute'}
              </button>
              <button
                type="button"
                onClick={() => void handleEndCall()}
                className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-red-700"
              >
                <PhoneOff className="h-3.5 w-3.5" />
                End Call
              </button>
            </>
          )}
        </div>
      </div>

      {errorText && (
        <p className="mt-2 rounded-xl border border-red-400/30 bg-red-500/15 px-3 py-1.5 text-[11px] text-red-200">
          {errorText}
        </p>
      )}

      {(liveUserCaption || liveModelCaption) && (
        <div className="mt-2.5 space-y-1 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-xs">
          {liveUserCaption && (
            <p className="text-[#e7dccb]">
              <span className="mr-1.5 font-semibold text-[#7fd8a8]">You:</span>
              {liveUserCaption}
            </p>
          )}
          {liveModelCaption && (
            <p className="text-white">
              <span className="mr-1.5 font-semibold text-[#ffab86]">Genie:</span>
              {liveModelCaption}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
