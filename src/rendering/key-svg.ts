import type { ActiveSession } from "../types.js";

export interface SlotRenderOptions {
  hideEmptyLabel?: boolean;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toDataUri(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function wrapLabel(raw: string, maxCharsPerLine: number): string[] {
  const text = raw.trim();
  if (!text) return ["Desktop"];
  if (text.length <= maxCharsPerLine) return [text];

  const mid = Math.ceil(text.length / 2);
  let splitIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;

  for (let i = 1; i < text.length - 1; i++) {
    const ch = text[i];
    if (ch === " " || ch === "-" || ch === "_" || ch === ".") {
      const dist = Math.abs(i - mid);
      if (dist < bestDist) {
        bestDist = dist;
        splitIdx = i;
      }
    }
  }

  if (splitIdx !== -1) {
    const ch = text[splitIdx];
    const line1 = ch === " " ? text.slice(0, splitIdx).trim() : text.slice(0, splitIdx + 1).trim();
    const line2 = text.slice(splitIdx + 1).trim();
    return [truncate(line1, maxCharsPerLine + 2), truncate(line2, maxCharsPerLine + 2)].filter(Boolean);
  }

  const line1 = text.slice(0, maxCharsPerLine);
  const line2 = truncate(text.slice(maxCharsPerLine), maxCharsPerLine);
  return [line1, line2];
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export function renderSessionSlotSvg(
  session: ActiveSession | undefined,
  slotIndex: number,
  options: SlotRenderOptions = {},
): string {
  if (!session) {
    if (options.hideEmptyLabel) {
      const blankSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect width="144" height="144" rx="18" fill="#0B0F17"/>
</svg>`;
      return toDataUri(blankSvg);
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect width="144" height="144" rx="18" fill="#0E1420"/>
  <rect x="2" y="2" width="140" height="140" rx="16" fill="none" stroke="#1E293B" stroke-width="2"/>
  <g transform="translate(46, 30)" fill="none" stroke="#475569" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="52" height="36" rx="5"/>
    <path d="M18 46h16M26 36v10"/>
  </g>
  <text x="72" y="102" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="18" font-weight="600" fill="#64748B" text-anchor="middle">Slot ${slotIndex + 1}</text>
  <text x="72" y="124" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="13" font-weight="500" fill="#475569" text-anchor="middle" letter-spacing="1.2">IDLE</text>
</svg>`;
    return toDataUri(svg);
  }

  const lines = wrapLabel(session.name, 11);
  const longestLine = Math.max(...lines.map((l) => l.length));

  let fontSize = 22;
  if (lines.length === 1) {
    fontSize = longestLine <= 8 ? 24 : longestLine <= 11 ? 20 : 17;
  } else {
    fontSize = longestLine <= 9 ? 20 : longestLine <= 12 ? 17 : 15;
  }

  const textBlock =
    lines.length === 1
      ? `<text x="72" y="88" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#F8FAFC" text-anchor="middle">${escapeXml(lines[0])}</text>`
      : `<text x="72" y="79" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#F8FAFC" text-anchor="middle">${escapeXml(lines[0])}</text>
  <text x="72" y="${79 + fontSize + 3}" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#F8FAFC" text-anchor="middle">${escapeXml(lines[1])}</text>`;

  const subtitle = truncate(session.subtitle?.trim() || "CONNECTED", 16);
  const subtitleColor = session.subtitle?.trim() ? "#60CDFF" : "#94A3B8";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#142138"/>
      <stop offset="100%" stop-color="#0B1220"/>
    </linearGradient>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="2.5" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  <rect width="144" height="144" rx="18" fill="url(#bg)"/>
  <rect x="2" y="2" width="140" height="140" rx="16" fill="none" stroke="#0086F0" stroke-opacity="0.85" stroke-width="2.5"/>
  <rect x="26" y="0" width="92" height="5" rx="2.5" fill="#0086F0"/>
  <g transform="translate(18, 19)" fill="none" stroke="#E2E8F0" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="38" height="23" rx="4" fill="#0078D4" fill-opacity="0.35"/>
    <path d="M12 29h14M19 23v6"/>
  </g>
  <rect x="70" y="18" width="58" height="20" rx="10" fill="#0078D4"/>
  <circle cx="82" cy="28" r="4" fill="#60CDFF" filter="url(#glow)"/>
  <text x="106" y="32" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="10.5" font-weight="800" fill="#FFFFFF" text-anchor="middle" letter-spacing="0.8">LIVE</text>
  ${textBlock}
  <text x="72" y="128" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="12.5" font-weight="600" fill="${subtitleColor}" text-anchor="middle" letter-spacing="${session.subtitle?.trim() ? "0.2" : "1.1"}">${escapeXml(subtitle)}</text>
</svg>`;

  return toDataUri(svg);
}

export function renderSessionCountSvg(count: number): string {
  const active = count > 0;
  const label = count === 1 ? "DEVICE" : "DEVICES";
  const accent = active ? "#0086F0" : "#334155";
  const numColor = active ? "#F8FAFC" : "#64748B";
  const subColor = active ? "#60CDFF" : "#475569";
  const statusText = active ? label : "NO DEVICES";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${active ? "#13223A" : "#111722"}"/>
      <stop offset="100%" stop-color="${active ? "#0B1220" : "#0B0F17"}"/>
    </linearGradient>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="3" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  <rect width="144" height="144" rx="18" fill="url(#bg)"/>
  <rect x="2" y="2" width="140" height="140" rx="16" fill="none" stroke="${accent}" stroke-opacity="${active ? "0.8" : "0.9"}" stroke-width="2.5"/>
  ${active ? '<rect x="26" y="0" width="92" height="5" rx="2.5" fill="#0086F0"/>' : ""}
  ${active ? '<circle cx="118" cy="24" r="6" fill="#0086F0" filter="url(#glow)"/><circle cx="118" cy="24" r="2.6" fill="#60CDFF"/>' : ""}
  <text x="72" y="84" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Display', Helvetica, Arial, sans-serif" font-size="60" font-weight="800" fill="${numColor}" text-anchor="middle">${count}</text>
  <text x="72" y="116" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="13" font-weight="700" fill="${subColor}" text-anchor="middle" letter-spacing="1.4">${statusText}</text>
  <text x="72" y="132" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="10" font-weight="500" fill="#64748B" text-anchor="middle">${active ? "CONNECTED" : "TAP TO OPEN"}</text>
</svg>`;

  return toDataUri(svg);
}

export function renderMonitorMovedSvg(sessionName: string, displayName: string): string {
  const lines = wrapLabel(displayName, 12);
  const longestLine = Math.max(...lines.map((l) => l.length));

  let fontSize = 20;
  if (lines.length === 1) {
    fontSize = longestLine <= 9 ? 22 : longestLine <= 12 ? 18 : 15;
  } else {
    fontSize = longestLine <= 10 ? 18 : longestLine <= 13 ? 16 : 14;
  }

  const textBlock =
    lines.length === 1
      ? `<text x="72" y="96" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#F8FAFC" text-anchor="middle">${escapeXml(lines[0])}</text>`
      : `<text x="72" y="88" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#F8FAFC" text-anchor="middle">${escapeXml(lines[0])}</text>
  <text x="72" y="${88 + fontSize + 3}" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#F8FAFC" text-anchor="middle">${escapeXml(lines[1])}</text>`;

  const subText = truncate(sessionName, 16);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0F2942"/>
      <stop offset="100%" stop-color="#0B1220"/>
    </linearGradient>
  </defs>
  <rect width="144" height="144" rx="18" fill="url(#bg)"/>
  <rect x="2" y="2" width="140" height="140" rx="16" fill="none" stroke="#38BDF8" stroke-opacity="0.85" stroke-width="2.5"/>
  <rect x="26" y="0" width="92" height="5" rx="2.5" fill="#38BDF8"/>
  <g transform="translate(46, 18)" fill="none" stroke="#7DD3FC" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="52" height="29" rx="5" fill="#0C4A6E" fill-opacity="0.5"/>
    <path d="M18 14h16M28 9l6 5-6 5"/>
    <path d="M19 36h14M26 29v7"/>
  </g>
  <text x="72" y="68" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="11" font-weight="700" fill="#38BDF8" text-anchor="middle" letter-spacing="1.4">MOVED TO</text>
  ${textBlock}
  <text x="72" y="130" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="11" font-weight="500" fill="#94A3B8" text-anchor="middle">${escapeXml(subText)}</text>
</svg>`;

  return toDataUri(svg);
}

export function renderMovingMonitorSvg(sessionName: string): string {
  const subText = truncate(sessionName, 16);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0F2942"/>
      <stop offset="100%" stop-color="#0B1220"/>
    </linearGradient>
  </defs>
  <rect width="144" height="144" rx="18" fill="url(#bg)"/>
  <rect x="2" y="2" width="140" height="140" rx="16" fill="none" stroke="#38BDF8" stroke-opacity="0.7" stroke-width="2.5"/>
  <rect x="26" y="0" width="92" height="5" rx="2.5" fill="#38BDF8"/>
  <g transform="translate(46, 22)" fill="none" stroke="#7DD3FC" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="52" height="31" rx="5" fill="#0C4A6E" fill-opacity="0.45"/>
    <path d="M18 15h16M28 10l6 5-6 5"/>
    <path d="M19 39h14M26 31v8"/>
  </g>
  <text x="72" y="88" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="18" font-weight="700" fill="#F8FAFC" text-anchor="middle" letter-spacing="1">MOVING</text>
  <text x="72" y="108" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="12" font-weight="600" fill="#38BDF8" text-anchor="middle">Next Display…</text>
  <text x="72" y="130" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="11" font-weight="500" fill="#94A3B8" text-anchor="middle">${escapeXml(subText)}</text>
</svg>`;

  return toDataUri(svg);
}

export interface PinnedDeviceRenderOptions {
  label?: string;
  subtitle?: string;
  isConnected: boolean;
  isConfigured: boolean;
}

export function renderPinnedDeviceSvg(options: PinnedDeviceRenderOptions): string {
  if (!options.isConfigured) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect width="144" height="144" rx="18" fill="#0E1420"/>
  <rect x="2" y="2" width="140" height="140" rx="16" fill="none" stroke="#1E293B" stroke-width="2" stroke-dasharray="6 4"/>
  <g transform="translate(46, 28)" fill="none" stroke="#475569" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="52" height="34" rx="5"/>
    <path d="M18 44h16M26 34v10"/>
  </g>
  <text x="72" y="102" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="16" font-weight="600" fill="#94A3B8" text-anchor="middle">Pin Device</text>
  <text x="72" y="124" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="11" font-weight="600" fill="#64748B" text-anchor="middle" letter-spacing="1.2">CONFIGURE</text>
</svg>`;
    return toDataUri(svg);
  }

  const lines = wrapLabel(options.label?.trim() || "Device", 11);
  const longestLine = Math.max(...lines.map((l) => l.length));

  let fontSize = 22;
  if (lines.length === 1) {
    fontSize = longestLine <= 8 ? 24 : longestLine <= 11 ? 20 : 17;
  } else {
    fontSize = longestLine <= 9 ? 20 : longestLine <= 12 ? 17 : 15;
  }

  const textColor = options.isConnected ? "#F8FAFC" : "#CBD5E1";
  const textBlock =
    lines.length === 1
      ? `<text x="72" y="88" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="${textColor}" text-anchor="middle">${escapeXml(lines[0])}</text>`
      : `<text x="72" y="79" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="${textColor}" text-anchor="middle">${escapeXml(lines[0])}</text>
  <text x="72" y="${79 + fontSize + 3}" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="${textColor}" text-anchor="middle">${escapeXml(lines[1])}</text>`;

  if (options.isConnected) {
    const subtitle = truncate(options.subtitle?.trim() || "CONNECTED", 16);
    const subtitleColor = options.subtitle?.trim() ? "#60CDFF" : "#94A3B8";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#142138"/>
      <stop offset="100%" stop-color="#0B1220"/>
    </linearGradient>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="2.5" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  <rect width="144" height="144" rx="18" fill="url(#bg)"/>
  <rect x="2" y="2" width="140" height="140" rx="16" fill="none" stroke="#0086F0" stroke-opacity="0.85" stroke-width="2.5"/>
  <rect x="26" y="0" width="92" height="5" rx="2.5" fill="#0086F0"/>
  <g transform="translate(18, 19)" fill="none" stroke="#E2E8F0" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="38" height="23" rx="4" fill="#0078D4" fill-opacity="0.35"/>
    <path d="M12 29h14M19 23v6"/>
  </g>
  <circle cx="56" cy="19" r="3" fill="#60CDFF"/>
  <rect x="70" y="18" width="58" height="20" rx="10" fill="#0078D4"/>
  <circle cx="82" cy="28" r="4" fill="#60CDFF" filter="url(#glow)"/>
  <text x="106" y="32" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="10.5" font-weight="800" fill="#FFFFFF" text-anchor="middle" letter-spacing="0.8">LIVE</text>
  ${textBlock}
  <text x="72" y="128" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="12.5" font-weight="600" fill="${subtitleColor}" text-anchor="middle" letter-spacing="${options.subtitle?.trim() ? "0.2" : "1.1"}">${escapeXml(subtitle)}</text>
</svg>`;
    return toDataUri(svg);
  }

  const offlineSubtitle = options.subtitle?.trim()
    ? truncate(options.subtitle.trim(), 16)
    : "TAP TO CONNECT";
  const offlineSubColor = options.subtitle?.trim() ? "#64748B" : "#475569";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect width="144" height="144" rx="18" fill="#0E1420"/>
  <rect x="2" y="2" width="140" height="140" rx="16" fill="none" stroke="#1E293B" stroke-width="2"/>
  <g transform="translate(18, 19)" fill="none" stroke="#64748B" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="38" height="23" rx="4"/>
    <path d="M12 29h14M19 23v6"/>
  </g>
  <circle cx="56" cy="19" r="2.8" fill="#475569"/>
  <rect x="72" y="18" width="56" height="20" rx="10" fill="#1E293B"/>
  <circle cx="84" cy="28" r="3.5" fill="none" stroke="#64748B" stroke-width="1.8"/>
  <text x="107" y="32" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="10.5" font-weight="700" fill="#94A3B8" text-anchor="middle" letter-spacing="0.8">OFF</text>
  ${textBlock}
  <text x="72" y="128" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="11.5" font-weight="600" fill="${offlineSubColor}" text-anchor="middle" letter-spacing="${options.subtitle?.trim() ? "0.2" : "0.8"}">${escapeXml(offlineSubtitle)}</text>
</svg>`;
  return toDataUri(svg);
}

export function renderConnectingSvg(label: string): string {
  const subText = truncate(label.trim() || "Device", 16);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0F2942"/>
      <stop offset="100%" stop-color="#0B1220"/>
    </linearGradient>
  </defs>
  <rect width="144" height="144" rx="18" fill="url(#bg)"/>
  <rect x="2" y="2" width="140" height="140" rx="16" fill="none" stroke="#0086F0" stroke-opacity="0.85" stroke-width="2.5"/>
  <rect x="26" y="0" width="92" height="5" rx="2.5" fill="#0086F0"/>
  <g transform="translate(46, 22)" fill="none" stroke="#60CDFF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="52" height="31" rx="5" fill="#0078D4" fill-opacity="0.35"/>
    <path d="M18 15h16M28 10l6 5-6 5"/>
    <path d="M19 39h14M26 31v8"/>
  </g>
  <text x="72" y="88" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="16" font-weight="700" fill="#F8FAFC" text-anchor="middle" letter-spacing="1">CONNECTING…</text>
  <text x="72" y="114" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="13" font-weight="600" fill="#60CDFF" text-anchor="middle">${escapeXml(subText)}</text>
</svg>`;
  return toDataUri(svg);
}

export function renderClosingSessionSvg(sessionName: string): string {
  const subText = truncate(sessionName.trim() || "Device", 16);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2D151B"/>
      <stop offset="100%" stop-color="#110B0E"/>
    </linearGradient>
  </defs>
  <rect width="144" height="144" rx="18" fill="url(#bg)"/>
  <rect x="2" y="2" width="140" height="140" rx="16" fill="none" stroke="#F87171" stroke-opacity="0.8" stroke-width="2.5"/>
  <rect x="26" y="0" width="92" height="5" rx="2.5" fill="#F87171"/>
  <g transform="translate(46, 22)" fill="none" stroke="#FCA5A5" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="52" height="31" rx="5" fill="#7F1D1D" fill-opacity="0.35"/>
    <path d="M21 10l10 11M31 10L21 21"/>
    <path d="M19 39h14M26 31v8"/>
  </g>
  <text x="72" y="88" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="16" font-weight="700" fill="#F8FAFC" text-anchor="middle" letter-spacing="1">CLOSING…</text>
  <text x="72" y="114" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', Helvetica, Arial, sans-serif" font-size="13" font-weight="600" fill="#FCA5A5" text-anchor="middle">${escapeXml(subText)}</text>
</svg>`;
  return toDataUri(svg);
}

export function renderNeoInfobarIconSvg(count: number): string {
  const active = count > 0;
  const stroke = active ? "#E2E8F0" : "#64748B";
  const screenFill = active ? "#0078D4" : "#1E293B";
  const badge = active ? `<circle cx="27" cy="6" r="4.5" fill="#0086F0"/><circle cx="27" cy="6" r="2" fill="#60CDFF"/>` : "";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <rect x="3" y="6" width="24" height="15" rx="3" fill="${screenFill}" stroke="${stroke}" stroke-width="2.2"/>
  <path d="M10.5 26.5h9M15 21v5.5" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round"/>
  ${badge}
</svg>`;
  return toDataUri(svg);
}

export function renderDialIconSvg(isConnected: boolean): string {
  const stroke = isConnected ? "#E2E8F0" : "#64748B";
  const screenFill = isConnected ? "#0078D4" : "#1E293B";
  const badge = isConnected
    ? `<circle cx="39" cy="10" r="6" fill="#0086F0"/><circle cx="39" cy="10" r="2.7" fill="#60CDFF"/>`
    : `<circle cx="39" cy="10" r="5" fill="#334155"/>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
  <rect x="5" y="10" width="35" height="22" rx="4" fill="${screenFill}" stroke="${stroke}" stroke-width="2.8"/>
  <path d="M15 39h15M22.5 32v7" stroke="${stroke}" stroke-width="2.8" stroke-linecap="round"/>
  ${badge}
</svg>`;
  return toDataUri(svg);
}
