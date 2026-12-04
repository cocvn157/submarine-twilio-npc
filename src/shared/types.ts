export type BuoyancyState = 'NEGATIVE_JAMMED' | 'POSITIVE_ASCENT' | 'SURFACED' | 'FISSURE_BREACH';

export type CognitionState = 'NOMINAL' | 'ELEVATED_CO2' | 'HYPOXIC_CONFUSION' | 'CLEAR';

export type EndingCode =
  | 'SURFACED_VENT_AVOIDED'
  | 'SURFACED_MYSTERY_UNSOLVED'
  | 'ABYSSAL_LOSS';

export type ClueId = 'CLUE-01' | 'CLUE-02' | 'CLUE-03';

export interface HydrophoneClue {
  id: ClueId;
  title: string;
  channel: string;
  bearingDeg: number;
  summary: string;
  acousticSignature: string;
  discovered: boolean;
  discoveredAtTurn: number | null;
}

export interface SubmarineTelemetry {
  callSid: string;
  vessel: string;
  pilot: string;
  trenchStation: string;
  timestampIso: string;
  turn: number;
  depthMeters: number;
  pressureAtm: number;
  co2Percent: number;
  hullIntegrityPct: number;
  buoyancyState: BuoyancyState;
  cognitionState: CognitionState;
  ascentRateMPerTurn: number;
  ballastReleased: boolean;
  scrubberEngaged: boolean;
  descentHalted: boolean;
  echo7Exposed: boolean;
  trueTetherLocked: boolean;
  pingCount: number;
  lastPingBearingDeg: number | null;
  lastPingSeq: number;
  bargeInCount: number;
  clues: HydrophoneClue[];
  ending: EndingCode | null;
  statusNote: string;
}

export interface TranscriptEntry {
  id: string;
  speaker: 'npc' | 'operator' | 'system';
  text: string;
  timestamp: string;
  interrupted?: boolean;
  dtmfDigit?: string;
  clueUnlocked?: ClueId;
}

export interface RedactionRecord {
  category: 'PHONE' | 'BADGE' | 'EXPEDITION_ID' | 'CALLSIGN' | 'EMAIL';
  placeholder: string;
  count: number;
}

export interface RedactedHandoff {
  schemaVersion: '1.0';
  scenario: 'submarine-1962';
  callSid: string;
  vessel: string;
  pilot: string;
  trenchStation: string;
  completedAt: string;
  ending: EndingCode;
  endingSummary: string;
  finalDepthMeters: number;
  finalPressureAtm: number;
  finalCo2Percent: number;
  hullIntegrityPct: number;
  ballastReleased: boolean;
  scrubberEngaged: boolean;
  bargeInCount: number;
  cluesVerified: number;
  verifiedClueIds: ClueId[];
  echo7Exposed: boolean;
  recoveryDispatchSummary: string;
  redactedContact: {
    tenderPhone: string;
    crewBadge: string;
    expeditionCode: string;
    radioCallsign: string;
    scienceOfficerEmail: string;
  };
  redactionCounts: Record<string, number>;
  redactionHash: string;
  transcriptExcerpt: string[];
}

export interface WireFrame {
  id: string;
  callSid: string;
  direction: 'inbound' | 'outbound' | 'ops';
  timestamp: string;
  payload: Record<string, unknown>;
}

// Twilio ConversationRelay Wire Protocol Types
export interface CrSetupMessage {
  type: 'setup';
  sessionId?: string;
  accountSid?: string;
  parentCallSid?: string | null;
  callSid: string;
  from?: string;
  to?: string;
  direction?: string;
  customParameters?: Record<string, string>;
}

export interface CrPromptMessage {
  type: 'prompt';
  voicePrompt: string;
  lang?: string;
  last?: boolean;
}

export interface CrInterruptMessage {
  type: 'interrupt';
  utteranceUntilInterrupt?: string;
  durationUntilInterruptMs?: number;
}

export interface CrDtmfMessage {
  type: 'dtmf';
  digit: string;
}

export interface CrErrorMessage {
  type: 'error';
  description: string;
}

export type InboundCrMessage =
  | CrSetupMessage
  | CrPromptMessage
  | CrInterruptMessage
  | CrDtmfMessage
  | CrErrorMessage;

export interface OutboundTextToken {
  type: 'text';
  token: string;
  last: boolean;
}

export interface OutboundEndMessage {
  type: 'end';
  handoffData: string;
}

export type OutboundCrMessage = OutboundTextToken | OutboundEndMessage;

export interface EngineActionResult {
  state: SubmarineTelemetry;
  replyText: string;
  clueUnlocked?: ClueId;
  shouldEndCall: boolean;
  handoff?: RedactedHandoff;
  systemEvent?: string;
}

export interface OpsFeedEvent {
  type: 'snapshot' | 'wire' | 'telemetry' | 'transcript' | 'handoff' | 'interrupt';
  callSid: string;
  timestamp: string;
  state?: SubmarineTelemetry;
  frame?: WireFrame;
  entry?: TranscriptEntry;
  handoff?: RedactedHandoff;
  interruptedText?: string;
}
