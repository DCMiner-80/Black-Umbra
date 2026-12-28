import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ONBOARDING_KEY,
  loadOnboardingSeen,
  resetOnboardingSeen,
  saveOnboardingSeen,
} from '../src/app/storage';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

function makeLocalStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}

describe('new operator briefing persistence', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    resetOnboardingSeen();
  });

  afterEach(() => {
    resetOnboardingSeen();
    vi.unstubAllGlobals();
  });

  it('uses the documented storage key and starts unseen', () => {
    expect(ONBOARDING_KEY).toBe('black-umbra-onboarding-seen-v1');
    const storage = makeLocalStorage();
    vi.stubGlobal('window', { localStorage: storage });
    expect(loadOnboardingSeen()).toBe(false);
    expect(storage.data.size).toBe(0);
  });

  it('saves the seen flag and reads it back on the next visit', () => {
    const storage = makeLocalStorage();
    vi.stubGlobal('window', { localStorage: storage });
    saveOnboardingSeen();
    expect(storage.data.get(ONBOARDING_KEY)).toBe('1');
    expect(loadOnboardingSeen()).toBe(true);
  });

  it('treats missing, empty and corrupt values as unseen', () => {
    for (const bad of ['', '0', 'true', 'yes', '{"seen":true}', ' 1']) {
      const storage = makeLocalStorage(bad ? { [ONBOARDING_KEY]: bad } : {});
      vi.stubGlobal('window', { localStorage: storage });
      expect(loadOnboardingSeen(), `value ${JSON.stringify(bad)} must not count as seen`).toBe(false);
    }
  });

  it('remembers a dismissal when storage works', () => {
    const storage = makeLocalStorage();
    vi.stubGlobal('window', { localStorage: storage });
    saveOnboardingSeen();
    resetOnboardingSeen();
    expect(storage.data.has(ONBOARDING_KEY)).toBe(false);
    expect(loadOnboardingSeen()).toBe(false);
  });

  it('keeps the guide closed for this session when storage is blocked or unavailable', () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    vi.stubGlobal('window', { localStorage: throwing });
    expect(loadOnboardingSeen()).toBe(false);
    expect(() => saveOnboardingSeen()).not.toThrow();
    expect(loadOnboardingSeen()).toBe(true);
    expect(() => resetOnboardingSeen()).not.toThrow();
    expect(loadOnboardingSeen()).toBe(false);

    // No window at all (server rendering or a strict test sandbox) must not throw either.
    vi.unstubAllGlobals();
    expect(loadOnboardingSeen()).toBe(false);
    expect(() => saveOnboardingSeen()).not.toThrow();
    expect(loadOnboardingSeen()).toBe(true);
  });
});

describe('3-step onboarding guide component', () => {
  const source = read('src/app/Onboarding.tsx');

  it('has the briefing header, three named steps and a progress counter', () => {
    expect(source).toContain('NEW OPERATOR BRIEFING');
    expect(source).toContain('STEP {stepIndex + 1} OF {STEPS.length}');
    expect(source).toContain("title: 'MOVE & FIGHT'");
    expect(source).toContain("title: 'VEHICLES & LANDING'");
    expect(source).toContain("title: 'PLAY & PROGRESS'");
    expect(source.match(/id: '(move|vehicles|play)'/g)).toHaveLength(3);
  });

  it('teaches movement, vehicles, landing and progression accurately', () => {
    expect(source).toMatch(/keys: 'W A S D'.*tactical sprint/);
    expect(source).toMatch(/Left click fires.*Right click throws a frag grenade/);
    expect(source).toMatch(/keys: 'E'.*Enter or exit/);
    expect(source).toMatch(/Rise or lift off in the Skybike and Kestrel Gunship/);
    expect(source).toMatch(/Hold C in the Skybike or Gunship to descend and land/);
    expect(source).toMatch(/landed flyer stays down until you press Space/);
    expect(source).toMatch(/Skybike right click releases the M\.O\.A\.B\./);
    expect(source).toMatch(/Ground vehicles boost with Space/);
    expect(source).toMatch(/FIND MATCH queues a playlist/);
    expect(source).toMatch(/ENABLE VOICE/);
    expect(source).toMatch(/gamepad and touch controls/);
    expect(source).toMatch(/Forge|FORGE/);
    expect(source).toMatch(/THEATER/);
  });

  it('offers the expected actions and accessible dialog markup', () => {
    for (const label of ['GOT IT', 'BACK', 'NEXT', 'OPEN FIELD MANUAL', 'START PRACTICE RANGE']) {
      expect(source, `missing button label ${label}`).toContain(label);
    }
    expect(source).toContain('className="onboarding-guide"');
    expect(source).toContain('role="dialog"');
    expect(source).toContain('aria-modal="false"');
    expect(source).toContain('aria-labelledby="onboarding-title"');
    expect(source).toContain('aria-label="Close briefing"');
    expect(source).toContain('dismiss(onOpenHowTo)');
    expect(source).toContain('dismiss(onPractice)');
    expect(source).toContain('onDismissRef.current()');
  });

  it('closes on Escape and on any press outside the card without trapping the screen', () => {
    expect(source).toMatch(/event\.key !== 'Escape'/);
    expect(source).toMatch(/addEventListener\('pointerdown', onPointerDown, true\)/);
    expect(source).toMatch(/if \(target && card\.contains\(target\)\) return;/);
    expect(source).toContain('dialog?.focus({ preventScroll: true })');
  });
});

describe('App wiring and guide styles', () => {
  const app = read('src/App.tsx');
  const css = read('src/styles/onboarding.css');

  it('loads and saves the seen flag through storage helpers', () => {
    expect(app).toContain("import { Onboarding } from './app/Onboarding';");
    expect(app).toMatch(/loadOnboardingSeen,\n/);
    expect(app).toMatch(/saveOnboardingSeen,\n/);
    expect(app).toContain("const [showOnboarding, setShowOnboarding] = useState<boolean>(() => !loadOnboardingSeen());");
    expect(app).toContain('function dismissOnboarding() {\n    saveOnboardingSeen();\n    setShowOnboarding(false);\n  }');
  });

  it('shows the guide only on the Play tab of the main menu with no modal, room or queue open', () => {
    expect(app).toMatch(/const onboardingVisible =\s+showOnboarding &&\s+screen === 'menu' &&\s+menuTab === 'play' &&\s+activePanel === null &&\s+currentRoom === null &&\s+!inGame &&\s+!queue\.inQueue;/);
    expect(app).toContain('{onboardingVisible ? (');
    expect(app).toContain('<Onboarding\n              onPractice={handlePractice}\n              onOpenHowTo={() => setActivePanel(\'howto\')}\n              onDismiss={dismissOnboarding}\n            />');
  });

  it('keeps the card non-blocking and responsive', () => {
    expect(css).toContain('.onboarding-guide');
    expect(css).toContain('pointer-events: none;');
    expect(css).toContain('pointer-events: auto;');
    expect(css).toContain('@media (max-width: 720px)');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
