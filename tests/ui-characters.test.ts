import { describe, expect, it } from "vitest";
import enMessages from "@/messages/en.json";
import teMessages from "@/messages/te.json";

describe("My Characters UI & i18n parity", () => {
  it("maintains full Telugu/English key parity across all messages including myCharacters keys", () => {
    const teKeys = Object.keys(teMessages).sort();
    const enKeys = Object.keys(enMessages).sort();
    expect(teKeys).toEqual(enKeys);
    for (const key of teKeys) {
      const teVal = (teMessages as Record<string, unknown>)[key];
      const enVal = (enMessages as Record<string, unknown>)[key];
      if (typeof teVal === "string") {
        expect(teVal.trim().length).toBeGreaterThan(0);
        expect(String(enVal).trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("includes all required myCharacters UI translation keys", () => {
    const required = [
      "myCharactersTitle",
      "myCharactersDesc",
      "myCharactersCount",
      "myCharactersCreate",
      "myCharactersCancel",
      "myCharactersEmpty",
      "myCharactersLimitReached",
      "myCharactersNewTitle",
      "myCharactersNameEn",
      "myCharactersNameTe",
      "myCharactersCreateBtn",
      "myCharactersCreating",
      "myCharactersRequired",
      "myCharactersVoid",
      "myCharactersApproved",
      "myCharactersPending",
      "myCharactersCustom",
      "myCharactersSprites",
      "myCharactersAddPng",
      "myCharactersDelete",
      "myCharactersDeleteConfirm",
      "myCharactersDeleteBtn",
    ];

    for (const key of required) {
      const enVal = (enMessages as Record<string, unknown>)[key];
      const teVal = (teMessages as Record<string, unknown>)[key];
      expect(enVal).toBeDefined();
      expect(teVal).toBeDefined();
      expect(typeof enVal === "string" ? (enVal as string).trim() : "").not.toBe("");
      expect(typeof teVal === "string" ? (teVal as string).trim() : "").not.toBe("");
    }
  });
});
