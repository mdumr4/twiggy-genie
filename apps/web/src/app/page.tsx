'use client';

import {
  CloudSun,
  KeyRound,
  LogOut,
  MessageSquarePlus,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CartPanel } from '@/components/CartPanel';
import { GuardrailShield } from '@/components/GuardrailShield';
import { OrderTracker } from '@/components/OrderTracker';
import { ProfileModal } from '@/components/ProfileModal';
import { ToolCallTrace } from '@/components/ToolCallTrace';
import { VaultModal } from '@/components/VaultModal';
import {
  apiFetch,
  setStoredToken,
  streamGenieChat,
  type CartView,
  type ChatMessageItem,
  type ChatSessionItem,
  type GuardrailEvent,
  type OrderRecord,
  type ToolTraceEntry,
  type UserProfile,
} from '@/lib/api';

const CITIES: UserProfile['city'][] = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
];

const ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'];

export default function HomePage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('signup');
  const [authErr, setAuthErr] = useState<string | null>(null);

  // Auth form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState<UserProfile['city']>('Bengaluru');
  const [diet, setDiet] = useState<UserProfile['diet']>('veg');
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);

  // Workspace state
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [sessions, setSessions] = useState<ChatSessionItem[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [contextBanner, setContextBanner] = useState<{
    headline: string;
    suggestedPrompts: string[];
  } | null>(null);

  // Modals & voice bonus
  const [showVault, setShowVault] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [listening, setListening] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const refreshCommerce = useCallback(async () => {
    try {
      const [c, o, s, ctx] = await Promise.all([
        apiFetch<CartView>('/api/cart'),
        apiFetch<{ orders: OrderRecord[] }>('/api/orders'),
        apiFetch<{ sessions: ChatSessionItem[] }>('/api/chat/sessions'),
        apiFetch<{ suggestions: { headline: string; suggestedPrompts: string[] } }>(
          '/api/context/suggestions',
        ),
      ]);
      setCart(c);
      setOrders(o.orders);
      setSessions(s.sessions);
      setContextBanner(ctx.suggestions);
    } catch {
      // ignore transient refresh failure
    }
  }, []);

  useEffect(() => {
    void apiFetch<{ user: UserProfile }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        return refreshCommerce();
      })
      .catch(() => setUser(null))
      .finally(() => setAuthLoading(false));
  }, [refreshCommerce]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthErr(null);
    try {
      if (authMode === 'signup') {
        const res = await apiFetch<{ user: UserProfile; sessionToken: string }>('/api/auth/signup', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            name,
            city,
            diet,
            allergens: selectedAllergens,
            defaultBudgetInr: budget,
          }),
        });
        setStoredToken(res.sessionToken);
        setUser(res.user);
      } else {
        const res = await apiFetch<{ user: UserProfile; sessionToken: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setStoredToken(res.sessionToken);
        setUser(res.user);
      }
      await refreshCommerce();
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Authentication failed.');
    }
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setStoredToken(null);
    setUser(null);
    setMessages([]);
    setActiveSessionId(undefined);
    setCart(null);
    setOrders([]);
  }

  async function loadSession(sessionId: string) {
    const res = await apiFetch<{ messages: ChatMessageItem[] }>(
      `/api/chat/sessions/${sessionId}/messages`,
    );
    setActiveSessionId(sessionId);
    setMessages(res.messages);
  }

  async function sendMessage(
    text: string,
    explicitUiAction?: 'CONFIRM_ORDER' | 'CONFIRM_HIGH_VALUE_ORDER',
  ) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setInput('');

    const userMsg: ChatMessageItem = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
      toolTrace: [],
      guardrailEvents: [],
    };
    const assistantId = `a-${Date.now()}`;
    const assistantPlaceholder: ChatMessageItem = {
      id: assistantId,
      role: 'assistant',
      content: '',
      toolTrace: [],
      guardrailEvents: [],
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);

    let finalReply = '';
    try {
      await streamGenieChat(
        { sessionId: activeSessionId, message: trimmed, explicitUiAction },
        (ev) => {
          if (ev.type === 'token' && typeof ev.text === 'string') {
            finalReply += ev.text;
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + ev.text } : m)),
            );
          } else if (ev.type === 'tool_result' && ev.entry) {
            const entry = ev.entry as ToolTraceEntry;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, toolTrace: [...m.toolTrace, entry] } : m,
              ),
            );
          } else if (ev.type === 'guardrail' && ev.event) {
            const gEv = ev.event as GuardrailEvent;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, guardrailEvents: [...m.guardrailEvents, gEv] }
                  : m,
              ),
            );
          } else if (ev.type === 'done') {
            if (ev.sessionId) setActiveSessionId(ev.sessionId);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, previewCard: ev.previewCard, placedOrder: ev.placedOrder }
                  : m,
              ),
            );
          } else if (ev.type === 'error') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: ev.message || 'Error occurred.' } : m,
              ),
            );
          }
        },
      );

      if (ttsEnabled && finalReply && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(finalReply.slice(0, 320));
        utter.lang = 'en-IN';
        window.speechSynthesis.speak(utter);
      }

      await refreshCommerce();
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, content: err instanceof Error ? err.message : 'Something went wrong.' }
            : m,
        ),
      );
    } finally {
      setSending(false);
    }
  }

  function handleVoiceToggle() {
    if (typeof window === 'undefined') return;
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;
    if (listening) {
      setListening(false);
      return;
    }
    const recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    setListening(true);
    recognition.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setInput(transcript);
      }
      setListening(false);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  }

  async function handleCartQty(dishId: string, quantity: number) {
    try {
      const updated = await apiFetch<CartView>(`/api/cart/items/${dishId}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity }),
      });
      setCart(updated);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Blocked by cart guardrail.');
    }
  }

  async function handleClearConstraints() {
    const updated = await apiFetch<CartView>('/api/cart/constraints', {
      method: 'POST',
      body: JSON.stringify({ clear: true }),
    });
    setCart(updated);
  }

  async function handleCancelOrder(orderId: string) {
    await apiFetch(`/api/orders/${orderId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Cancelled from Genie UI' }),
    });
    await refreshCommerce();
  }

  async function handleAdvanceOrder(orderId: string) {
    await apiFetch(`/api/orders/${orderId}/advance`, { method: 'POST' });
    await refreshCommerce();
  }

  const handleOrderStatusUpdate = useCallback(
    (orderId: string, status: OrderRecord['status']) => {
      setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status } : o)));
    },
    [],
  );

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-[#5c574f]">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4 py-10">
        <div className="w-full max-w-md rounded-3xl border border-[#e6dfd3] bg-white p-7 shadow-sm">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#e85d2a] text-white">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[#171614]">Twiggy Genie</h1>
              <p className="text-xs text-[#5c574f]">
                Safe AI food ordering across 6 Indian cities · MCP v2 Native
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 rounded-xl bg-[#f3efe7] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setAuthMode('signup')}
              className={`rounded-lg py-2 transition ${
                authMode === 'signup' ? 'bg-white text-[#171614] shadow-2xs' : 'text-[#5c574f]'
              }`}
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => setAuthMode('login')}
              className={`rounded-lg py-2 transition ${
                authMode === 'login' ? 'bg-white text-[#171614] shadow-2xs' : 'text-[#5c574f]'
              }`}
            >
              Sign In
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="mt-4 space-y-3 text-xs">
            {authMode === 'signup' && (
              <div>
                <label className="font-semibold text-[#5c574f]">Full Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-3 py-2"
                />
              </div>
            )}

            <div>
              <label className="font-semibold text-[#5c574f]">Email</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="aarav@example.com"
                className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-3 py-2"
              />
            </div>

            <div>
              <label className="font-semibold text-[#5c574f]">Password</label>
              <input
                required
                type="password"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 6 characters"
                className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-3 py-2"
              />
            </div>

            {authMode === 'signup' && (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="font-semibold text-[#5c574f]">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value as UserProfile['city'])}
                      className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-2.5 py-2"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold text-[#5c574f]">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as UserProfile['diet'])}
                      className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-2.5 py-2"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-[#5c574f]">Default Budget (₹)</label>
                  <input
                    type="number"
                    min={100}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-[#dfd6c8] px-3 py-2"
                  />
                </div>

                <div>
                  <label className="font-semibold text-[#5c574f]">Allergens (Hard-Blocked in Code)</label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => {
                      const active = selectedAllergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() =>
                            setSelectedAllergens((prev) =>
                              prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
                            )
                          }
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                            active
                              ? 'border-red-300 bg-red-100 text-red-900'
                              : 'border-[#dfd6c8] bg-[#faf8f4] text-[#5c574f]'
                          }`}
                        >
                          {active ? `🚫 ${a}` : a}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {authErr && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                {authErr}
              </p>
            )}

            <button
              type="submit"
              className="w-full rounded-xl bg-[#e85d2a] py-2.5 text-xs font-semibold text-white transition hover:bg-[#cf4c1c]"
            >
              {authMode === 'signup' ? 'Start Ordering with Genie' : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#e6dfd3] bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e85d2a] text-white">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-[#171614]">Twiggy Genie</h1>
              <p className="text-[11px] text-[#5c574f]">Powered by Stateless MCP v2</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowProfile(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-xs font-medium text-emerald-950 hover:bg-emerald-100"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
              <span className="capitalize">{user.diet}</span>
              {user.allergens.length > 0 && (
                <span>· No {user.allergens.join(', ')}</span>
              )}
              <span>· {user.city}</span>
              <span className="font-mono">· ₹{user.defaultBudgetInr}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowVault(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#dfd6c8] bg-[#faf8f4] px-3 py-1.5 text-xs font-semibold text-[#171614] hover:bg-[#f3efe7]"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#e85d2a]" />
              MCP Vault
            </button>

            <button
              type="button"
              onClick={() => setShowProfile(true)}
              className="rounded-xl border border-[#dfd6c8] p-2 text-[#5c574f] hover:bg-[#f3efe7]"
              title="Profile & Memory"
            >
              <UserIcon className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl border border-[#dfd6c8] p-2 text-[#5c574f] hover:bg-red-50 hover:text-red-700"
              title="Sign Out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Workspace Grid */}
      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-5 px-4 py-5 lg:grid-cols-12">
        {/* Left/Center: Chat Workspace */}
        <section className="flex flex-col rounded-3xl border border-[#e6dfd3] bg-white shadow-xs lg:col-span-8">
          {/* Session Bar */}
          <div className="flex items-center justify-between gap-2 border-b border-[#eee7db] px-4 py-2.5">
            <div className="flex items-center gap-2 overflow-x-auto">
              <button
                type="button"
                onClick={() => {
                  setActiveSessionId(undefined);
                  setMessages([]);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#fff1eb] px-2.5 py-1 text-xs font-semibold text-[#e85d2a] hover:bg-[#ffe3d6]"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                New Chat
              </button>
              {sessions.slice(0, 4).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => loadSession(s.id)}
                  className={`max-w-[160px] truncate rounded-lg px-2.5 py-1 text-xs ${
                    activeSessionId === s.id
                      ? 'bg-[#171614] font-semibold text-white'
                      : 'bg-[#faf8f4] text-[#5c574f] hover:bg-[#f3efe7]'
                  }`}
                >
                  {s.title}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setTtsEnabled((v) => !v)}
              className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                ttsEnabled
                  ? 'border-[#e85d2a] bg-[#fff1eb] text-[#e85d2a]'
                  : 'border-[#dfd6c8] text-[#5c574f]'
              }`}
              title="Toggle Speech Output (TTS)"
            >
              {ttsEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              Voice Out
            </button>
          </div>

          {/* Messages Area */}
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 max-h-[66vh]">
            {messages.length === 0 ? (
              <div className="mx-auto max-w-xl py-8 text-center">
                {contextBanner && (
                  <div className="mb-4 inline-flex items-center gap-1.5 rounded-full border border-[#e6dfd3] bg-[#faf8f4] px-3.5 py-1.5 text-xs font-medium text-[#5c574f]">
                    <CloudSun className="h-4 w-4 text-[#e85d2a]" />
                    <span>{contextBanner.headline}</span>
                  </div>
                )}
                <h2 className="text-xl font-bold tracking-tight text-[#171614]">
                  What are you craving in {user.city}, {user.name.split(' ')[0]}?
                </h2>
                <p className="mt-1.5 text-xs text-[#5c574f]">
                  Order in English or Hinglish. Every allergen, diet, same-city, budget, and prompt-injection check runs deterministically in code.
                </p>

                <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {[
                    ...(contextBanner?.suggestedPrompts ?? []),
                    'Order something spicy under ₹300 that arrives in 30 minutes',
                    'Bhai ₹250 ke andar kuch teekha mangwa de, jaldi chahiye',
                  ]
                    .slice(0, 4)
                    .map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => sendMessage(prompt)}
                        className="rounded-2xl border border-[#e6dfd3] bg-[#faf8f4] p-3 text-left text-xs font-medium text-[#171614] transition hover:border-[#e85d2a] hover:bg-white"
                      >
                        “{prompt}”
                      </button>
                    ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-[#171614] text-white'
                        : 'border border-[#eee7db] bg-white text-[#171614]'
                    }`}
                  >
                    {m.role === 'assistant' && <ToolCallTrace trace={m.toolTrace} />}
                    <div className="whitespace-pre-wrap">{m.content || (sending ? 'Thinking...' : '')}</div>
                    {m.role === 'assistant' && <GuardrailShield events={m.guardrailEvents} />}

                    {/* Inline Explicit Confirmation CTA when preview_order ran */}
                    {m.role === 'assistant' && m.previewCard && (
                      <div className="mt-3 rounded-xl border border-[#e6dfd3] bg-[#faf8f4] p-3 text-xs">
                        <div className="flex items-center justify-between font-semibold text-[#171614]">
                          <span>
                            {m.previewCard.requiresHighValueReconfirmation
                              ? '⚠️ High-Value Order (> ₹2,000) Re-Confirmation'
                              : 'Order Preview Ready'}
                          </span>
                          <span className="font-mono">₹{m.previewCard.cart?.totalInr}</span>
                        </div>
                        <p className="mt-1 text-[11px] text-[#5c574f]">
                          ETA {m.previewCard.cart?.overallEtaMinutes} min · Locked address:{' '}
                          {m.previewCard.deliveryAddress}
                        </p>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() =>
                            sendMessage(
                              m.previewCard.requiresHighValueReconfirmation
                                ? `Yes, I explicitly confirm this high-value order of ₹${m.previewCard.cart?.totalInr}`
                                : 'Yes, confirm and place the order',
                              m.previewCard.requiresHighValueReconfirmation
                                ? 'CONFIRM_HIGH_VALUE_ORDER'
                                : 'CONFIRM_ORDER',
                            )
                          }
                          className="mt-2.5 w-full rounded-xl bg-[#147a4d] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0f613d] disabled:opacity-50"
                        >
                          {m.previewCard.requiresHighValueReconfirmation
                            ? `Confirm High-Value Total (₹${m.previewCard.cart?.totalInr})`
                            : 'Yes, Place Order'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
            <div ref={bottomRef} />
          </div>

          {/* Chat Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="flex items-center gap-2 border-t border-[#eee7db] p-3"
          >
            <button
              type="button"
              onClick={handleVoiceToggle}
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
                listening
                  ? 'border-red-400 bg-red-50 text-red-700'
                  : 'border-[#dfd6c8] bg-[#faf8f4] text-[#5c574f] hover:bg-[#f3efe7]'
              }`}
              title="Voice Ordering (Speech-In)"
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              placeholder={`Ask Genie in English or Hinglish... ("make it two", "swap paneer for milder")`}
              className="flex-1 rounded-xl border border-[#dfd6c8] bg-[#faf8f4] px-3.5 py-2.5 text-sm outline-none focus:border-[#e85d2a] focus:bg-white"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#e85d2a] px-4 text-xs font-semibold text-white transition hover:bg-[#cf4c1c] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              Send
            </button>
          </form>
        </section>

        {/* Right Column: Live Multi-Restaurant Cart + Live SSE Order Trackers */}
        <aside className="space-y-4 lg:col-span-4">
          <CartPanel
            cart={cart}
            busy={sending}
            onUpdateQty={handleCartQty}
            onClearConstraints={handleClearConstraints}
            onAskPreview={() => void sendMessage('Preview my current cart')}
          />

          {orders.slice(0, 2).map((ord) => (
            <OrderTracker
              key={ord.id}
              order={ord}
              onCancel={handleCancelOrder}
              onAdvance={handleAdvanceOrder}
              onStatusUpdated={handleOrderStatusUpdate}
            />
          ))}
        </aside>
      </main>

      {showVault && <VaultModal onClose={() => setShowVault(false)} />}
      {showProfile && (
        <ProfileModal
          user={user}
          onUpdated={(u) => {
            setUser(u);
            void refreshCommerce();
          }}
          onClose={() => setShowProfile(false)}
        />
      )}
    </div>
  );
}
