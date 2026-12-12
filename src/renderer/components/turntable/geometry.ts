export const SECONDS_PER_TURN = 60 / (100 / 3);
export const TURN = Math.PI * 2;

export interface Point { x: number; y: number }

export interface Deck {
  plinth: { x: number; y: number; width: number; height: number };
  centre: Point;
  platter: number;
  record: number;
  outer: number;
  inner: number;
  label: number;
  pivot: Point;
  arm: number;
}

const WIDE = 2.66;
const HIGH = 2.16;
const CENTRE = { x: 1.1, y: 1.08 };
const PIVOT = { x: 1.25, y: -0.66 };
const ARM = 1.385;
const PARKED = 1.02;

export function fitDeck(x: number, y: number, width: number, height: number): Deck {
  const platter = Math.max(40, Math.min(width / WIDE, height / HIGH));
  const left = x + (width - platter * WIDE) / 2;
  const top = y + (height - platter * HIGH) / 2;
  const centre = { x: left + CENTRE.x * platter, y: top + CENTRE.y * platter };
  const record = platter * 0.965;
  return {
    plinth: { x: left, y: top, width: platter * WIDE, height: platter * HIGH },
    centre,
    platter,
    record,
    outer: record * 0.955,
    inner: record * 0.45,
    label: record * 0.36,
    pivot: { x: centre.x + PIVOT.x * platter, y: centre.y + PIVOT.y * platter },
    arm: ARM * platter,
  };
}

const spindleDistance = (deck: Deck) => Math.hypot(deck.pivot.x - deck.centre.x, deck.pivot.y - deck.centre.y);
const toSpindle = (deck: Deck) => Math.atan2(deck.centre.y - deck.pivot.y, deck.centre.x - deck.pivot.x);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function swingForRadius(deck: Deck, radius: number): number {
  const d = spindleDistance(deck);
  return Math.acos(clamp((d * d + deck.arm * deck.arm - radius * radius) / (2 * d * deck.arm), -1, 1));
}

export function radiusForSwing(deck: Deck, swing: number): number {
  const d = spindleDistance(deck);
  return Math.sqrt(Math.max(0, d * d + deck.arm * deck.arm - 2 * d * deck.arm * Math.cos(swing)));
}

export const radiusAt = (deck: Deck, fraction: number) => deck.outer - clamp(fraction, 0, 1) * (deck.outer - deck.inner);
export const fractionAt = (deck: Deck, radius: number) => clamp((deck.outer - radius) / (deck.outer - deck.inner), 0, 1);

export const parkedSwing = () => PARKED;
export const swingAt = (deck: Deck, fraction: number) => swingForRadius(deck, radiusAt(deck, fraction));

export const armAngle = (deck: Deck, swing: number) => toSpindle(deck) - swing;

export function stylusAt(deck: Deck, swing: number): Point {
  const angle = armAngle(deck, swing);
  return { x: deck.pivot.x + Math.cos(angle) * deck.arm, y: deck.pivot.y + Math.sin(angle) * deck.arm };
}

export function turnBetween(a: number, b: number): number {
  let d = (a - b) % TURN;
  if (d > Math.PI) d -= TURN;
  if (d <= -Math.PI) d += TURN;
  return d;
}

export interface ArmDrag {
  swing: number;
  fraction: number;
  parked: boolean;
}

export const swingToward = (deck: Deck, point: Point) =>
  turnBetween(toSpindle(deck), Math.atan2(point.y - deck.pivot.y, point.x - deck.pivot.x));

export function readSwing(deck: Deck, raw: number): ArmDrag {
  const edge = swingForRadius(deck, deck.outer);
  const swing = clamp(raw, swingForRadius(deck, deck.inner), PARKED);
  const parked = swing > swingForRadius(deck, deck.record * 1.035);
  return { swing, fraction: fractionAt(deck, radiusForSwing(deck, Math.min(swing, edge))), parked };
}
