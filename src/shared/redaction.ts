import { sha256Short16 } from './sha256.js';
import type { RedactedHandoff, SubmarineTelemetry, TranscriptEntry } from './types.js';

export interface RedactionResult {
  text: string;
  counts: Record<string, number>;
}

const RULES: Array<{ key: string; regex: RegExp; placeholder: string }> = [
  {
    key: 'EMAIL',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    placeholder: '[REDACTED_EMAIL]',
  },
  {
    key: 'EXPEDITION_ID',
    regex: /\b(?:EXP|OP|TRENCH)-[A-Z0-9]{2,6}-\d{3,6}\b/g,
    placeholder: '[REDACTED_EXPEDITION_ID]',
  },
  {
    key: 'BADGE',
    regex: /\b(?:CREW-BADGE|BATHY-OP|PILOT-ID)-\d{3,6}\b/g,
    placeholder: '[REDACTED_BADGE]',
  },
  {
    key: 'CALLSIGN',
    regex: /\b(?:CALLSIGN-[A-Z0-9]{3,6}|WCX-\d{4}|NV-TRIESTE-\d{1,2})\b/g,
    placeholder: '[REDACTED_CALLSIGN]',
  },
  {
    key: 'PHONE',
    regex: /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]\d{3}[\s.-]\d{4}\b|\+\d{10,15}\b/g,
    placeholder: '[REDACTED_PHONE]',
  },
];

export function redactText(input: string): RedactionResult {
  let output = input;
  const counts: Record<string, number> = {};

  for (const rule of RULES) {
    const matches = output.match(rule.regex);
    if (matches && matches.length > 0) {
      counts[rule.key] = (counts[rule.key] ?? 0) + matches.length;
      output = output.replace(rule.regex, rule.placeholder);
    }
  }

  return { text: output, counts };
}

export function redactUnknown(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactText(value).text;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknown(item));
  }
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = redactUnknown(v);
    }
    return result;
  }
  return value;
}

export interface RawExpeditionIdentity {
  tenderPhone?: string;
  crewBadge?: string;
  expeditionCode?: string;
  radioCallsign?: string;
  scienceOfficerEmail?: string;
}

const DEFAULT_RAW_IDENTITY: Required<RawExpeditionIdentity> = {
  tenderPhone: '+1-619-555-0148',
  crewBadge: 'CREW-BADGE-4419',
  expeditionCode: 'EXP-K19-8842',
  radioCallsign: 'WCX-4192',
  scienceOfficerEmail: 'h.lind@scripps-archive.org',
};

export function buildRedactedHandoff(
  state: SubmarineTelemetry,
  transcript: TranscriptEntry[],
  rawIdentity: RawExpeditionIdentity = {},
  completedAt = new Date().toISOString()
): RedactedHandoff {
  const identity: Required<RawExpeditionIdentity> = {
    tenderPhone: rawIdentity.tenderPhone || DEFAULT_RAW_IDENTITY.tenderPhone,
    crewBadge: rawIdentity.crewBadge || DEFAULT_RAW_IDENTITY.crewBadge,
    expeditionCode: rawIdentity.expeditionCode || DEFAULT_RAW_IDENTITY.expeditionCode,
    radioCallsign: rawIdentity.radioCallsign || DEFAULT_RAW_IDENTITY.radioCallsign,
    scienceOfficerEmail:
      rawIdentity.scienceOfficerEmail || DEFAULT_RAW_IDENTITY.scienceOfficerEmail,
  };

  const totals: Record<string, number> = {};
  const mergeCounts = (counts: Record<string, number>) => {
    for (const [k, v] of Object.entries(counts)) {
      totals[k] = (totals[k] ?? 0) + v;
    }
  };

  const redactField = (raw: string): string => {
    const res = redactText(raw);
    mergeCounts(res.counts);
    return res.text;
  };

  const redactedContact = {
    tenderPhone: redactField(identity.tenderPhone),
    crewBadge: redactField(identity.crewBadge),
    expeditionCode: redactField(identity.expeditionCode),
    radioCallsign: redactField(identity.radioCallsign),
    scienceOfficerEmail: redactField(identity.scienceOfficerEmail),
  };

  const ending = state.ending ?? 'ABYSSAL_LOSS';
  const verifiedClueIds = state.clues.filter((c) => c.discovered).map((c) => c.id);

  const endingSummaryMap = {
    SURFACED_VENT_AVOIDED:
      'Trieste-IV surfaced safely at 0 m beside R/V Glomar Horizon. All three hydrophone audits verified Echo-7 as a sunken steel reflector over an active volcanic fissure; west recovery tether corridor certified clear.',
    SURFACED_MYSTERY_UNSOLVED:
      'Trieste-IV surfaced safely at 0 m with Dr. Henrik Lind stabilized, but the Echo-7 transponder over the east trench fissure was not fully disproved; hazard advisory issued for subsequent dives.',
    ABYSSAL_LOSS:
      'Acoustic carrier lost in the Kermadec abyssal trench before Trieste-IV achieved positive buoyancy and stable cabin atmosphere. Emergency seafloor search grid logged.',
  } as const;

  const rawDispatchNote =
    `Oceanographic Recovery Dispatch for ${state.vessel} (${identity.radioCallsign}, ${identity.expeditionCode}) ` +
    `pilot ${state.pilot} (${identity.crewBadge}). Tender bridge contact ${identity.tenderPhone} / ${identity.scienceOfficerEmail}. ` +
    `Outcome: ${ending}. Final depth ${state.depthMeters} m (${state.pressureAtm} atm), cabin CO2 ${state.co2Percent.toFixed(1)}%. ` +
    `Hydrophone contradictions verified: ${verifiedClueIds.length}/3.`;

  const dispatchRes = redactText(rawDispatchNote);
  mergeCounts(dispatchRes.counts);

  const transcriptExcerpt = transcript.slice(-6).map((item) => {
    const cleaned = redactText(item.text);
    mergeCounts(cleaned.counts);
    const tag = item.speaker === 'npc' ? 'DR_LIND' : item.speaker === 'operator' ? 'OPERATOR' : 'RELAY';
    return `[${tag}] ${cleaned.text}`;
  });

  const payloadWithoutHash = {
    schemaVersion: '1.0' as const,
    scenario: 'submarine-1962' as const,
    callSid: state.callSid,
    vessel: state.vessel,
    pilot: state.pilot,
    trenchStation: state.trenchStation,
    completedAt,
    ending,
    endingSummary: endingSummaryMap[ending],
    finalDepthMeters: state.depthMeters,
    finalPressureAtm: state.pressureAtm,
    finalCo2Percent: Number(state.co2Percent.toFixed(1)),
    hullIntegrityPct: state.hullIntegrityPct,
    ballastReleased: state.ballastReleased,
    scrubberEngaged: state.scrubberEngaged,
    bargeInCount: state.bargeInCount,
    cluesVerified: verifiedClueIds.length,
    verifiedClueIds,
    echo7Exposed: state.echo7Exposed,
    recoveryDispatchSummary: dispatchRes.text,
    redactedContact,
    redactionCounts: totals,
    transcriptExcerpt,
  };

  const canonical = JSON.stringify(payloadWithoutHash);
  const redactionHash = sha256Short16(canonical);

  return {
    ...payloadWithoutHash,
    redactionHash,
  };
}
