/**
 * Deterministic Telugu TTS input normalizer.
 *
 * Piper `te_IN` (espeak-ng Telugu phonemizer) pronounces pure Telugu cleanly,
 * but mispronounces embedded Latin words and bare ASCII digits.
 *
 * Use `normalizeTeluguForTts(text)` strictly for the TTS engine input while
 * preserving the original `text_te` for burned-in subtitles if desired.
 */

const ENGLISH_TO_TELUGU_PHONETIC: Record<string, string> = {
  youtube: "యూట్యూబ్",
  happy: "హ్యాపీ",
  phone: "ఫోన్",
  video: "వీడియో",
  videos: "వీడియోలు",
  shorts: "షార్ట్స్",
  camera: "కెమెరా",
  school: "స్కూల్",
  office: "ఆఫీస్",
  house: "హౌస్",
  home: "హోమ్",
  mom: "మామ్",
  dad: "డాడ్",
  hello: "హలో",
  hi: "హాయ్",
  bye: "బై",
  sorry: "సారీ",
  please: "ప్లీజ్",
  ok: "ఓకే",
  okay: "ఓకే",
  super: "సూపర్",
  funny: "ఫన్నీ",
  comedy: "కామెడీ",
  story: "స్టోరీ",
  idea: "ఐడియా",
  coffee: "కాఫీ",
  tea: "టీ",
  cricket: "క్రికెట్",
  keyboard: "కీబోర్డ్",
  mobile: "మొబైల్",
  internet: "ఇంటర్నెట్",
  wifi: "వైఫై",
  ai: "ఏఐ",
};

const DIGIT_WORDS_TE: Record<string, string> = {
  "0": "సున్నా",
  "1": "ఒకటి",
  "2": "రెండు",
  "3": "మూడు",
  "4": "నాలుగు",
  "5": "ఐదు",
  "6": "ఆరు",
  "7": "ఏడు",
  "8": "ఎనిమిది",
  "9": "తొమ్మిది",
  "10": "పది",
  "11": "పదకొండు",
  "12": "పన్నెండు",
  "13": "పదమూడు",
  "14": "పద్నాలుగు",
  "15": "పదిహేను",
  "16": "పదహారు",
  "17": "పదిహేడు",
  "18": "పద్దెనిమిది",
  "19": "పందొమ్మిది",
  "20": "ఇరవై",
  "30": "ముప్పై",
  "40": "నలభై",
  "50": "యాభై",
  "60": "అరవై",
  "70": "డెబ్బై",
  "80": "ఎనభై",
  "90": "తొంభై",
  "100": "వంద",
};

const NUMBER_WORDS_SMALL: readonly string[] = [
  "",
  "ఒకటి",
  "రెండు",
  "మూడు",
  "నాలుగు",
  "ఐదు",
  "ఆరు",
  "ఏడు",
  "ఎనిమిది",
  "తొమ్మిది",
];

const TENS_PREFIX_TE: Record<number, string> = {
  2: "ఇరవై",
  3: "ముప్పై",
  4: "నలభై",
  5: "యాభై",
  6: "అరవై",
  7: "డెబ్బై",
  8: "ఎనభై",
  9: "తొంభై",
};

function convertIntegerToTelugu(numStr: string): string {
  const direct = DIGIT_WORDS_TE[numStr];
  if (direct) return direct;

  const n = Number(numStr);
  if (Number.isInteger(n) && n > 20 && n < 100) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    const tensWord = TENS_PREFIX_TE[tens];
    const onesWord = NUMBER_WORDS_SMALL[ones];
    if (tensWord && onesWord) {
      return `${tensWord} ${onesWord}`;
    }
  }

  return numStr
    .split("")
    .map((d) => DIGIT_WORDS_TE[d] ?? d)
    .join(" ");
}

export function normalizeTeluguForTts(input: string): string {
  let text = input.trim();

  // Strip literal laughter / giggle syllables so TTS never spells out "హాహాహా" aloud
  text = text.replace(/(?:హా|హి|హో|హె){2,}[!?.…\s]*/g, " ");
  text = text.replace(/\b(?:ha(?:ha)+|he(?:he)+|lol)\b[!?.…\s]*/gi, " ");

  // Convert common English words to phonetic Telugu script
  text = text.replace(/\b[A-Za-z]+\b/g, (word) => {
    const mapped = ENGLISH_TO_TELUGU_PHONETIC[word.toLowerCase()];
    return mapped ?? word;
  });

  // Convert standalone integer tokens to spoken Telugu words
  text = text.replace(/\b\d+\b/g, (num) => convertIntegerToTelugu(num));

  return text.replace(/\s+/g, " ").trim();
}
