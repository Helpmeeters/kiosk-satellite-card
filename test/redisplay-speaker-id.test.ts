import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import type { EntityState } from "../src/model";
import {
  buildSpeakerId,
  calibrateCall,
  createEnrollmentTracker,
  enrollmentMatchesSatellite,
  enrollmentStartCalls,
  enrollmentStopCall,
  headerSpeakerBadge,
  isSpeakerIdInstalled,
  markEnrollmentStartFailed,
  markEnrollmentStarted,
  markEnrollmentStopped,
  matchSatelliteOption,
  renderSpeakerId,
  runCalibration,
  runStartEnrollment,
  samplesSetCall,
  SPEAKER_ID_ENTITIES,
  speakerIdCss,
  stepEnrollmentTracker,
  type SpeakerIdHandlers,
  type SpeakerIdView,
} from "../src/redisplay-speaker-id";

function state(value: string, attributes: Record<string, unknown> = {}): EntityState {
  return { state: value, attributes };
}

function baseStates(overrides: Record<string, EntityState | undefined> = {}): Record<string, EntityState | undefined> {
  return {
    "assist_satellite.updoot1": state("idle", { friendly_name: "Updoot1 Assist Satellite" }),
    "assist_satellite.updoot2": state("idle", { friendly_name: "Updoot2 Assist Satellite" }),
    [SPEAKER_ID_ENTITIES.lastSpeaker]: state("Andrew Reutter", {
      speaker: "andrew",
      name: "Andrew Reutter",
      score: 0.87,
      speech_seconds: 2.3,
    }),
    [SPEAKER_ID_ENTITIES.person]: state("Andrew Reutter", {
      options: ["Andrew Reutter", "Iffat Mushtaq"],
    }),
    [SPEAKER_ID_ENTITIES.satellite]: state("Updoot2 Assist Satellite", {
      options: ["Updoot1 Assist Satellite", "Updoot2 Assist Satellite"],
    }),
    [SPEAKER_ID_ENTITIES.samples]: state("10", { min: 1, max: 30, step: 1 }),
    [SPEAKER_ID_ENTITIES.startEnrollment]: state("unknown"),
    [SPEAKER_ID_ENTITIES.stopEnrollment]: state("unknown"),
    [SPEAKER_ID_ENTITIES.enrollment]: state("idle", { done: 0, count: 10 }),
    [SPEAKER_ID_ENTITIES.calibration]: state("separable"),
    ...overrides,
  };
}

class DomNode {
  className = "";
  textContent: string | null = null;
  value = "";
  type = "";
  min = "";
  max = "";
  step = "";
  hidden = false;
  disabled = false;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  children: DomNode[] = [];
  owner: { activeElement: DomNode | null } | null = null;
  private readonly attrs = new Map<string, string>();
  private readonly listeners = new Map<string, Array<() => void>>();

  constructor(readonly tagName: string) {}

