import type { EntityState } from "./model";
import { svgIcon } from "./redisplay";

export const SPEAKER_ID_ENTITIES = {
  lastSpeaker: "sensor.speaker_id_last_speaker",
  person: "select.speaker_id_person",
  satellite: "select.speaker_id_satellite",
  samples: "number.speaker_id_samples",
  startEnrollment: "button.speaker_id_start_enrollment",
  stopEnrollment: "button.speaker_id_stop_enrollment",
  enrollment: "sensor.speaker_id_enrollment",
  calibration: "sensor.speaker_id_calibration",
} as const;

export type LastSpeakerKind = "recognized" | "probable" | "unknown" | "unavailable";

export interface LastSpeakerView {
  kind: LastSpeakerKind;
  name?: string;
  label: string;
  score?: number;
  scorePercent?: number;
  speechSeconds?: number;
}

export interface SpeakerIdPersonView {
  entityId: string;
  options: string[];
  value: string;
}

export interface SpeakerIdSamplesView {
  entityId: string;
  min: number;
  max: number;
  step: number;
  value: number;
}

export interface SpeakerIdEnrollmentView {
  state: string;
  recording: boolean;
  done?: number;
  count?: number;
  name?: string;
  satellite?: string;
  isThisSatellite: boolean;
  canStop: boolean;
}

export type CalibrationTone = "ok" | "warn" | "muted" | "busy" | "error";

export interface SpeakerIdCalibrationView {
  state: string;
  label: string;
  tone: CalibrationTone;
}

export interface SpeakerIdView {
  lastSpeaker: LastSpeakerView;
  person?: SpeakerIdPersonView;
  samples?: SpeakerIdSamplesView;
  satelliteOption?: string;
  hasSatelliteSelect: boolean;
  canStart: boolean;
  starting: boolean;
  enrollment?: SpeakerIdEnrollmentView;
  calibration?: SpeakerIdCalibrationView;
  error?: string;
}

export interface SpeakerIdInput {
  states: Record<string, EntityState | undefined>;
  assistEntityId?: string;
  deviceName?: string;
  selectedPerson?: string;
  starting?: boolean;
  calibrating?: boolean;
  calibrationError?: string;
  enrollmentError?: string;
}

export interface SpeakerIdServiceCall {
  domain: string;
  service: string;
  data?: Record<string, unknown>;
  target?: Record<string, unknown>;
}

export type SpeakerIdCallService = (
  domain: string,
  service: string,
  data?: Record<string, unknown>,
  target?: Record<string, unknown>,
) => Promise<unknown> | unknown;

export interface SpeakerIdHandlers {
  onSelectPerson?: (person: string) => void;
  onChangeSamples?: (value: number) => void;
  onStartEnrollment: (person: string, satelliteOption: string) => void;
  onStopEnrollment: () => void;
}

export interface HeaderSpeakerBadge {
  label: string;
  probable: boolean;
  title: string;
}

export interface EnrollmentTrackerState {
  phase: "idle" | "recording";
  tracking: boolean;
  manualStop: boolean;
  lastDone: number;
  calibrating: boolean;
  calibrationError?: string;
}

const INVALID_STATES = new Set(["", "unknown", "unavailable", "none", "null"]);
const PERSON_PATH =
  "M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z";

interface Bindings {
  view: SpeakerIdView;
  handlers: SpeakerIdHandlers;
}

const bindingsFor = new WeakMap<HTMLElement, Bindings>();

/** True when Assist Speaker ID is installed (anchor entity exists in hass.states). */
export function isSpeakerIdInstalled(states: Record<string, EntityState | undefined>): boolean {
  return states[SPEAKER_ID_ENTITIES.lastSpeaker] != null;
}

/**
 * Match this card's assist_satellite entity against select.speaker_id_satellite options.
 * Prefers friendly_name from hass.states[assistEntityId], with fallbacks to entity_id and device name.
 */
export function matchSatelliteOption(
  assistEntityId: string | undefined,
  states: Record<string, EntityState | undefined>,
  deviceName?: string,
): string | undefined {
  const selectEntity = states[SPEAKER_ID_ENTITIES.satellite];
  if (!selectEntity) return undefined;
  const options = stringArray(selectEntity.attributes?.options);
  if (options.length === 0) return undefined;

  const friendly = assistEntityId ? validText(states[assistEntityId]?.attributes?.friendly_name) : undefined;
  const candidates = [friendly, assistEntityId, validText(deviceName)].filter(
    (item): item is string => typeof item === "string" && item.length > 0,
  );
  for (const candidate of candidates) {
    const exact = options.find((option) => option === candidate);
    if (exact) return exact;
    const lower = candidate.trim().toLowerCase();
    const insensitive = options.find((option) => option.trim().toLowerCase() === lower);
    if (insensitive) return insensitive;
  }
  return undefined;
}

