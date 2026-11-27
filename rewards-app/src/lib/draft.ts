/* The refill on screen that has not been recorded yet, kept in memory only (never stored on the device), so that if
   Rewards locks at 18:30 the closed screen can say exactly what was not saved instead of losing it silently. */
let current: string | null = null;
export const setUnsaved = (summary: string | null) => { current = summary; };
export const unsaved = () => current;