  getRootNode(): { activeElement: DomNode | null } | DomNode {
    return this.owner ?? this;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  append(...nodes: DomNode[]): void {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes: DomNode[]): void {
    this.children = [...nodes];
  }

  addEventListener(type: string, listener: () => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  change(): void {
    for (const listener of this.listeners.get("change") ?? []) listener();
  }

  click(): void {
    for (const listener of this.listeners.get("click") ?? []) listener();
  }

  querySelector(selector: string): DomNode | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): DomNode[] {
    const matches: DomNode[] = [];
    const target = selector.startsWith(".") ? selector.slice(1) : selector;
    const walk = (node: DomNode): void => {
      if (selector.startsWith(".") ? classTokens(node).includes(target) : node.tagName.toLowerCase() === target) {
        matches.push(node);
      }
      for (const child of node.children) walk(child);
    };
    for (const child of this.children) walk(child);
    return matches;
  }
}

function classTokens(node: DomNode): string[] {
  const value = node.className as unknown;
  if (typeof value !== "string") return [];
  return value.split(/\s+/).filter(Boolean);
}

function optionNodes(selectNode: DomNode): DomNode[] {
  return selectNode.children.filter((child) => child.tagName.toLowerCase() === "option");
}

describe("Speaker ID detection and buildSpeakerId", () => {
  it("returns undefined and reports not installed when sensor.speaker_id_last_speaker is absent", () => {
    const states = baseStates();
    delete states[SPEAKER_ID_ENTITIES.lastSpeaker];
    assert.equal(isSpeakerIdInstalled(states), false);
    assert.equal(
      buildSpeakerId({ states, assistEntityId: "assist_satellite.updoot1", deviceName: "Updoot1" }),
      undefined,
    );
    assert.equal(headerSpeakerBadge(undefined), undefined);
  });

  it("handles missing companion entities gracefully when only last_speaker exists", () => {
    const states: Record<string, EntityState> = {
      [SPEAKER_ID_ENTITIES.lastSpeaker]: state("Andrew Reutter", { score: 0.91 }),
    };
    assert.equal(isSpeakerIdInstalled(states), true);
    const view = buildSpeakerId({ states, assistEntityId: "assist_satellite.updoot1", deviceName: "Updoot1" });
    assert.ok(view);
    assert.equal(view.lastSpeaker.kind, "recognized");
    assert.equal(view.lastSpeaker.label, "Andrew Reutter");
    assert.equal(view.lastSpeaker.scorePercent, 91);
    assert.equal(view.person, undefined);
    assert.equal(view.samples, undefined);
    assert.equal(view.satelliteOption, undefined);
    assert.equal(view.enrollment, undefined);
    assert.equal(view.calibration, undefined);
    assert.equal(view.canStart, false);
  });

  it("parses recognized, probable, unknown, and unavailable last speaker states", () => {
    const recognized = buildSpeakerId({ states: baseStates() });
    assert.deepEqual(recognized?.lastSpeaker, {
      kind: "recognized",
      name: "Andrew Reutter",
      label: "Andrew Reutter",
      score: 0.87,
      scorePercent: 87,
      speechSeconds: 2.3,
    });
    assert.deepEqual(headerSpeakerBadge(recognized), {
      label: "Andrew Reutter",
      probable: false,
      title: "Last speaker: Andrew Reutter (87%)",
    });

    const probableByName = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.lastSpeaker]: state("unknown", {
          probable_name: "Iffat Mushtaq",
          score: 0.61,
        }),
      }),
    });
    assert.equal(probableByName?.lastSpeaker.kind, "probable");
    assert.equal(probableByName?.lastSpeaker.label, "Probably Iffat Mushtaq");
    assert.equal(probableByName?.lastSpeaker.scorePercent, 61);
    assert.deepEqual(headerSpeakerBadge(probableByName), {
      label: "Probably Iffat Mushtaq",
      probable: true,
      title: "Last speaker: Probably Iffat Mushtaq (61%)",
    });

    const probableByAttr = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.lastSpeaker]: state("unknown", { probable: "Andrew Reutter" }),
      }),
    });
    assert.equal(probableByAttr?.lastSpeaker.kind, "probable");
    assert.equal(probableByAttr?.lastSpeaker.label, "Probably Andrew Reutter");

    const probableBool = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.lastSpeaker]: state("unknown", { probable: true, name: "Andrew Reutter" }),
      }),
    });
    assert.equal(probableBool?.lastSpeaker.kind, "probable");
    assert.equal(probableBool?.lastSpeaker.label, "Probably Andrew Reutter");

    const unknown = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.lastSpeaker]: state("unknown", {}),
      }),
    });
    assert.equal(unknown?.lastSpeaker.kind, "unknown");
    assert.equal(unknown?.lastSpeaker.label, "No speaker yet");
    assert.equal(headerSpeakerBadge(unknown), undefined);

    const unavailable = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.lastSpeaker]: state("unavailable", {}),
      }),
    });
    assert.equal(unavailable?.lastSpeaker.kind, "unavailable");
    assert.equal(unavailable?.lastSpeaker.label, "Unavailable");
    assert.equal(headerSpeakerBadge(unavailable), undefined);
  });

  it("matches this card's assist_satellite friendly_name against select.speaker_id_satellite options", () => {
    const states = baseStates();
    assert.equal(
      matchSatelliteOption("assist_satellite.updoot1", states, "Updoot1"),
      "Updoot1 Assist Satellite",
    );
    assert.equal(
      matchSatelliteOption("assist_satellite.updoot2", states, "Updoot2"),
      "Updoot2 Assist Satellite",
    );

    const caseInsensitive = baseStates({
      "assist_satellite.updoot1": state("idle", { friendly_name: "updoot1 assist satellite" }),
    });
    assert.equal(
      matchSatelliteOption("assist_satellite.updoot1", caseInsensitive),
      "Updoot1 Assist Satellite",
    );

    const unmatched = baseStates({
      "assist_satellite.kitchen": state("idle", { friendly_name: "Kitchen Satellite" }),
    });
    assert.equal(matchSatelliteOption("assist_satellite.kitchen", unmatched, "Kitchen"), undefined);
  });

  it("defaults person selection to select.speaker_id_person state or first option, and honors local pick", () => {
    const fromState = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.person]: state("Iffat Mushtaq", {
          options: ["Andrew Reutter", "Iffat Mushtaq"],
        }),
      }),
      assistEntityId: "assist_satellite.updoot1",
    });
    assert.equal(fromState?.person?.value, "Iffat Mushtaq");

    const fromFirst = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.person]: state("unknown", {
          options: ["Andrew Reutter", "Iffat Mushtaq"],
        }),
      }),
      assistEntityId: "assist_satellite.updoot1",
    });
    assert.equal(fromFirst?.person?.value, "Andrew Reutter");

    const localOverride = buildSpeakerId({
      states: baseStates(),
      assistEntityId: "assist_satellite.updoot1",
      selectedPerson: "Iffat Mushtaq",
    });
    assert.equal(localOverride?.person?.value, "Iffat Mushtaq");
  });

  it("maps calibration states and busy/error states concisely", () => {
    assert.deepEqual(
      buildSpeakerId({ states: baseStates({ [SPEAKER_ID_ENTITIES.calibration]: state("separable") }) })?.calibration,
      { state: "separable", label: "Separable", tone: "ok" },
    );
    assert.deepEqual(
      buildSpeakerId({ states: baseStates({ [SPEAKER_ID_ENTITIES.calibration]: state("overlap") }) })?.calibration,
      { state: "overlap", label: "Overlap", tone: "warn" },
    );
    assert.deepEqual(
      buildSpeakerId({ states: baseStates({ [SPEAKER_ID_ENTITIES.calibration]: state("no_voices") }) })?.calibration,
      { state: "no_voices", label: "No voices", tone: "muted" },
    );
    assert.deepEqual(
      buildSpeakerId({ states: baseStates(), calibrating: true })?.calibration,
      { state: "calibrating", label: "Calibrating…", tone: "busy" },
    );
    assert.deepEqual(
      buildSpeakerId({ states: baseStates(), calibrationError: "Calibration failed" })?.calibration,
      { state: "error", label: "Calibration failed", tone: "error" },
    );
    assert.equal(
      buildSpeakerId({ states: baseStates({ [SPEAKER_ID_ENTITIES.calibration]: state("unknown") }) })?.calibration,
      undefined,
    );
  });
});

