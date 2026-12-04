export interface TwimlOptions {
  wsUrl: string;
  handoffActionUrl: string;
  welcomeGreeting?: string;
  voice?: string;
  transcriptionProvider?: string;
  speechModel?: string;
  language?: string;
  vessel?: string;
  trenchStation?: string;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildConversationRelayTwiml(options: TwimlOptions): string {
  const voice = options.voice || 'Google.en-US-Journey-D';
  const transcriptionProvider = options.transcriptionProvider || 'deepgram';
  const speechModel = options.speechModel || 'nova-3-general';
  const language = options.language || 'en-US';
  const vessel = options.vessel || 'Trieste-IV';
  const trenchStation = options.trenchStation || 'Kermadec Trench K-19';
  const welcomeGreeting =
    options.welcomeGreeting ||
    'Glomar Horizon acoustic relay locked. Bathyscaphe Trieste-IV on underwater carrier.';

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Response>',
    `  <Connect action="${escapeXml(options.handoffActionUrl)}">`,
    `    <ConversationRelay url="${escapeXml(options.wsUrl)}"`,
    `      welcomeGreeting="${escapeXml(welcomeGreeting)}"`,
    `      voice="${escapeXml(voice)}"`,
    `      language="${escapeXml(language)}"`,
    `      transcriptionProvider="${escapeXml(transcriptionProvider)}"`,
    `      speechModel="${escapeXml(speechModel)}"`,
    '      dtmfDetection="true"',
    '      interruptible="true"',
    '      interruptSensitivity="high">',
    '      <Parameter name="scenario" value="submarine-1962" />',
    `      <Parameter name="vessel" value="${escapeXml(vessel)}" />`,
    `      <Parameter name="station" value="${escapeXml(trenchStation)}" />`,
    '    </ConversationRelay>',
    '  </Connect>',
    '</Response>',
  ].join('\n');
}

export interface HandoffTwimlOptions {
  ending: string;
  redactionHash: string;
  recoveryDispatchNumber?: string;
}

export function buildHandoffTwiml(options: HandoffTwimlOptions): string {
  const dialNumber = options.recoveryDispatchNumber?.trim() || '+16195550100';
  const announcement =
    options.ending === 'SURFACED_VENT_AVOIDED'
      ? `Trieste-IV recovery beacon locked at zero meters. Echo-7 fissure anomaly verified. Redaction digest ${options.redactionHash}. Bridging to oceanographic recovery desk.`
      : options.ending === 'SURFACED_MYSTERY_UNSOLVED'
        ? `Trieste-IV surfaced at zero meters with Echo-7 unresolved. Redaction digest ${options.redactionHash}. Bridging to oceanographic recovery desk.`
        : `Abyssal rescue alert for Trieste-IV. Redaction digest ${options.redactionHash}. Bridging to emergency seafloor search control.`;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Response>',
    `  <Say voice="Polly.Matthew">${escapeXml(announcement)}</Say>`,
    `  <Dial timeout="20">${escapeXml(dialNumber)}</Dial>`,
    '</Response>',
  ].join('\n');
}
