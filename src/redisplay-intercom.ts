import type { SatelliteModel, SelectControl, SwitchControl, VolumeControl } from "./model";
import { formatVolumeReadout, SliderGuard, speakerMark, wireSliderGuard } from "./redisplay";

const ENABLED = "intercom enabled";
const ANSWER_MODE = "intercom answer mode";

const MODES = [
  { id: "ring", label: "Ring", match: "ring" },
  { id: "answer", label: "Answer", match: "answer automatically" },
  { id: "dnd", label: "DND", match: "do not disturb" },
] as const;

export type IntercomModeId = "off" | "ring" | "answer" | "dnd";

export interface IntercomButtonView {
  id: IntercomModeId;
  label: string;
  selected: boolean;
  disabled: boolean;
  /** Answer-mode option sent with select_option. Absent for Off and when that option is missing. */
  option?: string;
}

export interface IntercomVolumeView {
  entityId: string;
  name: string;
  min: number;
  max: number;
  step: number;
  value: number | null;
}

export interface IntercomView {
  /** Intercom volume. Absent until that entity exists. */
  volume?: IntercomVolumeView;
  /** Intercom enabled. Absent when that switch is missing. */
  enabledId?: string;
  /** True when Intercom enabled is on. Absent when the switch is missing. */
  enabledOn?: boolean;
  /** Intercom answer mode. Absent when that select is missing. */
  answerId?: string;
  buttons: IntercomButtonView[];
}

/**
 * The control card calls `switch.turn_on` or `switch.turn_off`
 * with no service data and `{ entity_id }` as the target.
 */
export type IntercomSwitchChange = (
  domain: "switch",
  service: "turn_on" | "turn_off",
  data: undefined,
  target: { entity_id: string },
) => void | Promise<unknown>;

export type IntercomVolumeChange = (entityId: string, value: number) => void;

/**
 * The control card calls `select.select_option` with `{ option }` and `{ entity_id }`.
 * `option` is the string chosen on the select.
 */
export type IntercomSelectChange = (
  domain: "select",
  service: "select_option",
  data: { option: string },
  target: { entity_id: string },
) => void;

/**
 * Intercom volume, then Off / Ring / Answer / DND.
 * Off is Intercom enabled off. The other three turn that switch on and set
 * Intercom answer mode. A button stays disabled when the entity it writes is missing.
 * Intercom do not disturb is the same answer-mode value, so it is not a separate control.
 */
export function buildIntercom(model: SatelliteModel): IntercomView | undefined {
  const enabled = findSwitch(model, ENABLED);
  const answer = findAnswer(model);
  const volume = model.volumes.find((item) => matchesName(item.name, "intercom volume"));
  if (!enabled && !answer && !volume) return undefined;
  const view: IntercomView = { buttons: buildButtons(enabled, answer) };
  if (enabled) {
    view.enabledId = enabled.entityId;
    view.enabledOn = enabled.on;
  }
  if (answer?.entityId) view.answerId = answer.entityId;
  if (volume) view.volume = volumeView(volume);
  return view;
}

export const intercomCss = `
.rd-intercom {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  min-height: 158px;
  color: var(--primary-text-color);
}
.rd-intercom-volume {
  display: flex;
  align-items: center;
  gap: 10px;
}
.rd-intercom-speaker {
  display: grid;
  width: 22px;
  height: 22px;
  color: var(--secondary-text-color);
}
.rd-intercom-speaker svg {
  width: 22px;
  height: 22px;
}
.rd-intercom-slider {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  accent-color: var(--primary-color);
  touch-action: none;
}
.rd-intercom-volume-value {
  min-width: 3.2em;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--secondary-text-color);
}
.rd-intercom-modes {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  flex: 1 1 auto;
  min-height: 112px;
}
.rd-intercom-mode {
  height: 100%;
  min-height: 112px;
  margin: 0;
  padding: 8px;
  border: 0;
  border-radius: 14px;
  background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
  color: var(--primary-text-color);
  font: inherit;
  font-size: 1.15rem;
  font-weight: 600;
  cursor: pointer;
}
.rd-intercom-mode-on {
  background: color-mix(in srgb, var(--primary-color) 22%, transparent);
  color: var(--primary-color);
}
.rd-intercom-mode-on[data-mode="off"] {
  background: color-mix(in srgb, var(--primary-text-color) 18%, transparent);
  color: var(--primary-text-color);
}
.rd-intercom-modes-off .rd-intercom-mode-on:not([data-mode="off"]) {
  background: color-mix(in srgb, var(--primary-color) 8%, transparent);
  color: var(--primary-color);
  box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--primary-color) 50%, transparent);
}
.rd-intercom-mode:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}
.rd-intercom-mode:disabled {
  cursor: default;
  opacity: 0.45;
}
`;

const pendingModeFor = new WeakMap<HTMLElement, IntercomModeId>();
const sliderGuards = new WeakMap<HTMLInputElement, SliderGuard>();

