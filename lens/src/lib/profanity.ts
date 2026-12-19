// Masks common Turkish and English profanity in live chat (letters → *).
// Matching runs on a normalized copy that defeats the usual bypasses — zero-width/invisible chars,
// full-width and look-alike (Cyrillic/Greek) letters, leetspeak inside words (s1kt1r, $hit),
// s p a c e d letters and stretched letters (siiiktir) — while an index map points every
// normalized char back to the original text, so only the offending span is masked.
// Turkish letters are never folded (ö→o, ş→s, ı→i would turn "got", "sık", "şık" into false hits).
const L = "\\p{L}";
const I = "[iı]"; // typing uppercase in Turkish locale turns I into ı (SIKTIR → sıktır)
const WORDS = [
  // Turkish: exact short forms (to avoid hitting innocent words like "götürmek", "sikke")
  "amk", "aq", "amq", "mk", "sg", "oç", "oc", `p${I}ç${L}*`, "göt", "götü", "götün", "götüne", "götten", "götveren", "sik", "sikik", "sikim",
  "yarak", "amcık", "amcik", "amına", "amina", "amını", "amini",
  // Turkish: stems
  `s${I}kt${I}r${L}*`, `sikey${L}*`, `siker${L}*`, `sikiş${L}*`, `sikis${L}*`, `sokay${L}*`, `orospu${L}*`, `orosbu${L}*`, `yarrak${L}*`, `${I}bne${L}*`,
  `pezeven${L}*`, `kahpe${L}*`, `şerefsiz${L}*`, `serefsiz${L}*`, `gavat${L}*`, `puşt${L}*`, `pust${L}*`, `kaltak${L}*`, `yavşak${L}*`, `yavsak${L}*`, `dalyarr?ak${L}*`, `anan${L}*sik${L}*`,
  // English
  `fuck${L}*`, `motherf${L}*`, `shit${L}*`, `bitch${L}*`, `cunt${L}*`, `asshole${L}*`, `whore${L}*`, `slut${L}*`, `bastard${L}*`, "dick", "dicks", "cock", "cocks", "fag", "fags", `faggot${L}*`, `nigg${L}*`,
];
const RE = new RegExp(`(?<!${L})(?:${WORDS.join("|")})(?!${L})`, "gu");

const INVISIBLE = /^[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff]$/u;
const MARK = /^\p{M}$/u;
const LETTER = /^\p{L}$/u;
const SEP = /^[\s.\-_*·•,/\\'"+~^:;]$/u;
// Look-alikes that are not Turkish letters (Cyrillic, Greek, IPA).
const HOMO: Record<string, string> = {
  а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", к: "k", м: "m", т: "t", н: "h", в: "b", і: "i", ї: "i", ј: "j", ѕ: "s", ԁ: "d", ԛ: "q", ɡ: "g",
  α: "a", ο: "o", ι: "i", κ: "k", ν: "v", τ: "t", ρ: "p", υ: "u", ϲ: "c",
};
// Leetspeak. Digits only count when sandwiched between letters (so "5G", "100 mk" are left alone).
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "!": "i", "|": "i", "@": "a", $: "s" };
const LEET_EDGE = new Set(["@", "$"]); // these also count at a word edge ($hit, @mk)

type Ch = { c: string; start: number; end: number };

function normalize(text: string): Ch[] {
  // 1) clusters (base + combining marks) → NFKC + Turkish lowercase + look-alikes; invisibles dropped.
  const cps: { c: string; i: number }[] = [];
  for (let i = 0; i < text.length; ) {
    const c = String.fromCodePoint(text.codePointAt(i)!);
    cps.push({ c, i });
    i += c.length;
  }
  let out: Ch[] = [];
  for (let k = 0; k < cps.length; k++) {
    const { c, i } = cps[k];
    if (INVISIBLE.test(c)) continue;
    let cluster = c;
    while (k + 1 < cps.length && MARK.test(cps[k + 1].c)) cluster += cps[++k].c;
    const end = cps[k].i + cps[k].c.length;
    const n = [...cluster.normalize("NFKC").toLocaleLowerCase("tr")].filter((x, j) => j === 0 || !MARK.test(x)); // accents that don't compose: keep the base
    for (const x of n) out.push({ c: HOMO[x] ?? x, start: i, end });
  }
  // 2) leetspeak inside words.
  const isL = (arr: Ch[], k: number) => k >= 0 && k < arr.length && LETTER.test(arr[k].c);
  const src = out;
  out = src.map((ch, k) => {
    const to = LEET[ch.c];
    if (!to) return ch;
    const ok = LEET_EDGE.has(ch.c) ? isL(src, k - 1) || isL(src, k + 1) : isL(src, k - 1) && isL(src, k + 1);
    return ok ? { ...ch, c: to } : ch;
  });
  // 3) s p a c e d letters: a run of ≥3 isolated single letters, 1–2 separators apart, becomes one word.
  const single = (k: number) => isL(out, k) && !isL(out, k - 1) && !isL(out, k + 1);
  const drop = new Set<number>();
  for (let k = 0; k < out.length; k++) {
    if (!single(k)) continue;
    const run = [k];
    let j = k;
    for (;;) {
      let s = j + 1;
      while (s < out.length && s - j <= 2 && SEP.test(out[s].c)) s++;
      if (s === j + 1 || !single(s)) break;
      run.push(s);
      j = s;
    }
    if (run.length >= 3) for (let r = 0; r < run.length - 1; r++) for (let s = run[r] + 1; s < run[r + 1]; s++) drop.add(s);
    k = j;
  }
  out = out.filter((_, k) => !drop.has(k));
  // 4) stretched letters: 3+ identical letters in a row count as one (double letters stay: "yarrak").
  const res: Ch[] = [];
  for (let k = 0; k < out.length; k++) {
    const ch = out[k];
    let j = k;
    while (j + 1 < out.length && out[j + 1].c === ch.c && LETTER.test(ch.c)) j++;
    if (j - k >= 2) { res.push({ c: ch.c, start: ch.start, end: out[j].end }); k = j; }
    else res.push(ch);
  }
  return res;
}

export function maskProfanity(text: string): string {
  if (!text) return text;
  const norm = normalize(text);
  const s = norm.map((x) => x.c).join("");
  const unitToCh: number[] = [];
  norm.forEach((x, k) => { for (let u = 0; u < x.c.length; u++) unitToCh.push(k); });
  let out = "";
  let last = 0;
  for (const m of s.matchAll(RE)) {
    if (!m[0]) continue;
    const a = norm[unitToCh[m.index!]].start;
    const b = norm[unitToCh[m.index! + m[0].length - 1]].end;
    if (a < last) continue;
    out += text.slice(last, a) + [...text.slice(a, b)].map((c) => (/\s/.test(c) ? c : "*")).join("");
    last = b;
  }
  return last ? out + text.slice(last) : text;
}
