import { redactText, redactUnknown, type RawExpeditionIdentity } from '../shared/redaction.js';
import { createInitialState } from '../shared/submarineEngine.js';
import type {
  RedactedHandoff,
  SubmarineTelemetry,
  TranscriptEntry,
  WireFrame,
} from '../shared/types.js';

export interface CallRecord {
  callSid: string;
  createdAt: string;
  updatedAt: string;
  updatedSeq: number;
  active: boolean;
  state: SubmarineTelemetry;
  transcript: TranscriptEntry[];
  wireFrames: WireFrame[];
  handoff: RedactedHandoff | null;
  rawIdentity: RawExpeditionIdentity;
}

export interface CallSummary {
  callSid: string;
  vessel: string;
  pilot: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  depthMeters: number;
  pressureAtm: number;
  co2Percent: number;
  cluesVerified: number;
  bargeInCount: number;
  ending: SubmarineTelemetry['ending'];
  hasHandoff: boolean;
  redactionHash: string | null;
}

export class CallStore {
  private readonly records = new Map<string, CallRecord>();
  private frameSeq = 0;
  private transcriptSeq = 0;
  private updateSeq = 0;

  private touch(record: CallRecord, timestamp = new Date().toISOString()): void {
    this.updateSeq += 1;
    record.updatedAt = timestamp;
    record.updatedSeq = this.updateSeq;
  }

  createOrGet(callSid: string, rawIdentity: RawExpeditionIdentity = {}): CallRecord {
    const existing = this.records.get(callSid);
    if (existing) {
      existing.active = true;
      this.touch(existing);
      return existing;
    }

    const now = new Date().toISOString();
    this.updateSeq += 1;
    const record: CallRecord = {
      callSid,
      createdAt: now,
      updatedAt: now,
      updatedSeq: this.updateSeq,
      active: true,
      state: createInitialState(callSid),
      transcript: [],
      wireFrames: [],
      handoff: null,
      rawIdentity,
    };
    this.records.set(callSid, record);
    return record;
  }

  get(callSid: string): CallRecord | undefined {
    return this.records.get(callSid);
  }

  updateState(callSid: string, state: SubmarineTelemetry): CallRecord | undefined {
    const record = this.records.get(callSid);
    if (!record) return undefined;
    record.state = state;
    this.touch(record);
    if (state.ending) {
      record.active = false;
    }
    return record;
  }

  appendTranscript(
    callSid: string,
    speaker: TranscriptEntry['speaker'],
    text: string,
    extra: Partial<Omit<TranscriptEntry, 'id' | 'speaker' | 'text' | 'timestamp'>> = {}
  ): TranscriptEntry {
    const record = this.createOrGet(callSid);
    this.transcriptSeq += 1;
    const entry: TranscriptEntry = {
      id: `tx-${this.transcriptSeq}`,
      speaker,
      text: redactText(text).text,
      timestamp: new Date().toISOString(),
      ...extra,
    };
    record.transcript.push(entry);
    if (record.transcript.length > 100) {
      record.transcript.shift();
    }
    this.touch(record, entry.timestamp);
    return entry;
  }

  recordWireFrame(
    callSid: string,
    direction: WireFrame['direction'],
    payload: Record<string, unknown>
  ): WireFrame {
    const record = this.createOrGet(callSid);
    this.frameSeq += 1;
    const frame: WireFrame = {
      id: `wf-${this.frameSeq}`,
      callSid,
      direction,
      timestamp: new Date().toISOString(),
      payload: redactUnknown(payload) as Record<string, unknown>,
    };
    record.wireFrames.push(frame);
    if (record.wireFrames.length > 120) {
      record.wireFrames.shift();
    }
    this.touch(record, frame.timestamp);
    return frame;
  }

  setHandoff(callSid: string, handoff: RedactedHandoff): CallRecord {
    const record = this.createOrGet(callSid);
    record.handoff = handoff;
    record.active = false;
    this.touch(record);
    return record;
  }

  markInactive(callSid: string): void {
    const record = this.records.get(callSid);
    if (record) {
      record.active = false;
      this.touch(record);
    }
  }

  getHandoff(callSid: string): RedactedHandoff | null {
    return this.records.get(callSid)?.handoff ?? null;
  }

  getActiveCount(): number {
    let count = 0;
    for (const rec of this.records.values()) {
      if (rec.active) count += 1;
    }
    return count;
  }

  getTotalCount(): number {
    return this.records.size;
  }

  getLatestRecord(): CallRecord | undefined {
    let latest: CallRecord | undefined;
    for (const rec of this.records.values()) {
      if (!latest || rec.updatedSeq > latest.updatedSeq) {
        latest = rec;
      }
    }
    return latest;
  }

  listSummaries(): CallSummary[] {
    return Array.from(this.records.values())
      .sort((a, b) => b.updatedSeq - a.updatedSeq)
      .map((rec) => ({
        callSid: rec.callSid,
        vessel: rec.state.vessel,
        pilot: rec.state.pilot,
        active: rec.active,
        createdAt: rec.createdAt,
        updatedAt: rec.updatedAt,
        depthMeters: rec.state.depthMeters,
        pressureAtm: rec.state.pressureAtm,
        co2Percent: rec.state.co2Percent,
        cluesVerified: rec.state.clues.filter((c) => c.discovered).length,
        bargeInCount: rec.state.bargeInCount,
        ending: rec.state.ending,
        hasHandoff: rec.handoff !== null,
        redactionHash: rec.handoff?.redactionHash ?? null,
      }));
  }
}
