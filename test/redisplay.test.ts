import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EntityState, SatelliteModel, VolumeControl } from "../src/model";
import {
  buildGroupCandidates,
  buildRedisplay,
  computeJoinGroupMembers,
  extractItemInLibrary,
  extractQueueFavorite,
  extractQueueTrackUri,
  formatClock,
  formatElapsed,
  formatVolumeReadout,
  MEDIA_FEATURE,
  nextRepeatMode,
  playbackMix,
  playerSnapshot,
  redisplayTab,
  SLIDER_COMMIT_HOLD_MS,
  SLIDER_POINTER_UP_GRACE_MS,
  SliderGuard,
  supportsFeature,
  type PlayerSnapshot,
} from "../src/redisplay";

function satellite(partial: Partial<SatelliteModel> = {}): SatelliteModel {
  return {
    deviceId: "dev1",
    name: "Dot",
    missing: false,
    media: {},
    volumes: [],
    alarms: { ringing: false, scriptAvailable: false, kioskName: "Dot" },
    voiceSelects: [],
    voiceSwitches: [],
    timers: [],
    ambient: [],
    header: [],
    updates: [],
    actions: [],
    settings: [],
    diagnostics: [],
    ...partial,
  };
}

function volume(name: string, value: number, entityId = `number.${name}`): VolumeControl {
  return { entityId, name, min: 0, max: 100, step: name === "Media volume" ? 5 : 1, value };
}

describe("formatElapsed", () => {
  it("formats minutes and hours", () => {
    assert.equal(formatElapsed(0), "0:00");
    assert.equal(formatElapsed(40), "0:40");
    assert.equal(formatElapsed(125), "2:05");
    assert.equal(formatElapsed(3661), "1:01:01");
  });
});

describe("playerSnapshot", () => {
  it("reads the player attributes a display needs", () => {
    const entity: EntityState = {
      state: "playing",
      attributes: {
        media_title: "Crossfire",
        media_artist: "Stevie Ray Vaughan",
        media_album_name: "Couldn't Stand the Weather",
        entity_picture: "/art.jpg",
        media_position: 30,
        media_duration: 120,
        media_position_updated_at: "2026-11-14T12:00:00",
        volume_level: 0.47,
        ignored: true,
      },
    };
    assert.deepEqual(playerSnapshot(entity), {
      state: "playing",
      title: "Crossfire",
      artist: "Stevie Ray Vaughan",
      album: "Couldn't Stand the Weather",
      picture: "/art.jpg",
      position: 30,
      duration: 120,
      positionUpdatedAt: "2026-11-14T12:00:00",
      volumeLevel: 0.47,
    });
    assert.deepEqual(playerSnapshot(undefined), {});
  });
});