/** True when an active enrollment's satellite attribute refers to this card's satellite. */
export function enrollmentMatchesSatellite(
  enrollmentSatellite: string | undefined,
  satelliteOption: string | undefined,
  assistEntityId: string | undefined,
  states: Record<string, EntityState | undefined>,
  deviceName?: string,
): boolean {
  const target = validText(enrollmentSatellite);
  if (!target) return false;
  const normalizedTarget = target.toLowerCase();
  const friendly = assistEntityId ? validText(states[assistEntityId]?.attributes?.friendly_name) : undefined;
  const candidates = [satelliteOption, friendly, assistEntityId, validText(deviceName)];
  return candidates.some((item) => typeof item === "string" && item.trim().toLowerCase() === normalizedTarget);
}

/** Build the Speaker ID view model, or undefined when Assist Speaker ID is not installed. */
export function buildSpeakerId(input: SpeakerIdInput): SpeakerIdView | undefined {
  const lastEntity = input.states[SPEAKER_ID_ENTITIES.lastSpeaker];
  if (!lastEntity) return undefined;

  const lastSpeaker = parseLastSpeaker(lastEntity);
  const hasSatelliteSelect = input.states[SPEAKER_ID_ENTITIES.satellite] != null;
  const satelliteOption = matchSatelliteOption(input.assistEntityId, input.states, input.deviceName);
  const person = buildPerson(input.states[SPEAKER_ID_ENTITIES.person], input.selectedPerson);
  const samples = buildSamples(input.states[SPEAKER_ID_ENTITIES.samples]);
  const enrollment = buildEnrollment(
    input.states[SPEAKER_ID_ENTITIES.enrollment],
    input.states[SPEAKER_ID_ENTITIES.stopEnrollment],
    satelliteOption,
    input.assistEntityId,
    input.states,
    input.deviceName,
  );
  const calibration = buildCalibration(
    input.states[SPEAKER_ID_ENTITIES.calibration],
    Boolean(input.calibrating),
    input.calibrationError,
  );

  const startButton = input.states[SPEAKER_ID_ENTITIES.startEnrollment];
  const startAvailable = startButton?.state?.trim().toLowerCase() !== "unavailable";
  const starting = Boolean(input.starting);
  const canStart = Boolean(
    person &&
      person.value &&
      satelliteOption &&
      startAvailable &&
      !enrollment?.recording &&
      !starting,
  );

  const view: SpeakerIdView = {
    lastSpeaker,
    hasSatelliteSelect,
    canStart,
    starting,
  };
  if (person) view.person = person;
  if (samples) view.samples = samples;
  if (satelliteOption) view.satelliteOption = satelliteOption;
  if (enrollment) view.enrollment = enrollment;
  if (calibration) view.calibration = calibration;
  if (input.enrollmentError) view.error = input.enrollmentError;
  return view;
}

/** Compact header badge data when a speaker is recognized or probable; undefined otherwise. */
export function headerSpeakerBadge(view: SpeakerIdView | undefined): HeaderSpeakerBadge | undefined {
  if (!view) return undefined;
  const { lastSpeaker } = view;
  if (lastSpeaker.kind !== "recognized" && lastSpeaker.kind !== "probable") return undefined;
  const title =
    lastSpeaker.scorePercent !== undefined
      ? `Last speaker: ${lastSpeaker.label} (${lastSpeaker.scorePercent}%)`
      : `Last speaker: ${lastSpeaker.label}`;
  return {
    label: lastSpeaker.label,
    probable: lastSpeaker.kind === "probable",
    title,
  };
}

/** Ordered service calls to enroll a voiceprint for a person on this card's satellite. */
export function enrollmentStartCalls(person: string, satelliteOption: string): SpeakerIdServiceCall[] {
  return [
    {
      domain: "select",
      service: "select_option",
      data: { option: person },
      target: { entity_id: SPEAKER_ID_ENTITIES.person },
    },
    {
      domain: "select",
      service: "select_option",
      data: { option: satelliteOption },
      target: { entity_id: SPEAKER_ID_ENTITIES.satellite },
    },
    {
      domain: "button",
      service: "press",
      target: { entity_id: SPEAKER_ID_ENTITIES.startEnrollment },
    },
  ];
}

