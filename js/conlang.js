const UPPER_TOKEN = {
  a: "A", b: "B", ç: "Ç", d: "D", e: "E",
  f: "F", g: "G", h: "H", i: "I", j: "J",
  k: "K", l: "L", m: "M", n: "N", o: "O",
  p: "P", r: "R", s: "S", ş: "Ş", t: "T",
  u: "U", v: "V", w: "W", y: "Y", z: "Z",
  ā: "Ā", ē: "Ē", ī: "Ī", ō: "Ō", ū: "Ū"
};

function weightedPick(rng, entries) {
  let total = 0;
  for (let i = 0; i < entries.length; i++) total += entries[i].weight;
  let roll = rng.next() * total;
  for (let i = 0; i < entries.length; i++) {
    roll -= entries[i].weight;
    if (roll <= 0) return entries[i];
  }
  return entries[entries.length - 1];
}

function capitalizeTokens(tokens) {
  if (tokens.length === 0) return "";
  const head = UPPER_TOKEN[tokens[0]] ?? tokens[0];
  return head + tokens.slice(1).join("");
}

export function createConlang(langConfig, rng) {
  const forbidden = new Set(langConfig.forbiddenClusters);
  const used = new Set();

  function hasForbiddenBoundary(leftToken, rightToken) {
    return forbidden.has(leftToken + rightToken);
  }

  function buildSyllable() {
    const pattern = weightedPick(rng, langConfig.templates).pattern;
    const tokens = [];
    for (let i = 0; i < pattern.length; i++) {
      if (pattern[i] === "C") {
        tokens.push(rng.pick(langConfig.consonants));
      } else {
        const useLong = rng.next() < langConfig.longVowelWeight;
        tokens.push(rng.pick(useLong ? langConfig.longVowels : langConfig.shortVowels));
      }
    }
    return tokens;
  }

  function buildPart() {
    for (let attempt = 0; attempt < 96; attempt++) {
      const count = weightedPick(rng, langConfig.syllableWeights).count;
      const tokens = [];
      let valid = true;
      for (let s = 0; s < count; s++) {
        const syl = buildSyllable();
        if (tokens.length > 0 && hasForbiddenBoundary(tokens[tokens.length - 1], syl[0])) {
          valid = false;
          break;
        }
        for (let k = 0; k < syl.length; k++) tokens.push(syl[k]);
      }
      if (valid) return tokens;
    }
    return ["t", "ā", "l"];
  }

  function buildCompound(joiner) {
    for (let attempt = 0; attempt < 160; attempt++) {
      const first = buildPart();
      const second = buildPart();
      if (hasForbiddenBoundary(first[first.length - 1], second[0])) continue;
      const word = `${capitalizeTokens(first)}${joiner}${capitalizeTokens(second)}`;
      if (!used.has(word)) {
        used.add(word);
        return word;
      }
    }
    const fallback = `Kā${joiner}Ven${used.size}`;
    used.add(fallback);
    return fallback;
  }

  function nextPlaceName() {
    return buildCompound(langConfig.placeJoiner);
  }

  function nextSaintName() {
    return buildCompound(langConfig.saintJoiner);
  }

  function nextReligionNames() {
    for (let attempt = 0; attempt < 160; attempt++) {
      const root = capitalizeTokens(buildPart());
      const religionName = `${root}${langConfig.religionSuffix}`;
      const adherentName = `${root}${langConfig.adherentSuffix}`;
      if (!used.has(religionName) && !used.has(adherentName)) {
        used.add(religionName);
        used.add(adherentName);
        return { religionName, adherentName };
      }
    }
    const tag = `Şor${used.size}`;
    const religionName = `${tag}${langConfig.religionSuffix}`;
    const adherentName = `${tag}${langConfig.adherentSuffix}`;
    used.add(religionName);
    used.add(adherentName);
    return { religionName, adherentName };
  }

  return { nextPlaceName, nextSaintName, nextReligionNames };
}
