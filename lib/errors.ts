/**
 * Canonical user-visible error codes (UI_UX_SPEC.md).
 * Every error shown to the end user must have both Telugu and English copy.
 */
export const ERROR_CODES = [
  "QUOTA_DAILY",
  "QUOTA_MONTHLY_COMPUTE",
  "KILL_SWITCH",
  "STORAGE_CAP",
  "CAP_USER_DAILY",
  "TTS_FAILED",
  "SCRIPT_INVALID",
  "RENDER_FAILED",
  "STALE_JOB",
  "DB_PAUSED",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface LocalizedErrorMessage {
  te: string;
  en: string;
}

export const ERROR_MESSAGES: Record<ErrorCode, LocalizedErrorMessage> = {
  QUOTA_DAILY: {
    te: "ఈ రోజు ఉచిత పరిమితి అయిపోయింది. రేపు ఉదయం 4:00 తర్వాత మళ్లీ ప్రయత్నించండి.",
    en: "Today's free limit is used up. Please try again after 4:00 AM Dubai time.",
  },
  QUOTA_MONTHLY_COMPUTE: {
    te: "ఈ నెల ఉచిత కంప్యూట్ పరిమితి పూర్తయింది. వచ్చే నెల మళ్లీ ప్రయత్నించండి.",
    en: "This month's free compute budget is used up. Please try again next month.",
  },
  KILL_SWITCH: {
    te: "అడ్మిన్ ద్వారా సేవ తాత్కాలికంగా ఆపబడింది.",
    en: "Video generation is temporarily paused by the admin.",
  },
  STORAGE_CAP: {
    te: "స్టోరేజ్ పరిమితి పూర్తయింది. పాత వీడియోలను తొలగించి మళ్లీ ప్రయత్నించండి.",
    en: "Storage limit reached. Please delete old videos and try again.",
  },
  CAP_USER_DAILY: {
    te: "ఈ రోజు మీ వీడియోల పరిమితి పూర్తయింది. రేపు మళ్లీ ప్రయత్నించండి.",
    en: "You have reached your daily video limit. Please try again tomorrow.",
  },
  TTS_FAILED: {
    te: "తెలుగు వాయిస్ తయారీలో సమస్య వచ్చింది. దయచేసి మళ్లీ ప్రయత్నించండి.",
    en: "Could not generate Telugu voice audio. Please try again.",
  },
  SCRIPT_INVALID: {
    te: "కథ స్క్రిప్ట్ తయారీలో సమస్య వచ్చింది. వేరే ఐడియాతో మళ్లీ ప్రయత్నించండి.",
    en: "Could not prepare a valid story script. Please try again with a different idea.",
  },
  RENDER_FAILED: {
    te: "వీడియో తయారీలో సమస్య వచ్చింది. దయచేసి మళ్లీ ప్రయత్నించండి.",
    en: "Something went wrong while creating the video. Please try again.",
  },
  STALE_JOB: {
    te: "ఈ పని మధ్యలో ఆగిపోయింది. కొనసాగించడానికి మళ్లీ ప్రారంభించండి.",
    en: "This job stopped responding. You can resume it from where it paused.",
  },
  DB_PAUSED: {
    te: "డేటాబేస్ నిద్రాణ స్థితిలో ఉంది. అడ్మిన్ దాన్ని తిరిగి ప్రారంభించిన తర్వాత మళ్లీ ప్రయత్నించండి.",
    en: "The database is currently paused due to inactivity. Please try again after the admin resumes it.",
  },
};

export function getErrorMessage(code: ErrorCode): LocalizedErrorMessage {
  return ERROR_MESSAGES[code];
}
