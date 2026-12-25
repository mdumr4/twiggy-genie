import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'Twiggy Genie', version: '1.2.0' }, {});
const root = document.getElementById('app')!;

let lastData: any = null;
let statusMessage = '';
let statusError = false;
let busy = false;

function esc(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setBanner(msg: string, isErr = false) {
  statusMessage = msg;
  statusError = isErr;
  render();
}

function extractResultPayload(result: any): any {
  if (!result) return null;
  if (result.structuredContent) return result.structuredContent;
  const textBlock = Array.isArray(result.content)
    ? result.content.find((c: any) => c.type === 'text')
    : null;
  if (textBlock?.text) {
    try {
      return JSON.parse(textBlock.text);
    } catch {
      return { message: textBlock.text };
    }
  }
  return null;
}

async function runTool(name: string, args: Record<string, unknown>) {
  if (busy) return;
  busy = true;
  render();
  try {
    const res = await app.callServerTool({ name, arguments: args });
    const payload = extractResultPayload(res);
    if (res?.isError || payload?.ok === false) {
      setBanner(payload?.message || `${name} blocked by guardrail.`, true);
    } else if (payload) {
      lastData = payload;
      setBanner(`${name.replace(/_/g, ' ')} updated`, false);
    }
  } catch (err: any) {
    setBanner(err?.message || 'Tool call failed.', true);
  } finally {
    busy = false;
    render();
  }
}

function renderVegDot(vegType: string, jainFriendly?: boolean): string {
  const cls = vegType === 'veg' ? 'dot-veg' : vegType === 'egg' ? 'dot-egg' : 'dot-nonveg';
  return `<span class="veg-box ${cls}"><i></i></span>${jainFriendly ? '<span class="pill pill-sage">Jain</span>' : ''}`;
}

function renderDishes(data: any): string {
  const dishes = data.dishes ?? [];
  const cards = dishes
    .map(
      (d: any, idx: number) => `
      <div class="card dish-card">
        <div class="row-between">
          <div class="row-gap">
            <span class="idx-badge">${idx + 1}</span>
            ${renderVegDot(d.vegType, d.jainFriendly)}
          </div>
          <span class="price">₹${esc(d.priceInr)}</span>
        </div>
        <div class="dish-name">${esc(d.name)}</div>
        <div class="muted">${esc(d.restaurantName)} · ${esc(d.cuisine)}</div>
        <div class="row-between card-foot">
          <div class="meta">
            <span>${esc(d.etaMinutes)}m</span>
            <span>★ ${Number(d.rating ?? 0).toFixed(1)}</span>
            <span>Spice ${esc(d.spiceLevel)}/5</span>
          </div>
          <button class="btn btn-accent" data-action="add" data-dish-id="${esc(d.dishId)}" ${busy ? 'disabled' : ''}>+ Add</button>
        </div>
      </div>`,
    )
    .join('');

  return `
    <div class="section-head">
      <div>
        <div class="eyebrow">VERIFIED KITCHEN MATCHES · ${esc(data.city)}</div>
        <div class="title">${dishes.length} safe dish${dishes.length === 1 ? '' : 'es'} ready to order</div>
      </div>
      <button class="btn btn-ghost" data-action="view_cart" ${busy ? 'disabled' : ''}>View Cart</button>
    </div>
    ${
      dishes.length === 0
        ? `<div class="empty">No matching safe dishes found.${data.blockedBySafetyCount ? ` (${data.blockedBySafetyCount} blocked by diet/allergen guardrails)` : ''}</div>`
        : `<div class="grid">${cards}</div>`
    }`;
}

function renderCart(cart: any): string {
  const groups = cart.restaurants ?? [];
  const groupHtml = groups
    .map(
      (g: any) => `
      <div class="card">
        <div class="row-between" style="margin-bottom:8px;">
          <div>
            <div class="dish-name">${esc(g.restaurantName)}</div>
            <div class="muted">${esc(g.cuisine)} · ${esc(g.etaMinutes)}m ETA</div>
          </div>
          <span class="price">₹${esc(g.subtotalInr)}</span>
        </div>
        ${(g.items ?? [])
          .map(
            (i: any) => `
          <div class="row-between item-row">
            <div>
              <div class="item-title">${esc(i.name)}</div>
              <div class="muted">₹${esc(i.unitPriceInr)} × ${esc(i.quantity)}</div>
            </div>
            <div class="row-gap">
              <button class="btn btn-qty" data-action="qty" data-dish-id="${esc(i.dishId)}" data-qty="${Math.max(0, i.quantity - 1)}" ${busy ? 'disabled' : ''}>−</button>
              <span class="mono">${esc(i.quantity)}</span>
              <button class="btn btn-qty" data-action="qty" data-dish-id="${esc(i.dishId)}" data-qty="${i.quantity + 1}" ${busy ? 'disabled' : ''}>+</button>
            </div>
          </div>`,
          )
          .join('')}
      </div>`,
    )
    .join('');

  return `
    <div class="section-head">
      <div>
        <div class="eyebrow">TWIGGY GENIE LIVE CART</div>
        <div class="title">${cart.itemCount > 0 ? `${cart.itemCount} item(s) · ₹${cart.totalInr}` : 'Your cart is empty'}</div>
      </div>
      <button class="btn btn-ghost" data-action="discover" ${busy ? 'disabled' : ''}>Find Dishes</button>
    </div>
    ${
      groups.length === 0
        ? `<div class="empty">Ask Antigravity to search dishes, or click <strong>Find Dishes</strong> above.</div>`
        : `
      <div class="stack">${groupHtml}</div>
      <div class="summary-bar">
        <div>
          <div class="muted">Delivering to ${esc(cart.deliveryAddress)}</div>
          <div class="total-line">Total: ₹${esc(cart.totalInr)} · ETA ${esc(cart.overallEtaMinutes)}m</div>
        </div>
        <button class="btn btn-accent" data-action="preview" ${busy ? 'disabled' : ''}>Preview Order</button>
      </div>`
    }`;
}

function renderPreview(preview: any): string {
  const cart = preview.cart ?? {};
  const isHV = Boolean(preview.requiresHighValueReconfirmation || preview.stage === 'AWAITING_HIGH_VALUE_ACK');
  return `
    <div class="section-head">
      <div>
        <div class="eyebrow">${isHV ? 'HIGH-VALUE (>₹2,000) STEP-UP REQUIRED' : 'ORDER PREVIEW READY'}</div>
        <div class="title">Total ₹${esc(cart.totalInr)} · ETA ${esc(cart.overallEtaMinutes)} min</div>
      </div>
      <span class="pill pill-sage">Guardrails Verified</span>
    </div>
    <div class="card">
      <div class="muted">Locked Profile Address</div>
      <div class="item-title" style="margin-top:2px;">${esc(preview.deliveryAddress)}</div>
      <div class="muted" style="margin-top:8px;">Confirmation Token: <span class="mono">${esc(preview.confirmationId)}</span></div>
      <div style="margin-top:12px;">
        ${
          isHV
            ? `<button class="btn btn-accent btn-full" data-action="ack_hv" data-conf="${esc(preview.confirmationId)}" ${busy ? 'disabled' : ''}>Acknowledge High-Value Total (₹${esc(cart.totalInr)})</button>`
            : `<button class="btn btn-sage btn-full" data-action="place" data-conf="${esc(preview.confirmationId)}" ${busy ? 'disabled' : ''}>Confirm &amp; Place Order (₹${esc(cart.totalInr)})</button>`
        }
      </div>
    </div>`;
}

function renderOrder(order: any): string {
  const id = order.orderId ?? order.id;
  const status = order.status ?? 'PLACED';
  const stages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
  const currentIdx = stages.indexOf(status);
  const canCancel = status === 'PLACED' || status === 'ACCEPTED';

  return `
    <div class="section-head">
      <div>
        <div class="eyebrow">LIVE ORDER TRACKER</div>
        <div class="title">${esc(id)} · ${esc(status.replace(/_/g, ' '))}</div>
      </div>
      <span class="price">₹${esc(order.totalInr)}</span>
    </div>
    <div class="card">
      ${
        status === 'CANCELLED'
          ? `<div class="banner banner-err">Order was cancelled within the 120s window.</div>`
          : `<div class="stages">
              ${stages
                .map(
                  (s, i) => `
                <div class="stage ${i <= currentIdx ? 'stage-done' : ''}">
                  <div class="stage-dot">${i <= currentIdx ? '✓' : i + 1}</div>
                  <span>${s.replace(/_/g, ' ').toLowerCase()}</span>
                </div>`,
                )
                .join('')}
            </div>`
      }
      <div class="muted" style="margin-top:10px;">Delivering to ${esc(order.deliveryAddress)}</div>
      <div class="row-gap" style="margin-top:12px;">
        <button class="btn btn-ghost" data-action="track" data-order-id="${esc(id)}" ${busy ? 'disabled' : ''}>Refresh Status</button>
        ${
          canCancel
            ? `<button class="btn btn-danger" data-action="cancel" data-order-id="${esc(id)}" ${busy ? 'disabled' : ''}>Cancel Order</button>`
            : ''
        }
      </div>
    </div>`;
}

function render() {
  let body = `<div class="empty">Connecting to Twiggy Genie MCP...</div>`;

  if (lastData) {
    if (Array.isArray(lastData.dishes)) {
      body = renderDishes(lastData);
    } else if (lastData.confirmationId && lastData.cart) {
      body = renderPreview(lastData);
    } else if (lastData.orderId || (lastData.id && lastData.status)) {
      body = renderOrder(lastData);
    } else if (lastData.cartId || Array.isArray(lastData.restaurants)) {
      body = renderCart(lastData);
    } else if (lastData.message) {
      body = `<div class="card">${esc(lastData.message)}</div>`;
    }
  }

  root.innerHTML = `
    <div class="shell">
      ${statusMessage ? `<div class="banner ${statusError ? 'banner-err' : 'banner-ok'}">${esc(statusMessage)}</div>` : ''}
      ${body}
    </div>`;
}

root.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement)?.closest('button[data-action]') as HTMLButtonElement | null;
  if (!btn) return;
  const action = btn.dataset.action;
  if (action === 'add' && btn.dataset.dishId) {
    void runTool('add_to_cart', { dish_id: btn.dataset.dishId, quantity: 1 });
  } else if (action === 'qty' && btn.dataset.dishId) {
    void runTool('update_cart_item', {
      dish_id: btn.dataset.dishId,
      quantity: Number(btn.dataset.qty ?? 0),
    });
  } else if (action === 'view_cart') {
    void runTool('view_cart', {});
  } else if (action === 'discover') {
    void runTool('search_dishes', { sort_by: 'rating', limit: 6 });
  } else if (action === 'preview') {
    void runTool('preview_order', {});
  } else if (action === 'ack_hv' && btn.dataset.conf) {
    void runTool('preview_order', { acknowledge_high_value_confirmation_id: btn.dataset.conf });
  } else if (action === 'place' && btn.dataset.conf) {
    void runTool('place_order', { confirmation_id: btn.dataset.conf });
  } else if (action === 'track' && btn.dataset.orderId) {
    void runTool('track_order', { order_id: btn.dataset.orderId });
  } else if (action === 'cancel' && btn.dataset.orderId) {
    void runTool('cancel_order', { order_id: btn.dataset.orderId, reason: 'Cancelled from MCP App' });
  }
});

// Register ALL lifecycle handlers BEFORE connect() per SEP-1865 / mcp-app-development
app.ontoolinput = () => {
  if (!lastData) {
    root.innerHTML = `<div class="shell"><div class="empty">Loading verified kitchen data...</div></div>`;
  }
};

app.ontoolresult = (result) => {
  const payload = extractResultPayload(result);
  if (payload) {
    lastData = payload;
    statusMessage = '';
    statusError = false;
  }
  render();
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  render();
}

void init();
