"use strict";

// OpenCode Desktop GUI plugin:
// - Sidebar footer: OpenCode Go quota panel (primary surface on Home).
// - Session header + new-session draft: compact 5-hour capsule; hover shows every window.
// - Details dialog: fixed-width friendly stack of window rows.
// Every surface reads one shared snapshot and derives from one `derive()` result.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const {
  parseLimits,
  derive,
  formatReset,
  formatDuration,
  clockText,
  limitingWindow,
  pillLabel,
  pillHelp,
  strings,
} = require("./usage.js");

const REFRESH_INTERVAL_SECONDS = 60;
const MIN_REFRESH_GAP_MS = 1500;
const REQUEST_TIMEOUT_SECONDS = 15;
// Home panel open animation: seconds for the panel to grow from the ball centre to rest.
// 0.32s = former 0.48s * 2/3, i.e. the pop animation is 1.5x faster ("speed up by half").
const EXPAND_DURATION_SECONDS = 0.32;

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const Servers = ctx.GetService("Servers");
  const Composer = ctx.GetService("Composer");
  const Sessions = ctx.GetService("Sessions");
  const Models = ctx.GetService("Models");
  const Tabs = ctx.GetService("Tabs");
  const Dialog = ctx.GetService("Dialog");
  const App = ctx.GetService("App");

  const changed = ctx.CreateSignal();

  let locale = App.Locale() || "en";
  let zh = String(locale).toLowerCase().indexOf("zh") === 0;
  const text = () => strings(zh);

  let state = {
    key: "",
    status: "loading", // loading | ready | signed-out | error
    info: null,
    fetchedAt: 0,
    now: Date.now(),
    error: "",
    stale: false,
    refreshing: false,
  };

  let disposed = false;
  let seq = 0;
  let inFlight = false;
  let queued = false;
  let lastStart = 0;
  let timer = undefined;
  let animTimer = undefined;
  let animSec = 0;
  let reduceMotion = false;
  let homeExpanded = false;
  // Seconds since the Home panel started opening (0..EXPAND_DURATION_SECONDS). Driven by animTimer.
  let expandSec = 0;
  // Whether the pointer is over the collapsed Home ball/hover target. The ball shows its
  // "5h 97%" badge only while hovered; by default it is just the round liquid orb.
  let homeHovered = false;

  function contextDirectory() {
    try {
      return Composer.Directory() || "";
    } catch (_) {
      return "";
    }
  }

  function contextKey() {
    let serverKey = "";
    try {
      serverKey = Servers.Current() || "";
    } catch (_) {}
    return `${serverKey}\n${contextDirectory()}`;
  }

  // The bottom-left panel belongs to the Home overview only: no routed session and no
  // active composer/draft. In a session or draft its slot returns null instead of rendering.
  function isHomeView() {
    try {
      if (Sessions.Routed()) return false;
      if (Composer.Active()) return false;
      if (Tabs && typeof Tabs.List === "function") {
        const tabs = Tabs.List() || [];
        for (const tab of tabs) {
          if (tab && tab.kind === "draft" && tab.active) return false;
        }
      }
      return true;
    } catch (_) {
      return true;
    }
  }

  function bump() {
    changed.Fire();
  }

  function failedState(reason, finished) {
    const hasData = state.status === "ready" && state.info != null;
    return {
      ...state,
      status: hasData ? "ready" : "error",
      stale: hasData,
      refreshing: false,
      error: String(reason || ""),
      now: finished,
    };
  }

  function refresh(force) {
    if (disposed) return;

    if (!Server.IsLive()) {
      state = failedState("offline", Date.now());
      bump();
      return;
    }

    if (inFlight) {
      queued = true;
      return;
    }

    const startedAt = Date.now();
    if (!force && startedAt - lastStart < MIN_REFRESH_GAP_MS) return;

    const directory = contextDirectory();
    const mySeq = ++seq;
    inFlight = true;
    lastStart = startedAt;
    if (!state.refreshing) {
      state = { ...state, refreshing: true };
      bump();
    }

    const path = `/api/experimental/usage/limits?location%5Bdirectory%5D=${Server.EncodeUri(directory)}`;
    task.spawn(async () => {
      let response;
      try {
        response = await Server.RequestAsync("GET", path, null, { timeout: REQUEST_TIMEOUT_SECONDS });
      } catch (error) {
        response = { ok: false, status: 0, error: error && error.message ? error.message : String(error) };
      }
      if (disposed || mySeq !== seq) return;

      inFlight = false;
      const finished = Date.now();

      if (response && response.ok) {
        let parsed = null;
        let reason = "";
        try {
          const body = response.json !== undefined ? response.json : JSON.parse(response.text);
          parsed = parseLimits(body);
        } catch (error) {
          reason = error && error.message ? error.message : "invalid response";
        }
        if (parsed && parsed.kind === "signed-out") {
          state = {
            ...state,
            status: "signed-out",
            info: null,
            fetchedAt: 0,
            error: "",
            stale: false,
            refreshing: false,
            now: finished,
          };
        } else if (parsed && parsed.kind === "ok") {
          state = {
            ...state,
            status: "ready",
            info: parsed.info,
            fetchedAt: finished,
            error: "",
            stale: false,
            refreshing: false,
            now: finished,
          };
        } else {
          state = failedState(reason || "invalid response", finished);
        }
      } else {
        const reason = response
          ? response.error || (response.status ? `HTTP ${response.status}` : "request failed")
          : "request failed";
        state = failedState(reason, finished);
      }

      bump();
      if (queued) {
        queued = false;
        refresh(true);
      }
    });
  }

  function invalidate() {
    seq += 1;
    inFlight = false;
    queued = false;
    state = {
      ...state,
      key: contextKey(),
      status: "loading",
      info: null,
      fetchedAt: 0,
      error: "",
      stale: false,
      refreshing: false,
      now: Date.now(),
    };
    bump();
    refresh(true);
  }

  function syncContext() {
    const key = contextKey();
    if (state.key !== "" && key === state.key) return false;
    invalidate();
    return true;
  }

  function openDetails() {
    refresh(true);
    if (homeExpanded) {
      homeExpanded = false;
      expandSec = 0;
      homeHovered = false;
      bump();
    }
    Dialog.Open("details");
  }

  function beginExpand() {
    if (homeExpanded) return;
    homeExpanded = true;
    homeHovered = false;
    expandSec = reduceMotion ? EXPAND_DURATION_SECONDS : 0;
    bump();
  }

  function collapseHome() {
    if (!homeExpanded) return;
    homeExpanded = false;
    expandSec = 0;
    homeHovered = false;
    bump();
  }

  // ----- Styling helpers -------------------------------------------------------
  // Every colour is a semantic theme token, so light and dark schemes stay legible.

  function barColor(level) {
    if (level === "empty" || level === "danger") return "status-danger";
    if (level === "warning") return "status-warning";
    return "status-success";
  }

  function numberColor(level) {
    if (level === "empty" || level === "danger") return "status-danger-strong";
    if (level === "warning") return "status-warning";
    return "text-strong";
  }

  function statusTextColor(level) {
    if (level === "empty" || level === "danger") return "status-danger-strong";
    if (level === "warning") return "status-warning";
    return "text-weaker";
  }

  // Floating-ball liquid colour follows the remaining quota: green >= 50, yellow >= 20, red < 20.
  function ballColor(remaining) {
    if (remaining >= 50) return "status-success";
    if (remaining >= 20) return "status-warning";
    return "status-danger";
  }

  function dots(level) {
    if (level === "empty" || level === "danger") return "status-danger";
    if (level === "warning") return "status-warning";
    return "status-success";
  }

  // ----- Vertical battery icon with an inner fill level ---------------------------
  // Mirrors the reference image stood upright: a solid two-tone body (ink fill over a
  // cool-grey empty remainder), crisp squared corners (body r 1.0), and a separated
  // squared grey top terminal (r 0.4). The whole icon is 8.2 x 16 so its top and bottom
  // edges line up with the 16px context ring / header icons (no overhang at the bottom).
  // Geometry: body 8.2 x 13.5, nub 3.4 x 1.9 (gap 0.6).
  // The ink fill is pinned to the BOTTOM (height = remaining share) inside the clipped
  // body, so the empty grey grows from the top downward as quota is consumed.

  function renderBatteryIcon(w) {
    const level = w ? w.remaining : 0;
    const ink = "text-strong";
    const empty = "icon-weak";
    const bodyH = 13.5;
    const fillH = Math.round((bodyH * level) / 100 * 100) / 100;
    return ui.col(
      {
        w: 8.2,
        h: 16,
        gap: 0.6,
        align: "center",
        justify: "center",
        shrink: true,
        role: "img",
        label: w ? `${w.label} ${w.remaining}%` : "OpenCode Go",
      },
      [
        ui.box({ w: 3.4, h: 1.9, radius: 0.4, fill: empty }),
        ui.box(
          {
            w: 8.2,
            h: bodyH,
            radius: 1,
            fill: empty,
            clip: true,
          },
          level > 0
            ? [ui.box({ pin: { left: 0, right: 0, bottom: 0 }, h: fillH, radius: 0, fill: ink })]
            : [],
        ),
      ],
    );
  }

  // ----- Shared status pieces --------------------------------------------------

  function renderLiveChip(t, compact) {
    if (state.status !== "ready") return null;
    const stale = state.stale;
    const label = stale ? t.staleShort : state.refreshing ? t.refreshing : t.live;
    return ui.row(
      { gap: compact ? 5 : 6, align: "center", shrink: true, key: "live-chip", role: "status", label },
      [
        ui.box({ w: 6, h: 6, radius: 3, fill: stale ? "status-warning" : state.refreshing ? "text-weaker" : "status-success" }),
        ui.text(label, {
          size: 11,
          weight: "medium",
          color: stale ? "status-warning" : "text-weak",
          noWrap: true,
        }),
      ],
    );
  }

  function renderBanner(view, model, t, compact) {
    const w = model.worstWindow;
    if (!w) return null;
    const danger = w.level === "danger" || w.level === "empty";
    if (!danger && w.level !== "warning") return null;
    const reset = formatReset(w.resetsAt, state.now, zh, false);
    const message = danger ? t.bannerDanger(w.label, reset) : t.bannerWarning(w.label, w.remaining, reset);
    return ui.row(
      {
        w: "full",
        gap: compact ? 7 : 9,
        align: "center",
        pad: compact ? 8 : 10,
        px: compact ? 9 : 12,
        radius: 9,
        fill: danger ? "status-danger-bg" : "status-warning-bg",
      },
      [
        ui.icon("warning", { size: compact ? 14 : 15, color: danger ? "status-danger-strong" : "status-warning" }),
        ui.text(message, {
          size: compact ? 11 : 12,
          weight: "medium",
          wrap: true,
          grow: 1,
          color: danger ? "status-danger-strong" : "text-strong",
        }),
      ],
    );
  }

  function renderLoading(t) {
    return ui.col(
      { w: "full", gap: 10, pad: 18, radius: 10, fill: "surface-2", align: "center", justify: "center" },
      [ui.shimmer(t.loading, { size: 13, color: "text-weak" })],
    );
  }

  function renderSignedOut(t) {
    return ui.col({ w: "full", gap: 6, pad: 14, radius: 10, fill: "surface-2" }, [
      ui.text(t.signedOutTitle, { size: 12, weight: "medium", color: "text-strong", wrap: true }),
      ui.text(t.signedOutBody, { size: 11, color: "text-weak", wrap: true }),
    ]);
  }

  function renderError(view, t, compact) {
    return ui.col({ w: "full", gap: compact ? 8 : 10, pad: compact ? 10 : 14, radius: 10, fill: "status-danger-bg" }, [
      ui.row({ gap: 7, align: "center" }, [
        ui.icon("warning", { size: 15, color: "status-danger-strong" }),
        ui.text(t.errorTitle, { size: compact ? 12 : 13, weight: "medium", color: "status-danger-strong", noWrap: true }),
      ]),
      ...(compact ? [] : [ui.text(t.errorBody, { size: 12, color: "text-strong", wrap: true })]),
      ui.row({ w: "full", align: "start" }, [
        ui.button({
          text: t.retry,
          icon: "refresh",
          variant: "outline",
          size: "small",
          onPress: view.Handler(() => refresh(true)),
        }),
      ]),
    ]);
  }

  // ----- Inline battery widget: session header and new-session draft ------------

  // Right-top session capsule (also used in the new-session draft footer): bare two-tone
  // vertical battery + compact percent showing the smallest remaining window. It gets the
  // same hover/press background as the neighbouring header controls (radius 6, height 28,
  // surface-hover / surface-press tokens so both light and dark themes are handled by the
  // host). Its native hover `help` is a multi-line string: one concise window per line.
  function buildQuotaCapsule(view) {
    if (state.status !== "ready" || !state.info) return null;
    const t = text();
    const model = derive(state.info, zh);
    const label = pillLabel(model, zh);
    if (!label) return null;
    const help = pillHelp(model, state, zh);
    // Header / draft capsule shows whichever of the three windows has the smallest remaining.
    const limiting = limitingWindow(model);
    return ui.row(
      {
        key: "quota-capsule",
        gap: 5.6,
        align: "center",
        h: 28,
        px: 6,
        radius: 6,
        hover: "surface-hover",
        press: "surface-press",
        cursor: "pointer",
        role: "button",
        label: help,
        help,
        helpSide: "bottom",
        onPress: view.Handler(openDetails),
      },
      [
        renderBatteryIcon(limiting),
        ui.text(limiting ? `${limiting.remaining}%` : label, {
          size: 12,
          weight: "semibold",
          color: "text-strong",
          tracking: -0.1,
          tabular: true,
          noWrap: true,
        }),
      ],
    );
  }

  // ----- Sidebar footer: OpenCode Go panel -------------------------------------

  function renderSidebarWindow(w, t) {
    const resetText = formatReset(w.resetsAt, state.now, zh, false);
    return ui.col({ key: w.key, w: "full", gap: 6 }, [
      ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
        ui.row({ gap: 6, align: "center", shrink: true }, [
          ui.box({ w: 6, h: 6, radius: 3, fill: dots(w.level) }),
          ui.text(w.label, { size: 12, weight: "medium", color: "text-weak", noWrap: true }),
          w.level !== "normal"
            ? ui.text(w.status, {
                size: 10.5,
                weight: "medium",
                color: statusTextColor(w.level),
                noWrap: true,
              })
            : null,
        ]),
        ui.row({ gap: 4, align: "end", shrink: true }, [
          ui.text(`${w.remaining}%`, {
            size: 15,
            weight: "semibold",
            lineHeight: 17,
            tracking: -0.2,
            tabular: true,
            color: numberColor(w.level),
            noWrap: true,
          }),
          ui.text(t.available, { size: 10.5, color: "text-weaker", pb: 1, noWrap: true }),
        ]),
      ]),
      ui.box({ w: "full", h: 4, radius: 2, fill: "surface-3", clip: true }, [
        ui.box({ w: `${w.remaining}%`, h: 4, radius: 2, fill: barColor(w.level) }),
      ]),
      ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
        ui.text(t.used(w.used), { size: 10.5, color: "text-weaker", tabular: true, noWrap: true, shrink: true }),
        ui.text(t.resetAt(resetText), {
          size: 10.5,
          color: "text-weaker",
          tabular: true,
          noWrap: true,
          shrink: true,
        }),
      ]),
    ]);
  }

  function sidebarFooterStatus(t) {
    if (state.status !== "ready") return "";
    if (state.stale) return t.staleShort;
    if (state.refreshing) return t.refreshing;
    return t.updatedShort(clockText(state.fetchedAt).slice(0, 5));
  }

  function buildSidebarQuota(view) {
    const t = text();
    const readyModel = state.status === "ready" && state.info ? derive(state.info, zh) : null;
    // Panel header battery reflects the most constrained window (smallest remaining); each
    // window row below still lists its own figure.
    const limiting = readyModel ? limitingWindow(readyModel) : null;
    const children = [
      ui.row({ w: "full", gap: 8, align: "center" }, [
        renderBatteryIcon(limiting),
        ui.text(t.sidebarTitle, {
          size: 12.5,
          weight: "semibold",
          tracking: -0.2,
          color: "text-strong",
          grow: 1,
          minW: 0,
          noWrap: true,
          truncate: true,
        }),
        renderLiveChip(t, true),
      ]),
    ];

    if (readyModel) {
      const model = readyModel;
      if (model.windows.length > 0) {
        children.push(ui.col({ w: "full", gap: 11 }, model.windows.map((w) => renderSidebarWindow(w, t))));
      } else {
        children.push(ui.text(t.noGo, { size: 11, color: "text-weak", wrap: true }));
      }
      children.push(ui.divider({ w: "full", color: "border-weak" }));
      children.push(
        ui.row({ w: "full", gap: 4, align: "center", justify: "between" }, [
          ui.text(sidebarFooterStatus(t), {
            size: 10.5,
            color: state.stale ? "status-warning" : "text-weaker",
            tabular: true,
            grow: 1,
            minW: 0,
            noWrap: true,
            truncate: true,
          }),
          ui.iconButton({
            icon: "refresh",
            variant: "ghost-muted",
            size: "small",
            label: t.refresh,
            help: t.refresh,
            disabled: state.refreshing,
            onPress: view.Handler(() => refresh(true)),
          }),
        ]),
      );
    } else if (state.status === "signed-out") {
      children.push(ui.text(t.signedOutTitle, { size: 12, weight: "medium", color: "text-strong", wrap: true }));
      children.push(ui.text(t.signedOutBody, { size: 11, color: "text-weak", wrap: true }));
    } else if (state.status === "error") {
      children.push(renderError(view, t, true));
    } else {
      children.push(ui.shimmer(t.loading, { size: 11, color: "text-weak" }));
    }

    return ui.col(
      {
        w: "full",
        gap: 10,
        pad: 14,
        radius: 16,
        fill: "surface-1",
        border: "border-weak",
        borderWidth: 1,
        shadow: "floating",
        role: "region",
        label: t.cardTitle,
      },
      children,
    );
  }

  // Collapsed Home control: SVG-standard glass ball (35px sphere = the former 28px ball
  // enlarged by a quarter; footprint 55x58 = "5h 97%" badge 55x20 on top, 3px gap, 35px
  // orb below, both horizontally CENTERED on the same axis in the 55px box). The badge
  // only mounts while hovered. Liquid equals the 5-hour share and is tinted by remaining
  // quota — green >= 50, yellow >= 20, red < 20; periodic wave layers slide horizontally
  // at the SVG speeds, three bubbles rise/fade on SVG timings.
  function bubbleOpacity(u, peak) {
    if (u < 0.16) return (u / 0.16) * peak;
    if (u < 0.74) {
      const k = (u - 0.16) / 0.58;
      return peak + (peak * 0.9 - peak) * k;
    }
    return Math.max(0, peak * 0.9 * (1 - (u - 0.74) / 0.26));
  }

  function buildHomeBall(view, t, model) {
    // The ball shows whichever of the 5-hour / weekly / monthly windows has the smallest
    // remaining share: its liquid level, quota colour, ripple tone and hover badge all follow
    // that limiting window.
    const limiting = limitingWindow(model);
    const remaining = limiting ? limiting.remaining : 0;
    const label = limiting
      ? zh
        ? `OpenCode Go ${limiting.label}剩余 ${remaining}%`
        : `OpenCode Go ${limiting.label} remaining ${remaining}%`
      : t.cardTitle;
    if (view) reduceMotion = !!view.reducedMotion;
    const motion = !reduceMotion;
    const tone = ballColor(remaining);
    const BALL = 35;
    const liquidH = Math.round((BALL * remaining) / 10) / 10;
    const surfaceY = Math.round((BALL - liquidH) * 10) / 10;

    // Wave layers as rows of large circles: spacing 20 + radius 18.2 gives a gentle
    // 3px scalloped crest (front); the lighter back layer uses spacing 16.25 at 3.6s.
    const waveFront = [];
    const waveBack = [];
    if (limiting && remaining > 0) {
      const shiftFront = motion ? (animSec * (20 / 3)) % 20 : 2.5;
      for (let i = -2; i <= 4; i++) {
        waveFront.push(
          ui.box({
            key: `quota-wave-front-${i}`,
            pin: { left: Math.round((-3.75 + i * 20 + shiftFront) * 100) / 100, top: Math.round((surfaceY - 1.5) * 100) / 100 },
            w: 36.4,
            h: 36.4,
            radius: 18.2,
            fill: tone,
          }),
        );
      }
      const shiftBack = motion ? (animSec * (16.25 / 3.6)) % 16.25 : 11.25;
      for (let i = -3; i <= 4; i++) {
        waveBack.push(
          ui.box({
            key: `quota-wave-back-${i}`,
            pin: { left: Math.round((-6.25 + i * 16.25 + shiftBack) * 100) / 100, top: Math.round((surfaceY - 2.5) * 100) / 100 },
            w: 36.25,
            h: 36.25,
            radius: 18.125,
            fill: tone,
            opacity: 0.45,
          }),
        );
      }
    }

    const bodyH = Math.max(0, Math.round((liquidH - 1.5) * 10) / 10);
    const bubbles = [];
    if (limiting && remaining > 0 && remaining >= 22 && liquidH > 7.5) {
      const defs = [
        { key: "quota-bubble-a", cx: 10.9, r: 1.19, dur: 3.8, begin: 0, phase: 0.82, rise: 0.56, peak: 0.55 },
        { key: "quota-bubble-b", cx: 21.75, r: 0.81, dur: 4.9, begin: -1.5, phase: 0.9, rise: 0.5, peak: 0.5 },
        { key: "quota-bubble-c", cx: 15.75, r: 0.66, dur: 3.2, begin: -0.7, phase: 0.72, rise: 0.48, peak: 0.42 },
      ];
      const clock = motion ? animSec : 1.2;
      for (const b of defs) {
        let u = ((clock - b.begin) / b.dur) % 1;
        if (u < 0) u += 1;
        const cy = surfaceY + liquidH * (b.phase - b.rise * u);
        const bottom = Math.round((BALL - cy - b.r) * 100) / 100;
        bubbles.push(
          ui.box({
            key: b.key,
            pin: { left: Math.round((b.cx - b.r) * 100) / 100, bottom },
            w: b.r * 2,
            h: b.r * 2,
            radius: b.r,
            fill: "text-on-accent",
            opacity: Math.round(bubbleOpacity(u, b.peak) * 100) / 100,
          }),
        );
      }
    }

    const orb = ui.box(
      {
        key: "quota-orb",
        // Horizontally centred in the 55px box, so the ball sits directly under the centre
        // of the 55px hover badge above it.
        pin: { left: 10, top: 23 },
        w: BALL,
        h: BALL,
        radius: BALL / 2,
        gradient: ["surface-1", "surface-2", "surface-3"],
        angle: 135,
        border: "border-weak",
        borderWidth: 1,
        shadow: "floating",
        clip: true,
      },
      [
        ...(limiting && remaining > 0
          ? [
              ...waveBack,
              ...waveFront,
              ...(bodyH > 0
                ? [
                    ui.box({
                      key: "quota-orb-liquid",
                      pin: { left: 0, right: 0, bottom: 0 },
                      h: bodyH,
                      gradient: [tone, tone],
                      angle: 180,
                    }),
                  ]
                : []),
              ...bubbles,
            ]
          : []),
        // Gloss highlight and sparkle sit above the liquid so it reads as a glass sphere.
        ui.box({
          key: "quota-orb-gloss",
          pin: { left: 4.5, top: 4 },
          w: 10,
          h: 3.25,
          radius: 1.625,
          fill: "text-on-accent",
          opacity: motion ? 0.54 + Math.sin(animSec * 1.8) * 0.07 : 0.56,
          rotate: -24,
        }),
        ui.box({
          key: "quota-orb-sparkle",
          pin: { left: 25, top: 5.25 },
          w: 1.7,
          h: 1.7,
          radius: 0.85,
          fill: "text-on-accent",
          opacity: 0.36,
        }),
        ...(limiting
          ? []
          : [
              ui.col({ key: "quota-orb-empty", pin: { left: 0, right: 0, top: 0, bottom: 0 }, align: "center", justify: "center" }, [
                ui.text("…", {
                  size: 12,
                  weight: "semibold",
                  color: "text-weak",
                  noWrap: true,
                }),
              ]),
            ]),
      ],
    );

    const badge = ui.box(
      {
        key: "quota-badge",
        pin: { left: 0, top: 0 },
        w: 55,
        h: 20,
        radius: 10,
        fill: "surface-1",
        border: "border-weak",
        borderWidth: 1,
        shadow: "raised",
        align: "center",
        justify: "center",
        // Only mounted while the ball is hovered, so the text fades/scales in then.
        enter: "fade scale spring:0.22:0.16",
      },
      limiting
        ? [
            ui.row({ gap: 4.25, align: "end", justify: "center" }, [
              ui.text(limiting ? limiting.short : "5h", {
                size: 10,
                weight: "medium",
                color: "text-weak",
                tracking: 0.1,
                pb: 1.1,
                noWrap: true,
              }),
              ui.text(`${remaining}%`, {
                size: 13,
                weight: "semibold",
                color: "text-strong",
                tracking: -0.12,
                tabular: true,
                noWrap: true,
              }),
            ]),
          ]
        : [
            ui.text("…", {
              size: 13,
              weight: "semibold",
              color: "text-strong",
              noWrap: true,
            }),
          ],
    );

    return ui.box(
      {
        key: "quota-home-ball",
        w: 55,
        h: 58,
        cursor: "pointer",
        role: "button",
        label,
        // No host `help` tooltip here: hovering shows only the single badge above the ball.
        pressScale: 0.96,
        enter: "scale fade spring:0.24:0.18",
        onPress: view.Handler(() => beginExpand()),
      },
      homeHovered ? [orb, badge] : [orb],
    );
  }

  // Expanded Home panel stage: fixed 256x300 box pinned 12px from the window's right and
  // bottom edges. The Home content panel itself is inset 8px from the window edges. The
  // hover badge (55px wide) keeps 8px inside the content panel's right edge, and the 35px
  // ball is centred under it: its right edge ends 18px and its bottom edge 12px inside the
  // content panel (anchor right 16 / bottom 20 from the window). So the ball centre is
  // 1236.5 from the window's left and 862.5 from its top; relative to the stage that is
  // (224.5, 274.5) — 31.5px in from the panel's right edge and 25.5px above its bottom.
  // The panel is pinned to the stage's bottom-right corner and the stage is scaled about
  // that exact interior point, so it opens outward from the ball centre like a ripple.
  // Two outline rings radiate from the same point in the ball's current quota colour.
  const PANEL_W = 256;
  const STAGE_H = 300;
  const BALL_CX = PANEL_W - 31.5; // 224.5
  const BALL_CY = STAGE_H - 25.5; // 274.5
  const PANEL_ORIGIN = { x: BALL_CX / PANEL_W, y: BALL_CY / STAGE_H };

  function buildRipples(p, tone) {
    const rings = [];
    const defs = [
      { key: "quota-ripple-a", delay: 0, span: 0.56, from: 24, to: 620, peak: 0.42, width: 2, color: tone },
      { key: "quota-ripple-b", delay: 0.06, span: 0.58, from: 18, to: 500, peak: 0.26, width: 1.5, color: tone },
    ];
    for (const r of defs) {
      const q = (p - r.delay) / r.span;
      if (q <= 0 || q >= 1) continue;
      const ease = 1 - Math.pow(1 - q, 3);
      const d = Math.round((r.from + (r.to - r.from) * ease) * 10) / 10;
      const alpha = Math.round(r.peak * Math.pow(1 - q, 2) * 100) / 100;
      if (alpha <= 0.01) continue;
      rings.push(
        ui.box({
          key: r.key,
          pin: {
            left: Math.round((BALL_CX - d / 2) * 100) / 100,
            top: Math.round((BALL_CY - d / 2) * 100) / 100,
          },
          w: d,
          h: d,
          radius: d / 2,
          border: r.color,
          borderWidth: r.width,
          opacity: alpha,
        }),
      );
    }
    return rings;
  }

  function buildHomeOverlay(view) {
    if (view) reduceMotion = !!view.reducedMotion;
    if (!homeExpanded) {
      const t = text();
      const model = state.status === "ready" && state.info ? derive(state.info, zh) : null;
      return ui.box(
        {
          key: "quota-home-anchor",
          pin: { right: 16, bottom: 20 },
          w: 55,
          // Fixed 55x58 hover target (the orb never moves). The Home content panel is inset
          // 8px from the window edges: right 16 puts the 55px hover badge 8px inside the
          // content panel's right edge (never overflowing), and the 35px ball centred under
          // it ends up 18px from the content panel's right edge and 12px above its bottom
          // (bottom 20 from the window). Hovering reveals only this badge (no host tooltip).
          onHover: view.Handler((event) => {
            if (!event || event.kind !== "hover") return;
            const entered = !!event.entered;
            if (homeHovered === entered) return;
            homeHovered = entered;
            bump();
          }),
        },
        [buildHomeBall(view, t, model)],
      );
    }

    // Expand progress 0..1: a soft easeOutBack (about 5% overshoot) for the radial
    // scale and a quick ease-out fade for the panel. Reduced motion jumps straight to 1.
    const p = reduceMotion ? 1 : Math.max(0, Math.min(1, expandSec / EXPAND_DURATION_SECONDS));
    let scale = 1;
    let opacity = 1;
    if (p < 1) {
      const c1 = 1.2;
      const c3 = c1 + 1;
      const back = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
      scale = Math.round((0.06 + 0.94 * back) * 10000) / 10000;
      const fade = Math.min(1, p / 0.22);
      opacity = Math.round((1 - Math.pow(1 - fade, 2)) * 1000) / 1000;
    }
    const model = state.status === "ready" && state.info ? derive(state.info, zh) : null;
    const limiting = limitingWindow(model);
    const rings = p < 1 ? buildRipples(p, ballColor(limiting ? limiting.remaining : 0)) : [];
    const panel = ui.box(
      {
        key: "quota-home-panel",
        w: PANEL_W,
        pin: { right: 0, bottom: 0 },
        opacity,
        onHover: view.Handler((event) => {
          if (event && event.kind === "hover" && event.entered === false) collapseHome();
        }),
      },
      [buildSidebarQuota(view)],
    );
    const stage = ui.box(
      {
        key: "quota-home-expanded",
        w: PANEL_W,
        h: STAGE_H,
        origin: PANEL_ORIGIN,
        scale,
      },
      [...rings, panel],
    );
    return ui.box(
      {
        key: "quota-home-anchor",
        pin: { right: 12, bottom: 12 },
        w: PANEL_W,
      },
      [stage],
    );
  }

  // ----- Details dialog --------------------------------------------------------

  function renderDetailWindowRow(w, t) {
    const resetText = formatReset(w.resetsAt, state.now, zh, false);
    const durationText = formatDuration(w.resetsAt, state.now, zh);
    return ui.col({ key: w.key, w: "full", gap: 6, pad: 11, px: 12, radius: 10, fill: "surface-2" }, [
      ui.row({ w: "full", align: "center", justify: "between", gap: 10 }, [
        ui.row({ gap: 7, align: "center", shrink: true }, [
          ui.box({ w: 6, h: 6, radius: 3, fill: dots(w.level) }),
          ui.text(w.label, { size: 13, weight: "medium", color: "text-strong", noWrap: true }),
          ui.text(w.status, { size: 11, weight: "medium", color: statusTextColor(w.level), noWrap: true }),
        ]),
        ui.row({ gap: 4, align: "end", shrink: true }, [
          ui.text(`${w.remaining}%`, {
            size: 20,
            weight: "semibold",
            lineHeight: 22,
            tracking: -0.3,
            tabular: true,
            color: numberColor(w.level),
          }),
          ui.text(t.available, { size: 12, color: "text-weak", pb: 2, noWrap: true }),
        ]),
      ]),
      ui.box({ w: "full", h: 5, radius: 3, fill: "surface-3", clip: true }, [
        ui.box({ w: `${w.remaining}%`, h: 5, radius: 3, fill: barColor(w.level) }),
      ]),
      ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
        ui.text(t.used(w.used), { size: 12, color: "text-weak", tabular: true, noWrap: true, shrink: true }),
        ui.text(t.resetSummary(resetText, durationText), {
          size: 12,
          color: "text-weak",
          tabular: true,
          noWrap: true,
          truncate: true,
          shrink: true,
        }),
      ]),
    ]);
  }

  function renderBudgetRow(budget, t) {
    return ui.col({ key: budget.id, w: "full", gap: 8, pad: 12, radius: 10, fill: "surface-2" }, [
      ui.row({ w: "full", align: "center", justify: "between", gap: 10 }, [
        ui.col({ gap: 2, grow: 1, minW: 0 }, [
          ui.text(budget.label, {
            size: 12,
            weight: "medium",
            color: "text-strong",
            noWrap: true,
            truncate: true,
          }),
          ui.text(t.budgetUsed(budget.spent, budget.limit), {
            size: 11,
            color: "text-weaker",
            tabular: true,
          }),
        ]),
        ui.text(t.budgetLeft(budget.left), {
          size: 13,
          weight: "medium",
          color: numberColor(budget.level),
          tabular: true,
          noWrap: true,
          shrink: true,
        }),
      ]),
      ui.box({ w: "full", h: 5, radius: 3, fill: "surface-3", clip: true }, [
        ui.box({ w: `${budget.remaining}%`, h: 5, radius: 3, fill: barColor(budget.level) }),
      ]),
    ]);
  }

  function renderBudgets(model, t) {
    if (model.budgets.length === 0) return null;
    return ui.col({ w: "full", gap: 8 }, [
      ui.text(t.budgets, { size: 12, weight: "medium", color: "text-weak" }),
      ...model.budgets.map((budget) => renderBudgetRow(budget, t)),
    ]);
  }

  function dialogFooterStatus(t) {
    if (state.status !== "ready") return "";
    const clock = clockText(state.fetchedAt);
    if (state.stale) return t.stale(clock);
    if (state.refreshing) return t.refreshing;
    return t.updated(clock);
  }

  function buildDetailsDialog(view) {
    const t = text();
    const isReady = state.status === "ready" && state.info;
    const model = isReady ? derive(state.info, zh) : null;
    const workspace = isReady ? state.info.workspace.name || "" : "";

    const children = [];
    if (isReady) {
      children.push(
        ui.row({ w: "full", gap: 10, align: "center", justify: "between" }, [
          ui.text(workspace ? t.workspaceLine(workspace) : t.signedIn, {
            size: 12,
            color: "text-weak",
            grow: 1,
            minW: 0,
            truncate: true,
            noWrap: true,
          }),
          renderLiveChip(t, false),
        ]),
      );
    }

    if (state.status === "signed-out") {
      children.push(renderSignedOut(t));
    } else if (state.status === "error") {
      children.push(renderError(view, t, false));
    } else if (!model) {
      children.push(renderLoading(t));
    } else {
      const banner = renderBanner(view, model, t, false);
      if (banner) children.push(banner);
      if (model.windows.length > 0) {
        children.push(ui.col({ w: "full", gap: 8 }, model.windows.map((w) => renderDetailWindowRow(w, t))));
      } else {
        children.push(ui.text(t.noGo, { size: 12, color: "text-weak", wrap: true }));
      }
      const budgets = renderBudgets(model, t);
      if (budgets) children.push(budgets);
      children.push(ui.divider({ w: "full", color: "border-weak" }));
      children.push(
        ui.row({ w: "full", gap: 10, align: "center", justify: "between", wrap: true }, [
          ui.text(dialogFooterStatus(t), {
            size: 12,
            color: state.stale ? "status-warning" : "text-weaker",
            tabular: true,
            grow: 1,
            minW: 160,
          }),
          ui.button({
            text: t.refresh,
            icon: "refresh",
            variant: "ghost-muted",
            size: "small",
            disabled: state.refreshing,
            onPress: view.Handler(() => refresh(true)),
          }),
        ]),
      );
    }

    return ui.col({ key: "quota-dialog", w: "full", shrink: true, minH: 0, fill: "bg-base" }, [
      ui.dialogHeader({ key: "quota-dialog-header", title: t.dialogTitle, wrapTitle: false }),
      ui.col({ key: "quota-dialog-body", w: "full", px: 16, pt: 4, pb: 16, gap: 10 }, children),
    ]);
  }

  function versionOf() {
    return [
      changed.Version(),
      state.status,
      state.fetchedAt,
      state.now,
      state.stale ? 1 : 0,
      state.refreshing ? 1 : 0,
      state.error,
      homeExpanded ? 1 : 0,
      homeHovered ? 1 : 0,
      zh ? "zh" : "en",
    ].join("|");
  }

  // ----- Contributions ---------------------------------------------------------

  // Home-only floating ball in the lower-right: click expands the full panel, leaving
  // collapses back to the ball. Lives in the overlay layer so it works on every Home
  // sidebar layout while staying out of sessions and drafts.
  ctx.AddSlot({
    id: "floating-quota",
    at: "window.overlay",
    order: 60,
    render: (view) =>
      view.Memo("opencode-go-usage-floating", versionOf(), () => {
        if (!isHomeView()) return null;
        return buildHomeOverlay(view);
      }) || null,
  });

  ctx.AddSlot({
    id: "session-header-quota",
    at: "session.header",
    // Lower order than the native context/cost group so the host lays this slot out
    // immediately to the LEFT of the context indicator instead of at the far end.
    order: 0,
    render: (view) =>
      view.Memo("opencode-go-usage-header", versionOf(), () => buildQuotaCapsule(view)) || null,
  });

  ctx.AddSlot({
    id: "draft-composer-quota",
    at: "new-session.composer.after",
    order: 50,
    render: (view) =>
      view.Memo("opencode-go-usage-draft", versionOf(), () => {
        const capsule = buildQuotaCapsule(view);
        if (!capsule) return null;
        return ui.row({ w: "full", align: "center", justify: "center", py: 2 }, [capsule]);
      }) || null,
  });

  ctx.AddDialog({
    id: "details",
    title: strings(zh).dialogTitle,
    size: "tall",
    layer: "standard",
    radius: 12,
    hideScrollbar: true,
    render: (view) =>
      view.Memo("opencode-go-usage-details", versionOf(), () => buildDetailsDialog(view)) || null,
  });

  // ----- Events and lifecycle --------------------------------------------------

  Server.OnEvent("session.execution.succeeded").Connect(() => {
    refresh(false);
  });

  for (const eventName of ["credential.switched", "credential.updated", "integration.updated"]) {
    Server.OnEvent(eventName).Connect(() => {
      invalidate();
    });
  }

  Server.Connected.Connect((live) => {
    if (disposed) return;
    if (live) {
      if (state.status === "loading" && inFlight) return;
      invalidate();
      return;
    }
    state = failedState("offline", Date.now());
    bump();
  });

  Sessions.RoutedChanged.Connect(() => {
    state = { ...state, now: Date.now() };
    homeExpanded = false;
    expandSec = 0;
    homeHovered = false;
    if (!syncContext()) bump();
  });

  if (Tabs && Tabs.Changed) {
    Tabs.Changed.Connect(() => {
      state = { ...state, now: Date.now() };
      homeExpanded = false;
      expandSec = 0;
      homeHovered = false;
      if (!syncContext()) bump();
    });
  }

  Models.Changed.Connect(() => {
    syncContext();
  });

  App.LocaleChanged.Connect((nextLocale) => {
    locale = nextLocale || "en";
    zh = String(locale).toLowerCase().indexOf("zh") === 0;
    bump();
  });

  ctx.Disposing.Connect(() => {
    disposed = true;
    seq += 1;
    if (timer !== undefined) clearInterval(timer);
    if (animTimer !== undefined) clearInterval(animTimer);
  });

  timer = setInterval(() => {
    if (disposed) return;
    state = { ...state, now: Date.now() };
    bump();
    if (syncContext()) return;
    refresh(false);
  }, REFRESH_INTERVAL_SECONDS * 1000);

  // Animation clock: advances the Home panel's open animation (0.04s per 40ms tick) and,
  // while collapsed on Home with liquid, the ball's wave clock. Pauses under reduced motion.
  animTimer = setInterval(() => {
    if (disposed || reduceMotion) return;
    if (homeExpanded) {
      if (expandSec < EXPAND_DURATION_SECONDS) {
        expandSec = Math.min(EXPAND_DURATION_SECONDS, Math.round((expandSec + 0.04) * 1000) / 1000);
        bump();
      }
      return;
    }
    if (!isHomeView()) return;
    if (state.status !== "ready" || !state.info) return;
    const model = derive(state.info, zh);
    const limiting = limitingWindow(model);
    if (!limiting || limiting.remaining <= 0) return;
    animSec += 0.04;
    bump();
  }, 40);

  syncContext();
});
