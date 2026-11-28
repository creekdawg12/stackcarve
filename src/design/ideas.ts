/**
 * Subjects that rise well out of a panel of fins: bold, rounded forms with a clear outline and few
 * thin parts. Each fills the idea box with a description written for the ChatGPT prompt.
 */
export interface SubjectIdea {
  label: string;
  idea: string;
}

export const SUBJECT_IDEAS: SubjectIdea[] = [
  { label: 'Face, three-quarter', idea: "a woman's face in three-quarter view, eyes closed and calm, hair swept back into a few big smooth shapes" },
  { label: 'Face in profile', idea: "a man's head in side profile, with a strong brow, nose and jaw, short hair as one smooth shape" },
  { label: 'Whale tail', idea: "a whale's tail rising out of the water, flukes spread wide, seen from behind" },
  { label: 'Horse head', idea: "a horse's head and neck in three-quarter view, the mane as a few big locks" },
  { label: 'Lion', idea: "a lion's face looking straight ahead, the mane as large flowing locks" },
  { label: 'Sea turtle', idea: 'a sea turtle swimming, seen from above, flippers spread' },
  { label: 'Dancer', idea: 'a dancer mid-turn in a long flowing dress, the skirt as big sweeping folds' },
  { label: 'Oak tree', idea: 'an oak tree with a broad round crown, the crown as soft billowing clumps' }
];
