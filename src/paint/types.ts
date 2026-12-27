/** The outline of a painted portrait's backer board. 'tall' is 4 by 5. */
export type PaintShape = 'circle' | 'square' | 'tall';

/** What part of the photo becomes the piece, in shares of the photo. */
export interface Frame {
  /** The piece's middle, from the photo's left and top. */
  x: number;
  y: number;
  /** The piece's width as a share of the photo's width. Over 1, the piece reaches past the photo. */
  size: number;
}

export interface PaintSettings {
  /** Plates in the stack, the outline included and the backer board not. */
  layers: number;
  shape: PaintShape;
  /** Null frames the subject by itself, from the face and the cutout. */
  frame: Frame | null;
  /** Paint colours from the darkest layer to the lightest, as hex. Layers in between are mixed. */
  ramp: string[];
  /** The backer board's colour. */
  backer: string;
  /** How much outlines are rounded: 0 leaves the photo's own edges, 1 is the usual amount. */
  round: number;
  /** Smallest piece to cut, in inches across. Pieces around the eyes and mouth may be about two thirds of that. */
  smallest: number;
  /** The highest a held-low part (clothes) may reach, as a share of the stack. */
  clothes: number;
  /** How much broad light and shade is evened out, 0 to 1. */
  even: number;
  /** The router bit or laser line that cuts it, in inches. */
  bit: number;
}

/** A photo ready to work from: its brightness, 0 to 1. */
export interface Photo {
  width: number;
  height: number;
  light: Float32Array;
}

/** A face, in shares of the photo's width (x) and height (y). `scale` is about the distance between the eyes, as a share of the width. */
export interface Face {
  eyes: [{ x: number; y: number }, { x: number; y: number }];
  nose: { x: number; y: number };
  mouth: { x: number; y: number };
  ears: [{ x: number; y: number }, { x: number; y: number }];
  /** Middle of the face. */
  middle: { x: number; y: number };
  scale: number;
  score: number;
}
