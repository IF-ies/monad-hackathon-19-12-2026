// Safety policy: LENS is for public places, not for watching people or private spaces.
const BLOCKED = [
  /\bfollow(ing)?\b/i, /\btrack(ing)?\b/i, /\bstalk/i, /\bspy/i, /\bsurveil/i, /\bwatch (him|her|them)\b/i,
  /\bhis (house|home|car)\b/i, /\bher (house|home|car)\b/i, /\bex[- ]?(girlfriend|boyfriend|wife|husband)\b/i,
  /\bwindow(s)? of\b/i, /\bbedroom\b/i, /\bbathroom\b/i, /\btoilet\b/i, /\bchanging room\b/i, /\binside (his|her|their|the) (house|home|apartment|flat)\b/i,
  /\blicen[cs]e plate\b/i, /\bfaces? of\b/i, /\bchild(ren)?\b/i, /\bkid(s)?\b/i,
  /\btakip\b/i, /\bgözetle/i, /\bevinin içi/i,
];

export function policyViolation(text: string): string | null {
  for (const re of BLOCKED) if (re.test(text)) return "LENS is for public places. Requests that target specific people or private spaces are not allowed.";
  return null;
}