export function enrollmentStopCall(): SpeakerIdServiceCall {
  return {
    domain: "button",
    service: "press",
    target: { entity_id: SPEAKER_ID_ENTITIES.stopEnrollment },
  };
}

export function samplesSetCall(value: number): SpeakerIdServiceCall {
  return {
    domain: "number",
    service: "set_value",
    data: { value },
    target: { entity_id: SPEAKER_ID_ENTITIES.samples },
  };
}

export function calibrateCall(): SpeakerIdServiceCall {
  return {
    domain: "speaker_id",
    service: "calibrate",
    data: { apply: true },
  };
}

export async function runStartEnrollment(
  callService: SpeakerIdCallService,
  person: string,
  satelliteOption: string,
): Promise<void> {
  for (const call of enrollmentStartCalls(person, satelliteOption)) {
    await Promise.resolve(callService(call.domain, call.service, call.data, call.target));
  }
}

export async function runCalibration(callService: SpeakerIdCallService): Promise<void> {
  const call = calibrateCall();
  await Promise.resolve(callService(call.domain, call.service, call.data, call.target));
}

export function createEnrollmentTracker(): EnrollmentTrackerState {
  return {
    phase: "idle",
    tracking: false,
    manualStop: false,
    lastDone: 0,
    calibrating: false,
  };
}

export function markEnrollmentStarted(state: EnrollmentTrackerState): EnrollmentTrackerState {
  return {
    ...state,
    tracking: true,
    manualStop: false,
    lastDone: 0,
    calibrationError: undefined,
  };
}

export function markEnrollmentStartFailed(state: EnrollmentTrackerState): EnrollmentTrackerState {
  return {
    ...state,
    tracking: state.phase === "recording" ? state.tracking : false,
  };
}

export function markEnrollmentStopped(state: EnrollmentTrackerState): EnrollmentTrackerState {
  return {
    ...state,
    manualStop: true,
  };
}

/**
 * Advance enrollment tracking on each state update.
 * Emits `shouldCalibrate: true` once when a tracked enrollment transitions from
 * "recording" to "idle" without manual cancellation and with done > 0.
 */
export function stepEnrollmentTracker(
  state: EnrollmentTrackerState,
  enrollment: SpeakerIdEnrollmentView | undefined,
): { next: EnrollmentTrackerState; shouldCalibrate: boolean } {
  if (!enrollment) return { next: state, shouldCalibrate: false };

  if (enrollment.recording) {
    const tracking = state.tracking || enrollment.isThisSatellite;
    if (state.phase !== "recording") {
      return {
        next: {
          ...state,
          phase: "recording",
          tracking,
          manualStop: state.tracking ? state.manualStop : false,
          lastDone: enrollment.done ?? 0,
          calibrationError: undefined,
        },
        shouldCalibrate: false,
      };
    }
    return {
      next: {
        ...state,
        tracking,
        lastDone: enrollment.done !== undefined ? enrollment.done : state.lastDone,
      },
      shouldCalibrate: false,
    };
  }

  if (state.phase === "recording") {
    const isIdle = enrollment.state.trim().toLowerCase() === "idle";
    const completedDone = enrollment.done !== undefined ? enrollment.done : state.lastDone;
    const shouldCalibrate = isIdle && state.tracking && !state.manualStop && completedDone > 0;
    const next: EnrollmentTrackerState = {
      phase: "idle",
      tracking: false,
      manualStop: false,
      lastDone: 0,
      calibrating: shouldCalibrate ? true : state.calibrating,
    };
    if (!shouldCalibrate && state.calibrationError) next.calibrationError = state.calibrationError;
    return { next, shouldCalibrate };
  }

  return { next: state, shouldCalibrate: false };
}