describe("buildRedisplay", () => {
  const now = Date.parse("2026-11-14T12:00:10");

  it("shows nothing playing when the player is idle", () => {
    const view = buildRedisplay(satellite({ assistState: "idle" }), { state: "idle" }, now);
    assert.equal(view.missing, false);
    assert.equal(view.name, "Dot");
    assert.equal(view.playing, false);
    assert.equal(view.title, "Nothing playing");
    assert.equal(view.assist, undefined);
    assert.equal(view.progress, undefined);
    assert.equal(view.volume, undefined);
  });

  it("advances a playing track from the last reported position", () => {
    const player: PlayerSnapshot = {
      state: "playing",
      title: "Crossfire",
      artist: "Stevie Ray Vaughan",
      album: "Couldn't Stand the Weather",
      picture: "/art.jpg",
      position: 30,
      duration: 120,
      positionUpdatedAt: "2026-11-14T12:00:00",
    };
    const view = buildRedisplay(
      satellite({ media: { playerId: "media_player.dot", favoriteId: "button.dot_favorite_current_song", state: "playing" } }),
      player,
      now,
    );
    assert.equal(view.playing, true);
    assert.equal(view.title, "Crossfire");
    assert.equal(view.artist, "Stevie Ray Vaughan");
    assert.equal(view.album, "Couldn't Stand the Weather");
    assert.equal(view.picture, "/art.jpg");
    assert.equal(view.playerId, "media_player.dot");
    assert.equal(view.favoriteId, "button.dot_favorite_current_song");
    assert.equal(view.elapsed, "0:40");
    assert.equal(view.duration, "2:00");
    assert.equal(view.progress, 40 / 120);
  });

  it("keeps a paused track at the reported position and clamps the end of a track", () => {
    const paused = buildRedisplay(
      satellite(),
      { state: "paused", title: "Crossfire", position: 30, duration: 120, positionUpdatedAt: "2026-11-14T12:00:00" },
      now,
    );
    assert.equal(paused.playing, false);
    assert.equal(paused.elapsed, "0:30");

    const ended = buildRedisplay(
      satellite(),
      { state: "playing", position: 110, duration: 120, positionUpdatedAt: "2026-11-14T12:00:00" },
      now,
    );
    assert.equal(ended.elapsed, "2:00");
    assert.equal(ended.progress, 1);
  });

  it("names the active assist state", () => {
    assert.equal(buildRedisplay(satellite({ assistState: "listening" }), undefined, now).assist, "Listening");
    assert.equal(buildRedisplay(satellite({ assistState: "processing" }), undefined, now).assist, "Thinking");
    assert.equal(buildRedisplay(satellite({ assistState: "responding" }), undefined, now).assist, "Speaking");
    assert.equal(buildRedisplay(satellite({ assistState: "unavailable" }), undefined, now).assist, undefined);
  });

  it("uses media volume, then the player volume", () => {
    const media = buildRedisplay(
      satellite({
        volumes: [volume("Volume", 10, "number.volume"), volume("Media volume", 47, "number.media"), volume("Assistant volume", 80, "number.assistant")],
      }),
      { volumeLevel: 0.2 },
      now,
    );
    assert.deepEqual(media.volume, { source: "number", entityId: "number.media", min: 0, max: 100, step: 5, value: 47 });

    const player = buildRedisplay(satellite({ volumes: [volume("Assistant volume", 80)] }), { volumeLevel: 0.47 }, now);
    assert.deepEqual(player.volume, { source: "player", min: 0, max: 100, step: 1, value: 47 });
  });

  it("shows the next alarm, a ringing alarm, and the next timer", () => {
    const alarmAt = "2026-11-14T13:30:00";
    const view = buildRedisplay(
      satellite({
        alarms: {
          ringing: true,
          scriptAvailable: false,
          kioskName: "Dot",
          nextAlarm: alarmAt,
          snoozedUntil: "unknown",
          snoozeId: "button.snooze",
          stopId: "button.stop",
        },
        timers: [
          { entityId: "sensor.timers", name: "Timers", state: "2" },
          { entityId: "sensor.next", name: "Next timer", state: "5 min" },
        ],
      }),
      undefined,
      now,
    );
    assert.equal(view.nextAlarm, formatClock(alarmAt));
    assert.equal(view.snoozedUntil, undefined);
    assert.equal(view.ringing, true);
    assert.equal(view.snoozeId, "button.snooze");
    assert.equal(view.stopId, "button.stop");
    assert.equal(view.timer, "Timer 5 min");
  });

  it("counts timers when none is scheduled and reports a missing device", () => {
    const counted = buildRedisplay(
      satellite({ timers: [{ entityId: "sensor.timers", name: "Timers", state: "2" }] }),
      undefined,
      now,
    );
    assert.equal(counted.timer, "2 timers");

    const idle = buildRedisplay(
      satellite({ timers: [{ entityId: "sensor.next", name: "Next timer", state: "unknown" }] }),
      undefined,
      now,
    );
    assert.equal(idle.timer, undefined);
    assert.equal(idle.nextAlarm, undefined);

    const missing = buildRedisplay(satellite({ missing: true, name: "missing-id" }), undefined, now);
    assert.equal(missing.missing, true);
    assert.equal(missing.name, "missing-id");
    assert.equal(missing.title, "");
  });
});

describe("redisplayTab", () => {
  it("keeps the four tabs and folds a remembered device selection into Now playing", () => {
    assert.equal(redisplayTab("now"), "now");
    assert.equal(redisplayTab("alarms"), "alarms");
    assert.equal(redisplayTab("timers"), "alarms");
    assert.equal(redisplayTab("intercom"), "intercom");
    assert.equal(redisplayTab("agent"), "agent");
    assert.equal(redisplayTab("device"), "now");
    assert.equal(redisplayTab("light"), "now");
  });
});

describe("playbackMix", () => {
  it("keeps Volume as its own slider and leaves the switches out", () => {
    const mix = playbackMix(
      satellite({
        volumes: [
          volume("Media volume", 47, "number.media"),
          volume("Volume", 67, "number.volume"),
          volume("Assistant volume", 80, "number.assistant"),
          volume("Intercom volume", 60, "number.intercom"),
        ],
        voiceSwitches: [
          { entityId: "switch.stop", name: "Stop word", on: false },
          { entityId: "switch.gate", name: "Noise gate", on: true },
          { entityId: "switch.timers", name: "Mute timers", on: false },
          { entityId: "switch.chimes", name: "Chimes", on: true },
          { entityId: "switch.mute", name: "Mute", on: false },
        ],
      }),
    );
    assert.deepEqual(mix, {
      volume: { source: "number", entityId: "number.volume", min: 0, max: 100, step: 1, value: 67 },
    });
    assert.equal(JSON.stringify(mix).includes("Mute"), false);
    assert.equal(JSON.stringify(mix).includes("Chimes"), false);
    assert.equal(JSON.stringify(mix).includes("Noise gate"), false);
    assert.equal(playbackMix(satellite()), undefined);
  });
});

