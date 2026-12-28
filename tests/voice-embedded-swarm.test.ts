// Regression tests for voice inside an embedded page (for example the Freebuff
// community page). Users must see an early way to open the game in its own tab,
// and a blocked microphone must never fail silently in the compact match pill.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../shared/types';
import type { VoiceSignalBus } from '../src/voice/signalBus';
import { VoicePanel } from '../src/voice/VoicePanel';
import { isEmbeddedFrame, microphoneBlockedByPolicy } from '../src/voice/VoiceClient';

const root = process.cwd();
const panelSource = readFileSync(`${root}/src/voice/VoicePanel.tsx`, 'utf8');
const clientSource = readFileSync(`${root}/src/voice/VoiceClient.ts`, 'utf8');
const voiceCss = readFileSync(`${root}/src/styles/voice.css`, 'utf8');

const fakeBus = { subscribe: () => () => {} } as unknown as VoiceSignalBus;

function stubWindow(options: { embedded?: boolean; crossOrigin?: boolean } = {}) {
  const location = { href: 'https://black-umbra-orions-descent-my57cf.freebuff.site/' };
  const open = vi.fn();
  if (options.crossOrigin) {
    const win = { self: {}, location, open } as Record<string, unknown>;
    Object.defineProperty(win, 'top', {
      get() {
        throw new Error('Blocked a frame with origin from accessing a cross-origin frame.');
      },
    });
    vi.stubGlobal('window', win);
    return { win, open };
  }
  const top = options.embedded ? {} : null;
  const win: Record<string, unknown> = { location, open };
  win.self = options.embedded ? {} : win;
  win.top = options.embedded ? top : win;
  vi.stubGlobal('window', win);
  return { win, open };
}

function renderVoice(compact: boolean): string {
  return renderToStaticMarkup(
    createElement(VoicePanel, {
      selfId: 'p-1',
      members: [
        { id: 'p-1', name: 'YOU', isBot: false, connected: true },
        { id: 'p-2', name: 'VESPER', isBot: false, connected: true },
      ],
      settings: { ...DEFAULT_SETTINGS, voiceEnabled: true },
      remotePresence: {},
      sendSignal: () => {},
      sendPresence: () => {},
      signalBus: fakeBus,
      compact,
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('embedded frame detection helpers', () => {
  it('detects a normal top-level window as not embedded', () => {
    stubWindow();
    expect(isEmbeddedFrame()).toBe(false);
  });

  it('detects a child frame as embedded', () => {
    stubWindow({ embedded: true });
    expect(isEmbeddedFrame()).toBe(true);
  });

  it('treats a cross-origin parent as embedded', () => {
    stubWindow({ crossOrigin: true });
    expect(isEmbeddedFrame()).toBe(true);
  });

  it('detects a document permissions policy that blocks the microphone', () => {
    stubWindow();
    vi.stubGlobal('document', {
      featurePolicy: { allowsFeature: (feature: string) => feature !== 'microphone' },
    });
    expect(microphoneBlockedByPolicy()).toBe(true);

    vi.stubGlobal('document', {
      permissionsPolicy: { allowsFeature: () => true },
    });
    expect(microphoneBlockedByPolicy()).toBe(false);
  });

  it('exports the frame helpers from VoiceClient for the panel to reuse', () => {
    expect(clientSource).toContain('export function isEmbeddedFrame(): boolean');
    expect(clientSource).toContain('export function microphoneBlockedByPolicy(): boolean');
    expect(panelSource).toContain('isEmbeddedFrame,');
    expect(panelSource).toContain('microphoneBlockedByPolicy,');
    expect(panelSource).not.toContain('function isEmbeddedFrame(): boolean {');
  });
});

describe('VoicePanel embedded window prompt', () => {
  it('shows a proactive open-in-new-tab prompt in the full lobby panel before any mic error', () => {
    stubWindow({ embedded: true });
    const html = renderVoice(false);
    expect(html).toContain('data-embedded="true"');
    expect(html).toContain('voice-frame-note');
    expect(html).toContain('Embedded window: voice may be blocked here.');
    expect(html).toContain('Open the game in its own tab for full squad comms.');
    expect(html).toContain('OPEN IN NEW TAB');
    expect(html).toContain('role="status"');
  });

  it('shows the open-tab prompt in the compact in-match pill before any mic error', () => {
    stubWindow({ embedded: true });
    const html = renderVoice(true);
    expect(html).toContain('data-embedded="true"');
    expect(html).toContain('VOICE IN NEW TAB');
    expect(html).toContain('voice-chip-btn--frame');
    expect(html).toContain('Open in a new tab for voice.');
    expect(html).toContain('This embedded window may block the microphone.');
  });

  it('keeps the normal top-level panel free of embedded prompts', () => {
    stubWindow();
    const full = renderVoice(false);
    const compact = renderVoice(true);
    expect(full).toContain('data-embedded="false"');
    expect(full).not.toContain('Embedded window: voice may be blocked here.');
    expect(full).not.toContain('OPEN IN NEW TAB');
    expect(compact).toContain('data-embedded="false"');
    expect(compact).not.toContain('VOICE IN NEW TAB');
  });

  it('shows the policy-blocked prompt when the page permissions policy blocks the mic', () => {
    stubWindow();
    vi.stubGlobal('document', {
      featurePolicy: { allowsFeature: (feature: string) => feature !== 'microphone' },
    });
    const full = renderVoice(false);
    expect(full).toContain('This page blocks the microphone.');
    expect(full).toContain('OPEN IN NEW TAB');
  });

  it('gives compact mic errors visible text and an open-tab button for embedded frames', () => {
    // The compact pill renders these branches when VoiceClient reports state === 'error'.
    expect(panelSource).toContain("frameLimitsVoice ? (");
    expect(panelSource).toContain('MIC BLOCKED · OPEN TAB');
    expect(panelSource).toContain('<ExternalLink size={12} aria-hidden="true" /> MIC BLOCKED · OPEN TAB');
    expect(panelSource).toContain('className="voice-pill-error" role="alert"');
    expect(panelSource).toContain('aria-label={`${error ?? \'Microphone error.\'} Click to retry.`}');
    expect(panelSource).toContain('MIC ERROR · RETRY');
  });

  it('reuses the open-tab helper for full-panel mic errors in frames and policy-blocked pages', () => {
    expect(panelSource).toContain('function openInOwnTab(): void');
    expect(panelSource).toContain("window.open(window.location.href, '_blank', 'noopener')");
    const errorBlock = panelSource.slice(panelSource.indexOf('state === \'error\' && error ? ('), panelSource.indexOf('voiceOff && !error'));
    expect(errorBlock).toContain('frameLimitsVoice ? (');
    expect(errorBlock).toContain('className="voice-error-tab" onClick={openInOwnTab}');
    expect(errorBlock).toContain('OPEN IN NEW TAB');
  });

  it('styles the notice, frame buttons and compact error text for narrow screens', () => {
    expect(voiceCss).toContain('.voice-frame-note {');
    expect(voiceCss).toContain('.voice-frame-note svg {');
    expect(voiceCss).toContain('.voice-chip-btn--frame {');
    expect(voiceCss).toContain('.voice-pill-error {');
    const mobileBlock = voiceCss.slice(voiceCss.indexOf('@media (max-width: 760px)'));
    expect(mobileBlock).toContain('.voice-pill-error {');
    expect(mobileBlock).toContain('max-width: 96px;');
  });
});