describe("enrollment service calls", () => {
  it("selects person, selects this card's satellite, then presses start enrollment in order", async () => {
    const calls: Array<{
      domain: string;
      service: string;
      data?: Record<string, unknown>;
      target?: Record<string, unknown>;
    }> = [];

    assert.deepEqual(enrollmentStartCalls("Iffat Mushtaq", "Updoot1 Assist Satellite"), [
      {
        domain: "select",
        service: "select_option",
        data: { option: "Iffat Mushtaq" },
        target: { entity_id: "select.speaker_id_person" },
      },
      {
        domain: "select",
        service: "select_option",
        data: { option: "Updoot1 Assist Satellite" },
        target: { entity_id: "select.speaker_id_satellite" },
      },
      {
        domain: "button",
        service: "press",
        target: { entity_id: "button.speaker_id_start_enrollment" },
      },
    ]);

    await runStartEnrollment(
      async (domain, service, data, target) => {
        calls.push({ domain, service, data, target });
      },
      "Iffat Mushtaq",
      "Updoot1 Assist Satellite",
    );

    assert.deepEqual(calls, [
      {
        domain: "select",
        service: "select_option",
        data: { option: "Iffat Mushtaq" },
        target: { entity_id: "select.speaker_id_person" },
      },
      {
        domain: "select",
        service: "select_option",
        data: { option: "Updoot1 Assist Satellite" },
        target: { entity_id: "select.speaker_id_satellite" },
      },
      {
        domain: "button",
        service: "press",
        data: undefined,
        target: { entity_id: "button.speaker_id_start_enrollment" },
      },
    ]);
  });

  it("builds stop enrollment, samples set, and calibrate service calls", async () => {
    assert.deepEqual(enrollmentStopCall(), {
      domain: "button",
      service: "press",
      target: { entity_id: "button.speaker_id_stop_enrollment" },
    });
    assert.deepEqual(samplesSetCall(12), {
      domain: "number",
      service: "set_value",
      data: { value: 12 },
      target: { entity_id: "number.speaker_id_samples" },
    });
    assert.deepEqual(calibrateCall(), {
      domain: "speaker_id",
      service: "calibrate",
      data: { apply: true },
    });

    const calCalls: Array<unknown[]> = [];
    await runCalibration((domain, service, data, target) => {
      calCalls.push([domain, service, data, target]);
    });
    assert.deepEqual(calCalls, [["speaker_id", "calibrate", { apply: true }, undefined]]);
  });
});