function sliderGuardFor(slider: HTMLInputElement): SliderGuard {
  let guard = sliderGuards.get(slider);
  if (!guard) {
    guard = new SliderGuard();
    sliderGuards.set(slider, guard);
  }
  return guard;
}

interface IntercomBindings {
  view: IntercomView;
  onSwitch: IntercomSwitchChange;
  onVolume?: IntercomVolumeChange;
  onSelect?: IntercomSelectChange;
}

const bindingsFor = new WeakMap<HTMLElement, IntercomBindings>();

export function renderIntercom(
  parent: HTMLElement,
  view: IntercomView | undefined,
  onSwitch: IntercomSwitchChange,
  onVolume?: IntercomVolumeChange,
  onSelect?: IntercomSelectChange,
): void {
  if (!view || view.buttons.length === 0) {
    pendingModeFor.delete(parent);
    bindingsFor.delete(parent);
    parent.replaceChildren();
    return;
  }
  const pending = pendingModeFor.get(parent);
  if (pending && view.enabledOn !== false && view.answerId) {
    pendingModeFor.delete(parent);
    const match = view.buttons.find((item) => item.id === pending);
    if (match?.option && !match.selected) {
      onSelect?.("select", "select_option", { option: match.option }, { entity_id: view.answerId });
    }
  }
  bindingsFor.set(parent, { view, onSwitch, onVolume, onSelect });
  const existing = existingSection(parent);
  if (existing) {
    paintIntercom(existing, view);
    return;
  }
  const root = document.createElement("section");
  root.className = "rd-intercom";
  root.setAttribute("aria-label", "Intercom");
  root.append(volumeRow(parent, view.volume), modeRow(parent, view));
  paintIntercom(root, view);
  parent.replaceChildren(root);
}

function existingSection(parent: HTMLElement): HTMLElement | undefined {
  for (const child of parent.children) {
    if (child.className.split(/\s+/).includes("rd-intercom")) return child as HTMLElement;
  }
  return undefined;
}

function paintIntercom(root: HTMLElement, view: IntercomView): void {
  const slider = root.querySelector(".rd-intercom-slider") as HTMLInputElement | null;
  const readout = root.querySelector(".rd-intercom-volume-value");
  if (slider) {
    const guard = sliderGuardFor(slider);
    const volume = view.volume;
    if (volume) {
      if (slider.dataset.entity && slider.dataset.entity !== volume.entityId) {
        guard.reset();
      }
      slider.disabled = false;
      if (!guard.shouldHold(volume.value)) {
        slider.min = String(volume.min);
        slider.max = String(volume.max);
        slider.step = String(volume.step);
        slider.value = String(volume.value ?? volume.min);
        slider.dataset.entity = volume.entityId;
        if (readout) readout.textContent = volume.value === null ? "" : formatVolumeReadout(volume.value, volume.max);
      }
    } else {
      guard.reset();
      slider.disabled = true;
      delete slider.dataset.entity;
      if (readout) readout.textContent = "—";
    }
  }
  const modesRow = root.querySelector(".rd-intercom-modes");
  if (modesRow) {
    modesRow.className = view.enabledOn === false ? "rd-intercom-modes rd-intercom-modes-off" : "rd-intercom-modes";
  }
  const buttons = root.querySelectorAll(".rd-intercom-mode");
  for (const node of buttons) {
    const mode = node.getAttribute("data-mode");
    const item = view.buttons.find((button) => button.id === mode);
    if (!item) continue;
    (node as HTMLButtonElement).disabled = item.disabled;
    node.className = item.selected ? "rd-intercom-mode rd-intercom-mode-on" : "rd-intercom-mode";
    node.setAttribute("aria-pressed", item.selected ? "true" : "false");
  }
}

function buildButtons(enabled: SwitchControl | undefined, answer: SelectControl | undefined): IntercomButtonView[] {
  const off: IntercomButtonView = {
    id: "off",
    label: "Off",
    selected: Boolean(enabled && !enabled.on),
    disabled: !enabled,
  };
  const modes = MODES.map((mode): IntercomButtonView => {
    const option = matchedOption(answer, mode.match);
    const selected = Boolean(option && normalize(answer?.value ?? "") === mode.match);
    const disabled = !enabled || (enabled.on ? !answer || !option : Boolean(answer) && !option);
    return {
      id: mode.id,
      label: mode.label,
      selected,
      disabled,
      option,
    };
  });
  return [off, ...modes];
}

function matchedOption(select: SelectControl | undefined, match: string): string | undefined {
  if (!select) return undefined;
  const options = select.options.slice();
  const stored = select.value === "unknown" || select.value === "unavailable" ? "" : select.value;
  if (stored && !options.includes(stored)) options.unshift(stored);
  return options.find((option) => normalize(option) === match);
}

function volumeView(volume: VolumeControl): IntercomVolumeView {
  return {
    entityId: volume.entityId,
    name: volume.name,
    min: volume.min,
    max: volume.max,
    step: volume.step,
    value: volume.value,
  };
}

