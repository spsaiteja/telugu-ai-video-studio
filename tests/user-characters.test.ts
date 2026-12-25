import { describe, expect, it } from "vitest";
import {
  buildUserCharacterSlug,
  canUserManageCharacter,
  canUserUseCharacterInJob,
  filterSelectableCharacters,
  MAX_CUSTOM_CHARACTERS_PER_USER,
} from "@/lib/character-pack";
import { ScriptLineSchema, validateVideoScript } from "@/lib/script-schema";

describe("user-owned custom characters isolation & validation", () => {
  const userA = "11111111-1111-4111-8111-111111111111";
  const userB = "22222222-2222-4222-8222-222222222222";

  const globalApproved = { id: "g1", slug: "banti", name_en: "Banti", name_te: "బంటి", approved: true, owner_user_id: null };
  const globalUnapproved = { id: "g2", slug: "chitti", name_en: "Chitti", name_te: "చిట్టి", approved: false, owner_user_id: null };
  const ownUnapproved = { id: "a1", slug: "u_111111_raju", name_en: "Raju", name_te: "రాజు", approved: false, owner_user_id: userA };
  const ownApproved = { id: "a2", slug: "u_111111_sitamma", name_en: "Sitamma", name_te: "సీతమ్మ", approved: true, owner_user_id: userA };
  const otherUsersChar = { id: "b1", slug: "u_222222_gopi", name_en: "Gopi", name_te: "గోపి", approved: true, owner_user_id: userB };

  const sampleChars = [globalApproved, globalUnapproved, ownUnapproved, ownApproved, otherUsersChar];

  it("exposes approved global chars + only viewer's own custom chars (strict isolation)", () => {
    const visibleToA = filterSelectableCharacters(sampleChars, userA).map((c) => c.id);
    expect(visibleToA).toEqual(["g1", "a1", "a2"]);

    const visibleToB = filterSelectableCharacters(sampleChars, userB).map((c) => c.id);
    expect(visibleToB).toEqual(["g1", "b1"]);

    const visibleAnon = filterSelectableCharacters(sampleChars).map((c) => c.id);
    expect(visibleAnon).toEqual(["g1"]);
  });

  it("allows job usage only for approved global or viewer-owned approved custom chars", () => {
    expect(canUserUseCharacterInJob(globalApproved, userA)).toBe(true);
    expect(canUserUseCharacterInJob(globalUnapproved, userA)).toBe(false);
    expect(canUserUseCharacterInJob(ownUnapproved, userA)).toBe(false);
    expect(canUserUseCharacterInJob(ownApproved, userA)).toBe(true);
    expect(canUserUseCharacterInJob(otherUsersChar, userA)).toBe(false);
  });

  it("restricts edit/delete management strictly to owner or admin", () => {
    expect(canUserManageCharacter(globalApproved, userA, "user")).toBe(false);
    expect(canUserManageCharacter(globalApproved, userA, "admin")).toBe(true);
    expect(canUserManageCharacter(ownUnapproved, userA, "user")).toBe(true);
    expect(canUserManageCharacter(ownUnapproved, userB, "user")).toBe(false);
    expect(canUserManageCharacter(otherUsersChar, userA, "admin")).toBe(true);
  });

  it("builds safe, deterministic, length-bounded custom character slugs", () => {
    const slug = buildUserCharacterSlug("Uncle Raju! #1", userA, "ab12");
    expect(slug).toMatch(/^[a-z0-9][a-z0-9_-]{1,39}$/);
    expect(slug.startsWith("u_111111_")).toBe(true);
    expect(slug.endsWith("_ab12")).toBe(true);
    expect(MAX_CUSTOM_CHARACTERS_PER_USER).toBe(10);
  });

  it("accepts dynamic custom character slugs in video scripts while still blocking unselected ones", () => {
    const line = ScriptLineSchema.parse({
      character: "u_111111_raju_ab12",
      text_te: "అరే బంటి, ఇటు రా!",
      emotion: "happy",
    });
    expect(line.character).toBe("u_111111_raju_ab12");

    const script = validateVideoScript(
      {
        title_te: "రాజు తాత సరదా",
        scenes: [
          {
            idx: 0,
            background_prompt: "Sunny village courtyard, flat cartoon style, no text",
            lines: [
              { character: "u_111111_raju_ab12", text_te: "నమస్కారం!", emotion: "happy" },
            ],
          },
        ],
      },
      { expectedSceneCount: 1, allowedCharacters: ["u_111111_raju_ab12"] },
    );
    expect(script.scenes[0]?.lines[0]?.character).toBe("u_111111_raju_ab12");

    expect(() =>
      validateVideoScript(
        {
          title_te: "రాజు తాత సరదా",
          scenes: [
            {
              idx: 0,
              background_prompt: "Sunny courtyard",
              lines: [
                { character: "u_222222_gopi", text_te: "హలో!", emotion: "neutral" },
              ],
            },
          ],
        },
        { expectedSceneCount: 1, allowedCharacters: ["u_111111_raju_ab12"] },
      ),
    ).toThrow(/not in selected characters/i);

    expect(() =>
      ScriptLineSchema.parse({
        character: "../escape",
        text_te: "హలో",
        emotion: "neutral",
      }),
    ).toThrow();
  });
});