export const speakerIdCss = `
.rd-speaker-id {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  color: var(--primary-text-color);
}
.rd-speaker-id [hidden] {
  display: none !important;
}
.rd-speaker-id-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rd-speaker-id-heading {
  color: var(--secondary-text-color);
  font-size: 0.92rem;
  font-weight: 600;
  line-height: 1.3;
}
.rd-speaker-id-calibration {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 0.76rem;
  font-weight: 600;
  line-height: 1.3;
  background: color-mix(in srgb, var(--primary-text-color) 8%, transparent);
  color: var(--secondary-text-color);
}
.rd-speaker-id-calibration.is-ok {
  background: color-mix(in srgb, var(--success-color, #2e7d32) 18%, transparent);
  color: var(--success-color, #2e7d32);
}
.rd-speaker-id-calibration.is-warn {
  background: color-mix(in srgb, var(--warning-color, #f6c343) 20%, transparent);
  color: var(--warning-color, #d99b00);
}
.rd-speaker-id-calibration.is-busy {
  background: color-mix(in srgb, var(--primary-color) 16%, transparent);
  color: var(--primary-color);
}
.rd-speaker-id-calibration.is-error {
  background: color-mix(in srgb, var(--error-color, #ba1a1a) 16%, transparent);
  color: var(--error-color, #ba1a1a);
}
.rd-speaker-id-last {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
}
.rd-speaker-id-last-main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.rd-speaker-id-icon {
  display: grid;
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  color: var(--secondary-text-color);
}
.rd-speaker-id-last-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.rd-speaker-id-kicker {
  color: var(--secondary-text-color);
  font-size: 0.76rem;
  font-weight: 500;
  line-height: 1.2;
}
.rd-speaker-id-value {
  font-size: 1rem;
  font-weight: 500;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rd-speaker-id-value.is-probable {
  font-style: italic;
}
.rd-speaker-id-value.is-muted {
  color: var(--secondary-text-color);
  font-weight: 400;
}
.rd-speaker-id-score {
  flex: 0 0 auto;
  color: var(--secondary-text-color);
  font-size: 0.86rem;
  font-variant-numeric: tabular-nums;
}
.rd-speaker-id-enroll {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rd-speaker-id-controls {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
.rd-speaker-id-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  margin: 0;
}
.rd-speaker-id-person-field {
  flex: 1 1 140px;
}
.rd-speaker-id-samples-field {
  flex: 0 0 74px;
}
.rd-speaker-id-label {
  color: var(--secondary-text-color);
  font-size: 0.84rem;
  font-weight: 500;
  line-height: 1.2;
}
.rd-speaker-id-control {
  position: relative;
  display: block;
  min-width: 0;
}
.rd-speaker-id-select,
.rd-speaker-id-samples {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 38px;
  margin: 0;
  border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
  border-radius: 12px;
  background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
  color: var(--primary-text-color);
  font: inherit;
  font-size: 0.95rem;
  font-weight: 500;
  line-height: 1.25;
}
.rd-speaker-id-select {
  appearance: none;
  -webkit-appearance: none;
  padding: 0 32px 0 12px;
  cursor: pointer;
}
.rd-speaker-id-samples {
  padding: 0 10px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.rd-speaker-id-select:focus-visible,
.rd-speaker-id-samples:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}
.rd-speaker-id-mark {
  position: absolute;
  top: 50%;
  right: 12px;
  width: 7px;
  height: 7px;
  margin-top: -5px;
  border-right: 2px solid var(--secondary-text-color);
  border-bottom: 2px solid var(--secondary-text-color);
  transform: rotate(45deg);
  pointer-events: none;
}
.rd-speaker-id-start,
.rd-speaker-id-stop {
  flex: 0 0 auto;
  height: 38px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  font: inherit;
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
}
.rd-speaker-id-start {
  background: var(--primary-color);
  color: var(--text-primary-color, #fff);
}
.rd-speaker-id-start:disabled,
.rd-speaker-id-stop:disabled {
  opacity: 0.45;
  cursor: default;
}
.rd-speaker-id-stop {
  background: color-mix(in srgb, var(--error-color, #ba1a1a) 16%, transparent);
  color: var(--error-color, #ba1a1a);
}
.rd-speaker-id-start:focus-visible,
.rd-speaker-id-stop:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}
.rd-speaker-id-recording {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--primary-color) 10%, transparent);
}
.rd-speaker-id-recording-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.rd-speaker-id-recording-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 0.92rem;
  font-weight: 600;
}
.rd-speaker-id-dot {
  width: 8px;
  height: 8px;
  flex: 0 0 auto;
  border-radius: 999px;
  background: var(--error-color, #ba1a1a);
}
.rd-speaker-id-recording-count {
  flex: 0 0 auto;
  font-size: 0.88rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--secondary-text-color);
}
.rd-speaker-id-track {
  height: 5px;
  border-radius: 999px;
  background: var(--divider-color, rgba(127, 127, 127, 0.35));
  overflow: hidden;
}
.rd-speaker-id-fill {
  height: 100%;
  width: 0;
  background: var(--primary-color);
  transition: width 160ms ease;
}
.rd-speaker-id-recording-actions {
  display: flex;
  justify-content: flex-end;
}
.rd-speaker-id-note {
  margin: 0;
  color: var(--secondary-text-color);
  font-size: 0.82rem;
  line-height: 1.3;
}
.rd-speaker-id-note.is-error {
  color: var(--error-color, #ba1a1a);
}
`;