describe("formatVolumeReadout", () => {
  it("prints a percent at a 0–100 slider and the number otherwise", () => {
    assert.equal(formatVolumeReadout(47, 100), "47%");
    assert.equal(formatVolumeReadout(0.5, 1), "0.5");
  });
});

describe("media player parity helpers", () => {
  it("reads capabilities, mute, shuffle, repeat, app_id, and group_members from snapshot", () => {
    const entity: EntityState = {
      state: "playing",
      attributes: {
        supported_features: 8320575,
        app_id: "music_assistant",
        source: "Music Assistant Queue",
        is_volume_muted: true,
        shuffle: true,
        repeat: "all",
        group_members: ["media_player.updoot", "media_player.updoot2"],
      },
    };
    const snap = playerSnapshot(entity);
    assert.equal(snap.supportedFeatures, 8320575);
    assert.equal(snap.appId, "music_assistant");
    assert.equal(snap.source, "Music Assistant Queue");
    assert.equal(snap.muted, true);
    assert.equal(snap.shuffle, true);
    assert.equal(snap.repeat, "all");
    assert.deepEqual(snap.groupMembers, ["media_player.updoot", "media_player.updoot2"]);
  });

  it("gates capabilities on buildRedisplay using supported_features", () => {
    const features =
      MEDIA_FEATURE.SEEK |
      MEDIA_FEATURE.VOLUME_MUTE |
      MEDIA_FEATURE.SHUFFLE_SET |
      MEDIA_FEATURE.REPEAT_SET |
      MEDIA_FEATURE.STOP |
      MEDIA_FEATURE.TURN_ON |
      MEDIA_FEATURE.GROUPING |
      MEDIA_FEATURE.BROWSE_MEDIA;
    assert.equal(supportsFeature(features, MEDIA_FEATURE.SEEK), true);
    assert.equal(supportsFeature(features, MEDIA_FEATURE.TURN_OFF), false);

    const view = buildRedisplay(
      satellite({ media: { playerId: "media_player.updoot2" } }),
      { state: "off", supportedFeatures: features, duration: 180, position: 30, repeat: "one", shuffle: true, muted: true },
      Date.now(),
    );
    assert.equal(view.playerOff, true);
    assert.equal(view.canSeek, true);
    assert.equal(view.canMute, true);
    assert.equal(view.canShuffle, true);
    assert.equal(view.canRepeat, true);
    assert.equal(view.canStop, true);
    assert.equal(view.canPower, true);
    assert.equal(view.canGroup, true);
    assert.equal(view.canBrowse, true);
    assert.equal(view.repeat, "one");
    assert.equal(view.shuffle, true);
    assert.equal(view.muted, true);
    assert.equal(view.durationSeconds, 180);
  });

  it("cycles repeat mode off -> all -> one -> off", () => {
    assert.equal(nextRepeatMode(undefined), "all");
    assert.equal(nextRepeatMode("off"), "all");
    assert.equal(nextRepeatMode("all"), "one");
    assert.equal(nextRepeatMode("one"), "off");
  });

  it("builds joinable speaker candidates and computes group_members", () => {
    const states: Record<string, EntityState> = {
      "media_player.updoot2": {
        state: "playing",
        attributes: { friendly_name: "Updoot2", supported_features: MEDIA_FEATURE.GROUPING, mass_player_type: "player" },
      },
      "media_player.updoot": {
        state: "idle",
        attributes: { friendly_name: "Updoot", supported_features: MEDIA_FEATURE.GROUPING, mass_player_type: "player" },
      },
      "media_player.living_room": {
        state: "idle",
        attributes: { friendly_name: "Living Room", supported_features: MEDIA_FEATURE.GROUPING, mass_player_type: "player" },
      },
      "media_player.unavailable_sp": {
        state: "unavailable",
        attributes: { friendly_name: "Offline", supported_features: MEDIA_FEATURE.GROUPING, mass_player_type: "player" },
      },
      "media_player.apple_tv": {
        state: "idle",
        attributes: { friendly_name: "Apple TV", supported_features: MEDIA_FEATURE.GROUPING },
      },
    };
    const candidates = buildGroupCandidates("media_player.updoot2", ["media_player.updoot"], states);
    assert.deepEqual(candidates, [
      { entityId: "media_player.living_room", name: "Living Room", joined: false },
      { entityId: "media_player.updoot", name: "Updoot", joined: true },
    ]);
    assert.deepEqual(
      computeJoinGroupMembers("media_player.updoot2", ["media_player.updoot2", "media_player.updoot"], "media_player.living_room"),
      ["media_player.updoot", "media_player.living_room"],
    );
  });

  it("extracts current track favorite state from music_assistant.get_queue and media_content_id from snapshot", () => {
    const snap = playerSnapshot({
      state: "playing",
      attributes: { media_content_id: "spotify://track/123", media_title: "Song" },
    });
    assert.equal(snap.contentId, "spotify://track/123");

    assert.equal(
      extractQueueFavorite(
        { response: { "media_player.updoot2": { current_item: { media_item: { favorite: true } } } } },
        "media_player.updoot2",
      ),
      true,
    );
    assert.equal(
      extractQueueFavorite(
        { "media_player.updoot2": { current_item: { media_item: { favorite: false } } } },
        "media_player.updoot2",
      ),
      false,
    );
    assert.equal(extractQueueFavorite({}, "media_player.updoot2"), undefined);
  });

  it("extracts queue track uri and library membership from music/item_by_uri", () => {
    assert.equal(
      extractQueueTrackUri(
        { response: { "media_player.updoot2": { current_item: { media_item: { uri: "spotify://track/123" } } } } },
        "media_player.updoot2",
      ),
      "spotify://track/123",
    );
    assert.equal(extractQueueTrackUri({}, "media_player.updoot2"), undefined);

    assert.equal(
      extractItemInLibrary({
        response: { response: { provider: "library", uri: "library://track/1912", provider_mappings: [{ in_library: true }] } },
      }),
      true,
    );
    assert.equal(
      extractItemInLibrary({
        response: { response: { provider: "spotify--abc", uri: "spotify--abc://track/1", provider_mappings: [{ in_library: null }] } },
      }),
      false,
    );
    assert.equal(extractItemInLibrary({}), undefined);
  });

  it("gates canAddToLibrary on player presence and option flag", () => {
    const withPlayer = buildRedisplay(
      satellite({ media: { playerId: "media_player.dot", state: "playing" } }),
      undefined,
      0,
      undefined,
      { canAddToLibrary: true },
    );
    assert.equal(withPlayer.canAddToLibrary, true);

    const withoutOption = buildRedisplay(
      satellite({ media: { playerId: "media_player.dot", state: "playing" } }),
      undefined,
      0,
    );
    assert.equal(withoutOption.canAddToLibrary, false);

    const withoutPlayer = buildRedisplay(satellite({ media: {} }), undefined, 0, undefined, { canAddToLibrary: true });
    assert.equal(withoutPlayer.canAddToLibrary, false);
  });
});

