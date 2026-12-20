import enMessages from "@/messages/en.json";
import teMessages from "@/messages/te.json";

export type Locale = "te" | "en";
export type Messages = typeof teMessages;

const DICTIONARIES: Record<Locale, Messages> = {
  te: teMessages,
  en: enMessages,
};

export function getMessages(locale: Locale = "te"): Messages {
  return DICTIONARIES[locale];
}