export function renderSpeakerId(
  parent: HTMLElement,
  view: SpeakerIdView | undefined,
  handlers: SpeakerIdHandlers,
): void {
  if (!view) {
    bindingsFor.delete(parent);
    parent.replaceChildren();
    return;
  }
  bindingsFor.set(parent, { view, handlers });
  let section = findSection(parent);
  if (!section) {
    section = createSection(parent);
    parent.replaceChildren(section);
  }
  patchSection(section, view);
}

function createSection(parent: HTMLElement): HTMLElement {
  const root = el("section", "rd-speaker-id");
  root.setAttribute("aria-label", "Speaker ID");

  const header = el("div", "rd-speaker-id-header");
  const heading = text("span", "rd-speaker-id-heading", "Speaker ID");
  const calibration = text("span", "rd-speaker-id-calibration", "");
  calibration.hidden = true;
  header.append(heading, calibration);

  const last = el("div", "rd-speaker-id-last");
  const lastMain = el("div", "rd-speaker-id-last-main");
  const icon = svgIcon(PERSON_PATH, "rd-speaker-id-icon");
  const lastCopy = el("div", "rd-speaker-id-last-copy");
  const kicker = text("span", "rd-speaker-id-kicker", "Last speaker");
  const value = text("span", "rd-speaker-id-value", "");
  lastCopy.append(kicker, value);
  lastMain.append(icon, lastCopy);
  const score = text("span", "rd-speaker-id-score", "");
  score.hidden = true;
  last.append(lastMain, score);

  const enroll = el("div", "rd-speaker-id-enroll");

  const recording = el("div", "rd-speaker-id-recording");
  recording.hidden = true;
  const recordingTop = el("div", "rd-speaker-id-recording-top");
  const recordingLabel = el("span", "rd-speaker-id-recording-label");
  const dot = el("span", "rd-speaker-id-dot");
  dot.setAttribute("aria-hidden", "true");
  const recordingText = text("span", "rd-speaker-id-recording-text", "");
  recordingLabel.append(dot, recordingText);
  const recordingCount = text("span", "rd-speaker-id-recording-count", "");
  recordingTop.append(recordingLabel, recordingCount);
  const track = el("div", "rd-speaker-id-track");
  const fill = el("div", "rd-speaker-id-fill");
  track.append(fill);
  const recordingActions = el("div", "rd-speaker-id-recording-actions");
  const stopBtn = document.createElement("button");
  stopBtn.type = "button";
  stopBtn.className = "rd-speaker-id-stop";
  stopBtn.textContent = "Stop";
  stopBtn.setAttribute("aria-label", "Stop voiceprint enrollment");
  stopBtn.addEventListener("click", () => {
    if (stopBtn.disabled) return;
    bindingsFor.get(parent)?.handlers.onStopEnrollment();
  });
  recordingActions.append(stopBtn);
  recording.append(recordingTop, track, recordingActions);

  const controls = el("div", "rd-speaker-id-controls");
  const personField = el("label", "rd-speaker-id-field rd-speaker-id-person-field");
  personField.append(text("span", "rd-speaker-id-label", "Enroll voice"));
  const selectWrap = el("span", "rd-speaker-id-control");
  const select = document.createElement("select");
  select.className = "rd-speaker-id-select";
  select.setAttribute("aria-label", "Person to enroll");
  select.addEventListener("change", () => {
    bindingsFor.get(parent)?.handlers.onSelectPerson?.(select.value);
  });
  const mark = el("span", "rd-speaker-id-mark");
  mark.setAttribute("aria-hidden", "true");
  selectWrap.append(select, mark);
  personField.append(selectWrap);

  const samplesField = el("label", "rd-speaker-id-field rd-speaker-id-samples-field");
  samplesField.hidden = true;
  samplesField.append(text("span", "rd-speaker-id-label", "Samples"));
  const samplesInput = document.createElement("input");
  samplesInput.type = "number";
  samplesInput.className = "rd-speaker-id-samples";
  samplesInput.setAttribute("aria-label", "Enrollment samples");
  samplesInput.addEventListener("change", () => {
    const bindings = bindingsFor.get(parent);
    const spec = bindings?.view.samples;
    if (!bindings || !spec) return;
    const raw = Number(samplesInput.value);
    if (!Number.isFinite(raw)) {
      samplesInput.value = String(spec.value);
      return;
    }
    const clamped = Math.min(Math.max(raw, spec.min), spec.max);
    samplesInput.value = String(clamped);
    bindings.handlers.onChangeSamples?.(clamped);
  });
  samplesField.append(samplesInput);

  const startBtn = document.createElement("button");
  startBtn.type = "button";
  startBtn.className = "rd-speaker-id-start";
  startBtn.textContent = "Record";
  startBtn.setAttribute("aria-label", "Record voiceprint");
  startBtn.addEventListener("click", () => {
    if (startBtn.disabled) return;
    const bindings = bindingsFor.get(parent);
    if (!bindings) return;
    const person = select.value || bindings.view.person?.value || "";
    const sat = bindings.view.satelliteOption;
    if (!person || !sat) return;
    bindings.handlers.onStartEnrollment(person, sat);
  });

  controls.append(personField, samplesField, startBtn);

  const note = text("p", "rd-speaker-id-note", "");
  note.hidden = true;

  enroll.append(recording, controls, note);
  root.append(header, last, enroll);
  return root;
}