describe("enrollment tracker and automatic calibration", () => {
  function enrollment(
    stateVal: string,
    attrs: { done?: number; count?: number; name?: string; satellite?: string } = {},
    isThisSatellite = true,
  ) {
    return {
      state: stateVal,
      recording: stateVal === "recording",
      done: attrs.done,
      count: attrs.count,
      name: attrs.name,
      satellite: attrs.satellite,
      isThisSatellite,
      canStop: true,
    };
  }

  it("fires calibration once on recording -> idle when started from this card and done > 0", () => {
    let tracker = createEnrollmentTracker();
    tracker = markEnrollmentStarted(tracker);

    // Still idle before HA transitions to recording.
    let step = stepEnrollmentTracker(tracker, enrollment("idle", { done: 0, count: 10 }));
    assert.equal(step.shouldCalibrate, false);
    tracker = step.next;

    // Recording begins with 0 samples.
    step = stepEnrollmentTracker(tracker, enrollment("recording", { done: 0, count: 10, name: "Andrew Reutter" }));
    assert.equal(step.shouldCalibrate, false);
    tracker = step.next;

    // Progresses to 5 samples.
    step = stepEnrollmentTracker(tracker, enrollment("recording", { done: 5, count: 10, name: "Andrew Reutter" }));
    assert.equal(step.shouldCalibrate, false);
    tracker = step.next;

    // Completes: recording -> idle with done > 0.
    step = stepEnrollmentTracker(tracker, enrollment("idle", { done: 10, count: 10 }));
    assert.equal(step.shouldCalibrate, true);
    assert.equal(step.next.calibrating, true);
    tracker = step.next;

    // Subsequent idle renders must NOT re-trigger calibration.
    step = stepEnrollmentTracker(tracker, enrollment("idle", { done: 10, count: 10 }));
    assert.equal(step.shouldCalibrate, false);
  });

  it("falls back to last recorded done count if idle clears the done attribute", () => {
    let tracker = markEnrollmentStarted(createEnrollmentTracker());
    tracker = stepEnrollmentTracker(tracker, enrollment("recording", { done: 6, count: 10 })).next;
    const finished = stepEnrollmentTracker(tracker, enrollment("idle", {}));
    assert.equal(finished.shouldCalibrate, true);
  });

  it("does NOT fire calibration when the user manually stopped enrollment", () => {
    let tracker = markEnrollmentStarted(createEnrollmentTracker());
    tracker = stepEnrollmentTracker(tracker, enrollment("recording", { done: 4, count: 10 })).next;
    tracker = markEnrollmentStopped(tracker);

    const stopped = stepEnrollmentTracker(tracker, enrollment("idle", { done: 4, count: 10 }));
    assert.equal(stopped.shouldCalibrate, false);
    assert.equal(stopped.next.calibrating, false);
    assert.equal(stopped.next.manualStop, false);

    // A later completed enrollment works normally.
    tracker = markEnrollmentStarted(stopped.next);
    tracker = stepEnrollmentTracker(tracker, enrollment("recording", { done: 3, count: 10 })).next;
    const second = stepEnrollmentTracker(tracker, enrollment("idle", { done: 3, count: 10 }));
    assert.equal(second.shouldCalibrate, true);
  });

  it("does NOT fire calibration when done === 0", () => {
    let tracker = markEnrollmentStarted(createEnrollmentTracker());
    tracker = stepEnrollmentTracker(tracker, enrollment("recording", { done: 0, count: 10 })).next;
    const ended = stepEnrollmentTracker(tracker, enrollment("idle", { done: 0, count: 10 }));
    assert.equal(ended.shouldCalibrate, false);
    assert.equal(ended.next.calibrating, false);
  });

  it("tracks enrollment active on this card's satellite, and ignores other satellites", () => {
    // Active on THIS satellite without clicking Start on this card -> calibrates on completion.
    let thisCard = createEnrollmentTracker();
    thisCard = stepEnrollmentTracker(thisCard, enrollment("recording", { done: 5, count: 10 }, true)).next;
    const thisDone = stepEnrollmentTracker(thisCard, enrollment("idle", { done: 5, count: 10 }, true));
    assert.equal(thisDone.shouldCalibrate, true);

    // Active on ANOTHER satellite -> does NOT calibrate from this card.
    let otherCard = createEnrollmentTracker();
    otherCard = stepEnrollmentTracker(otherCard, enrollment("recording", { done: 5, count: 10 }, false)).next;
    const otherDone = stepEnrollmentTracker(otherCard, enrollment("idle", { done: 5, count: 10 }, false));
    assert.equal(otherDone.shouldCalibrate, false);

    // Matches enrollment.satellite attribute by friendly name, entity_id, or device name.
    const states = baseStates();
    assert.equal(
      enrollmentMatchesSatellite(
        "Updoot1 Assist Satellite",
        "Updoot1 Assist Satellite",
        "assist_satellite.updoot1",
        states,
        "Updoot1",
      ),
      true,
    );
    assert.equal(
      enrollmentMatchesSatellite(
        "assist_satellite.updoot1",
        "Updoot1 Assist Satellite",
        "assist_satellite.updoot1",
        states,
        "Updoot1",
      ),
      true,
    );
    assert.equal(
      enrollmentMatchesSatellite(
        "Updoot2 Assist Satellite",
        "Updoot1 Assist Satellite",
        "assist_satellite.updoot1",
        states,
        "Updoot1",
      ),
      false,
    );
  });

  it("does NOT fire calibration on recording -> unavailable or after failed start", () => {
    let tracker = markEnrollmentStarted(createEnrollmentTracker());
    tracker = markEnrollmentStartFailed(tracker);
    assert.equal(tracker.tracking, false);

    tracker = markEnrollmentStarted(createEnrollmentTracker());
    tracker = stepEnrollmentTracker(tracker, enrollment("recording", { done: 5, count: 10 })).next;
    const lost = stepEnrollmentTracker(tracker, enrollment("unavailable", { done: 5, count: 10 }));
    assert.equal(lost.shouldCalibrate, false);
  });
});

