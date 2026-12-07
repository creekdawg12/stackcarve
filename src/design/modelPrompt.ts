/**
 * A 3D model from a description, for when there is no model file to start from. StackCarve cannot
 * draw or sculpt, so it writes the request and names the places that can: ChatGPT draws a picture
 * made to be read as a solid, an image-to-3D site turns that picture into a mesh, and the mesh
 * comes back here as a file.
 *
 * A picture first, and not a text-to-3D box, because the subject can be seen and put right before a
 * 3D run is spent on it.
 */
import { cleanIdea } from './prompt';
import type { SubjectIdea } from './ideas';

/** What the model is for: a piece on the wall is cut from its front, a statue from all of it. */
export type ModelUse = 'wall' | 'statue';

const OPENING = 'Make one square image of a sculpture. It will be turned into a 3D model, so its whole shape has to be easy to read.';

const FRAMING = 'Show all of it, centered, with nothing cropped and empty white space all around it. The camera is level with it and a little to one side, a three-quarter front view, like a long-lens product photo with no perspective distortion.';

const MATERIAL = 'Material: smooth matte medium-gray clay in one even color. No paint, no gloss, no surface pattern.';

const SETTING = `Lighting: soft, even studio light from the front and slightly above. No hard shadows.
Background: flat pure white and nothing else. No floor, no cast shadow, no plinth, no props, no labels, no text.`;

/** For slabs or a plaque: a bust or a head, of which the front is what gets cut. */
export const WALL_MODEL_TEMPLATE = `${OPENING}

Subject: {idea}

The sculpture is one solid object in the round, like a museum bust: complete on every side, and not a relief or a mask. ${FRAMING}

${MATERIAL}
Form: full, rounded volume with a strong, simple outline. Turn fine detail such as fur, hair and wrinkles into a few large carved shapes. Nothing thin, wispy or fragile, and no separate floating pieces. Anything worn or held, such as glasses or a hat, is thick and joined firmly to the subject. A head ends in a clean, flat cut across the neck or the shoulders.
${SETTING}`;

/** For a statue: stacked layers want a stout shape with nothing hanging out over thin air. */
export const STATUE_MODEL_TEMPLATE = `${OPENING}

Subject: {idea}

The sculpture is one solid free-standing statue, complete on every side, with a flat bottom it stands on. ${FRAMING}

${MATERIAL}
Form: stout, compact volume with a strong, simple outline. Keep arms, legs, tails and wings close against the body, with no gaps under or between them. Turn fine detail such as fur, hair and feathers into a few large carved shapes. Nothing thin, wispy or fragile, and no separate floating pieces.
${SETTING}`;

export const MODEL_TEMPLATES: Record<ModelUse, string> = { wall: WALL_MODEL_TEMPLATE, statue: STATUE_MODEL_TEMPLATE };

/** The words for ChatGPT: a picture of the subject that an image-to-3D site can turn into a clean solid. */
export function buildModelPrompt(idea: string, use: ModelUse): string {
  const subject = cleanIdea(idea) || 'describe the subject here';
  return MODEL_TEMPLATES[use].split('{idea}').join(subject);
}

/**
 * Subjects that come out of an image-to-3D site as a clean solid and slice well: a head or a stout
 * body, bold forms, hair and fur as a few big shapes, nothing thin sticking out.
 */
export const MODEL_IDEAS: Record<ModelUse, SubjectIdea[]> = {
  wall: [
    { label: 'Man in sunglasses', idea: 'the head and neck of a man wearing thick-framed sunglasses, looking straight ahead, mouth closed, short hair as one smooth shape' },
    { label: 'Woman, hair up', idea: 'the head and neck of a woman looking straight ahead, eyes closed and calm, her hair up in one smooth bun' },
    { label: 'Bearded bust', idea: 'a classical bust of a bearded man, head and shoulders, the beard and hair as big carved curls' },
    { label: 'Bulldog', idea: 'the head and neck of an English bulldog, grumpy, with big jowls and heavy folds' },
    { label: 'Horse', idea: 'the head and neck of a horse, ears forward, the mane as a few big locks lying against the neck' },
    { label: 'Lion', idea: 'the head of a lion with its mouth closed, the mane as large flowing locks' },
    { label: 'Eagle', idea: 'the head and neck of a bald eagle, beak closed, the feathers as a few broad layered shapes' },
    { label: 'Gorilla', idea: 'the head and shoulders of a gorilla, with a heavy brow and its mouth closed' }
  ],
  statue: [
    { label: 'Sitting bear', idea: 'a bear sitting upright, stout and rounded, its paws resting on its belly' },
    { label: 'Owl', idea: 'an owl perched upright with its wings folded, the feathers as a few broad shapes' },
    { label: 'Sitting cat', idea: 'a cat sitting upright with its tail wrapped around its feet' },
    { label: 'Figure in a coat', idea: 'a standing figure in a long heavy coat that reaches the ground, arms at the sides' },
    { label: 'Whale', idea: 'a humpback whale resting on its belly, stout and rounded, flippers tucked close' },
    { label: 'Bust on a base', idea: 'the head and shoulders of a man on a broad square base, short hair as one smooth shape' }
  ]
};

/** A site that turns a picture into a 3D model, opened in its own tab. */
export interface ModelMaker {
  id: string;
  name: string;
  url: string;
}

/**
 * Image-to-3D sites, checked in December 2026: Hunyuan 3D (Tencent) and Tripo had free tiers with
 * limits, and Meshy let only paid plans download models made with its current engine. Allowances
 * like these come and go, so the app names the sites, says so, and quotes no numbers.
 */
export const MODEL_MAKERS: ModelMaker[] = [
  { id: 'hunyuan', name: 'Hunyuan 3D', url: 'https://hy3d.tencent.ai/' },
  { id: 'tripo', name: 'Tripo', url: 'https://www.tripo3d.ai/' },
  { id: 'meshy', name: 'Meshy', url: 'https://www.meshy.ai/' }
];

/** The file types to ask a maker for, as the app reads them. */
export const MODEL_FILE_TYPES = 'GLB, OBJ or STL';