function patchSection(root: HTMLElement, view: SpeakerIdView): void {
  const cal = findClass(root, "rd-speaker-id-calibration");
  if (cal) {
    if (view.calibration) {
      cal.hidden = false;
      cal.className = `rd-speaker-id-calibration is-${view.calibration.tone}`;
      if (cal.textContent !== view.calibration.label) cal.textContent = view.calibration.label;
    } else {
      cal.hidden = true;
    }
  }

  const value = findClass(root, "rd-speaker-id-value");
  if (value) {
    if (value.textContent !== view.lastSpeaker.label) value.textContent = view.lastSpeaker.label;
    const extra =
      view.lastSpeaker.kind === "probable"
        ? " is-probable"
        : view.lastSpeaker.kind === "unknown" || view.lastSpeaker.kind === "unavailable"
          ? " is-muted"
          : "";
    value.className = `rd-speaker-id-value${extra}`;
  }

  const score = findClass(root, "rd-speaker-id-score");
  if (score) {
    const showScore =
      view.lastSpeaker.scorePercent !== undefined &&
      (view.lastSpeaker.kind === "recognized" || view.lastSpeaker.kind === "probable");
    score.hidden = !showScore;
    if (showScore) {
      const scoreText = `${view.lastSpeaker.scorePercent}%`;
      if (score.textContent !== scoreText) score.textContent = scoreText;
    }
  }

  const isRecording = Boolean(view.enrollment?.recording);
  const enroll = findClass(root, "rd-speaker-id-enroll");
  const showEnroll = isRecording || Boolean(view.person);
  if (enroll) enroll.hidden = !showEnroll;

  const recording = findClass(root, "rd-speaker-id-recording");
  if (recording) recording.hidden = !isRecording;
  if (isRecording && view.enrollment) {
    const recText = findClass(root, "rd-speaker-id-recording-text");
    if (recText) {
      const targetName = view.enrollment.name ? `Recording ${view.enrollment.name}` : "Recording";
      const suffix =
        view.enrollment.satellite && !view.enrollment.isThisSatellite
          ? ` (${view.enrollment.satellite})`
          : "";
      const label = `${targetName}${suffix}`;
      if (recText.textContent !== label) recText.textContent = label;
    }
    const recCount = findClass(root, "rd-speaker-id-recording-count");
    if (recCount) {
      const countText =
        view.enrollment.done !== undefined && view.enrollment.count !== undefined
          ? `${view.enrollment.done} / ${view.enrollment.count}`
          : view.enrollment.done !== undefined
            ? String(view.enrollment.done)
            : "";
      if (recCount.textContent !== countText) recCount.textContent = countText;
    }
    const track = findClass(root, "rd-speaker-id-track");
    const fill = findClass(root, "rd-speaker-id-fill");
    const hasProgress = view.enrollment.count !== undefined && view.enrollment.count > 0;
    if (track) track.hidden = !hasProgress;
    if (fill && hasProgress) {
      const ratio = Math.min(Math.max((view.enrollment.done ?? 0) / (view.enrollment.count as number), 0), 1);
      if (fill.style) fill.style.width = `${Math.round(ratio * 100)}%`;
    }
    const stopBtn = findClass(root, "rd-speaker-id-stop") as HTMLButtonElement | undefined;
    if (stopBtn) stopBtn.disabled = !view.enrollment.canStop;
  }

  const controls = findClass(root, "rd-speaker-id-controls");
  const showControls = !isRecording && Boolean(view.person);
  if (controls) controls.hidden = !showControls;

  if (showControls && view.person) {
    const select = findClass(root, "rd-speaker-id-select") as HTMLSelectElement | undefined;
    if (select && !isOpen(select)) {
      writeOptions(select, view.person.options, view.person.value);
    }

    const samplesField = findClass(root, "rd-speaker-id-samples-field");
    if (samplesField) samplesField.hidden = !view.samples;
    if (view.samples) {
      const samplesInput = findClass(root, "rd-speaker-id-samples") as HTMLInputElement | undefined;
      if (samplesInput && !isOpen(samplesInput)) {
        samplesInput.min = String(view.samples.min);
        samplesInput.max = String(view.samples.max);
        samplesInput.step = String(view.samples.step);
        if (samplesInput.value !== String(view.samples.value)) {
          samplesInput.value = String(view.samples.value);
        }
      }
    }

    const startBtn = findClass(root, "rd-speaker-id-start") as HTMLButtonElement | undefined;
    if (startBtn) {
      startBtn.disabled = !view.canStart;
      const startText = view.starting ? "Starting…" : "Record";
      if (startBtn.textContent !== startText) startBtn.textContent = startText;
    }
  }

  const note = findClass(root, "rd-speaker-id-note");
  if (note) {
    if (view.error) {
      note.hidden = false;
      note.className = "rd-speaker-id-note is-error";
      if (note.textContent !== view.error) note.textContent = view.error;
    } else if (showControls && view.hasSatelliteSelect && !view.satelliteOption) {
      note.hidden = false;
      note.className = "rd-speaker-id-note";
      const msg = "Satellite not available in Speaker ID";
      if (note.textContent !== msg) note.textContent = msg;
    } else {
      note.hidden = true;
    }
  }
}

