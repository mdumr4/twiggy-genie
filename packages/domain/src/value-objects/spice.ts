/**
 * Empirical spice scale across twiggy_genie_v1 (actual values 0..5):
 * 0 = None / Sweet (430 dishes)
 * 1 = Mild (535 dishes)
 * 2 = Light-Medium (648 dishes)
 * 3 = Medium-Spicy (698 dishes)
 * 4 = Spicy (502 dishes)  <-- Default threshold for "spicy"
 * 5 = Extra Spicy (187 dishes)
 */
export const SPICE_BANDS = {
  NONE: 0,
  MILD: 1,
  LIGHT_MEDIUM: 2,
  MEDIUM_SPICY: 3,
  SPICY: 4,
  EXTRA_SPICY: 5,
} as const;

export const DEFAULT_SPICY_MIN_LEVEL = SPICE_BANDS.SPICY; // 4
export const MEDIUM_SPICY_MIN_LEVEL = SPICE_BANDS.MEDIUM_SPICY; // 3

export function describeSpiceLevel(level: number): string {
  switch (level) {
    case 0:
      return 'No spice';
    case 1:
      return 'Mild';
    case 2:
      return 'Light-medium';
    case 3:
      return 'Medium-spicy';
    case 4:
      return 'Spicy';
    case 5:
      return 'Extra spicy';
    default:
      return level < 0 ? 'No spice' : 'Extra spicy';
  }
}