describe("speakerIdCss", () => {
  it("scopes every selector under rd-speaker-id and uses theme tokens", () => {
    const selectors = speakerIdCss
      .split("}")
      .map((block) => block.slice(0, block.indexOf("{")))
      .filter((selector) => selector.includes("."));
    assert.equal(selectors.length > 0, true);
    for (const selector of selectors) {
      for (const part of selector.split(",")) {
        assert.match(part.trim(), /^\.rd-speaker-id/);
      }
    }
    for (const token of ["--primary-text-color", "--secondary-text-color", "--primary-color", "--divider-color"]) {
      assert.equal(speakerIdCss.includes(`var(${token}`), true);
    }
  });
});

describe("renderSpeakerId", () => {
  const previousDocument = (globalThis as { document?: unknown }).document;
  const hadDocument = "document" in globalThis;

  const mockDocument = {
    activeElement: null as DomNode | null,
    createElement(tag: string): DomNode {
      const node = new DomNode(tag);
      node.owner = mockDocument;
      return node;
    },
    createElementNS: undefined as ((namespace: string, tag: string) => DomNode) | undefined,
  };
  (globalThis as { document: typeof mockDocument }).document = mockDocument;

  after(() => {
    if (hadDocument) {
      (globalThis as { document?: unknown }).document = previousDocument;
      return;
    }
    delete (globalThis as { document?: unknown }).document;
  });

  function mount(
    view: SpeakerIdView | undefined,
    handlers: SpeakerIdHandlers = {
      onStartEnrollment: () => undefined,
      onStopEnrollment: () => undefined,
    },
  ): DomNode {
    const parent = new DomNode("div");
    renderSpeakerId(parent as unknown as HTMLElement, view, handlers);
    return parent;
  }

  it("clears parent when view is undefined", () => {
    const view = buildSpeakerId({
      states: baseStates(),
      assistEntityId: "assist_satellite.updoot1",
      deviceName: "Updoot1",
    });
    const parent = mount(view);
    assert.ok(parent.querySelector(".rd-speaker-id"));
    renderSpeakerId(parent as unknown as HTMLElement, undefined, {
      onStartEnrollment: () => undefined,
      onStopEnrollment: () => undefined,
    });
    assert.equal(parent.children.length, 0);
  });

  it("renders last speaker, score, calibration badge, and person/samples controls", () => {
    const selected: string[] = [];
    const sampleChanges: number[] = [];
    const starts: Array<[string, string]> = [];

    const view = buildSpeakerId({
      states: baseStates(),
      assistEntityId: "assist_satellite.updoot1",
      deviceName: "Updoot1",
    });
    assert.ok(view);

    const parent = mount(view, {
      onSelectPerson: (person) => selected.push(person),
      onChangeSamples: (value) => sampleChanges.push(value),
      onStartEnrollment: (person, sat) => starts.push([person, sat]),
      onStopEnrollment: () => undefined,
    });

    assert.equal(parent.querySelector(".rd-speaker-id-value")?.textContent, "Andrew Reutter");
    assert.equal(parent.querySelector(".rd-speaker-id-score")?.textContent, "87%");
    assert.equal(parent.querySelector(".rd-speaker-id-score")?.hidden, false);
    assert.equal(parent.querySelector(".rd-speaker-id-calibration")?.textContent, "Separable");
    assert.equal(parent.querySelector(".rd-speaker-id-calibration")?.className.includes("is-ok"), true);
    assert.equal(parent.querySelector(".rd-speaker-id-recording")?.hidden, true);
    assert.equal(parent.querySelector(".rd-speaker-id-controls")?.hidden, false);

    const select = parent.querySelector(".rd-speaker-id-select");
    assert.ok(select);
    assert.deepEqual(
      optionNodes(select).map((node) => node.value),
      ["Andrew Reutter", "Iffat Mushtaq"],
    );
    assert.equal(select.value, "Andrew Reutter");

    select.value = "Iffat Mushtaq";
    select.change();
    assert.deepEqual(selected, ["Iffat Mushtaq"]);

    const samples = parent.querySelector(".rd-speaker-id-samples");
    assert.ok(samples);
    assert.equal(samples.value, "10");
    samples.value = "15";
    samples.change();
    assert.deepEqual(sampleChanges, [15]);

    const startBtn = parent.querySelector(".rd-speaker-id-start");
    assert.ok(startBtn);
    assert.equal(startBtn.disabled, false);
    startBtn.click();
    assert.deepEqual(starts, [["Iffat Mushtaq", "Updoot1 Assist Satellite"]]);
  });

  it("renders probable and unknown last speaker cleanly", () => {
    const probableView = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.lastSpeaker]: state("unknown", {
          probable_name: "Iffat Mushtaq",
          score: 0.54,
        }),
      }),
      assistEntityId: "assist_satellite.updoot1",
    });
    const parent = mount(probableView);
    const value = parent.querySelector(".rd-speaker-id-value");
    assert.equal(value?.textContent, "Probably Iffat Mushtaq");
    assert.equal(value?.className.includes("is-probable"), true);
    assert.equal(parent.querySelector(".rd-speaker-id-score")?.textContent, "54%");

    const unknownView = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.lastSpeaker]: state("unknown", {}),
      }),
      assistEntityId: "assist_satellite.updoot1",
    });
    renderSpeakerId(parent as unknown as HTMLElement, unknownView, {
      onStartEnrollment: () => undefined,
      onStopEnrollment: () => undefined,
    });
    assert.equal(value?.textContent, "No speaker yet");
    assert.equal(value?.className.includes("is-muted"), true);
    assert.equal(parent.querySelector(".rd-speaker-id-score")?.hidden, true);
  });

  it("renders live recording progress and triggers stop enrollment button", () => {
    let stopClicks = 0;
    const recordingView = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.enrollment]: state("recording", {
          done: 4,
          count: 10,
          name: "Iffat Mushtaq",
          satellite: "Updoot1 Assist Satellite",
        }),
      }),
      assistEntityId: "assist_satellite.updoot1",
    });
    const parent = mount(recordingView, {
      onStartEnrollment: () => undefined,
      onStopEnrollment: () => {
        stopClicks += 1;
      },
    });

    assert.equal(parent.querySelector(".rd-speaker-id-controls")?.hidden, true);
    assert.equal(parent.querySelector(".rd-speaker-id-recording")?.hidden, false);
    assert.equal(parent.querySelector(".rd-speaker-id-recording-text")?.textContent, "Recording Iffat Mushtaq");
    assert.equal(parent.querySelector(".rd-speaker-id-recording-count")?.textContent, "4 / 10");
    assert.equal(parent.querySelector(".rd-speaker-id-fill")?.style.width, "40%");

    const stopBtn = parent.querySelector(".rd-speaker-id-stop");
    assert.ok(stopBtn);
    assert.equal(stopBtn.disabled, false);
    stopBtn.click();
    assert.equal(stopClicks, 1);

    // Recording on a different satellite includes the satellite name in the label.
    const otherSatView = buildSpeakerId({
      states: baseStates({
        [SPEAKER_ID_ENTITIES.enrollment]: state("recording", {
          done: 2,
          count: 8,
          name: "Andrew Reutter",
          satellite: "Updoot2 Assist Satellite",
        }),
      }),
      assistEntityId: "assist_satellite.updoot1",
    });
    renderSpeakerId(parent as unknown as HTMLElement, otherSatView, {
      onStartEnrollment: () => undefined,
      onStopEnrollment: () => undefined,
    });
    assert.equal(
      parent.querySelector(".rd-speaker-id-recording-text")?.textContent,
      "Recording Andrew Reutter (Updoot2 Assist Satellite)",
    );
    assert.equal(parent.querySelector(".rd-speaker-id-recording-count")?.textContent, "2 / 8");
    assert.equal(parent.querySelector(".rd-speaker-id-fill")?.style.width, "25%");
  });

  it("disables Record and displays a hint when this satellite is not in select.speaker_id_satellite", () => {
    const view = buildSpeakerId({
      states: baseStates({
        "assist_satellite.kitchen": state("idle", { friendly_name: "Kitchen" }),
      }),
      assistEntityId: "assist_satellite.kitchen",
      deviceName: "Kitchen",
    });
    const parent = mount(view);
    const startBtn = parent.querySelector(".rd-speaker-id-start");
    assert.equal(startBtn?.disabled, true);
    const note = parent.querySelector(".rd-speaker-id-note");
    assert.equal(note?.hidden, false);
    assert.equal(note?.textContent, "Satellite not available in Speaker ID");
  });

  it("preserves an open person select during re-renders and handles SVG icons safely", () => {
    mockDocument.createElementNS = (_ns: string, tag: string) => {
      const node = new DomNode(tag);
      node.owner = mockDocument;
      const setAttribute = node.setAttribute.bind(node);
      node.setAttribute = (name: string, value: string) => {
        setAttribute(name, value);
        if (name === "class") {
          (node as unknown as { className: { baseVal: string } }).className = { baseVal: value };
        }
      };
      return node;
    };
    try {
      const view = buildSpeakerId({
        states: baseStates(),
        assistEntityId: "assist_satellite.updoot1",
      });
      const parent = mount(view);
      const select = parent.querySelector(".rd-speaker-id-select");
      assert.ok(select);
      select.value = "Iffat Mushtaq";
      mockDocument.activeElement = select;

      const updated = buildSpeakerId({
        states: baseStates({
          [SPEAKER_ID_ENTITIES.lastSpeaker]: state("Iffat Mushtaq", { score: 0.93 }),
        }),
        assistEntityId: "assist_satellite.updoot1",
      });
      renderSpeakerId(parent as unknown as HTMLElement, updated, {
        onStartEnrollment: () => undefined,
        onStopEnrollment: () => undefined,
      });

      assert.equal(select.value, "Iffat Mushtaq");
      assert.equal(parent.querySelector(".rd-speaker-id-value")?.textContent, "Iffat Mushtaq");
    } finally {
      mockDocument.activeElement = null;
      mockDocument.createElementNS = undefined;
    }
  });

  it("end-to-end enrollment start -> live recording -> idle auto-calibration flow", async () => {
    const calls: Array<{
      domain: string;
      service: string;
      data?: Record<string, unknown>;
      target?: Record<string, unknown>;
    }> = [];
    const callService = async (
      domain: string,
      service: string,
      data?: Record<string, unknown>,
      target?: Record<string, unknown>,
    ) => {
      calls.push({ domain, service, data, target });
    };

    const parent = new DomNode("div");
    let tracker = createEnrollmentTracker();
    let selectedPerson: string | undefined;

    const paint = async (states: Record<string, EntityState | undefined>) => {
      let view = buildSpeakerId({
        states,
        assistEntityId: "assist_satellite.updoot1",
        deviceName: "Updoot1",
        selectedPerson,
        calibrating: tracker.calibrating,
      });
      assert.ok(view);
      const stepped = stepEnrollmentTracker(tracker, view.enrollment);
      tracker = stepped.next;
      if (stepped.shouldCalibrate) {
        await runCalibration(callService);
        tracker = { ...tracker, calibrating: false };
        view = buildSpeakerId({
          states,
          assistEntityId: "assist_satellite.updoot1",
          deviceName: "Updoot1",
          selectedPerson,
          calibrating: tracker.calibrating,
        });
        assert.ok(view);
      }
      renderSpeakerId(parent as unknown as HTMLElement, view, {
        onSelectPerson: (person) => {
          selectedPerson = person;
        },
        onStartEnrollment: (person, sat) => {
          tracker = markEnrollmentStarted(tracker);
          void runStartEnrollment(callService, person, sat);
        },
        onStopEnrollment: () => {
          tracker = markEnrollmentStopped(tracker);
          const stop = enrollmentStopCall();
          void callService(stop.domain, stop.service, stop.data, stop.target);
        },
      });
    };

    // 1. Initial idle render; pick Iffat Mushtaq and click Record.
    await paint(baseStates());
    const select = parent.querySelector(".rd-speaker-id-select");
    assert.ok(select);
    select.value = "Iffat Mushtaq";
    select.change();
    const startBtn = parent.querySelector(".rd-speaker-id-start");
    assert.ok(startBtn);
    startBtn.click();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(calls, [
      {
        domain: "select",
        service: "select_option",
        data: { option: "Iffat Mushtaq" },
        target: { entity_id: "select.speaker_id_person" },
      },
      {
        domain: "select",
        service: "select_option",
        data: { option: "Updoot1 Assist Satellite" },
        target: { entity_id: "select.speaker_id_satellite" },
      },
      {
        domain: "button",
        service: "press",
        data: undefined,
        target: { entity_id: "button.speaker_id_start_enrollment" },
      },
    ]);

    // 2. Live recording progress.
    await paint(
      baseStates({
        [SPEAKER_ID_ENTITIES.enrollment]: state("recording", {
          done: 5,
          count: 10,
          name: "Iffat Mushtaq",
          satellite: "Updoot1 Assist Satellite",
        }),
      }),
    );
    assert.equal(parent.querySelector(".rd-speaker-id-recording")?.hidden, false);
    assert.equal(parent.querySelector(".rd-speaker-id-recording-count")?.textContent, "5 / 10");

    // 3. Transition recording -> idle with done > 0 triggers speaker_id.calibrate({ apply: true }).
    await paint(
      baseStates({
        [SPEAKER_ID_ENTITIES.enrollment]: state("idle", {
          done: 10,
          count: 10,
          name: "Iffat Mushtaq",
          satellite: "Updoot1 Assist Satellite",
        }),
      }),
    );
    assert.equal(calls.length, 4);
    assert.deepEqual(calls[3], {
      domain: "speaker_id",
      service: "calibrate",
      data: { apply: true },
      target: undefined,
    });

    // 4. Another idle render does NOT trigger a duplicate calibrate call.
    await paint(
      baseStates({
        [SPEAKER_ID_ENTITIES.enrollment]: state("idle", {
          done: 10,
          count: 10,
        }),
      }),
    );
    assert.equal(calls.length, 4);
  });
});