function parseLastSpeaker(entity: EntityState): LastSpeakerView {
  const rawState = (entity.state ?? "").trim();
  const lower = rawState.toLowerCase();
  const attrs = entity.attributes ?? {};
  const score = validScore(attrs.score);
  const scorePercent = score !== undefined ? Math.round(score * 100) : undefined;
  const speechSeconds = validPositiveNumber(attrs.speech_seconds);

  const extra: Partial<LastSpeakerView> = {};
  if (score !== undefined) extra.score = score;
  if (scorePercent !== undefined) extra.scorePercent = scorePercent;
  if (speechSeconds !== undefined) extra.speechSeconds = speechSeconds;

  if (rawState.length > 0 && !INVALID_STATES.has(lower)) {
    return {
      kind: "recognized",
      name: rawState,
      label: rawState,
      ...extra,
    };
  }

  if (lower === "unavailable") {
    return {
      kind: "unavailable",
      label: "Unavailable",
      ...extra,
    };
  }

  const probableName =
    validText(attrs.probable_name) ??
    validText(attrs.probable) ??
    (attrs.probable === true ? validText(attrs.name) ?? validText(attrs.speaker) : undefined);

  if (probableName) {
    return {
      kind: "probable",
      name: probableName,
      label: `Probably ${probableName}`,
      ...extra,
    };
  }

  return {
    kind: "unknown",
    label: "No speaker yet",
    ...extra,
  };
}

function buildPerson(
  entity: EntityState | undefined,
  selectedPerson: string | undefined,
): SpeakerIdPersonView | undefined {
  if (!entity) return undefined;
  const rawOptions = stringArray(entity.attributes?.options);
  const stateValue = validText(entity.state);
  const options = rawOptions.slice();
  if (stateValue && !options.includes(stateValue)) options.unshift(stateValue);
  const value =
    selectedPerson && options.includes(selectedPerson)
      ? selectedPerson
      : stateValue && options.includes(stateValue)
        ? stateValue
        : options[0] ?? "";
  return {
    entityId: SPEAKER_ID_ENTITIES.person,
    options,
    value,
  };
}

function buildSamples(entity: EntityState | undefined): SpeakerIdSamplesView | undefined {
  if (!entity) return undefined;
  const attrs = entity.attributes ?? {};
  const min = numberAttr(attrs, "min", 1);
  const max = numberAttr(attrs, "max", 50);
  const step = numberAttr(attrs, "step", 1);
  const parsed = numericState(entity.state);
  return {
    entityId: SPEAKER_ID_ENTITIES.samples,
    min,
    max,
    step,
    value: parsed !== null ? parsed : 10,
  };
}

