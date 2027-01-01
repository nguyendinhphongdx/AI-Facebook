/**
 * JSON whose shape another program decides and may change. Code that touches it
 * must cope with anything being absent or different.
 */
// biome-ignore lint/suspicious/noExplicitAny: that is exactly what is known about it
export type Foreign = any;