function volumeRow(parent: HTMLElement, volume: IntercomVolumeView | undefined): HTMLElement {
  const row = document.createElement("div");
  row.className = "rd-intercom-volume";
  const slider = document.createElement("input");
  slider.type = "range";
  slider.className = "rd-intercom-slider";
  slider.min = String(volume?.min ?? 0);
  slider.max = String(volume?.max ?? 100);
  slider.step = String(volume?.step ?? 1);
  slider.value = String(volume?.value ?? volume?.min ?? 0);
  slider.disabled = !volume;
  if (volume) slider.dataset.entity = volume.entityId;
  slider.setAttribute("aria-label", "Intercom volume");
  const guard = sliderGuardFor(slider);
  wireSliderGuard(slider, guard);
  const readout = document.createElement("span");
  readout.className = "rd-intercom-volume-value";
  readout.textContent = volume ? (volume.value === null ? "" : formatVolumeReadout(volume.value, volume.max)) : "—";
  slider.addEventListener("input", () => {
    const current = bindingsFor.get(parent)?.view.volume;
    if (!current) return;
    readout.textContent = formatVolumeReadout(Number(slider.value), current.max);
  });
  slider.addEventListener("change", () => {
    const bindings = bindingsFor.get(parent);
    const current = bindings?.view.volume;
    if (!bindings || !current) return;
    const value = Number(slider.value);
    guard.commit(value);
    readout.textContent = formatVolumeReadout(value, current.max);
    bindings.onVolume?.(current.entityId, value);
  });
  row.append(speakerMark("rd-intercom-speaker"), slider, readout);
  return row;
}

function modeRow(parent: HTMLElement, view: IntercomView): HTMLElement {
  const row = document.createElement("div");
  row.className = "rd-intercom-modes";
  for (const item of view.buttons) row.append(modeButton(parent, row, item));
  return row;
}

function modeButton(parent: HTMLElement, row: HTMLElement, item: IntercomButtonView): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = item.selected ? "rd-intercom-mode rd-intercom-mode-on" : "rd-intercom-mode";
  button.disabled = item.disabled;
  button.textContent = item.label;
  button.setAttribute("data-mode", item.id);
  button.setAttribute("aria-pressed", item.selected ? "true" : "false");
  button.addEventListener("click", () => {
    if (button.disabled) return;
    const bindings = bindingsFor.get(parent);
    if (!bindings) return;
    const { view, onSwitch, onSelect } = bindings;
    const current = view.buttons.find((entry) => entry.id === item.id);
    if (!current || current.disabled) return;
    if (current.id === "off") {
      if (!view.enabledId) return;
      pendingModeFor.delete(parent);
      paintPressed(row, "off");
      onSwitch("switch", "turn_off", undefined, { entity_id: view.enabledId });
      return;
    }
    if (!view.enabledId && (!view.answerId || !current.option)) return;
    paintPressed(row, current.id);
    const turningOn =
      view.enabledId && view.enabledOn === false
        ? onSwitch("switch", "turn_on", undefined, { entity_id: view.enabledId })
        : undefined;
    if (view.answerId && current.option) {
      pendingModeFor.delete(parent);
      const selectMode = () => onSelect?.("select", "select_option", { option: current.option! }, { entity_id: view.answerId! });
      if (turningOn && typeof (turningOn as PromiseLike<unknown>).then === "function") {
        void (turningOn as PromiseLike<unknown>).then(selectMode);
      } else {
        selectMode();
      }
    } else {
      pendingModeFor.set(parent, current.id);
    }
  });
  return button;
}

function paintPressed(row: HTMLElement, id: string): void {
  const isOff = id === "off";
  row.className = isOff ? "rd-intercom-modes rd-intercom-modes-off" : "rd-intercom-modes";
  const buttons = row.querySelectorAll(".rd-intercom-mode");
  buttons.forEach((node) => {
    const mode = node.getAttribute("data-mode");
    const on = isOff ? mode === "off" || (mode !== "off" && node.className.includes("rd-intercom-mode-on")) : mode === id;
    node.className = on ? "rd-intercom-mode rd-intercom-mode-on" : "rd-intercom-mode";
    node.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function findAnswer(model: SatelliteModel): SelectControl | undefined {
  const voice = model.voiceSelects.find((item) => matchesName(item.name, ANSWER_MODE));
  if (voice) return voice;
  for (const item of model.settings) {
    if (isSelect(item) && matchesName(item.name, ANSWER_MODE)) return item;
  }
  return undefined;
}

function isSelect(control: SatelliteModel["settings"][number]): control is SelectControl {
  return "options" in control && !("on" in control);
}

function findSwitch(model: SatelliteModel, name: string): SwitchControl | undefined {
  const voice = model.voiceSwitches.find((item) => matchesName(item.name, name));
  if (voice) return voice;
  for (const item of model.settings) {
    if ("on" in item && !("options" in item) && matchesName(item.name, name)) return item;
  }
  return undefined;
}

function matchesName(shown: string, wanted: string): boolean {
  const name = normalize(shown);
  return name === wanted || name.endsWith(` ${wanted}`);
}

function normalize(name: string): string {
  return name.trim().toLowerCase();
}