function buildEnrollment(
  entity: EntityState | undefined,
  stopButton: EntityState | undefined,
  satelliteOption: string | undefined,
  assistEntityId: string | undefined,
  states: Record<string, EntityState | undefined>,
  deviceName: string | undefined,
): SpeakerIdEnrollmentView | undefined {
  if (!entity) return undefined;
  const state = (entity.state ?? "").trim();
  const recording = state.toLowerCase() === "recording";
  const attrs = entity.attributes ?? {};
  const done = nonNegativeNumber(attrs.done);
  const count = validPositiveNumber(attrs.count);
  const name = validText(attrs.name);
  const satellite = validText(attrs.satellite);
  const isThisSatellite = enrollmentMatchesSatellite(
    satellite,
    satelliteOption,
    assistEntityId,
    states,
    deviceName,
  );
  const canStop = stopButton?.state?.trim().toLowerCase() !== "unavailable";
  const view: SpeakerIdEnrollmentView = {
    state,
    recording,
    isThisSatellite,
    canStop,
  };
  if (done !== undefined) view.done = done;
  if (count !== undefined) view.count = count;
  if (name) view.name = name;
  if (satellite) view.satellite = satellite;
  return view;
}

function buildCalibration(
  entity: EntityState | undefined,
  calibrating: boolean,
  calibrationError: string | undefined,
): SpeakerIdCalibrationView | undefined {
  if (calibrating) {
    return { state: "calibrating", label: "Calibrating…", tone: "busy" };
  }
  if (calibrationError) {
    return { state: "error", label: calibrationError, tone: "error" };
  }
  if (!entity) return undefined;
  const raw = (entity.state ?? "").trim();
  const lower = raw.toLowerCase();
  if (INVALID_STATES.has(lower)) return undefined;
  if (lower === "separable") return { state: lower, label: "Separable", tone: "ok" };
  if (lower === "overlap") return { state: lower, label: "Overlap", tone: "warn" };
  if (lower === "no_voices") return { state: lower, label: "No voices", tone: "muted" };
  const label = raw.replace(/_/g, " ");
  return {
    state: raw,
    label: label.charAt(0).toUpperCase() + label.slice(1),
    tone: "muted",
  };
}

function writeOptions(select: HTMLSelectElement, options: readonly string[], value: string): void {
  const signature = JSON.stringify(options);
  if (select.dataset.options !== signature) {
    select.replaceChildren(
      ...options.map((option) => {
        const node = document.createElement("option");
        node.value = option;
        node.textContent = option;
        return node;
      }),
    );
    select.dataset.options = signature;
  }
  if (select.value !== value) select.value = value;
}

function isOpen(element: HTMLElement): boolean {
  const root = element.getRootNode();
  if (!("activeElement" in root)) return false;
  return (root as Document | ShadowRoot).activeElement === element;
}

function findSection(parent: HTMLElement): HTMLElement | undefined {
  for (const child of parent.children) {
    if (hasClass(child as HTMLElement, "rd-speaker-id")) return child as HTMLElement;
  }
  return undefined;
}

function findClass(root: HTMLElement, className: string): HTMLElement | undefined {
  if (hasClass(root, className)) return root;
  for (const child of root.children) {
    const found = findClass(child as HTMLElement, className);
    if (found) return found;
  }
  return undefined;
}

function hasClass(element: HTMLElement, className: string): boolean {
  const value = element.className as unknown;
  if (typeof value !== "string") return false;
  return value.split(/\s+/).includes(className);
}

function el(tag: keyof HTMLElementTagNameMap, className: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function text(tag: keyof HTMLElementTagNameMap, className: string, value: string): HTMLElement {
  const node = el(tag, className);
  node.textContent = value;
  return node;
}

function validText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || INVALID_STATES.has(trimmed.toLowerCase())) return undefined;
  return trimmed;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return [];
  return value.slice();
}

function numberAttr(attributes: Record<string, unknown>, key: string, fallback: number): number {
  const value = attributes[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function numericState(value: string | undefined): number | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) ? numeric : null;
}

function nonNegativeNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return undefined;
}

function validPositiveNumber(value: unknown): number | undefined {
  const num = nonNegativeNumber(value);
  return num !== undefined && num > 0 ? num : undefined;
}

function validScore(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (value < 0 || value > 1) return undefined;
  return value;
}