describe("SliderGuard", () => {
  it("holds through pointer drag, pointerup-to-change gap, and pending commit round-trip", () => {
    let clock = 1000;
    const guard = new SliderGuard(() => clock);
    assert.equal(guard.shouldHold(40), false);

    // Active drag blocks incoming updates
    guard.beginPointer();
    assert.equal(guard.shouldHold(40), true);

    // pointerup keeps holding during the grace window so change can read the dragged value
    guard.endPointer();
    clock += SLIDER_POINTER_UP_GRACE_MS - 1;
    assert.equal(guard.shouldHold(40), true);

    // change commits 75 and holds against stale HA state updates
    guard.commit(75);
    assert.equal(guard.shouldHold(40), true);
    assert.equal(guard.shouldHold(null), true);

    // Once HA catches up with the committed value, the hold releases immediately
    assert.equal(guard.shouldHold(75), false);
    assert.equal(guard.shouldHold(50), false);
  });

  it("expires the post-pointerup grace window when no change event fires", () => {
    let clock = 2000;
    const guard = new SliderGuard(() => clock);
    guard.beginPointer();
    guard.endPointer();
    assert.equal(guard.shouldHold(40), true);
    clock += SLIDER_POINTER_UP_GRACE_MS;
    assert.equal(guard.shouldHold(40), false);
  });

  it("expires a pending commit after the hold timeout if HA never catches up", () => {
    let clock = 5000;
    const guard = new SliderGuard(() => clock);
    guard.commit(80);
    clock += SLIDER_COMMIT_HOLD_MS - 1;
    assert.equal(guard.shouldHold(40), true);
    clock += 1;
    assert.equal(guard.shouldHold(40), false);
  });

  it("releases immediately on pointercancel and reset", () => {
    const guard = new SliderGuard(() => 1000);
    guard.beginPointer();
    assert.equal(guard.shouldHold(40), true);
    guard.cancelPointer();
    assert.equal(guard.shouldHold(40), false);

    guard.commit(60);
    assert.equal(guard.shouldHold(40), true);
    guard.reset();
    assert.equal(guard.shouldHold(40), false);
  });
});
