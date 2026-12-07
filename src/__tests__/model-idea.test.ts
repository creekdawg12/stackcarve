import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildModelPrompt, MODEL_FILE_TYPES, MODEL_IDEAS, MODEL_MAKERS, MODEL_TEMPLATES, type ModelUse } from '../design/modelPrompt';
import { buildPrompt, chatGptLink, LINK_LIMIT } from '../design/prompt';
import { DEFAULT_PREFS, readPrefs } from '../design/storage';

const USES: ModelUse[] = ['wall', 'statue'];

describe('a 3D model from a description', () => {
  it('puts the idea in as the subject, tidied to one line', () => {
    const text = buildModelPrompt('the head of a man\n in sunglasses.', 'wall');
    expect(text).toContain('Subject: the head of a man in sunglasses\n');
    expect(text).not.toContain('{idea}');
  });

  it('asks for a picture an image-to-3D site can read as a solid', () => {
    for (const use of USES) {
      const template = MODEL_TEMPLATES[use];
      expect(template).toMatch(/turned into a 3D model/);
      expect(template).toMatch(/complete on every side/);
      expect(template).toMatch(/three-quarter front view/);
      expect(template).toMatch(/nothing cropped/);
      expect(template).toMatch(/matte medium-gray clay/);
      expect(template).toMatch(/pure white/);
      expect(template).toMatch(/Nothing thin, wispy or fragile/);
      expect(template).toContain('{idea}');
      // House style: no em dashes anywhere, the prompt included.
      expect(template).not.toMatch(/[–—]/);
    }
  });

  it('asks for the whole form, where the photo path asks for a relief seen straight on', () => {
    const model = buildModelPrompt('owl', 'wall');
    const photo = buildPrompt('owl', 'one');
    expect(model).toMatch(/not a relief or a mask/);
    expect(photo).toMatch(/like a mask/);
    expect(model).not.toMatch(/straight on/);
  });

  it('tells a bust and a statue apart', () => {
    const wall = buildModelPrompt('a bear', 'wall');
    const statue = buildModelPrompt('a bear', 'statue');
    expect(wall).toMatch(/museum bust/);
    expect(wall).toMatch(/flat cut across the neck/);
    // Stacked layers want nothing hanging out over thin air.
    expect(statue).toMatch(/free-standing statue/);
    expect(statue).toMatch(/flat bottom/);
    expect(statue).toMatch(/close against the body/);
    expect(statue).not.toMatch(/museum bust/);
  });

  it('still reads as a prompt before anything is typed', () => {
    expect(buildModelPrompt('   ', 'wall')).toContain('Subject: describe the subject here\n');
  });

  it('fits in a ChatGPT link for every idea on offer', () => {
    for (const use of USES) {
      for (const { idea } of MODEL_IDEAS[use]) {
        const prompt = buildModelPrompt(idea, use);
        const link = chatGptLink(prompt);
        expect(link.startsWith('https://chatgpt.com/?q=')).toBe(true);
        expect(link.length).toBeLessThan(LINK_LIMIT);
        expect(decodeURIComponent(link.split('?q=')[1])).toBe(prompt);
      }
    }
  });

  it('offers ideas that are distinct and written to drop into the prompt', () => {
    for (const use of USES) {
      const ideas = MODEL_IDEAS[use];
      expect(ideas.length).toBeGreaterThanOrEqual(4);
      expect(new Set(ideas.map(i => i.label)).size).toBe(ideas.length);
      expect(new Set(ideas.map(i => i.idea)).size).toBe(ideas.length);
      for (const { label, idea } of ideas) {
        expect(label.length).toBeLessThanOrEqual(18);
        // Lower case with no full stop, so it reads on after "Subject:".
        expect(idea).toMatch(/^[a-z]/);
        expect(idea).not.toMatch(/[.–—]$/);
      }
    }
  });

  it('names image-to-3D sites by a secure address, and file types the app opens', () => {
    expect(MODEL_MAKERS.length).toBeGreaterThanOrEqual(2);
    expect(new Set(MODEL_MAKERS.map(m => m.id)).size).toBe(MODEL_MAKERS.length);
    for (const maker of MODEL_MAKERS) {
      expect(maker.name.trim()).toBe(maker.name);
      expect(maker.url).toMatch(/^https:\/\/[a-z0-9.-]+\/$/);
    }
    // The loader opens STL, OBJ, GLB and PLY; a maker is only ever asked for ones it reads.
    for (const type of MODEL_FILE_TYPES.split(/,\s*|\s+or\s+/)) expect(['GLB', 'OBJ', 'STL', 'PLY']).toContain(type);
  });
});

describe('remembering that the model prompt went out', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  const store = (value: unknown) => vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(value), setItem: () => {} });

  it('starts with nothing handed over', () => {
    expect(DEFAULT_PREFS.modelSentFor).toBe('');
    expect(DEFAULT_PREFS.modelSentAt).toBe(0);
  });

  it('reads preferences saved before the Model step had a hand-off', () => {
    store({ idea: 'owl', takes: 'one', templates: {}, sentFor: 'owl', sentAt: 5, angled: false });
    expect(readPrefs()).toEqual({ idea: 'owl', takes: 'one', templates: { four: undefined, one: undefined }, sentFor: 'owl', sentAt: 5, angled: false, modelSentFor: '', modelSentAt: 0 });
  });

  it('keeps the hand-off across a reload, and drops values that are not what they should be', () => {
    store({ idea: 'owl', modelSentFor: 'owl', modelSentAt: 1700000000000 });
    expect(readPrefs()).toMatchObject({ idea: 'owl', modelSentFor: 'owl', modelSentAt: 1700000000000 });
    store({ idea: 'owl', modelSentFor: 7, modelSentAt: 'yesterday' });
    expect(readPrefs()).toMatchObject({ modelSentFor: '', modelSentAt: 0 });
  });
});
