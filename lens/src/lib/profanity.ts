// Masks common Turkish and English profanity in live chat (letters → *). Matching is done on a
// Turkish-locale lowercase copy (İ→i, I→ı keeps length), so indices map 1:1 back to the original text.
const L = "\\p{L}";
const WORDS = [
  // Turkish: exact short forms (to avoid hitting innocent words like "götürmek", "sikke")
  "amk", "aq", "amq", "mk", "sg", "oç", "oc", `piç${L}*`, "pic", "göt", "götü", "götün", "götüne", "götten", "götveren", "sik", "sikik", "sikim",
  "yarak", "amcık", "amcik", "amına", "amina", "amını", "amini",
  // Turkish: stems
  `siktir${L}*`, `sikey${L}*`, `siker${L}*`, `sikiş${L}*`, `sikis${L}*`, `sokay${L}*`, `orospu${L}*`, `orosbu${L}*`, `yarrak${L}*`, `ibne${L}*`,
  `pezeven${L}*`, `kahpe${L}*`, `şerefsiz${L}*`, `serefsiz${L}*`, `gavat${L}*`, `puşt${L}*`, `pust${L}*`, `kaltak${L}*`, `yavşak${L}*`, `yavsak${L}*`, `dalyarak${L}*`, `ananı${L}*`, `anan${L}*sik${L}*`,
  // English
  `fuck${L}*`, `motherf${L}*`, `shit${L}*`, `bitch${L}*`, `cunt${L}*`, `asshole${L}*`, `whore${L}*`, `slut${L}*`, `bastard${L}*`, "dick", "dicks", "cock", "cocks", "fag", `faggot${L}*`, `nigg${L}*`,
];
const RE = new RegExp(`(?<!${L})(?:${WORDS.join("|")})(?!${L})`, "gu");

export function maskProfanity(text: string): string {
  const low = text.toLocaleLowerCase("tr");
  if (low.length !== text.length) return text.replace(RE, (m) => "*".repeat([...m].length)); // rare: length-changing case folds
  let out = "";
  let last = 0;
  for (const m of low.matchAll(RE)) {
    out += text.slice(last, m.index) + "*".repeat(m[0].length);
    last = m.index! + m[0].length;
  }
  return out + text.slice(last);
}
