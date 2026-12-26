/** The guided path through Studio's Idea & Hook Lab: Seed, then a hook, then a body. */

export type LabStep = 1 | 2 | 3;
export type LabStepState = "done" | "current" | "todo";

export const LAB_STEPS: { n: LabStep; label: string }[] = [
  { n: 1, label: "Seed" },
  { n: 2, label: "Pick 1 of 5 Hooks" },
  { n: 3, label: "Pick 1 of 3 Bodies" },
];

export interface LabState {
  /** True while the 3 bodies are being written, or once they are there. */
  bodies: boolean;
  hooks: boolean;
  /** A body was put in the composer. */
  used: boolean;
}

export function labStep(s: LabState): LabStep {
  return s.bodies ? 3 : s.hooks ? 2 : 1;
}

export function labStepState(n: LabStep, s: LabState): LabStepState {
  const at = labStep(s);
  if (n < at || (n === 3 && s.used)) return "done";
  return n === at ? "current" : "todo";
}

/** True for the errors that mean "no AI is set up here", where a manual version is more useful than the error. */
export function aiNotSetUp(message: string): boolean {
  return /no api key saved|runs in the native app/i.test(message);
}
