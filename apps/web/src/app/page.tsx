'use client';

import {
  AudioLines,
  CheckCircle2,
  CloudSun,
  Flame,
  KeyRound,
  LogOut,
  MapPin,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  User as UserIcon,
  UtensilsCrossed,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthScreen } from '@/components/AuthScreen';
import { CartPanel } from '@/components/CartPanel';
import { DishCards } from '@/components/DishCards';
import { FormattedMessage } from '@/components/FormattedMessage';
import { GuardrailShield } from '@/components/GuardrailShield';
import { LiveVoiceBar, type LiveToolUiPayload } from '@/components/LiveVoiceBar';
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
  type ShownDishCard,
  type ShownRestaurantCard,
  type ToolTraceEntry,
  type UserProfile,
} from '@/lib/api';

export default function HomePage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  // Workspace state
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [sessions, setSessions] = useState<ChatSessionItem[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{
    kind: 'ok' | 'err';
    text: string;
    canClearLimits?: boolean;
  } | null>(null);
  const [contextBanner, setContextBanner] = useState<{
    headline: string;
    suggestedPrompts: string[];
  } | null>(null);

  // Modals & live voice
  const [showVault, setShowVault] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showLiveVoice, setShowLiveVoice] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const flashNotice = useCallback(
    (kind: 'ok' | 'err', text: string, canClearLimits = false) => {
      setNotice({ kind, text, canClearLimits });
      window.setTimeout(() => {
        setNotice((curr) => (curr?.text === text ? null : curr));
      }, canClearLimits ? 7000 : 3500);
    },
    [],
  );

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
    // Rehydrate verified dishCards from persisted toolTrace so old chats still display clickable DishCards
    const hydrated = res.messages.map((m) => {
      if (m.role !== 'assistant' || (m.dishCards && m.dishCards.length > 0)) return m;
      const trace = m.toolTrace ?? [];
      for (let i = trace.length - 1; i >= 0; i -= 1) {
        const raw = trace[i]?.rawResult as any;
        if (Array.isArray(raw?.dishes) && raw.dishes.length > 0) {
          return { ...m, dishCards: raw.dishes.slice(0, 6) };
        }
        if (Array.isArray(raw?.safeAlternatives) && raw.safeAlternatives.length > 0) {
          return { ...m, dishCards: raw.safeAlternatives.slice(0, 4) };
        }
      }
      return m;
    });
    setActiveSessionId(sessionId);
    setMessages(hydrated);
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
      dishCards: [],
      restaurantCards: [],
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
          } else if (ev.type === 'dish_cards' && Array.isArray(ev.dishes)) {
            const dishes = ev.dishes as ShownDishCard[];
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, dishCards: dishes } : m)),
            );
          } else if (ev.type === 'restaurant_cards' && Array.isArray(ev.restaurants)) {
            const restaurants = ev.restaurants as ShownRestaurantCard[];
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, restaurantCards: restaurants } : m)),
            );
          } else if (ev.type === 'done') {
            if (ev.sessionId) setActiveSessionId(ev.sessionId);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      previewCard: ev.previewCard,
                      placedOrder: ev.placedOrder,
                      dishCards: Array.isArray(ev.dishCards) ? ev.dishCards : m.dishCards,
                      restaurantCards: Array.isArray(ev.restaurantCards)
                        ? ev.restaurantCards
                        : m.restaurantCards,
                    }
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

  async function handleQuickAddDish(dish: ShownDishCard) {
    try {
      const updated = await apiFetch<CartView>('/api/cart/items', {
        method: 'POST',
        body: JSON.stringify({ dishId: dish.dishId, quantity: 1 }),
      });
      setCart(updated);
      flashNotice('ok', `Added ${dish.name} (₹${dish.priceInr}) to cart`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Blocked by cart guardrail.';
      const isLimitErr = /limit|eta|minute|budget|max/i.test(msg);
      flashNotice('err', msg, isLimitErr);
    }
  }

  async function handleCartQty(dishId: string, quantity: number) {
    try {
      const updated = await apiFetch<CartView>(`/api/cart/items/${dishId}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity }),
      });
      setCart(updated);
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : 'Blocked by cart guardrail.');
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

  const handleLiveTranscriptFinal = useCallback((role: 'user' | 'assistant', text: string) => {
    setMessages((prev) => [
      ...prev,
      {
        id: `live-${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role,
        content: text,
        toolTrace: [],
        guardrailEvents: [],
      },
    ]);
  }, []);

  const handleLiveToolExecuted = useCallback((payload: LiveToolUiPayload) => {
    setMessages((prev) => [
      ...prev,
      {
        id: `live-tool-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        content: payload.toolTraceEntry.summary,
        toolTrace: [payload.toolTraceEntry],
        guardrailEvents: payload.guardrailEvents,
        dishCards: payload.dishCards,
        restaurantCards: payload.restaurantCards,
        previewCard: payload.previewCard,
        placedOrder: payload.placedOrder,
      },
    ]);
  }, []);

  if (authLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[var(--canvas)] text-sm text-[var(--ink-secondary)]">
        Preparing your kitchen table...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={async (authedUser) => {
          setUser(authedUser);
          await refreshCommerce();
        }}
      />
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--canvas)] lg:h-dvh lg:overflow-hidden">
      {/* Roasted Espresso Header — Warm, Grounded, Cohesive */}
      <header className="shrink-0 border-b border-white/10 bg-[var(--surface-header)] text-[#faf6f0] shadow-sm">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand Identity */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--accent)] text-white shadow-inner ring-1 ring-white/15">
              <UtensilsCrossed className="h-[18px] w-[18px]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-lg font-semibold leading-none tracking-tight text-[#fdf9f3]">
                  Twiggy Genie
                </h1>
                <span className="hidden items-center gap-1 rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] font-medium tracking-wide text-[#e7dccb] sm:inline-flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#6ee7b7]" />
                  MCP v2 Live
                </span>
              </div>
              <p className="mt-1 text-[11px] text-[#b9ab99]">
                Personal Culinary Concierge · {user.city}
              </p>
            </div>
          </div>

          {/* Right Controls — Harmonized Dark Glass Surfaces */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowProfile(true)}
              className="group inline-flex items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.07] px-3.5 py-1.5 text-xs font-medium text-[#f5ede2] transition duration-150 hover:border-white/25 hover:bg-white/[0.12] focus-visible:ring-2 focus-visible:ring-[#ffab86]"
              title="Change delivery location, diet, or allergens"
            >
              <MapPin className="h-3.5 w-3.5 text-[#ffab86]" />
              <span className="max-w-[140px] truncate">{user.city}</span>
              <span className="text-white/30">·</span>
              <ShieldCheck className="h-3.5 w-3.5 text-[#7fd8a8]" />
              <span className="capitalize">{user.diet}</span>
              {user.allergens.length > 0 && (
                <>
                  <span className="hidden text-white/30 sm:inline">·</span>
                  <span className="hidden text-[#f7c9b6] sm:inline">
                    No {user.allergens.join(', ')}
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowVault(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[oklch(65%_0.13_38/0.4)] bg-[oklch(57.5%_0.165_36/0.22)] px-3.5 py-1.5 text-xs font-semibold text-[#ffe8dc] transition duration-150 hover:bg-[oklch(57.5%_0.165_36/0.35)]"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#ffab86]" />
              <span>MCP Vault</span>
            </button>

            <button
              type="button"
              onClick={() => setShowProfile(true)}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.06] text-[#e5d8c8] transition duration-150 hover:bg-white/[0.14] hover:text-white"
              title="Profile & Taste Memory"
              aria-label="Profile & Taste Memory"
            >
              <UserIcon className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.06] text-[#e5d8c8] transition duration-150 hover:border-red-400/40 hover:bg-red-500/20 hover:text-red-200"
              title="Sign Out"
              aria-label="Sign Out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Floating Inline Notice Toast */}
      {notice && (
        <div className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 px-4">
          <div
            className={`flex items-center gap-3 rounded-full border px-4 py-2 text-xs font-semibold shadow-lg backdrop-blur-md ${
              notice.kind === 'ok'
                ? 'border-[var(--sage-border)] bg-[var(--sage-soft)] text-[var(--sage)]'
                : 'border-[var(--crimson-border)] bg-[var(--crimson-soft)] text-[var(--crimson)]'
            }`}
          >
            <span>{notice.text}</span>
            {notice.canClearLimits && (
              <button
                type="button"
                onClick={async () => {
                  await handleClearConstraints();
                  setNotice(null);
                  flashNotice('ok', 'Cleared active ETA/price cart limits — try adding again!');
                }}
                className="shrink-0 rounded-full bg-[var(--crimson)] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:opacity-90"
              >
                Clear limits
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full-Viewport App Shell — Zero Bottom Gap */}
      <main className="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-5 px-4 py-4 sm:px-6 lg:min-h-0 lg:grid-cols-12">
        {/* Left/Center: Full-Height Conversational Workspace */}
        <section className="surface-card flex min-h-[72vh] flex-col overflow-hidden rounded-[24px] lg:col-span-8 lg:min-h-0">
          {/* Session Strip */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-2)]/60 px-4 py-2.5">
            <div className="soft-scroll flex items-center gap-1.5 overflow-x-auto">
              <button
                type="button"
                onClick={() => {
                  setActiveSessionId(undefined);
                  setMessages([]);
                  if (!cart || cart.itemCount === 0) {
                    void handleClearConstraints();
                  }
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition duration-150 hover:bg-[var(--accent-hover)]"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                New Order
              </button>
              {sessions.slice(0, 4).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => loadSession(s.id)}
                  className={`max-w-[170px] truncate rounded-full px-3 py-1.5 text-xs transition duration-150 ${
                    activeSessionId === s.id
                      ? 'bg-[var(--surface-header)] font-semibold text-[#fdf9f3]'
                      : 'border border-[var(--border-subtle)] bg-[var(--surface-1)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {s.title}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowProfile(true)}
              className="hidden shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-1)] px-3 py-1.5 text-[11px] font-medium text-[var(--ink-secondary)] transition hover:border-[var(--accent-border)] hover:text-[var(--ink-primary)] sm:inline-flex"
              title="Change delivery location or use live GPS"
            >
              <MapPin className="h-3 w-3 text-[var(--accent)]" />
              <span className="max-w-[180px] truncate">{user.address}</span>
            </button>
          </div>

          {showLiveVoice && (
            <LiveVoiceBar
              onTranscriptFinal={handleLiveTranscriptFinal}
              onToolExecuted={handleLiveToolExecuted}
              onCommerceRefresh={refreshCommerce}
              onClose={() => setShowLiveVoice(false)}
            />
          )}

          {/* Scrollable Messages Area — Stretches Cleanly to Composer */}
          <div className="soft-scroll flex-1 overflow-y-auto px-5 py-6">
            {messages.length === 0 ? (
              <div className="hearth-glow flex h-full flex-col items-center justify-center rounded-2xl px-4 py-8 text-center">
                {contextBanner && (
                  <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-1)] px-4 py-1.5 text-xs font-medium text-[var(--ink-secondary)] shadow-2xs">
                    <CloudSun className="h-4 w-4 text-[var(--accent)]" />
                    <span>{contextBanner.headline}</span>
                  </div>
                )}

                <h2 className="font-display max-w-lg text-3xl font-semibold leading-tight text-[var(--ink-primary)] sm:text-[34px]">
                  What are we craving in {user.city}, {user.name.split(' ')[0]}?
                </h2>
                <p className="mt-2.5 max-w-md text-[13px] leading-relaxed text-[var(--ink-secondary)]">
                  Ask in English or Hinglish. Every dish card comes live from verified kitchens over
                  MCP — with allergen, diet, city &amp; budget safety enforced in code.
                </p>

                <div className="mt-7 grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[
                    {
                      label: 'Browse Menu',
                      prompt:
                        contextBanner?.suggestedPrompts?.[0] ??
                        'Show me the highest-rated spicy dishes near me',
                    },
                    {
                      label: 'Quick Order',
                      prompt:
                        contextBanner?.suggestedPrompts?.[1] ?? 'Order a comfort meal under ₹350',
                    },
                    {
                      label: 'Hinglish',
                      prompt: 'Bhai ₹300 ke andar kuch teekha mangwa de',
                    },
                    {
                      label: 'My Usual',
                      prompt: 'What are my usual favorites or top-rated picks?',
                    },
                  ].map(({ label, prompt }) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => sendMessage(prompt)}
                      className="group flex items-start gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-1)] p-3.5 text-left text-xs font-medium text-[var(--ink-primary)] shadow-2xs transition duration-150 hover:-translate-y-0.5 hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)]/40"
                    >
                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] transition group-hover:bg-[var(--accent)] group-hover:text-white">
                        <Flame className="h-3.5 w-3.5" />
                      </span>
                      <span className="leading-snug">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                          {label}
                        </span>
                        <span className="mt-0.5 block">“{prompt}”</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        m.role === 'user'
                          ? 'bg-[var(--surface-header)] text-[#fdf9f3] shadow-xs'
                          : 'border border-[var(--border-subtle)] bg-[var(--surface-1)] text-[var(--ink-primary)] shadow-2xs'
                      }`}
                    >
                      {m.role === 'assistant' && <ToolCallTrace trace={m.toolTrace} />}

                      {m.content ? (
                        m.role === 'assistant' ? (
                          <FormattedMessage content={m.content} />
                        ) : (
                          <div className="whitespace-pre-wrap">{m.content}</div>
                        )
                      ) : sending ? (
                        <span className="text-xs text-[var(--ink-muted)]">
                          Checking verified kitchens via MCP...
                        </span>
                      ) : null}

                      {m.role === 'assistant' && (
                        <DishCards
                          dishes={m.dishCards}
                          restaurants={m.restaurantCards}
                          disabled={sending}
                          onQuickAdd={handleQuickAddDish}
                          onInspectRestaurant={(r) =>
                            void sendMessage(`Show me the menu for ${r.name}`)
                          }
                        />
                      )}

                      {m.role === 'assistant' && <GuardrailShield events={m.guardrailEvents} />}

                      {/* Inline Explicit Confirmation CTA when preview_order ran */}
                      {m.role === 'assistant' && m.previewCard && (
                        <div className="mt-3 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-2)] p-3.5 text-xs">
                          <div className="flex items-center justify-between font-semibold text-[var(--ink-primary)]">
                            <span>
                              {m.previewCard.requiresHighValueReconfirmation
                                ? 'High-Value Order (> ₹2,000) Re-Confirmation'
                                : 'Order Preview Ready'}
                            </span>
                            <span className="font-mono text-sm font-bold text-[var(--ink-primary)]">
                              ₹{m.previewCard.cart?.totalInr}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-[var(--ink-secondary)]">
                            ETA {m.previewCard.cart?.overallEtaMinutes} min · Delivering to:{' '}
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
                            className="mt-2.5 w-full rounded-xl bg-[var(--sage)] px-3 py-2.5 text-xs font-semibold text-white transition duration-150 hover:bg-[var(--sage-hover)] disabled:opacity-50"
                          >
                            {m.previewCard.requiresHighValueReconfirmation
                              ? `Confirm High-Value Total (₹${m.previewCard.cart?.totalInr})`
                              : 'Yes, Place Order'}
                          </button>
                        </div>
                      )}

                      {/* Confirmed Order Pill */}
                      {m.role === 'assistant' && m.placedOrder && (
                        <div className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--sage-border)] bg-[var(--sage-soft)] px-3 py-2 text-xs font-semibold text-[var(--sage)]">
                          <CheckCircle2 className="h-4 w-4 shrink-0" />
                          <span>
                            Order {m.placedOrder.id ?? m.placedOrder.orderId} confirmed · ₹
                            {m.placedOrder.totalInr} · Live tracker updated →
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                <div ref={bottomRef} />
              </div>
            )}
          </div>

          {/* Anchored Bottom Composer — Clean Input + Live Voice + Send */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-2)]/50 p-3.5"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              placeholder='Ask Genie in English or Hinglish… ("show spicy dishes", "option 1", "make it two")'
              className="h-11 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-1)] px-4 text-base text-[var(--ink-primary)] outline-none transition placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/15 md:text-sm"
            />
            <button
              type="button"
              onClick={() => setShowLiveVoice((v) => !v)}
              className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition duration-150 focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                showLiveVoice
                  ? 'border-[var(--surface-header)] bg-[var(--surface-header)] text-[#ffab86] shadow-xs'
                  : 'border-[var(--border-strong)] bg-[var(--surface-1)] text-[var(--ink-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
              }`}
              title="Talk live with Genie (Gemini Live WebRTC)"
              aria-label="Talk live with Genie"
            >
              <AudioLines className="h-4 w-4" />
              <span className="hidden sm:inline">{showLiveVoice ? 'Live On' : 'Talk Live'}</span>
            </button>
            <button
              type="submit"
              disabled={sending}
              className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 text-xs font-semibold text-white shadow-xs transition duration-150 hover:bg-[var(--accent-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              Send
            </button>
          </form>
        </section>

        {/* Right Column: Live Multi-Restaurant Cart + Live SSE Order Trackers */}
        <aside className="soft-scroll flex flex-col gap-4 lg:col-span-4 lg:min-h-0 lg:overflow-y-auto lg:pr-0.5">
          <CartPanel
            cart={cart}
            busy={sending}
            onUpdateQty={handleCartQty}
            onClearConstraints={handleClearConstraints}
            onAskPreview={() => void sendMessage('Preview my current cart')}
            onChangeLocation={() => setShowProfile(true)}
          />

          {orders.slice(0, 3).map((ord) => (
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
