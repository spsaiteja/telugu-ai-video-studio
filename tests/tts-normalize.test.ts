import { describe, expect, it } from "vitest";
import { normalizeTeluguForTts } from "@/lib/tts-normalize";

describe("normalizeTeluguForTts", () => {
  it("converts embedded English words and digits in bake-off lines to Telugu script", () => {
    expect(
      normalizeTeluguForTts("మనకు 3 రోజుల్లో 20 నిమిషాల లోపు 2 మంచి కథలు పూర్తి చేయాలి."),
    ).toBe("మనకు మూడు రోజుల్లో ఇరవై నిమిషాల లోపు రెండు మంచి కథలు పూర్తి చేయాలి.");

    expect(
      normalizeTeluguForTts("బంటి తన ఫోన్ లో YouTube వీడియో చూసి చాలా Happy అయ్యాడు!"),
    ).toBe("బంటి తన ఫోన్ లో యూట్యూబ్ వీడియో చూసి చాలా హ్యాపీ అయ్యాడు!");
  });

  it("handles two-digit numbers and collapses whitespace", () => {
    expect(normalizeTeluguForTts("  25   నిమిషాలు  ")).toBe("ఇరవై ఐదు నిమిషాలు");
    expect(normalizeTeluguForTts("100")).toBe("వంద");
  });

  it("preserves pure Telugu sentences unchanged", () => {
    const line = "నమస్కారం బంటి! ఎలా ఉన్నావు?";
    expect(normalizeTeluguForTts(line)).toBe(line);
  });

  it("strips literal laughter words so TTS never reads haha aloud", () => {
    expect(
      normalizeTeluguForTts("హాహాహా! తాత, ఒకసారి అద్దంలో చూడు!"),
    ).toBe("తాత, ఒకసారి అద్దంలో చూడు!");
    expect(normalizeTeluguForTts("హిహిహి చాలా బాగుంది hahaha")).toBe("చాలా బాగుంది");
  });
});
