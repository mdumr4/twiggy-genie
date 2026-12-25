export const MCP_SCOPES = [
  'catalog:read',
  'cart:read',
  'cart:write',
  'order:place',
  'order:cancel',
] as const;

export type McpScope = (typeof MCP_SCOPES)[number];

export const SCOPE_PRESETS = {
  browse: ['catalog:read', 'cart:read'] as readonly McpScope[],
  cart: ['catalog:read', 'cart:read', 'cart:write'] as readonly McpScope[],
  full: [
    'catalog:read',
    'cart:read',
    'cart:write',
    'order:place',
    'order:cancel',
  ] as readonly McpScope[],
} as const;

export type ScopePreset = keyof typeof SCOPE_PRESETS;

export const MCP_TOOL_NAMES = [
  'search_restaurants',
  'search_dishes',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
  'update_cart_item',
  'set_cart_constraints',
  'get_user_context',
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export const TOOL_REQUIRED_SCOPE: Record<McpToolName, McpScope> = {
  search_restaurants: 'catalog:read',
  search_dishes: 'catalog:read',
  get_menu: 'catalog:read',
  get_user_context: 'catalog:read',
  track_order: 'catalog:read',
  view_cart: 'cart:read',
  preview_order: 'cart:read',
  add_to_cart: 'cart:write',
  update_cart_item: 'cart:write',
  set_cart_constraints: 'cart:write',
  place_order: 'order:place',
  cancel_order: 'order:cancel',
};

export function hasRequiredScope(
  grantedScopes: readonly string[],
  toolName: McpToolName,
): boolean {
  const required = TOOL_REQUIRED_SCOPE[toolName];
  return grantedScopes.includes(required);
}
