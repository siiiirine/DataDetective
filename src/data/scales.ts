/** Answer scales whose order is common knowledge, weakest answer first. Spellings of one step share an entry. */
const scales: string[][] = [
  ['strongly disagree|totally disagree|completely disagree|fully disagree', 'disagree|mostly disagree', 'somewhat disagree|slightly disagree|rather disagree|tend to disagree|partly disagree', 'neutral|neither agree nor disagree|neither|undecided|unsure|not sure|no opinion', 'somewhat agree|slightly agree|rather agree|tend to agree|partly agree', 'agree|mostly agree', 'strongly agree|totally agree|completely agree|fully agree'],
  ['pas du tout d accord|pas d accord du tout|totalement en desaccord|fortement en desaccord', 'pas d accord|en desaccord', 'plutot pas d accord|plutot en desaccord', 'neutre|ni d accord ni en desaccord|ni en accord ni en desaccord|sans opinion|indecis', 'plutot d accord', 'd accord', 'tout a fait d accord|totalement d accord|fortement d accord'],
  ['لا اوافق بشده|غير موافق بشده|لا اوافق اطلاقا', 'لا اوافق|غير موافق', 'محايد|لا ادري', 'اوافق|موافق', 'اوافق بشده|موافق بشده|موافق تماما'],
  ['very dissatisfied|very unsatisfied|extremely dissatisfied', 'dissatisfied|unsatisfied', 'somewhat dissatisfied|slightly dissatisfied', 'neutral|neither satisfied nor dissatisfied|neither', 'somewhat satisfied|slightly satisfied', 'satisfied', 'very satisfied|extremely satisfied'],
  ['tres insatisfait|tres insatisfaite|pas du tout satisfait', 'insatisfait|insatisfaite|pas satisfait', 'plutot insatisfait', 'neutre|ni satisfait ni insatisfait', 'plutot satisfait', 'satisfait|satisfaite', 'tres satisfait|tres satisfaite'],
  ['never', 'almost never', 'rarely|seldom', 'occasionally', 'sometimes', 'often|frequently', 'usually|very often|most of the time', 'almost always', 'always|all the time'],
  ['jamais', 'presque jamais', 'rarement', 'occasionnellement', 'parfois|quelquefois|de temps en temps', 'souvent', 'tres souvent', 'presque toujours', 'toujours'],
  ['ابدا|مطلقا', 'نادرا', 'احيانا', 'غالبا', 'دائما'],
  ['very poor|very bad|terrible|awful', 'poor|bad', 'fair|average|acceptable|ok|okay', 'good', 'very good', 'excellent|outstanding'],
  ['tres mauvais|tres mauvaise', 'mauvais|mauvaise', 'moyen|moyenne|passable', 'assez bien|assez bon', 'bon|bonne|bien', 'tres bon|tres bonne|tres bien', 'excellent|excellente'],
  ['ضعيف جدا|سيء جدا', 'ضعيف|سيء', 'متوسط|مقبول', 'جيد', 'جيد جدا', 'ممتاز'],
  ['none', 'very low', 'low', 'medium|moderate|average|normal', 'high', 'very high', 'extreme'],
  ['tres faible|tres bas', 'faible|bas', 'moyen|modere|normal', 'eleve|fort|haut', 'tres eleve|tres fort|tres haut'],
  ['منخفض جدا', 'منخفض', 'متوسط', 'مرتفع|عالي', 'مرتفع جدا|عالي جدا'],
  ['none', 'mild', 'moderate', 'severe', 'very severe|critical'],
  ['not at all', 'a little|slightly|a bit', 'somewhat|moderately', 'quite a bit|quite a lot', 'very|very much|a lot', 'extremely|completely'],
  ['pas du tout', 'un peu', 'moyennement', 'beaucoup', 'enormement|extremement'],
  ['not important|not important at all|unimportant', 'slightly important', 'moderately important|somewhat important', 'important', 'very important', 'extremely important'],
  ['very unlikely|extremely unlikely', 'unlikely', 'neutral|neither likely nor unlikely', 'likely', 'very likely|extremely likely'],
  ['very difficult|very hard', 'difficult|hard', 'neutral|neither easy nor difficult|medium', 'easy', 'very easy'],
  ['xxs', 'xs|extra small', 's|small', 'm|medium', 'l|large', 'xl|extra large', 'xxl', 'xxxl'],
  ['beginner|novice', 'elementary', 'intermediate', 'upper intermediate', 'advanced', 'expert|fluent'],
];
const order = scales.map((scale) => new Map(scale.flatMap((step, rank) => step.split('|').map((text) => [text, rank] as const))));

/** Case, accents, punctuation and Arabic spelling variants do not change which answer is meant. */
const plain = (text: string) =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The lower end of texts such as "18-24", "25 to 34", "under 18", "65+" and "more than 40 hours". */
function rangeStart(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/(?<=\d)[ ,](?=\d{3}(?:\D|$))/g, '');
  const unit = String.raw`\s*(?:%|[$€£]|years?(?: old)?|yrs?|ans|سنه|سنة|h|hours?|heures?|days?|jours?|times?|fois|da|dzd|kg|km|minutes?|min)?`;
  const between = new RegExp(String.raw`^(?:from |de |between |entre )?[$€£]?(\d+(?:\.\d+)?)${unit}\s*(?:-|–|—|to|à|a|et|and)\s*[$€£]?(\d+(?:\.\d+)?)${unit}$`).exec(t);
  if (between) return Number(between[1]) <= Number(between[2]) ? Number(between[1]) : null;
  const below = new RegExp(String.raw`^(?:under|below|less than|up to|<=?|moins de|jusqu'à|اقل من|أقل من)\s*[$€£]?(\d+(?:\.\d+)?)${unit}$`).exec(t);
  if (below) return Number(below[1]) - 1e-6 - 1e9;
  const above = new RegExp(String.raw`^(?:(?:over|above|more than|at least|>=?|plus de|اكثر من|أكثر من)\s*[$€£]?(\d+(?:\.\d+)?)${unit}|[$€£]?(\d+(?:\.\d+)?)${unit}\s*(?:\+|or more|and over|and above|or older|et plus|ou plus))$`).exec(t);
  return above ? Number(above[1] ?? above[2]) : null;
}

/** The labels in their natural order when they all belong to one known scale or are ranges of numbers, and null otherwise. */
export function findOrder(labels: readonly string[]): string[] | null {
  if (labels.length < 3 || labels.length > 20) return null;
  const sorted = (rank: (label: string) => number | null | undefined): string[] | null => {
    const ranks = labels.map(rank);
    if (ranks.some((r) => r === null || r === undefined) || new Set(ranks).size < labels.length) return null;
    return labels.map((label, i) => ({ label, rank: ranks[i]! })).sort((a, b) => a.rank - b.rank).map((l) => l.label);
  };
  const keys = new Map(labels.map((label) => [label, plain(label)]));
  for (const known of order) {
    const found = sorted((label) => known.get(keys.get(label)!));
    if (found) return found;
  }
  return sorted(rangeStart);
}
