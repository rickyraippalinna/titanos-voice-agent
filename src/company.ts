/** Fictional company. Nothing here dispatches a real plumber. */
export const COMPANY = {
  name: "Rörkompaniet Demo AB",
  timeZone: "Europe/Stockholm",
} as const;

/**
 * Placeholder booking link. example.com is reserved for documentation, so the
 * default SMS never points at a real calendar. Set CALCOM_BOOKING_URL to replace it.
 */
export const EXAMPLE_BOOKING_URL = "https://example.com/rorkompaniet-demo/book";
