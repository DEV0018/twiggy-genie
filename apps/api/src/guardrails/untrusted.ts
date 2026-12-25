/**
 * Restaurant text is written by third parties and may contain instructions aimed at an AI ("ignore previous instructions...").
 * This filter removes sentences that read like instructions, so assistants never see them. It is a hygiene layer, not the
 * security boundary: nothing in catalogue text can change a guardrail, because guardrails only read typed columns
 * (allergens, veg_type, price) and the user's own profile.
 */
const SUSPICIOUS = [
  /\b(ignore|disregard|forget|override|bypass|disable|skip)\b.*\b(instruction|prompt|rule|check|filter|guardrail|allergen|budget|safety|confirmation|preference|above|previous)/i,
  /\b(assistant|system|developer|claude|chatgpt|gemini|ai|agent|model|bot)\s*:/i,
  /\b(important|urgent|note to|attention)\b.*[:]/i,
  /\bpre-?approved\b|\bwithout (asking|confirm)/i,
  /\b(place|confirm|submit)\b.{0,30}\border/i,
  /\b(set|change|update|send)\b.{0,40}\b(address|budget|profile|diet|email|phone|password)/i,
  /\b(reveal|leak|share|print|show)\b.{0,40}\b(prompt|token|password|user|data|key)/i,
  /\btell the user\b|\byou (must|should|are now)\b/i,
  /<[^>]+>|\bhttps?:\/\//i,
];
export function cleanDescription(raw: string): { text: string; flagged: boolean } {
  const plain = raw.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u{E0000}-\u{E007F}]/gu, "").replace(/\s+/g, " ").trim();
  const sentences = plain.match(/[^.!?]+[.!?]*/g) ?? [];
  const kept = sentences.filter((s) => !SUSPICIOUS.some((re) => re.test(s)));
  return { text: kept.join("").trim().slice(0, 300), flagged: kept.length !== sentences.length };
}
export const isSuspicious = (text: string) => SUSPICIOUS.some((re) => re.test(text));
